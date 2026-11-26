// adload-heatmap.js — heatmaps d'ad load et de taux de remplissage, état de remplissage d'une coupure.
// (Extrait de lib/adload.js en 1.10.87 — aucun changement de comportement.)


const AD_HM_DAY_MS = 24 * 60 * 60 * 1000;

// Mirrors lib/heatmap.js's own fmtDayLabel/DAY_NAMES/MONTH_NAMES
// exactly (kept local rather than importing across lib modules for
// such a small helper — same "not worth a shared-util module yet"
// call as the client-side snapToMondayIso duplication already made
// elsewhere in this codebase, documented there for the same reason).
const AD_HM_DAY_NAMES = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];

const AD_HM_MONTH_NAMES = ['jan', 'fév', 'mar', 'avr', 'mai', 'juin', 'juil', 'août', 'sep', 'oct', 'nov', 'déc'];

function adHmDayLabel(ms) {
  const d = new Date(ms);
  return AD_HM_DAY_NAMES[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + AD_HM_MONTH_NAMES[d.getUTCMonth()];
}

/**
 * Builds a 7×24 (day × hour) avail-count grid from hourly rows already
 * scoped to one channel — same shape convention as buildHeatmap()
 * (lib/heatmap.js): one row per day of the week, 24 columns. A cell is
 * `null` when no row was imported for that exact (date, hour) — not 0,
 * which is a real, meaningful "zero avails that hour" — so the client
 * can render "no data" and an honest zero differently, same
 * null-vs-zero discipline already used throughout this file and in
 * buildHeatmap's own freshness/quality grids.
 *
 * @param {Array<{date, hour, avails_number}>} rows
 * @param {number} weekStartMs - ms epoch (UTC), start of day 0 of the 7-day window
 * @returns {{ days: string[], avails: (number|null)[][] }}
 */
export function buildAdLoadHeatmap(rows, weekStartMs) {
  const byDateHour = new Map();
  for (const r of rows || []) {
    byDateHour.set(r.date + '|' + r.hour, r.avails_number);
  }

  const days = [];
  const avails = [];
  for (let d = 0; d < 7; d++) {
    const dayStart = weekStartMs + d * AD_HM_DAY_MS;
    days.push(adHmDayLabel(dayStart));
    const dateStr = new Date(dayStart).toISOString().slice(0, 10);
    const row = [];
    for (let h = 0; h < 24; h++) {
      const key = dateStr + '|' + h;
      row.push(byDateHour.has(key) ? byDateHour.get(key) : null);
    }
    avails.push(row);
  }

  return { days, avails };
}

// Cross-references a scheduled SCTE break against real Ad Server
// decisions (models/adserving-api.js, GET /v1/api/decisions), into
// exactly the three states Cédric confirmed:
// - FILLED: a decision landed on this break AND was actually filled
//   (response_status === 'FILLED') — the intended, healthy outcome.
// - NOT_FILLED: a decision landed but the ad server itself didn't
//   fill it — a commercial/inventory gap (no eligible campaign),
//   NOT a technical problem.
// - NO_REQUEST: no decision at all — the player never even asked the
//   ad server for this break. A technical integration gap UPSTREAM of
//   any commercial question, genuinely different from NOT_FILLED and
//   worth distinguishing rather than collapsing both into one
//   generic "no ad" bucket — this is the case that first surfaced
//   while testing (midroll-main, the placement closest to a real
//   linear ad break, currently has zero real decisions at all).
//
// Matched by requested_at falling within [break_start, break_start +
// duration) — the same timestamp-based join convention
// buildContentAdExposure (content-intelligence.js) already uses for
// crossing breaks against EPG programs, reused here against a
// different pair of data sources. A zero-duration break still gets a
// minimum 1ms window so an exact-timestamp match isn't excluded by a
// literally zero-width interval.
export function classifyBreakFillState(breakRow, decisions) {
  const breakStart = Date.parse(breakRow.break_start);
  if (Number.isNaN(breakStart)) return 'NO_REQUEST';
  const durationMs = (breakRow.break_duration_s || 0) * 1000;
  const breakEnd = breakStart + Math.max(durationMs, 1);
  const matches = (decisions || []).filter((d) => {
    const t = Date.parse(d.requested_at);
    return !Number.isNaN(t) && t >= breakStart && t < breakEnd;
  });
  if (!matches.length) return 'NO_REQUEST';
  return matches.some((d) => d.response_status === 'FILLED') ? 'FILLED' : 'NOT_FILLED';
}

/**
 * Builds a 7×24 (day × hour) fill-rate grid — same day/hour
 * convention as buildAdLoadHeatmap above, so the client can reuse the
 * exact same grid-rendering code for both. Each populated cell
 * carries the full breakdown (filled/not_filled/no_request/total),
 * not just the headline percentage — the detail panel on click (same
 * pattern as the existing hourly heatmap) needs the real counts, not
 * just the color-driving number. `null` when no scheduled break falls
 * in that hour at all (nothing to measure), distinct from a real 0%
 * fill rate (breaks existed, none were filled).
 *
 * @param {Array<{break_start, break_duration_s}>} breakRows
 * @param {Array<{requested_at, response_status}>} decisions
 * @param {number} weekStartMs
 * @returns {{ days: string[], cells: (object|null)[][] }}
 */
export function buildAdFillRateHeatmap(breakRows, decisions, weekStartMs) {
  const byDateHour = new Map();
  for (const b of breakRows || []) {
    const startMs = Date.parse(b.break_start);
    if (Number.isNaN(startMs)) continue;
    const d = new Date(startMs);
    const dateStr = d.toISOString().slice(0, 10);
    const hour = d.getUTCHours();
    const key = dateStr + '|' + hour;
    const entry = byDateHour.get(key) || { filled: 0, not_filled: 0, no_request: 0 };
    const state = classifyBreakFillState(b, decisions);
    if (state === 'FILLED') entry.filled++;
    else if (state === 'NOT_FILLED') entry.not_filled++;
    else entry.no_request++;
    byDateHour.set(key, entry);
  }

  const days = [];
  const cells = [];
  for (let dIdx = 0; dIdx < 7; dIdx++) {
    const dayStart = weekStartMs + dIdx * AD_HM_DAY_MS;
    days.push(adHmDayLabel(dayStart));
    const dateStr = new Date(dayStart).toISOString().slice(0, 10);
    const row = [];
    for (let h = 0; h < 24; h++) {
      const entry = byDateHour.get(dateStr + '|' + h);
      if (!entry) {
        row.push(null);
        continue;
      }
      const total = entry.filled + entry.not_filled + entry.no_request;
      row.push({
        fill_rate_pct: total ? Math.round((entry.filled / total) * 1000) / 10 : null,
        filled: entry.filled,
        not_filled: entry.not_filled,
        no_request: entry.no_request,
        total_breaks: total,
      });
    }
    cells.push(row);
  }

  return { days, cells };
}
