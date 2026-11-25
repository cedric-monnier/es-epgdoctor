import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { TIMELINE_JS } from '../src/frontend/client/timeline.js';
import { HEATMAP_JS } from '../src/frontend/client/heatmap.js';
import { DNA_VIEW_JS } from '../src/frontend/client/dna-view.js';
import { ADLOAD_VIEW_JS } from '../src/frontend/client/adload-view.js';
import { SOURCES_JS } from '../src/frontend/client/sources.js';
import { CHANNELS_JS } from '../src/frontend/client/channels.js';
import { STREAM_VIEW_JS } from '../src/frontend/client/stream-view.js';

const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', disabled: false, value: '', listeners: {}, _classes: new Set(), dataset: {} };
}
function finalizeEl(el) {
  el.setAttribute = (n, v) => { el._attrs = el._attrs || {}; el._attrs[n] = v; };
  el.classList = {
    add: (c) => el._classes.add(c),
    remove: (c) => el._classes.delete(c),
    contains: (c) => el._classes.has(c),
    toggle: (c, force) => { const on = force !== undefined ? force : !el._classes.has(c); if (on) el._classes.add(c); else el._classes.delete(c); },
  };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  // refreshChannel now re-renders the channel grid too (via
  // loadSources -> renderChannelGrid) as part of picking up a
  // possibly-changed provider/format after a refresh — this test
  // doesn't care about grid tile contents, just that rendering it
  // doesn't crash for lack of a real querySelectorAll. It also now
  // drives the Ads tab (refreshAdsTab), which toggles #adsTabBtn's
  // hidden class — needs classList.toggle above for the same reason.
  el.querySelectorAll = () => [];
  return el;
}
function getEl(id) {
  if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id));
  return elements[id];
}
const fakeDocument = { getElementById: (id) => getEl(id), querySelectorAll: () => [] };
const fakeWindow = {};

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

let fetchCalls = [];
const fakeFetch = async (urlStr, opts) => {
  fetchCalls.push({ url: urlStr, method: opts && opts.method });
  if (urlStr === '/channel-refresh') {
    return { ok: true, json: async () => ({ ok: true, checked_at: '2026-08-21T08:00:00.000Z', program_count: 5, issues_count: 0, valid: true }) };
  }
  if (urlStr.includes('/channel-history')) return { ok: true, json: async () => ({ programs: [] }) };
  if (urlStr.includes('/channel-heatmap')) return { ok: true, json: async () => ({ heatmap: { days: [], density: [], freshness: [], quality: [] }, truncated: false }) };
  if (urlStr.includes('/channel-dna')) return { ok: true, json: async () => ({ dna: null, range: {} }) };
  // refreshChannel now also re-fetches /sources after a successful
  // refresh (see channels.js's comment on why: provider/format/
  // playerUrl may have just changed) — a single stored source for
  // this exact channel, so the re-render path has real data to work
  // with rather than silently no-op'ing on an empty sourcesAll.
  if (urlStr === '/sources') {
    return {
      ok: true,
      json: async () => ({
        sources: [
          { id: 's1', url: 'http://x/refresh.xml', name: 'Refresh Chan', provider: 'Test Provider', format: 'xmltv_generic', channelId: 'chan-refresh', logoUrl: null, playerUrl: null, createdAt: '', lastCheckedAt: '' },
        ],
      }),
    };
  }
  return { ok: false };
};

// SOURCES_JS's loadSources() -> renderChannelGrid (CHANNELS_JS) reads
// CAN_ADD_CHANNELS directly; not declared anywhere in this test's
// bundle (STATE_JS itself isn't included, only this minimal stub) —
// without it, loadSources() would throw a ReferenceError deep inside
// refreshChannel's success path, silently falling through to its
// catch block and masking what this test is actually meant to check.
const stateStub = `function authHeaders() { return {}; }
const CAN_ADD_CHANNELS = true;
const IS_ADMIN = true;`;
const combined = UTILS_JS + '\n' + I18N_JS + '\n' + stateStub + '\n' + SOURCES_JS + '\n' + TIMELINE_JS + '\n' + HEATMAP_JS + '\n' + DNA_VIEW_JS + '\n' + ADLOAD_VIEW_JS + '\n' + CHANNELS_JS + '\n' + STREAM_VIEW_JS +
  '\nmodule.exports = { initAnalyseRefreshButton, refreshChannel, initTimeline, initHeatmap, initDna };';
const fakeLocalStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
const mod = { exports: {} };
fn(mod, fakeDocument, fakeWindow, fakeLocalStorage, fakeFetch);
const { initAnalyseRefreshButton, refreshChannel, initTimeline, initHeatmap, initDna } = mod.exports;

// --- Setup: initialize Timeline/Heatmap/DNA for a channel first, like
// loadChannelAnalyse would, so refreshChannel has real state to act on. ---
getEl('hmMetricSelect').value = 'density';
getEl('hmWeekStart').value = '2026-08-15';
getEl('dnaScopeSelect').value = 'week';
getEl('dnaWeekStart').value = '2026-08-15';

await initTimeline([], 'chan-refresh', []);
initHeatmap('chan-refresh');
initDna('chan-refresh', null, false);
await new Promise((r) => setTimeout(r, 0));

fetchCalls = []; // clear the setup fetches, only interested in what refresh triggers

const refreshBtn = getEl('analyseRefreshBtn');
refreshBtn.textContent = '\u21bb Actualiser';
await refreshChannel('chan-refresh', refreshBtn);
await new Promise((r) => setTimeout(r, 0));

console.log('fetch calls during refresh:', fetchCalls.map((c) => c.method + ' ' + c.url));

check('POST /channel-refresh was called', fetchCalls.some((c) => c.url === '/channel-refresh' && c.method === 'POST'));
check('timeline was reloaded (channel-history refetched)', fetchCalls.some((c) => c.url.includes('/channel-history')));
check('heatmap was reloaded', fetchCalls.some((c) => c.url.includes('/channel-heatmap')));
check('dna was reloaded (scope=week, not "current")', fetchCalls.some((c) => c.url.includes('/channel-dna')));
check('button shows the program count after refresh', refreshBtn.textContent.includes('5 programmes'));

// --- "current" scope must NOT trigger a redundant/broken dna fetch ---
{
  fetchCalls = [];
  getEl('dnaScopeSelect').value = 'current';
  const btn2 = getEl('analyseRefreshBtn');
  await refreshChannel('chan-refresh', btn2);
  await new Promise((r) => setTimeout(r, 0));
  check('with scope=current, dna is NOT refetched (would blank out "Ce relevé" with null data)', !fetchCalls.some((c) => c.url.includes('/channel-dna')));
  check('timeline and heatmap still reload regardless of dna scope', fetchCalls.some((c) => c.url.includes('/channel-history')) && fetchCalls.some((c) => c.url.includes('/channel-heatmap')));
}

// --- Button disables during the request, re-enables after ---
{
  const btn3 = getEl('analyseRefreshBtn');
  btn3.disabled = false;
  const promise = refreshChannel('chan-refresh', btn3);
  check('button is disabled while refresh is in flight', btn3.disabled === true);
  await promise;
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
