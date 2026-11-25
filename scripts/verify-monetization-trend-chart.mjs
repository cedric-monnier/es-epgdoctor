// monetizationTrendChart / monetizationTrendTooltipHtml / initMonetizationTrendHover
// (client/monetization-view.js) — Cédric, 2026-09-25: "Les dates
// affcihées sur le hover dans le graph ne suivant pas la bonne langue.
// ajoute au passge le jour (lundi, mardi...) devant la date." Before this
// fix both the axis labels and the hover tooltip used the raw,
// unformatted ISO date string (e.g. "2026-08-20") — never localized at
// all, and with no weekday name anywhere. This test pins:
//   - the axis start/end labels now go through formatLocalizedShortDate
//     (locale-correct day/month order, no weekday — same convention as
//     adLoadTrendChart's own axis labels)
//   - the hover tooltip now goes through formatLocalizedDateWithWeekday
//     (locale-correct order AND the full weekday name, since the user
//     asked for the weekday specifically "sur le hover dans le graph")
//   - both flip correctly between French and English

import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { MONETIZATION_VIEW_JS } from '../src/frontend/client/monetization-view.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', style: {}, _classes: new Set(), listeners: {}, dataset: {} };
}
function finalizeEl(el) {
  el.classList = { add: (c) => el._classes.add(c), remove: (c) => el._classes.delete(c), contains: (c) => el._classes.has(c) };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  el.getBoundingClientRect = () => ({ left: 100, top: 200, width: 600, height: 140 });
  return el;
}
function getEl(id) {
  if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id));
  return elements[id];
}

// One fake hit-circle per series point — real render sets
// data-idx="<i>" on a <circle>, read back here as .dataset.idx (same
// property initMonetizationTrendHover actually reads, unlike Ad Load's
// own getAttribute-based version).
function makeFakeHitCircles(count) {
  const circles = [];
  for (let i = 0; i < count; i++) {
    const el = finalizeEl(rawMakeEl('hit-' + i));
    el.dataset = { idx: String(i) };
    circles.push(el);
  }
  return circles;
}

const stubs = `
function esc(s) { return String(s ?? ''); }
function infoIcon() { return ''; }
function kpiCard() { return ''; }
function authHeaders() { return { Authorization: 'Bearer test' }; }
const HM_RAMPS = { revenue: ['#FEF6DC', '#FCE8AE', '#FAD877', '#F5C242', '#D9A017', '#A8790E', '#6E4E08'] };
`;
const combined = stubs + '\n' + UTILS_JS + '\n' + I18N_JS + '\n' + MONETIZATION_VIEW_JS +
  '\nmodule.exports = { monetizationTrendChart, monetizationTrendTooltipHtml, initMonetizationTrendHover, setLocale };';

function load(doc) {
  const fn = new Function('module', 'document', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, doc || { getElementById: () => null, querySelectorAll: () => [] }, { getItem: () => null, setItem() {} });
  return mod.exports;
}

const series = [
  { date: '2026-08-24', net_revenue: 1.5 },  // Monday
  { date: '2026-08-26', net_revenue: 3.0 },
  { date: '2026-08-31', net_revenue: 9.0 },  // Monday (peak)
];

// =======================================================================
// monetizationTrendChart — axis labels: locale-correct, no weekday
// =======================================================================
{
  const { monetizationTrendChart } = load();
  const chart = monetizationTrendChart(series, '€');
  check('chart renders for a real 3-point series', chart.length > 0);
  check('French: start label is locale-correct day/month (24/08), not the raw ISO string', chart.includes('24/08') && !chart.includes('2026-08-24'));
  check('French: end label is locale-correct day/month (31/08)', chart.includes('31/08'));
  check('axis labels carry no weekday name (compact axis convention, same as adLoadTrendChart)', !chart.includes('lundi'));
}

{
  const { monetizationTrendChart, setLocale } = load();
  setLocale('en');
  const chart = monetizationTrendChart(series, '€');
  check('English: start/end labels flip to month/day order (08/24, 08/31)', chart.includes('08/24') && chart.includes('08/31'));
  setLocale('fr');
}

{
  const { monetizationTrendChart } = load();
  check('empty series -> empty string, no throw', monetizationTrendChart([], '€') === '');
  check('single-point series -> empty string (need at least 2 points for a line)', monetizationTrendChart([{ date: '2026-08-24', net_revenue: 1 }], '€') === '');
}

// =======================================================================
// monetizationTrendTooltipHtml — hover tooltip: locale-correct AND weekday
// =======================================================================
{
  const { monetizationTrendTooltipHtml } = load();
  const html = monetizationTrendTooltipHtml(series[2], '€'); // 2026-08-31, a real Monday
  check('French: tooltip date is locale-correct (31/08/2026), not the raw ISO string', html.includes('31/08/2026') && !html.includes('2026-08-31'));
  check('French: tooltip date leads with the lowercase weekday name and no comma (lundi 31/08/2026)', html.includes('lundi 31/08/2026'));
  check('tooltip still shows the net revenue with its real currency symbol', html.includes('9.00') && html.includes('€'));
}

{
  const { monetizationTrendTooltipHtml, setLocale } = load();
  setLocale('en');
  const html = monetizationTrendTooltipHtml(series[2], '€');
  check('English: tooltip date leads with the capitalized weekday name and a comma (Monday, 08/31/2026)', html.includes('Monday, 08/31/2026'));
  setLocale('fr');
}

// =======================================================================
// initMonetizationTrendHover — wiring: hover shows the (localized,
// weekday-prefixed) tooltip content, positioned from the mouse event
// =======================================================================
{
  const hitCircles = makeFakeHitCircles(series.length);
  const container = getEl('monetizationTrendContainer');
  container.querySelectorAll = (sel) => (sel === '.ad-load-trend-hit' ? hitCircles : []);
  const tooltip = getEl('monetizationTrendTooltip');

  const { initMonetizationTrendHover } = load({ getElementById: (id) => getEl(id), querySelectorAll: () => [] });
  initMonetizationTrendHover(series, '€');

  const targetCircle = hitCircles[2]; // 2026-08-31, peak day
  check('a mousemove listener was attached to each hit-circle', typeof targetCircle.listeners.mousemove === 'function');
  check('a mouseleave listener was attached too', typeof targetCircle.listeners.mouseleave === 'function');

  targetCircle.listeners.mousemove({ clientX: 250, clientY: 260 });
  check('hover: tooltip becomes visible (hidden class removed)', tooltip._classes.has('hidden') === false);
  check('hover: tooltip content matches the hovered point, localized with weekday (lundi 31/08/2026)', tooltip.innerHTML.includes('lundi 31/08/2026') && tooltip.innerHTML.includes('9.00'));
  // container rect stubbed at {left:100, top:200}; event at {clientX:250, clientY:260} -> tooltip at (250-100+10, 260-200+10) = (160, 70)
  check('hover: tooltip positioned relative to the container using the real mouse event coordinates', tooltip.style.left === '160px' && tooltip.style.top === '70px');

  targetCircle.listeners.mouseleave();
  check('mouseleave: tooltip hidden again', tooltip._classes.has('hidden') === true);
}

{
  // Missing container/tooltip elements (e.g. chart never rendered) -> no throw, quiet no-op.
  const { initMonetizationTrendHover } = load();
  let threw = false;
  try {
    initMonetizationTrendHover(series, '€');
  } catch {
    threw = true;
  }
  check('initMonetizationTrendHover with no rendered chart -> no throw', !threw);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
