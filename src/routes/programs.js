// routes/programs.js — read access to the programs table: db-stats
// (master-only diagnostic), channel-history (timeline extension),
// channel-dna (DNA aggregated over a week or the full retention
// window), channel-heatmap (weekly density/freshness/quality grid),
// and channel-refresh (manual "refresh" button — reruns the check for
// an already-memorized channel by channel_id, no URL retyping). All at
// the /doctor auth tier — none are master-only, they only ever read or
// refresh program data already scoped to a channel the caller already
// knows about (from a prior check or the channel picker).

import { getDbStats, queryProgramsInRange, getLatestEpgDate, getLatestEpgDatesBatch, deleteDuplicatePrograms, diagnoseDuplicatePrograms, collapseRedundantProgramSnapshots, collapseDuplicateIdentitySlots, diagnoseChannelIdentityCoverage, RETENTION_DAYS } from '../models/programs.js';
import { listSources, touchSourceLastChecked, resolveChannelId } from '../models/sources.js';
import { runCheckAndPersist, fetchFailureBody } from './doctor.js';
import { buildDna } from '../lib/dna.js';
import { buildHeatmap } from '../lib/heatmap.js';
import { json, requireD1, requireKv, channelForbidden, readDb } from '../lib/http.js';
import { getCronLog } from '../lib/cron-log.js';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const DNA_QUERY_LIMIT = 10000; // 180 jours de rétention (était 5000 pour 90) // aggregating up to 90 days needs more headroom than a single 6h timeline extension
const HEATMAP_QUERY_LIMIT = 5000; // one week is far denser per-day than 90d/week for DNA, but same order of magnitude worst case
const DEFAULT_DNA_TREND_PERIODS = 7;
const MAX_DNA_TREND_PERIODS = 12; // a sparkline is a glance, not a chart to scroll through — bounded generously above the client's own default

// A "weekly view" should mean an actual calendar week (Monday through
// Sunday), not "whatever 7-day span happens to start on the date the
// person picked". Snaps any timestamp back to 00:00 UTC on the Monday
// of its own week — applied server-side so the guarantee holds
// regardless of what the client sends (a stale client, a direct API
// call, a non-Monday default that slipped through). getUTCDay(): 0=Sun
// ... 6=Sat; Sunday needs -6 to reach ITS OWN week's Monday, not +1
// (which would land on the FOLLOWING Monday).
function snapToMondayMs(ms) {
  const d = new Date(ms);
  const day = d.getUTCDay();
  const daysSinceMonday = day === 0 ? 6 : day - 1;
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - daysSinceMonday);
  return d.getTime();
}

// Safety cap for the scheduled channel refresh (see refreshAllChannels
// below). Cédric, 2026-09-03: "notre cron de rafraîchissement n'est
// tjrs pas optimal. j'ai pris l'abonnement payant, donc les D1 et KV
// ne sont plus si limités." Confirmé contre la documentation
// Cloudflare actuelle (juillet 2026) plutôt que supposé : sur le
// plan Workers payant, le budget CPU d'un Cron Trigger déclenché à un
// intervalle >= 1h passe de 10ms (plan gratuit) à 15 MINUTES — un
// facteur ~90 000x, pas juste "un peu plus". C'est très précisément
// la contrainte qui avait forcé ce cap à 1 seule chaîne (voir le
// vrai historique ci-dessous) : elle n'existe simplement plus sur ce
// plan.
//
// Historique complet, pour ne pas revenir en arrière par erreur.
// Cédric, 2026-08-28, real production evidence via GET
// /admin/cron-log: every single channel-refresh run had a real
// started_at but NEVER a completed_at, and NEVER an error either —
// exactly the signature of a hard platform CPU-limit termination
// (Cloudflare's free-plan ~10ms CPU budget per invocation), which
// kills the Worker before it can even reach runScheduledWithLog's own
// try/catch (index.js) to log a failure. The previous cap (20
// channels, even in lean mode — see runCheckAndPersist's own lean
// flag below) was still enough real parsing work in one invocation to
// hit that wall reliably, every single run, with zero visible errors
// to point at it. One channel per invocation was the only value that
// reliably stayed under a budget this tight, with the cron itself
// relaxed from every 12h to hourly (0 * * * *, wrangler.toml) to
// compensate — a full rotation across every memorized channel took
// roughly (channel count) hours instead of never completing at all.
//
// Nouvelle valeur : une vraie marge confortable au-dessus des 33
// chaînes actuelles pour permettre une croissance sans reconfig,
// tout en restant un vrai plafond explicite plutôt que withUrl.length
// sans borne — un vrai garde-fou contre un scénario pathologique
// futur (ex. un bug ailleurs créant des centaines de sources d'un
// coup) reste une bonne pratique même avec un budget CPU généreux.
// lean:true (plus bas) reste inchangé — jamais lié au plan Workers,
// simplement du vrai travail (dna/timeline_programs) dont le cron
// n'a jamais eu besoin.
//
// 2026-09-25 : le cron lui-même repasse d'horaire à quotidien
// (wrangler.toml — Cédric : "le check peut etre quotiden sans pb,
// aucun besoin toutes les heures car on peut le forcer si besoin") —
// ce plafond de 500 reste inchangé, il n'a jamais été le facteur
// limitant dans les faits : une exécution complète sur les 43 chaînes
// actuelles prend ~2-3 minutes en pratique, très loin des 15 minutes
// de budget CPU du plan payant, que ce soit toutes les heures ou une
// fois par jour.
const MAX_CHANNELS_PER_CRON_RUN = 500;

export async function handleDbStats(request, env) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;
  return json(await getDbStats(env.DB));
}

// POST /admin/cleanup-duplicate-programs — Cédric, 2026-09-07: real
// production evidence (Canal 32's own /channel-heatmap and
// /channel-history JSON, pasted in full) showed dozens of rows
// sharing the exact same channel_id/title/start_at/end_at/checked_at,
// already sitting in D1 from before insertPrograms' own
// dedup-at-insert fix (1.9.34) existed — that fix only ever prevents
// FUTURE duplicate writes, and (corrected here after Cédric re-ran
// "Actualiser" and genuinely saw no change at all) a live feed
// generally never re-reports a time slot already in the past, so
// these old rows are never naturally superseded. One-time, global
// cleanup (see deleteDuplicatePrograms's own comment, models/programs.js,
// for the full real reasoning) — master-only since it's a genuine
// destructive DELETE against production data, even though every
// group's own single lowest-rowid row always survives.
export async function handleCleanupDuplicatePrograms(request, env) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;
  try {
    const result = await deleteDuplicatePrograms(env.DB);
    return json(result);
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

// GET /admin/diagnose-duplicate-programs — Cédric, 2026-09-07:
// "tjrs deleted 0" even after the fix. A real, read-only diagnostic
// (never deletes anything) rather than another speculative fix: shows
// exactly how many DISTINCT checked_at and program_id values exist
// among the rows sharing a real (channel_id, start_at, end_at) group —
// directly confirms or refutes whether these are same-check
// duplicates (deleteDuplicatePrograms's own real target) or separate
// real checks over time that were never collapsed for some other
// reason.
export async function handleDiagnoseDuplicatePrograms(request, env, url) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;
  const channelId = url.searchParams.get('channel_id') || null;
  try {
    const result = await diagnoseDuplicatePrograms(env.DB, 20, channelId);
    return json(result);
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

// GET /admin/diagnose-channel-identity — Cédric, 2026-09-08: real
// production evidence — the Ad Server genuinely gets 0 results from
// /v1/api/channels/context for a real channel whose own Frise/Analyse
// tab shows real programs fine. See diagnoseChannelIdentityCoverage's
// own comment (models/programs.js) for the full real reasoning: this
// confirms or refutes, for ONE specific channel, whether its most
// recent check's own program_id assignment genuinely failed.
export async function handleDiagnoseChannelIdentity(request, env, url) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;
  const channelId = url.searchParams.get('channel_id');
  const channelUuid = url.searchParams.get('channel_uuid');
  const { channelId: resolved, error, errorCode } = await resolveChannelId(env.EPGDOCTOR_USERS, { channelId, channelUuid });
  if (error) return json({ error, code: errorCode }, errorCode === 'MISSING_PARAM' ? 400 : 404);
  try {
    const result = await diagnoseChannelIdentityCoverage(env.DB, resolved);
    return json(result);
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

// POST /admin/collapse-redundant-programs — Cédric, 2026-09-08:
// real production evidence (channel "Ina 70"): 133 rows for the same
// exact slot, but only ONE real identity among them — genuinely
// redundant re-confirmations, never real changes. See
// collapseRedundantProgramSnapshots's own comment (models/programs.js)
// for the full real reasoning on why this is safe: it changes nothing
// about what queryProgramsInRange already displays, it only removes
// physical rows that were already invisible to every real read.
export async function handleCollapseRedundantPrograms(request, env) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;
  try {
    const result = await collapseRedundantProgramSnapshots(env.DB);
    return json(result);
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

// POST /admin/collapse-duplicate-identity-slots — Cédric, 2026-09-08:
// real production evidence (Canal 32): rows sharing the exact same
// slot but with as many distinct program_ids as rows — the real
// leftover fossils of the pre-1.9.36 identity bug, never retroactively
// merged by that fix. See collapseDuplicateIdentitySlots's own
// comment (models/programs.js) for the full real reasoning.
export async function handleCollapseDuplicateIdentitySlots(request, env) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;
  try {
    const result = await collapseDuplicateIdentitySlots(env.DB);
    return json(result);
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

// GET /admin/cron-log — the diagnostic view for lib/cron-log.js's own
// KV-backed record of every cron invocation. Master-only, same
// convention as /admin/db-stats right above — this exposes execution
// timing/outcome, not per-channel content, but it's still internal
// operational detail rather than something every authenticated
// session needs to see.
export async function handleGetCronLog(request, env, auth) {
  const kvError = requireKv(env);
  if (kvError) return kvError;
  const log = await getCronLog(env.EPGDOCTOR_USERS);
  // Most-recent-first for a person actually reading this — the log
  // itself is stored oldest-first (append order), reversed only here
  // at the response boundary rather than changing the storage
  // convention every other function in lib/cron-log.js already relies on.
  return json({ runs: [...log].reverse() });
}

export async function handleChannelHistory(request, env, url, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const channelId = url.searchParams.get('channel_id');
  const since = url.searchParams.get('since');
  const until = url.searchParams.get('until');
  if (!channelId || !since || !until) {
    return json({ error: 'Paramètres requis : channel_id, since, until (ISO 8601).' }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }
  if (Number.isNaN(Date.parse(since)) || Number.isNaN(Date.parse(until))) {
    return json({ error: 'since/until doivent être des dates ISO 8601 valides.' }, 400);
  }
  // Cédric, 2026-08-26 : nouvelle vue "Semaine" (onglet Analyse) —
  // réutilise cette route existante plutôt qu'une nouvelle quasi
  // identique, avec un vrai `limit` optionnel : le défaut de
  // queryProgramsInRange (500) suffit à la Frise (Check tab, un
  // relevé ponctuel) mais peut être trop court pour une semaine
  // complète sur une chaîne dense — la vue Semaine demande le même
  // plafond que la Heatmap (HEATMAP_QUERY_LIMIT, 5000) pour la même
  // fenêtre de 7 jours. `truncated` (même convention que
  // handleChannelHeatmap/handleChannelDna juste au-dessus) signale
  // si le vrai plafond a été atteint.
  const limitParam = url.searchParams.get('limit');
  const parsedLimit = limitParam ? Number(limitParam) : NaN;
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : 500;

  let programs;
  try {
    programs = await queryProgramsInRange(readDb(env, request), { channelId, sinceIso: since, untilIso: until, limit });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
  return json({ programs, truncated: programs.length >= limit });
}

// GET /channel-latest-epg-date — a deliberately tiny, standalone route
// (a single MAX(end_at) query, models/programs.js's own
// getLatestEpgDate) so a channel picked from the memorized-channels
// grid can show "EPG disponible jusqu'au" the same way a fresh check
// or refresh already does, without a full re-check and without
// enriching EVERY channel returned by GET /sources — that would
// multiply this query across however many channels are memorized on
// every single grid load, working directly against the CPU-budget
// reduction just applied to the cron (1.7.37). Called once, only for
// the ONE channel actually being opened, fire-and-forget from the
// client so it never blocks the header's initial render (see
// client/channels.js's patchLatestEpgDateLine).
export async function handleGetLatestEpgDate(request, env, url, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const channelId = url.searchParams.get('channel_id');
  if (!channelId) {
    return json({ error: 'Paramètre requis : channel_id.' }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  let latestEpgDate = null;
  try {
    latestEpgDate = await getLatestEpgDate(readDb(env, request), channelId);
  } catch {
    // best-effort — the line simply won't show rather than erroring the whole request
  }
  return json({ latest_epg_date: latestEpgDate });
}

// POST /channels-latest-epg-dates — the real batch counterpart above,
// for the new fixed channel sidebar (>3 memorized channels — Cédric,
// 2026-08-25): every row shows its own EPG max date, so the client
// needs all of them at once, not one at a time. A real POST with a
// JSON body (not GET with a query string) since the channel_id list
// can genuinely be long — URLs have real length limits a GET-based
// design would risk hitting, a request body doesn't.
export async function handleGetLatestEpgDatesBatch(request, env, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps de requête JSON invalide.' }, 400);
  }
  const requested = Array.isArray(body?.channel_ids) ? body.channel_ids.filter((id) => typeof id === 'string' && id) : null;
  if (!requested || !requested.length) {
    return json({ error: 'Paramètre requis : channel_ids (tableau non vide).' }, 400);
  }
  // Defensive, not the primary access control — the real list a
  // caller sends normally already comes straight from their own
  // GET /sources response (itself already scoped by resolveAuth), so
  // this should rarely filter anything in practice. Silently drops
  // anything not authorized rather than rejecting the whole batch —
  // one channel outside scope shouldn't block the dates for every
  // other legitimate one in the same request.
  const allowed = requested.filter((id) => !channelForbidden(auth, id));

  let latestEpgDates = {};
  try {
    latestEpgDates = await getLatestEpgDatesBatch(readDb(env, request), allowed);
  } catch {
    // best-effort — an empty result just means no dates show yet, not a broken page
  }
  return json({ latest_epg_dates: latestEpgDates });
}

export async function handleChannelDna(request, env, url, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const channelId = url.searchParams.get('channel_id');
  const range = url.searchParams.get('range'); // 'week' | '90d'
  if (!channelId) {
    return json({ error: 'Paramètre requis : channel_id.' }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  let sinceIso, untilIso;
  if (range === 'week') {
    const weekStart = url.searchParams.get('week_start');
    if (!weekStart || Number.isNaN(Date.parse(weekStart))) {
      return json({ error: 'week_start (ISO, date de début) requis pour range=week.' }, 400);
    }
    const startMs = snapToMondayMs(Date.parse(weekStart));
    sinceIso = new Date(startMs).toISOString();
    untilIso = new Date(startMs + WEEK_MS).toISOString();
  } else if (range === '90d') {
    untilIso = new Date().toISOString();
    sinceIso = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  } else {
    return json({ error: "range doit être 'week' ou '90d'." }, 400);
  }

  let programs;
  try {
    programs = await queryProgramsInRange(readDb(env, request), { channelId, sinceIso, untilIso, limit: DNA_QUERY_LIMIT });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
  const dna = buildDna({ programs });
  // programs.length hitting the cap is a reasonable (if imperfect)
  // truncation signal — cheap to compute, and far better than silently
  // under-representing a busy channel's 90-day DNA without any hint.
  const truncated = programs.length >= DNA_QUERY_LIMIT;
  return json({ dna, range: { since: sinceIso, until: untilIso }, truncated });
}

// Cache court (Cache API de Cloudflare, par datacenter) pour les réponses
// d'analyse lourdes mais qui bougent peu. Appelé APRÈS les contrôles
// d'accès : la clé ne contient donc jamais d'identité, la réponse est
// la même pour tout appelant autorisé sur cette chaîne. Absent hors
// Workers (tests Node) ou sur workers.dev : on calcule simplement.
const ANALYSIS_CACHE_TTL_S = 300;
async function withShortCache(bypass, cacheKeyPath, compute) {
  if (bypass || typeof caches === 'undefined' || !caches.default) return compute();
  const key = new Request('https://es-epgdoctor-cache.internal' + cacheKeyPath);
  try {
    const hit = await caches.default.match(key);
    if (hit) {
      const res = new Response(hit.body, hit);
      res.headers.set('X-ES-Cache', 'hit');
      return res;
    }
  } catch { /* cache indisponible : on calcule */ }
  const res = await compute();
  if (res && res.status === 200) {
    try {
      const copy = res.clone();
      const cached = new Response(copy.body, copy);
      cached.headers.set('Cache-Control', 'public, max-age=' + ANALYSIS_CACHE_TTL_S);
      await caches.default.put(key, cached);
    } catch { /* ne bloque jamais la réponse */ }
  }
  return res;
}

/**
 * GET /channel-dna-trend?channel_id=...&week_start=...[&periods=N]
 *
 * A short series of consecutive WEEKS ending at (and including) the
 * currently selected one, oldest first — feeds sparklines in the DNA
 * KPI cards (Ampleur du catalogue, Taux de rediffusion, Concentration
 * du catalogue). Week-only: DNA's own scope selector never offers a
 * day mode at all, and "90 jours" has the same limitation the Content
 * tab's own trend already has — no earlier data exists within this
 * app's 90-day retention window to compare a "previous 90d" against,
 * so there's nothing to trend for that scope either.
 *
 * One buildDna() call PER WEEK — reuses the same tested aggregation
 * logic rather than a parallel lightweight implementation, at the
 * cost of computing fields this trend doesn't use (categories,
 * dayparts, franchise groups...). Acceptable at this scale: a handful
 * of weeks, each a bounded slice of an already-capped program set —
 * not worth a second, leaner code path just for 3 numbers.
 */
export async function handleChannelDnaTrend(request, env, url, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const channelId = url.searchParams.get('channel_id');
  if (!channelId) {
    return json({ error: 'Paramètre requis : channel_id.' }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  const weekStart = url.searchParams.get('week_start');
  if (!weekStart || Number.isNaN(Date.parse(weekStart))) {
    return json({ error: 'week_start (ISO, date de début) requis.' }, 400);
  }

  let periodsCount = parseInt(url.searchParams.get('periods'), 10);
  if (!Number.isFinite(periodsCount) || periodsCount < 2) periodsCount = DEFAULT_DNA_TREND_PERIODS;
  periodsCount = Math.min(periodsCount, MAX_DNA_TREND_PERIODS);

  const anchorMondayMs = snapToMondayMs(Date.parse(weekStart));
  const periods = [];
  for (let i = periodsCount - 1; i >= 0; i--) {
    const weekMs = anchorMondayMs - i * WEEK_MS;
    periods.push({
      sinceIso: new Date(weekMs).toISOString(),
      untilIso: new Date(weekMs + WEEK_MS).toISOString(),
      label: new Date(weekMs).toISOString().slice(0, 10),
    });
  }

  const bypassCache = request?.headers?.get('x-d1-fresh') === '1';
  return withShortCache(
    bypassCache,
    '/channel-dna-trend?c=' + encodeURIComponent(channelId) + '&w=' + periods[0].label + '&n=' + periodsCount + '&a=' + periods[periods.length - 1].label,
    () => computeDnaTrend(readDb(env, request), channelId, periods)
  );
}

async function computeDnaTrend(db, channelId, periods) {
  const sinceIso = periods[0].sinceIso;
  const untilIso = periods[periods.length - 1].untilIso;

  let programs;
  try {
    programs = await queryProgramsInRange(db, { channelId, sinceIso, untilIso, limit: DNA_QUERY_LIMIT, light: true });
  } catch (e) {
    return json({ error: e.message }, 500);
  }

  const trend = periods.map((period) => {
    const periodPrograms = programs.filter((p) => p.start >= period.sinceIso && p.start < period.untilIso);
    const dna = buildDna({ programs: periodPrograms });
    return {
      label: period.label,
      unique_title_count: dna ? dna.unique_title_count : 0,
      // repetition_rate_pct (occurrence-weighted), NOT repeat_airtime_pct
      // (minute-weighted) — matches the BIG value the "Taux de
      // rediffusion" KPI card actually displays (repeat_airtime_pct
      // only ever appears in that card's own foot text), so the
      // sparkline tracks the same number the card's own value shows
      // rather than a different, merely similarly-named one.
      repetition_rate_pct: dna ? dna.repetition_rate_pct : null,
      top5_airtime_pct: dna ? dna.top5_airtime_pct : null,
    };
  });

  const truncated = programs.length >= DNA_QUERY_LIMIT;
  return json({ trend, truncated });
}

export async function handleChannelHeatmap(request, env, url, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const channelId = url.searchParams.get('channel_id');
  const weekStart = url.searchParams.get('week_start');
  if (!channelId || !weekStart || Number.isNaN(Date.parse(weekStart))) {
    return json({ error: 'Paramètres requis : channel_id, week_start (ISO, date de début).' }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  const weekStartMs = snapToMondayMs(Date.parse(weekStart));
  const sinceIso = new Date(weekStartMs).toISOString();
  const untilIso = new Date(weekStartMs + WEEK_MS).toISOString();

  let programs;
  try {
    programs = await queryProgramsInRange(readDb(env, request), { channelId, sinceIso, untilIso, limit: HEATMAP_QUERY_LIMIT, light: true });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
  const heatmap = buildHeatmap(programs, weekStartMs);
  const truncated = programs.length >= HEATMAP_QUERY_LIMIT;
  return json({ heatmap, range: { since: sinceIso, until: untilIso }, truncated });
}

export async function handleChannelRefresh(request, env, auth) {
  const kvError = requireKv(env);
  if (kvError) return kvError;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps de requête JSON invalide.' }, 400);
  }
  const channelId = body?.channel_id;
  if (!channelId) {
    return json({ error: 'Paramètre requis : channel_id.' }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  // The button lives in the Analyse header, which only ever knows a
  // channel_id (not a source id or URL) — reachable equally whether
  // that view was entered via a fresh check or the memorized channel
  // picker. Look the URL up from the same catalog the picker itself
  // reads, so there's exactly one place that maps channel -> URL.
  const sources = await listSources(env.EPGDOCTOR_USERS);
  const source = sources.find((s) => s.channelId === channelId);
  if (!source) {
    return json({ error: 'Aucune source mémorisée pour ce channel_id — impossible de savoir quelle URL re-vérifier.' }, 404);
  }

  let result;
  try {
    // lean: true — this route's own response below never reads
    // report.dna or report.timeline_programs, only program_count/
    // issues_count/valid/latest_epg_date — skipping those two
    // computations reduces per-check CPU work, relevant on the free
    // Workers plan's tight budget.
    result = await runCheckAndPersist(env, { url: source.url, lean: true });
  } catch (e) {
    return json(fetchFailureBody(e), 502);
  }

  // Lean response on purpose — the caller already has its own Frise/
  // Heatmap/ADN views wired to re-fetch from D1 via channel_id; it
  // doesn't need the full check report (raw preview, pivot sample,
  // etc.) just to know the refresh happened and roughly what it found.
  return json({
    ok: true,
    checked_at: new Date().toISOString(),
    program_count: result.report.summary?.program_count ?? null,
    issues_count: result.report.issues?.length ?? 0,
    valid: result.report.valid ?? null,
    latest_epg_date: result.report.latest_epg_date ?? null,
  });
}

/**
 * Called from the scheduled (cron) handler — see src/index.js and
 * wrangler.toml's second [triggers] entry. Refetches every memorized
 * channel's source URL and persists it, same underlying pipeline as a
 * manual check — the insert-only + dedup-at-read model (see
 * models/programs.js) already handles "what's new" correctly without
 * any separate diffing logic here. Best-effort per channel: one
 * broken feed (dead URL, provider outage) must not stop the rest.
 *
 * Three distinct outcomes, not a plain succeeded/failed binary —
 * `invalid` (the check RAN and lastCheckedAt updated, but the feed
 * itself failed to parse) is a real, separate state from `failed` (the
 * check itself threw — network error, timeout). Collapsing these two
 * was the second half of Cédric's report: a channel whose feed starts
 * returning malformed content would previously be silently counted as
 * "succeeded" here (runCheckAndPersist never throws on a parse
 * failure, see its own updated comment) while ALSO never getting
 * lastCheckedAt updated at all (the bug fixed there) — meaning it
 * could go stale indefinitely with the cron's own bookkeeping actively
 * reporting nothing wrong. Now it shows up here as `invalid`, with the
 * actual reason recorded in `failures`.
 */
export async function refreshAllChannels(env) {
  if (!env.EPGDOCTOR_USERS || !env.DB) return { attempted: 0, succeeded: 0, invalid: 0, failed: 0, identityFailures: 0, failures: [] };

  const sources = await listSources(env.EPGDOCTOR_USERS);
  // Stalest-first rotation, not creation-order truncation. New sources
  // are appended to the index (see upsertSource in models/sources.js),
  // so a plain slice(0, N) always picked the SAME oldest N channels on
  // every single run — anything past position N (by creation order)
  // was silently never refreshed by the cron at all, only by a manual
  // check. Confirmed as the real cause of channels showing an 11h+
  // "dernière vérification" despite the 6h cron schedule, on any
  // deployment with more than MAX_CHANNELS_PER_CRON_RUN saved channels.
  // Sorting by lastCheckedAt ascending (missing/never-checked treated
  // as infinitely stale, sorting first) means every run prioritizes
  // whichever channels have gone longest without a check, so the
  // whole set naturally rotates through coverage over successive runs
  // instead of some channels being permanently starved.
  const withUrl = sources
    .filter((s) => s.url)
    .sort((a, b) => {
      const aTime = a.lastCheckedAt ? Date.parse(a.lastCheckedAt) : -Infinity;
      const bTime = b.lastCheckedAt ? Date.parse(b.lastCheckedAt) : -Infinity;
      // Genuinely-present pre-existing bug, surfaced 2026-08-28 while
      // adapting this cron's own test suite to the new 1-channel cap:
      // -Infinity - (-Infinity) is NaN, not 0 — a comparator that can
      // return NaN has unspecified, engine-dependent sort behavior in
      // JS. Two never-checked channels (both -Infinity) hit this on
      // every real run right after a fresh deployment with several
      // brand-new channels added at once — real non-determinism in
      // who gets picked, not just a harmless tie. Explicit equality
      // check first avoids ever handing the comparator a NaN.
      if (aTime === bTime) return 0;
      return aTime - bTime;
    })
    .slice(0, MAX_CHANNELS_PER_CRON_RUN);

  let succeeded = 0;
  let invalid = 0;
  let failed = 0;
  // Cédric, 2026-09-08, real production evidence: a missing D1
  // migration (0016) made resolveProgramIdentities fail silently for
  // EVERY channel's EVERY check for a day and a half — nothing
  // visible anywhere until the Ad Server itself reported 0 results
  // from a downstream endpoint that depends on it. runCheckAndPersist
  // now reports this per-check (see its own comment,
  // routes/doctor.js); aggregated here so a systemic failure like
  // this one is visible in GET /admin/cron-log the very next run,
  // not discovered a day and a half later by an external partner.
  let identityFailures = 0;
  const failures = [];
  for (const source of withUrl) {
    try {
      // runCheckAndPersist returns { report, timings } — the actual
      // Doctor report lives one level down, not at the top.
      // lean: true — the cron only reads report.valid/issues below,
      // never dna or timeline_programs. Skipping those two expensive
      // computations across up to MAX_CHANNELS_PER_CRON_RUN channels
      // in one invocation is a real, direct reduction in the CPU
      // budget a single cron run needs on the free Workers plan —
      // Cédric's own report of channels sitting unrefreshed despite
      // the 6h schedule, even after the earlier pivot/upsertSource
      // and stalest-first-rotation fixes, points at exactly this: a
      // CPU-limit kill is a hard platform termination that never
      // reaches this loop's own try/catch, staying invisible however
      // much error logging exists inside it.
      const { report, identityResolutionFailed } = await runCheckAndPersist(env, { url: source.url, lean: true });
      if (identityResolutionFailed) identityFailures++;
      if (report && report.valid === false) {
        invalid++;
        const reason = (report.issues && report.issues[0] && report.issues[0].message) || 'flux invalide';
        failures.push({ name: source.name, url: source.url, kind: 'invalid', reason });
      } else {
        succeeded++;
      }
    } catch (e) {
      failed++;
      failures.push({ name: source.name, url: source.url, kind: 'threw', reason: e && e.message ? e.message : 'erreur inconnue' });
      // Advances lastCheckedAt even on a genuine throw — see
      // touchSourceLastChecked's own comment (models/sources.js) for
      // why this matters now: without it, a persistently-unreachable
      // channel would monopolize every future run under the new
      // 1-channel-per-invocation cap, never letting any other channel
      // rotate through. Best-effort — a failure here must never mask
      // the real failure already recorded above.
      try {
        await touchSourceLastChecked(env.EPGDOCTOR_USERS, source.id);
      } catch {
        // best-effort — the channel simply won't rotate away this one time
      }
    }
  }
  return { attempted: withUrl.length, succeeded, invalid, failed, identityFailures, failures };
}

