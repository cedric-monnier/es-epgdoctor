// The Monétisation tab's hourly SSAI heatmap card (client/monetization-view.js)
// — Cédric, 2026-09-25, right after the Broadpeak SSAI integration
// shipped: "on a un selecteur qui propose de voir soit l'insertion,
// soit l'impression. Ca serait mieux que chaque case affiche cela sous
// la forme d'un carré coupé en deux selon la diagonale: partie haute
// colorée par insertion, la partie basse par impression. un clic sur
// ce carré donne en details les chiffres insertions, impressions, et
// le ratio donc de render rate." This locks in that exact spec: the
// single-metric <select> is genuinely gone, every cell renders BOTH
// metrics at once as two diagonal triangles (top = insertions, bottom
// = impressions, split via the same .hm-cell-split/.hm-cell-tri-top/
// .hm-cell-tri-bottom classes styles.js defines), and a click reveals
// insertions, impressions, and the computed render rate — including
// the real "0 insertions" case where a rate genuinely can't be
// computed, never a fake 0% or a NaN.
//
// Same hand-rolled fake-DOM + `new Function` sandbox technique as
// verify-monetization-revenue-calendar-client.mjs (this file's own
// sibling test for the daily revenue calendar) — no jsdom, the REAL
// client source is executed, not a reimplementation of its logic.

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
  return { id, innerHTML: '', textContent: '', disabled: false, value: '', listeners: {}, _classes: new Set(), dataset: {}, style: {} };
}
function finalizeEl(el) {
  el.classList = {
    add: (c) => el._classes.add(c),
    remove: (c) => el._classes.delete(c),
    contains: (c) => el._classes.has(c),
  };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  return el;
}
function getEl(id) {
  if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id));
  return elements[id];
}

// A minimal but real-enough fake DOM: querySelectorAll('.hm-cell') has
// to actually parse the innerHTML ssaiHmRenderGrid sets on #ssaiHmGrid
// and produce clickable fake elements, since the real function wires
// click listeners onto the query result — same technique as
// verify-monetization-revenue-calendar-client.mjs's makeGridEl.
function makeGridEl() {
  const el = rawMakeEl('ssaiHmGrid');
  finalizeEl(el);
  const cellCache = new Map();
  el.querySelectorAll = (selector) => {
    if (selector !== '.hm-cell') return [];
    const matches = [...el.innerHTML.matchAll(/<button type="button" class="hm-cell hm-cell-split"[^>]*data-day="([^"]*)"[^>]*data-hour="([^"]*)"/g)];
    return matches.map((m) => {
      const key = m[1] + '-' + m[2];
      if (!cellCache.has(key)) {
        const cellEl = finalizeEl(rawMakeEl('cell-' + key));
        cellEl.dataset = { day: m[1], hour: m[2] };
        cellCache.set(key, cellEl);
      }
      return cellCache.get(key);
    });
  };
  return el;
}
elements['ssaiHmGrid'] = makeGridEl();

const fakeDocument = { getElementById: (id) => getEl(id), querySelectorAll: () => [] };

const stubs = `
function esc(s) { return String(s ?? ''); }
function infoIcon() { return ''; }
function authHeaders() { return { Authorization: 'Bearer test' }; }
const HM_RAMPS = { ssai: ['#E6FBF6', '#B8F0E2', '#7FE0C8', '#3FC4A6', '#1F9A82', '#106E5B', '#083F35'] };
`;

const combined = stubs + '\n' + UTILS_JS + '\n' + I18N_JS + '\n' + MONETIZATION_VIEW_JS +
  '\nmodule.exports = { ssaiHeatmapCardHtml, ssaiHmRenderGrid, ssaiHmColorFor, ssaiHmRenderRatePct, setLocale };';
const fn = new Function('module', 'document', 'localStorage', combined);
const mod = { exports: {} };
fn(mod, fakeDocument, { getItem: () => null, setItem() {} });
const { ssaiHeatmapCardHtml, ssaiHmRenderGrid, ssaiHmColorFor, ssaiHmRenderRatePct } = mod.exports;

// =======================================================================
// Card markup — the single-metric <select> is genuinely gone.
// =======================================================================
{
  const html = ssaiHeatmapCardHtml();
  check('no metric <select> in the markup — both metrics always show now', !html.includes('ssaiHmMetricSelect'));
  // Cédric, 2026-09-25, right after shipping the diagonal-split cells:
  // "chaque chaine avec BPK est donc distribuable sur plusieurs
  // plateformes" — a DIFFERENT select was added for that (which
  // platform's Broadpeak activity to show), starting hidden since most
  // channels have 0 or 1 configured platform and never need it at all.
  check('a platform <select> exists but starts hidden (shown only once a channel has >1 configured platform)', html.includes('id="ssaiHmPlatformSelect"') && /id="ssaiHmPlatformSelect"[^>]*class="hidden"/.test(html));
  check('still has the week navigator (prev/today/next) — only the metric toggle was removed', html.includes('ssaiHmPrevWeekBtn') && html.includes('ssaiHmTodayBtn') && html.includes('ssaiHmNextWeekBtn'));
  check('reuses the real .hm-grid-wrap/.hm-detail classes', html.includes('hm-grid-wrap') && html.includes('hm-detail'));
  const opens = (html.match(/<div/g) || []).length;
  const closes = (html.match(/<\/div>/g) || []).length;
  check('every <div> opened in this widget’s markup is properly closed', opens === closes && opens > 0);
}

// =======================================================================
// ssaiHmRenderRatePct — the render-rate math itself, isolated.
// =======================================================================
{
  check('a normal case computes a real percentage', ssaiHmRenderRatePct(100, 92) === 92);
  check('impressions can genuinely exceed insertions (real data quirk) — reported honestly, not capped', ssaiHmRenderRatePct(10, 12) === 120);
  check('0 insertions -> null (not computable), never a fake 0% or NaN', ssaiHmRenderRatePct(0, 0) === null);
  check('a null insertions value -> null', ssaiHmRenderRatePct(null, 5) === null);
  check('a null impressions value -> null', ssaiHmRenderRatePct(5, null) === null);
}

// =======================================================================
// ssaiHmColorFor — unaffected by this change, still one shared ramp.
// =======================================================================
{
  check('null -> the shared "no data" color, same as every other heatmap', ssaiHmColorFor(null, { min: 1, max: 100 }) === 'var(--line)');
  check('the max real value hits the deepest ramp shade', ssaiHmColorFor(100, { min: 1, max: 100 }) === '#083F35');
  check('0 reel = teinte la plus pale, une petite valeur non nulle en a une autre', ssaiHmColorFor(0, { min: 14, max: 3000 }) === '#E6FBF6' && ssaiHmColorFor(14, { min: 14, max: 3000 }) !== '#E6FBF6');
  check('un pic ne confond pas 14, 198 et 3000', new Set([14, 198, 3000].map((v) => ssaiHmColorFor(v, { min: 14, max: 3000 }))).size === 3);
  check('a zero max (no real data at all yet) never divides by zero', ssaiHmColorFor(0, { min: 0, max: 0 }) === '#E6FBF6');
}

// =======================================================================
// ssaiHmRenderGrid — the actual split-cell rendering + click detail.
// =======================================================================
{
  const days = ['Lun 24 août', 'Mar 25 août', 'Mer 26 août', 'Jeu 27 août', 'Ven 28 août', 'Sam 29 août', 'Dim 30 août'];
  const insertions = Array.from({ length: 7 }, () => new Array(24).fill(null));
  const impressions = Array.from({ length: 7 }, () => new Array(24).fill(null));
  // A real drop-off hour: 100 insertions, only 80 impressions rendered.
  insertions[0][10] = 100;
  impressions[0][10] = 80;
  // A real zero-insertions hour — render rate must be "not computable", never 0%.
  insertions[0][11] = 0;
  impressions[0][11] = 0;
  // An hour Broadpeak never returned a point for at all (both null) — stays null, not a fake 0.
  const heatmap = { days, insertions, impressions };

  ssaiHmRenderGrid(heatmap);
  const gridHtml = elements['ssaiHmGrid'].innerHTML;

  check('renders 168 real split cells (7 days × 24 hours)', (gridHtml.match(/class="hm-cell hm-cell-split"/g) || []).length === 168);
  check('every cell carries exactly two triangle spans (top = insertions, bottom = impressions)', (gridHtml.match(/hm-cell-tri-top/g) || []).length === 168 && (gridHtml.match(/hm-cell-tri-bottom/g) || []).length === 168);

  // Pull out the one real-data cell's own markup segment to check its
  // two triangle colors independently, not just that spans exist.
  const cellStart = gridHtml.indexOf('data-day="0" data-hour="10"');
  const cellSegment = gridHtml.slice(cellStart, gridHtml.indexOf('</button>', cellStart));
  check('the drop-off cell’s top triangle (insertions=100, the real max) is the deepest ramp shade', cellSegment.includes('hm-cell-tri-top" style="background:#083F35"'));
  check('the drop-off cell’s bottom triangle (impressions=80, lighter than the max) uses a real, less-deep shade', cellSegment.includes('hm-cell-tri-bottom" style="background:') && !cellSegment.includes('hm-cell-tri-bottom" style="background:#083F35"'));

  const cells = elements['ssaiHmGrid'].querySelectorAll('.hm-cell');
  check('168 distinct cells were genuinely parsed back out of the real markup', cells.length === 168);

  const dropoffCell = cells.find((c) => c.dataset.day === '0' && c.dataset.hour === '10');
  dropoffCell.listeners.click();
  const detail = elements['ssaiHmDetail'].textContent;
  check('clicking the drop-off cell shows real insertions AND impressions together', detail.includes('100') && detail.includes('Insertions') && detail.includes('80') && detail.includes('Impressions'));
  check('and the real computed render rate (80/100 = 80.0%), not just the two raw counts', detail.includes('80.0%'));

  const zeroInsCell = cells.find((c) => c.dataset.day === '0' && c.dataset.hour === '11');
  zeroInsCell.listeners.click();
  const zeroDetail = elements['ssaiHmDetail'].textContent;
  check('0 insertions -> the detail says the render rate genuinely can’t be computed, never a fake 0%/NaN', !zeroDetail.includes('NaN') && !zeroDetail.includes('%') || zeroDetail.toLowerCase().includes('non calculable'));

  const emptyCell = cells.find((c) => c.dataset.day === '0' && c.dataset.hour === '0');
  emptyCell.listeners.click();
  const emptyDetail = elements['ssaiHmDetail'].textContent;
  check('an hour with no Broadpeak point at all shows "no data" for both metrics, not a fake 0', (emptyDetail.match(/aucune donn/gi) || []).length >= 2);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
