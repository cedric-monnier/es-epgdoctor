// sources.js
// Remembers EPG source URLs so Cédric never retypes them — auto-saved
// every time /doctor successfully parses a URL-based check. Shared
// catalog (not per-user): whoever runs a check benefits everyone else's
// saved list, since this is about the EPG catalog, not personal prefs.
//
// Doubles as the "memorized channels" catalog surfaced by the channel
// picker grid (see client/channels.js) — channelId + logoUrl exist
// specifically for that: pick a channel, land in Analyse reading
// straight from D1, no fresh fetch/parse needed for something already
// tracked.
//
// Reuses the same EPGDOCTOR_USERS KV namespace as users.js rather than
// provisioning a second namespace — distinct key prefixes keep the two
// data sets apart with zero collision risk:
//   source:<id>        -> { id, url, name, provider, format, channelId, logoUrl, playerUrl, createdAt, lastCheckedAt }
//   sourceurl:<sha256>  -> id                         (dedup index, hashed
//                          because raw URLs can exceed KV key limits)
//   sources:index       -> [id, id, ...]

import { listUsers, updateUser } from './users.js';
import { removeChannelFromApiKeys } from './api-keys.js';

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function getIndex(kv) {
  const raw = await kv.get('sources:index');
  return raw ? JSON.parse(raw) : [];
}

async function saveIndex(kv, ids) {
  await kv.put('sources:index', JSON.stringify(ids));
}

/**
 * Direct lookup by the app's own canonical id (channel_uuid) — a
 * single kv.get, not listSources()+find() (which loads every
 * memorized channel just to find one). Cédric's explicit complaint
 * (2026-08-25): channel_id (the raw provider value — spaces, mixed
 * case, no uniqueness guarantee across providers) is too fragile to
 * type or paste reliably in ad hoc admin calls, when a much more
 * robust UUID already exists for exactly this purpose
 * (migrations/0007_channel_uuid.sql). Used by routes/content-iab-tags.js
 * to let its own admin routes accept EITHER identifier — internal
 * tooling with no external contract forcing channel_id specifically,
 * unlike the partner-facing /v1/api/* routes (whose channel_id
 * parameter is the Ad Server's own spec's explicit requirement, not
 * this app's own choice).
 */
export async function getSourceById(kv, id) {
  if (!id) return null;
  const raw = await kv.get(`source:${id}`);
  return raw ? JSON.parse(raw) : null;
}

/**
 * Resolves the target channel_id from either identifier a caller may
 * supply — channel_id (the raw provider value: spaces, mixed case, no
 * uniqueness guarantee across providers) or channel_uuid (this app's
 * own canonical id, migrations/0007_channel_uuid.sql, guaranteed to
 * never change once assigned — unlike channel_id, which could shift
 * if a provider ever renames a channel). Shared by both
 * routes/content-iab-tags.js (Cédric's original admin-route
 * complaint, 2026-08-25) and routes/v1-api.js (the partner-facing
 * API, extended 2026-08-25 to accept channel_uuid too — Cédric:
 * "je veux modifier l'api pour que cela soit basé sur l'uuid, sa
 * persistance est garantie" — while channel_id stays fully supported,
 * since the Ad Server V7 context endpoint spec's own contract already
 * names it explicitly as the required parameter).
 *
 * channel_id wins if both are somehow supplied.
 */
export async function resolveChannelId(kv, { channelId, channelUuid }) {
  if (channelId) return { channelId, error: null, errorCode: null };
  if (channelUuid) {
    if (!kv) {
      return { channelId: null, error: 'channel_uuid fourni mais KV indisponible pour le résoudre — utilise channel_id directement.', errorCode: 'KV_UNAVAILABLE' };
    }
    const source = await getSourceById(kv, channelUuid);
    if (!source || !source.channelId) {
      return { channelId: null, error: `channel_uuid inconnu ou sans channel_id associé : "${channelUuid}".`, errorCode: 'UNKNOWN_UUID' };
    }
    return { channelId: source.channelId, error: null, errorCode: null };
  }
  return { channelId: null, error: 'Paramètre requis : channel_id ou channel_uuid.', errorCode: 'MISSING_PARAM' };
}


// ---- 1.10.91 : une même source EPG ne peut exister qu'une fois ----
// Cédric, 2026-11-27 : « on ne doit pas pouvoir avoir deux chaînes avec le même EPG source ».
// Deux fiches sont la même source si leur adresse ne diffère que par la durée demandée (`days`), ou si elles
// ont le même identifiant de chaîne chez le fournisseur sur le même serveur.
export function sourceKey(url) {
  try {
    const u = new URL(String(url).trim());
    const params = [...u.searchParams.entries()].filter(([k]) => k.toLowerCase() !== 'days').sort(([a], [b]) => a.localeCompare(b));
    return u.host.toLowerCase() + u.pathname.replace(/\/+$/, '') + '?' + params.map(([k, v]) => k + '=' + v).join('&');
  } catch { return String(url || '').trim(); }
}
export function sourceHost(url) {
  try { return new URL(String(url).trim()).host.toLowerCase(); } catch { return ''; }
}
export function isSameSource(a, b) {
  if (!a || !b) return false;
  if (sourceKey(a.url) === sourceKey(b.url)) return true;
  return !!(a.channelId && b.channelId && a.channelId === b.channelId && sourceHost(a.url) && sourceHost(a.url) === sourceHost(b.url));
}
/** Groupes de fiches qui désignent la même source (taille ≥ 2). */
export function groupDuplicateSources(sources) {
  const parent = sources.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < sources.length; i++) for (let j = i + 1; j < sources.length; j++) if (isSameSource(sources[i], sources[j])) parent[find(j)] = find(i);
  const groups = new Map();
  sources.forEach((s, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(s); });
  return [...groups.values()].filter((g) => g.length > 1);
}

export async function listSources(kv) {
  const ids = await getIndex(kv);
  // Parallel reads, not a sequential for-await loop — this used to
  // await one kv.get() at a time, one per memorized channel. KV reads
  // aren't free (tens of ms each on a cold edge cache), and with
  // dozens of channels that added up to multi-second load times for
  // the channel picker grid (Cédric's report). There's no ordering
  // dependency between fetching different source records, so nothing
  // here needed to be sequential in the first place.
  const raws = await Promise.all(ids.map((id) => kv.get(`source:${id}`)));
  const sources = [];
  for (const raw of raws) {
    if (raw) sources.push(JSON.parse(raw));
  }

  // Self-healing dedup: KV's read-then-write upsert below has a race
  // window under genuinely concurrent requests for a brand-new URL —
  // two entries can end up pointing at the same url. Rather than trying
  // to make that fully atomic (would need a Durable Object), clean it
  // up here on every read: keep the most recently checked row per url,
  // delete the rest so it can never surface as a duplicate line, and
  // fix the index so it stays consistent for next time.
  const byUrl = new Map();
  for (const s of sources) {
    const existing = byUrl.get(s.url);
    if (!existing || (s.lastCheckedAt || '') > (existing.lastCheckedAt || '')) {
      byUrl.set(s.url, s);
    }
  }

  if (byUrl.size !== sources.length) {
    const keepIds = new Set(Array.from(byUrl.values(), (s) => s.id));
    const stale = sources.filter((s) => !keepIds.has(s.id));
    for (const s of stale) {
      await kv.delete(`source:${s.id}`);
    }
    await saveIndex(kv, Array.from(keepIds));
  }

  return Array.from(byUrl.values(), (s) => ({ ...s, distributionPlatforms: getSourceDistributionPlatforms(s) })).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Creates a new saved source, or refreshes name/provider/channelId/
 * lastCheckedAt on the existing one for this exact URL. Never throws
 * — called best-effort from inside the /doctor handler, a KV hiccup
 * here should never break the actual check. logoUrl is deliberately
 * NOT touched here: it's not derivable from the feed (nothing we've
 * parsed carries a channel logo), so it only ever changes via
 * updateSourceLogo(), never gets silently reset by a routine re-check.
 */
export async function upsertSource(kv, { url, name, provider, format, channelId, hasErrors, errorSummary }) {
  try {
    const cleanUrl = url.trim();
    const urlHash = await sha256Hex(cleanUrl);
    let existingId = await kv.get(`sourceurl:${urlHash}`);
    let keepUrl = null; // adresse déjà enregistrée quand on retombe sur une fiche existante (même source, adresse un peu différente)
    if (!existingId) {
      const dup = (await listSources(kv)).find((x) => isSameSource({ url: cleanUrl, channelId }, x));
      if (dup) { existingId = dup.id; keepUrl = dup.url; }
    }
    const now = new Date().toISOString();

    if (existingId) {
      const raw = await kv.get(`source:${existingId}`);
      const existing = raw ? JSON.parse(raw) : null;
      const updated = {
        id: existingId,
        url: keepUrl || cleanUrl,
        name: name || existing?.name || cleanUrl,
        provider: provider || existing?.provider || null,
        // Same "keep the last known value if this call didn't pass
        // one" reasoning as provider just above — a format IS always
        // passed by the one real caller (routes/doctor.js), but
        // staying defensive here costs nothing and matches the
        // existing field's convention exactly.
        format: format || existing?.format || null,
        channelId: channelId || existing?.channelId || null,
        logoUrl: existing?.logoUrl || null,
        // Same reasoning as logoUrl just above — not derivable from
        // the feed itself, so a routine re-check must never silently
        // reset it. Only ever set via updateSourcePlayerUrl().
        playerUrl: existing?.playerUrl || null,
        // Same reasoning again — a Broadpeak SSAI serviceId (see
        // updateSourceBroadpeakServices below) has nothing to do with
        // the EPG feed being re-checked here, so a routine re-check
        // must never silently clear it. broadpeakServiceId itself is
        // kept verbatim too (deliberately never migrated/cleared here)
        // — getSourceBroadpeakServices below is the only place that
        // reads it, purely as a fallback for a channel never touched by
        // the newer per-platform editor yet.
        broadpeakServiceId: existing?.broadpeakServiceId ?? null,
        broadpeakServices: existing?.broadpeakServices ?? [],
        // Synchro des ad breaks OKAST (lib/okast-adbreaks.js) : réglages de la chaîne, sans rapport avec le flux
        // EPG re-vérifié ici. Sans ces lignes, chaque analyse ou cron de 04:00 UTC les effaçait de la fiche.
        okastFastChannelUuid: existing?.okastFastChannelUuid ?? null,
        // Plateformes de distribution de la chaîne (ex. Locales Plus, Europa Specials) : réglage manuel, sans rapport avec le flux EPG re-vérifié ici.
        distributionPlatforms: getSourceDistributionPlatforms(existing),
        okastApiKeySet: existing?.okastApiKeySet ?? false,
        okastApiKeyHint: existing?.okastApiKeyHint ?? null,
        createdAt: existing?.createdAt || now,
        lastCheckedAt: now,
        // Reflects the MOST RECENT check only (manual or cron) — not a
        // running history. Defaults to the prior known value when this
        // particular call didn't pass one (defensive; in practice the
        // only caller, runCheckAndPersist, always passes it), rather
        // than silently clearing a known error state to false.
        hasErrors: hasErrors != null ? hasErrors : (existing?.hasErrors ?? false),
        // Raison de l'erreur au dernier contrôle (Cédric, 2026-11-25 : « marquées en erreur mais sans
        // explications »). null = contrôle OK ; undefined = appel sans info, on garde l'ancienne valeur.
        errorSummary: errorSummary !== undefined ? errorSummary : (existing?.errorSummary ?? null),
      };
      await kv.put(`source:${existingId}`, JSON.stringify(updated));
      return updated;
    }

    const id = crypto.randomUUID();
    const created = {
      id,
      url: cleanUrl,
      name: name || cleanUrl,
      provider: provider || null,
      format: format || null,
      channelId: channelId || null,
      logoUrl: null,
      playerUrl: null,
      broadpeakServiceId: null,
      broadpeakServices: [],
      distributionPlatforms: [DEFAULT_DISTRIBUTION_PLATFORM],
      createdAt: now,
      lastCheckedAt: now,
      hasErrors: hasErrors ?? false,
      errorSummary: errorSummary ?? null,
    };
    await kv.put(`source:${id}`, JSON.stringify(created));
    await kv.put(`sourceurl:${urlHash}`, id);
    const ids = await getIndex(kv);
    ids.push(id);
    await saveIndex(kv, ids);
    return created;
  } catch {
    return null; // best-effort — never surface a KV failure to the caller
  }
}

/** Sets (or clears, with null) a channel's logo URL. Just a string —
 * no upload, no validation beyond trimming; a broken image is handled
 * client-side (onerror hides it), same pattern as everywhere else
 * this app shows a program thumbnail from an external URL. */
export async function updateSourceLogo(kv, id, logoUrl) {
  const raw = await kv.get(`source:${id}`);
  if (!raw) return null;
  const existing = JSON.parse(raw);
  const updated = { ...existing, logoUrl: logoUrl ? logoUrl.trim() : null };
  await kv.put(`source:${id}`, JSON.stringify(updated));
  return updated;
}

/** Sets (or clears, with null) a channel's video player URL — same
 * pattern as updateSourceLogo just above: a plain link, no upload, no
 * reachability check. A broken/unplayable link is handled client-side
 * by video.js's own error UI, same as a broken logo image is handled
 * by the existing onerror hide-on-failure pattern. */
export async function updateSourcePlayerUrl(kv, id, playerUrl) {
  const raw = await kv.get(`source:${id}`);
  if (!raw) return null;
  const existing = JSON.parse(raw);
  const updated = { ...existing, playerUrl: playerUrl ? playerUrl.trim() : null };
  await kv.put(`source:${id}`, JSON.stringify(updated));
  return updated;
}

/**
 * Plateformes sur lesquelles la chaîne est disponible (Cédric, 2026-11-12 : « cnl 32 est distribuée sur
 * Locales Plus, INA70 sur Europa Specials… une chaîne peut être sur plusieurs plateformes »). Noms libres,
 * normalisés ici : espaces nettoyés, vides écartés, doublons ignorés sans tenir compte de la casse
 * (le premier orthographe gagne), 20 plateformes de 60 caractères au plus. Tableau vide = non renseigné.
 */
// Cédric, 2026-11-12 : « mets toutes les chaînes sur Europa Specials par défaut ». Une chaîne dont la
// disponibilité n'a jamais été renseignée (champ absent) est donc sur Europa Specials ; un tableau vide
// enregistré explicitement reste « sans plateforme ».
export const DEFAULT_DISTRIBUTION_PLATFORM = 'Europa Specials';
export function getSourceDistributionPlatforms(source) {
  return Array.isArray(source?.distributionPlatforms) ? source.distributionPlatforms : [DEFAULT_DISTRIBUTION_PLATFORM];
}

export function normalizeDistributionPlatforms(list) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    const name = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name.slice(0, 60));
    if (out.length >= 20) break;
  }
  return out;
}

export async function updateSourceDistributionPlatforms(kv, id, platforms) {
  const raw = await kv.get(`source:${id}`);
  if (!raw) return null;
  const existing = JSON.parse(raw);
  const updated = { ...existing, distributionPlatforms: normalizeDistributionPlatforms(platforms) };
  await kv.put(`source:${id}`, JSON.stringify(updated));
  return updated;
}

/** Identifiant de la chaîne FAST chez OKAST (uuid de l'API OKAST, pas celui de cette appli) — sert à
 * la synchro des ad breaks (lib/okast-adbreaks.js). null ou vide pour le retirer. Le format est
 * validé par la route avant l'appel. */
/**
 * Clé API OKAST propre à une chaîne (chaque chaîne vient d'une plateforme OKAST différente, donc a la sienne).
 * Stockée à part de la fiche de la source (`okast_key:<id>`) : la fiche est renvoyée telle quelle par
 * GET /sources, la clé ne doit JAMAIS y figurer. La fiche ne garde qu'un indicateur `okastApiKeySet`.
 * null ou vide : retire la clé.
 */
export async function setSourceOkastApiKey(kv, id, apiKey) {
  const raw = await kv.get(`source:${id}`);
  if (!raw) return null;
  const existing = JSON.parse(raw);
  const key = apiKey ? String(apiKey).trim() : '';
  if (key) await kv.put(`okast_key:${id}`, key);
  else await kv.delete(`okast_key:${id}`);
  // Empreinte affichée à la place de la clé (jamais la clé) : 4 derniers caractères et longueur, pour pouvoir
  // vérifier ce qui a été enregistré (un gestionnaire de mots de passe peut remplir le champ à l'insu de l'admin).
  const hint = key ? '\u2026' + key.slice(-4) + ' (' + key.length + ' car.)' : null;
  const updated = { ...existing, okastApiKeySet: !!key, okastApiKeyHint: hint };
  await kv.put(`source:${id}`, JSON.stringify(updated));
  return updated;
}

export async function getSourceOkastApiKey(kv, id) {
  if (!kv || !id) return null;
  try { return (await kv.get(`okast_key:${id}`)) || null; } catch { return null; }
}

export async function updateSourceOkastFastChannelUuid(kv, id, uuid) {
  const raw = await kv.get(`source:${id}`);
  if (!raw) return null;
  const existing = JSON.parse(raw);
  const updated = { ...existing, okastFastChannelUuid: uuid ? String(uuid).trim().toLowerCase() : null };
  await kv.put(`source:${id}`, JSON.stringify(updated));
  return updated;
}

/**
 * Reads back a channel's real Broadpeak SSAI configuration — every
 * fetchBroadpeakConsumption call in this app (lib/broadpeak.js) now
 * goes through THIS, never source.broadpeakServiceId/broadpeakServices
 * directly, so there's exactly one place that knows how to fall back
 * to a channel never touched by the newer per-platform editor yet.
 *
 * Cédric, 2026-09-25, right after shipping the original single-
 * serviceId version: "chaque chaine avec BPK est donc distribuable sur
 * plusieurs plateformes. j'ai des codes service ID differents dans ce
 * cas la" — Rakuten TV, Xiaomi TV+, TCL, Plex, etc. each get their own
 * Broadpeak serviceId for the same channel, so a single number per
 * channel was never actually enough; broadpeakServices (an array of
 * {platform, serviceId}) replaces it as the real source of truth going
 * forward.
 *
 * The old singular broadpeakServiceId field is deliberately NEVER
 * migrated/cleared in place (see upsertSource/updateSourceBroadpeakServices)
 * — only read here, as a fallback, for a channel whose broadpeakServices
 * array is still empty. That channel keeps working exactly as before
 * (a single, unnamed platform) until whoever configured it opens the
 * new per-platform editor and gives it a real platform name; nothing
 * is ever silently lost or double-counted (broadpeakServices, once it
 * has at least one entry, is trusted alone — the legacy field is never
 * layered on top of it).
 *
 * @param {object|null} source - a source record (models/sources.js)
 * @returns {Array<{platform: string|null, serviceId: number}>} - never
 *   throws on a malformed stored entry (a non-numeric serviceId, a
 *   non-string platform) — such an entry is simply dropped rather than
 *   corrupting every other real entry alongside it or the whole call.
 */
export function getSourceBroadpeakServices(source) {
  if (!source) return [];
  if (Array.isArray(source.broadpeakServices) && source.broadpeakServices.length) {
    return source.broadpeakServices
      .filter((s) => s && Number.isFinite(Number(s.serviceId)))
      .map((s) => ({ platform: s.platform ? String(s.platform).trim() : null, serviceId: Number(s.serviceId) }));
  }
  if (source.broadpeakServiceId != null) {
    return [{ platform: null, serviceId: Number(source.broadpeakServiceId) }];
  }
  return [];
}

/**
 * Replaces (wholesale — not merged) a channel's list of Broadpeak SSAI
 * platforms. Same shallow, caller-validates-first pattern as
 * updateSourceLogo/updateSourcePlayerUrl just above — routes/sources.js
 * is the one that rejects a missing platform name or a non-numeric
 * serviceId before this is ever called; this function trusts what it's
 * given and just stores it.
 *
 * An empty array is a real, meaningful value (removes every configured
 * platform for this channel — the "no Broadpeak SSAI access at all"
 * state every caller already treats as normal, not an error), same as
 * passing `null` to updateSourceLogo clears the logo.
 *
 * Deliberately does NOT touch the legacy broadpeakServiceId field —
 * once a channel has a real broadpeakServices entry (even a single
 * one), getSourceBroadpeakServices above ignores broadpeakServiceId
 * entirely, so there's no need to clear it; leaving it untouched costs
 * nothing and preserves a harmless rollback path.
 */
export async function updateSourceBroadpeakServices(kv, id, services) {
  const raw = await kv.get(`source:${id}`);
  if (!raw) return null;
  const existing = JSON.parse(raw);
  const updated = { ...existing, broadpeakServices: Array.isArray(services) ? services : [] };
  await kv.put(`source:${id}`, JSON.stringify(updated));
  return updated;
}

/**
 * Finds the memorized source for a provider's raw channel_id — the
 * exact same match/tie-break logic as resolveChannelUuid just below
 * (most-recently-checked match wins when more than one source record
 * somehow carries the same channelId), but returning the full source
 * record rather than just its uuid. Needed wherever a caller has a
 * channel_id (not this app's own uuid) and wants a field that only
 * lives on the source record itself — today just broadpeakServiceId
 * (routes/monetization.js's handleGetSsaiHeatmap and its REST/MCP
 * mirrors), rather than duplicating this same listSources()+filter
 * scan at each of those three call sites.
 */
export async function getSourceByChannelId(kv, channelId) {
  if (!channelId) return null;
  const sources = await listSources(kv);
  const matches = sources.filter((s) => s.channelId === channelId);
  if (!matches.length) return null;
  matches.sort((a, b) => (b.lastCheckedAt || '').localeCompare(a.lastCheckedAt || ''));
  return matches[0];
}

// Cédric, 2026-08-28, real production evidence (GET /admin/cron-log)
// and a bug caught while adapting the test suite to the new
// MAX_CHANNELS_PER_CRON_RUN=1 cap (routes/programs.js): a channel
// whose runCheckAndPersist call genuinely THROWS (unreachable host,
// network error — never even reaches upsertSource) never got its
// lastCheckedAt touched at all, unlike an invalid-but-parsed feed
// (which still completes upsertSource, just with hasErrors:true).
// With the old 20-channels-per-run cap this was a minor, easy-to-miss
// unfairness — with the new 1-channel cap it's a real, severe bug: a
// single persistently-unreachable channel would ALWAYS sort as the
// stalest (lastCheckedAt never advancing), monopolizing literally
// every future cron run and starving every other channel of ever
// being refreshed again. Called from refreshAllChannels' own catch
// block so a threw channel still genuinely rotates to the back of the
// queue, same as a succeeded or invalid one — it'll be retried on a
// future run, just not every single one from now on.
export async function touchSourceLastChecked(kv, id) {
  const raw = await kv.get(`source:${id}`);
  if (!raw) return null;
  const existing = JSON.parse(raw);
  const updated = { ...existing, lastCheckedAt: new Date().toISOString() };
  await kv.put(`source:${id}`, JSON.stringify(updated));
  return updated;
}

export async function deleteSource(kv, id) {
  const raw = await kv.get(`source:${id}`);
  if (!raw) return false;
  const source = JSON.parse(raw);
  const urlHash = await sha256Hex(source.url);
  await kv.delete(`source:${id}`);
  await kv.delete(`okast_key:${id}`); // clé API OKAST propre à la chaîne
  await kv.delete(`sourceurl:${urlHash}`);
  const ids = (await getIndex(kv)).filter((x) => x !== id);
  await saveIndex(kv, ids);
  return true;
}

/**
 * Resolves a provider's own raw channel_id (extracted from a parsed
 * feed, or passed by the client on an Ad Load import) to this app's
 * own canonical channel UUID — a memorized source record's own `id`,
 * already a real crypto.randomUUID() since this app's very first
 * version. This UUID is now the join/filter key everywhere a channel
 * needs identifying (see migrations/0007_channel_uuid.sql); the
 * provider's raw channel_id stays around purely as an informational
 * field, never used for lookups going forward.
 *
 * Two DIFFERENT source records (different URLs) could in principle
 * carry the same provider channel_id — e.g. a channel's feed moved to
 * a new hosting URL while the underlying provider-declared id stayed
 * unchanged. The most recently checked match wins, same "most recent
 * wins" convention listSources() itself already uses for its own
 * URL-based dedup, rather than an arbitrary/unstable pick.
 *
 * @returns the matching source's own UUID, or null if no memorized
 *   source currently carries this provider channel_id — a brand-new
 *   channel never checked before (no source record exists yet to
 *   resolve against), or an orphaned id with no matching source left
 *   (e.g. deleted). Both are real, honest states, not errors.
 */
// Eight real tables carry channel data (migrations/*.sql) — confirmed
// by reading every real CREATE TABLE, not assumed: iab_keyword_rules
// (global keyword->IAB-code rules, never scoped to one channel) and
// access_audit_log (a global API-key audit trail) genuinely have no
// channel_id/channel_uuid column at all, so neither belongs here.
//
// Cédric, 2026-09-25 ("retire de la base de donnée la chaine konbini
// et les data associées"): auditing this list against every real
// migration found it stale — monetization_daily (migrations/0019, has
// its own channel_uuid column) and stream_checks (migrations/0018,
// channel_id only, added after 0007 so it never got channel_uuid)
// were both added AFTER this list was last written (1.9.27) and were
// silently never wired into the cascade delete: deleting a channel
// left its monetization and stream-check history behind forever,
// invisible in the UI (no tab shows for a channel that no longer
// exists) but never actually gone from D1. Fixed here rather than
// only for this one channel — the next deletion would have hit the
// exact same gap again otherwise.
const CHANNEL_DATA_TABLES_WITH_UUID = ['programs', 'ad_load_daily', 'ad_load_hourly', 'ad_load_breaks', 'monetization_daily'];
const CHANNEL_DATA_TABLES_ID_ONLY = ['content_iab_tags', 'program_identities', 'stream_sessions', 'stream_scte_events'];

export async function resolveChannelUuid(kv, providerChannelId) {
  if (!providerChannelId) return null;
  const sources = await listSources(kv);
  const matches = sources.filter((s) => s.channelId === providerChannelId);
  if (!matches.length) return null;
  matches.sort((a, b) => (b.lastCheckedAt || '').localeCompare(a.lastCheckedAt || ''));
  return matches[0].id;
}

// Cédric, 2026-09-04: "en tant qu'admin je devrais pouvoir supprimer
// une chaine et ses données." The existing deleteSource (above) only
// ever removed the memorized-channel KV record itself
// (source:<id>/sourceurl:<hash>/the index) — genuinely never touched
// any of the real D1 data a channel accumulates, nor any real
// reference to it left in other users' own access lists. This is the
// real, complete version: D1 rows across every real table that
// carries a channel_id/channel_uuid (see CHANNEL_DATA_TABLES_WITH_UUID/
// CHANNEL_DATA_TABLES_ID_ONLY above, and migrations/*.sql — eight real
// tables do as of 2026-09-25; iab_keyword_rules and access_audit_log
// genuinely don't, confirmed by reading their own schemas rather than
// assumed — neither is ever scoped to one specific channel), every user's own
// channelIds/epgAlertChannelIds allow-lists (a stale reference to a
// channel that no longer exists is harmless in practice — every real
// route that checks these already treats "not found" the same as
// "not allowed" — but leaving it there indefinitely is genuinely
// confusing for whoever reads it later), and the epg_runway_alert_state
// KV entry (lib/epg-runway-alert.js) if this channel had one.
//
// Deletes by BOTH channel_uuid and channel_id on the five tables that
// have both columns (migrations/0007_channel_uuid.sql; monetization_daily
// got its own channel_uuid column directly at creation, migrations/0019)
// — a table's own
// row might genuinely only have one or the other, depending on
// whether it predates that migration and was ever backfilled (see
// routes/users.js's own handleMigrateChannelUuid) — matching on
// either one is the only way to genuinely catch every real row,
// rather than assuming they're all already fully migrated.
//
// A single table (or the D1 binding itself) failing must never abort
// the rest of the cleanup — same "one failure doesn't starve the
// rest" posture already established in handleMigrateChannelUuid
// (routes/users.js) for the exact same class of multi-table D1 work —
// reported explicitly per table rather than silently skipped.
//
// @returns {Promise<object|null>} a real report of what was deleted
//   (per-table row counts, users updated), or null if no source with
//   this id exists at all — never throws for a genuinely missing source.
export async function deleteSourceAndAllData(env, id) {
  const kv = env.EPGDOCTOR_USERS;
  const raw = await kv.get(`source:${id}`);
  if (!raw) return null;
  const source = JSON.parse(raw);
  const channelId = source.channelId;

  const report = { source: { id: source.id, name: source.name, channelId }, tables: {}, users: { updated: 0 } };

  if (env.DB) {
    for (const table of CHANNEL_DATA_TABLES_WITH_UUID) {
      try {
        const res = await env.DB
          .prepare(`DELETE FROM ${table} WHERE channel_uuid = ? OR channel_id = ?`)
          .bind(id, channelId)
          .run();
        report.tables[table] = { rows_deleted: (res.meta && res.meta.changes) || 0 };
      } catch (e) {
        report.tables[table] = { error: e && e.message ? e.message : String(e) };
      }
    }
    for (const table of CHANNEL_DATA_TABLES_ID_ONLY) {
      if (!channelId) {
        report.tables[table] = { rows_deleted: 0, skipped: 'no channelId on this source' };
        continue;
      }
      try {
        const res = await env.DB
          .prepare(`DELETE FROM ${table} WHERE channel_id = ?`)
          .bind(channelId)
          .run();
        report.tables[table] = { rows_deleted: (res.meta && res.meta.changes) || 0 };
      } catch (e) {
        report.tables[table] = { error: e && e.message ? e.message : String(e) };
      }
    }
  }

  // Real orphaned references in every user's own access lists — a
  // stale value here is harmless (every real route already treats
  // "not found" the same as "not allowed"), but cleaning it up avoids
  // a genuinely confusing leftover for whoever reads a user's access
  // list later and wonders what a now-nonexistent id refers to.
  const users = await listUsers(kv);
  for (const user of users) {
    let changed = false;
    let newChannelIds = user.channelIds;
    if (Array.isArray(user.channelIds) && (user.channelIds.includes(id) || (channelId && user.channelIds.includes(channelId)))) {
      newChannelIds = user.channelIds.filter((x) => x !== id && x !== channelId);
      changed = true;
    }
    let newEpgAlertChannelIds = user.epgAlertChannelIds;
    if (Array.isArray(user.epgAlertChannelIds) && (user.epgAlertChannelIds.includes(id) || (channelId && user.epgAlertChannelIds.includes(channelId)))) {
      newEpgAlertChannelIds = user.epgAlertChannelIds.filter((x) => x !== id && x !== channelId);
      changed = true;
    }
    if (changed) {
      await updateUser(kv, user.id, { channelIds: newChannelIds, epgAlertChannelIds: newEpgAlertChannelIds });
      report.users.updated++;
    }
  }

  // 1.10.57 : même nettoyage pour les clés API/MCP (listes de chaînes autorisées).
  try { report.api_keys_updated = await removeChannelFromApiKeys(kv, id, channelId); } catch { report.api_keys_updated = 0; }

  // A stale epg-runway-alert state entry left behind is harmless (the
  // next cron pass simply never touches a channel_id no memorized
  // source carries anymore) but genuinely worth clearing rather than
  // leaving a dead key sitting in that shared KV object indefinitely.
  if (channelId) {
    try {
      const stateRaw = await kv.get('epg_runway_alert_state');
      if (stateRaw) {
        const state = JSON.parse(stateRaw);
        if (channelId in state) {
          delete state[channelId];
          await kv.put('epg_runway_alert_state', JSON.stringify(state));
        }
      }
    } catch {
      // best-effort — a corrupted/unreadable state blob must never block the real deletion below
    }
  }

  await deleteSource(kv, id);

  return report;
}
