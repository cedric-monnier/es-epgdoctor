import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { STATE_JS } from '../src/frontend/client/state.js';
import { TABS_JS } from '../src/frontend/client/tabs.js';
import { DNA_VIEW_JS } from '../src/frontend/client/dna-view.js';
import { ADLOAD_VIEW_JS } from '../src/frontend/client/adload-view.js';
import { MONETIZATION_VIEW_JS } from '../src/frontend/client/monetization-view.js';
import { CONTENT_VIEW_JS } from '../src/frontend/client/content-view.js';
import { TIMELINE_JS } from '../src/frontend/client/timeline.js';
import { WEEK_VIEW_JS } from '../src/frontend/client/week-view.js';
import { HEATMAP_JS } from '../src/frontend/client/heatmap.js';
import { CHANNELS_JS } from '../src/frontend/client/channels.js';
import { STREAM_VIEW_JS } from '../src/frontend/client/stream-view.js';

const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', disabled: false, value: '', listeners: {}, _classes: new Set(), dataset: {} };
}
function finalizeEl(el) {
  el.setAttribute = () => {}; el.dataset = el.dataset || {};
  el.classList = {
    add: (c) => el._classes.add(c),
    remove: (c) => el._classes.delete(c),
    toggle: (c, force) => { const on = force !== undefined ? force : !el._classes.has(c); if (on) el._classes.add(c); else el._classes.delete(c); },
    contains: (c) => el._classes.has(c),
  };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  return el;
}

// channelSidebarList (le bandeau vertical, seul sélecteur depuis 1.10.2) a besoin
// d'un querySelectorAll assez réel pour retrouver les lignes rendues.
function makeGridEl() {
  const el = rawMakeEl('channelSidebarList');
  finalizeEl(el);
  const cache = new Map();
  el.querySelectorAll = (selector) => {
    if (selector !== '.channel-row[data-source-id]') return [];
    const matches = [...el.innerHTML.matchAll(/<button type="button" class="channel-row[^"]*" data-source-id="([^"]*)"/g)];
    return matches.map((m) => {
      if (!cache.has(m[1])) {
        const tileEl = finalizeEl(rawMakeEl('tile-' + m[1]));
        tileEl.dataset = { sourceId: m[1] };
        cache.set(m[1], tileEl);
      }
      return cache.get(m[1]);
    });
  };
  return el;
}
elements['channelSidebarList'] = makeGridEl();

function getEl(id) {
  if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id));
  return elements[id];
}
const fakeDocument = {
  addEventListener() {},
  getElementById: (id) => getEl(id),
  querySelector: (sel) => {
    // used by tabs.js's activateTab: document.querySelector('.tab[data-tab="..."]')
    const m = sel.match(/data-tab="([^"]*)"/);
    if (m) return getEl('tabBtn-' + m[1]);
    return null;
  },
  querySelectorAll: (sel) => {
    if (sel === '.tab') return [getEl('tabBtn-check'), getEl('tabBtn-analyse')];
    if (sel === '.tab-panel') return [getEl('tab-check'), getEl('tab-analyse')];
    return [];
  },
};
const fakeWindow = {};

let fetchCalls = [];
const fakeFetch = async (urlStr) => {
  fetchCalls.push(urlStr);
  if (urlStr.includes('/channel-history')) return { ok: true, json: async () => ({ programs: [] }) };
  if (urlStr.includes('/channel-heatmap')) return { ok: true, json: async () => ({ heatmap: { days: [], density: [], freshness: [], quality: [] }, truncated: false }) };
  if (urlStr.includes('/channel-dna')) return { ok: true, json: async () => ({ dna: null, range: {} }) };
  return { ok: false };
};

const stateStub = `
function authHeaders() { return {}; }
let sourcesAll = [];
function updateSourceFieldsVisibility() {}
`;
const combined = 'function allDistributionPlatforms() { return []; }\n' + UTILS_JS + '\n' + I18N_JS + '\n' + STATE_JS + '\n' + stateStub + '\n' + TABS_JS + '\n' + DNA_VIEW_JS + '\n' + ADLOAD_VIEW_JS + '\n' + MONETIZATION_VIEW_JS + '\n' + CONTENT_VIEW_JS + '\n' + TIMELINE_JS + '\n' + WEEK_VIEW_JS + '\n' + HEATMAP_JS + '\n' + CHANNELS_JS + '\n' + STREAM_VIEW_JS +
  '\nmodule.exports = { renderChannelGrid, loadChannelAnalyse, renderAnalyseChannelHeader, activateTab };';
const fakeLocalStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
const mod = { exports: {} };

// Provide tab buttons/panels for activateTab to find, matching shell.js's markup.
getEl('tabBtn-check')._classes.add('tab');
getEl('tabBtn-check')._classes.add('active');
getEl('tabBtn-analyse')._classes.add('tab');
getEl('tab-check')._classes.add('tab-panel');
getEl('tab-check')._classes.add('active');
getEl('tab-analyse')._classes.add('tab-panel');

fn(mod, fakeDocument, fakeWindow, fakeLocalStorage, fakeFetch);
const { renderChannelGrid, loadChannelAnalyse, renderAnalyseChannelHeader, activateTab } = mod.exports;

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const sources = [
  { id: 's1', url: 'http://x/1.xml', name: 'InWild HD', provider: 'Radio Times', channelId: 'chan1', logoUrl: 'https://example.com/logo1.png', createdAt: '', lastCheckedAt: '' },
  { id: 's2', url: 'http://x/2.xml', name: 'Sans Logo Channel', provider: null, channelId: 'chan2', logoUrl: null, createdAt: '', lastCheckedAt: '' },
  { id: 's3', url: 'http://x/3.xml', name: 'Pas Encore Reconciliee', provider: null, channelId: null, logoUrl: null, createdAt: '', lastCheckedAt: '' },
];

renderChannelGrid(sources);
const gridHtml = elements['channelSidebarList'].innerHTML;
console.log('=== grid HTML ===');
console.log(gridHtml);

check('renders exactly 2 channel rows (the 3rd has no channelId, excluded)', (gridHtml.match(/class="channel-row[ "]/g) || []).length === 2);
check('renders the add row', gridHtml.includes('channelAddRow'));
check('shows logo img for the channel that has one', gridHtml.includes('logo1.png'));
check('does NOT render an img tag for the channel without a logo', !/data-source-id="s2"[\s\S]{0,200}?<img/.test(gridHtml));

// Click the "InWild HD" tile -> should switch to Analyse and bootstrap
const tiles = elements['channelSidebarList'].querySelectorAll('.channel-row[data-source-id]');
const targetTile = tiles.find((t) => t.dataset.sourceId === 's1');
check('target tile found', !!targetTile);

// A real browser parsing loadChannelAnalyse's rendered HTML would give
// hmWeekStart/hmMetricSelect their real default attribute values; our
// fake DOM doesn't parse HTML, so mirror those defaults by hand before
// the click — same reasoning as the standalone heatmap/DNA tests.
getEl('hmMetricSelect').value = 'density';
getEl('hmWeekStart').value = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
getEl('dnaScopeSelect').value = 'week';
getEl('dnaWeekStart').value = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

await targetTile.listeners.click();
await new Promise((r) => setTimeout(r, 0));

check('activateTab switched to analyse (tab-analyse is now active)', getEl('tab-analyse')._classes.has('active'));
check('analyseResults got populated', elements['analyseResults'].innerHTML.length > 0);
check('header shows the channel name (now written to the persistent analyseHeaderWrap slot, not inside analyseResults)', elements['analyseHeaderWrap'].innerHTML.includes('InWild HD'));
check('header shows the provider', elements['analyseHeaderWrap'].innerHTML.includes('Radio Times'));
check('header includes the logo img', elements['analyseHeaderWrap'].innerHTML.includes('logo1.png'));
check('header includes the refresh button', elements['analyseHeaderWrap'].innerHTML.includes('analyseRefreshBtn'));
check('timeline bootstrap fetch happened (channel-only mode)', fetchCalls.some((c) => c.includes('/channel-history')));
check('heatmap fetch happened', fetchCalls.some((c) => c.includes('/channel-heatmap')));
check('dna fetch happened (channel-only mode defaults to week)', fetchCalls.some((c) => c.includes('/channel-dna')));

// Click "+" tile -> should switch to Check tab
const addTile = getEl('channelAddRow');
addTile.listeners.click();
check('clicking "+" switches to the check tab', getEl('tab-check').classList.contains('active'));
check('clicking "+" switches away from analyse', !getEl('tab-analyse').classList.contains('active'));

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
