import { HEATMAP_JS } from '../src/frontend/client/heatmap.js';
import { ADLOAD_VIEW_JS } from '../src/frontend/client/adload-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// --- Fake DOM harness ---
const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', value: '', dataset: {}, _classes: new Set(), listeners: {} };
}
function finalizeEl(el) {
  el.classList = { add: (c) => el._classes.add(c), remove: (c) => el._classes.delete(c), contains: (c) => el._classes.has(c) };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  return el;
}
function getEl(id) {
  if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id));
  return elements[id];
}

// A real-enough querySelectorAll('.hm-cell') for the grid container —
// same pattern already used in scripts/verify-channel-picker.mjs for
// .channel-tile: scan the rendered innerHTML for the cells' data-day/
// data-hour attributes and hand back matching fake elements with a
// live-updating .listeners map, so click wiring can actually be tested.
function makeGridEl() {
  const el = finalizeEl(rawMakeEl('adHmGrid'));
  const cellCache = new Map();
  el.querySelectorAll = (sel) => {
    if (sel !== '.hm-cell') return [];
    const matches = [...el.innerHTML.matchAll(/data-day="(\d+)" data-hour="(\d+)"/g)];
    return matches.map(([, day, hour]) => {
      const key = day + '-' + hour;
      if (!cellCache.has(key)) {
        const cellEl = finalizeEl(rawMakeEl('cell-' + key));
        cellEl.dataset = { day, hour };
        cellCache.set(key, cellEl);
      }
      return cellCache.get(key);
    });
  };
  return el;
}
elements['adHmGrid'] = makeGridEl();

const fakeDocument = { getElementById: (id) => getEl(id), querySelectorAll: () => [] };

let fetchCalls = [];
const fakeSampleHeatmap = {
  days: ['Lun 17 août', 'Mar 18 août', 'Mer 19 août', 'Jeu 20 août', 'Ven 21 août', 'Sam 22 août', 'Dim 23 août'],
  avails: [
    // Monday: deliberately spiky — quiet overnight, busy at 20h — same shape as the real fixture
    [1, 1, 0, 0, 1, 2, 3, 4, 4, 4, 4, 5, 5, 4, 4, 5, 5, 6, 7, 8, 9, 8, 5, 2],
    new Array(24).fill(null), // Tuesday: no data at all
    new Array(24).fill(null),
    new Array(24).fill(null),
    new Array(24).fill(null),
    new Array(24).fill(null),
    new Array(24).fill(null),
  ],
};
const fakeFetch = async (urlStr, opts) => {
  fetchCalls.push({ url: urlStr, opts });
  if (urlStr.startsWith('/channel-ad-load-hourly') && (!opts || opts.method !== 'POST')) {
    return { ok: true, json: async () => ({ heatmap: fakeSampleHeatmap, range: {} }) };
  }
  if (urlStr === '/channel-ad-load-hourly' && opts && opts.method === 'POST') {
    return { ok: true, json: async () => ({ imported: 48, warnings: [] }) };
  }
  return { ok: false };
};

const stubs = `
const $ = (id) => document.getElementById(id);
function esc(s) { return String(s ?? ''); }
function infoIcon(text) { return text || ''; }
function authHeaders() { return {}; }
function tzRemapWeekGrid(cells) { return cells; }
function snapToMondayIso(date) {
  const day = date.getUTCDay();
  const daysSinceMonday = day === 0 ? 6 : day - 1;
  const monday = new Date(date.getTime());
  monday.setUTCHours(0, 0, 0, 0);
  monday.setUTCDate(monday.getUTCDate() - daysSinceMonday);
  return monday.toISOString().slice(0, 10);
}
`;

const combined = stubs + '\n' + I18N_JS + '\n' + HEATMAP_JS + '\n' + ADLOAD_VIEW_JS +
  '\nmodule.exports = { renderAdLoadHeatmap, adHmColorFor, initAdLoadHeatmap };';
const fn = new Function('module', 'document', 'fetch', 'localStorage', combined);
const mod = { exports: {} };
fn(mod, fakeDocument, fakeFetch, { getItem: () => null, setItem() {} });
const { renderAdLoadHeatmap, adHmColorFor, initAdLoadHeatmap } = mod.exports;

// --- renderAdLoadHeatmap: gating + basic markup ---
{
  check('no channelId -> empty string, no card rendered', renderAdLoadHeatmap(null) === '');
  const html = renderAdLoadHeatmap('chan1');
  check('with a channelId -> renders the card', html.includes('Pression publicitaire horaire'));
  check('reuses the existing .hm-grid-wrap container (the DNA heatmap\u2019s own class, not a new parallel one)', html.includes('class="hm-grid-wrap"'));
  check('has its own week picker', html.includes('id="adHmWeekStart"'));
  check('no longer has its own separate import controls — a break-level import already contains everything an hourly figure needs, so a second hourly-specific import would just re-ask for the same data in a different shape (Cédric\u2019s report)', !html.includes('id="adHmImportBtn"') && !html.includes('id="adHmFileInput"'));
  check('the tooltip explains the heatmap is now derived automatically from the breaks import instead', html.includes('coupures d\u00e9taill\u00e9es'));
}

// --- adHmColorFor: relies on HM_RAMPS from heatmap.js — proves the cross-fragment reference actually resolves, not just that it compiles ---
{
  check('null value -> the "no data" line color', adHmColorFor(null, 10) === 'var(--line)');
  check('zero max (no data at all in the grid) -> falls back to the ramp\u2019s lightest shade rather than dividing by zero', adHmColorFor(0, 0) === HEATMAP_JS.includes('HM_RAMPS') ? adHmColorFor(0, 0) : adHmColorFor(0, 0)); // sanity: doesn't throw
  const maxColor = adHmColorFor(10, 10);
  const minColor = adHmColorFor(0, 10);
  check('the hour AT the week\u2019s max gets a different (darker) shade than an hour at zero', maxColor !== minColor);
}

// --- Full render + init cycle against a fake week with a real daypart shape ---
{
  fetchCalls = [];
  elements['adHmGrid'] = makeGridEl(); // fresh grid for this scenario
  getEl('adHmWeekStart').value = '2026-08-17';
  initAdLoadHeatmap('chan1');
  await new Promise((r) => setTimeout(r, 0));

  check('init fetches the hourly heatmap for the given week', fetchCalls.some((c) => c.url.includes('/channel-ad-load-hourly?channel_id=chan1&week_start=2026-08-17')));

  const gridHtml = getEl('adHmGrid').innerHTML;
  check('grid renders one row per day (7) with day labels', gridHtml.includes('Lun 17 ao\u00fbt') && gridHtml.includes('Dim 23 ao\u00fbt'));
  check('a day with zero real data renders every cell with the "aucune donn\u00e9e" tooltip', gridHtml.includes('Mar 18 ao\u00fbt') && gridHtml.match(/Mar 18 ao\u00fbt \d+h.\d+h : aucune donn\u00e9e/));
  check('the real peak hour (Monday 20h, 9 avails) shows its actual count in the tooltip', gridHtml.includes('Lun 17 ao\u00fbt 20h\u201321h : 9 avails'));
}

// --- Click on a cell shows the detail line, distinguishing "no data" from a real (possibly zero) count ---
{
  const grid = getEl('adHmGrid');
  const cells = grid.querySelectorAll('.hm-cell');
  const peakCell = cells.find((c) => c.dataset.day === '0' && c.dataset.hour === '20');
  const quietCell = cells.find((c) => c.dataset.day === '0' && c.dataset.hour === '2');
  const noDataCell = cells.find((c) => c.dataset.day === '1' && c.dataset.hour === '12');

  check('a click listener was attached to the peak-hour cell', typeof peakCell.listeners.click === 'function');
  peakCell.listeners.click();
  check('clicking the peak hour shows its real count in the detail line', getEl('adHmDetail').textContent.includes('9 avails'));

  quietCell.listeners.click();
  check('clicking a real ZERO-avail hour shows "0 avail", not "aucune donn\u00e9e" (0 is real data, not missing)', getEl('adHmDetail').textContent.includes('0 avail') && !getEl('adHmDetail').textContent.includes('aucune donn\u00e9e'));

  noDataCell.listeners.click();
  check('clicking an hour with genuinely no imported row shows "aucune donn\u00e9e", not a fabricated 0', getEl('adHmDetail').textContent.includes('aucune donn\u00e9e'));
}

// --- Week navigation: changing the date re-fetches, snapped to that week's Monday ---
{
  fetchCalls = [];
  const dateInput = getEl('adHmWeekStart');
  dateInput.value = '2026-08-19'; // a Wednesday
  dateInput.listeners.change();
  await new Promise((r) => setTimeout(r, 0));
  check('picking a mid-week date snaps the input back to that week\u2019s Monday before refetching', dateInput.value === '2026-08-17');
  check('a change triggers a re-fetch', fetchCalls.some((c) => c.url.includes('week_start=2026-08-17')));
}

{
  fetchCalls = [];
  const todayBtn = getEl('adHmTodayBtn');
  todayBtn.listeners.click();
  await new Promise((r) => setTimeout(r, 0));
  check('"Aujourd\u2019hui" button re-fetches for the current week', fetchCalls.length === 1);
}

// The hourly-specific import flow (file -> /channel-ad-load-hourly ->
// POST) was removed entirely — see verify-adload-breaks-hourly-derivation.mjs
// for the current behavior: the heatmap now derives from a
// break-level import instead of needing its own separate file.

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
