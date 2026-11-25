import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { TIMELINE_JS } from '../src/frontend/client/timeline.js';
import { WEEK_VIEW_JS } from '../src/frontend/client/week-view.js';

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

// --- fetch mock: simulates /channel-history against a small in-memory
// dataset spanning BOTH before and after the "live check" window. ---
const historyDb = [
  { title: 'Historique J-1 Matin', start: '2026-08-14T06:00:00.000Z', end: '2026-08-14T07:00:00.000Z', category: ['Test'], image_url: null, subtitle: null },
  { title: 'Historique J-1 Soir', start: '2026-08-14T20:00:00.000Z', end: '2026-08-14T21:00:00.000Z', category: [], image_url: null, subtitle: null },
  { title: 'Futur J+1 Matin', start: '2026-08-16T06:00:00.000Z', end: '2026-08-16T07:00:00.000Z', category: [], image_url: null, subtitle: null },
  { title: 'Futur J+1 Soir', start: '2026-08-16T20:00:00.000Z', end: '2026-08-16T21:00:00.000Z', category: [], image_url: null, subtitle: null },
];
let fetchCalls = [];
const fakeFetch = async (urlStr) => {
  fetchCalls.push(urlStr);
  const u = new URL('http://x' + urlStr);
  const since = Date.parse(u.searchParams.get('since'));
  const until = Date.parse(u.searchParams.get('until'));
  const programs = historyDb.filter((p) => Date.parse(p.end) > since && Date.parse(p.start) < until);
  return { ok: true, json: async () => ({ programs }) };
};

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const stateStub = `
function authHeaders() { return { 'Authorization': 'Bearer test' }; }
`;

const combined = UTILS_JS + '\n' + I18N_JS + '\n' + stateStub + '\n' + TIMELINE_JS + '\n' + WEEK_VIEW_JS +
  '\nmodule.exports = { renderTimeline, initTimeline, tlShift };';
const fakeLocalStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
const mod = { exports: {} };
const fakeWindow = {};
fn(mod, fakeDocument, fakeWindow, fakeLocalStorage, fakeFetch);
const { renderTimeline, initTimeline, tlShift } = mod.exports;

const livePrograms = [
  { title: 'Live Check Programme', start: '2026-08-15T10:00:00.000Z', end: '2026-08-15T11:00:00.000Z', category: [], image_url: null, subtitle: null },
];
renderTimeline(livePrograms); // just to confirm it doesn't throw
initTimeline(livePrograms, 'chan-abc');

console.log('initial window label:', elements['timelineWindowLabel'].textContent);
check('initial track shows the live-check program', elements['timelineTrack'].innerHTML.includes('Live Check Programme'));

(async () => {
  // --- Backward (past) extension ---
  // Shift step by step, checking after each one, until the historical
  // data actually shows up (or a safety cap is hit) — robust to the
  // window width and to exact grid-boundary alignment, rather than
  // betting on a specific shift count landing just right.
  let foundPast = false;
  for (let i = 0; i < 15 && !foundPast; i++) {
    await tlShift(-1);
    if (elements['timelineTrack'].innerHTML.includes('Historique J-1')) foundPast = true;
  }
  console.log('\nwindow label once past data found:', elements['timelineWindowLabel'].textContent);
  console.log('fetch calls made:', fetchCalls.length);
  fetchCalls.forEach((c) => console.log('  ' + c));

  check('at least one /channel-history fetch happened (backward)', fetchCalls.length > 0);
  check('fetch used the channel_id', fetchCalls.every((c) => c.includes('channel_id=chan-abc')));
  check('historical (past) program eventually appears in track', foundPast);
  check('prev/next buttons remain enabled with a channelId (always retryable)', !elements['timelinePrevBtn'].disabled && !elements['timelineNextBtn'].disabled);

  const callsBefore = fetchCalls.filter((c) => c.includes('/channel-history')).length;
  await tlShift(1);
  await tlShift(-1);
  // Filtered to /channel-history specifically — the new ad-break
  // overlay (tlFetchAndRenderAdBreaks) deliberately refetches on
  // EVERY window change, even a revisited one (breaks aren't cached
  // incrementally like programs are, see timeline.js's own comment on
  // why), so counting every fetch call here would fail on that
  // unrelated, intentional behavior rather than the program cache
  // this assertion is actually about.
  check('re-visiting an already-loaded range does not re-fetch /channel-history', fetchCalls.filter((c) => c.includes('/channel-history')).length === callsBefore);

  // --- Forward (future) extension — freshly re-initialize to isolate
  // from the backward-navigation state above. ---
  fetchCalls = [];
  initTimeline(livePrograms, 'chan-abc');
  let foundFuture = false;
  for (let i = 0; i < 15 && !foundFuture; i++) {
    await tlShift(1);
    if (elements['timelineTrack'].innerHTML.includes('Futur J+1')) foundFuture = true;
  }
  console.log('\nwindow label once future data found:', elements['timelineWindowLabel'].textContent);
  console.log('fetch calls made:', fetchCalls.length);
  fetchCalls.forEach((c) => console.log('  ' + c));

  check('at least one /channel-history fetch happened (forward)', fetchCalls.length > 0);
  check('future program eventually appears in track', foundFuture);

  const callsBeforeFwd = fetchCalls.filter((c) => c.includes('/channel-history')).length;
  await tlShift(-1);
  await tlShift(1);
  check('re-visiting an already-loaded future range does not re-fetch /channel-history', fetchCalls.filter((c) => c.includes('/channel-history')).length === callsBeforeFwd);

  // --- No channelId — falls back to static bounds, never fetches. ---
  fetchCalls = [];
  initTimeline(livePrograms, null);
  await tlShift(-1);
  check('no channelId: no fetch attempted', fetchCalls.length === 0);
  check('no channelId: prev button disabled at original bounds', elements['timelinePrevBtn'].disabled === true);

  console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
  process.exit(failures === 0 ? 0 : 1);
})();
