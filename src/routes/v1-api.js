// routes/v1-api.js — the partner-facing REST API surface (/v1/api/*),
// versioned separately from the app's own internal routes (which live
// at the root — /channel-history, /channel-refresh, etc. — used by
// this app's own frontend, a different trust boundary entirely).
// Every route here authenticates via models/api-keys.js's
// resolveApiKeyAuth and enforces a named, granular scope
// (channels:read / channels:write) per operation — mirroring the
// scope model already proven in es-adserving's own Management API,
// rather than a single coarse read/read_write flag. Completely
// dissociated from the internal session/DOCTOR_KEY system, and from
// whatever token system a future MCP layer built on top of this API
// introduces (Cédric's explicit requirement).
//
// Response envelope mirrors the convention already established by
// es-adserving's own REST API (the service this app's own Ad Server
// integration already consumes): { data: {...}, meta: {...} }.
//
// Field selection is deliberately narrower than the internal routes'
// own responses — a partner gets channel_id/name/provider/status,
// never the source feed's own XML URL (internal operational detail)
// nor the internal KV record id (channel_id is the public identifier
// throughout this API — the same convention every internal route
// already uses as its own query key).

import { listSources, resolveChannelId, getSourceDistributionPlatforms } from '../models/sources.js';
import { queryProgramsInRange, queryProgramsForContext, getLatestEpgDate, getLastCheckedAt } from '../models/programs.js';
import { runCheckAndPersist, fetchFailureBody } from './doctor.js';
import { buildAdLoadResponsePayload, snapToMondayMs } from './adload.js';
import { getAdLoadBreaksRange, getAdLoadBreaksForContext } from '../models/adload.js';
import { fetchAdServingDecisions } from '../lib/adserving-api.js';
import { buildAdFillRateHeatmap } from '../lib/adload.js';
import { buildDna, extractWords } from '../lib/dna.js';
import { buildHeatmap } from '../lib/heatmap.js';
import { json, requireD1, requireKv, explainD1SchemaError, corsHeaders, channelForbidden } from '../lib/http.js';
import { hasScope } from '../models/api-keys.js';
import { getContentIabTagsForTitles, getContentIabTagsWithSourceForTitles } from '../models/content-iab-tags.js';
import { IAB_TAXONOMY_NAME, IAB_TAXONOMY_VERSION, IAB_CATTAX } from '../lib/iab-taxonomy.js';
import { getMonetizationDaily, getMonetizationPlatforms } from '../models/monetization.js';
import { computeMonetizationStats, PLATFORM_LABELS as MONETIZATION_PLATFORM_LABELS } from '../lib/monetization.js';
import { fetchSsaiCrossReference, fetchSsaiHeatmap } from '../lib/broadpeak.js';

const MAX_PROGRAMS_RANGE_DAYS = 31; // a partner asking for months of programs in one call would be an unbounded D1 scan — same order-of-magnitude guard as the internal routes' own query limits
const MAX_CONTEXT_RANGE_DAYS = 7; // hard limit per the Ad Server V7 context endpoint spec §2/§7 — not just a recommendation, the spec's own error table lists "fenêtre supérieure à 7 jours" as a real 400 INVALID_RANGE case
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const DNA_QUERY_LIMIT = 10000; // 180 jours de rétention (était 5000 pour 90) // same limit as the internal /channel-dna route (routes/programs.js) — a partner call shouldn't get a richer or cheaper query than the app's own UI does
const HEATMAP_QUERY_LIMIT = 5000; // same reasoning, matching /channel-heatmap's own limit
const RETENTION_DAYS = 180; // 6 mois — matches models/programs.js's own RETENTION_DAYS — the 90d DNA range can never usefully ask further back than what's actually retained

function toPublicChannel(source) {
  return {
    channel_id: source.channelId,
    // The app's own canonical id (migrations/0007_channel_uuid.sql) —
    // guaranteed to never change once assigned, unlike channel_id
    // (the raw provider value), which could shift if a provider ever
    // renames a channel. Cédric's explicit direction (2026-08-25):
    // "je veux modifier l'api pour que cela soit basé sur l'uuid, sa
    // persistance est garantie." Every /v1/api/channels/* route below
    // now accepts channel_uuid as an alternative to channel_id,
    // resolved server-side to the real channel_id before touching D1
    // — channel_id itself stays fully supported and unchanged, since
    // the Ad Server V7 context endpoint spec's own contract already
    // names it explicitly as its required parameter.
    channel_uuid: source.id || null,
    name: source.name,
    provider: source.provider,
    logo_url: source.logoUrl || null,
    player_url: source.playerUrl || null,
    distribution_platforms: getSourceDistributionPlatforms(source),
    format: source.format || null,
    last_checked_at: source.lastCheckedAt || null,
    has_errors: !!source.hasErrors,
    error_summary: source.errorSummary || null,
  };
}

function toPublicProgram(p) {
  return {
    title: p.title,
    subtitle: p.subtitle ?? null,
    description: p.description ?? null,
    start: p.start,
    end: p.end,
    category: p.category ?? [],
    // Cédric, 2026-09-07: "notre API n'exporte pas les images des
    // programmes, peut tu ajouter cela?" Genuinely already stored in
    // D1 (image_url, migrations/0001_init.sql — populated from the
    // real feed's own <icon> element, lib/normalizer.js) and already
    // read by every model function backing this route, just never
    // included in this endpoint's own response shape until now.
    // Deliberately NOT added to handleV1ChannelContext's own program
    // shape below — the Ad Server's own V7 spec explicitly lists
    // "des images de programme" as out of scope for that specific
    // endpoint (§ hors périmètre), a real negotiated contract, not an
    // oversight this same fix should also touch.
    image_url: p.image_url ?? null,
  };
}

function scopeDeniedResponse(scope) {
  return json({ error: `Cette clé API ne dispose pas du scope requis : "${scope}".` }, 403);
}

/**
 * Wraps the shared resolveChannelId (models/sources.js) with this
 * route file's own env, and returns a ready-to-send 400 response
 * directly (rather than the raw {channelId, error} pair) — every
 * caller below wants the exact same "if error, return it" shape, so
 * this collapses that boilerplate to one line per handler.
 */
async function resolveChannelIdOrError(env, { channelId, channelUuid }, apiKeyAuth) {
  const { channelId: resolved, error } = await resolveChannelId(env.EPGDOCTOR_USERS, { channelId, channelUuid });
  if (error) return { channelId: null, errorResponse: json({ error }, 400) };
  // 1.10.57 : périmètre de chaînes de la clé (null = toutes). Même contrôle que les routes web (lib/http.js).
  if (channelForbidden(apiKeyAuth, resolved)) return { channelId: null, errorResponse: json({ error: CHANNEL_FORBIDDEN_MESSAGE, code: 'CHANNEL_FORBIDDEN' }, 403) };
  return { channelId: resolved, errorResponse: null };
}

export const CHANNEL_FORBIDDEN_MESSAGE = 'Cette clé n\u2019a pas accès à cette chaîne.';

// GET /v1/api/channels — every memorized channel with a real
// channel_id (a source that's never actually been checked yet has
// none, and isn't a channel a partner could do anything useful with).
export async function handleV1Channels(request, env, url, apiKeyAuth) {
  if (!hasScope(apiKeyAuth, 'channels:read')) return scopeDeniedResponse('channels:read');
  const kvError = requireKv(env);
  if (kvError) return kvError;

  const sources = await listSources(env.EPGDOCTOR_USERS);
  const channels = sources.filter((s) => s.channelId && !channelForbidden(apiKeyAuth, s.channelId)).map(toPublicChannel);
  return json({ data: { channels }, meta: { count: channels.length } });
}

// GET /v1/api/channels/programs?channel_id=X&since=ISO&until=ISO
export async function handleV1ChannelPrograms(request, env, url, apiKeyAuth) {
  if (!hasScope(apiKeyAuth, 'channels:read')) return scopeDeniedResponse('channels:read');
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const { channelId, errorResponse } = await resolveChannelIdOrError(env, {
    channelId: url.searchParams.get('channel_id'),
    channelUuid: url.searchParams.get('channel_uuid'),
  }, apiKeyAuth);
  if (errorResponse) return errorResponse;

  const since = url.searchParams.get('since');
  const until = url.searchParams.get('until');
  if (!since || !until) {
    return json({ error: 'Paramètres requis : since, until (ISO 8601).' }, 400);
  }
  const sinceMs = Date.parse(since);
  const untilMs = Date.parse(until);
  if (Number.isNaN(sinceMs) || Number.isNaN(untilMs)) {
    return json({ error: 'since/until doivent être des dates ISO 8601 valides.' }, 400);
  }
  if (untilMs <= sinceMs) {
    return json({ error: 'until doit être postérieur à since.' }, 400);
  }
  if ((untilMs - sinceMs) / (24 * 60 * 60 * 1000) > MAX_PROGRAMS_RANGE_DAYS) {
    return json({ error: `Plage maximale : ${MAX_PROGRAMS_RANGE_DAYS} jours.` }, 400);
  }

  let programs;
  try {
    programs = await queryProgramsInRange(env.DB, { channelId, sinceIso: since, untilIso: until });
  } catch (e) {
    return json({ error: e.message }, 500);
  }

  const publicPrograms = programs.map(toPublicProgram);

  // IAB Content Taxonomy tags — a genuinely separate scope
  // (content:read) from channels:read that gates the program data
  // itself. A key without content:read still sees every program
  // normally, just without this field — Cédric's explicit request
  // was to enrich the context passed to the Ad Server's decision
  // process, not to make program access itself depend on it.
  if (hasScope(apiKeyAuth, 'content:read')) {
    const titles = publicPrograms.map((p) => p.title).filter(Boolean);
    const tagsByTitle = await getContentIabTagsForTitles(env.DB, channelId, titles);
    for (const p of publicPrograms) {
      p.iab_tags = tagsByTitle.get(p.title) || [];
    }
  }

  return json({
    data: { channel_id: channelId, programs: publicPrograms },
    meta: { count: publicPrograms.length, since, until },
  });
}

// POST /v1/api/channels/refresh  { "channel_id": "..." }
// channels:write scope only — an external partner triggering a real
// fetch against a source feed is an action with side effects (a
// fresh D1 write), not a passive read.
export async function handleV1ChannelRefresh(request, env, url, apiKeyAuth) {
  if (!hasScope(apiKeyAuth, 'channels:write')) return scopeDeniedResponse('channels:write');
  const kvError = requireKv(env);
  if (kvError) return kvError;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps JSON invalide.' }, 400);
  }
  const { channelId, errorResponse } = await resolveChannelIdOrError(env, {
    channelId: (body?.channel_id || '').trim(),
    channelUuid: (body?.channel_uuid || '').trim(),
  }, apiKeyAuth);
  if (errorResponse) return errorResponse;

  const sources = await listSources(env.EPGDOCTOR_USERS);
  const source = sources.find((s) => s.channelId === channelId && s.url);
  if (!source) {
    return json({ error: 'Aucune source mémorisée pour ce channel_id.' }, 404);
  }

  let result;
  try {
    // lean: true — same reasoning as the internal "Actualiser" button
    // (handleChannelRefresh, routes/programs.js): this response never
    // reads report.dna or report.timeline_programs.
    result = await runCheckAndPersist(env, { url: source.url, lean: true });
  } catch (e) {
    return json(fetchFailureBody(e), 502);
  }

  return json({
    data: {
      channel_id: channelId,
      checked_at: new Date().toISOString(),
      program_count: result.report.summary?.program_count ?? null,
      issues_count: result.report.issues?.length ?? 0,
      valid: result.report.valid ?? null,
      latest_epg_date: result.report.latest_epg_date ?? null,
    },
  });
}

// GET /v1/api/channels/quality?channel_id=X&range=week|90d[&week_start=ISO]
// quality:read — content/programming analysis (ADN), reusing the
// exact same buildDna() the internal /channel-dna route calls, just
// re-shaped into this API's own envelope. 'week' requires week_start
// (snapped to that week's Monday, same convention every other
// week-scoped route in this app already uses); '90d' always means
// "now back through the retention window" — there's nothing further
// back to ask for.
export async function handleV1ChannelQuality(request, env, url, apiKeyAuth) {
  if (!hasScope(apiKeyAuth, 'quality:read')) return scopeDeniedResponse('quality:read');
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const { channelId, errorResponse } = await resolveChannelIdOrError(env, {
    channelId: url.searchParams.get('channel_id'),
    channelUuid: url.searchParams.get('channel_uuid'),
  }, apiKeyAuth);
  if (errorResponse) return errorResponse;

  const range = url.searchParams.get('range');
  if (range !== 'week' && range !== '90d') {
    return json({ error: "Paramètre requis : range (\"week\" ou \"90d\")." }, 400);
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
  } else {
    untilIso = new Date().toISOString();
    sinceIso = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  }

  let programs;
  try {
    programs = await queryProgramsInRange(env.DB, { channelId, sinceIso, untilIso, limit: DNA_QUERY_LIMIT });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
  const dna = buildDna({ programs });
  const truncated = programs.length >= DNA_QUERY_LIMIT;
  return json({ data: { channel_id: channelId, dna, range: { since: sinceIso, until: untilIso } }, meta: { truncated } });
}

// GET /v1/api/channels/heatmap?channel_id=X&week_start=ISO
// quality:read — the weekly density/freshness/quality grid, reusing
// buildHeatmap() exactly as the internal /channel-heatmap route does.
export async function handleV1ChannelHeatmap(request, env, url, apiKeyAuth) {
  if (!hasScope(apiKeyAuth, 'quality:read')) return scopeDeniedResponse('quality:read');
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const { channelId, errorResponse } = await resolveChannelIdOrError(env, {
    channelId: url.searchParams.get('channel_id'),
    channelUuid: url.searchParams.get('channel_uuid'),
  }, apiKeyAuth);
  if (errorResponse) return errorResponse;

  const weekStart = url.searchParams.get('week_start');
  if (!weekStart || Number.isNaN(Date.parse(weekStart))) {
    return json({ error: 'Paramètre requis : week_start (ISO, date de début).' }, 400);
  }

  const weekStartMs = snapToMondayMs(Date.parse(weekStart));
  const sinceIso = new Date(weekStartMs).toISOString();
  const untilIso = new Date(weekStartMs + WEEK_MS).toISOString();

  let programs;
  try {
    programs = await queryProgramsInRange(env.DB, { channelId, sinceIso, untilIso, limit: HEATMAP_QUERY_LIMIT });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
  const heatmap = buildHeatmap(programs, weekStartMs);
  const truncated = programs.length >= HEATMAP_QUERY_LIMIT;
  return json({ data: { channel_id: channelId, heatmap, range: { since: sinceIso, until: untilIso } }, meta: { truncated } });
}

// GET /v1/api/channels/ad-load?channel_id=X
// ad-load:read — daily/hourly SCTE avail stats, reusing the same
// buildAdLoadResponsePayload() the internal /channel-ad-load route
// calls (exported from routes/adload.js specifically for this reuse).
// epg_daily/epg_daily_truncated are deliberately omitted here — those
// fields serve the internal EPG × Ad Load cross-reference widget
// specifically, not a general "ad load" concept a partner asked for.
//
// ssai_totals (data) / ssai_configured, ssai_warning (meta) — Cédric,
// 2026-09-25: "il faut du coup revoir MCP et api pour prendre en
// compte cela et retourner des infos differentes selon les demandes",
// right after confirming the Broadpeak SSAI integration works in
// production. `stats` here is SCHEDULED/planned avail inventory (a
// partner's own SCTE export) — for a channel with a Broadpeak
// serviceId configured, ssai_totals adds the REAL ad insertions/
// impressions Broadpeak actually recorded over that exact same period
// (stats.period), so a caller can compute a genuine fill ratio
// (real insertions ÷ scheduled avails) instead of only ever seeing the
// planned side. See fetchSsaiCrossReference's own header (lib/broadpeak.js)
// for the three honest states this distinguishes (not configured /
// configured but nothing to compare yet / configured and compared).
export async function handleV1ChannelAdLoad(request, env, url, apiKeyAuth) {
  if (!hasScope(apiKeyAuth, 'ad-load:read')) return scopeDeniedResponse('ad-load:read');
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const { channelId, errorResponse } = await resolveChannelIdOrError(env, {
    channelId: url.searchParams.get('channel_id'),
    channelUuid: url.searchParams.get('channel_uuid'),
  }, apiKeyAuth);
  if (errorResponse) return errorResponse;

  let payload;
  try {
    payload = await buildAdLoadResponsePayload(env, channelId, { targetMinutes: url.searchParams.get('target_minutes') });
  } catch (e) {
    return json({ error: explainD1SchemaError(e).message }, 500);
  }
  const ssai = await fetchSsaiCrossReference(env, channelId, payload.stats ? payload.stats.period : null);
  return json({
    data: { channel_id: channelId, stats: payload.stats, hourly_trend: payload.hourly_trend, break_spacing: payload.break_spacing, ssai_totals: ssai.totals, ssai_by_platform: ssai.by_platform },
    meta: { ssai_configured: ssai.configured, ssai_warning: ssai.warning },
  });
}

// GET /v1/api/channels/ad-fill-rate?channel_id=X&week_start=ISO
// ad-load:read — the Ad Server fill-rate heatmap, reusing the same
// cross-reference logic as the internal /channel-ad-fill-heatmap
// route. Best-effort exactly like that route: an unreachable Ad
// Server still returns a real (all NO_REQUEST) heatmap with a warning
// explaining why, rather than failing the whole request.
export async function handleV1ChannelAdFillRate(request, env, url, apiKeyAuth) {
  if (!hasScope(apiKeyAuth, 'ad-load:read')) return scopeDeniedResponse('ad-load:read');
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const { channelId, errorResponse } = await resolveChannelIdOrError(env, {
    channelId: url.searchParams.get('channel_id'),
    channelUuid: url.searchParams.get('channel_uuid'),
  }, apiKeyAuth);
  if (errorResponse) return errorResponse;

  const weekStart = url.searchParams.get('week_start');
  if (!weekStart || Number.isNaN(Date.parse(weekStart))) {
    return json({ error: 'Paramètre requis : week_start (ISO, date de début).' }, 400);
  }

  const weekStartMs = snapToMondayMs(Date.parse(weekStart));
  const sinceIso = new Date(weekStartMs).toISOString();
  const untilIso = new Date(weekStartMs + WEEK_MS).toISOString();

  let breakRows;
  try {
    breakRows = await getAdLoadBreaksRange(env.DB, channelId, sinceIso, untilIso);
  } catch (e) {
    return json({ error: explainD1SchemaError(e).message }, 500);
  }

  if (!breakRows.length) {
    return json({ data: { channel_id: channelId, heatmap: null, range: { since: sinceIso, until: untilIso } }, meta: { ad_serving_warning: null } });
  }

  const { decisions, error: adServingError } = await fetchAdServingDecisions(env);
  const heatmap = buildAdFillRateHeatmap(breakRows, decisions || [], weekStartMs);
  return json({
    data: { channel_id: channelId, heatmap, range: { since: sinceIso, until: untilIso } },
    meta: { ad_serving_warning: adServingError },
  });
}

// GET /v1/api/channels/monetization?channel_id=X&platform=Y
// monetization:read — a genuinely new, separate scope from ad-load:read:
// this is REVENUE data (money actually generated by imported partner
// reports — Rakuten today, see lib/monetization.js's own header),
// deliberately kept its own concern from ad-load:read's scheduled/
// structural avail inventory (never revenue). Cédric, 2026-09-25: "il
// faut mettre a jour nos apis web et le MCP afin de pouvoir exposer (en
// lecture) les nouvelles données de monetisation" — reuses the exact
// same computeMonetizationStats() the internal GET /channel-monetization
// route calls (routes/monetization.js's own buildMonetizationResponsePayload),
// just re-shaped into this API's own { data, meta } envelope. platform
// defaults to 'all' (every imported platform summed together) exactly
// like the internal route — a partner asking for one specific platform
// passes it explicitly, never guessed.
export async function handleV1ChannelMonetization(request, env, url, apiKeyAuth) {
  if (!hasScope(apiKeyAuth, 'monetization:read')) return scopeDeniedResponse('monetization:read');
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const { channelId, errorResponse } = await resolveChannelIdOrError(env, {
    channelId: url.searchParams.get('channel_id'),
    channelUuid: url.searchParams.get('channel_uuid'),
  }, apiKeyAuth);
  if (errorResponse) return errorResponse;

  const platform = url.searchParams.get('platform') || 'all';

  let rows, platforms;
  try {
    [rows, platforms] = await Promise.all([
      getMonetizationDaily(env.DB, channelId, platform),
      getMonetizationPlatforms(env.DB, channelId),
    ]);
  } catch (e) {
    return json({ error: explainD1SchemaError(e).message }, 500);
  }

  const stats = computeMonetizationStats(rows);
  // ssai_totals / ssai_configured / ssai_warning — same 2026-09-25
  // cross-reference addition as handleV1ChannelAdLoad above, aligned to
  // this channel's own imported revenue period instead of its avail
  // schedule: lets a caller sanity-check revenue against real ad
  // volume (e.g. a real eCPM = net_revenue ÷ real impressions) for a
  // channel with direct Broadpeak access, without a second call.
  const ssai = await fetchSsaiCrossReference(env, channelId, stats ? stats.period : null);
  return json({
    data: { channel_id: channelId, stats, platforms, platform_labels: MONETIZATION_PLATFORM_LABELS, ssai_totals: ssai.totals, ssai_by_platform: ssai.by_platform },
    meta: { platform, ssai_configured: ssai.configured, ssai_warning: ssai.warning },
  });
}

// GET /v1/api/channels/ssai-heatmap?channel_id=X&week_start=ISO
// monetization:read (same scope as get_channel_monetization — this is
// still "how are ads actually being served/consumed on this channel",
// just from a different, complementary source: real Broadpeak SSAI ad
// events at hourly granularity, not a partner's own daily revenue
// report). Cédric, 2026-09-25: "on peut raffiner notre heatmap et
// redescendre à l'heure plutôt que la journée" for channels OKAST has
// direct Broadpeak access to (Adrenaline/SPICA first). No D1 at all —
// broadpeakServiceId lives on the KV source record (models/sources.js),
// same place as logoUrl/playerUrl, and the consumption numbers
// themselves come live from Broadpeak, never persisted locally.
//
// Graceful in the two real "nothing to show" cases, exactly mirroring
// handleV1ChannelAdFillRate just above for the Ad Server case:
// data.heatmap:null + meta.ssai_configured:false when this channel has
// no Broadpeak platform configured at all (most channels — not an
// error, just not every channel has this access), and
// data.heatmap:null + meta.ssai_configured:true + meta.ssai_warning
// when one IS configured but Broadpeak itself couldn't be reached
// right now.
//
// Cédric, 2026-09-25, right after shipping the original single-
// serviceId version: "chaque chaine avec BPK est donc distribuable sur
// plusieurs plateformes. j'ai des codes service ID differents dans ce
// cas la" (Rakuten TV, Xiaomi TV+, TCL, Plex...) — a channel can now
// carry several Broadpeak platforms (models/sources.js's
// broadpeakServices), reused via the shared fetchSsaiHeatmap helper
// (lib/broadpeak.js, also used by the internal /channel-ssai-heatmap
// route). An optional `platform` query param picks out exactly one
// (omitted/'all' combines every configured platform's real activity
// into one heatmap); `data.platforms` always lists every configured
// platform so a caller can build its own selector without a second
// call — data.service_id (a single number) is gone, replaced by that
// list plus `data.platform` naming which one this particular response
// represents.
export async function handleV1ChannelSsaiHeatmap(request, env, url, apiKeyAuth) {
  if (!hasScope(apiKeyAuth, 'monetization:read')) return scopeDeniedResponse('monetization:read');
  const kvError = requireKv(env);
  if (kvError) return kvError;

  const { channelId, errorResponse } = await resolveChannelIdOrError(env, {
    channelId: url.searchParams.get('channel_id'),
    channelUuid: url.searchParams.get('channel_uuid'),
  }, apiKeyAuth);
  if (errorResponse) return errorResponse;

  const weekStart = url.searchParams.get('week_start');
  if (!weekStart || Number.isNaN(Date.parse(weekStart))) {
    return json({ error: 'Paramètre requis : week_start (ISO, date de début).' }, 400);
  }
  const platformParam = url.searchParams.get('platform');

  const weekStartMs = snapToMondayMs(Date.parse(weekStart));
  const result = await fetchSsaiHeatmap(env, channelId, weekStartMs, platformParam);
  if (result.invalidPlatform) {
    return json({ error: `Plateforme Broadpeak inconnue pour cette chaîne : "${platformParam}". Plateformes configurées : ${result.platforms.map((p) => p || '(sans nom)').join(', ')}.` }, 400);
  }

  return json({
    data: { channel_id: channelId, heatmap: result.heatmap, range: result.range, platforms: result.platforms, platform: result.platform },
    meta: { ssai_configured: result.configured, ssai_warning: result.warning },
  });
}

// ---------------------------------------------------------------------
// GET /v1/api/channels/context — the OKAST Ad Server V7 preload
// endpoint (V7_EPG_DOCTOR_CONTEXT_ENDPOINT_SPEC.md). A complete,
// unpaginated snapshot of scheduled programs + ad breaks + IAB tags
// for one channel over a bounded window, meant to be preloaded by the
// Ad Server days ahead of time and never called during a live VAST
// request — see the spec's own §1/§3 for the full "authoritative
// snapshot" semantics this implements.
//
// Two blocking design questions the spec itself raised (§10) were
// resolved with Cédric before this was built, not guessed at:
//   - program_id: models/program-identities.js — an internally
//     assigned, persistent UUID (exact match by the feed's own source
//     uid when usable, bounded fuzzy title+schedule match otherwise),
//     since no EPG provider offers a persistent program id today.
//   - break_id: migrations/0011 — stable_id, an internally assigned
//     UUID preserved across re-imports of the same break_start.
//     okast_break_id (also on the same row) is reserved for OKAST's
//     own future persistent break id (confirmed announced, not yet
//     shipped, 2026-08-25) — once real, it will take priority over
//     stable_id as the exposed break_id without any change to this
//     endpoint's own response shape.
// ---------------------------------------------------------------------

const CONTEXT_ERROR_CODES = {
  INVALID_RANGE: 'INVALID_RANGE',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  CHANNEL_NOT_FOUND: 'CHANNEL_NOT_FOUND',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
};

function contextErrorResponse(status, code, message) {
  return json({ error: message, code }, status);
}

// Finds which program (if any) a break's own start falls inside —
// computed fresh on every request, never stored: no persisted
// break->program relationship exists anywhere in this app (the
// existing fill-rate cross-reference, lib/adload.js's own
// classifyBreakFillState, already computes this same kind of window
// match on the fly rather than from a stored foreign key). null is
// the spec's own explicit, valid value for "coupure inter-programmes"
// (§5) — never fabricated.
function findProgramIdForBreak(breakStartMs, programs) {
  for (const p of programs) {
    const startMs = Date.parse(p.start);
    const endMs = Date.parse(p.end);
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) continue;
    if (breakStartMs >= startMs && breakStartMs < endMs) return p.program_id;
  }
  return null;
}

// Internal source labels -> the spec's own §5 examples
// ("epg_doctor_manual", "epg_doctor_ai", "provider"). 'category_mapping'
// rather than 'ai' for the automatic path — deliberately: this app's
// auto-mapping (lib/iab-taxonomy.js's own EDITORIAL_CATEGORY_TO_IAB)
// is a fixed, deterministic rules table keyed on the feed's own
// editorial category text, not a real machine-learning classification
// — labeling it "ai" would overstate what actually produced the tag.
function iabTagSourceLabel(internalSource) {
  return internalSource === 'manual' ? 'epg_doctor_manual' : 'epg_doctor_category_mapping';
}

// Builds the spec's own `iab` object (§4) for one program's title, or
// null when the title has no stored tags at all (§5: "L'absence de
// tags est valide"). confidence is ALWAYS null here, even for the
// automatic path — the spec allows a real 0-1 confidence score "pour
// une classification automatique", but this app's own auto-mapping is
// a deterministic rules table with no genuine probabilistic score to
// report; inventing a plausible-looking number (e.g. a flat 0.8)
// would be more misleading than an honest null.
// Ad Server request (relayed by Cédric, 2026-09-08): "on affiche les
// mots cles dominants donc on a bien cela, et c'est ca que'on veut
// transmettre" — reuses the exact same word-extraction logic already
// powering the "Mots-clés dominants" DNA card (extractWords,
// lib/dna.js), applied here per PROGRAM rather than aggregated
// across an entire channel's own catalogue — a genuinely different
// scope from dna.top_keywords, which only ever surfaces words
// appearing at least twice across many programs and would be empty
// or misleading for any single one of them. Deduplicated (extractWords
// itself doesn't dedupe — the same word appearing in both title and
// description would otherwise appear twice) and capped at a
// reasonable size so a genuinely long description can't balloon a
// single program's own payload.
const MAX_PROGRAM_KEYWORDS = 15;
function buildProgramKeywords(title, subtitle, description) {
  const text = [title, subtitle, description].filter(Boolean).join(' ');
  const seen = new Set();
  const out = [];
  for (const word of extractWords(text)) {
    if (seen.has(word)) continue;
    seen.add(word);
    out.push(word);
    if (out.length >= MAX_PROGRAM_KEYWORDS) break;
  }
  return out;
}

function buildIabBlock(tagsWithSource) {
  if (!tagsWithSource || !tagsWithSource.tags || !tagsWithSource.tags.length) return null;
  return {
    taxonomy: IAB_TAXONOMY_NAME,
    version: IAB_TAXONOMY_VERSION,
    cattax: IAB_CATTAX,
    tags: tagsWithSource.tags.map((t) => ({
      term_id: t.code,
      label: t.label,
      source: iabTagSourceLabel(tagsWithSource.source),
      confidence: null,
    })),
  };
}

async function computeContextEtag(programsPart, breaksPart) {
  // Hashes only the actual content (programs + ad_breaks), never
  // meta.generated_at — an ETag has to represent whether the DATA
  // changed, not whether the clock moved since the last call, or
  // If-None-Match would never hit a real 304 at all.
  const data = JSON.stringify({ programs: programsPart, ad_breaks: breaksPart });
  const hashBuffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
  const hashHex = [...new Uint8Array(hashBuffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `"${hashHex}"`;
}

export async function handleV1ChannelContext(request, env, url, apiKeyAuth) {
  if (!hasScope(apiKeyAuth, 'channels:read')) return scopeDeniedResponse('channels:read');
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const { channelId, error: channelResolveError, errorCode: channelResolveErrorCode } = await resolveChannelId(env.EPGDOCTOR_USERS, {
    channelId: url.searchParams.get('channel_id'),
    channelUuid: url.searchParams.get('channel_uuid'),
  });
  if (channelResolveError) {
    // An unknown channel_uuid is semantically a not-found case (404,
    // same as an unknown channel_id further down this function) — a
    // real missing-parameter validation error (400 INVALID_RANGE) is
    // the only other case resolveChannelId can produce here (KV is
    // already required by every route using channel_uuid, so
    // KV_UNAVAILABLE is unreachable in this environment).
    if (channelResolveErrorCode === 'UNKNOWN_UUID') {
      return contextErrorResponse(404, CONTEXT_ERROR_CODES.CHANNEL_NOT_FOUND, channelResolveError);
    }
    return contextErrorResponse(400, CONTEXT_ERROR_CODES.INVALID_RANGE, channelResolveError);
  }

  if (channelForbidden(apiKeyAuth, channelId)) {
    return contextErrorResponse(403, CONTEXT_ERROR_CODES.FORBIDDEN, CHANNEL_FORBIDDEN_MESSAGE);
  }

  const since = url.searchParams.get('since');
  const until = url.searchParams.get('until');
  if (!since || !until) {
    return contextErrorResponse(400, CONTEXT_ERROR_CODES.INVALID_RANGE, 'Paramètres requis : since, until (ISO 8601).');
  }
  const sinceMs = Date.parse(since);
  const untilMs = Date.parse(until);
  if (Number.isNaN(sinceMs) || Number.isNaN(untilMs)) {
    return contextErrorResponse(400, CONTEXT_ERROR_CODES.INVALID_RANGE, 'since/until doivent être des dates ISO 8601 valides.');
  }
  if (untilMs <= sinceMs) {
    return contextErrorResponse(400, CONTEXT_ERROR_CODES.INVALID_RANGE, 'until doit être postérieur à since.');
  }
  if ((untilMs - sinceMs) / (24 * 60 * 60 * 1000) > MAX_CONTEXT_RANGE_DAYS) {
    return contextErrorResponse(400, CONTEXT_ERROR_CODES.INVALID_RANGE, `Plage maximale : ${MAX_CONTEXT_RANGE_DAYS} jours.`);
  }

  // §7: 404 CHANNEL_NOT_FOUND for an unknown channel_id — same source
  // of truth (listSources/KV) every other partner-facing route in
  // this file already checks a channel_id against.
  const sources = await listSources(env.EPGDOCTOR_USERS);
  const knownChannel = sources.some((s) => s.channelId === channelId);
  if (!knownChannel) {
    return contextErrorResponse(404, CONTEXT_ERROR_CODES.CHANNEL_NOT_FOUND, `channel_id inconnu : "${channelId}".`);
  }

  let rawPrograms;
  let rawBreaks;
  try {
    [rawPrograms, rawBreaks] = await Promise.all([
      queryProgramsForContext(env.DB, { channelId, sinceIso: since, untilIso: until }),
      getAdLoadBreaksForContext(env.DB, channelId, since, until),
    ]);
  } catch (e) {
    return contextErrorResponse(503, CONTEXT_ERROR_CODES.SERVICE_UNAVAILABLE, explainD1SchemaError(e).message);
  }

  const titles = rawPrograms.map((p) => p.title).filter(Boolean);
  const tagsByTitle = await getContentIabTagsWithSourceForTitles(env.DB, channelId, titles);

  const publicPrograms = rawPrograms.map((p) => ({
    program_id: p.program_id,
    // Ad Server request (2026-09-08): "un identifiant stable de
    // série / émission récurrente [...] pour reconnaître le même
    // programme à travers plusieurs diffusions sans nous baser
    // uniquement sur son titre." Right next to program_id — both are
    // identifiers, categories/keywords/iab further down are
    // classification. Genuinely null for the large majority of feeds
    // today (see extractSeriesId's own comment, lib/normalizer.js,
    // for the full real reasoning) — never fabricated from title.
    series_id: p.series_id ?? null,
    start: p.start,
    end: p.end,
    title: p.title,
    subtitle: p.subtitle ?? null,
    description: p.description ?? null,
    categories: p.category ?? [],
    // Cédric, 2026-09-07: "c'est justement l'aderver qui en a
    // besoin." Genuinely deliberately left out at first
    // (routes/v1-api.js's own toPublicProgram, 1.9.31) on the strength
    // of V7_EPG_DOCTOR_CONTEXT_ENDPOINT_SPEC.md's own § 6 ("des images
    // de programme... non nécessaires au contexte publicitaire") —
    // that exclusion's own stated reasoning was "not necessary to the
    // ad context", and Cédric has now confirmed directly that it
    // genuinely IS necessary here, which means this program never
    // actually fell under that exclusion's own real condition in the
    // first place. The written spec document itself still says
    // otherwise and hasn't been updated to match — worth flagging to
    // Cédric so it doesn't mislead whoever reads it next, not
    // something to silently paper over here.
    image_url: p.image_url ?? null,
    iab: buildIabBlock(tagsByTitle.get(p.title)),
    // Ad Server request (2026-09-08): "EPG programme → keywords →
    // mapping IAB → contextual targeting [...] pas besoin de faire
    // vous-mêmes le mapping vers IAB : l'Ad Server s'en charge à
    // partir de son propre dictionnaire keyword → IAB Content 3.1."
    // Deliberately raw and unmapped — iab (native tags, taken as
    // authoritative when present) and keywords (this app's own
    // editorial terms, extracted from title/subtitle/description via
    // the same logic already powering the "Mots-clés dominants" DNA
    // card) stay two separate, complementary fields, never merged
    // into one.
    keywords: buildProgramKeywords(p.title, p.subtitle, p.description),
    updated_at: p.checked_at,
  }));

  const publicBreaks = rawBreaks.map((b) => {
    const startMs = Date.parse(b.break_start);
    const endIso = new Date(startMs + (b.break_duration_s || 0) * 1000).toISOString();
    return {
      break_id: b.okast_break_id || b.stable_id, // a real external OKAST id, once it ships, always wins over our own internally-assigned one — see the section header comment above
      program_id: findProgramIdForBreak(startMs, rawPrograms),
      start: b.break_start,
      end: endIso,
      duration_seconds: Math.round(b.break_duration_s || 0),
      position: 'unknown', // no real signal exists anywhere in this app to distinguish preroll/midroll/postroll today — never fabricated
      updated_at: b.imported_at,
    };
  });

  const etag = await computeContextEtag(publicPrograms, publicBreaks);
  const ifNoneMatch = request.headers.get('If-None-Match');
  if (ifNoneMatch && ifNoneMatch === etag) {
    return new Response(null, { status: 304, headers: { ETag: etag, ...corsHeaders() } });
  }

  const updatedAtCandidates = [
    ...publicPrograms.map((p) => p.updated_at),
    ...publicBreaks.map((b) => b.updated_at),
  ].filter(Boolean);
  let sourceUpdatedAt = updatedAtCandidates.length ? updatedAtCandidates.sort().at(-1) : null;
  // Ad Server, 2026-08-25: "meta.source_updated_at must be a
  // non-empty string pour memocar" — a real gap: a channel with
  // genuinely no programs and no breaks in the REQUESTED WINDOW had
  // nothing for updatedAtCandidates to derive itself from, so this
  // stayed null even though the channel itself may well have real
  // checked_at history elsewhere. Falls back to the freshest checked_at
  // across the WHOLE channel — an extra D1 read, but only ever paid
  // when the window is genuinely empty, never on the common path.
  if (!sourceUpdatedAt) {
    sourceUpdatedAt = await getLastCheckedAt(env.DB, channelId);
  }
  // Last resort — the channel has literally never been checked at
  // all (no programs row anywhere, in or out of this window). The Ad
  // Server's schema requires a non-empty string unconditionally; "now"
  // is the honest answer here ("nothing more recent than this moment
  // is known"), never a fabricated historical value.
  if (!sourceUpdatedAt) {
    sourceUpdatedAt = new Date().toISOString();
  }

  const coverageUntil = await getLatestEpgDate(env.DB, channelId);

  const responseBody = {
    data: {
      channel_id: channelId,
      programs: publicPrograms,
      ad_breaks: publicBreaks,
    },
    meta: {
      since,
      until,
      generated_at: new Date().toISOString(),
      source_updated_at: sourceUpdatedAt,
      coverage_until: coverageUntil,
      program_count: publicPrograms.length,
      ad_break_count: publicBreaks.length,
    },
  };

  return json(responseBody, 200, { ETag: etag, 'X-Result-Count': String(publicPrograms.length) });
}
