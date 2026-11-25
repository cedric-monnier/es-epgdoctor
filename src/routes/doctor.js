// routes/doctor.js — POST /doctor: fetch (or accept pasted content),
// normalize, run Doctor, auto-remember the URL on success.

import { normalize, sniffFormat } from '../lib/normalizer.js';
import { runDoctor, hasErrorFlag } from '../lib/doctor.js';
import { buildDna } from '../lib/dna.js';
import { upsertSource, listSources } from '../models/sources.js';
import { insertPrograms, queryProgramsInRange, getLatestEpgDate, collapseRedundantProgramSnapshotsForChannel } from '../models/programs.js';
import { resolveProgramIdentities } from '../models/program-identities.js';
import { json, serverTimingHeader, channelForbidden } from '../lib/http.js';

const FETCH_TIMEOUT_MS = 15000;
const MAX_BODY_BYTES = 8 * 1024 * 1024; // 8MB — generous for a week of EPG, guards against runaway responses
const RAW_PREVIEW_LIMIT = 200000; // ~200KB — plenty to visually inspect a feed, bounds response size and client-side highlighting cost

// 1.10.65 — Cédric, 2026-11-23 : « quand je veux analyser cet epg, tu me dis 403 » (http://49.233.55.102/xml?…).
// Certains serveurs d'EPG (souvent hébergés hors d'Europe) refusent les clients « non navigateur » : on réessaie UNE fois
// avec des en-têtes de navigateur avant d'abandonner, et le message d'erreur dit clairement ce qui s'est passé.
const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'application/xml,text/xml,application/json,text/plain,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9,fr;q=0.8',
};
const RETRY_WITH_BROWSER_STATUSES = [401, 403, 406, 429];

// 1.10.66 — erreurs de récupération traduisibles : le texte français reste le repli, `code` + `params` laissent l'interface choisir la langue.
function fetchError(code, message, params) {
  const e = new Error(message);
  e.code = code;
  e.params = params;
  return e;
}
/** Corps JSON 502 : message français + identifiants stables pour la traduction côté client. */
export function fetchFailureBody(e) {
  const body = { error: `Échec de récupération de la source : ${e.message}` };
  if (e && e.code && String(e.code).startsWith('fetch_')) { body.error_code = e.code; body.error_params = e.params || {}; }
  return body;
}

// 1.10.78 — Cloudflare refuse (403, « error code: 1003 ») qu'un Worker appelle une IP nue : on repasse par un nom DNS qui pointe vers cette même IP (sslip.io).
function ipv4Host(url) {
  try { const u = new URL(url); return /^\d{1,3}(\.\d{1,3}){3}$/.test(u.hostname) ? u : null; } catch { return null; }
}
export function ipAsHostnameUrl(url) {
  const u = ipv4Host(url);
  if (!u) return null;
  u.hostname = u.hostname.replace(/\./g, '-') + '.sslip.io';
  return u.toString();
}
async function isCloudflare1003(res) {
  if (res.status !== 403 || !/cloudflare/i.test(res.headers.get('server') || '')) return false;
  try { return /error code:\s*1003/i.test(await res.clone().text()); } catch { return false; }
}

// 1.10.83 — Radio Times (CGTN…) répond « 429 Too Many Requests » quand le cron enchaîne ses chaînes : parfois en vrai HTTP 429, parfois en HTTP 200 avec un corps JSON {"code":429,"message":"Too Many Requests"}.
const RATE_LIMIT_BACKOFF_MS = [2000, 6000];
let HOST_MIN_GAP_MS = 1500;
/** Réglage de l'espacement entre appels vers un même hôte (les tests le ramènent à 0). */
export function setHostMinGapMs(ms) { HOST_MIN_GAP_MS = ms; }
const lastHostFetchAt = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Corps JSON court de type erreur d'API ({code>=400}) servi en HTTP 200 : le traiter comme une erreur de la source, pas comme un flux illisible. */
export function apiErrorFromBody(text, host) {
  if (typeof text !== 'string' || text.length > 2000) return null;
  const t = text.trim();
  if (t[0] !== '{') return null;
  let o; try { o = JSON.parse(t); } catch { return null; }
  const code = Number(o && o.code);
  if (!Number.isInteger(code) || code < 400 || code > 599 || (o.programs || o.items || o.events)) return null;
  const msg = String(o.message || o.error || '').slice(0, 120);
  return fetchError('fetch_status', `La source a répondu ${code} ${msg} (erreur renvoyée dans le corps de la réponse).`.replace(/\s+\)/, ')'), { status: code, statusText: msg, host, detail: '' });
}
export async function fetchWithLimits(url) {
  let host = url;
  try { host = new URL(url).host; } catch { /* url déjà validée en amont */ }
  for (let attempt = 0; ; attempt++) {
    const wait = (lastHostFetchAt.get(host) || 0) + HOST_MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastHostFetchAt.set(host, Date.now());
    try {
      return await fetchOnce(url);
    } catch (e) {
      const limited = e && e.code === 'fetch_status' && e.params && e.params.status === 429;
      if (!limited || attempt >= RATE_LIMIT_BACKOFF_MS.length) throw e;
      await sleep(RATE_LIMIT_BACKOFF_MS[attempt]);
    }
  }
}

async function fetchOnce(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    let res = await fetch(url, { signal: controller.signal, headers: { 'User-Agent': 'ES-EPG-Doctor/1.0' } });
    let retried = false;
    if (!res.ok && RETRY_WITH_BROWSER_STATUSES.includes(res.status)) {
      retried = true;
      res = await fetch(url, { signal: controller.signal, headers: BROWSER_HEADERS });
    }
    if (!res.ok && ipAsHostnameUrl(url) && await isCloudflare1003(res)) {
      res = await fetch(ipAsHostnameUrl(url), { signal: controller.signal, headers: BROWSER_HEADERS });
      retried = true;
    }
    if (!res.ok) {
      let host = url;
      try { host = new URL(url).host; } catch { /* url déjà validée en amont */ }
      const blocked = [401, 403].includes(res.status);
      // 1.10.77 — qui répond vraiment ? en-têtes « server »/« cf-ray » + début du corps : distingue un refus de l'origine d'un refus Cloudflare (sortie Worker → IP nue).
      let detail = '';
      try {
        const via = [res.headers.get('server') && 'server=' + res.headers.get('server'), res.headers.get('cf-ray') && 'cf-ray', res.headers.get('via') && 'via=' + res.headers.get('via')].filter(Boolean).join(', ');
        const snippet = ((await res.text()) || '').replace(/\s+/g, ' ').trim().slice(0, 160);
        if (via || snippet) detail = ' [' + [via, snippet && '\u00ab ' + snippet + ' \u00bb'].filter(Boolean).join(' \u2014 ') + ']';
      } catch { /* diagnostic best-effort */ }
      const refusal = blocked
        ? ` Le serveur ${host} refuse les requêtes venant de nos serveurs${retried ? ' (même avec un en-tête de navigateur)' : ''} — blocage par adresse IP probable. Si l'URL s'ouvre dans ton navigateur, colle son contenu dans la zone de texte ; sinon demande au fournisseur d'autoriser nos requêtes.`
        : '';
      throw fetchError(blocked ? (retried ? 'fetch_blocked_retried' : 'fetch_blocked') : 'fetch_status',
        `La source a répondu ${res.status} ${res.statusText}.${refusal}${detail}`,
        { status: res.status, statusText: res.statusText || '', host, detail });
    }
    const reader = res.body?.getReader();
    if (!reader) { const t0 = await res.text(); const ae = apiErrorFromBody(t0, new URL(url).host); if (ae) throw ae; return t0; }
    let received = 0;
    const chunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      if (received > MAX_BODY_BYTES) {
        throw fetchError('fetch_too_large', `Réponse trop volumineuse (>${MAX_BODY_BYTES / 1024 / 1024}MB) — passez plutôt par un flux filtré/paginé.`, { mb: MAX_BODY_BYTES / 1024 / 1024 });
      }
      chunks.push(value);
    }
    const bodyText = new TextDecoder('utf-8').decode(
      chunks.reduce((acc, c) => {
        const merged = new Uint8Array(acc.length + c.length);
        merged.set(acc, 0);
        merged.set(c, acc.length);
        return merged;
      }, new Uint8Array())
    );
    { let h = url; try { h = new URL(url).host; } catch { /* */ } const ae = apiErrorFromBody(bodyText, h); if (ae) throw ae; }
    return bodyText;

  } finally {
    clearTimeout(timeout);
  }
}

/** Same lean shape queryProgramsInRange() returns — used as the
 * fallback when D1 is unavailable/fails, so the timeline always gets
 * a consistent shape regardless of source. */
function toTimelineShape(programs) {
  return (programs || []).map((p) => ({
    title: p.title,
    subtitle: p.subtitle,
    description: p.description,
    start: p.start,
    end: p.end,
    duration_seconds: p.duration_seconds,
    category: p.category || [],
    image_url: p.image_url,
    language: p.language,
  }));
}

/** Résumé compact des erreurs du contrôle (stocké avec la chaîne pour être affiché dans l'UI). */
export function summarizeErrors(report) {
  if (!report || report.valid) return null;
  const errs = (report.issues || []).filter((i) => i && i.severity === 'error');
  return {
    count: errs.length,
    items: errs.slice(0, 3).map((i) => ({
      code: String(i.code || ''),
      message: String(i.message || '').slice(0, 200),
    })),
  };
}

/**
 * The actual "fetch (or use pasted content), normalize, validate,
 * persist" pipeline — factored out of handleDoctor() so it has
 * exactly one implementation, callable from three places that all
 * need precisely this and nothing HTTP-specific: the /doctor route,
 * the scheduled channel-refresh cron, and the manual "refresh" button
 * route (routes/programs.js's handleChannelRefresh). Throws only for
 * a fetch failure (content-based checks can't fail this way) — every
 * other step (sources upsert, D1 insert) stays best-effort internally,
 * matching the original /doctor behavior exactly.
 */
export async function runCheckAndPersist(env, { url, content, lean = false }) {
  const timings = [];
  function mark(name, fn) {
    const t0 = performance.now();
    const result = fn();
    timings.push({ name, ms: performance.now() - t0 });
    return result;
  }
  async function markAsync(name, fn) {
    const t0 = performance.now();
    const result = await fn();
    timings.push({ name, ms: performance.now() - t0 });
    return result;
  }

  let raw;
  try {
    raw = url ? await markAsync('fetch', () => fetchWithLimits(url)) : String(content);
  } catch (e) {
    // 1.10.83 — un échec de récupération laisse maintenant une trace sur la fiche (raison visible dans l'UI), au lieu de laisser l'ancien état sans explication.
    if (url && env.EPGDOCTOR_USERS) {
      try {
        // Seulement pour une chaîne DÉJÀ mémorisée : un contrôle manuel d'URL inconnue ne doit pas créer de fiche.
        const known = (await listSources(env.EPGDOCTOR_USERS)).some((x) => x.url === String(url).trim());
        if (known) await upsertSource(env.EPGDOCTOR_USERS, { url, hasErrors: true, errorSummary: { count: 1, items: [{ code: String((e && e.code) || 'FETCH_FAILED'), message: String((e && e.message) || e).slice(0, 200) }] } });
      } catch { /* best-effort */ }
    }
    throw e;
  }

  const { pivot, format, parseError } = mark('normalize', () => normalize(raw));
  const report = mark('doctor', () => runDoctor(pivot, format, parseError));

  if (pivot?.programs?.length) {
    report.pivot_sample = pivot.programs.slice(0, 3);
  }

  // `lean: true` — used by the cron (refreshAllChannels) and the
  // "Actualiser" button (handleChannelRefresh), NEITHER of which ever
  // reads report.dna or report.timeline_programs from their own
  // (deliberately lean) responses. Cédric's own report of channels
  // sitting stale for 16h+, TWICE diagnosed and fixed before (the
  // pivot/upsertSource bug in 1.7.15, the stalest-first rotation
  // fix) — with the cron loop's own per-channel work having grown
  // substantially heavier since (DNA analysis, a full timeline
  // re-read, the latest-EPG-date query) as more features landed,
  // the Cloudflare free plan's 10ms/request CPU budget across up to
  // MAX_CHANNELS_PER_CRON_RUN channels in ONE invocation is a real
  // suspect — and a CPU-limit kill is a hard platform termination,
  // never reaching the scheduled() handler's own try/catch or
  // console.error at all, which is exactly why it would stay
  // invisible even with that earlier logging fix in place. Skipping
  // two computations neither caller ever uses is a straightforward,
  // safe reduction in per-channel CPU work regardless of whether
  // this turns out to be the whole story.
  if (!lean) {
    report.dna = mark('dna', () => buildDna(pivot));
  }

  // Raw source, for the "colorized source" viewer client-side — capped
  // so a huge feed can't bloat the response or choke client-side
  // highlighting. sniffFormat (not the normalizer's detected format)
  // decides xml-vs-json coloring, since it still works even when the
  // feed failed to normalize at all (parseError set, format 'unknown').
  report.raw_preview = raw.length > RAW_PREVIEW_LIMIT ? raw.slice(0, RAW_PREVIEW_LIMIT) : raw;
  report.raw_truncated = raw.length > RAW_PREVIEW_LIMIT;
  report.raw_kind = sniffFormat(raw); // 'json' | 'xml' | 'unknown'

  // Auto-remember this URL — channel name + provider come straight from
  // what was just parsed, so there's nothing to type. Also the write
  // path for channelId onto the memorized-channels catalog (see
  // models/sources.js) — the channel picker grid depends on this.
  //
  // Deliberately NOT gated on `pivot` being truthy (that WAS the bug:
  // Cédric reported channels sitting unrefreshed for 16h+ despite the
  // 6h cron). normalize() returns pivot:null on ANY parse failure —
  // a temporarily broken feed, a provider outage serving an HTML error
  // page instead of XML/JSON, a dead redirect. That's a normal,
  // expected outcome of an ATTEMPTED check, not a reason to skip
  // recording that the attempt happened: lastCheckedAt means "we
  // tried", not "it parsed cleanly". With the old `pivot &&` guard,
  // upsertSource (and therefore lastCheckedAt) was skipped entirely
  // whenever a feed broke — and since runCheckAndPersist itself never
  // THROWS in that case, refreshAllChannels' own try/catch counted it
  // as succeeded, not failed, making the whole failure mode invisible
  // in the cron's own bookkeeping. The channel would then sit getting
  // staler forever, with zero signal anywhere pointing at why.
  //
  // For an ALREADY-KNOWN source (the only case that matters for cron
  // refresh — it only ever re-checks sources already in the catalog),
  // upsertSource's own existing-record branch already falls back to
  // the PREVIOUS name/channelId when a field isn't supplied — so a
  // transient parse failure updates lastCheckedAt and hasErrors:true
  // on the existing record, without clobbering a channelId/name that
  // was already known good from an earlier successful check.
  //
  // `format` is explicitly excluded when parsing failed (pivot ? format
  // : undefined) rather than passed straight through: normalize()
  // still returns a non-null placeholder string ('unknown',
  // 'unknown_xml', ...) even on failure, and passing that as a truthy
  // value would have overwritten a previously-known-good format
  // (e.g. 'okast_json') with a failure placeholder on every transient
  // hiccup — undefined lets upsertSource's own `format || existing?.format`
  // fallback preserve the real value instead.
  //
  // Awaited (not ctx.waitUntil) so it's actually written before the
  // response goes out — the frontend refreshes its source list right
  // after this response and would otherwise race the KV write, missing
  // the entry that was just supposedly saved. Wrapped in try/catch so
  // a KV hiccup still can't fail the check itself.
  let resolvedSource = null;
  if (url && env.EPGDOCTOR_USERS) {
    try {
      resolvedSource = await markAsync('sources-upsert', () =>
        upsertSource(env.EPGDOCTOR_USERS, {
          url,
          name: pivot?.source?.channel_name || pivot?.source?.channel_id || undefined,
          provider: pivot?.source?.provider || undefined,
          format: pivot ? format : undefined,
          channelId: pivot?.source?.channel_id || undefined,
          hasErrors: !report.valid,
          errorSummary: summarizeErrors(report),
        })
      );
    } catch {
      // best-effort — the check result below is what actually matters
    }
  }

  // Persist every program from this check to D1, then read the same
  // window back — report.timeline_programs (what the Analyse tab's
  // frise actually renders) comes from that re-read, not from the raw
  // in-memory pivot, so the display genuinely reflects D1 rather than
  // just happening to match it. Awaited (not ctx.waitUntil) precisely
  // because the re-read below depends on the write having landed —
  // same reasoning as the sources upsert above. Falls back to the raw
  // pivot (reshaped identically) if D1 is unavailable or the
  // insert/query fails, so the timeline still works without D1 — just
  // not truly D1-sourced in that case.
  report.timeline_programs = toTimelineShape(pivot?.programs);
  // Declared here, outside the try block below, so it stays defined
  // for the final return even if something earlier in that block
  // (e.g. insertPrograms itself) throws before ever reaching the
  // identity-resolution call — the outer catch right below is itself
  // silent too, same best-effort posture as everything else in this
  // D1 block.
  let identityResolutionFailed = false;
  if (pivot?.programs?.length && env.DB) {
    try {
      // Attach has_error (from Doctor's own validation, already
      // computed into report.programs above) to each program before
      // insert — see migrations/0003_error_flag.sql. Correlated by
      // raw_index: runDoctor() builds report.programs 1:1 from
      // pivot.programs in the same order, keyed on that same field.
      const errorByIndex = new Map();
      for (const p of report.programs || []) {
        if (hasErrorFlag(p.flags)) errorByIndex.set(p.index, true);
      }
      const programsForInsert = pivot.programs.map((p) => ({
        ...p,
        has_error: errorByIndex.has(p.raw_index),
      }));

      const checkedAt = new Date().toISOString();
      await markAsync('db-insert', () =>
        insertPrograms(env.DB, {
          programs: programsForInsert,
          channelId: pivot.source.channel_id,
          channelUuid: resolvedSource?.id || null,
          channelName: pivot.source.channel_name,
          provider: pivot.source.provider,
          format,
          sourceUrl: url || null,
          checkedAt,
        })
      );

      const channelId = pivot.source.channel_id;

      // Resolves stable program_ids for this batch — a genuinely
      // separate concern from the insert-only write above (programs
      // itself is never mutated here beyond its own program_id
      // column, see models/program-identities.js's own header).
      // Awaited (this function has no ctx.waitUntil available, unlike
      // some other best-effort side writes elsewhere in this
      // codebase) but wrapped defensively: identity resolution is
      // additive value on top of a check that has already succeeded
      // by this point, never a reason to fail the whole check if it
      // itself hits an unexpected error.
      //
      // Cédric, 2026-09-08, real production evidence: this silent
      // swallow is exactly why a missing D1 migration (0016 — see its
      // own comment) went unnoticed for a day and a half — every
      // single channel's own identity resolution failed on every
      // check, with genuinely nothing visible anywhere until the Ad
      // Server itself reported 0 results. The check itself still
      // correctly stays best-effort (never thrown further, never
      // fails an otherwise-successful check) — but the caller now
      // gets told whether this happened, so refreshAllChannels
      // (routes/programs.js) can surface it in the cron log instead
      // of it staying invisible again next time.
      try {
        await resolveProgramIdentities(env.DB, { channelId, checkedAt, programs: programsForInsert });
      } catch (e) {
        identityResolutionFailed = true;
        // best-effort — a failed resolution just means this batch's
        // programs stay without a program_id until the next check
        // retries it, never a reason to surface an error for a check
        // that already succeeded. console.error rather than fully
        // silent now: cheap, and gives wrangler tail a real trace even
        // outside the cron path (a manual "Actualiser" click hits this
        // same code) without changing the check's own success.
        console.error('[doctor] resolveProgramIdentities failed for', channelId, ':', e && e.message ? e.message : String(e));
      }

      // Cédric, 2026-09-25: "il faut dedoublonner et netoyer la base
      // des doublons, c'est ingerable" — this is the "dedoublonner"
      // half (the one-off "nettoyer" pass across existing production
      // data was run separately, see collapseRedundantProgramSnapshotsForChannel's
      // own comment, models/programs.js, for the full real numbers).
      // Runs after EVERY check, cron or manual "Actualiser" alike, so
      // the insert-only table this check just wrote a fresh snapshot
      // into never gets the chance to re-accumulate the same
      // redundancy between now and the next 90-day retention pass.
      // Best-effort, same posture as resolveProgramIdentities right
      // above: never allowed to fail a check that has already
      // succeeded and already persisted real data.
      try {
        await collapseRedundantProgramSnapshotsForChannel(env.DB, channelId);
      } catch (e) {
        console.error('[doctor] collapseRedundantProgramSnapshotsForChannel failed for', channelId, ':', e && e.message ? e.message : String(e));
      }

      const starts = pivot.programs.map((p) => (p.start ? Date.parse(p.start) : NaN)).filter((t) => !Number.isNaN(t));
      const ends = pivot.programs.map((p) => (p.end ? Date.parse(p.end) : NaN)).filter((t) => !Number.isNaN(t));
      // Skipped under lean mode (see runCheckAndPersist's own params
      // above) — neither the cron nor the "Actualiser" button's lean
      // response ever reads report.timeline_programs; only a live
      // /doctor check (rendered straight into the Timeline) needs it.
      if (!lean && channelId && starts.length && ends.length) {
        // queryProgramsInRange uses strict inequalities (end_at > since,
        // start_at < until). Padding by 1s keeps boundary-touching
        // programs from being silently excluded — real feeds have
        // zero-duration entries (tickers, "permanent" items — see
        // "Playout" flavor) whose start can land exactly on the computed max end,
        // which a tight, unpadded window would cut out.
        const sinceIso = new Date(Math.min(...starts) - 1000).toISOString();
        const untilIso = new Date(Math.max(...ends) + 1000).toISOString();
        report.timeline_programs = await markAsync('db-requery', () =>
          queryProgramsInRange(env.DB, { channelId, sinceIso, untilIso, limit: 2000 })
        );
      }

      // The furthest-in-the-future point D1 now has coverage for on
      // this channel — recomputed fresh right after THIS check's own
      // insert lands, so a just-imported feed with days of future
      // programming shows up in the cartouche immediately rather than
      // waiting for a separate query. Cédric's own request, once he
      // confirmed the underlying navigation already worked but wasn't
      // visible anywhere (getLatestEpgDate, models/programs.js).
      // Best-effort — falls through to the outer catch, same posture
      // as everything else in this D1 block.
      if (pivot?.source?.channel_id) {
        report.latest_epg_date = await getLatestEpgDate(env.DB, pivot.source.channel_id);
      }
    } catch {
      // best-effort — report.timeline_programs already has the raw-pivot fallback set above
    }
  }

  const totalMs = timings.reduce((sum, t) => sum + t.ms, 0);
  timings.push({ name: 'total', ms: totalMs });

  return { report, timings, identityResolutionFailed };
}

export async function handleDoctor(request, env, auth) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps de requête JSON invalide.' }, 400);
  }

  const { content } = body || {};
  const url = (body?.url || '').trim() || undefined;
  if (!url && !content) {
    return json({ error: 'Fournissez soit "url" soit "content".' }, 400);
  }

  // Snapshot of every channel_id already known BEFORE this check runs
  // — used below to tell "a genuinely new channel" (gated by
  // canAddChannels) apart from "an existing channel the caller just
  // isn't allowed to see" (gated by channelIds regardless of
  // canAddChannels) once we know what this url/content actually
  // parses to. Best-effort: a KV hiccup here degrades to treating
  // everything as "new", which only makes the canAddChannels gate
  // slightly stricter than it needs to be — never the reverse.
  const knownChannelIdsBefore = env.EPGDOCTOR_USERS
    ? new Set((await listSources(env.EPGDOCTOR_USERS).catch(() => [])).map((s) => s.channelId).filter(Boolean))
    : new Set();

  let result;
  try {
    result = await runCheckAndPersist(env, { url, content });
  } catch (e) {
    return json(fetchFailureBody(e), 502);
  }

  // Permission check happens AFTER the parse, not before — there's no
  // way to know a url/content's channel_id without having already
  // parsed it. By this point runCheckAndPersist may already have
  // written a KV source record and/or D1 program rows for this
  // channel: accepted as a deliberate, narrow tradeoff rather than
  // building a full rollback for a rare rejected-request path. The
  // property that actually matters for someone who shouldn't see this
  // channel — that they never receive its data in THIS response — is
  // what's enforced unconditionally below, regardless of what got
  // written server-side in the process.
  const channelId = result.report?.channel?.channel_id;
  if (channelId) {
    if (channelForbidden(auth, channelId)) {
      return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
    }
    if (!knownChannelIdsBefore.has(channelId) && !auth.canAddChannels) {
      return json({ error: 'Vous n\u2019avez pas le droit d\u2019ajouter une nouvelle chaîne — seules les chaînes déjà mémorisées et auxquelles vous avez accès peuvent être vérifiées.' }, 403);
    }
  }

  return json(result.report, 200, { 'Server-Timing': serverTimingHeader(result.timings) });
}
