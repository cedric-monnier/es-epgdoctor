// The EPG × Ad Load cross-reference widget's interactive client
// wiring — Cédric's explicit request: this widget should navigate
// through time (past/future) like every other Ads-tab widget already
// does. Tests the full round trip: initAdLoadCrossReference wires its
// own independent week nav, a real fetch fires to
// /channel-ad-epg-crossref on init with the right params, and
// prev/next/today navigation actually shifts the week and re-fetches.

import { ADLOAD_VIEW_JS } from '../src/frontend/client/adload-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' - ' + label);
  if (!cond) failures++;
}

const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', className: '', disabled: false, value: '', listeners: {}, _classes: new Set() };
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

const stubs = `
const $ = (id) => document.getElementById(id);
function esc(s) { return String(s ?? ''); }
function infoIcon() { return ''; }
function authHeaders() { return { Authorization: 'Bearer test' }; }
function snapToMondayIso(date) {
  const day = date.getUTCDay();
  const daysSinceMonday = day === 0 ? 6 : day - 1;
  const monday = new Date(date.getTime());
  monday.setUTCHours(0, 0, 0, 0);
  monday.setUTCDate(monday.getUTCDate() - daysSinceMonday);
  return monday.toISOString().slice(0, 10);
}
`;

function buildEnv(fetchImpl) {
  const combined = stubs + '\n' + I18N_JS + '\n' + ADLOAD_VIEW_JS +
    '\nmodule.exports = { renderAdLoadCrossReferenceCard, initAdLoadCrossReference };';
  const fn = new Function('module', 'document', 'fetch', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fetchImpl, { getItem: () => null, setItem() {} });
  return mod.exports;
}

// =======================================================================
// Init wires the nav, fetches the real endpoint with the right params,
// and paints the body from the real response
// =======================================================================
{
  let fetchCalls = [];
  const fakeFetch = async (urlStr) => {
    fetchCalls.push(urlStr);
    return {
      ok: true,
      json: async () => ({
        stats: { series: [{ date: '2026-08-18', avails_number: 96, load_pct: 20 }] },
        epg_daily: [
          { date: '2026-08-17', program_count: 4, avg_slot_minutes: 25, unique_title_count: 3, top_category: { name: 'Sport', pct: 60 } },
          { date: '2026-08-18', program_count: 4, avg_slot_minutes: 25, unique_title_count: 3, top_category: { name: 'Sport', pct: 60 } },
        ],
        epg_daily_truncated: false,
      }),
    };
  };

  const { renderAdLoadCrossReferenceCard, initAdLoadCrossReference } = buildEnv(fakeFetch);
  renderAdLoadCrossReferenceCard('chan1'); // populates the elements the real markup would define
  getEl('adCrossRefWeekStart').value = '2026-08-17';
  initAdLoadCrossReference('chan1');
  await new Promise((r) => setTimeout(r, 0)); // let the async refresh resolve

  check('a real fetch to the cross-reference endpoint fired with the channel_id and week_start', fetchCalls.some((u) => u.includes('/channel-ad-epg-crossref') && u.includes('channel_id=chan1') && u.includes('week_start=2026-08-17')));

  const bodyHtml = getEl('adLoadCrossRefBody').innerHTML;
  check('the rendered body reflects the real fetched EPG data (both days present)', bodyHtml.includes('2026-08-17') && bodyHtml.includes('2026-08-18'));
  check('Aug 17 (no ad-load row in this response) shows a dash, not fabricated ad data', bodyHtml.split('2026-08-17')[1].split('</tr>')[0].includes('—'));
  check('Aug 18 (has a real ad-load row) shows its real avails/hour', bodyHtml.includes('4 /h'));
}

// =======================================================================
// Week navigation — prev/next/today all shift the date and re-fetch
// =======================================================================
{
  let fetchCalls = [];
  const fakeFetch = async (urlStr) => {
    fetchCalls.push(urlStr);
    return { ok: true, json: async () => ({ stats: null, epg_daily: [], epg_daily_truncated: false }) };
  };

  const { renderAdLoadCrossReferenceCard, initAdLoadCrossReference } = buildEnv(fakeFetch);
  renderAdLoadCrossReferenceCard('chan1');
  getEl('adCrossRefWeekStart').value = '2026-08-17';
  initAdLoadCrossReference('chan1');
  await new Promise((r) => setTimeout(r, 0));

  fetchCalls = [];
  getEl('adCrossRefPrevWeekBtn').listeners.click();
  await new Promise((r) => setTimeout(r, 0));
  check('"previous week" shifts back exactly 7 days and re-fetches', getEl('adCrossRefWeekStart').value === '2026-08-10' && fetchCalls.some((u) => u.includes('week_start=2026-08-10')));

  fetchCalls = [];
  getEl('adCrossRefNextWeekBtn').listeners.click();
  await new Promise((r) => setTimeout(r, 0));
  check('"next week" (from the now-shifted date) moves forward 7 days, back to the original', getEl('adCrossRefWeekStart').value === '2026-08-17' && fetchCalls.some((u) => u.includes('week_start=2026-08-17')));

  getEl('adCrossRefWeekStart').value = '2026-06-01'; // navigate far away
  fetchCalls = [];
  getEl('adCrossRefTodayBtn').listeners.click();
  await new Promise((r) => setTimeout(r, 0));
  check('"Aujourd\u2019hui" moves the week away from the far-navigated one, back toward the present', getEl('adCrossRefWeekStart').value !== '2026-06-01' && fetchCalls.length === 1);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
