// The new audit-log pagination/filter controls (client/api-mcp.js) —
// Cédric, 2026-08-25: "il faudrait ajouter les outils de pagination
// et filtre dans l'onglet api & mcp, pour les logs." Confirms the
// real client-side cursor-stack management (Suivant/Précédent),
// filter-change reset, and button enable/disable state — the server
// side of this (models/access-audit.js, routes/api-keys.js) is
// covered separately in verify-access-audit-pagination.mjs.

import { API_MCP_JS } from '../src/frontend/client/api-mcp.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeEl(id) {
  const el = { id, innerHTML: '', textContent: '', value: '', disabled: false, listeners: {} };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  el.querySelectorAll = () => [];
  return el;
}

// A real fetch fake that genuinely inspects the requested URL for the
// real query params this feature depends on — not a canned response,
// so the test can distinguish "no before sent" from "wrong before
// sent" rather than just checking a call happened.
function buildEnv() {
  const elements = {};
  function getEl(id) { if (!elements[id]) elements[id] = makeFakeEl(id); return elements[id]; }
  const fakeDocument = { getElementById: (id) => getEl(id), querySelectorAll: () => [] };

  const requestedUrls = [];
  const fakeFetch = async (url) => {
    // 1.10.74 : le graphique d'appels interroge /admin/api-keys/audit/stats — requête distincte, hors de ce suivi de pages.
    if (url.indexOf('/audit/stats') !== -1) return { ok: true, json: async () => ({ buckets: [], totals: { api: 0, mcp: 0, errors: 0, total: 0 } }) };
    requestedUrls.push(url);
    const u = new URL('https://x.test' + url);
    const before = u.searchParams.get('before');
    // Two pages of 2 fixed rows each, keyed purely by the real cursor
    // sent — proves the client is genuinely threading the real
    // created_at through, not just re-requesting page 1 every time.
    if (!before) {
      return { ok: true, json: async () => ({ entries: [{ created_at: '2026-08-25T10:00:00.000Z', key_id: 'k1', access_channel: 'api', method: 'GET', endpoint: '/v1/api/channels', status_code: 200 }, { created_at: '2026-08-25T09:00:00.000Z', key_id: 'k1', access_channel: 'api', method: 'GET', endpoint: '/v1/api/channels', status_code: 200 }], has_more: true }) };
    }
    if (before === '2026-08-25T09:00:00.000Z') {
      return { ok: true, json: async () => ({ entries: [{ created_at: '2026-08-25T08:00:00.000Z', key_id: 'k1', access_channel: 'api', method: 'GET', endpoint: '/v1/api/channels', status_code: 200 }], has_more: false }) };
    }
    return { ok: true, json: async () => ({ entries: [], has_more: false }) };
  };

  const stubs = 'function authHeaders() { return {}; }\n';
  const combined = stubs + UTILS_JS + '\n' + I18N_JS + '\n' + API_MCP_JS + '\nmodule.exports = { loadAccessAudit };';
  const fn = new Function('module', 'document', 'window', 'fetch', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, fakeFetch, { getItem: () => null, setItem() {} });
  return { loadAccessAudit: mod.exports.loadAccessAudit, getEl, requestedUrls };
}

// =======================================================================
// Page 1 — no cursor sent, "Précédent" disabled, "Suivant" enabled
// (real hasMore:true from the fake response)
// =======================================================================
{
  const { loadAccessAudit, getEl, requestedUrls } = buildEnv();
  await loadAccessAudit();
  check('page 1 sends no real before cursor at all', !requestedUrls[0].includes('before='));
  check('page 1: "Pr\u00e9c\u00e9dent" is genuinely disabled, there\u2019s nowhere real to go back to', getEl('auditPrevBtn').disabled === true);
  check('page 1: "Suivant" is genuinely enabled — the real fake response said hasMore:true', getEl('auditNextBtn').disabled === false);
  check('the real page indicator shows page 1', getEl('auditPageInfo').textContent.includes('1'));
}

// =======================================================================
// "Suivant" — the real cursor sent is the LAST row's own created_at
// from the page just displayed, not some other value
// =======================================================================
{
  const { loadAccessAudit, getEl, requestedUrls } = buildEnv();
  await loadAccessAudit();
  await loadAccessAudit('next');
  check('"Suivant" genuinely sends the real last-row created_at from the previous page as the cursor', requestedUrls[1].includes('before=2026-08-25T09%3A00%3A00.000Z') || requestedUrls[1].includes('before=2026-08-25T09:00:00.000Z'));
  check('after "Suivant", the real page indicator advances to page 2', getEl('auditPageInfo').textContent.includes('2'));
  check('after "Suivant" onto the real last page (hasMore:false in the fake), "Suivant" becomes genuinely disabled', getEl('auditNextBtn').disabled === true);
  check('after "Suivant", "Pr\u00e9c\u00e9dent" becomes genuinely enabled — there really is a page to go back to', getEl('auditPrevBtn').disabled === false);
}

// =======================================================================
// "Pr\u00e9c\u00e9dent" — genuinely pops back to page 1, with no cursor,
// not stuck re-requesting page 2 forever
// =======================================================================
{
  const { loadAccessAudit, getEl, requestedUrls } = buildEnv();
  await loadAccessAudit();
  await loadAccessAudit('next');
  await loadAccessAudit('prev');
  check('"Pr\u00e9c\u00e9dent" genuinely sends no before cursor once back on real page 1', !requestedUrls[2].includes('before='));
  check('after "Pr\u00e9c\u00e9dent", the real page indicator genuinely returns to page 1', getEl('auditPageInfo').textContent.includes('1'));
  check('back on real page 1, "Pr\u00e9c\u00e9dent" is genuinely disabled again', getEl('auditPrevBtn').disabled === true);
}

// =======================================================================
// A filter change genuinely resets pagination back to page 1 — never
// mixes a stale cursor from a previous filter with a new one
// =======================================================================
{
  const { loadAccessAudit, getEl, requestedUrls } = buildEnv();
  await loadAccessAudit();
  await loadAccessAudit('next'); // now on real page 2, with a real cursor
  getEl('auditChannelFilter').value = 'mcp';
  await loadAccessAudit(); // simulates the real change-event handler firing plain loadAccessAudit()
  check('changing a real filter genuinely drops any real cursor from the previous page — no stale before sent', !requestedUrls[2].includes('before='));
  check('changing a real filter genuinely resets the real page indicator back to page 1', getEl('auditPageInfo').textContent.includes('1'));
  check('the real new filter value genuinely reaches the request', requestedUrls[2].includes('channel=mcp'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
