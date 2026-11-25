// Cedric confirmed the Timeline already navigates forward fine, but
// the week-based date pickers in DNA/Content/Ads only had a raw
// <input type="date"> with no discoverable way to step forward or
// backward - "il faudrait avoir, quand on selectionne semaine, un
// navigateur de semaine avec precedente/suivante". Also: rename
// "Ce relevé" to "Aujourd'hui" (DNA only - the other two tabs never
// had that option). This tests all three additions end to end -
// button presence, correct day-shift math (7 days for week mode,
// 1 day for Content's day mode), Monday re-snapping where applicable,
// and that a real refresh fetch fires after each click.

import { UTILS_JS } from '../src/frontend/client/utils.js';
import { DNA_VIEW_JS } from '../src/frontend/client/dna-view.js';
import { CONTENT_VIEW_JS } from '../src/frontend/client/content-view.js';
import { ADLOAD_VIEW_JS } from '../src/frontend/client/adload-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' - ' + label);
  if (!cond) failures++;
}

function makeFakeDomHarness() {
  const elements = {};
  function rawMakeEl(id) {
    return { id, innerHTML: '', textContent: '', className: '', disabled: false, value: '', dataset: {}, listeners: {}, _classes: new Set() };
  }
  function finalizeEl(el) {
    el.classList = {
      add: (c) => el._classes.add(c),
      remove: (c) => el._classes.delete(c),
      contains: (c) => el._classes.has(c),
      toggle: (c, force) => {
        const on = force !== undefined ? force : !el._classes.has(c);
        if (on) el._classes.add(c); else el._classes.delete(c);
      },
    };
    el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
    el.click = () => { if (el.listeners.click) el.listeners.click(); };
    return el;
  }
  function getEl(id) {
    if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id));
    return elements[id];
  }
  return { elements, getEl, fakeDocument: { getElementById: (id) => getEl(id), querySelectorAll: () => [] } };
}

// =======================================================================
// DNA — dnaPrevWeekBtn / dnaNextWeekBtn, and the "Ce relevé" -> "Aujourd'hui" rename
// =======================================================================
{
  const stubs = `
function esc(s) { return String(s ?? ''); }
function infoIcon() { return ''; }
function kpiCard() { return ''; }
function renderSparkline() { return ''; }
function authHeaders() { return {}; }
let IS_ADMIN = false;
`;
  const { getEl, fakeDocument } = makeFakeDomHarness();

  let fetchCalls = [];
  const fakeFetch = async (urlStr) => {
    fetchCalls.push(urlStr);
    return { ok: true, json: async () => ({ dna: null }) };
  };

  const combined = stubs + '\n' + I18N_JS + '\n' + UTILS_JS + '\n' + DNA_VIEW_JS +
    '\nmodule.exports = { renderDna, initDna };';
  const fn = new Function('module', 'document', 'fetch', 'window', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeFetch, {}, { getItem: () => null, setItem() {} });
  const { renderDna, initDna } = mod.exports;

  const fakeDna = { unique_title_count: 5, top5_airtime_pct: 50, median_duration_minutes: 30, mean_duration_minutes: 30, repetition_rate_pct: 10, repeat_airtime_pct: 10, is_short_sample: false, top10_airtime_pct: 60, top20_airtime_pct: 70, airings_per_asset: 2, program_count: 20, duration_profile: [{ label: 'x', pct: 100, count: 5 }], most_repeated: [], languages: [], top_categories: [], rating_mix: [], top_keywords: [] };
  const html = renderDna(fakeDna, 'chan1', true);
  check('DNA: "Ce relevé" is gone, replaced with "Aujourd\u2019hui" (Cédric\u2019s exact requested wording)', !html.includes('Ce relev\u00e9') && html.includes('>Aujourd\u2019hui</option>'));
  check('DNA: both prev/next week buttons are present in the markup', html.includes('id="dnaPrevWeekBtn"') && html.includes('id="dnaNextWeekBtn"'));

  const weekStartInput = getEl('dnaWeekStart');
  weekStartInput.value = '2026-08-17'; // a real Monday
  getEl('dnaScopeSelect').value = 'week';
  initDna('chan1', null, false);

  fetchCalls = [];
  getEl('dnaPrevWeekBtn').listeners.click();
  check('DNA: clicking "previous week" shifts the date back exactly 7 days', weekStartInput.value === '2026-08-10');
  check('DNA: a real refresh fetch fires after the shift', fetchCalls.some((u) => u.includes('/channel-dna') && u.includes('week_start=2026-08-10')));

  fetchCalls = [];
  getEl('dnaNextWeekBtn').listeners.click();
  check('DNA: clicking "next week" (from the now-shifted date) moves forward 7 days, back to the original', weekStartInput.value === '2026-08-17');

  fetchCalls = [];
  getEl('dnaNextWeekBtn').listeners.click();
  check('DNA: repeated clicks keep walking forward continuously (not snapping back to today each time)', weekStartInput.value === '2026-08-24');
  check('DNA: this genuinely reaches a FUTURE week relative to Cédric\u2019s own report date (2026-08-23) - the actual point of this feature', new Date(weekStartInput.value) > new Date('2026-08-23'));
}

// =======================================================================
// Content/Programmes — contentPrevPeriodBtn / contentNextPeriodBtn,
// with mode-aware shifting (1 day vs 7 days)
// =======================================================================
{
  const stubs = `
function esc(s) { return String(s ?? ''); }
function infoIcon() { return ''; }
function kpiCard() { return ''; }
function authHeaders() { return {}; }
function renderSparkline() { return ''; }
let IS_ADMIN = false;
`;
  const { getEl, fakeDocument } = makeFakeDomHarness();

  let fetchCalls = [];
  const fakeFetch = async (urlStr) => {
    fetchCalls.push(urlStr);
    if (urlStr.includes('/channel-content-titles')) return { ok: true, json: async () => ({ titles: [] }) };
    return { ok: false };
  };

  const combined = stubs + '\n' + I18N_JS + '\n' + UTILS_JS + '\n' + CONTENT_VIEW_JS +
    '\nmodule.exports = { refreshContentTab };';
  const fn = new Function('module', 'document', 'fetch', 'window', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeFetch, {}, { getItem: () => null, setItem() {} });
  const { refreshContentTab } = mod.exports;

  // Wire the required elements the real markup (tab-content.js) would have provided.
  getEl('contentRangeSelect').value = 'week';
  getEl('contentTitleSelect');
  refreshContentTab('chan1');

  const dateInput = getEl('contentDatePick');
  dateInput.value = '2026-08-17'; // a real Monday
  check('Content: both prev/next period buttons got wired (a click listener exists)', typeof getEl('contentPrevPeriodBtn').listeners.click === 'function' && typeof getEl('contentNextPeriodBtn').listeners.click === 'function');

  fetchCalls = [];
  getEl('contentNextPeriodBtn').listeners.click();
  check('Content: in WEEK mode, "next" shifts by a full 7 days', dateInput.value === '2026-08-24');
  check('Content: a real refresh fetch fires after the shift', fetchCalls.some((u) => u.includes('/channel-content-titles')));

  // Switch to day mode and confirm the SAME buttons now shift by 1 day instead of 7.
  getEl('contentRangeSelect').value = 'day';
  getEl('contentRangeSelect').listeners.change();
  dateInput.value = '2026-08-20';
  fetchCalls = [];
  getEl('contentNextPeriodBtn').listeners.click();
  check('Content: in DAY mode, the SAME "next" button shifts by just 1 day, not 7 - mode-aware, not a fixed step', dateInput.value === '2026-08-21');

  getEl('contentPrevPeriodBtn').listeners.click();
  getEl('contentPrevPeriodBtn').listeners.click();
  check('Content: "previous" in day mode steps back 1 day at a time too, reaching the day before the original', dateInput.value === '2026-08-19');
}

// =======================================================================
// Ads — adHmPrevWeekBtn / adHmNextWeekBtn on the hourly heatmap
// =======================================================================
{
  const stubs = `
function esc(s) { return String(s ?? ''); }
function infoIcon() { return ''; }
function authHeaders() { return {}; }
const HM_RAMPS = { density: ['#000'] };
`;
  const { getEl, fakeDocument } = makeFakeDomHarness();
  getEl('adHmGrid').querySelectorAll = () => [];

  let fetchCalls = [];
  const fakeFetch = async (urlStr) => {
    fetchCalls.push(urlStr);
    return { ok: true, json: async () => ({ heatmap: { days: [], avails: [] } }) };
  };

  const combined = stubs + '\n' + I18N_JS + '\n' + UTILS_JS + '\n' + ADLOAD_VIEW_JS +
    '\nmodule.exports = { initAdLoadHeatmap };';
  const fn = new Function('module', 'document', 'fetch', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeFetch, { getItem: () => null, setItem() {} });
  const { initAdLoadHeatmap } = mod.exports;

  const dateInput = getEl('adHmWeekStart');
  dateInput.value = '2026-08-17';
  initAdLoadHeatmap('chan1');
  check('Ads: both prev/next week buttons got wired', typeof getEl('adHmPrevWeekBtn').listeners.click === 'function' && typeof getEl('adHmNextWeekBtn').listeners.click === 'function');

  fetchCalls = [];
  getEl('adHmNextWeekBtn').listeners.click();
  check('Ads: "next week" shifts by 7 days', dateInput.value === '2026-08-24');
  check('Ads: a real heatmap refresh fetch fires after the shift', fetchCalls.some((u) => u.includes('/channel-ad-load-hourly') && u.includes('week_start=2026-08-24')));

  fetchCalls = [];
  getEl('adHmPrevWeekBtn').listeners.click();
  getEl('adHmPrevWeekBtn').listeners.click();
  check('Ads: "previous week" clicked twice from the shifted date reaches one week before the original', dateInput.value === '2026-08-10');
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
