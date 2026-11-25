// Two real, related features — Cédric, 2026-08-25: "sur la frise
// temporelle, ajoute un selecteur de date pour naviguer plus
// facilement. sur la vue hebdomadaire zjoute un double clic sur
// chaque case, qui positionne alors la frise sur le creneau horaire
// ainsi selectionné." Tested together because the heatmap's own
// double-click genuinely calls into timeline.js's own tlJumpTo — one
// real shared navigation path, not two independent ones that could
// silently drift apart.

import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { TIMELINE_JS } from '../src/frontend/client/timeline.js';
import { WEEK_VIEW_JS } from '../src/frontend/client/week-view.js';
import { HEATMAP_JS } from '../src/frontend/client/heatmap.js';

const elements = {};
function makeEl(id) {
  return elements[id] || (elements[id] = {
    id, innerHTML: '', textContent: '', value: '', disabled: false,
    listeners: {},
    _classes: new Set(),
    classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} },
    addEventListener(evt, fn) { this.listeners[evt] = fn; },
    querySelectorAll: () => [],
    querySelector: () => null,
    scrollIntoView() {},
    dataset: {},
  });
}
function getEl(id) {
  return elements[id] || makeEl(id);
}
const fakeDocument = {
  getElementById: (id) => getEl(id),
  querySelectorAll: () => [],
};

let fetchCalls = [];
const fakeFetch = async (urlStr) => {
  fetchCalls.push(urlStr);
  return { ok: true, json: async () => ({ programs: [] }) };
};

const combined = 'function authHeaders() { return {}; }\n' + UTILS_JS + '\n' + I18N_JS + '\n' + TIMELINE_JS + '\n' + WEEK_VIEW_JS + '\n' + HEATMAP_JS +
  '\nmodule.exports = { initTimeline, tlJumpTo, tlDatetimeLocalValueToUtcMs, renderTimeline, hmRenderGrid: typeof hmRenderGrid !== "undefined" ? hmRenderGrid : null, getTlWindowStart: () => tlWindowStart };';
const fakeLocalStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
const mod = { exports: {} };
const fakeWindow = {};
fn(mod, fakeDocument, fakeWindow, fakeLocalStorage, fakeFetch);
const { initTimeline, tlJumpTo, tlDatetimeLocalValueToUtcMs, renderTimeline, hmRenderGrid, getTlWindowStart } = mod.exports;

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// =======================================================================
// The Timeline's own date/time jump selector
// =======================================================================
{
  const cardHtml = renderTimeline([], 'chan1');
  check('renderTimeline includes a real datetime-local input to jump to a moment, not just prev/next/today', cardHtml.includes('id="timelineDateJump"') && cardHtml.includes('type="datetime-local"'));
}

{
  // The exact conversion this whole feature depends on: a
  // datetime-local value must be read as literal UTC, never
  // reinterpreted through the browser's own local timezone — this
  // app's timeline reasons in UTC everywhere else already.
  const ms = tlDatetimeLocalValueToUtcMs('2026-08-25T14:30');
  const d = new Date(ms);
  check('a datetime-local value is read as literal UTC (14:30 stays 14:30 UTC, never shifted by a local timezone)', d.getUTCFullYear() === 2026 && d.getUTCMonth() === 7 && d.getUTCDate() === 25 && d.getUTCHours() === 14 && d.getUTCMinutes() === 30);
}

{
  await initTimeline([], 'chan1', []);
  fetchCalls = [];
  await tlJumpTo(tlDatetimeLocalValueToUtcMs('2026-08-25T14:30'));
  check('tlJumpTo genuinely moves the real window to the chosen moment, snapped to the hour (same convention as tlToday/tlShift)', getTlWindowStart() === Date.UTC(2026, 7, 25, 14, 0, 0));

  // A jump far outside any range that could plausibly already be
  // covered (whatever tlLoadedStart/tlLoadedEnd happened to become
  // from the earlier jump) must genuinely trigger a real fetch for
  // the new range — the D1-backed history extension this whole
  // feature depends on, not just a visual window move with stale or
  // missing data behind it.
  fetchCalls = [];
  await tlJumpTo(tlDatetimeLocalValueToUtcMs('2020-01-01T00:00'));
  check('a jump far outside any already-covered range genuinely fetches the real new range via the shared D1-backed history path', fetchCalls.some((u) => u.startsWith('/channel-history')));
}

{
  // The real change handler on the input itself — not just tlJumpTo
  // in isolation. Same fire-and-forget pattern this app already uses
  // for timelinePrevBtn/timelineNextBtn/timelineTodayBtn (the handler
  // itself is a plain arrow function, never awaited by
  // addEventListener) — a real microtask tick lets tlJumpTo's own
  // internal promise settle before asserting its effect.
  await initTimeline([], 'chan1', []);
  const input = getEl('timelineDateJump');
  input.value = '2026-08-20T08:00';
  input.listeners.change();
  await new Promise((r) => setTimeout(r, 0));
  check('changing the real date/time input genuinely moves the timeline window', getTlWindowStart() === Date.UTC(2026, 7, 20, 8, 0, 0));
}

{
  await initTimeline([], 'chan1', []);
  const input = getEl('timelineDateJump');
  input.value = '';
  const before = getTlWindowStart();
  await input.listeners.change();
  check('an empty date/time value is a safe no-op, never throws or jumps to an invalid date', getTlWindowStart() === before);
}

// =======================================================================
// The Heatmap's own double-click-to-jump
// =======================================================================
{
  check('hmRenderGrid is genuinely exported from the real bundle for this test to exercise it directly', typeof hmRenderGrid === 'function');
}

{
  await initTimeline([], 'chan1', []);
  getEl('hmWeekStart').value = '2026-08-24'; // a real Monday
  getEl('hmDetail');
  getEl('hmGrid');
  getEl('hmHint');
  getEl('timelineRuler'); // present, for the real scrollIntoView call to find

  const heatmap = {
    days: ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'],
    density: Array.from({ length: 7 }, () => Array(24).fill(50)),
    freshness: Array.from({ length: 7 }, () => Array(24).fill(50)),
    quality: Array.from({ length: 7 }, () => Array(24).fill(50)),
  };
  hmRenderGrid(heatmap, 'density');

  const cells = [];
  getEl('hmGrid').innerHTML.replace(/data-day="(\d+)" data-hour="(\d+)"/g, (m, d, h) => { cells.push([Number(d), Number(h)]); return m; });
  check('the real weekly grid genuinely renders all 7\u00d724 real cells with their day/hour', cells.length === 168);

  // Simulate a real double-click on Wednesday (day index 2, Monday=0)
  // at 14h — reconstitute the fake cell the same way hmRenderGrid's
  // own querySelectorAll('.hm-cell') would find it.
  const fakeCell = { dataset: { day: '2', hour: '14' }, addEventListener(evt, cb) { this['_' + evt] = cb; } };
  const originalQSA = getEl('hmGrid').querySelectorAll;
  getEl('hmGrid').querySelectorAll = () => [fakeCell];
  hmRenderGrid(heatmap, 'density');
  getEl('hmGrid').querySelectorAll = originalQSA;

  fetchCalls = [];
  await fakeCell._dblclick();
  await new Promise((r) => setTimeout(r, 0));
  check('a real double-click on a Wednesday 14h cell genuinely jumps the timeline to that exact real UTC moment (Monday 2026-08-24 + 2 days = Wednesday 2026-08-26, 14h)', getTlWindowStart() === Date.UTC(2026, 7, 26, 14, 0, 0));
}

{
  // The existing single-click behavior (shows detail text) must
  // remain completely unaffected by adding the double-click handler
  // alongside it.
  await initTimeline([], 'chan1', []);
  getEl('hmWeekStart').value = '2026-08-24';
  const heatmap = {
    days: ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'],
    density: Array.from({ length: 7 }, () => Array(24).fill(77)),
    freshness: Array.from({ length: 7 }, () => Array(24).fill(50)),
    quality: Array.from({ length: 7 }, () => Array(24).fill(50)),
  };
  const fakeCell = { dataset: { day: '0', hour: '9' }, addEventListener(evt, cb) { this['_' + evt] = cb; } };
  getEl('hmGrid').querySelectorAll = () => [fakeCell];
  hmRenderGrid(heatmap, 'density');

  fakeCell._click();
  check('the pre-existing single-click detail text still works, completely unaffected by the new double-click handler added alongside it', getEl('hmDetail').textContent.includes('77%'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
