import { UTILS_JS } from '../src/frontend/client/utils.js';
import { SOURCES_JS } from '../src/frontend/client/sources.js';
import { TIMELINE_JS } from '../src/frontend/client/timeline.js';
import { HEATMAP_JS } from '../src/frontend/client/heatmap.js';
import { DNA_VIEW_JS } from '../src/frontend/client/dna-view.js';
import { ADLOAD_VIEW_JS } from '../src/frontend/client/adload-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { CHANNELS_JS } from '../src/frontend/client/channels.js';
import { STREAM_VIEW_JS } from '../src/frontend/client/stream-view.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', outerHTML: '', disabled: false, value: '', listeners: {}, _classes: new Set(), dataset: {} };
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
  el.querySelectorAll = () => [];
  return el;
}
function getEl(id) {
  if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id));
  return elements[id];
}
const fakeDocument = { getElementById: (id) => getEl(id), querySelectorAll: () => [] };
const fakeWindow = {};

// The BEFORE state: exactly the bug Cédric hit — a channel whose
// provider extraction was broken (or simply hadn't been re-checked
// since the 1.6.2 fix), so isOkastChannel() was false and neither the
// Ad Load Profile card nor its import button rendered at all.
let storedSource = {
  id: 's1', url: 'http://x/adrenaline.xml', name: 'ADRENALINE SPICA LIFE',
  provider: null, format: 'xmltv_generic', channelId: 'chan-adrenaline',
  logoUrl: null, playerUrl: null, createdAt: '', lastCheckedAt: '',
};

const fakeFetch = async (urlStr, opts) => {
  if (urlStr === '/channel-refresh') {
    // The refresh itself is what re-parses the feed server-side and
    // corrects the stored provider (see routes/programs.js's
    // handleChannelRefresh -> runCheckAndPersist -> upsertSource) —
    // simulated here by updating storedSource, exactly mirroring what
    // a real redeploy + Actualiser click would produce.
    storedSource = { ...storedSource, provider: 'OKAST Channels', playerUrl: 'https://stream.example/adrenaline.m3u8' };
    return { ok: true, json: async () => ({ ok: true, program_count: 42 }) };
  }
  if (urlStr === '/sources') return { ok: true, json: async () => ({ sources: [storedSource] }) };
  if (urlStr.includes('/channel-history')) return { ok: true, json: async () => ({ programs: [] }) };
  if (urlStr.includes('/channel-heatmap')) return { ok: true, json: async () => ({ heatmap: { days: [], density: [], freshness: [], quality: [] }, truncated: false }) };
  if (urlStr.includes('/channel-dna')) return { ok: true, json: async () => ({ dna: null, range: {} }) };
  return { ok: false };
};

const stateStub = `function authHeaders() { return {}; }
const CAN_ADD_CHANNELS = true;
const IS_ADMIN = true;`;

const combined = UTILS_JS + '\n' + I18N_JS + '\n' + stateStub + '\n' + SOURCES_JS + '\n' + TIMELINE_JS + '\n' + HEATMAP_JS + '\n' + DNA_VIEW_JS + '\n' + ADLOAD_VIEW_JS + '\n' + CHANNELS_JS + '\n' + STREAM_VIEW_JS +
  '\nmodule.exports = { renderAnalyseChannelHeader, refreshAdsTab, refreshChannel, initTimeline, initHeatmap, initDna };';
const fn = new Function('module', 'document', 'window', 'fetch', 'localStorage', combined);
const mod = { exports: {} };
fn(mod, fakeDocument, fakeWindow, fakeFetch, { getItem: () => null, setItem() {} });
const { renderAnalyseChannelHeader, refreshAdsTab, refreshChannel, initTimeline, initHeatmap, initDna } = mod.exports;

// --- Set up the Analyse view exactly like loadChannelAnalyse would —
// header in its own wrap, Ads tab driven by refreshAdsTab (the tab
// itself, not a card embedded in Analyse, since 1.6.12). ---
getEl('hmMetricSelect').value = 'density';
getEl('hmWeekStart').value = '2026-08-15';
getEl('dnaScopeSelect').value = 'week';
getEl('dnaWeekStart').value = '2026-08-15';
await initTimeline([], 'chan-adrenaline', []);
initHeatmap('chan-adrenaline');
initDna('chan-adrenaline', null, false);
await new Promise((r) => setTimeout(r, 0));

getEl('analyseHeaderWrap').innerHTML = renderAnalyseChannelHeader(storedSource.channelId, storedSource.name, storedSource.provider, storedSource.logoUrl, null, storedSource.playerUrl);
refreshAdsTab(storedSource.channelId, storedSource.provider, storedSource.format);

check('BEFORE refresh: the Ads tab stays hidden (provider not yet OKAST-detected)', getEl('adsTabBtn').classList.contains('hidden'));
check('BEFORE refresh: Ads tab content is empty', getEl('adsResults').innerHTML === '');
check('BEFORE refresh: no "Fournisseur" chip (provider is null)', !getEl('analyseHeaderWrap').innerHTML.includes('Fournisseur'));

// --- The actual fix under test: click "Actualiser". ---
const refreshBtn = getEl('analyseRefreshBtn');
refreshBtn.textContent = '\u21bb Actualiser';
await refreshChannel('chan-adrenaline', refreshBtn);
await new Promise((r) => setTimeout(r, 0));

check('AFTER refresh: the Ads tab becomes visible — WITHOUT a page reload', !getEl('adsTabBtn').classList.contains('hidden'));
check('AFTER refresh: the Ad Load Profile card now appears in the Ads tab', getEl('adsResults').innerHTML.includes('Ad Load Profile'));
check('AFTER refresh: the import button is present', getEl('adsResults').innerHTML.includes('id="adLoadImportBtn"'));
check('AFTER refresh: the header now shows the corrected provider', getEl('analyseHeaderWrap').innerHTML.includes('OKAST Channels'));
check('AFTER refresh: the refresh button itself still shows the result (not left stuck on "Actualisation…")', getEl('analyseRefreshBtn').textContent.includes('42 programmes'));

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
