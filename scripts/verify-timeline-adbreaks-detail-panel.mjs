// Cedric's follow-up on the Timeline ad-break overlay: clicking a
// programme block should also list, inside its detail panel, the ad
// breaks that fall within that programme's own airtime window - with
// their time. Matched from tlAdBreaks (the same array already feeding
// the overlay markers) by whether each break's START time falls
// within the clicked programme's [start, end) window.

import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { TIMELINE_JS } from '../src/frontend/client/timeline.js';
import { WEEK_VIEW_JS } from '../src/frontend/client/week-view.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' - ' + label);
  if (!cond) failures++;
}

const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', disabled: false, listeners: {}, _classes: new Set() };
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
const fakeDocument = { getElementById: (id) => getEl(id), querySelectorAll: () => [] };

// Three breaks: two fall INSIDE the programme's own window (10:00-10:30),
// one falls clearly OUTSIDE it (11:00) - the outside one must never
// appear in that programme's own detail panel.
const breaksDb = [
  { date: '2026-08-15', break_start: '2026-08-15T10:05:00.000Z', break_duration_s: 30, avails_number: 2 },
  { date: '2026-08-15', break_start: '2026-08-15T10:20:00.000Z', break_duration_s: 0, avails_number: 1 }, // no usable duration
  { date: '2026-08-15', break_start: '2026-08-15T11:00:00.000Z', break_duration_s: 45, avails_number: 3 }, // outside the programme
];

const fakeFetch = async (urlStr) => {
  const u = new URL('http://x' + urlStr);
  const since = Date.parse(u.searchParams.get('since'));
  const until = Date.parse(u.searchParams.get('until'));
  if (urlStr.startsWith('/channel-ad-load-breaks')) {
    const breaks = breaksDb.filter((b) => {
      const t = Date.parse(b.break_start);
      return t >= since && t < until;
    });
    return { ok: true, json: async () => ({ breaks }) };
  }
  return { ok: true, json: async () => ({ programs: [] }) };
};

const stateStub = `
function authHeaders() { return { 'Authorization': 'Bearer test' }; }
`;

const combined = UTILS_JS + '\n' + I18N_JS + '\n' + stateStub + '\n' + TIMELINE_JS + '\n' + WEEK_VIEW_JS +
  '\nmodule.exports = { renderTimeline, initTimeline };';
const fakeLocalStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
const mod = { exports: {} };
const fakeWindow = {};
fn(mod, fakeDocument, fakeWindow, fakeLocalStorage, fakeFetch);
const { renderTimeline, initTimeline } = mod.exports;

renderTimeline([], 'chan-abc'); // populates the elements the real markup would define, same as production flow

await initTimeline(
  [{ title: 'Programme A', start: '2026-08-15T10:00:00.000Z', end: '2026-08-15T10:30:00.000Z', category: [], image_url: null, subtitle: null }],
  'chan-abc',
  []
);
// tlFetchAndRenderAdBreaks is fire-and-forget - give it a tick to land.
await new Promise((r) => setTimeout(r, 0));

const fakeBlockEl = finalizeEl(rawMakeEl('__fakeBlock'));
fakeWindow.tlShowDetails(fakeBlockEl, 0);
const detailsHtml = getEl('timelineDetails').innerHTML;

check('the detail panel shows the ad breaks section with the right count (2, not 3 - the outside one is excluded)', detailsHtml.includes('Coupures publicitaires (2)'));
check('a break inside the programme window shows its time (HH:MM)', detailsHtml.includes('10:05'));
check('a break inside the window shows its real duration in seconds', detailsHtml.includes('30s'));
check('a break inside the window shows its avails count', detailsHtml.includes('2 avails'));
check('a break with no usable duration shows "dur\u00e9e inconnue" rather than "0s" or blank', detailsHtml.includes('10:20') && detailsHtml.includes('dur\u00e9e inconnue'));
check('the break OUTSIDE the programme window (11:00) never appears in this programme\u2019s own panel', !detailsHtml.includes('11:00'));

// A programme with zero matching breaks must not render the section at all.
{
  await initTimeline(
    [{ title: 'Programme B (aucune coupure)', start: '2026-08-15T14:00:00.000Z', end: '2026-08-15T14:30:00.000Z', category: [], image_url: null, subtitle: null }],
    'chan-abc',
    []
  );
  await new Promise((r) => setTimeout(r, 0));
  fakeWindow.tlShowDetails(finalizeEl(rawMakeEl('__fakeBlock2')), 0);
  const noBreaksHtml = getEl('timelineDetails').innerHTML;
  check('a programme with zero matching ad breaks shows no "Coupures publicitaires" section at all', !noBreaksHtml.includes('Coupures publicitaires'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
