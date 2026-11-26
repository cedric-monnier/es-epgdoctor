// adload-read.js — routes de lecture de l'ad load (quotidien, horaire, coupures, taux de remplissage, croisement avec l'EPG) et leurs constructeurs de réponse.
// (Extrait de routes/adload.js en 1.10.87 — aucun changement de comportement.)

import { computeAdLoadStats, buildAdLoadHeatmap, aggregateBreaksToHourly, aggregateBreaksToDaily, computeHourlyTrendSeries, computeBreakSpacing, buildAdFillRateHeatmap } from '../lib/adload.js';
import { fetchAdServingDecisions } from '../lib/adserving-api.js';
import { getAdLoadDaily, getAdLoadHourlyRange, getAdLoadBreaksRange, getAllAdLoadBreaks } from '../models/adload.js';
import { queryProgramsInRange } from '../models/programs.js';
import { resolveChannelUuid } from '../models/sources.js';
import { buildDailyEpgProfile } from '../lib/daily-epg-profile.js';
import { json, requireD1, channelForbidden, explainD1SchemaError } from '../lib/http.js';

// A daily-granularity CSV is tiny even over years (a few hundred
// lines) — 2MB is already generous headroom over any legitimate
// export, so anything past it is far more likely a mistaken upload
// (wrong file entirely) than a genuinely huge valid report.
export const MAX_CSV_BYTES = 2 * 1024 * 1024;

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export const DAY_MS = 24 * 60 * 60 * 1000;

// Same cap as lib/dna.js's 90-day range query, for the same reason:
// bound the worst case D1 query cost rather than fetch an unbounded
// number of programs for a long-imported ad-load period.
//
// Cédric, 2026-09-25, real production incident: "Ad loads : la UI
// affiche 'Le service est momentanément indisponible', si je fais un
// import, meme pb" — for ADRENALINE SPICA LIFE specifically. Confirmed
// directly against production D1: Cloudflare error 1102 ("Worker
// exceeded resource limits"), and that channel alone has 202,761 rows
// in `programs` — EVERY one of them inside this channel's own ad-load
// period (51 days, ~4,000 programs per check × 426 checks, no
// retention thinning seen for this table). The comment above ASSUMES
// queryProgramsInRange (models/programs.js) bounds its own D1 fetch by
// `limit` — true when that function was written, no longer true since
// its 2026-09-18 rewrite (see that file's own header): it now fetches
// EVERY row matching [since, until) unconditionally, dedupes/sorts all
// of it in JS, and only applies `limit` via a final .slice() — `limit`
// here was never actually bounding the real cost, just the RESULT
// size. That rewrite is already the site of 3 real prior production
// incidents (duplicate blocks, a 300s query, a heatmap correctness
// bug) from touching its dedup logic, so this fix deliberately does
// NOT touch that shared function (also feeding Timeline/DNA/Heatmap/
// Content) under time pressure — see EPG_CROSSREF_MAX_DAYS below,
// which narrows the WINDOW this one caller passes instead.
const EPG_PROGRAM_LIMIT = 5000;

// The EPG × Ad Load cross-reference is the only consumer of
// queryProgramsInRange anywhere in this app that can request its
// channel's ENTIRE ad-load history in one call (every other call site
// is a single day/week/month) — for a channel checked often enough,
// densely enough, for long enough (ADRENALINE SPICA LIFE above), that
// window's raw matching-row count is what actually blew the Worker's
// CPU/memory budget, regardless of EPG_PROGRAM_LIMIT. Capped here to
// the most recent EPG_CROSSREF_MAX_DAYS days of the period instead of
// the whole thing — days outside that window simply render as "no EPG
// data" in the cross-reference table (buildDailyEpgProfile's own
// existing, already-safe empty-bucket case for a day nothing was
// fetched for), never a crash. The KPI row and trend chart above the
// table are UNCHANGED by this: both read stats.series/stats.totals
// directly, computed from the full merged ad-load rows, never from
// epg_daily. A stopgap, not a fix for queryProgramsInRange's own
// underlying "cost scales with matched rows, not with limit" issue —
// that needs its own dedicated, carefully-tested pass given its
// incident history, not a change rushed alongside an active outage.
const EPG_CROSSREF_MAX_DAYS = 14;

// Same Monday-snap logic as routes/programs.js's own (non-exported)
// snapToMondayMs — duplicated rather than imported across route
// modules, matching this codebase's existing precedent for this exact
// small utility (see client/utils.js's snapToMondayIso, duplicated
// there for the same reason and documented as such).
export function snapToMondayMs(ms) {
  const d = new Date(ms);
  const day = d.getUTCDay();
  const daysSinceMonday = day === 0 ? 6 : day - 1;
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - daysSinceMonday);
  return d.getTime();
}

/**
 * Guards against the two real mistakes an ad-load import can silently
 * make, neither of which the parser itself can catch (a CSV is valid
 * on its own terms regardless of which channel it gets attached to):
 * importing against the WRONG channel_id, or importing a period the
 * channel's own EPG history in D1 doesn't actually cover (e.g. a
 * synthetic test fixture's date range never checked against a real
 * channel's own program history). Both leave ad-load data "floating"
 * with nothing in `programs` to cross-reference it against — every
 * EPG × Ad Load join in this app (buildDailyEpgProfile,
 * buildContentAdExposure, buildContentAdEnvironment) would then
 * silently return null/empty for that period, which reads as "no ad
 * data" rather than the real problem ("ad data for a period/channel
 * with no matching EPG history").
 *
 * Deliberately a WARNING, not a hard block — importing ad-load data
 * ahead of a channel's first EPG check is a legitimate sequence, not
 * always a mistake, so this surfaces the mismatch rather than
 * preventing it. Best-effort: a failure here (e.g. a `programs`
 * schema issue) must never block the ad-load import itself, which is
 * the actual point of the request.
 *
 * @returns a warning string, or null if at least one program exists
 *   for this channel anywhere in [sinceIso, untilIso).
 */
export async function checkEpgCoverageWarning(env, channelId, sinceIso, untilIso) {
  try {
    const programs = await queryProgramsInRange(env.DB, { channelId, sinceIso, untilIso, limit: 1 });
    if (!programs.length) {
      return `Aucune diffusion EPG connue pour cette chaîne entre ${sinceIso.slice(0, 10)} et ${untilIso.slice(0, 10)} — vérifiez que le channel_id est le bon avant de vous fier à ces données.`;
    }
  } catch {
    // best-effort — see function doc
  }
  return null;
}

// Resolves the provider's raw channel_id (what every Ad Load import
// route still receives from the client — see routes/programs.js and
// migrations/0007_channel_uuid.sql for why this exists at all) to this
// app's own canonical channel UUID, so channel_uuid can be written
// alongside every imported row. Best-effort, like checkEpgCoverageWarning
// just above: a missing KV binding or a lookup failure must never
// block the ad-load import itself — that's the actual point of the
// request. Returns null in that case (or when no memorized source
// matches this channel_id at all), same as resolveChannelUuid's own
// null case (models/sources.js).
export async function resolveChannelUuidBestEffort(env, channelId) {
  if (!env.EPGDOCTOR_USERS) return null;
  try {
    return await resolveChannelUuid(env.EPGDOCTOR_USERS, channelId);
  } catch {
    return null;
  }
}

// Shared by both handleImportAdLoad and handleGetAdLoad — the same
// "stats + EPG cross-reference" payload either way, so importing a
// fresh CSV and simply re-loading the page both end up with the exact
// same joined data. Before this was extracted, only the GET route
// computed epg_daily — meaning the cross-reference table and its
// correlation insights would go blank right after a successful
// import, only reappearing on the NEXT load. One function, one place
// this can drift out of sync.
export async function buildAdLoadResponsePayload(env, channelId, { targetMinutes } = {}) {
  const dailyRows = await getAdLoadDaily(env.DB, channelId);
  // Break-level data, when it exists, is MERGED in rather than simply
  // replacing the daily-aggregate rows outright — Cédric's own
  // description of the real situation: real daily-aggregate files for
  // most of a channel's history, with break-level detail arriving
  // (today, only the synthetic file being tested) for a subset of
  // dates. Breaks WIN for any date where both exist (more precise —
  // real timestamps, not just a daily total), daily-aggregate numbers
  // fill in every other date. This is what makes a single unified
  // import genuinely work end to end, not just for the hourly heatmap.
  const breakRows = await getAllAdLoadBreaks(env.DB, channelId);
  const breaksByDate = new Map(aggregateBreaksToDaily(breakRows).map((r) => [r.date, r]));
  const merged = new Map();
  for (const r of dailyRows) merged.set(r.date, r);
  for (const [date, r] of breaksByDate) merged.set(date, r);
  const rows = [...merged.values()].sort((a, b) => a.date.localeCompare(b.date));

  const stats = computeAdLoadStats(rows);

  // EPG × Ad Load cross-reference — same date range as the ad-load
  // data itself, joined server-side by date (buildDailyEpgProfile
  // returns one entry per date in stats.series, in the same order) so
  // the client never has to align two independently-fetched date
  // arrays itself. Only computed when there's actually an ad-load
  // period to join against — no stats, nothing to cross-reference.
  let epgDaily = null;
  let epgTruncated = false;
  if (stats) {
    // See EPG_CROSSREF_MAX_DAYS's own comment above: only the most
    // recent slice of the period is actually FETCHED from D1 — fullDates
    // (every date the ad-load period covers) is still what gets passed
    // to buildDailyEpgProfile below, so a day outside the fetched
    // window still gets its own row in epg_daily, just with no EPG data
    // (that function's existing empty-bucket case), never a shorter
    // array the client would have to re-align against stats.series.
    const fullDates = stats.series.map((s) => s.date);
    const crossRefSinceDate = fullDates.length > EPG_CROSSREF_MAX_DAYS
      ? fullDates[fullDates.length - EPG_CROSSREF_MAX_DAYS]
      : stats.period.start;
    const sinceIso = crossRefSinceDate + 'T00:00:00.000Z';
    const untilIso = new Date(Date.parse(stats.period.end + 'T00:00:00.000Z') + DAY_MS).toISOString();
    const programs = await queryProgramsInRange(env.DB, { channelId, sinceIso, untilIso, limit: EPG_PROGRAM_LIMIT });
    epgTruncated = programs.length === EPG_PROGRAM_LIMIT;
    epgDaily = buildDailyEpgProfile(programs, fullDates);
  }

  // Trend chart granularity — Cédric's follow-up once break-level data
  // actually existed in production: the chart only plotted day-level
  // points even once break data made hourly resolution possible.
  // Automatic (no selector, his explicit choice) — a SEPARATE series
  // from `stats` above, so the top KPI row (whole-period averages)
  // stays computed from the full merged history exactly as before;
  // only the trend chart's own x-axis granularity changes when this
  // is present.
  const hourlyTrend = computeHourlyTrendSeries(breakRows);

  // Écart entre coupures (2026-09-30) — computed from the same break
  // rows already loaded above, no extra D1 read. null when fewer than two
  // break-level rows exist (a daily-aggregate-only channel has no timing).
  const breakSpacing = computeBreakSpacing(breakRows, { targetMinutes });

  return { stats, epg_daily: epgDaily, epg_daily_truncated: epgTruncated, hourly_trend: hourlyTrend, break_spacing: breakSpacing };
}

// EPG × Ad Load cross-reference, scoped to a single week — Cédric's
// explicit request: this widget should be able to navigate through
// time (past/future), exactly like every other Ads-tab widget
// already does, rather than always showing the channel's WHOLE
// merged ad-load history at once. A SEPARATE function from
// buildAdLoadResponsePayload above, which stays unchanged and keeps
// feeding the main "Ad Load Profile" card (that one deliberately
// shows the full history, no navigation) — this one only feeds the
// cross-reference widget.
//
// getAdLoadDaily/getAllAdLoadBreaks have no range parameter of their
// own (always return the channel's whole history) — filtering to the
// requested week happens here rather than adding a new parameter to
// functions the main card still relies on unscoped.
//
// epg_daily is built over EVERY day of the requested week (not just
// the days that happen to have ad-load data) — the whole point of
// navigating to a future week is often to see "EPG already exists
// here, ad-load data doesn't yet", which a table silently skipping
// ad-load-less days would hide entirely. stats.series, by contrast,
// only ever contains days with REAL ad-load rows (never a fabricated
// zero) — same discipline as buildAdLoadResponsePayload above, so a
// day with no import doesn't silently drag the week's min/avg/max
// toward zero as if "zero avails" had actually been observed.
async function buildAdEpgCrossRefPayload(env, channelId, weekStartMs) {
  const weekEndMs = weekStartMs + WEEK_MS;
  const sinceDate = new Date(weekStartMs).toISOString().slice(0, 10);
  const untilDate = new Date(weekEndMs).toISOString().slice(0, 10);

  const [dailyRowsAll, breakRowsAll] = await Promise.all([
    getAdLoadDaily(env.DB, channelId),
    getAllAdLoadBreaks(env.DB, channelId),
  ]);
  const dailyRows = dailyRowsAll.filter((r) => r.date >= sinceDate && r.date < untilDate);
  const breakRows = breakRowsAll.filter((r) => {
    const d = r.date || (r.break_start ? r.break_start.slice(0, 10) : null);
    return d && d >= sinceDate && d < untilDate;
  });

  const breaksByDate = new Map(aggregateBreaksToDaily(breakRows).map((r) => [r.date, r]));
  const merged = new Map();
  for (const r of dailyRows) merged.set(r.date, r);
  for (const [date, r] of breaksByDate) merged.set(date, r);
  const rows = [...merged.values()].sort((a, b) => a.date.localeCompare(b.date));

  const stats = computeAdLoadStats(rows);

  const allDatesInWeek = [];
  for (let i = 0; i < 7; i++) allDatesInWeek.push(new Date(weekStartMs + i * DAY_MS).toISOString().slice(0, 10));

  let epgDaily = null;
  let epgTruncated = false;
  const sinceIso = new Date(weekStartMs).toISOString();
  const untilIso = new Date(weekEndMs).toISOString();
  const programs = await queryProgramsInRange(env.DB, { channelId, sinceIso, untilIso, limit: EPG_PROGRAM_LIMIT });
  epgTruncated = programs.length === EPG_PROGRAM_LIMIT;
  epgDaily = buildDailyEpgProfile(programs, allDatesInWeek);

  return { stats, epg_daily: epgDaily, epg_daily_truncated: epgTruncated };
}

export async function handleGetAdEpgCrossRef(request, env, url, auth) {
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
  let payload;
  try {
    payload = await buildAdEpgCrossRefPayload(env, channelId, weekStartMs);
  } catch (e) {
    return json({ error: explainD1SchemaError(e).message }, 500);
  }
  return json(payload);
}

export async function handleGetAdLoad(request, env, url, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const channelId = url.searchParams.get('channel_id');
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  let payload;
  try {
    payload = await buildAdLoadResponsePayload(env, channelId, { targetMinutes: url.searchParams.get('target_minutes') });
  } catch (e) {
    return json({ error: explainD1SchemaError(e).message }, 500);
  }
  return json(payload);
}

export async function handleGetAdLoadHourly(request, env, url, auth) {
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
  const sinceDate = new Date(weekStartMs).toISOString().slice(0, 10);
  const untilDate = new Date(weekStartMs + WEEK_MS).toISOString().slice(0, 10);

  // Break-level data (imported via /channel-ad-load-breaks) has EVERY
  // hourly count/duration already inside it — an hourly figure is just
  // the sum of whichever breaks fall in that hour — so it's preferred
  // whenever it exists for this week, rather than requiring a SEPARATE
  // hourly-specific import for the same underlying information (the
  // confusion Cédric flagged directly). ad_load_hourly only remains
  // relevant as a fallback for weeks that predate any break-level
  // import.
  let heatmap;
  try {
    const sinceIso = new Date(weekStartMs).toISOString();
    const untilIso = new Date(weekStartMs + WEEK_MS).toISOString();
    const breakRows = await getAdLoadBreaksRange(env.DB, channelId, sinceIso, untilIso);
    if (breakRows.length) {
      heatmap = buildAdLoadHeatmap(aggregateBreaksToHourly(breakRows), weekStartMs);
    } else {
      const hourlyRows = await getAdLoadHourlyRange(env.DB, channelId, sinceDate, untilDate);
      heatmap = buildAdLoadHeatmap(hourlyRows, weekStartMs);
    }
  } catch (e) {
    return json({ error: explainD1SchemaError(e).message }, 500);
  }
  return json({ heatmap, range: { since: sinceDate, until: untilDate } });
}

// ---------------------------------------------------------------------
// GET /channel-ad-fill-heatmap — Cédric's explicit first objective for
// the Ad Server integration: compare scheduled SCTE breaks against
// what the Ad Server actually did with them (FILLED / NOT_FILLED /
// NO_REQUEST), as a heatmap — same day/hour grid as the existing
// "Pression publicitaire horaire" card, colored by fill rate instead
// of avail volume.
// ---------------------------------------------------------------------

export async function handleGetAdFillRateHeatmap(request, env, url, auth) {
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

  let breakRows;
  try {
    breakRows = await getAdLoadBreaksRange(env.DB, channelId, sinceIso, untilIso);
  } catch (e) {
    return json({ error: explainD1SchemaError(e).message }, 500);
  }

  // Nothing scheduled this week -> nothing to cross-reference. Skips
  // the Ad Server call entirely rather than paying for a fetch whose
  // result could never be used — the same "don't do work nobody
  // asked for" posture as the rest of this file's own best-effort
  // guards.
  if (!breakRows.length) {
    return json({ heatmap: null, range: { since: sinceIso, until: untilIso }, ad_serving_warning: null });
  }

  // Best-effort: an unreachable/misconfigured Ad Server still returns
  // a real heatmap (everything NO_REQUEST, honestly reflecting "no
  // decisions could be checked") rather than failing the whole
  // request — the warning tells the person WHY it's all NO_REQUEST
  // rather than leaving them to wonder whether that's a real finding
  // or a fetch that silently failed.
  const { decisions, error: adServingError } = await fetchAdServingDecisions(env);

  const heatmap = buildAdFillRateHeatmap(breakRows, decisions || [], weekStartMs);
  return json({
    heatmap,
    range: { since: sinceIso, until: untilIso },
    ad_serving_warning: adServingError,
  });
}

// ---------------------------------------------------------------------
// Break-level ad load — POST /channel-ad-load-breaks (import) and
// GET /channel-ad-load-breaks (read back raw rows for a range). Same
// auth tier as the daily/hourly routes above. See lib/adload.js's own
// header comment on parseAdLoadBreaksCsv for why this format is still
// provisional, and scripts/gen-ad-load-breaks-fixture.mjs for the
// self-generated synthetic fixture this was built and tested against
// ahead of a real OKAST break-level export existing.
//
// GET returns raw rows for the range, not a computed profile/heatmap —
// unlike the daily/hourly GETs, there's no dedicated display widget
// for this yet (the actual per-content ad exposure cross-reference —
// the reason this granularity exists at all — is the next piece to
// build on top). This endpoint exists now so the import → persist →
// read round trip can be exercised end to end ahead of that.
// ---------------------------------------------------------------------

export async function handleGetAdLoadBreaks(request, env, url, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const channelId = url.searchParams.get('channel_id');
  const sinceIso = url.searchParams.get('since');
  const untilIso = url.searchParams.get('until');
  if (!channelId || !sinceIso || !untilIso || Number.isNaN(Date.parse(sinceIso)) || Number.isNaN(Date.parse(untilIso))) {
    return json({ error: 'Paramètres requis : channel_id, since (ISO), until (ISO).' }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  let rows;
  try {
    rows = await getAdLoadBreaksRange(env.DB, channelId, sinceIso, untilIso);
  } catch (e) {
    return json({ error: explainD1SchemaError(e).message }, 500);
  }
  return json({ breaks: rows, range: { since: sinceIso, until: untilIso } });
}

// ---------------------------------------------------------------------
// POST /channel-ad-load-import — the ONE import point for the whole
// Ads screen (Cédric's explicit request: "notre écran doit fonctionner
// avec un import CSV"). Detects the file's own shape from its header
// (detectAdLoadCsvFormat, lib/adload.js) rather than making the person
// pick between multiple buttons for what are, from their side, just
// "the ad load file" — he has two real kinds today: the daily-
// aggregate SCTE report (his actual production files) and the break-
// level detail (currently only the synthetic fixture, ahead of a real
// export). Whichever shape lands, it's persisted to the RIGHT table,
// and every widget downstream that can derive from it does —
// automatically, nothing further to configure.
//
// The three format-specific routes above (handleImportAdLoad,
// handleImportAdLoadHourly, handleImportAdLoadBreaks) are kept as-is,
// not removed — this new route is additive, calling into the exact
// same parse+persist logic rather than duplicating it, and the old
// routes remain available for anything that still targets them
// directly (e.g. a script, or the hourly format's own legacy import
// path, no longer offered as its own UI button but still a valid
// route to hit).
// ---------------------------------------------------------------------
