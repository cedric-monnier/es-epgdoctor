// routes/content.js — Content Intelligence's three routes:
//   GET /channel-content?channel_id=...&title=...&range=day|week|90d[&date=...|&week_start=...]
//     — per-content analysis (Exposure + Rotation, Phase 1).
//   GET /channel-content-titles?channel_id=...&range=day|week|90d[&date=...|&week_start=...]
//     — every distinct title present in that SAME period, driving the
//       Content tab's title selector. Added because the selector was
//       originally always populated from /channel-dna's 90-day
//       most_repeated list regardless of the period actually
//       selected — Cédric's report: picking "day" still showed a
//       90-day title list, and a title from that list often hadn't
//       even aired on the chosen day at all. The two routes now share
//       the exact same range-resolution logic (resolveContentRange
//       below) specifically so they can never drift apart on what a
//       given period means.
//   GET /channel-content-trend?channel_id=...&title=...&range=day|week&date=...|week_start=...[&periods=N]
//     — a short series of consecutive periods ending at (and
//       including) the currently selected one, oldest first — feeds
//       the sparklines in the Exposure KPI cards. range=90d
//       deliberately unsupported here (same limitation as the
//       period-over-period comparison checkbox): no earlier data
//       exists within this app's own 90-day retention window to build
//       a "previous 90d" period from, so there's nothing to trend.
//
// Same auth tier for all three: any authenticated session, gated
// per-channel by channelForbidden.
//
// range=week/90d resolution mirrors handleChannelDna's (routes/
// programs.js) rather than being imported across route modules — same
// small-utility-duplication precedent already established elsewhere
// (see routes/adload.js's own snapToMondayMs, documented there for
// the same reason). range=day is new here — handleChannelDna has no
// equivalent single-day view (its own scope selector only ever offers
// "current check" / week / 90d).

import { queryProgramsInRange } from '../models/programs.js';
import { getAdLoadHourlyRange, getAdLoadBreaksRange } from '../models/adload.js';
import { buildContentIntelligence, buildContentTrend, listContentTitles } from '../lib/content-intelligence.js';
import { json, requireD1, channelForbidden, readDb } from '../lib/http.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const RETENTION_DAYS = 180; // 6 mois — mirrors models/programs.js's own RETENTION_DAYS — see its export if this ever needs to be the single source of truth instead
// Same cap as /channel-dna's DNA_QUERY_LIMIT, same reasoning: bound
// the worst-case D1 query cost for a long/busy range rather than an
// unbounded fetch.
const CONTENT_QUERY_LIMIT = 10000; // 180 jours de rétention
const DEFAULT_TREND_PERIODS = 7;
const MAX_TREND_PERIODS = 12; // a sparkline is a glance, not a chart to scroll through — bounded generously above the client's own default

function snapToMondayMs(ms) {
  const d = new Date(ms);
  const day = d.getUTCDay();
  const daysSinceMonday = day === 0 ? 6 : day - 1;
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - daysSinceMonday);
  return d.getTime();
}

/**
 * Builds `periodsCount` consecutive [sinceIso, untilIso) windows
 * ending at (and including) the anchor date — oldest first, matching
 * the natural left-to-right reading order of a sparkline. `range`
 * decides the period length: one calendar day, or one Monday-Sunday
 * week. Mirrors resolveContentRange's own day/week boundary math
 * (truncated to the calendar day/week, UTC) rather than diverging on
 * what a "day" or "week" boundary means between the two endpoints.
 */
function buildTrendPeriods(range, anchorDateStr, periodsCount) {
  const periods = [];
  if (range === 'day') {
    const anchorMs = Date.parse(anchorDateStr + 'T00:00:00.000Z');
    for (let i = periodsCount - 1; i >= 0; i--) {
      const dayMs = anchorMs - i * DAY_MS;
      periods.push({
        sinceIso: new Date(dayMs).toISOString(),
        untilIso: new Date(dayMs + DAY_MS).toISOString(),
        label: new Date(dayMs).toISOString().slice(0, 10),
      });
    }
  } else if (range === 'week') {
    const anchorMondayMs = snapToMondayMs(Date.parse(anchorDateStr));
    for (let i = periodsCount - 1; i >= 0; i--) {
      const weekMs = anchorMondayMs - i * WEEK_MS;
      periods.push({
        sinceIso: new Date(weekMs).toISOString(),
        untilIso: new Date(weekMs + WEEK_MS).toISOString(),
        label: new Date(weekMs).toISOString().slice(0, 10),
      });
    }
  }
  return periods;
}

/**
 * Resolves ?range=day|week|90d (+ ?date=... or ?week_start=...) into
 * a concrete [sinceIso, untilIso) window — the ONE place both routes
 * in this file compute this, so "what does range=day mean" can never
 * quietly diverge between the title list and the analysis itself.
 * Returns { sinceIso, untilIso } on success, or { errorResponse } (a
 * ready-to-return Response) on a validation failure.
 */
function resolveContentRange(url) {
  const range = url.searchParams.get('range'); // 'day' | 'week' | '90d'
  if (range === 'day') {
    const date = url.searchParams.get('date');
    if (!date || Number.isNaN(Date.parse(date))) {
      return { errorResponse: json({ error: 'date (ISO, YYYY-MM-DD) requis pour range=day.' }, 400) };
    }
    // Truncated to the calendar day, UTC — same convention as every
    // other day-boundary computation in this app (lib/adload.js,
    // lib/daily-epg-profile.js), not the date string's own local
    // interpretation.
    const dayMs = Date.parse(date.slice(0, 10) + 'T00:00:00.000Z');
    return { sinceIso: new Date(dayMs).toISOString(), untilIso: new Date(dayMs + DAY_MS).toISOString() };
  }
  if (range === 'week') {
    const weekStart = url.searchParams.get('week_start');
    if (!weekStart || Number.isNaN(Date.parse(weekStart))) {
      return { errorResponse: json({ error: 'week_start (ISO, date de début) requis pour range=week.' }, 400) };
    }
    const startMs = snapToMondayMs(Date.parse(weekStart));
    return { sinceIso: new Date(startMs).toISOString(), untilIso: new Date(startMs + WEEK_MS).toISOString() };
  }
  if (range === '90d') {
    return { sinceIso: new Date(Date.now() - RETENTION_DAYS * DAY_MS).toISOString(), untilIso: new Date().toISOString() };
  }
  return { errorResponse: json({ error: "range doit être 'day', 'week' ou '90d'." }, 400) };
}

export async function handleChannelContent(request, env, url, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const channelId = url.searchParams.get('channel_id');
  const title = url.searchParams.get('title');
  if (!channelId || !title) {
    return json({ error: 'Paramètres requis : channel_id, title.' }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  const { sinceIso, untilIso, errorResponse } = resolveContentRange(url);
  if (errorResponse) return errorResponse;

  let programs;
  try {
    programs = await queryProgramsInRange(readDb(env, request), { channelId, sinceIso, untilIso, limit: CONTENT_QUERY_LIMIT });
  } catch (e) {
    return json({ error: e.message }, 500);
  }

  // Always attempted, never gated on provider/format — a non-OKAST
  // channel (or one with nothing imported yet) simply has no rows for
  // this channel_id, and buildContentIntelligence already degrades
  // ad_environment to null gracefully in that case. Simpler than an
  // extra channel-record lookup just to decide whether to try.
  let adLoadHourlyRows = [];
  try {
    adLoadHourlyRows = await getAdLoadHourlyRange(env.DB, channelId, sinceIso.slice(0, 10), untilIso.slice(0, 10));
  } catch {
    // Non-fatal — the content analysis itself is still valid without
    // this cross-reference; ad_environment just stays null rather than
    // failing the whole request over a supplementary comparison.
    adLoadHourlyRows = [];
  }

  // Same reasoning as adLoadHourlyRows above, same non-fatal posture —
  // ad_exposure (the precise break-level cross-reference) just stays
  // null when nothing's been imported (the overwhelmingly common case
  // until a real OKAST break-level export exists; see
  // migrations/0006_ad_load_breaks.sql).
  let adLoadBreaksRows = [];
  try {
    adLoadBreaksRows = await getAdLoadBreaksRange(env.DB, channelId, sinceIso, untilIso);
  } catch {
    adLoadBreaksRows = [];
  }

  const content = buildContentIntelligence(programs, title, sinceIso, untilIso, adLoadHourlyRows, adLoadBreaksRows);
  const truncated = programs.length >= CONTENT_QUERY_LIMIT;
  return json({ content, range: { since: sinceIso, until: untilIso }, truncated });
}

export async function handleChannelContentTitles(request, env, url, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const channelId = url.searchParams.get('channel_id');
  if (!channelId) {
    return json({ error: 'Paramètre requis : channel_id.' }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  const { sinceIso, untilIso, errorResponse } = resolveContentRange(url);
  if (errorResponse) return errorResponse;

  let programs;
  try {
    programs = await queryProgramsInRange(readDb(env, request), { channelId, sinceIso, untilIso, limit: CONTENT_QUERY_LIMIT });
  } catch (e) {
    return json({ error: e.message }, 500);
  }

  const titles = listContentTitles(programs);
  const truncated = programs.length >= CONTENT_QUERY_LIMIT;
  return json({ titles, range: { since: sinceIso, until: untilIso }, truncated });
}

export async function handleChannelContentTrend(request, env, url, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const channelId = url.searchParams.get('channel_id');
  const title = url.searchParams.get('title');
  if (!channelId || !title) {
    return json({ error: 'Paramètres requis : channel_id, title.' }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  const range = url.searchParams.get('range'); // 'day' | 'week' only — no meaningful "trend of 90d periods" within a 90-day retention window
  if (range !== 'day' && range !== 'week') {
    return json({ error: "range doit être 'day' ou 'week' pour une tendance." }, 400);
  }

  // Reuses whichever of "date" (day mode) or "week_start" (week mode)
  // the caller sends — the same param names /channel-content itself
  // uses for the SAME two modes, so the client can pass through
  // whatever's already in the period selector without translating.
  const anchorParam = range === 'day' ? url.searchParams.get('date') : url.searchParams.get('week_start');
  if (!anchorParam || Number.isNaN(Date.parse(anchorParam))) {
    return json({ error: (range === 'day' ? 'date' : 'week_start') + ' (ISO) requis pour une tendance.' }, 400);
  }

  let periodsCount = parseInt(url.searchParams.get('periods'), 10);
  if (!Number.isFinite(periodsCount) || periodsCount < 2) periodsCount = DEFAULT_TREND_PERIODS;
  periodsCount = Math.min(periodsCount, MAX_TREND_PERIODS);

  const periods = buildTrendPeriods(range, anchorParam.slice(0, 10), periodsCount);
  const sinceIso = periods[0].sinceIso;
  const untilIso = periods[periods.length - 1].untilIso;

  let programs;
  try {
    // One query spanning every period's range — buildContentTrend
    // buckets what's already in memory rather than one query per
    // period; periodsCount is small (capped at 12) so this stays well
    // under CONTENT_QUERY_LIMIT even at week-mode's widest span
    // (12 weeks \u2248 84 days).
    programs = await queryProgramsInRange(readDb(env, request), { channelId, sinceIso, untilIso, limit: CONTENT_QUERY_LIMIT });
  } catch (e) {
    return json({ error: e.message }, 500);
  }

  const trend = buildContentTrend(programs, title, periods);
  const truncated = programs.length >= CONTENT_QUERY_LIMIT;
  return json({ trend, truncated });
}
