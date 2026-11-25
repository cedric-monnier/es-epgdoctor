import { readFileSync } from 'fs';
import { parseAdLoadCsv, computeAdLoadStats } from '../src/lib/adload.js';
import { ADLOAD_VIEW_JS } from '../src/frontend/client/adload-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const csv = readFileSync(new URL('../fixtures/ad-load-scte-sample.csv', import.meta.url), 'utf8');
const { rows } = parseAdLoadCsv(csv);
const realStats = computeAdLoadStats(rows);

// --- Fake DOM harness ---
const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', style: {}, _classes: new Set(), listeners: {} };
}
function finalizeEl(el) {
  el.classList = { add: (c) => el._classes.add(c), remove: (c) => el._classes.delete(c), contains: (c) => el._classes.has(c) };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  el.getBoundingClientRect = () => ({ left: 100, top: 200, width: 600, height: 160 });
  return el;
}
function getEl(id) {
  if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id));
  return elements[id];
}

// The chart's own hit-circles are found via container.querySelectorAll
// inside initAdLoadTrendTooltip — the real container is the actual
// rendered <svg>'s host div, which this fake DOM doesn't parse HTML
// into real nodes for. Instead, this stub hands back one fake
// "hit-circle" element per series entry (matching how many the real
// render would produce), each carrying the right data-idx and its own
// listeners map — good enough to test the wiring and tooltip content
// without a real HTML/SVG parser.
function makeFakeHitCircles(count) {
  const circles = [];
  for (let i = 0; i < count; i++) {
    const el = finalizeEl(rawMakeEl('hit-' + i));
    el.getAttribute = (name) => (name === 'data-idx' ? String(i) : null);
    circles.push(el);
  }
  return circles;
}

const stubs = `
function esc(s) { return String(s ?? ''); }
function infoIcon() { return ''; }
function kpiCard() { return ''; }
`;
const combined = stubs + '\n' + UTILS_JS + '\n' + I18N_JS + '\n' + ADLOAD_VIEW_JS +
  '\nmodule.exports = { adLoadTrendChart, adLoadTooltipHtml, initAdLoadTrendTooltip };';

// =======================================================================
// adLoadTrendChart — per-day x-axis labels
// =======================================================================

{
  const fn = new Function('module', 'document', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, { getElementById: () => null, querySelectorAll: () => [] }, { getItem: () => null, setItem() {} });
  const { adLoadTrendChart } = mod.exports;

  const chart = adLoadTrendChart(realStats.series, realStats.avails_per_day_avg);
  check('chart renders (not empty for a real 22-day series)', chart.length > 0);

  // Every one of the 22 real days should get its own tick label
  // ("un par un", not just start/end) — the real fixture spans exactly
  // 22 days (2026-08-01 through 2026-08-22), well under the 31-point
  // thinning threshold, so every single day-of-month should appear.
  for (const row of rows) {
    const dayOfMonth = row.date.slice(8, 10);
    check('day-of-month label "' + dayOfMonth + '" present in the chart (one tick per day)', chart.includes('>' + dayOfMonth + '</span>'));
  }
}

{
  const fn = new Function('module', 'document', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, { getElementById: () => null, querySelectorAll: () => [] }, { getItem: () => null, setItem() {} });
  const { adLoadTrendChart } = mod.exports;

  // A much longer period (60 days) should thin labels out rather than
  // render 60 overlapping ticks — labelStep = ceil(60/31) = 2, so
  // roughly every other day gets a label, not all 60.
  const longSeries = Array.from({ length: 60 }, (_, i) => ({
    date: '2026-' + String(1 + Math.floor(i / 30)).padStart(2, '0') + '-' + String((i % 30) + 1).padStart(2, '0'),
    avails_number: 100 + i,
    avails_duration_s: 13000,
    avail_minutes_per_hour: 9,
    load_pct: 15,
  }));
  const chart = adLoadTrendChart(longSeries, 120);
  const labelCount = (chart.match(/translateX\(-50%\); font-size:8.5px[^>]*>[^<]+</g) || []).length;
  check('a long (60-day) series thins out labels rather than rendering all 60', labelCount > 0 && labelCount < 60);
}

{
  const fn = new Function('module', 'document', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, { getElementById: () => null, querySelectorAll: () => [] }, { getItem: () => null, setItem() {} });
  const { adLoadTrendChart } = mod.exports;
  check('empty series -> empty string, no throw', adLoadTrendChart([], 100) === '');
  check('single-point series -> empty string (need at least 2 points for a line)', adLoadTrendChart([{ date: '2026-08-01', avails_number: 100 }], 100) === '');
}

// =======================================================================
// adLoadTooltipHtml — the "analysis", pinned against real fixture values
// =======================================================================

{
  const fn = new Function('module', 'document', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, { getElementById: () => null, querySelectorAll: () => [] }, { getItem: () => null, setItem() {} });
  const { adLoadTooltipHtml } = mod.exports;

  // Aug 10 is the real fixture's peak day: 123 avails (vs 113.1 avg) — a clear positive outlier.
  const peakDay = realStats.series.find((s) => s.date === '2026-08-10');
  const peakHtml = adLoadTooltipHtml(peakDay, realStats.avails_per_day_avg);
  // Cédric, 2026-09-25: the tooltip date now goes through
  // formatLocalizedShortDate (utils.js) — French default renders
  // "10/08" (day/month, no year), not the raw ISO string.
  check('tooltip shows the localized date', peakHtml.includes('10/08'));
  check('tooltip shows the raw break count', peakHtml.includes('123 coupures'));
  check('tooltip shows a positive delta vs the period average, correctly signed', peakHtml.includes('+8.8% vs moyenne'));
  check('positive delta uses the "up" styling class', peakHtml.includes('ad-load-trend-tooltip-up'));
  check('tooltip shows that day\u2019s load percentage', peakHtml.includes('Charge : 19.6%'));

  // Aug 21 (index 20, value 103... wait use the real dip day instead) — use the actual lowest day.
  const dipDay = realStats.series.reduce((min, s) => (s.avails_number < min.avails_number ? s : min));
  const dipHtml = adLoadTooltipHtml(dipDay, realStats.avails_per_day_avg);
  check('a below-average day shows a negative, correctly-signed delta', dipHtml.includes('-') && dipHtml.includes('% vs moyenne'));
  check('negative delta uses the "down" styling class', dipHtml.includes('ad-load-trend-tooltip-down'));

  const noAvgHtml = adLoadTooltipHtml(peakDay, null);
  check('no average provided (e.g. a single-point edge case) -> no delta shown, but no throw either', !noAvgHtml.includes('vs moyenne'));
}

// =======================================================================
// initAdLoadTrendTooltip — wiring: hover shows the right content, positioned from the mouse event
// =======================================================================

{
  const hitCircles = makeFakeHitCircles(realStats.series.length);
  const container = getEl('adLoadTrendContainer');
  container.querySelectorAll = (sel) => (sel === '.ad-load-trend-hit' ? hitCircles : []);
  const tooltip = getEl('adLoadTrendTooltip');

  const fn = new Function('module', 'document', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, { getElementById: (id) => getEl(id), querySelectorAll: () => [] }, { getItem: () => null, setItem() {} });
  mod.exports.initAdLoadTrendTooltip(realStats.series, realStats.avails_per_day_avg);

  const targetIdx = realStats.series.findIndex((s) => s.date === '2026-08-10');
  const targetCircle = hitCircles[targetIdx];
  check('a mouseenter listener was attached to each hit-circle', typeof targetCircle.listeners.mouseenter === 'function');
  check('a mouseleave listener was attached too', typeof targetCircle.listeners.mouseleave === 'function');

  targetCircle.listeners.mouseenter({ clientX: 250, clientY: 260 });
  check('hover: tooltip becomes visible (hidden class removed)', tooltip._classes.has('hidden') === false);
  check('hover: tooltip content matches the hovered point (peak day, 123 coupures)', tooltip.innerHTML.includes('123 coupures') && tooltip.innerHTML.includes('10/08'));
  // container rect stubbed at {left:100, top:200}; event at {clientX:250, clientY:260} -> tooltip at (250-100+10, 260-200+10) = (160, 70)
  check('hover: tooltip positioned relative to the container using the real mouse event coordinates', tooltip.style.left === '160px' && tooltip.style.top === '70px');

  targetCircle.listeners.mouseleave();
  check('mouseleave: tooltip hidden again', tooltip._classes.has('hidden') === true);
}

{
  // Missing container/tooltip elements (e.g. chart never rendered) -> no throw, quiet no-op.
  const fn = new Function('module', 'document', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, { getElementById: () => null, querySelectorAll: () => [] }, { getItem: () => null, setItem() {} });
  let threw = false;
  try {
    mod.exports.initAdLoadTrendTooltip(realStats.series, realStats.avails_per_day_avg);
  } catch {
    threw = true;
  }
  check('initAdLoadTrendTooltip with no rendered chart -> no throw', !threw);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
