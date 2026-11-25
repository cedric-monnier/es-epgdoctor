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

// ============ Part 1: Timeline channel-only bootstrap ============
{
  const historyDb = [
    { title: 'Programme Actuel', start: new Date(Date.now() - 30 * 60000).toISOString(), end: new Date(Date.now() + 30 * 60000).toISOString(), category: [], image_url: null, subtitle: null },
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

  const stateStub = `function authHeaders() { return {}; }`;
  const combined = UTILS_JS + '\n' + I18N_JS + '\n' + stateStub + '\n' + TIMELINE_JS + '\n' + WEEK_VIEW_JS +
    '\nmodule.exports = { renderTimeline, initTimeline };';
  const fakeLocalStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const fn = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeWindow, fakeLocalStorage, fakeFetch);
  const { renderTimeline, initTimeline } = mod.exports;

  check('renderTimeline with empty programs but a channelId still renders the shell', renderTimeline([], 'chan-bootstrap').length > 0);
  check('renderTimeline with empty programs AND no channelId returns empty', renderTimeline([], null) === '');

  await initTimeline([], 'chan-bootstrap', []);
  await new Promise((r) => setTimeout(r, 0));

  check('bootstrap triggered a /channel-history fetch', fetchCalls.some((c) => c.includes('/channel-history')));
  check('fetch used the right channelId', fetchCalls[0].includes('channel_id=chan-bootstrap'));
  check('the "now" program appears in the track after bootstrap', elements['timelineTrack'].innerHTML.includes('Programme Actuel'));
}

// ============ Part 2: DNA channel-only mode ============
{
  const statStub = `function stat(num, lbl) { return '<div class="stat"><div class="num">' + esc(num) + '</div><div class="lbl">' + esc(lbl) + '</div></div>'; }
function kpiCard(label, value, foot) { return '<div class="kpi-card"><div class="kpi-label">' + esc(label) + '</div><div class="kpi-value">' + esc(value) + '</div>' + (foot ? '<div class="kpi-foot">' + esc(foot) + '</div>' : '') + '</div>'; }
let IS_ADMIN = false;`;
  const stateStub2 = `function authHeaders() { return {}; }`;
  let fetchCalls2 = [];
  const fakeFetch2 = async (urlStr) => {
    fetchCalls2.push(urlStr);
    return { ok: true, json: async () => ({ dna: { program_count: 3, unique_title_count: 3, repetition_rate_pct: 0, total_minutes: 90, top_categories: [], daypart_profile: [], duration_profile: [], duration_histogram: [], most_repeated: [], top_keywords: [], languages: [], median_duration_minutes: 30, mean_duration_minutes: 30, top5_airtime_pct: 100, top10_airtime_pct: 100, repeat_airtime_pct: 0, airings_per_asset: 1, median_reair_interval_hours: null, reairs_within_24h_pct: null, rating_mix: [], coverage: { category: 'no', image: 'no', language: 'no' }, franchise_groups: [] }, range: {} }) };
  };

  const combined2 = UTILS_JS + '\n' + I18N_JS + '\n' + stateStub2 + '\n' + statStub + '\n' + DNA_VIEW_JS +
    '\nmodule.exports = { renderDna, initDna };';
  const fn2 = new Function('module', 'document', 'window', 'localStorage', 'fetch', combined2);
  const mod2 = { exports: {} };
  const fakeLocalStorage2 = { getItem: () => null, setItem() {}, removeItem() {} };
  fn2(mod2, fakeDocument, {}, fakeLocalStorage2, fakeFetch2);
  const { renderDna, initDna } = mod2.exports;

  // Channel-only: dna=null, channelId set, hasLiveCheck=false
  const cardHtml = renderDna(null, 'chan-dna-only', false);
  check('renderDna in channel-only mode still renders (not empty string)', cardHtml.length > 0);
  check('channel-only mode has NO "Aujourd\u2019hui" (live-check) option', !cardHtml.includes('value="current"'));
  check('channel-only mode shows "Chargement…" initially (no live dna yet)', cardHtml.includes('Chargement'));

  // Simulate the select defaulting to its only non-blank meaningful
  // option given no "current" exists — week is marked selected in the
  // markup; mirror that by hand since our fake DOM doesn't parse HTML.
  getEl('dnaScopeSelect').value = 'week';
  const weekStartMatch = cardHtml.match(/id="dnaWeekStart"[^>]*value="([^"]*)"/);
  getEl('dnaWeekStart').value = weekStartMatch[1];

  initDna('chan-dna-only', null, false);
  await new Promise((r) => setTimeout(r, 0));

  // Now 3 fetches, not 2 — the main DNA request, a parallel
  // /channel-dna-trend request feeding the KPI sparklines (see
  // dnaRefresh, client/dna-view.js), and the persistent IAB mapping
  // summary (refreshIabMappingSummary, added 2026-08-25 — Cédric:
  // "une analyse IAB est sauvegardé non? pourquoi ne rien affichier
  // sur els resultats actuels?"), all fired unconditionally from
  // initDna regardless of live-check vs channel-only mode.
  check('initDna in channel-only mode triggers an immediate refresh — the main DNA fetch, the parallel trend fetch, and the persistent IAB mapping summary', fetchCalls2.length === 3 && fetchCalls2.some((u) => u.includes('/channel-dna?')) && fetchCalls2.some((u) => u.includes('/channel-dna-trend?')) && fetchCalls2.some((u) => u.includes('/admin/content-iab-tags?')));
  check('the main DNA fetch requested range=week (the default when no live check)', fetchCalls2.some((u) => u.includes('/channel-dna?') && u.includes('range=week')));

  // Live-check mode: dna present, hasLiveCheck=true — must NOT fetch on init
  fetchCalls2 = [];
  elements['dnaScopeSelect'] = finalizeEl(rawMakeEl('dnaScopeSelect'));
  elements['dnaWeekStart'] = finalizeEl(rawMakeEl('dnaWeekStart'));
  elements['dnaTodayBtn'] = finalizeEl(rawMakeEl('dnaTodayBtn'));
  const liveDna = { program_count: 1, unique_title_count: 1, repetition_rate_pct: 0, total_minutes: 30, top_categories: [], daypart_profile: [], duration_profile: [], duration_histogram: [], most_repeated: [], top_keywords: [], languages: [], median_duration_minutes: 30, mean_duration_minutes: 30, top5_airtime_pct: 100, top10_airtime_pct: 100, repeat_airtime_pct: 0, airings_per_asset: 1, median_reair_interval_hours: null, reairs_within_24h_pct: null, rating_mix: [], coverage: { category: 'no', image: 'no', language: 'no' }, franchise_groups: [] };
  const liveCardHtml = renderDna(liveDna, 'chan-live', true);
  check('live-check mode DOES have "Ce relevé"', liveCardHtml.includes('value="current"'));
  check('live-check mode shows real content immediately, not "Chargement…"', !liveCardHtml.includes('Chargement'));

  initDna('chan-live', liveDna, true);
  await new Promise((r) => setTimeout(r, 0));
  // A single fetch — the persistent IAB mapping summary, unconditional
  // regardless of live-check mode. Never the dna/trend fetches
  // themselves, which stay correctly skipped when live data is
  // already present.
  check('initDna in live-check mode does NOT trigger a redundant dna/trend fetch on init (only the persistent IAB summary)', fetchCalls2.length === 1 && fetchCalls2[0].includes('/admin/content-iab-tags?'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
