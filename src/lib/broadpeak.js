// lib/broadpeak.js — thin HTTP client for Broadpeak.io's own real
// Consumption API (https://developers.broadpeak.io/reference/
// consumptionscontroller_gettenantconsumption_v1), authenticated via a
// Bearer JWT stored ONLY as the BROADPEAK_TOKEN Cloudflare secret —
// never hardcoded or logged anywhere in this file.
//
// Cédric, 2026-09-25: "pour certaiones chaines, comme SPICA, nous
// avosn access au SSAI qui insere donc les publicités. ca nous
// permettrai d'avoir une granularité à l'heure." Broadpeak is the
// actual SSAI (server-side ad insertion) system for certain channels
// (Adrenaline/SPICA first — Broadpeak serviceId 75008, confirmed
// working 2026-09-25 against a real 4-month pull), reporting REAL ad
// insertions/impressions at hourly granularity — a finer resolution
// than any partner's own revenue report (Rakuten's monetization_daily,
// lib/monetization.js, is daily-only, and its own numbers are
// aggregate money, not individual ad events). This is a genuinely
// different, complementary data source from monetization_daily, not a
// replacement — see routes/monetization.js's own header for how the
// two coexist (this one drives the hourly SSAI heatmap; the Rakuten
// one drives the daily revenue calendar and KPI totals).
//
// Confirmed by hand (2026-09-25, real production tenant, id
// "EPG-Doctor" / tenantId 2720): a single global tenant-wide token
// authenticates every serviceId — there is no per-channel Broadpeak
// credential, only a per-channel serviceId (see
// updateSourceBroadpeakServiceId, models/sources.js). Also confirmed:
// the API always returns a complete hourly series across the whole
// requested [from, to) range (real explicit 0-value points for a
// silent hour, not a sparse/missing series) — buildSsaiHeatmap
// (lib/ssai-heatmap.js) relies on that to tell "no data returned for
// this hour" (outside what was requested) apart from "Broadpeak
// genuinely saw zero ad events this hour" (a real point with value 0).

import { getSourceByChannelId, getSourceBroadpeakServices } from '../models/sources.js';
import { buildSsaiHeatmap, mergeSsaiHeatmaps } from './ssai-heatmap.js';

const BROADPEAK_TIMEOUT_MS = 20000;
const BROADPEAK_CONSUMPTION_URL = 'https://api.broadpeak.io/v1/consumption';
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Fetches real ad-consumption data for one Broadpeak service. Best-
 * effort — never throws; a missing token, a missing/invalid serviceId,
 * a network failure, or a non-200 response all resolve to
 * { data: null, error: <message> } rather than propagating, so a
 * caller (routes/monetization.js's handleGetSsaiHeatmap and its
 * REST/MCP mirrors) can still respond with a real "not reachable right
 * now" explanation instead of failing the whole request — same
 * "best-effort external call" posture as fetchAdServingDecisions
 * (lib/adserving-api.js), the one other real external-partner client
 * in this codebase.
 *
 * Unlike fetchAdServingDecisions, this is a genuine internet host, not
 * another Worker on the same Cloudflare account/zone — a plain
 * global fetch() is exactly right here (no Worker-to-Worker service
 * binding involved, no risk of Cloudflare's own same-zone-fetch error
 * 1042, which only ever applies to a Worker calling another Worker's
 * public URL on the SAME account/zone).
 *
 * @param {object} env - the Worker's env, expected to carry BROADPEAK_TOKEN
 * @param {{serviceId: number, from: string, to: string, groupBy?: string}} opts
 *   from/to are ISO 8601 date-times (the exact query window, not
 *   snapped to any particular boundary — the caller, e.g.
 *   buildSsaiHeatmap's own week window, is responsible for that).
 * @returns {Promise<{data: object|null, error: string|null}>} - data is
 *   the raw parsed JSON response on success (totals plus the real
 *   *Chart arrays — see the API's own docs for the full shape; this
 *   client makes no assumption about which fields the caller actually
 *   needs, that's buildSsaiHeatmap's job).
 */
export async function fetchBroadpeakConsumption(env, { serviceId, from, to, groupBy = 'hour' } = {}) {
  if (!env || !env.BROADPEAK_TOKEN) {
    return { data: null, error: 'BROADPEAK_TOKEN non configuré — impossible de contacter l’API Broadpeak.' };
  }
  if (!Number.isFinite(Number(serviceId))) {
    return { data: null, error: 'serviceId Broadpeak manquant ou invalide.' };
  }
  if (!from || !to || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) {
    return { data: null, error: 'Paramètres from/to (ISO 8601) requis et invalides pour l’appel Broadpeak.' };
  }

  const url = new URL(BROADPEAK_CONSUMPTION_URL);
  url.searchParams.set('from', from);
  url.searchParams.set('to', to);
  url.searchParams.set('serviceIds', String(Number(serviceId)));
  url.searchParams.set('groupBy', groupBy);

  let res;
  try {
    res = await fetch(url.toString(), {
      headers: { Authorization: 'Bearer ' + env.BROADPEAK_TOKEN },
      // Sans délai maximum, une API Broadpeak qui répond lentement bloquait tout l'écran des minutes (1.10.40).
      signal: AbortSignal.timeout(BROADPEAK_TIMEOUT_MS),
    });
  } catch (e) {
    if (e && e.name === 'TimeoutError') return { data: null, error: 'L’API Broadpeak n’a pas répondu en ' + (BROADPEAK_TIMEOUT_MS / 1000) + ' s.' };
    return { data: null, error: 'Erreur réseau vers l’API Broadpeak : ' + (e.message || 'inconnue') };
  }
  if (!res.ok) {
    // Same "capture the body best-effort, truncated defensively" as
    // fetchAdServingDecisions — a real auth/quota error message from
    // Broadpeak is far more actionable than a bare status code alone.
    let detail = '';
    try {
      const text = await res.text();
      if (text) detail = ' — ' + text.slice(0, 300);
    } catch {
      // best-effort only — a body read failure shouldn't blank out the status code we do have
    }
    return { data: null, error: `L’API Broadpeak a répondu ${res.status}.${detail}` };
  }
  let body;
  try {
    body = await res.json();
  } catch {
    return { data: null, error: 'Réponse de l’API Broadpeak illisible (pas du JSON valide).' };
  }
  return { data: body, error: null };
}

/**
 * Sums a Broadpeak consumption response's real *Chart arrays into
 * plain totals — insertions/impressions, regardless of the groupBy
 * granularity that produced them (day, hour, whatever). Points are
 * summed unconditionally, including real explicit zeros (see this
 * file's own header comment on why Broadpeak's zeros are real, not
 * missing data) — a null/missing chart contributes 0, never throws.
 *
 * @param {object|null} data - a fetchBroadpeakConsumption success body
 * @returns {{insertions: number, impressions: number}}
 */
export function sumBroadpeakTotals(data) {
  const sum = (chart) => (chart || []).reduce((s, p) => s + (p && typeof p.value === 'number' ? p.value : 0), 0);
  return {
    insertions: sum(data && data.adInsertionsChart),
    impressions: sum(data && data.adImpressionsChart),
  };
}

/**
 * Cédric, 2026-09-25: "il faut du coup revoir MCP et api pour prendre
 * en compte cela et retourner des infos differentes selon les
 * demandes" — once a channel has a Broadpeak serviceId configured,
 * get_channel_monetization (revenue) and get_channel_ad_load
 * (scheduled/structural avails) should both surface the real SSAI
 * activity for the SAME period they already report on, so a caller can
 * cross-reference real ad events against revenue or against planned
 * avail inventory. One shared helper rather than four near-duplicate
 * call sites (REST + MCP, for each of the two tools).
 *
 * Extended the same day, right after shipping: "chaque chaine avec BPK
 * est donc distribuable sur plusieurs plateformes. j'ai des codes
 * service ID differents dans ce cas la" (Rakuten TV, Xiaomi TV+, TCL,
 * Plex...) — a channel can now carry SEVERAL Broadpeak serviceIds, one
 * per distribution platform (models/sources.js's broadpeakServices).
 * `totals` stays a single combined number (summed across every
 * platform — the REST/MCP `ssai_totals` contract shipped in 1.9.76
 * keeps its exact shape), and the new `by_platform` array is purely
 * additive: the same combined total, broken down per platform, for a
 * caller that wants to know e.g. which platform actually drives the
 * volume.
 *
 * Deliberately separates two independent questions, so a caller always
 * knows exactly which of three real states it's in — same "honest
 * three states" discipline as fetchSsaiHeatmap below:
 *   - `configured` — a cheap KV-only lookup, always resolved regardless
 *     of whether `period` is given, so "this channel has no Broadpeak
 *     access at all" is never confused with "it has access but nothing
 *     to compare against right now".
 *   - `totals`/`by_platform`/`warning` — only attempted when BOTH
 *     configured AND a real period was given (there's actually
 *     something to align against — no revenue/ad-load data imported
 *     yet means nothing to cross-reference, not an error).
 *
 * A platform whose own Broadpeak call fails doesn't sink the whole
 * response — its contribution is simply absent from `totals` (summed
 * only from the platforms that DID succeed) and reported individually
 * in `by_platform`; the top-level `warning` only ever names the
 * platforms that failed, joined, so a caller not reading `by_platform`
 * still sees that something was partial. `totals` is null only when
 * every configured platform failed — genuinely nothing to report.
 *
 * @param {object} env - the Worker's env (BROADPEAK_TOKEN, EPGDOCTOR_USERS)
 * @param {string} channelId - the provider's raw channel_id
 * @param {{start: string, end: string}|null} period - the date range
 *   (YYYY-MM-DD, inclusive) to align Broadpeak's real numbers to —
 *   e.g. stats.period from computeMonetizationStats/computeAdLoadStats
 *   — or null when the caller has no period to cross-reference yet.
 * @returns {Promise<{configured: boolean, warning: string|null, totals: {insertions: number, impressions: number}|null, by_platform: Array<{platform: string|null, service_id: number, warning: string|null, totals: {insertions: number, impressions: number}|null}>|null}>}
 */
export async function fetchSsaiCrossReference(env, channelId, period) {
  if (!env || !env.EPGDOCTOR_USERS) {
    return { configured: false, warning: null, totals: null, by_platform: null };
  }
  const source = await getSourceByChannelId(env.EPGDOCTOR_USERS, channelId);
  const services = getSourceBroadpeakServices(source);
  if (!services.length) {
    return { configured: false, warning: null, totals: null, by_platform: null };
  }
  if (!period) {
    return { configured: true, warning: null, totals: null, by_platform: null };
  }
  const from = period.start + 'T00:00:00.000Z';
  const to = new Date(Date.parse(period.end + 'T00:00:00.000Z') + DAY_MS).toISOString();

  const byPlatform = await Promise.all(services.map(async ({ platform, serviceId }) => {
    const { data, error } = await fetchBroadpeakConsumption(env, { serviceId, from, to, groupBy: 'day' });
    return { platform, service_id: serviceId, warning: data ? null : error, totals: data ? sumBroadpeakTotals(data) : null };
  }));

  const succeeded = byPlatform.filter((r) => r.totals);
  const failed = byPlatform.filter((r) => !r.totals);
  const totals = succeeded.length
    ? succeeded.reduce((acc, r) => ({ insertions: acc.insertions + r.totals.insertions, impressions: acc.impressions + r.totals.impressions }), { insertions: 0, impressions: 0 })
    : null;
  const warning = failed.length
    ? failed.map((r) => (r.platform || 'plateforme sans nom') + ' : ' + r.warning).join(' | ')
    : null;

  return { configured: true, warning, totals, by_platform: byPlatform };
}

/**
 * Shared behind the internal /channel-ssai-heatmap route, its REST
 * mirror (GET /v1/api/channels/ssai-heatmap), and the
 * get_channel_ssai_heatmap MCP tool — one real implementation instead
 * of three, same reasoning as fetchSsaiCrossReference just above.
 * Cédric, 2026-09-25 (same "j'ai des codes service ID differents"
 * message that motivated broadpeakServices in the first place): a
 * channel with several Broadpeak platforms should let a caller either
 * see them all combined (the default — real total ad activity across
 * every distribution platform) or pick exactly one to inspect on its
 * own.
 *
 * @param {object} env
 * @param {string} channelId - the provider's raw channel_id
 * @param {number} weekStartMs - ms epoch (UTC), already snapped to the
 *   Monday of the requested week (same convention every caller already
 *   applies before calling in, e.g. snapToMondayMs)
 * @param {string|null} platformParam - null/undefined/'all' combines
 *   every configured platform into one heatmap (mergeSsaiHeatmaps); any
 *   other string must exactly match one configured platform's own name
 *   (case-sensitive, same as stored) or `invalidPlatform:true` comes
 *   back instead of a heatmap.
 * @returns {Promise<{heatmap: object|null, range: {since: string, until: string}, configured: boolean, warning: string|null, platforms: Array<string|null>, platform: string|null, invalidPlatform: boolean}>}
 */
/**
 * Résumé de diagnostic d'une réponse brute Broadpeak (2026-10-08, Cédric :
 * « très peu d'impressions alors que les dashboards Broadpeak en montrent
 * bien plus »). Pour CHAQUE tableau `*Chart` de la réponse — pas seulement
 * les deux que l'app lit — : nombre de points, somme, points non nuls,
 * première/dernière clé, nombre de clés en double. Permet de comparer
 * champ par champ avec le dashboard Broadpeak et de voir si l'app lit le
 * bon indicateur. Aucun secret : seulement des compteurs.
 */
export function summarizeBroadpeakResponse(data) {
  if (!data || typeof data !== 'object') return null;
  const charts = {};
  const scalars = {};
  for (const [name, value] of Object.entries(data)) {
    if (Array.isArray(value)) {
      const pts = value.filter((p) => p && typeof p === 'object');
      const nums = pts.map((p) => (typeof p.value === 'number' ? p.value : 0));
      const keys = pts.map((p) => String(p.key));
      charts[name] = {
        points: pts.length,
        sum: Math.round(nums.reduce((a, b) => a + b, 0) * 100) / 100,
        nonzero: nums.filter((v) => v !== 0).length,
        first_key: keys.length ? keys.reduce((a, b) => (a < b ? a : b)) : null,
        last_key: keys.length ? keys.reduce((a, b) => (a > b ? a : b)) : null,
        duplicate_keys: keys.length - new Set(keys).size,
        sample_point: pts.find((p) => typeof p.value === 'number' && p.value !== 0) || pts[0] || null,
      };
    } else if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
      scalars[name] = value;
    } else if (value && typeof value === 'object') {
      scalars[name] = '{' + Object.keys(value).slice(0, 12).join(', ') + '}';
    }
  }
  return { charts, scalars };
}

export async function fetchSsaiHeatmap(env, channelId, weekStartMs, platformParam, { diagnostic = false } = {}) {
  const sinceIso = new Date(weekStartMs).toISOString();
  const untilIso = new Date(weekStartMs + 7 * DAY_MS).toISOString();
  const range = { since: sinceIso, until: untilIso };

  if (!env || !env.EPGDOCTOR_USERS) {
    return { heatmap: null, range, configured: false, warning: null, platforms: [], platform: null, invalidPlatform: false };
  }
  const source = await getSourceByChannelId(env.EPGDOCTOR_USERS, channelId);
  const services = getSourceBroadpeakServices(source);
  const platforms = services.map((s) => s.platform);
  if (!services.length) {
    return { heatmap: null, range, configured: false, warning: null, platforms: [], platform: null, invalidPlatform: false };
  }

  let targetServices = services;
  let resolvedPlatform = 'all';
  if (platformParam && platformParam !== 'all') {
    const match = services.find((s) => (s.platform || '') === platformParam);
    if (!match) {
      return { heatmap: null, range, configured: true, warning: null, platforms, platform: null, invalidPlatform: true };
    }
    targetServices = [match];
    resolvedPlatform = platformParam;
  }

  const results = await Promise.all(targetServices.map((s) =>
    fetchBroadpeakConsumption(env, { serviceId: s.serviceId, from: sinceIso, to: untilIso, groupBy: 'hour' })
  ));
  const diag = diagnostic
    ? targetServices.map((svc, i) => ({ platform: svc.platform, service_id: svc.serviceId, error: results[i].error, summary: summarizeBroadpeakResponse(results[i].data) }))
    : undefined;
  const succeeded = results.filter((r) => r.data);
  if (!succeeded.length) {
    const warning = results.map((r) => r.error).filter(Boolean).join(' | ') || null;
    return { heatmap: null, range, configured: true, warning, platforms, platform: resolvedPlatform, invalidPlatform: false, diagnostic: diag };
  }
  const heatmaps = succeeded.map((r) =>
    buildSsaiHeatmap({ insertionsChart: r.data.adInsertionsChart, impressionsChart: r.data.adImpressionsChart }, weekStartMs)
  );
  const heatmap = mergeSsaiHeatmaps(heatmaps);
  // A partial failure (some platforms succeeded, at least one didn't)
  // still returns the combined heatmap from the ones that DID succeed
  // — same "don't sink the whole response over one bad platform"
  // posture as fetchSsaiCrossReference above — with a warning naming
  // what's missing rather than silently under-reporting.
  const partialWarning = results.length > succeeded.length
    ? results.map((r) => r.error).filter(Boolean).join(' | ')
    : null;

  return { heatmap, range, configured: true, warning: partialWarning, platforms, platform: resolvedPlatform, invalidPlatform: false, diagnostic: diag };
}
