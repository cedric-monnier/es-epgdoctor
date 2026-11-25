// The delete button's client-side wiring - the second half of Cedric's
// two-part request ("ajouter un bouton pour supprimer ttes les
// donnees ads importees sur une chaine"). The server-side route
// itself is tested in verify-adload-earliest-epg-filter-and-delete.mjs;
// this file covers the button's conditional visibility (master-only,
// same convention as deleteSourceBtn), the confirmation modal gate before any
// destructive request fires, and the view actually refreshing to an
// empty state afterward rather than showing stale numbers.

import { ADLOAD_VIEW_JS } from '../src/frontend/client/adload-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' - ' + label);
  if (!cond) failures++;
}

const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', className: '', disabled: false, listeners: {}, _classes: new Set() };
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

const stubsBase = [
  "const $ = (id) => document.getElementById(id);",
  "function esc(s) { return String(s ?? ''); }",
  "function infoIcon() { return ''; }",
  "function kpiCard() { return ''; }",
  "function authHeaders() { return { Authorization: 'Bearer test' }; }",
  "function snapToMondayIso(date) { return '2026-08-17'; }",
  "const HM_RAMPS = { density: ['#000'], fillrate: ['#A32D2D','#E24B4A','#F09595','#FFD966','#97C459','#639922','#27500A'] };",
  "function dnaCard(title, tooltipText, innerHtml, extraClass) { return '<div class=\"card' + (extraClass ? ' ' + extraClass : '') + '\">' + innerHtml + '</div>'; }",
].join('\n');

function buildEnv(isMaster, fetchImpl, confirmReturnValue) {
  const masterLine = 'const IS_ADMIN = ' + (isMaster ? 'true' : 'false') + ';';
  const modalStub = 'function showConfirmModal() { return Promise.resolve(' + (confirmReturnValue ? 'true' : 'false') + '); }';
  const combined = stubsBase + '\n' + masterLine + '\n' + modalStub + '\n' + I18N_JS + '\n' + ADLOAD_VIEW_JS +
    '\nmodule.exports = { renderAdLoad, initAdLoad };';
  const fn = new Function('module', 'document', 'fetch', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fetchImpl, { getItem: () => null, setItem() {} });
  return mod.exports;
}

// =======================================================================
// Conditional rendering - master-only, same convention as deleteSourceBtn
// =======================================================================
{
  const { renderAdLoad } = buildEnv(true, async () => ({ ok: false }), true);
  const html = renderAdLoad('chan1', 'OKAST', 'okast_json');
  check('master session -> the delete button is rendered', html.includes('id="adLoadDeleteBtn"'));
  check('a real, full-size text button (btn class), not the compact icon-btn style used elsewhere for destructive actions', html.includes('class="btn btn-ghost"') && html.includes('id="adLoadDeleteBtn"'));
  check('clear, spelled-out label text — "Supprimer donn\u00e9es import\u00e9es" (C\u00e9dric\u2019s exact requested wording), not an icon glyph carrying the meaning', html.includes('Supprimer donn\u00e9es import\u00e9es') && !html.includes('\uD83D\uDDD1'));
}

{
  const { renderAdLoad } = buildEnv(false, async () => ({ ok: false }), true);
  const html = renderAdLoad('chan1', 'OKAST', 'okast_json');
  check('non-master session -> the delete button is NOT rendered at all, not just hidden via CSS', !html.includes('adLoadDeleteBtn'));
}

// =======================================================================
// Confirmation gate - declining the modal must never fire the request
// =======================================================================
{
  let fetchCalls = [];
  const fakeFetch = async (urlStr, opts) => {
    fetchCalls.push({ url: urlStr, opts });
    return { ok: true, json: async () => ({ deleted: { daily: 0, hourly: 0, breaks: 0 } }) };
  };
  const { initAdLoad } = buildEnv(true, fakeFetch, false);
  initAdLoad('chan1', 'OKAST', 'okast_json');

  getEl('adLoadDeleteBtn').listeners.click();
  await new Promise((r) => setTimeout(r, 0));
  check('declining the confirmation modal never sends the DELETE request', !fetchCalls.some((c) => c.opts && c.opts.method === 'DELETE'));
}

// =======================================================================
// Accepted confirmation -> real DELETE request, correct channel_id,
// status reflects the real per-table counts, view refreshed to empty
// =======================================================================
{
  let fetchCalls = [];
  const fakeFetch = async (urlStr, opts) => {
    fetchCalls.push({ url: urlStr, opts });
    if (urlStr.indexOf('/channel-ad-load?') === 0 && opts && opts.method === 'DELETE') {
      return { ok: true, json: async () => ({ deleted: { daily: 12, hourly: 5, breaks: 850 } }) };
    }
    if (urlStr.indexOf('/channel-ad-load?') === 0 && (!opts || !opts.method)) {
      return { ok: true, json: async () => ({ stats: null }) };
    }
    if (urlStr.indexOf('/channel-ad-load-hourly') === 0) {
      return { ok: true, json: async () => ({ heatmap: { days: [], avails: [] } }) };
    }
    return { ok: false };
  };
  const { initAdLoad } = buildEnv(true, fakeFetch, true);
  initAdLoad('chan42', 'OKAST', 'okast_json');

  getEl('adLoadDeleteBtn').listeners.click();
  await new Promise((r) => setTimeout(r, 0));

  const deleteCall = fetchCalls.find((c) => c.opts && c.opts.method === 'DELETE');
  check('confirming sends the real DELETE request', Boolean(deleteCall));
  check('the request targets the correct channel_id as a query param', deleteCall.url.indexOf('channel_id=chan42') !== -1);
  check('authHeaders() is applied to the delete request, same as every other authenticated call', deleteCall.opts.headers.Authorization === 'Bearer test');

  const status = getEl('adLoadImportStatus');
  check('status line reports the REAL per-table counts, not a generic done message', status.textContent.indexOf('12') !== -1 && status.textContent.indexOf('5') !== -1 && status.textContent.indexOf('850') !== -1);
  check('the daily body is refreshed to its real empty state, not left showing stale numbers', getEl('adLoadBody').innerHTML.indexOf('Aucune donn') !== -1);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
