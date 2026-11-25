// routes/adload.js — POST /channel-ad-load (import a daily SCTE
// avail-count CSV export) and GET /channel-ad-load (read back the
// computed profile). Same auth tier as /channel-dna etc: any
// authenticated session, gated per-channel by channelForbidden — not
// master-only, since a restricted user who can already see a
// channel's Analyse tab should be able to import/view its ad load too,
// not just the master key.
//
// Also POST/GET /channel-ad-load-hourly — the hourly "avail pressure"
// heatmap scaffolding (see lib/adload.js's header comment on why the
// hourly CSV format is still provisional).

import { parseAdLoadCsv, computeAdLoadStats, parseAdLoadHourlyCsv, buildAdLoadHeatmap, parseAdLoadBreaksCsv, aggregateBreaksToHourly, aggregateBreaksToDaily, detectAdLoadCsvFormat, filterRowsBeforeEarliestEpg, computeHourlyTrendSeries, computeBreakSpacing, buildAdFillRateHeatmap } from '../lib/adload.js';
import { fetchAdServingDecisions } from '../lib/adserving-api.js';
import { upsertAdLoadDaily, getAdLoadDaily, upsertAdLoadHourly, getAdLoadHourlyRange, upsertAdLoadBreaks, deleteAdLoadBreaksInRange, getAdLoadBreaksRange, getAllAdLoadBreaks, deleteAllAdLoadForChannel, getEarliestEpgDate } from '../models/adload.js';
import { queryProgramsInRange, insertPrograms, getEarliestRealEpgStart, getAsRunStarts, getChannelLabels, ASRUN_FORMAT } from '../models/programs.js';
import { isAsRunCsv, parseAsRunCsv, asRunSummaryWarnings, ASRUN_DEFAULT_SINCE } from '../lib/asrun.js';
import { resolveChannelUuid, listSources } from '../models/sources.js';
import { syncChannelAdBreaks, pickOkastSource } from '../lib/okast-adbreaks.js';
import { buildDailyEpgProfile } from '../lib/daily-epg-profile.js';
import { json, requireD1, channelForbidden, explainD1SchemaError } from '../lib/http.js';

// A daily-granularity CSV is tiny even over years (a few hundred
// lines) — 2MB is already generous headroom over any legitimate
// export, so anything past it is far more likely a mistaken upload
// (wrong file entirely) than a genuinely huge valid report.
const MAX_CSV_BYTES = 2 * 1024 * 1024;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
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
async function checkEpgCoverageWarning(env, channelId, sinceIso, untilIso) {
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
async function resolveChannelUuidBestEffort(env, channelId) {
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

export async function handleImportAdLoad(request, env, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps de requête JSON invalide.' }, 400);
  }

  const { channel_id: channelId, csv } = body || {};
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);
  if (typeof csv !== 'string' || !csv.trim()) return json({ error: 'Paramètre requis : csv (contenu du fichier, en texte).' }, 400);
  if (csv.length > MAX_CSV_BYTES) {
    return json({ error: `Fichier trop volumineux (>${MAX_CSV_BYTES / 1024 / 1024}MB) — ce n'est probablement pas le bon fichier.` }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  let { rows, warnings } = parseAdLoadCsv(csv);
  if (!rows.length) {
    return json({ error: 'Aucune ligne exploitable dans ce fichier.', warnings }, 400);
  }

  // Cédric's own observation: a row with no EPG program on roughly
  // the same date is useless — every cross-reference feature this app
  // has needs a program on the same dates to mean anything against.
  const earliestEpg = await getEarliestEpgDate(env.DB, channelId);
  const filtered = filterRowsBeforeEarliestEpg(rows, 'date', earliestEpg);
  if (filtered.skipped > 0) {
    warnings.push(`${filtered.skipped} ligne(s) antérieure(s) au premier programme EPG connu (${earliestEpg.slice(0, 10)}) ignorée(s) — aucune diffusion EPG à croiser pour ces dates.`);
  }
  rows = filtered.kept;
  if (!rows.length) {
    return json({ error: 'Toutes les lignes de ce fichier sont antérieures au premier programme EPG connu pour cette chaîne — rien à importer.', warnings }, 400);
  }

  const channelUuid = await resolveChannelUuidBestEffort(env, channelId);
  try {
    await upsertAdLoadDaily(env.DB, { channelId, channelUuid, rows });
  } catch (e) {
    return json({ error: explainD1SchemaError(e).message }, 500);
  }

  const range = dateRangeFromRows(rows, 'date');
  if (range) {
    const coverageWarning = await checkEpgCoverageWarning(env, channelId, range.min + 'T00:00:00.000Z', new Date(Date.parse(range.max + 'T00:00:00.000Z') + DAY_MS).toISOString());
    if (coverageWarning) warnings.push(coverageWarning);
  }

  // Re-read from D1 (not just the rows just parsed) so the returned
  // stats reflect the channel's FULL stored history, including any
  // earlier import — an overlapping re-import naturally merges rather
  // than the response only ever showing "just this file"'s narrower
  // window.
  const payload = await buildAdLoadResponsePayload(env, channelId);
  return json({ imported: rows.length, warnings, ...payload });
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

export async function handleImportAdLoadHourly(request, env, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps de requête JSON invalide.' }, 400);
  }

  const { channel_id: channelId, csv } = body || {};
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);
  if (typeof csv !== 'string' || !csv.trim()) return json({ error: 'Paramètre requis : csv (contenu du fichier, en texte).' }, 400);
  if (csv.length > MAX_CSV_BYTES) {
    return json({ error: `Fichier trop volumineux (>${MAX_CSV_BYTES / 1024 / 1024}MB) — ce n'est probablement pas le bon fichier.` }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  let { rows, warnings } = parseAdLoadHourlyCsv(csv);
  if (!rows.length) {
    return json({ error: 'Aucune ligne exploitable dans ce fichier.', warnings }, 400);
  }

  const earliestEpgHourly = await getEarliestEpgDate(env.DB, channelId);
  const filteredHourly = filterRowsBeforeEarliestEpg(rows, 'date', earliestEpgHourly);
  if (filteredHourly.skipped > 0) {
    warnings.push(`${filteredHourly.skipped} ligne(s) antérieure(s) au premier programme EPG connu (${earliestEpgHourly.slice(0, 10)}) ignorée(s) — aucune diffusion EPG à croiser pour ces dates.`);
  }
  rows = filteredHourly.kept;
  if (!rows.length) {
    return json({ error: 'Toutes les lignes de ce fichier sont antérieures au premier programme EPG connu pour cette chaîne — rien à importer.', warnings }, 400);
  }

  const channelUuid = await resolveChannelUuidBestEffort(env, channelId);
  try {
    await upsertAdLoadHourly(env.DB, { channelId, channelUuid, rows });
  } catch (e) {
    return json({ error: explainD1SchemaError(e).message }, 500);
  }

  const range = dateRangeFromRows(rows, 'date');
  if (range) {
    const coverageWarning = await checkEpgCoverageWarning(env, channelId, range.min + 'T00:00:00.000Z', new Date(Date.parse(range.max + 'T00:00:00.000Z') + DAY_MS).toISOString());
    if (coverageWarning) warnings.push(coverageWarning);
  }

  return json({ imported: rows.length, warnings });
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


// Plage de remplacement d'un réimport « horaires convertis » : ±3 h autour des
// coupures du fichier, pour emporter les anciennes lignes décalées de 2 h
// (lues à tort comme UTC avant 1.9.91) sans toucher au reste.
const BREAKS_REPLACE_MARGIN_MS = 3 * 60 * 60 * 1000;
async function replaceShiftedBreaksInWindow(db, channelId, rows, warnings, timezone) {
  if (!rows.length || !timezone || timezone === 'UTC') return;
  const times = rows.map((r) => r.break_start).sort();
  const minIso = new Date(Date.parse(times[0]) - BREAKS_REPLACE_MARGIN_MS).toISOString();
  const maxIso = new Date(Date.parse(times[times.length - 1]) + BREAKS_REPLACE_MARGIN_MS).toISOString();
  try {
    const { deleted } = await deleteAdLoadBreaksInRange(db, channelId, minIso, maxIso);
    if (deleted > 0) warnings.push(`${deleted} coupure(s) déjà en base sur cette période remplacée(s) par celles du fichier (horaires corrigés en UTC).`);
  } catch { /* best effort : un échec ne bloque pas l'import lui-même */ }
}

export async function handleImportAdLoadBreaks(request, env, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps de requête JSON invalide.' }, 400);
  }

  const { channel_id: channelId, csv } = body || {};
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);
  if (typeof csv !== 'string' || !csv.trim()) return json({ error: 'Paramètre requis : csv (contenu du fichier, en texte).' }, 400);
  if (csv.length > MAX_CSV_BYTES) {
    return json({ error: `Fichier trop volumineux (>${MAX_CSV_BYTES / 1024 / 1024}MB) — ce n'est probablement pas le bon fichier.` }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  let { rows, warnings, timezone: breaksTz } = parseAdLoadBreaksCsv(csv, { timezone: body.timezone });
  if (!rows.length) {
    return json({ error: 'Aucune ligne exploitable dans ce fichier.', warnings }, 400);
  }

  const earliestEpgBreaks = await getEarliestEpgDate(env.DB, channelId);
  const filteredBreaks = filterRowsBeforeEarliestEpg(rows, 'break_start', earliestEpgBreaks);
  if (filteredBreaks.skipped > 0) {
    warnings.push(`${filteredBreaks.skipped} ligne(s) antérieure(s) au premier programme EPG connu (${earliestEpgBreaks.slice(0, 10)}) ignorée(s) — aucune diffusion EPG à croiser pour ces dates.`);
  }
  rows = filteredBreaks.kept;
  if (!rows.length) {
    return json({ error: 'Toutes les lignes de ce fichier sont antérieures au premier programme EPG connu pour cette chaîne — rien à importer.', warnings }, 400);
  }

  const channelUuid = await resolveChannelUuidBestEffort(env, channelId);
  await replaceShiftedBreaksInWindow(env.DB, channelId, rows, warnings, breaksTz);
  try {
    await upsertAdLoadBreaks(env.DB, { channelId, channelUuid, rows });
  } catch (e) {
    // The exact error Cédric hit: a fresh migration
    // (0006_ad_load_breaks.sql) shipped in code but never applied to
    // the real D1 instance, surfacing as a raw "no such table:
    // ad_load_breaks" SQLITE_ERROR here — explainD1SchemaError turns
    // that into the actionable "run this wrangler command" message
    // instead.
    return json({ error: explainD1SchemaError(e).message }, 500);
  }

  const range = dateRangeFromRows(rows, 'break_start');
  if (range) {
    const coverageWarning = await checkEpgCoverageWarning(env, channelId, range.min, new Date(Date.parse(range.max) + 1000).toISOString());
    if (coverageWarning) warnings.push(coverageWarning);
  }

  return json({ imported: rows.length, warnings });
}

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

// Min/max of `rows[*][key]`, sorted lexicographically — safe for both
// plain YYYY-MM-DD date strings and full ISO 8601 timestamps (both
// compare correctly as strings), which is all checkEpgCoverageWarning
// needs to build its [sinceIso, untilIso) window.
function dateRangeFromRows(rows, key) {
  const values = rows.map((r) => r[key]).filter(Boolean).sort();
  if (!values.length) return null;
  return { min: values[0], max: values[values.length - 1] };
}


// ---------------------------------------------------------------------
// As run (diffusé réel exporté du playout) — passé de l'EPG.
// Cédric, 2026-10-01 : les XML d'EPG ne vont que vers le futur ; l'as run
// permet de reconstituer l'historique (import depuis le 1er juin, refait
// ensuite pour d'autres chaînes). Règles : cf. lib/asrun.js. Ici :
//  - on ne comble QUE le passé d'avant la première vraie EPG (XML) de la
//    chaîne — jamais de chevauchement avec une EPG réelle existante
//  - un créneau déjà importé n'est jamais réinséré (réimport idempotent,
//    chevauchements d'exports sans doublon)
// ---------------------------------------------------------------------
const MAX_ASRUN_CSV_BYTES = 8 * 1024 * 1024;

export async function importAsRunCore(env, channelId, csv, since) {
  const effectiveSince = since === undefined || since === null || since === '' ? ASRUN_DEFAULT_SINCE : since;
  const { programs, stats, warnings: parseWarnings } = parseAsRunCsv(csv, { since: effectiveSince });
  if (!programs.length) {
    return { ok: false, error: 'Aucune diffusion exploitable dans ce fichier (après doublons, habillages et date plancher).', warnings: parseWarnings.concat(asRunSummaryWarnings(stats, { since: effectiveSince })), stats };
  }

  const earliestEpg = await getEarliestRealEpgStart(env.DB, channelId);
  let candidates = programs;
  let overlap = 0;
  if (earliestEpg) {
    candidates = programs.filter((p) => p.start < earliestEpg);
    overlap = programs.length - candidates.length;
  }
  let already = 0;
  if (candidates.length) {
    const existing = await getAsRunStarts(env.DB, channelId, candidates[0].start, candidates[candidates.length - 1].start);
    const fresh = candidates.filter((p) => !existing.has(p.start));
    already = candidates.length - fresh.length;
    candidates = fresh;
  }

  const warnings = parseWarnings.concat(asRunSummaryWarnings(stats, { since: effectiveSince, overlap_epg: overlap, earliest_epg: earliestEpg, already_imported: already }));
  if (!candidates.length) {
    return { ok: false, error: 'Rien de nouveau à importer : ' + (overlap ? 'les diffusions du fichier sont déjà couvertes par l’EPG réelle de la chaîne ou ' : '') + 'déjà importées.', warnings, stats };
  }

  const channelUuid = await resolveChannelUuidBestEffort(env, channelId);
  const labels = await getChannelLabels(env.DB, channelId);
  const checkedAt = new Date().toISOString();
  // Par lots : D1 limite le nombre de requêtes d'un batch.
  const BATCH = 400;
  try {
    for (let i = 0; i < candidates.length; i += BATCH) {
      await insertPrograms(env.DB, {
        programs: candidates.slice(i, i + BATCH),
        channelId, channelUuid,
        channelName: labels.channelName, provider: labels.provider,
        format: ASRUN_FORMAT, sourceUrl: 'asrun-import', checkedAt,
      });
    }
  } catch (e) {
    return { ok: false, status: 500, error: explainD1SchemaError(e).message, warnings, stats };
  }
  const period = { start: candidates[0].start, end: candidates[candidates.length - 1].end };
  return {
    ok: true,
    imported: candidates.length,
    warnings,
    asrun: {
      period,
      rows_read: stats.rows_read,
      duplicates_in_file: stats.duplicates_in_file,
      fillers_skipped: stats.fillers_skipped,
      before_since: stats.before_since,
      overlap_with_epg: overlap,
      already_imported: already,
      holes: stats.holes,
      hole_hours: Math.round(stats.hole_minutes_total / 60),
      since: effectiveSince,
      earliest_real_epg: earliestEpg,
    },
  };
}

export async function handleImportAsRun(request, env, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Corps de requête JSON invalide.' }, 400); }
  const { channel_id: channelId, csv, since } = body || {};
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);
  if (typeof csv !== 'string' || !csv.trim()) return json({ error: 'Paramètre requis : csv (contenu du fichier, en texte).' }, 400);
  if (csv.length > MAX_ASRUN_CSV_BYTES) return json({ error: 'Fichier trop volumineux (>' + MAX_ASRUN_CSV_BYTES / 1024 / 1024 + 'MB).' }, 400);
  if (channelForbidden(auth, channelId)) return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  if (!isAsRunCsv(csv)) return json({ error: 'Ce fichier n’est pas un rapport « as run » (colonnes attendues : custom_id, start_time, end_time, cuepoints).' }, 400);
  const r = await importAsRunCore(env, channelId, csv, since);
  if (!r.ok) return json({ error: r.error, warnings: r.warnings, asrun_stats: r.stats }, r.status || 400);
  return json({ imported: r.imported, warnings: r.warnings, detected_format: 'asrun', asrun: r.asrun });
}

export async function handleImportAdLoadAuto(request, env, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps de requête JSON invalide.' }, 400);
  }

  const { channel_id: channelId, csv } = body || {};
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);
  if (typeof csv !== 'string' || !csv.trim()) return json({ error: 'Paramètre requis : csv (contenu du fichier, en texte).' }, 400);
  if (csv.length > (isAsRunCsv(csv) ? MAX_ASRUN_CSV_BYTES : MAX_CSV_BYTES)) {
    return json({ error: `Fichier trop volumineux — ce n'est probablement pas le bon fichier.` }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  if (isAsRunCsv(csv)) {
    const r = await importAsRunCore(env, channelId, csv, body.since);
    if (!r.ok) return json({ error: r.error, warnings: r.warnings, detected_format: 'asrun' }, r.status || 400);
    return json({ imported: r.imported, warnings: r.warnings, detected_format: 'asrun', asrun: r.asrun });
  }

  const format = detectAdLoadCsvFormat(csv);
  const channelUuid = await resolveChannelUuidBestEffort(env, channelId);
  const earliestEpgAuto = await getEarliestEpgDate(env.DB, channelId);

  if (format === 'breaks') {
    let { rows, warnings, timezone: breaksTz } = parseAdLoadBreaksCsv(csv, { timezone: body.timezone });
    if (!rows.length) return json({ error: 'Aucune ligne exploitable dans ce fichier.', warnings, detected_format: format }, 400);
    const filtered = filterRowsBeforeEarliestEpg(rows, 'break_start', earliestEpgAuto);
    if (filtered.skipped > 0) {
      warnings.push(`${filtered.skipped} ligne(s) antérieure(s) au premier programme EPG connu (${earliestEpgAuto.slice(0, 10)}) ignorée(s) — aucune diffusion EPG à croiser pour ces dates.`);
    }
    rows = filtered.kept;
    if (!rows.length) return json({ error: 'Toutes les lignes de ce fichier sont antérieures au premier programme EPG connu pour cette chaîne — rien à importer.', warnings, detected_format: format }, 400);
    await replaceShiftedBreaksInWindow(env.DB, channelId, rows, warnings, breaksTz);
    try {
      await upsertAdLoadBreaks(env.DB, { channelId, channelUuid, rows });
    } catch (e) {
      return json({ error: explainD1SchemaError(e).message }, 500);
    }
    const range = dateRangeFromRows(rows, 'break_start');
    if (range) {
      const coverageWarning = await checkEpgCoverageWarning(env, channelId, range.min, new Date(Date.parse(range.max) + 1000).toISOString());
      if (coverageWarning) warnings.push(coverageWarning);
    }
    // Re-read the FULL merged picture (daily-aggregate + breaks,
    // buildAdLoadResponsePayload) rather than just acknowledging the
    // import — the client updates the daily card, the cross-reference
    // table, and the insights straight from this response, no second
    // round trip needed, same posture the original daily-only import
    // already had.
    const payload = await buildAdLoadResponsePayload(env, channelId);
    return json({ imported: rows.length, warnings, detected_format: format, ...payload });
  }

  if (format === 'hourly') {
    let { rows, warnings } = parseAdLoadHourlyCsv(csv);
    if (!rows.length) return json({ error: 'Aucune ligne exploitable dans ce fichier.', warnings, detected_format: format }, 400);
    const filtered = filterRowsBeforeEarliestEpg(rows, 'date', earliestEpgAuto);
    if (filtered.skipped > 0) {
      warnings.push(`${filtered.skipped} ligne(s) antérieure(s) au premier programme EPG connu (${earliestEpgAuto.slice(0, 10)}) ignorée(s) — aucune diffusion EPG à croiser pour ces dates.`);
    }
    rows = filtered.kept;
    if (!rows.length) return json({ error: 'Toutes les lignes de ce fichier sont antérieures au premier programme EPG connu pour cette chaîne — rien à importer.', warnings, detected_format: format }, 400);
    try {
      await upsertAdLoadHourly(env.DB, { channelId, channelUuid, rows });
    } catch (e) {
      return json({ error: explainD1SchemaError(e).message }, 500);
    }
    const range = dateRangeFromRows(rows, 'date');
    if (range) {
      const coverageWarning = await checkEpgCoverageWarning(env, channelId, range.min + 'T00:00:00.000Z', new Date(Date.parse(range.max + 'T00:00:00.000Z') + DAY_MS).toISOString());
      if (coverageWarning) warnings.push(coverageWarning);
    }
    const payload = await buildAdLoadResponsePayload(env, channelId);
    return json({ imported: rows.length, warnings, detected_format: format, ...payload });
  }

  if (format === 'daily') {
    let { rows, warnings } = parseAdLoadCsv(csv);
    if (!rows.length) return json({ error: 'Aucune ligne exploitable dans ce fichier.', warnings, detected_format: format }, 400);
    const filtered = filterRowsBeforeEarliestEpg(rows, 'date', earliestEpgAuto);
    if (filtered.skipped > 0) {
      warnings.push(`${filtered.skipped} ligne(s) antérieure(s) au premier programme EPG connu (${earliestEpgAuto.slice(0, 10)}) ignorée(s) — aucune diffusion EPG à croiser pour ces dates.`);
    }
    rows = filtered.kept;
    if (!rows.length) return json({ error: 'Toutes les lignes de ce fichier sont antérieures au premier programme EPG connu pour cette chaîne — rien à importer.', warnings, detected_format: format }, 400);
    try {
      await upsertAdLoadDaily(env.DB, { channelId, channelUuid, rows });
    } catch (e) {
      return json({ error: explainD1SchemaError(e).message }, 500);
    }
    const range = dateRangeFromRows(rows, 'date');
    if (range) {
      const coverageWarning = await checkEpgCoverageWarning(env, channelId, range.min + 'T00:00:00.000Z', new Date(Date.parse(range.max + 'T00:00:00.000Z') + DAY_MS).toISOString());
      if (coverageWarning) warnings.push(coverageWarning);
    }
    const payload = await buildAdLoadResponsePayload(env, channelId);
    return json({ imported: rows.length, warnings, detected_format: format, ...payload });
  }

  // format === 'unknown' — none of the three recognized marker columns
  // (break_start, hour, date) were found in the header. Naming what
  // WAS found, not just "invalid file", so the actual mismatch is
  // diagnosable from the response alone.
  const firstLine = (csv.split(/\r?\n/)[0] || '').trim();
  return json(
    { error: `Format de fichier non reconnu. En-tête trouvé : "${firstLine}". Colonnes attendues : soit "date, adbreaks_number, adbreaks_global_duration_s, ..." (rapport quotidien), soit "date, break_start, break_duration_s, ..." (coupures détaillées).`, detected_format: 'unknown' },
    400
  );
}

// ---------------------------------------------------------------------
// DELETE /channel-ad-load — wipes EVERY imported Ad Load row for one
// channel, across all three tables (daily, hourly, breaks), on
// Cédric's explicit request for a "start over" button. Master-only
// and requires the client to have already gotten an explicit
// confirmation from the person — same access level and same
// confirm()-before-fetch convention as deleteSource
// (routes/sources.js, client/sources.js), the closest existing
// precedent for an irreversible delete in this app.
// ---------------------------------------------------------------------

export async function handleDeleteAdLoad(request, env, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const url = new URL(request.url);
  const channelId = url.searchParams.get('channel_id');
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);

  let deleted;
  try {
    deleted = await deleteAllAdLoadForChannel(env.DB, channelId);
  } catch (e) {
    return json({ error: explainD1SchemaError(e).message }, 500);
  }

  return json({ deleted });
}

// ---------------------------------------------------------------------
// POST /channel-ad-load-okast-sync — synchronisation à la demande des ad breaks depuis l'API OKAST
// (même chose que le cron de 04:00 UTC, pour une seule chaîne). Demande : l'identifiant FAST OKAST et la
// clé API OKAST de la chaîne (onglet Check ; à défaut, le secret OKAST_API_KEY du Worker). Voir lib/okast-adbreaks.js.
export async function handleOkastAdBreaksSync(request, env, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Corps de requête JSON invalide.' }, 400); }
  const channelId = body && body.channel_id;
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);
  if (channelForbidden(auth, channelId)) return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  const source = env.EPGDOCTOR_USERS ? pickOkastSource(await listSources(env.EPGDOCTOR_USERS), channelId) : null;
  if (!source) {
    return json({ error: 'Identifiant FAST OKAST non renseigné pour cette chaîne (onglet Check, réglages de la chaîne).' }, 400);
  }
  try {
    const r = await syncChannelAdBreaks(env, source);
    return json({ synced: true, ...r });
  } catch (e) {
    if (e && e.name === 'OkastApiError') return json({ error: 'Synchro OKAST impossible : ' + e.message + (e.keyDetail ? ' \u2014 ' + e.keyDetail : '') + '.' }, 502);
    return json({ error: explainD1SchemaError(e).message }, 500);
  }
}
