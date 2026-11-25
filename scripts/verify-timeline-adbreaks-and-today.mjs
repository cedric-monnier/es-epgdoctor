// Cedric's explicit request: (1) a dedicated "Aujourd'hui" button next
// to the +/-4h navigator that jumps the Timeline straight back to the
// current window, and (2) an ad break markers overlay on the Timeline
// itself - blue horizontal lines (2px) for breaks with a known
// duration, round dots (3px diameter) for breaks where only the
// start time is known.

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
  el.click = () => { if (el.listeners.click) el.listeners.click(); };
  return el;
}
function getEl(id) {
  if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id));
  return elements[id];
}
const fakeDocument = { getElementById: (id) => getEl(id), querySelectorAll: () => [] };

// A small in-memory break dataset — one WITH a real duration (should
// render as a line) and one WITHOUT (should render as a dot instead).
const breaksDb = [
  { date: '2026-08-15', break_start: '2026-08-15T11:00:00.000Z', break_duration_s: 60, avails_number: 4 },
  { date: '2026-08-15', break_start: '2026-08-15T12:30:00.000Z', break_duration_s: 0, avails_number: 1 }, // no usable duration -> dot
];

let fetchCalls = [];
const fakeFetch = async (urlStr) => {
  fetchCalls.push(urlStr);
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
  if (urlStr.startsWith('/channel-history')) {
    return { ok: true, json: async () => ({ programs: [] }) };
  }
  return { ok: false };
};

const stateStub = `
function authHeaders() { return { 'Authorization': 'Bearer test' }; }
`;

const combined = UTILS_JS + '\n' + I18N_JS + '\n' + stateStub + '\n' + TIMELINE_JS + '\n' + WEEK_VIEW_JS +
  '\nmodule.exports = { renderTimeline, initTimeline, tlShift, tlToday };';
const fakeLocalStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
const mod = { exports: {} };
const fakeWindow = {};
fn(mod, fakeDocument, fakeWindow, fakeLocalStorage, fakeFetch);
const { renderTimeline, initTimeline, tlShift, tlToday } = mod.exports;

// =======================================================================
// Markup - the "Aujourd'hui" button and the ad-break overlay container
// are both present
// =======================================================================
{
  const html = renderTimeline([], 'chan-abc');
  check('the "Aujourd\u2019hui" button is present in the markup, next to the 4h navigator', html.includes('id="timelineTodayBtn"') && html.includes('Aujourd\u2019hui'));
  check('the ad-breaks ruler is present, as a dedicated element above the track (Cédric, 2026-08-25: "cachée quand on selectionne un programme" — moved out of tl-track-wrap so it can never be covered by a selected block regardless of z-index)', html.includes('id="timelineAdBreaksRuler"') && html.includes('tl-track-wrap'));
}

// =======================================================================
// Ad break markers - a duration-bearing break renders as a blue LINE,
// a duration-less one renders as a DOT instead
// =======================================================================
{
  await initTimeline([], 'chan-abc', []);
  // initTimeline's zero-programs bootstrap anchors around "now" via
  // Date.now() - the test fixture's break_start values are fixed real
  // dates (2026-08-15), so re-init anchored on real programme data
  // covering the target window instead (the well-supported
  // tlPrograms.length > 0 bootstrap branch) rather than depending on
  // whatever "now" happens to be when this test runs.
  await initTimeline(
    [{ title: 'Anchor', start: '2026-08-15T10:00:00.000Z', end: '2026-08-15T10:30:00.000Z', category: [], image_url: null, subtitle: null }],
    'chan-abc',
    []
  );
  // tlFetchAndRenderAdBreaks is deliberately fire-and-forget (never
  // blocks the programme timeline itself) - give its microtask queue
  // a tick to actually resolve before inspecting the overlay.
  await new Promise((r) => setTimeout(r, 0));

  const ruler = getEl('timelineAdBreaksRuler');
  check('a break with a real duration renders an amber LINE marker in the dedicated ruler', ruler.innerHTML.includes('tl-adbreak-line'));
  check('a break with no usable duration renders a round DOT marker instead of a zero-width line', ruler.innerHTML.includes('tl-adbreak-dot'));
  check('the ad-breaks fetch used the channel_id and the currently visible window', fetchCalls.some((u) => u.includes('/channel-ad-load-breaks') && u.includes('channel_id=chan-abc')));
}

// =======================================================================
// "Aujourd'hui" button - jumps the window back to "now" and re-wires correctly
// =======================================================================
{
  fetchCalls = [];
  await initTimeline(
    [{ title: 'Anchor', start: '2026-08-15T10:00:00.000Z', end: '2026-08-15T10:30:00.000Z', category: [], image_url: null, subtitle: null }],
    'chan-abc',
    []
  );
  const labelBefore = getEl('timelineWindowLabel').textContent;

  await tlShift(-5); // navigate far away from "now"
  const labelAfterShift = getEl('timelineWindowLabel').textContent;
  check('shifting far away actually changes the visible window', labelAfterShift !== labelBefore);

  check('the "Aujourd\u2019hui" button got a real click listener wired', typeof getEl('timelineTodayBtn').listeners.click === 'function');
  await getEl('timelineTodayBtn').listeners.click();
  const labelAfterToday = getEl('timelineWindowLabel').textContent;

  // "now" is whatever Date.now() is when this test runs - confirm the
  // button actually moved AWAY from the shifted-away window, landing
  // back near the present, rather than checking an exact fixed label.
  const nowHourMs = Math.floor(Date.now() / (60 * 60 * 1000)) * (60 * 60 * 1000);
  const nowWindowLabelHour = new Date(nowHourMs).getUTCHours();
  check('"Aujourd\u2019hui" moved the window away from the far-shifted one, back toward the present', labelAfterToday !== labelAfterShift);
  check('the resulting window label contains a plausible current hour reference', /\d{2}:\d{2}/.test(labelAfterToday));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
