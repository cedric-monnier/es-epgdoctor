// lib/ssai-heatmap.js — turns one week of Broadpeak's own real hourly
// consumption points (lib/broadpeak.js's fetchBroadpeakConsumption,
// adInsertionsChart/adImpressionsChart) into the same day×hour grid
// shape as lib/heatmap.js's buildHeatmap — a SEPARATE builder, not an
// extra metric bolted onto buildHeatmap, because the input is already
// a flat array of {key: ISO hour, value: count} points (one real
// number per hour, straight from Broadpeak) rather than a list of
// programs needing minute-level overlap math against each grid cell —
// genuinely nothing to share with buildHeatmap's own overlap logic
// beyond the day-label formatting (fmtDayLabel, imported below).
//
// Cédric, 2026-09-25: "on peut raffiner notre heatmap et redescendre à
// l'heure plutôt que la journée" — for a channel with a Broadpeak
// serviceId configured (models/sources.js's broadpeakServiceId), this
// is that refinement: real ad insertions/impressions, hour by hour,
// replacing the daily-only granularity the Rakuten revenue calendar
// (client/monetization-view.js) is stuck with for lack of any hourly
// data from that partner.

const DAY_MS = 24 * 60 * 60 * 1000;

import { fmtDayLabel } from './heatmap.js';

/**
 * @param {{insertionsChart: Array<{key: string, value: number}>, impressionsChart: Array<{key: string, value: number}>}} charts
 *   the two hourly series straight off the Broadpeak API response
 *   (adInsertionsChart/adImpressionsChart) — passed as a small object
 *   rather than the whole raw response, so this function never needs
 *   to know about the many OTHER fields that response carries
 *   (egress, virtual channel hours, etc. — genuinely unrelated to a
 *   consumption heatmap, see routes/monetization.js's own header).
 * @param {number} weekStartMs - ms epoch (UTC), start of day 0 of the
 *   7-day window — same convention as buildHeatmap, always the
 *   already-snapped-to-Monday value (snapToMondayMs, routes/adload.js)
 *   every caller already computes for the sibling heatmaps.
 * @returns {{days: string[], insertions: (number|null)[][], impressions: (number|null)[][]}}
 *   `null` at a cell means Broadpeak returned no point for that exact
 *   hour (outside the real reporting window this call asked for, most
 *   often a week not fully in the past yet) — genuinely different from
 *   a real `0`, which means Broadpeak explicitly reported zero ad
 *   events that hour. Client-side rendering (client/heatmap.js's own
 *   hmColorFor convention) already treats null as "no data" (a neutral
 *   grey cell) distinctly from a real low value, so this distinction
 *   must survive all the way from here.
 */
export function buildSsaiHeatmap({ insertionsChart, impressionsChart }, weekStartMs) {
  const weekEndMs = weekStartMs + 7 * DAY_MS;
  const days = [];
  const insertions = [];
  const impressions = [];
  for (let d = 0; d < 7; d++) {
    days.push(fmtDayLabel(weekStartMs + d * DAY_MS));
    insertions.push(new Array(24).fill(null));
    impressions.push(new Array(24).fill(null));
  }

  // Broadpeak's own points are always exact hour boundaries (confirmed
  // 2026-09-25 against a real 4-month pull — every key parsed exactly
  // to a whole-hour timestamp, never a fractional offset), so a plain
  // floor-division cleanly recovers both the day index (0-6) and the
  // hour (0-23) without any of buildHeatmap's own minute-level overlap
  // math — there IS no overlap here, each point already IS one cell.
  function place(chart, grid) {
    for (const point of chart || []) {
      const ts = Date.parse(point && point.key);
      if (Number.isNaN(ts) || ts < weekStartMs || ts >= weekEndMs) continue; // outside the requested week — real Broadpeak ranges can run wider than one week
      const d = Math.floor((ts - weekStartMs) / DAY_MS);
      const h = new Date(ts).getUTCHours();
      // 2026-10-08 : on SOMME au lieu d'écraser. Si Broadpeak renvoie
      // plusieurs points pour la même heure (clé en double, série à
      // granularité plus fine que l'heure, bascule d'heure), l'ancien
      // `=` ne gardait que le dernier et sous-comptait la case.
      grid[d][h] = (grid[d][h] ?? 0) + (typeof point.value === 'number' ? point.value : 0);
    }
  }
  place(insertionsChart, insertions);
  place(impressionsChart, impressions);

  return { days, insertions, impressions };
}

/**
 * Combines several per-platform heatmaps (same channel, same week —
 * one buildSsaiHeatmap() result per Broadpeak serviceId, see
 * models/sources.js's broadpeakServices/getSourceBroadpeakServices)
 * into a single "toutes les plateformes" grid. Cédric, 2026-09-25:
 * "chaque chaine avec BPK est donc distribuable sur plusieurs
 * plateformes. j'ai des codes service ID differents dans ce cas la" —
 * this is what makes the combined view (as opposed to picking one
 * platform at a time) possible: a cell's real total ad activity across
 * every platform this channel is distributed on.
 *
 * Same null-vs-0 discipline as buildSsaiHeatmap itself: a cell stays
 * null only when EVERY platform returned no point at all for that
 * exact hour (genuinely nothing to sum) — the moment even one platform
 * has a real value (including an explicit 0), the combined cell holds
 * a real number, never silently drops back to null just because
 * another platform was missing data.
 *
 * @param {Array<{days: string[], insertions: (number|null)[][], impressions: (number|null)[][]}>} heatmaps
 *   one or more buildSsaiHeatmap() results, all for the same week (same
 *   `days` labels — the caller is responsible for that; this never
 *   re-derives or checks it itself, exactly like buildSsaiHeatmap
 *   trusts weekStartMs rather than re-validating its callers).
 * @returns {{days: string[], insertions: (number|null)[][], impressions: (number|null)[][]}|null}
 *   null only when given an empty array — nothing to combine.
 */
export function mergeSsaiHeatmaps(heatmaps) {
  if (!heatmaps || !heatmaps.length) return null;
  if (heatmaps.length === 1) return heatmaps[0];

  const days = heatmaps[0].days;
  const insertions = [];
  const impressions = [];
  for (let d = 0; d < 7; d++) {
    insertions.push(new Array(24).fill(null));
    impressions.push(new Array(24).fill(null));
    for (let h = 0; h < 24; h++) {
      let insSum = null;
      let impSum = null;
      for (const hm of heatmaps) {
        const vi = hm.insertions[d][h];
        const vp = hm.impressions[d][h];
        if (vi != null) insSum = (insSum ?? 0) + vi;
        if (vp != null) impSum = (impSum ?? 0) + vp;
      }
      insertions[d][h] = insSum;
      impressions[d][h] = impSum;
    }
  }
  return { days, insertions, impressions };
}

/**
 * Nombre de coupures (lignes ad_load_breaks) par case jour × heure UTC,
 * sur la même grille 7×24 que buildSsaiHeatmap.
 *
 * Cédric, 2026-09-30 (mockup A1, « impressions par coupure ») : une heure
 * très chargée produit mécaniquement plus d'impressions sans avoir plus
 * de public — diviser les impressions SSAI de l'heure par ses coupures
 * donne la présence moyenne du public à chaque coupure.
 *
 * @returns {number[][]|null} null quand AUCUNE coupure détaillée n'existe
 *   sur la semaine (chaîne sans import détaillé) : le ratio n'a alors
 *   aucun sens, ce n'est pas « 0 coupure partout ».
 */
export function buildBreaksPerHourGrid(breakRows, weekStartMs) {
  const weekEndMs = weekStartMs + 7 * DAY_MS;
  const grid = [];
  for (let d = 0; d < 7; d++) grid.push(new Array(24).fill(0));
  let total = 0;
  for (const r of breakRows || []) {
    const ts = Date.parse(r && r.break_start);
    if (Number.isNaN(ts) || ts < weekStartMs || ts >= weekEndMs) continue;
    grid[Math.floor((ts - weekStartMs) / DAY_MS)][new Date(ts).getUTCHours()]++;
    total++;
  }
  return total ? grid : null;
}

/**
 * Impressions ÷ coupures. Une case n'est calculée que si Broadpeak a
 * répondu pour cette heure (impressions non null) ET qu'il y a au moins
 * une coupure ; sinon null (jamais 0, jamais une division par zéro).
 * `hourly` et `overall` sont des ratios PONDÉRÉS (Σ impressions ÷
 * Σ coupures sur les cases valides), pas des moyennes de ratios : une
 * heure à 1 coupure ne pèse pas autant qu'une heure à 12.
 *
 * @returns {null | {breaks: number[][], grid: (number|null)[][],
 *   hourly: (number|null)[], overall: number|null}}
 */
export function computeImpressionsPerBreak(heatmap, breaksGrid) {
  if (!heatmap || !breaksGrid) return null;
  const grid = [];
  const impSum = new Array(24).fill(0);
  const brSum = new Array(24).fill(0);
  for (let d = 0; d < 7; d++) {
    const row = [];
    for (let h = 0; h < 24; h++) {
      const imp = heatmap.impressions[d][h];
      const br = breaksGrid[d][h];
      if (imp == null || !br) { row.push(null); continue; }
      row.push(Math.round((imp / br) * 100) / 100);
      impSum[h] += imp;
      brSum[h] += br;
    }
    grid.push(row);
  }
  const hourly = impSum.map((s, h) => (brSum[h] ? Math.round((s / brSum[h]) * 100) / 100 : null));
  const totalBr = brSum.reduce((a, b) => a + b, 0);
  const totalImp = impSum.reduce((a, b) => a + b, 0);
  return {
    breaks: breaksGrid,
    grid,
    hourly,
    overall: totalBr ? Math.round((totalImp / totalBr) * 100) / 100 : null,
  };
}
