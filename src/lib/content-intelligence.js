// content-intelligence.js — per-CONTENT analysis, the counterpart to
// lib/dna.js's per-CHANNEL aggregation. Phase 1 of a 7-dimension
// design (Exposure, Rotation, Calendar, Dayparts, Scheduling pattern,
// Context, Series Usage) — implementing the two identified as most
// immediately valuable AND requiring the least new logic: much of the
// underlying math (re-air gaps pooled across all titles, case-
// insensitive title matching) already exists in buildDna(); this
// exposes it for ONE specific title instead of folding it into a
// channel-wide median.
//
// Series Usage (episode coverage/sequencing) is deliberately NOT here
// yet — episode/season data is only parsed for one XMLTV flavor
// (xmltv_ns) and, more fundamentally, is never persisted to D1 at all
// (insertPrograms's column list has no episode field) — a real data
// gap, not a logic gap, confirmed by reading the code before
// committing to this scope rather than assumed.
//
// Ad exposure PER PROGRAM (which avail interrupted this exact
// airing) is deliberately absent — same dependency the hourly Ad Load
// heatmap already has on real break_start/break_duration data, which
// doesn't exist yet. What IS buildable with what's already persisted:
// buildContentAdEnvironment() below cross-references this title's own
// airing HOURS against the hourly ad_load_hourly table (day+hour
// granularity, already imported for OKAST channels) — "how heavy is
// the ad load, on average, during the hours when this content
// typically airs, vs the channel's own average" — a real, different
// question from per-program exposure, answerable today.

import { buildDna, DAYPART_KEYS, DAYPART_LABELS, daypartKeyOf } from './dna.js';

function titleKeyOf(title) {
  return (title || '').trim().toLowerCase();
}

function minutesOf(p) {
  const startMs = p.start ? Date.parse(p.start) : NaN;
  const endMs = p.end ? Date.parse(p.end) : NaN;
  if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) return (endMs - startMs) / 60000;
  return p.duration_seconds ? p.duration_seconds / 60 : 0;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function median(sortedNums) {
  const n = sortedNums.length;
  if (n === 0) return null;
  const mid = Math.floor(n / 2);
  const val = n % 2 === 0 ? (sortedNums[mid - 1] + sortedNums[mid]) / 2 : sortedNums[mid];
  return round1(val);
}

// Ranks a Map<name, count> by count descending, returns the top `n`
// with a percentage against `total` — shared by the lead-in/lead-out
// title tallies AND the neighbor category mix below (Context axis),
// same small ranking shape either way.
function topN(counts, total, n) {
  if (!total) return [];
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([name, count]) => ({ name, count, pct: round1((count / total) * 100) }));
}

/**
 * Cross-references this title's own airing HOURS against the hourly
 * ad_load_hourly table (day+hour granularity — already imported for
 * OKAST channels via the Ad Load Profile's own CSV import) — "how
 * heavy is the ad load, on average, during the hours when this
 * content typically airs, vs the channel's own average load".
 *
 * A different question from per-program ad exposure (which avail
 * interrupted THIS exact airing — not answerable without break-level
 * data this app doesn't have): this only needs to know WHICH hour
 * slots this content occupies, then look up the already-known
 * hour-level avail counts for those same slots.
 *
 * @param {Array} airingsSorted - {p, startMs, minutes} entries, same
 *   shape buildContentIntelligence already builds internally.
 * @param {Array} adLoadHourlyRows - {date, hour, avails_number,
 *   avails_duration_s} rows for the SAME channel and date range
 *   (getAdLoadHourlyRange, models/adload.js).
 * @returns null if there's no ad load data at all for this channel/
 *   period (non-OKAST channel, or none imported yet), or if none of
 *   this title's own airing hours happen to overlap with imported
 *   data — a real "nothing to compare" state, not an error.
 */
function buildContentAdEnvironment(airingsSorted, adLoadHourlyRows) {
  if (!adLoadHourlyRows || !adLoadHourlyRows.length) return null;

  const byDateHour = new Map();
  for (const r of adLoadHourlyRows) {
    byDateHour.set(r.date + '|' + r.hour, r);
  }

  // One hour slot counted once even if this title aired twice within
  // it (e.g. two short back-to-back airings both starting within the
  // same clock hour) — the question is "what's the ad load during the
  // hours this content occupies", not "sum it once per airing".
  const matchedSlots = new Set();
  let contentAvailsSum = 0;
  let contentDurationSum = 0;
  for (const a of airingsSorted) {
    const date = a.p.start.slice(0, 10);
    const hour = new Date(a.startMs).getUTCHours();
    const key = date + '|' + hour;
    if (matchedSlots.has(key)) continue;
    const row = byDateHour.get(key);
    if (!row) continue;
    matchedSlots.add(key);
    contentAvailsSum += row.avails_number || 0;
    contentDurationSum += row.avails_duration_s || 0;
  }

  if (matchedSlots.size === 0) return null;

  let channelAvailsSum = 0;
  let channelDurationSum = 0;
  for (const r of adLoadHourlyRows) {
    channelAvailsSum += r.avails_number || 0;
    channelDurationSum += r.avails_duration_s || 0;
  }

  return {
    matched_hours: matchedSlots.size,
    avg_avails: round1(contentAvailsSum / matchedSlots.size),
    avg_avails_duration_s: Math.round(contentDurationSum / matchedSlots.size),
    channel_avg_avails: round1(channelAvailsSum / adLoadHourlyRows.length),
    channel_avg_avails_duration_s: Math.round(channelDurationSum / adLoadHourlyRows.length),
  };
}

/**
 * The precise counterpart to buildContentAdEnvironment above — where
 * that one approximates via hourly buckets (all it CAN do without
 * per-avail timing), this one uses real break-level data
 * (ad_load_breaks — see migrations/0006_ad_load_breaks.sql,
 * scripts/gen-ad-load-breaks-fixture.mjs for the self-generated
 * fixture this was built and tested against) to find the EXACT
 * commercial breaks that fell within each of this title's own airing
 * windows, not just "which hour did it start in".
 *
 * Answers "how many seconds of ad time actually occurred DURING this
 * content's own airtime, per minute of that airtime" — compared
 * against the same ratio computed across the channel's entire
 * program set for the period. Ad-seconds-per-minute (not a raw
 * total) is the fair basis for the "vs channel" comparison: a title
 * with more total airtime would otherwise always show a bigger raw
 * number regardless of whether it's genuinely more ad-heavy.
 *
 * Efficiency: a two-pointer merge scan over BOTH program lists
 * (sorted by start) and the break list (sorted by break_start) — one
 * forward-only pointer into the break array, never reset — rather
 * than a nested loop checking every program against every break.
 * O(programs + breaks) instead of O(programs × breaks), which matters
 * at the scale a 90-day period can reach (thousands of programs,
 * thousands of breaks).
 *
 * @param {Array} airingsSorted - this title's own {p, startMs, minutes}
 *   entries, same shape buildContentIntelligence already builds.
 * @param {Array} allPrograms - every program in the channel/period
 *   (for the channel-wide baseline ratio).
 * @param {Array} adLoadBreaksRows - {break_start, break_duration_s,
 *   avails_number} rows for the SAME channel/period
 *   (getAdLoadBreaksRange, models/adload.js).
 * @returns null if there's no break data at all for this period (no
 *   real export imported yet — the overwhelmingly common case until a
 *   real OKAST break-level feed exists), or if there's no airtime to
 *   normalize against on either side of the comparison.
 */
function buildContentAdExposure(airingsSorted, allPrograms, adLoadBreaksRows) {
  if (!adLoadBreaksRows || !adLoadBreaksRows.length) return null;
  if (!airingsSorted || !airingsSorted.length) return null;

  const sortedBreaks = [...adLoadBreaksRows].sort((a, b) => a.break_start.localeCompare(b.break_start));

  function sumBreaksAcrossPrograms(programs) {
    const sorted = (programs || [])
      .filter((p) => p.start && p.end)
      .sort((a, b) => a.start.localeCompare(b.start));
    let breakIdx = 0;
    let totalBreaks = 0;
    let totalAdSeconds = 0;
    let totalAvails = 0;
    let totalMinutes = 0;
    for (const p of sorted) {
      // Skip past breaks that start before THIS program even begins —
      // safe to advance permanently since programs are processed in
      // non-decreasing start order, so no later program could ever
      // need a break this far in the past.
      while (breakIdx < sortedBreaks.length && sortedBreaks[breakIdx].break_start < p.start) breakIdx++;
      let j = breakIdx;
      while (j < sortedBreaks.length && sortedBreaks[j].break_start < p.end) {
        totalBreaks++;
        totalAdSeconds += sortedBreaks[j].break_duration_s || 0;
        if (sortedBreaks[j].avails_number != null) totalAvails += sortedBreaks[j].avails_number;
        j++;
      }
      totalMinutes += minutesOf(p);
    }
    return { totalBreaks, totalAdSeconds, totalAvails, totalMinutes };
  }

  const contentResult = sumBreaksAcrossPrograms(airingsSorted.map((a) => a.p));
  if (contentResult.totalMinutes === 0) return null;

  const channelResult = sumBreaksAcrossPrograms(allPrograms);
  if (channelResult.totalMinutes === 0) return null;

  return {
    breaks_count: contentResult.totalBreaks,
    avails_count: contentResult.totalAvails,
    ad_seconds: Math.round(contentResult.totalAdSeconds),
    ad_seconds_per_minute: round1(contentResult.totalAdSeconds / contentResult.totalMinutes),
    channel_ad_seconds_per_minute: round1(channelResult.totalAdSeconds / channelResult.totalMinutes),
  };
}

/**
 * Builds Exposure + Rotation for ONE title within `programs` (already
 * scoped to one channel and date range by the caller — see
 * routes/content.js). Case-insensitive exact title match, same
 * convention as buildDna's own unique-title counting / most_repeated.
 *
 * @param {Array} programs - the FULL channel program set for the
 *   range (not pre-filtered to the title) — needed both to find the
 *   title's own airings AND to compute the channel-wide totals/
 *   baseline this content is compared against.
 * @param {string} title
 * @param {string} sinceIso - the range's start, for total_days
 * @param {string} untilIso - the range's end, for total_days
 * @param {Array} [adLoadHourlyRows] - optional hourly ad load rows
 *   for the SAME channel/period (getAdLoadHourlyRange) — when
 *   provided, feeds the `ad_environment` field; omitted or empty for
 *   any non-OKAST channel, where it simply stays null.
 * @param {Array} [adLoadBreaksRows] - optional break-level ad load
 *   rows for the SAME channel/period (getAdLoadBreaksRange) — when
 *   provided, feeds the precise `ad_exposure` field (see
 *   buildContentAdExposure above); empty/omitted until a real
 *   OKAST break-level export exists, where it simply stays null and
 *   the hourly-based `ad_environment` remains the best available
 *   approximation.
 * @returns null if the title has zero airings in this window — a
 *   real, meaningful state (nothing to show), not an error; the
 *   caller decides how to render that rather than this function
 *   fabricating zeroed-out stats.
 */
export function buildContentIntelligence(programs, title, sinceIso, untilIso, adLoadHourlyRows, adLoadBreaksRows) {
  const key = titleKeyOf(title);
  if (!key) return null;

  const all = programs || [];
  const matching = all.filter((p) => titleKeyOf(p.title) === key);
  if (!matching.length) return null;

  let channelTotalMinutes = 0;
  for (const p of all) channelTotalMinutes += minutesOf(p);

  const airingsSorted = matching
    .map((p) => ({ p, startMs: p.start ? Date.parse(p.start) : NaN, minutes: minutesOf(p) }))
    .filter((a) => !Number.isNaN(a.startMs))
    .sort((a, b) => a.startMs - b.startMs);

  if (!airingsSorted.length) return null; // matched by title, but none had a usable timestamp — nothing temporal to report

  // --- Exposure ---
  let totalMinutes = 0;
  const activeDays = new Set();
  for (const a of airingsSorted) {
    totalMinutes += a.minutes;
    activeDays.add(a.p.start.slice(0, 10));
  }
  const firstStartMs = airingsSorted[0].startMs;
  const lastStartMs = airingsSorted[airingsSorted.length - 1].startMs;

  const sinceMs = Date.parse(sinceIso);
  const untilMs = Date.parse(untilIso);
  const totalDays = Number.isFinite(sinceMs) && Number.isFinite(untilMs) ? Math.max(1, Math.round((untilMs - sinceMs) / 86400000)) : null;

  const exposure = {
    airings: airingsSorted.length,
    total_minutes: Math.round(totalMinutes),
    channel_airtime_share_pct: channelTotalMinutes > 0 ? round1((totalMinutes / channelTotalMinutes) * 100) : null,
    active_days: activeDays.size,
    total_days: totalDays,
    first_aired: new Date(firstStartMs).toISOString(),
    last_aired: new Date(lastStartMs).toISOString(),
  };

  // --- Rotation — gaps between CONSECUTIVE airings of this title only ---
  const gapsHours = [];
  for (let i = 1; i < airingsSorted.length; i++) {
    const gapMs = airingsSorted[i].startMs - airingsSorted[i - 1].startMs;
    if (gapMs > 0) gapsHours.push(gapMs / 3600000);
  }

  let rotation = null;
  if (gapsHours.length > 0) {
    const sortedGaps = [...gapsHours].sort((a, b) => a - b);
    const under6h = gapsHours.filter((h) => h < 6).length;
    const under24h = gapsHours.filter((h) => h < 24).length;
    rotation = {
      gap_count: gapsHours.length,
      median_reair_hours: median(sortedGaps),
      shortest_reair_hours: round1(sortedGaps[0]),
      longest_reair_hours: round1(sortedGaps[sortedGaps.length - 1]),
      reair_under_6h_pct: round1((under6h / gapsHours.length) * 100),
      reair_under_24h_pct: round1((under24h / gapsHours.length) * 100),
    };
  }

  // --- Timeline: airings grouped by day, feeds the client's dot-per-airing visual ---
  const timelineByDay = new Map();
  for (const a of airingsSorted) {
    const date = a.p.start.slice(0, 10);
    if (!timelineByDay.has(date)) timelineByDay.set(date, []);
    timelineByDay.get(date).push(a.p.start);
  }
  const timeline = [...timelineByDay.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, starts]) => ({ date, starts }));

  // --- Channel baseline, for "vs channel" comparisons — reuses
  // buildDna's ALREADY-COMPUTED channel-wide median re-air interval
  // AND daypart_profile (pooled across every title, not just this
  // one) rather than duplicating that math a second time here.
  const channelDna = buildDna({ programs: all });

  // --- Calendar — one entry per calendar day in [sinceIso, untilIso),
  // INCLUDING days with zero airings (a real, meaningful "not on this
  // day" state, not omitted) — the client groups these into week-rows
  // for the calendar heatmap from the original design doc. Computed
  // as a flat day list rather than pre-grouped into weeks here, so a
  // short period (a single day/week) degrades naturally without this
  // function needing to special-case row count.
  const airingCountByDate = new Map();
  for (const a of airingsSorted) {
    const date = a.p.start.slice(0, 10);
    airingCountByDate.set(date, (airingCountByDate.get(date) || 0) + 1);
  }
  const calendar = [];
  if (Number.isFinite(sinceMs) && Number.isFinite(untilMs)) {
    for (let dayMs = sinceMs; dayMs < untilMs; dayMs += 86400000) {
      const date = new Date(dayMs).toISOString().slice(0, 10);
      calendar.push({ date, count: airingCountByDate.get(date) || 0 });
    }
  }

  // --- Dayparts — this title's own airtime distribution across the
  // SAME 4 buckets buildDna already uses for the channel (daypartKeyOf,
  // imported from lib/dna.js — identical bucket boundaries GUARANTEED,
  // not just visually similar, since both sides call the same
  // function), compared against the channel's own daypart_profile for
  // this same program set. Minutes-weighted, same convention as
  // buildDna's own daypartMinutes — a long program in one daypart
  // counts more than a short one, matching how "airtime share" is
  // reasoned about everywhere else in this file.
  const daypartMinutesForTitle = { nuit: 0, matin: 0, apres_midi: 0, soiree: 0 };
  for (const a of airingsSorted) {
    const hour = new Date(a.startMs).getUTCHours();
    daypartMinutesForTitle[daypartKeyOf(hour)] += a.minutes;
  }
  const channelDaypartPctByKey = new Map(((channelDna && channelDna.daypart_profile) || []).map((d) => [d.key, d.pct]));
  const dayparts = DAYPART_KEYS.map((k) => ({
    key: k,
    label: DAYPART_LABELS[k],
    minutes: Math.round(daypartMinutesForTitle[k]),
    pct: totalMinutes > 0 ? round1((daypartMinutesForTitle[k] / totalMinutes) * 100) : 0,
    channel_pct: channelDaypartPctByKey.has(k) ? channelDaypartPctByKey.get(k) : null,
  }));

  // --- Scheduling pattern + Context/adjacency (Phase 3) — built
  // together since both need the same underlying lookup: for each
  // airing of THIS title, what program aired immediately before/after
  // it in the FULL channel schedule (not just among this title's own
  // airings). "Back-to-back" (Scheduling) and "lead-in/lead-out"
  // (Context) are two different readings of that same neighbor data,
  // not two separate scans over `all`.
  //
  // Object-identity lookup (Map keyed on the program object itself,
  // not on a date/title string) rather than re-parsing timestamps a
  // second time — `matching`'s program objects are literally the same
  // references as their counterparts in `all` (matching = all.filter(...)
  // never clones), so this is both simpler and immune to two airings
  // sharing an identical start time.
  const allSorted = all
    .map((p) => ({ p, startMs: p.start ? Date.parse(p.start) : NaN }))
    .filter((a) => !Number.isNaN(a.startMs))
    .sort((a, b) => a.startMs - b.startMs);
  const indexByProgram = new Map();
  allSorted.forEach((a, i) => indexByProgram.set(a.p, i));

  let standaloneCount = 0;
  let backToBackCount = 0;
  let leadInTotal = 0;
  let leadOutTotal = 0;
  const leadInCounts = new Map();
  const leadOutCounts = new Map();
  const leadInCategoryCounts = new Map();
  const leadOutCategoryCounts = new Map();

  for (const a of airingsSorted) {
    const idx = indexByProgram.get(a.p);
    if (idx == null) continue; // defensive — every matching airing should always be found in allSorted
    const before = idx > 0 ? allSorted[idx - 1].p : null;
    const after = idx < allSorted.length - 1 ? allSorted[idx + 1].p : null;

    const beforeIsSameTitle = before && titleKeyOf(before.title) === key;
    const afterIsSameTitle = after && titleKeyOf(after.title) === key;
    if (beforeIsSameTitle || afterIsSameTitle) backToBackCount++;
    else standaloneCount++;

    if (before) {
      leadInTotal++;
      leadInCounts.set(before.title, (leadInCounts.get(before.title) || 0) + 1);
      for (const cat of before.category || []) leadInCategoryCounts.set(cat, (leadInCategoryCounts.get(cat) || 0) + 1);
    }
    if (after) {
      leadOutTotal++;
      leadOutCounts.set(after.title, (leadOutCounts.get(after.title) || 0) + 1);
      for (const cat of after.category || []) leadOutCategoryCounts.set(cat, (leadOutCategoryCounts.get(cat) || 0) + 1);
    }
  }

  const airingDurations = airingsSorted.map((a) => a.minutes).filter((m) => m > 0);
  let durationStats = null;
  if (airingDurations.length) {
    const avg = airingDurations.reduce((s, m) => s + m, 0) / airingDurations.length;
    const variance = airingDurations.reduce((s, m) => s + (m - avg) * (m - avg), 0) / airingDurations.length;
    durationStats = {
      avg_minutes: round1(avg),
      stdev_minutes: round1(Math.sqrt(variance)),
      min_minutes: Math.round(Math.min(...airingDurations)),
      max_minutes: Math.round(Math.max(...airingDurations)),
    };
  }

  const scheduling = {
    standalone_pct: round1((standaloneCount / airingsSorted.length) * 100),
    back_to_back_pct: round1((backToBackCount / airingsSorted.length) * 100),
    duration: durationStats,
  };

  const context = {
    lead_in_sample_size: leadInTotal,
    lead_out_sample_size: leadOutTotal,
    top_lead_in: topN(leadInCounts, leadInTotal, 3),
    top_lead_out: topN(leadOutCounts, leadOutTotal, 3),
    // Category mix denominators are the total number of category TAGS
    // seen among neighbors (a program can carry more than one), not
    // the airing count — same "count every tag, not every program"
    // convention buildDna's own top_categories already uses.
    lead_in_categories: topN(leadInCategoryCounts, [...leadInCategoryCounts.values()].reduce((s, c) => s + c, 0), 5),
    lead_out_categories: topN(leadOutCategoryCounts, [...leadOutCategoryCounts.values()].reduce((s, c) => s + c, 0), 5),
  };

  // --- Details — the same rich per-title metadata as buildDna's own
  // "most repeated" entries (image, subtitle, description, category,
  // language, duration, full airings list) — Cédric asked to reuse
  // that exact component when a title is selected here. Filled in
  // from whichever occurrence has each field first, same convention
  // as buildDna's own titleDetails map: reruns of the same title
  // don't always repeat every field identically (a later re-air might
  // be missing the description a provider only sent once, etc.).
  // Mirrored here rather than shared with buildDna's internal loop
  // since this scans only ONE already-filtered title, not every title
  // in the channel in one pooled pass.
  let detailImageUrl = null;
  let detailSubtitle = null;
  let detailDescription = null;
  let detailCategory = [];
  let detailLanguage = null;
  let detailDurationMinutes = null;
  // Metadata quality (same loop, same pass) — "Détails" above shows
  // the FIRST non-empty value found for each field, which can make a
  // title look fully described even when the provider only sent a
  // given field once out of many airings. This counts how many of
  // THIS title's own airings actually had each field filled, so that
  // gap is visible rather than papered over by the fill-from-first
  // convention.
  let filledImageUrl = 0;
  let filledSubtitle = 0;
  let filledDescription = 0;
  let filledCategory = 0;
  let filledLanguage = 0;
  for (const a of airingsSorted) {
    const p = a.p;
    if (!detailImageUrl && p.image_url) detailImageUrl = p.image_url;
    if (!detailSubtitle && p.subtitle) detailSubtitle = p.subtitle;
    if (!detailDescription && p.description) detailDescription = p.description;
    if (!detailCategory.length && p.category && p.category.length) detailCategory = p.category;
    if (!detailLanguage && p.language) detailLanguage = p.language;
    if (detailDurationMinutes == null && a.minutes > 0) detailDurationMinutes = Math.round(a.minutes);
    if (p.image_url) filledImageUrl++;
    if (p.subtitle) filledSubtitle++;
    if (p.description) filledDescription++;
    if (p.category && p.category.length) filledCategory++;
    if (p.language) filledLanguage++;
  }

  const details = {
    image_url: detailImageUrl,
    subtitle: detailSubtitle,
    description: detailDescription,
    category: detailCategory,
    language: detailLanguage,
    duration_minutes: detailDurationMinutes,
    // Full list (not capped here) — same "cap only at render time" the
    // client already does for buildDna's own most_repeated airings
    // (MAX_AIRINGS_SHOWN in dna-view.js), reused directly rather than
    // introducing a second truncation convention.
    airings: airingsSorted.map((a) => ({ start: a.p.start, end: a.p.end })),
  };

  const sampleSize = airingsSorted.length;
  const metadataQuality = {
    sample_size: sampleSize,
    fields: [
      { key: 'image_url', label: 'Image', filled: filledImageUrl, pct: round1((filledImageUrl / sampleSize) * 100) },
      { key: 'description', label: 'Description', filled: filledDescription, pct: round1((filledDescription / sampleSize) * 100) },
      { key: 'subtitle', label: 'Sous-titre', filled: filledSubtitle, pct: round1((filledSubtitle / sampleSize) * 100) },
      { key: 'category', label: 'Cat\u00e9gorie', filled: filledCategory, pct: round1((filledCategory / sampleSize) * 100) },
      { key: 'language', label: 'Langue', filled: filledLanguage, pct: round1((filledLanguage / sampleSize) * 100) },
    ],
  };

  const adEnvironment = buildContentAdEnvironment(airingsSorted, adLoadHourlyRows);
  const adExposure = buildContentAdExposure(airingsSorted, all, adLoadBreaksRows);

  return {
    title: matching[0].title, // original casing, not the lowercased matching key
    exposure,
    rotation,
    timeline,
    calendar,
    dayparts,
    scheduling,
    context,
    ad_environment: adEnvironment,
    ad_exposure: adExposure,
    metadata_quality: metadataQuality,
    details,
    channel_baseline: {
      median_reair_interval_hours: channelDna ? channelDna.median_reair_interval_hours : null,
    },
  };
}

// Same cap as most other "pick from a bounded list" outputs in this
// app (dna.js's top_categories at 8, most_repeated at 5) — here much
// larger since this list's whole point is letting someone find ANY
// title from the period, not surfacing a curated top handful; 200
// keeps a genuinely busy channel's dropdown bounded without
// realistically ever hiding a title someone would actually look for
// (the titles that matter most, by airing count, always sort first).
const MAX_CONTENT_TITLES = 200;

/**
 * Buckets `programs` into a series of consecutive periods (each
 * {sinceIso, untilIso, label}, oldest first) and computes this
 * title's own airings/total_minutes/channel_airtime_share_pct for
 * EACH one — feeds the sparklines shown in the Exposure KPI cards.
 *
 * A single loop over `programs` per period (not one query per
 * period) — routes/content.js fetches the whole span once, this just
 * buckets what's already in memory. Fine at the scale involved (a
 * handful of periods, each program compared against a handful of
 * date ranges) — no need for a smarter bucketing structure.
 *
 * @param {Array} programs - the FULL channel program set spanning
 *   every period's range (not pre-filtered to the title).
 * @param {string} title
 * @param {Array} periods - [{sinceIso, untilIso, label}], oldest
 *   first — routes/content.js's buildTrendPeriods() builds these.
 * @returns [] if there's no usable title key — never null, since an
 *   empty trend (e.g. the title never aired in ANY of these periods)
 *   is still a valid series to plot (all zeros), not an error state.
 */
export function buildContentTrend(programs, title, periods) {
  const key = titleKeyOf(title);
  if (!key || !periods || !periods.length) return [];

  const all = programs || [];
  return periods.map((period) => {
    const sinceMs = Date.parse(period.sinceIso);
    const untilMs = Date.parse(period.untilIso);
    let airings = 0;
    let titleMinutes = 0;
    let channelMinutes = 0;
    for (const p of all) {
      const startMs = p.start ? Date.parse(p.start) : NaN;
      if (Number.isNaN(startMs) || startMs < sinceMs || startMs >= untilMs) continue;
      const minutes = minutesOf(p);
      channelMinutes += minutes;
      if (titleKeyOf(p.title) === key) {
        airings++;
        titleMinutes += minutes;
      }
    }
    return {
      label: period.label,
      since: period.sinceIso,
      until: period.untilIso,
      airings,
      total_minutes: Math.round(titleMinutes),
      channel_airtime_share_pct: channelMinutes > 0 ? round1((titleMinutes / channelMinutes) * 100) : null,
    };
  });
}

/**
 * Lists every distinct title present in `programs` — the Content
 * tab's title selector is driven by whichever period is currently
 * selected there (day/week/90d), NOT a fixed "most repeated over 90
 * days" list: a title aired only once on a given day is still a
 * completely valid thing to select and look at (Exposure alone is
 * still meaningful even with no rotation to show). Deliberately NOT
 * filtered to count > 1 like buildDna's own most_repeated — that
 * filter makes sense for a "what stands out" insight list, not for
 * "let me pick literally anything that aired in this window".
 *
 * Case-insensitive grouping (same convention as buildContentIntelligence
 * itself), sorted by airing count descending — then alphabetically for
 * ties, so the order is stable and predictable rather than depending
 * on program insertion order.
 */
export function listContentTitles(programs) {
  const counts = new Map(); // lowercased key -> { title (original casing), count }
  for (const p of programs || []) {
    const key = titleKeyOf(p.title);
    if (!key) continue;
    const entry = counts.get(key) || { title: (p.title || '').trim(), count: 0 };
    entry.count++;
    counts.set(key, entry);
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title))
    .slice(0, MAX_CONTENT_TITLES);
}
