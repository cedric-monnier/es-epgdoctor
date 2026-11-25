import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { DNA_VIEW_JS } from '../src/frontend/client/dna-view.js';

const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', disabled: false, value: '', listeners: {}, dataset: {}, _classes: new Set() };
}
function finalizeEl(el) {
  el.classList = {
    add: (c) => el._classes.add(c),
    remove: (c) => el._classes.delete(c),
    toggle: (c, force) => { const on = force !== undefined ? force : !el._classes.has(c); if (on) el._classes.add(c); else el._classes.delete(c); },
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

let fetchCalls = [];
const fakeFetch = async (urlStr) => {
  fetchCalls.push(urlStr);
  // A minimal, realistic buildDna()-shaped response for the mocked ranges.
  const dna = {
    program_count: 42,
    unique_title_count: 30,
    repetition_rate_pct: 28.6,
    total_minutes: 2520,
    top_categories: [{ name: 'Sciences', count: 20, minutes: 1000, pct: 40 }],
    daypart_profile: [{ key: 'matin', label: 'Matin (6h-12h)', count: 10, minutes: 600, pct: 24 }],
    duration_profile: [{ key: 'standard', label: '15-45 min', count: 30, pct: 71.4 }],
    duration_histogram: [],
    most_repeated: [{ title: 'Rerun Show', count: 4 }],
    top_keywords: [{ word: 'ocean', count: 6 }],
    languages: [{ name: 'English', count: 42, pct: 100 }],
    median_duration_minutes: 30, mean_duration_minutes: 32, top5_airtime_pct: 40, top10_airtime_pct: 55,
    repeat_airtime_pct: 20, airings_per_asset: 1.4, median_reair_interval_hours: 48, reairs_within_24h_pct: 10,
    rating_mix: [], coverage: { category: 'yes', image: 'partial', language: 'yes' }, franchise_groups: [],
  };
  return { ok: true, json: async () => ({ dna, range: { since: '2026-08-01T00:00:00.000Z', until: '2026-08-08T00:00:00.000Z' }, truncated: urlStr.includes('truncme') }) };
};

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const stateStub = `function authHeaders() { return { 'Authorization': 'Bearer test' }; }
let IS_ADMIN = false;`;
const statStub = `function stat(num, lbl) { return '<div class="stat"><div class="num">' + esc(num) + '</div><div class="lbl">' + esc(lbl) + '</div></div>'; }
function kpiCard(label, value, foot) { return '<div class="kpi-card"><div class="kpi-label">' + esc(label) + '</div><div class="kpi-value">' + esc(value) + '</div>' + (foot ? '<div class="kpi-foot">' + esc(foot) + '</div>' : '') + '</div>'; }`;

const combined = UTILS_JS + '\n' + I18N_JS + '\n' + stateStub + '\n' + statStub + '\n' + DNA_VIEW_JS +
  '\nmodule.exports = { renderDna, renderDnaBody, initDna, dnaRefresh };';
const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
const mod = { exports: {} };
const fakeLocalStorage = { getItem: () => null, setItem() {} };
fn(mod, fakeDocument, {}, fakeLocalStorage, fakeFetch);
const { renderDna, renderDnaBody, initDna, dnaRefresh } = mod.exports;

const initialDna = {
  program_count: 2, unique_title_count: 2, repetition_rate_pct: 0, total_minutes: 68,
  top_categories: [{ name: 'Sciences', count: 2, minutes: 68, pct: 100 }],
  daypart_profile: [{ key: 'nuit', label: 'Nuit (0h-6h)', count: 2, minutes: 68, pct: 100 }],
  duration_profile: [{ key: 'standard', label: '15-45 min', count: 2, pct: 100 }],
  duration_histogram: [],
  most_repeated: [], top_keywords: [{ word: 'wild', count: 2 }], languages: [{ name: 'English', count: 2, pct: 100 }],
  median_duration_minutes: 34, mean_duration_minutes: 34, top5_airtime_pct: 100, top10_airtime_pct: 100,
  repeat_airtime_pct: 0, airings_per_asset: 1, median_reair_interval_hours: null, reairs_within_24h_pct: null,
  rating_mix: [], coverage: { category: 'yes', image: 'yes', language: 'yes' }, franchise_groups: [],
};

// --- With a channelId, live check (dna present): selector should render ---
const cardHtml = renderDna(initialDna, 'chan-abc', true);
check('card renders the scope selector when channelId is present', cardHtml.includes('id="dnaScopeSelect"'));
check('card renders the (initially hidden) week date input', cardHtml.includes('id="dnaWeekStart"') && cardHtml.includes('hidden'));
check('card body shows the initial (current check) DNA', cardHtml.includes('Sciences'));

// --- Without a channelId: no selector, just the static body ---
const cardHtmlNoChannel = renderDna(initialDna, null, true);
check('card has NO scope selector when channelId is absent', !cardHtmlNoChannel.includes('id="dnaScopeSelect"'));
check('card without channelId still shows DNA body', cardHtmlNoChannel.includes('Sciences'));

(async () => {
  initDna('chan-abc', initialDna, true);

  // Simulate: user selects "week"
  getEl('dnaScopeSelect').value = 'week';
  getEl('dnaWeekStart').value = '2026-08-01';
  await dnaRefresh('chan-abc', initialDna);

  // 3 fetches total, not 2 — initDna itself fires one for the
  // persistent IAB mapping summary (refreshIabMappingSummary, added
  // 2026-08-25) on top of the main DNA request + parallel
  // /channel-dna-trend request that dnaRefresh fires for the KPI
  // sparklines.
  check('week scope triggered a refresh — the main DNA fetch, the parallel trend fetch, and the persistent IAB mapping summary', fetchCalls.length === 3);
  const mainFetch = fetchCalls.find((u) => u.includes('/channel-dna?'));
  check('the main DNA fetch used range=week', mainFetch.includes('range=week'));
  check('the main DNA fetch included week_start', mainFetch.includes('week_start=2026-08-01'));
  check('the main DNA fetch included channel_id', mainFetch.includes('channel_id=chan-abc'));
  console.log('week fetch URL:', mainFetch);

  const bodyAfterWeek = getEl('dnaBody').innerHTML;
  check('body updated with the (mocked) weekly aggregate — program_count 42', bodyAfterWeek.includes('42'));
  check('body shows the aggregate keyword "ocean"', bodyAfterWeek.includes('ocean'));
  check('truncation note NOT shown when truncated=false', !bodyAfterWeek.includes('Volume important'));

  // Simulate a truncated response — swap in a channelId that the mock
  // fetch recognizes to flip truncated:true.
  fetchCalls = [];
  await dnaRefresh('truncme', initialDna);
  check('truncation note IS shown when truncated=true', getEl('dnaBody').innerHTML.includes('Volume important'));

  // Simulate: user selects "90d"
  fetchCalls = [];
  getEl('dnaScopeSelect').value = '90d';
  await dnaRefresh('chan-abc', initialDna);
  check('90d scope triggered a fetch', fetchCalls.length === 1);
  check('90d fetch used range=90d', fetchCalls[0].includes('range=90d'));
  check('90d fetch did NOT include week_start', !fetchCalls[0].includes('week_start'));

  // Simulate: user selects "current" — should NOT fetch, just restore initialDna
  fetchCalls = [];
  getEl('dnaScopeSelect').value = 'current';
  await dnaRefresh('chan-abc', initialDna);
  check('current scope does not fetch', fetchCalls.length === 0);
  const bodyAfterCurrent = getEl('dnaBody').innerHTML;
  check('current scope restores the original single-check DNA', bodyAfterCurrent.includes('wild') && !bodyAfterCurrent.includes('ocean'));

  console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
  process.exit(failures === 0 ? 0 : 1);
})();
