// adload-stats.js — calculs sur les lignes d'ad load : statistiques, agrégats horaires/quotidiens, tendances, espacement des coupures.
// (Extrait de lib/adload.js en 1.10.87 — aucun changement de comportement.)


function mean(values) {
  return values.reduce((s, v) => s + v, 0) / values.length;
}

function stdev(values) {
  if (values.length < 2) return 0;
  const m = mean(values);
  const variance = values.reduce((s, v) => s + (v - m) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

/**
 * Computes the Ad Load Profile from a set of daily rows (already
 * parsed, any source — a fresh import or a D1 re-read). Rows need not
 * be contiguous or sorted; this sorts and sums whatever it's given.
 * Every recomputed-vs-source-column decision documented in
 * parseAdLoadCsv's header applies transitively here — this function
 * never reads a "minutes_per_hour"-shaped field from anywhere, it
 * always derives it from avails_duration_s.
 *
 * @returns the profile object, or null if `rows` is empty — an empty
 * period has no meaningful average to report, and a null return lets
 * the caller show an explicit "no data" state rather than a
 * misleading all-zero one.
 */
export function computeAdLoadStats(rows) {
  if (!rows || !rows.length) return null;

  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  const n = sorted.length;

  const numbers = sorted.map((r) => r.avails_number);
  const durationsS = sorted.map((r) => r.avails_duration_s);
  const totalDurationS = durationsS.reduce((s, v) => s + v, 0);
  const totalNumber = numbers.reduce((s, v) => s + v, 0);

  // Per-avail average duration, computed globally (total duration /
  // total count) rather than as a mean of daily averages — the two
  // differ slightly when daily avail counts vary, and the global
  // figure is the one that actually reconciles with total airtime.
  const avgAvailDurationS = totalNumber > 0 ? totalDurationS / totalNumber : null;
  // Per-DAY average avail duration (one value per day, for the stdev
  // — "how stable is the per-avail length day to day", the stat that
  // showed the ~0.2s stability on the reference file) — distinct from
  // avgAvailDurationS above, which pools every avail across the whole
  // period into one number.
  const dailyAvgDurations = sorted
    .filter((r) => r.avails_number > 0)
    .map((r) => r.avails_duration_s / r.avails_number);
  const avgAvailDurationStdevS = dailyAvgDurations.length ? stdev(dailyAvgDurations) : null;

  const series = sorted.map((r) => {
    const minutesPerHour = round1(r.avails_duration_s / 60 / 24);
    const loadPct = round1((r.avails_duration_s / 86400) * 100);
    return {
      date: r.date,
      avails_number: r.avails_number,
      avails_duration_s: round1(r.avails_duration_s),
      avail_minutes_per_hour: minutesPerHour,
      load_pct: loadPct,
    };
  });

  const loadPcts = series.map((s) => s.load_pct);
  const minutesPerHourValues = series.map((s) => s.avail_minutes_per_hour);

  return {
    period: { start: sorted[0].date, end: sorted[n - 1].date, days: n },
    avails_per_day_avg: round1(totalNumber / n),
    avails_per_day_min: Math.min(...numbers),
    avails_per_day_max: Math.max(...numbers),
    avails_per_hour_avg: round1(totalNumber / n / 24),
    avail_duration_avg_s: avgAvailDurationS != null ? round1(avgAvailDurationS) : null,
    avail_duration_stdev_s: avgAvailDurationStdevS != null ? round1(avgAvailDurationStdevS) : null,
    avail_minutes_per_day_avg: round1(totalDurationS / n / 60),
    avail_minutes_per_hour_avg: round1(mean(minutesPerHourValues)),
    avail_minutes_per_hour_min: round1(Math.min(...minutesPerHourValues)),
    avail_minutes_per_hour_max: round1(Math.max(...minutesPerHourValues)),
    load_pct_avg: round1(mean(loadPcts)),
    load_pct_min: round1(Math.min(...loadPcts)),
    load_pct_max: round1(Math.max(...loadPcts)),
    series,
  };
}

// A break-level file has EXACTLY the information an hourly file has,
// plus more — every hourly count/duration is just the sum of the
// breaks that happen to fall in that hour. The reverse isn't true (an
// hourly aggregate can't be un-summed back into individual breaks),
// so once break-level data exists for a period, there's never a
// reason to ALSO ask for a separate hourly file — that was a real
// point of confusion Cédric flagged directly ("on a juste un fichier
// avec la liste des coupures détaillées par jour"), not a
// misunderstanding on his end: two import paths asking for two
// different shapes of what is fundamentally the same underlying data.
//
// This aggregates break rows into the exact {date, hour, avails_number,
// avails_duration_s} shape buildAdLoadHeatmap above already expects,
// so the SAME grid-building logic serves both sources without
// duplicating it — routes/adload.js prefers this whenever break rows
// exist for the requested week, falling back to the legacy
// ad_load_hourly table only for weeks that predate any break-level
// import (or a channel that only ever had hourly-only data imported
// through the old, now-removed, hourly-specific button).
export function aggregateBreaksToHourly(breakRows) {
  const byKey = new Map();
  for (const r of breakRows || []) {
    const startMs = Date.parse(r.break_start);
    if (Number.isNaN(startMs)) continue;
    const date = new Date(startMs).toISOString().slice(0, 10);
    const hour = new Date(startMs).getUTCHours();
    const key = date + '|' + hour;
    const existing = byKey.get(key) || { date, hour, avails_number: 0, avails_duration_s: 0 };
    // Sums each break's own avails_number when known; a break whose
    // spot count wasn't provided (see parseAdLoadBreaksCsv's own doc
    // on why that column is optional) still counts as at least 1
    // avail for this purpose — an unknown spot count doesn't mean
    // zero avails happened.
    existing.avails_number += r.avails_number != null ? r.avails_number : 1;
    existing.avails_duration_s += r.break_duration_s || 0;
    byKey.set(key, existing);
  }
  return [...byKey.values()];
}

// Same reasoning as aggregateBreaksToHourly above, one level coarser —
// aggregates break rows into the {date, avails_number, avails_duration_s}
// shape computeAdLoadStats already expects, so a break-level import
// can feed the daily "Ad Load Profile" card too, not just the hourly
// heatmap. This is the piece that lets Cédric's single unified import
// actually work end to end: whichever file shape gets uploaded (daily
// aggregate — what he has real files for today — or break-level —
// what's being tested ahead of a real export), every widget on the
// Ads screen that CAN derive from it does, automatically.
export function aggregateBreaksToDaily(breakRows) {
  const byDate = new Map();
  for (const r of breakRows || []) {
    const date = r.date || (r.break_start ? r.break_start.slice(0, 10) : null);
    if (!date) continue;
    const existing = byDate.get(date) || { date, avails_number: 0, avails_duration_s: 0 };
    existing.avails_number += r.avails_number != null ? r.avails_number : 1;
    existing.avails_duration_s += r.break_duration_s || 0;
    byDate.set(date, existing);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// Cédric's follow-up once break-level data actually existed in
// production: the daily trend chart (adLoadTrendChart, client/adload-view.js)
// only ever plotted one point per DAY, even once break-level detail
// made hourly resolution possible — "maintenant on a plus de
// precision de données, il faut gerer ca". Automatic, no selector
// (his explicit choice): whenever break rows exist for the channel at
// all, the trend chart switches its ENTIRE x-axis to hourly points
// built from them, rather than the day-level points the daily-
// aggregate/merged rows would otherwise produce.
//
// A SEPARATE series from computeAdLoadStats' own day-level one,
// deliberately — the top KPI row (avails/jour, charge théorique...)
// stays computed exactly as before from the whole merged history;
// only the TREND CHART's own x-axis granularity changes. Keeping
// these independent means a channel with years of daily-aggregate
// history plus a few recent weeks of break-level detail still gets
// meaningful whole-period KPIs, with the chart itself zooming into
// just the break-covered span.
//
// Reuses aggregateBreaksToHourly's own per-hour totals rather than
// recomputing them, and mirrors computeAdLoadStats' own per-point
// shape (date, avails_number, load_pct) so adLoadTrendChart/
// adLoadTooltipHtml can render either series through the same code
// path — load_pct here is scaled against 3600s (one hour) rather than
// 86400s (one day), the same "duration ÷ the point's own real span"
// convention computeAdLoadStats already uses for its day-level points.
//
// Capped to the most recent CAP_HOURLY_TREND_DAYS days of break
// coverage — a defensive bound against an unreadable, thousands-of-
// points chart if break data ever accumulates over a genuinely long
// period, NOT a UI control (no selector exists, matching Cédric's own
// request) — silently keeps the chart readable rather than something
// the person has to notice and work around.
const CAP_HOURLY_TREND_DAYS = 30;

export function computeHourlyTrendSeries(breakRows) {
  if (!breakRows || !breakRows.length) return null;
  const hourly = aggregateBreaksToHourly(breakRows);
  if (!hourly.length) return null;

  const sorted = [...hourly].sort((a, b) => (a.date + String(a.hour).padStart(2, '0')).localeCompare(b.date + String(b.hour).padStart(2, '0')));

  const distinctDates = [...new Set(sorted.map((r) => r.date))].sort();
  const keepDates = new Set(distinctDates.slice(-CAP_HOURLY_TREND_DAYS));
  const capped = sorted.filter((r) => keepDates.has(r.date));
  if (!capped.length) return null;

  const series = capped.map((r) => ({
    date: r.date,
    hour: r.hour,
    avails_number: r.avails_number,
    avails_duration_s: round1(r.avails_duration_s),
    load_pct: round1((r.avails_duration_s / 3600) * 100),
  }));
  // A full "date+hour" label (bare date alone would be ambiguous across
  // 24 same-day points) used to be pre-built HERE, server-side, always
  // in the same day/month order — Cédric, 2026-09-25: "les dates
  // doivent suivre le format selon la langue" — this server has no
  // idea which language the person currently has selected, so that
  // label is now built client-side instead (adload-view.js's
  // adLoadTrendNavPointLabel, via the shared formatLocalizedShortDate),
  // from the plain date/hour fields already above.

  const totalAvails = series.reduce((sum, s) => sum + s.avails_number, 0);
  const avgAvailsPerHour = round1(totalAvails / series.length);

  return { series, avg_avails_per_hour: avgAvailsPerHour };
}

// ---------------------------------------------------------------------
// Break spacing — Cédric, 2026-09-30: "il serait interessant d'avoir un
// indicateur qui calcule l'écart moyen entre les coupures pubs. Sachant
// que les plateformes demandent en moyenne des coupures toutes les 12
// min, il faut détecter les possibles intervalles de temps plus courts".
//
// Interval = break_start → next break_start (start-to-start, the way a
// platform's "one break every N minutes" rule is expressed), computed
// over the channel's real break-level rows, sorted by time. Intervals
// longer than MAX_SPACING_GAP_MIN (3 h) are NOT spacing evidence — they
// are holes in the imported data (a missing day, an off-air stretch) —
// so they are excluded from every statistic and only COUNTED
// (gaps_excluded), never silently dropped. Verified against production
// on 2026-09-30 (Spica: 9 such holes out of 6 349 intervals).
//
// `target_minutes` (default 12) is the platform cadence: every interval
// strictly below it is flagged (adjustable, 1–60, via target_minutes).
// `forbidden_*` counts intervals <= 5 min, which every platform prohibits
// (fixed threshold, independent of the target). `avg_below_target` is the headline flag:
// the AVERAGE itself is under the platform cadence.
//
// Chevauchements : une coupure qui démarre avant la fin de la précédente
// (break_duration_s) est un redéclenchement du marqueur, pas une vraie
// coupure : elle est retirée avant le calcul et comptée à part
// (overlap_count). En production (Spica) : 360 sur 6 340 paires, tous à
// 1–6 s d'écart sur des coupures de ~137 s ; ils faussaient la moyenne et
// gonflaient le compte « interdit ». Sans durée connue, aucune détection.
const MAX_SPACING_GAP_MIN = 180;

export const DEFAULT_BREAK_TARGET_MIN = 12;

// Toutes les plateformes interdisent des coupures espacées de 5 min ou moins
// (Cédric, 2026-09-30) : seuil fixe, distinct de la cible ajustable.
export const FORBIDDEN_BREAK_SPACING_MIN = 5;

// Bornes acceptées pour la cible ajustable (minutes).
export const BREAK_TARGET_MIN_ALLOWED = 1;

export const BREAK_TARGET_MAX_ALLOWED = 60;

function median(sortedAsc) {
  const n = sortedAsc.length;
  if (!n) return null;
  return n % 2 ? sortedAsc[(n - 1) / 2] : (sortedAsc[n / 2 - 1] + sortedAsc[n / 2]) / 2;
}

export function computeBreakSpacing(breakRows, { targetMinutes = DEFAULT_BREAK_TARGET_MIN } = {}) {
  const tn = Number(targetMinutes);
  const target = Number.isFinite(tn) && tn >= BREAK_TARGET_MIN_ALLOWED && tn <= BREAK_TARGET_MAX_ALLOWED ? tn : DEFAULT_BREAK_TARGET_MIN;
  const all = [];
  for (const r of breakRows || []) {
    const t = r && r.break_start ? Date.parse(r.break_start) : NaN;
    if (Number.isNaN(t)) continue;
    const d = Number(r.break_duration_s);
    all.push({ t, dur: Number.isFinite(d) && d > 0 ? d : 0 });
  }
  all.sort((a, b) => a.t - b.t);
  if (all.length < 2) return null;

  // Chevauchements (2026-09-30) : une coupure signalée AVANT la fin de la
  // précédente n'est pas une coupure de plus mais le même marqueur SCTE
  // re-déclenché (constaté en production : 1 à 6 s après le début d'une
  // coupure de 137 s). Elle est retirée de la séquence et comptée à part ;
  // l'intervalle suivant se mesure depuis la coupure d'origine, sinon un
  // redéclenchement créerait deux faux écarts (l'un minuscule, l'autre tronqué).
  const kept = [];
  const overlaps = []; // { from, to, gap_s, prev_duration_s }
  for (const b of all) {
    const last = kept[kept.length - 1];
    if (last && last.dur > 0 && (b.t - last.t) / 1000 < last.dur) {
      overlaps.push({ from: last.t, to: b.t, gap_s: (b.t - last.t) / 1000, prev_duration_s: last.dur });
      continue;
    }
    kept.push(b);
  }

  // Mesure (2026-10-02, Cédric) : les seuils s'appliquent au CONTENU vu
  // entre deux pauses, c'est-à-dire de la FIN d'une coupure au DÉBUT de la
  // suivante (`minutes`). L'écart début → début (`startMin`) reste calculé
  // et affiché à côté. Sans durée connue, les deux mesures sont égales.
  const intervals = []; // { from, to, minutes (fin→début), startMin (début→début), prevDur, chained }
  let gapsExcluded = 0;
  for (let i = 1; i < kept.length; i++) {
    const startMin = (kept[i].t - kept[i - 1].t) / 60000;
    if (startMin > MAX_SPACING_GAP_MIN) {
      gapsExcluded++;
      continue;
    }
    const prevDur = kept[i - 1].dur;
    const minutes = Math.max(0, startMin - prevDur / 60);
    // "Enchaînée" : la suivante démarre moins de 30 s après la FIN de la
    // précédente — le spectateur subit un seul bloc.
    const chained = prevDur > 0 && minutes * 60 <= 30;
    intervals.push({ from: kept[i - 1].t, to: kept[i].t, minutes, startMin, prevDur, chained });
  }
  if (!intervals.length) return null;

  const mins = intervals.map((x) => x.minutes).sort((a, b) => a - b);
  const startMins = intervals.map((x) => x.startMin).sort((a, b) => a - b);
  const p10 = mins[Math.min(mins.length - 1, Math.floor(mins.length * 0.1))];
  const below = intervals.filter((x) => x.minutes < target);
  const forbidden = intervals.filter((x) => x.minutes <= FORBIDDEN_BREAK_SPACING_MIN);
  const chainedCount = intervals.filter((x) => x.chained && x.minutes <= FORBIDDEN_BREAK_SPACING_MIN).length;

  const shortByHour = new Array(24).fill(0);
  const intervalsByHour = new Array(24).fill(0);
  for (const x of intervals) {
    const h = new Date(x.to).getUTCHours();
    intervalsByHour[h]++;
    if (x.minutes < target) shortByHour[h]++;
  }

  // Histogramme : une tranche par minute entière de contenu, dernière = 30+.
  const HIST_CAP = 30;
  const histogram = new Array(HIST_CAP + 1).fill(0);
  for (const x of intervals) histogram[Math.min(HIST_CAP, Math.floor(x.minutes))]++;

  const kindOf = (x) => (x.minutes <= FORBIDDEN_BREAK_SPACING_MIN ? (x.chained ? 'chained' : 'forbidden') : 'below');
  const worst = [...below]
    .sort((a, b) => a.minutes - b.minutes || a.from - b.from)
    .slice(0, 10)
    .map((x) => ({
      from: new Date(x.from).toISOString(),
      to: new Date(x.to).toISOString(),
      interval_min: round1(x.startMin),
      interval_s: Math.round(x.startMin * 60), // début → début
      content_min: round1(x.minutes),
      content_s: Math.round(x.minutes * 60), // fin → début
      prev_duration_s: x.prevDur ? Math.round(x.prevDur * 10) / 10 : null,
      kind: kindOf(x),
    }));
  const overlapExamples = [...overlaps]
    .sort((a, b) => a.gap_s - b.gap_s || a.from - b.from)
    .slice(0, 5)
    .map((o) => ({
      from: new Date(o.from).toISOString(),
      to: new Date(o.to).toISOString(),
      gap_s: Math.round(o.gap_s * 10) / 10,
      prev_duration_s: Math.round(o.prev_duration_s * 10) / 10,
    }));

  const avg = mean(mins);
  const pairs = intervals.length + overlaps.length;
  return {
    target_minutes: target,
    period: {
      start: new Date(all[0].t).toISOString().slice(0, 10),
      end: new Date(all[all.length - 1].t).toISOString().slice(0, 10),
    },
    breaks_count: all.length,
    intervals_count: intervals.length,
    gaps_excluded: gapsExcluded,
    gap_cap_minutes: MAX_SPACING_GAP_MIN,
    measure: 'end_to_start',
    avg_start_to_start_min: round1(mean(startMins)),
    median_start_to_start_min: round1(median(startMins)),
    avg_interval_min: round1(avg),
    median_interval_min: round1(median(mins)),
    min_interval_min: round1(mins[0]),
    p10_interval_min: round1(p10),
    max_interval_min: round1(mins[mins.length - 1]),
    avg_below_target: avg < target,
    below_target_count: below.length,
    below_target_pct: round1((below.length / intervals.length) * 100),
    forbidden_max_minutes: FORBIDDEN_BREAK_SPACING_MIN,
    forbidden_count: forbidden.length,
    forbidden_pct: round1((forbidden.length / intervals.length) * 100),
    chained_count: chainedCount,
    overlap_count: overlaps.length,
    overlap_pct: round1((overlaps.length / pairs) * 100),
    overlap_examples: overlapExamples,
    histogram,
    short_by_hour_utc: shortByHour,
    intervals_by_hour_utc: intervalsByHour,
    worst_intervals: worst,
  };
}

// Cédric's own observation: importing ad-load data for a period with
// no EPG programs at all to cross-reference it against is useless —
// every cross-reference feature this app has (buildDailyEpgProfile,
// buildContentAdExposure, buildContentAdEnvironment,
// checkEpgCoverageWarning) needs a program on roughly the same dates
// to mean anything; a row from before the channel's own earliest
// known EPG program is just noise sitting in the table forever.
//
// Compares at DAY granularity (not the exact timestamp) deliberately
// — a break at 23:50 the calendar day before the very first EPG
// program's own 00:05 start is still meaningfully "the same day", not
// worth excluding over a few minutes' difference; comparing full
// timestamps would create that exact kind of needless edge-case loss.
//
// Pure and synchronous — the caller (routes/adload.js) resolves the
// channel's earliest EPG date via a D1 query (getEarliestEpgDate,
// models/adload.js) and passes the result in here; this function
// itself never touches the database, keeping it trivially testable
// like every other row-processing function in this file.
//
// @param rows - parsed CSV rows (daily/hourly: {date, ...}; breaks: {break_start, ...})
// @param dateKey - which field on each row carries its own date/timestamp ('date' or 'break_start')
// @param earliestEpgIso - the channel's earliest known program start (full ISO timestamp), or null/undefined if the channel has no EPG history yet — in which case nothing is filtered (there's no reference point to filter against).
// @returns {kept, skipped} — kept rows in their original order, and how many were dropped.
export function filterRowsBeforeEarliestEpg(rows, dateKey, earliestEpgIso) {
  if (!earliestEpgIso || !rows || !rows.length) return { kept: rows || [], skipped: 0 };
  const earliestDate = earliestEpgIso.slice(0, 10);
  const kept = rows.filter((r) => {
    const rowDate = (r[dateKey] || '').slice(0, 10);
    // A row with no usable date of its own is kept rather than
    // silently dropped here — that's a DIFFERENT problem (malformed
    // row) already handled by the parser's own warnings, not this
    // filter's job to also flag.
    if (!rowDate) return true;
    return rowDate >= earliestDate;
  });
  return { kept, skipped: rows.length - kept.length };
}
