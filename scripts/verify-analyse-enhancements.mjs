import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { TIMELINE_JS } from '../src/frontend/client/timeline.js';
import { WEEK_VIEW_JS } from '../src/frontend/client/week-view.js';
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
const fakeWindow = {};

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// --- Part 1: enriched details panel (description + language) ---
{
  const combined = UTILS_JS + '\n' + I18N_JS + '\n' + TIMELINE_JS + '\n' + WEEK_VIEW_JS + '\nmodule.exports = { renderTimeline, initTimeline };';
  const fakeLocalStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const fn = new Function('module', 'document', 'window', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeWindow, fakeLocalStorage);
  const { renderTimeline, initTimeline } = mod.exports;

  const programs = [{
    title: 'Documentaire Complet',
    subtitle: 'Un sous-titre',
    description: 'Une description complète du programme, issue de l\u2019import.',
    start: '2026-08-21T10:00:00.000Z',
    end: '2026-08-21T10:45:00.000Z',
    category: ['Sciences', 'Nature'],
    image_url: null,
    language: 'Français',
  }];

  renderTimeline(programs);
  initTimeline(programs, 'chan-details', []);
  fakeWindow.tlShowDetails(finalizeEl(rawMakeEl('__fakeBlock')), 0);

  const detailsHtml = elements['timelineDetails'].innerHTML;
  console.log('=== details panel ===');
  console.log(detailsHtml);

  check('details panel shows the description', detailsHtml.includes('Une description compl\u00e8te du programme'));
  check('details panel shows the genre/category with label', detailsHtml.includes('Genre') && detailsHtml.includes('Sciences, Nature'));
  check('details panel shows the language', detailsHtml.includes('Fran\u00e7ais'));
  check('details panel still shows duration', /\d+ min/.test(detailsHtml));
}

// --- Part 2: DNA "back to today" button ---
{
  const stateStub = `function authHeaders() { return {}; }
let IS_ADMIN = false;`;
  const statStub = `function stat(num, lbl) { return '<div class="stat"><div class="num">' + esc(num) + '</div><div class="lbl">' + esc(lbl) + '</div></div>'; }
function kpiCard(label, value, foot) { return '<div class="kpi-card"><div class="kpi-label">' + esc(label) + '</div><div class="kpi-value">' + esc(value) + '</div>' + (foot ? '<div class="kpi-foot">' + esc(foot) + '</div>' : '') + '</div>'; }`;
  let fetchCalls = [];
  const fakeFetch = async (urlStr) => {
    fetchCalls.push(urlStr);
    return { ok: true, json: async () => ({ dna: null, range: {} }) };
  };

  const combined2 = UTILS_JS + '\n' + I18N_JS + '\n' + stateStub + '\n' + statStub + '\n' + DNA_VIEW_JS +
    '\nmodule.exports = { renderDna, initDna };';
  const fn2 = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined2);
  const mod2 = { exports: {} };
  const fakeLocalStorage2 = { getItem: () => null, setItem() {}, removeItem() {} };
  fn2(mod2, fakeDocument, {}, fakeLocalStorage2, fakeFetch);
  const { renderDna, initDna } = mod2.exports;

  const dna = { program_count: 1, unique_title_count: 1, repetition_rate_pct: 0, total_minutes: 30, top_categories: [], daypart_profile: [], duration_profile: [], duration_histogram: [], most_repeated: [], top_keywords: [], languages: [], median_duration_minutes: 30, mean_duration_minutes: 30, top5_airtime_pct: 100, top10_airtime_pct: 100, repeat_airtime_pct: 0, airings_per_asset: 1, median_reair_interval_hours: null, reairs_within_24h_pct: null, rating_mix: [], coverage: { category: 'no', image: 'no', language: 'no' }, franchise_groups: [] };
  const cardHtml = renderDna(dna, 'chan-today');
  check('renderDna includes the "Aujourd\u2019hui" reset button', cardHtml.includes('dnaTodayBtn'));

  initDna('chan-today', dna);

  // Simulate: user picked "week", then manually changed the date to
  // something far in the past, then clicked "Aujourd'hui".
  getEl('dnaScopeSelect').value = 'week';
  getEl('dnaScopeSelect').listeners.change();
  check('date input + today button become visible when scope=week', !getEl('dnaWeekStart')._classes.has('hidden') && !getEl('dnaTodayBtn')._classes.has('hidden'));

  getEl('dnaWeekStart').value = '2020-01-01';
  fetchCalls = [];
  await getEl('dnaTodayBtn').listeners.click();

  // Default is now "the Monday of the current week", not "today - 6
  // days" — same Monday-snapping logic as snapToMondayIso, computed
  // independently here so this test doesn't just re-import the thing
  // it's meant to be checking.
  const now = new Date();
  const day = now.getUTCDay();
  const daysSinceMonday = day === 0 ? 6 : day - 1;
  const monday = new Date(now.getTime());
  monday.setUTCHours(0, 0, 0, 0);
  monday.setUTCDate(monday.getUTCDate() - daysSinceMonday);
  const expectedDefault = monday.toISOString().slice(0, 10);
  check('clicking "Aujourd\u2019hui" resets the date input to this week\u2019s Monday', getEl('dnaWeekStart').value === expectedDefault);
  // Now 2 fetches per week-mode refresh, not 1 — the main DNA request
  // plus a parallel /channel-dna-trend request feeding the KPI
  // sparklines (see dnaRefresh, client/dna-view.js). Both carry the
  // same week_start.
  check('clicking "Aujourd\u2019hui" triggers a refresh — both the main DNA fetch and the parallel trend fetch, both for the reset week', fetchCalls.length === 2 && fetchCalls.every((u) => u.includes('week_start=' + expectedDefault)) && fetchCalls.some((u) => u.includes('/channel-dna?')) && fetchCalls.some((u) => u.includes('/channel-dna-trend?')));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
