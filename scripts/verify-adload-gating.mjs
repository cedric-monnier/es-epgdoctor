import { normalize } from '../src/lib/normalizer.js';
import { readFileSync } from 'fs';
import { ADLOAD_VIEW_JS } from '../src/frontend/client/adload-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', className: '', disabled: false, value: '', files: null, listeners: {}, _classes: new Set() };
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

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const stubs = `
const $ = (id) => document.getElementById(id);
function esc(s) { return String(s ?? ''); }
function infoIcon() { return ''; }
function kpiCard(label, value) { return '<div class="kpi">' + label + ':' + value + '</div>'; }
function authHeaders() { return {}; }
const IS_ADMIN = true; // this file's own assertions don't concern the master-only delete button's conditional visibility — see verify-adload-earliest-epg-filter-and-delete.mjs for that
function snapToMondayIso(date) {
  const day = date.getUTCDay();
  const daysSinceMonday = day === 0 ? 6 : day - 1;
  const monday = new Date(date.getTime());
  monday.setUTCHours(0, 0, 0, 0);
  monday.setUTCDate(monday.getUTCDate() - daysSinceMonday);
  return monday.toISOString().slice(0, 10);
}
const HM_RAMPS = { density: ['#000'], fillrate: ['#A32D2D','#E24B4A','#F09595','#FFD966','#97C459','#639922','#27500A'] }; // renderAdLoadHeatmap/renderAdFillRateHeatmap reference this indirectly, never exercised by this file's own assertions — a minimal stub is enough to avoid a ReferenceError
function formatLocalizedShortDate(d) { return String(d); }
function dnaCard(title, tooltipText, innerHtml, extraClass) {
  return '<div class="card' + (extraClass ? ' ' + extraClass : '') + '">' +
    '<div class="widget-header"><h3 style="margin:0;">' + esc(title) + '</h3>' + infoIcon(tooltipText) + '</div>' +
    innerHtml +
    '</div>';
}
`;

let fetchCalls = [];
const fakeFetch = async (urlStr, opts) => {
  fetchCalls.push({ url: urlStr, opts });
  if (urlStr.startsWith('/channel-ad-load') && (!opts || opts.method !== 'POST')) {
    return { ok: true, json: async () => ({ stats: fakeFetch._getStats || null }) };
  }
  if (urlStr === '/channel-ad-load-import' && opts && opts.method === 'POST') {
    const body = JSON.parse(opts.body);
    if (fakeFetch._importOverride) return fakeFetch._importOverride(body);
    return {
      ok: true,
      json: async () => ({
        imported: 2,
        warnings: [],
        stats: {
          period: { start: '2026-08-01', end: '2026-08-02', days: 2 },
          avails_per_day_avg: 110, avails_per_day_min: 100, avails_per_day_max: 120,
          avails_per_hour_avg: 4.6,
          avail_duration_avg_s: 137.5, avail_duration_stdev_s: 0.2,
          load_pct_avg: 18, load_pct_min: 17, load_pct_max: 19,
          series: [
            { date: '2026-08-01', avails_number: 100, load_pct: 17, avail_minutes_per_hour: 10 },
            { date: '2026-08-02', avails_number: 120, load_pct: 19, avail_minutes_per_hour: 11.7 },
          ],
        },
      }),
    };
  }
  return { ok: false };
};

const combined = stubs + '\n' + I18N_JS + '\n' + ADLOAD_VIEW_JS +
  '\nmodule.exports = { isOkastChannel, renderAdLoad, initAdLoad };';
const fn = new Function('module', 'document', 'fetch', 'localStorage', combined);
const mod = { exports: {} };
fn(mod, fakeDocument, fakeFetch, { getItem: () => null, setItem() {} });
const { isOkastChannel, renderAdLoad, initAdLoad } = mod.exports;

// --- isOkastChannel: the OR condition, both signals independently sufficient ---
check('isOkastChannel: provider "OKAST" alone -> true', isOkastChannel('OKAST', 'xmltv_generic') === true);
check('isOkastChannel: provider lowercase "okast" alone -> true (case-insensitive)', isOkastChannel('okast', 'xmltv_generic') === true);
check('isOkastChannel: the REAL provider value "OKAST Channels" -> true (substring, not exact equality — the bug Cédric reported)', isOkastChannel('OKAST Channels', 'xmltv_generic') === true);
check('isOkastChannel: format "okast_json" alone -> true (provider absent)', isOkastChannel(null, 'okast_json') === true);
check('isOkastChannel: neither signal -> false', isOkastChannel('World of Freesports', 'xmltv_generic') === false);
check('isOkastChannel: both null/undefined -> false, no throw', isOkastChannel(undefined, undefined) === false);
check('isOkastChannel: provider containing OKAST as a real substring still matches (e.g. a longer descriptive name)', isOkastChannel('Feed via OKAST Distribution', 'xmltv_generic') === true);

// --- renderAdLoad: gating ---
check('renderAdLoad: non-OKAST channel -> empty string (card not rendered at all)', renderAdLoad('chan1', 'World of Freesports', 'xmltv_generic') === '');
check('renderAdLoad: no channelId -> empty string even if OKAST', renderAdLoad(null, 'OKAST', 'okast_json') === '');
check('renderAdLoad: OKAST via provider -> renders the card', renderAdLoad('chan1', 'OKAST', 'xmltv_generic').includes('Ad Load Profile'));
check('renderAdLoad: the REAL provider value "OKAST Channels" -> renders the card', renderAdLoad('chan1', 'OKAST Channels', 'xmltv_generic').includes('Ad Load Profile'));
check('renderAdLoad: OKAST via format only -> renders the card', renderAdLoad('chan1', null, 'okast_json').includes('Ad Load Profile'));
check('renderAdLoad: import button markup present when rendered', renderAdLoad('chan1', 'OKAST', 'okast_json').includes('id="adLoadImportBtn"'));

// --- initAdLoad: gating — must not touch the DOM/fetch at all for a non-OKAST channel ---
{
  fetchCalls = [];
  initAdLoad('chan1', 'World of Freesports', 'xmltv_generic');
  check('initAdLoad: non-OKAST channel -> no fetch attempted', fetchCalls.length === 0);
}

// --- initAdLoad: OKAST channel, no data imported yet -> fetches, shows "no data" state ---
{
  fetchCalls = [];
  fakeFetch._getStats = null;
  for (const id of ['adLoadFileInput', 'adLoadImportBtn', 'adLoadImportStatus', 'adLoadBody']) delete elements[id];
  initAdLoad('chan42', 'OKAST', 'xmltv_generic');
  await new Promise((r) => setTimeout(r, 10)); // let the async refresh fetch resolve (a single setTimeout(0) tick isn't reliably enough for a real fetch->json->render chain to fully settle)
  check('initAdLoad: OKAST channel -> GET fetched on init', fetchCalls.some((c) => c.url.includes('/channel-ad-load?channel_id=chan42')));
  check('initAdLoad: no data yet -> body shows the empty-state hint', getEl('adLoadBody').innerHTML.includes('Aucune donnée'));
}

// --- initAdLoad: import flow — file selected, uploaded, body updates with returned stats ---
{
  fetchCalls = [];
  for (const id of ['adLoadFileInput', 'adLoadImportBtn', 'adLoadImportStatus', 'adLoadBody']) delete elements[id];
  initAdLoad('chan42', 'OKAST', 'xmltv_generic');
  await new Promise((r) => setTimeout(r, 10));

  const fileInput = getEl('adLoadFileInput');
  const importBtn = getEl('adLoadImportBtn');

  let clickedFileInput = false;
  fileInput.click = () => { clickedFileInput = true; };
  importBtn.click();
  check('import button click: triggers the hidden file input', clickedFileInput);

  fileInput.files = [{ text: async () => 'date,adbreaks_number,adbreaks_global_duration_s\n2026-08-01,100,13750\n2026-08-02,120,16500\n' }];
  await fileInput.listeners.change();

  const postCall = fetchCalls.find((c) => c.url === '/channel-ad-load-import' && c.opts && c.opts.method === 'POST');
  check('file selected: a POST to /channel-ad-load-import was made (the single unified endpoint, not the old daily-only one)', Boolean(postCall));
  check('file selected: request body carries the channel_id and csv text', postCall && JSON.parse(postCall.opts.body).channel_id === 'chan42' && JSON.parse(postCall.opts.body).csv.includes('2026-08-01'));
  check('after import: status line reflects the imported count', getEl('adLoadImportStatus').innerHTML.includes('2 jours importés'));
  check('after import: body re-rendered with the new stats (avg 110)', getEl('adLoadBody').innerHTML.includes('110'));
}

// --- initAdLoad: import d'un as run (1.9.90) — résumé dédié, pas « agrégat quotidien » ---
{
  fetchCalls = [];
  for (const id of ['adLoadFileInput', 'adLoadImportBtn', 'adLoadImportStatus', 'adLoadBody']) delete elements[id];
  initAdLoad('chan42', 'OKAST', 'xmltv_generic');
  await new Promise((r) => setTimeout(r, 10));
  fakeFetch._importOverride = async () => ({
    ok: true,
    json: async () => ({
      imported: 2791, detected_format: 'asrun',
      warnings: ['5134 doublon(s) exact(s) dans le fichier ignoré(s).'],
      asrun: { period: { start: '2026-06-01T00:11:11.263Z', end: '2026-08-20T03:00:00.000Z' } },
    }),
  });
  const fileInput = getEl('adLoadFileInput');
  fileInput.files = [{ text: async () => 'day,title,custom_id,start_time,end_time,duration (sec),cuepoints,number_of_ad_breaks\n' }];
  await fileInput.listeners.change();
  const st = getEl('adLoadImportStatus').innerHTML;
  check('as run: status says as-run airings imported (not "jours", not "agrégat quotidien")', st.includes('2791') && /as run|as-run/i.test(st) && !st.includes('agrégat quotidien') && !st.includes('jours importés'));
  check('as run: period and warnings shown', st.includes('2026-06-01') && st.includes('doublon'));
  fakeFetch._importOverride = null;
}

// --- End-to-end: the exact real feed Cédric reported, through the
// REAL normalizer, into the REAL isOkastChannel — proving the full
// chain works, not just each half in isolation (normalizer.js's own
// test already covers extraction; this proves that extraction result
// actually flows into a "show the button" decision). ---
{
  const raw = readFileSync(new URL('../fixtures/xmltv-okast-underscore-source.xml', import.meta.url), 'utf8');
  const { pivot, format } = normalize(raw);
  check('end-to-end: real feed -> isOkastChannel(pivot.source.provider, format) -> true', isOkastChannel(pivot.source.provider, format) === true);
  check('end-to-end: real feed -> renderAdLoad actually shows the card', renderAdLoad(pivot.source.channel_id, pivot.source.provider, format).includes('Ad Load Profile'));
}

// =======================================================================
// Import feedback — Cédric, 2026-08-25: "quand je fait des import de
// csv add, c'est long et sans retour sur ce qu'il se passe. il faut
// ameliorer les message set ecrire plus de details. avoir ausi une
// animation sur le bouton importer, et le bloquer pendant le
// process."
// =======================================================================
{
  fetchCalls = [];
  for (const id of ['adLoadFileInput', 'adLoadImportBtn', 'adLoadImportStatus', 'adLoadBody']) delete elements[id];
  initAdLoad('chan42', 'OKAST', 'xmltv_generic');
  await new Promise((r) => setTimeout(r, 10));

  const fileInput = getEl('adLoadFileInput');
  const importBtn = getEl('adLoadImportBtn');
  const originalHtml = importBtn.innerHTML;

  let resolveImport;
  fakeFetch._importOverride = () => new Promise((resolve) => { resolveImport = resolve; });

  fileInput.files = [{ text: async () => 'date,adbreaks_number,adbreaks_global_duration_s\n2026-08-01,100,13750\n' }];
  const changePromise = fileInput.listeners.change();
  await new Promise((r) => setTimeout(r, 10));

  check('while importing, the button is genuinely disabled, not just visually — a real second click can\u2019t start a second import', importBtn.disabled === true);
  check('while importing, the button itself shows a real spinner, not left looking frozen with no feedback', importBtn.innerHTML.includes('btn-spinner'));

  resolveImport({
    ok: true,
    json: async () => ({
      imported: 1, warnings: [], detected_format: 'daily',
      stats: { period: { start: '2026-08-01', end: '2026-08-01', days: 1 }, series: [] },
    }),
  });
  await changePromise;

  check('after a successful import, the button is genuinely re-enabled', importBtn.disabled === false);
  check('after a successful import, the button label is restored to its real original text, not left showing the spinner', importBtn.innerHTML === originalHtml);
  fakeFetch._importOverride = null;
}

{
  fetchCalls = [];
  for (const id of ['adLoadFileInput', 'adLoadImportBtn', 'adLoadImportStatus', 'adLoadBody']) delete elements[id];
  initAdLoad('chan42', 'OKAST', 'xmltv_generic');
  await new Promise((r) => setTimeout(r, 10));

  fakeFetch._importOverride = async () => ({
    ok: true,
    json: async () => ({
      imported: 316, warnings: [], detected_format: 'daily',
      stats: { period: { start: '2026-08-01', end: '2026-08-31', days: 31 }, series: [] },
    }),
  });

  const fileInput = getEl('adLoadFileInput');
  fileInput.files = [{ text: async () => 'date,adbreaks_number,adbreaks_global_duration_s\n2026-08-01,100,13750\n' }];
  await fileInput.listeners.change();

  const html = getEl('adLoadImportStatus').innerHTML;
  check('the real detected format is named explicitly in the message ("ecrire plus de details"), not left implicit', html.includes('agr\u00e9gat quotidien'));
  check('the real covered date range is shown, using the real stats.period already computed server-side', html.includes('2026-08-01') && html.includes('2026-08-31'));
  fakeFetch._importOverride = null;
}

{
  fetchCalls = [];
  for (const id of ['adLoadFileInput', 'adLoadImportBtn', 'adLoadImportStatus', 'adLoadBody']) delete elements[id];
  initAdLoad('chan42', 'OKAST', 'xmltv_generic');
  await new Promise((r) => setTimeout(r, 10));

  fakeFetch._importOverride = async () => ({
    ok: true,
    json: async () => ({
      imported: 5, warnings: ['3 lignes ant\u00e9rieures ignor\u00e9es.', 'Colonne minutes_per_hour mal nomm\u00e9e d\u00e9tect\u00e9e.'], detected_format: 'breaks',
      stats: { period: { start: '2026-08-01', end: '2026-08-01', days: 1 }, series: [] },
    }),
  });

  const fileInput = getEl('adLoadFileInput');
  fileInput.files = [{ text: async () => 'break_start,break_duration_s\n2026-08-01T10:00:00Z,30\n' }];
  await fileInput.listeners.change();

  const html = getEl('adLoadImportStatus').innerHTML;
  check('multiple real warnings are shown directly in the UI as a real list, never buried in the console only', html.includes('<li>') && html.includes('3 lignes ant\u00e9rieures') && html.includes('Colonne minutes_per_hour'));
  check('a status with warnings is visually flagged (amber), distinguishing "succeeded with caveats" from a clean success', getEl('adLoadImportStatus').className.includes('warn'));
  fakeFetch._importOverride = null;
}

{
  fetchCalls = [];
  for (const id of ['adLoadFileInput', 'adLoadImportBtn', 'adLoadImportStatus', 'adLoadBody']) delete elements[id];
  initAdLoad('chan42', 'OKAST', 'xmltv_generic');
  await new Promise((r) => setTimeout(r, 10));

  const importBtn = getEl('adLoadImportBtn');
  fakeFetch._importOverride = async () => { throw new Error('network down'); };

  const fileInput = getEl('adLoadFileInput');
  fileInput.files = [{ text: async () => 'date,adbreaks_number,adbreaks_global_duration_s\n2026-08-01,100,13750\n' }];
  await fileInput.listeners.change();

  check('even on a real network failure, the button is genuinely re-enabled — never left stuck disabled forever', importBtn.disabled === false);
  fakeFetch._importOverride = null;
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
