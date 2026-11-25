// heatmap.js — aggregates a week of deduped programs (from
// models/programs.js's queryProgramsInRange) into three day x hour
// grids (24 columns, one row per day). Pure function, no I/O — same
// separation of concerns as lib/dna.js.

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DAY_NAMES = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
const MONTH_NAMES = ['jan', 'fév', 'mar', 'avr', 'mai', 'juin', 'juil', 'août', 'sep', 'oct', 'nov', 'déc'];

// Exported (2026-09-25) so lib/ssai-heatmap.js's buildSsaiHeatmap can
// reuse the exact same day-label formatting as this file's own
// buildHeatmap — the two build genuinely different day×hour grids
// (EPG programs here, real Broadpeak ad events there) but a
// heatmap's row label ("Lun 24 août") means the same thing either way,
// and this app's own established small-utility-sharing convention
// (see e.g. resolveChannelIdOrThrow/resolveChannelIdOrError, both
// thin wrappers around models/sources.js's one real resolveChannelId)
// favors a real shared export over yet another copy of this exact
// same one-liner.
export function fmtDayLabel(ms) {
  const d = new Date(ms);
  return DAY_NAMES[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MONTH_NAMES[d.getUTCMonth()];
}

/**
 * @param {Array} programs - queryProgramsInRange() shape: {title, start, end, has_error, ...}
 * @param {number} weekStartMs - ms epoch (UTC), start of day 0 of the 7-day window
 * @returns {{days: string[], density: number[][], freshness: (number|null)[][], quality: (number|null)[][]}}
 */
export function buildHeatmap(programs, weekStartMs) {
  // Only start/end must be genuinely parseable — zero/invalid-duration
  // programs (e <= s: tickers, "permanent" items, or the invalidRange
  // errors Doctor flags) are DELIBERATELY kept in, not dropped. They
  // contribute nothing to density (no real airtime to weight by) but
  // must still count toward quality — excluding them here would mean
  // the exact class of problem this metric exists to surface (broken
  // time ranges) silently vanishes from the aggregate instead of
  // showing up as a quality dip.
  const usable = (programs || []).filter((p) => {
    const s = p.start ? Date.parse(p.start) : NaN;
    const e = p.end ? Date.parse(p.end) : NaN;
    return !Number.isNaN(s) && !Number.isNaN(e);
  });

  // Freshness classification: a title repeating within THIS window
  // reads as a rerun; a title seen once reads as fresh. Self-contained
  // to the queried week — no separate reference-window query needed.
  const titleCounts = new Map();
  for (const p of usable) {
    const key = (p.title || '').trim().toLowerCase();
    if (key) titleCounts.set(key, (titleCounts.get(key) || 0) + 1);
  }

  // Cédric, 2026-09-18: "assure-toi aussi qiue l'on ne cherche et
  // charge les données que pour les dates affichées, l'affichage des
  // heatmap est devenu tres long" — the real query itself
  // (queryProgramsInRange) was already scoped to exactly this one
  // real week and already fixed for its own real D1-side slowdown
  // separately; this file's own real contribution to that slowness
  // was a real O(7 × N) shape below — every one of up to 5,000 real
  // programs (HEATMAP_QUERY_LIMIT) walked all 7 real days just to be
  // quick-rejected by 6 of them. Bucketed here instead: one real pass
  // over `usable` computes exactly which real day(s) each program
  // genuinely touches (almost always just one, occasionally two for
  // a real program straddling midnight) — real O(N), not O(7N) — so
  // the per-day loop below only ever visits programs that could
  // genuinely land in that real day, real measured ~33ms → ~5ms at
  // the real 5,000-program ceiling.
  const programsByDay = Array.from({ length: 7 }, () => []);
  for (const p of usable) {
    const s = Date.parse(p.start);
    const e = Date.parse(p.end);
    const degenerate = e <= s;
    const lastTouchMs = degenerate ? s : e - 1; // e is exclusive — the real last instant this program genuinely covers
    let dStart = Math.floor((s - weekStartMs) / DAY_MS);
    let dEnd = Math.floor((lastTouchMs - weekStartMs) / DAY_MS);
    if (dStart < 0) dStart = 0;
    if (dEnd > 6) dEnd = 6;
    if (dStart > dEnd) continue; // genuinely doesn't touch this real week at all
    for (let d = dStart; d <= dEnd; d++) programsByDay[d].push(p);
  }

  const days = [];
  const density = [];
  const freshness = [];
  const quality = [];

  for (let d = 0; d < 7; d++) {
    const dayStart = weekStartMs + d * DAY_MS;
    const dayEnd = dayStart + DAY_MS;
    days.push(fmtDayLabel(dayStart));

    const densityMinutes = new Array(24).fill(0);
    const freshMinutes = new Array(24).fill(0);
    const freshTotalMinutes = new Array(24).fill(0);
    const errCount = new Array(24).fill(0);
    const knownCount = new Array(24).fill(0);

    for (const p of programsByDay[d]) {
      const s = Date.parse(p.start);
      const e = Date.parse(p.end);
      const degenerate = e <= s; // zero/invalid duration — no real airtime to weight by

      const key = (p.title || '').trim().toLowerCase();
      const isFresh = key ? titleCounts.get(key) === 1 : null;

      for (let h = 0; h < 24; h++) {
        const cellStart = dayStart + h * HOUR_MS;
        const cellEnd = cellStart + HOUR_MS;
        const overlapMin = degenerate ? 0 : (Math.min(e, cellEnd) - Math.max(s, cellStart)) / 60000;
        const touchesHour = degenerate ? (s >= cellStart && s < cellEnd) : overlapMin > 0;
        if (!touchesHour) continue;

        if (!degenerate) {
          densityMinutes[h] += overlapMin;
          if (isFresh != null) {
            freshTotalMinutes[h] += overlapMin;
            if (isFresh) freshMinutes[h] += overlapMin;
          }
        }

        // Quality counts every touching program once, degenerate or
        // not — see the header comment on why degenerate entries must
        // not be silently excluded here even though they contribute
        // nothing to density/freshness above.
        if (p.has_error != null) {
          knownCount[h] += 1;
          if (p.has_error) errCount[h] += 1;
        }
      }
    }

    density.push(densityMinutes.map((m) => Math.min(100, Math.round((m / 60) * 100))));
    freshness.push(freshTotalMinutes.map((t, h) => (t > 0 ? Math.round((freshMinutes[h] / t) * 100) : null)));
    // Quality shown as "% sans erreur" — higher is better, same
    // direction as density/freshness, so one color ramp direction
    // ("darker = more of the thing") reads consistently across metrics.
    quality.push(knownCount.map((t, h) => (t > 0 ? Math.round(100 - (errCount[h] / t) * 100) : null)));
  }

  return { days, density, freshness, quality };
}
