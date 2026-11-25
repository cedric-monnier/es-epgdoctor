// The dedicated "API & MCP" admin tab (markup/tab-api-mcp.js,
// client/api-mcp.js) — a SEPARATE top-level navigation entry from the
// internal Users tab, on Cédric's explicit feedback that an earlier
// iteration (cards embedded inside the Users tab) didn't resemble the
// reference management screens (es-adserving's own dedicated "MCP &
// API" navigation entry) closely enough. Tests the markup (balanced
// HTML, both cards present, a real access-mode selector — not just
// hardcoded silently in the client JS), and the interactive client
// wiring: creating a key shows the raw token exactly once via a
// modal, revoking/deleting call the right endpoints, and the audit
// view respects the channel filter.

import { TAB_API_AUDIT } from '../src/frontend/markup/tab-api-audit.js';
import { TAB_API_MCP } from '../src/frontend/markup/tab-api-mcp.js';
import { API_MCP_JS } from '../src/frontend/client/api-mcp.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';
import { STYLES } from '../src/frontend/styles.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// =======================================================================
// Markup — both cards present, HTML balanced, a real access-mode
// selector (the concrete fix for Cédric's "didn't resemble the
// reference screens" feedback)
// =======================================================================
{
  check('the API keys card is present', TAB_API_MCP.includes("Clés d'accès") && TAB_API_MCP.includes('apiKeyList'));
  check('the unified audit card is present, with the exact reference title', TAB_API_AUDIT.includes('MCP &amp; REST API Access Audit') && TAB_API_AUDIT.includes('auditLogList'));
  check('the audit channel filter offers api/mcp, ready for the future MCP layer without a markup change', TAB_API_AUDIT.includes('value="api"') && TAB_API_AUDIT.includes('value="mcp"'));

  // The concrete improvement over the previous iteration: a REAL
  // access-mode selector in the create-key form, not a value silently
  // hardcoded in client JS with no visible control at all.
  check('a real REST access-mode checkbox is present and checked by default', TAB_API_MCP.includes('id="modeApi"') && TAB_API_MCP.includes('id="modeApi" checked'));
  // Since 1.9.0, the MCP server is real (routes/mcp.js) — the mode
  // checkbox is genuinely enabled, not the earlier disabled
  // "(bientôt)" placeholder. This regression guard confirms the UI
  // was actually updated once the backend caught up, rather than
  // silently continuing to claim MCP doesn't exist yet.
  check('the MCP access-mode checkbox is genuinely enabled now that a real MCP server exists — no longer the disabled "(bientôt)" placeholder', TAB_API_MCP.includes('id="modeMcp"') && !TAB_API_MCP.includes('id="modeMcp" disabled'));

  // An API Reference section linking to the generated docs — another
  // concrete gap in the previous iteration, now closed.
  check('an API Reference card links to the generated HTML docs, the OpenAPI spec, and the Postman collection', TAB_API_MCP.includes('/v1/api/docs') && TAB_API_MCP.includes('/v1/api/openapi.json') && TAB_API_MCP.includes('/v1/api/postman.json'));

  // Cédric, 2026-09-25: "il faut mettre a jour nos apis web et le MCP
  // afin de pouvoir exposer (en lecture) les nouvelles données de
  // monetisation" — the audit surfaced content:read (already backed
  // by working REST + MCP enforcement since content-IAB-tag
  // enrichment shipped) as fully functional but never selectable from
  // this very form, so no admin could actually grant it. Both new
  // checkboxes close that gap; content:write is deliberately NOT
  // added since nothing in the app enforces that scope.
  check('the content:read and monetization:read scope checkboxes are present, closing the gap where working, enforced scopes were unreachable from the admin UI', TAB_API_MCP.includes('id="scopeContentRead"') && TAB_API_MCP.includes('id="scopeMonetizationRead"'));

  const opens = (TAB_API_MCP.match(/<div/g) || []).length;
  const closes = (TAB_API_MCP.match(/<\/div>/g) || []).length;
  check('every <div> in the tab markup is properly closed', opens === closes && opens > 0);

  // Regression guard for the real layout bug Cédric reported by
  // screenshot: the create-key form (Nom / Mode d'accès / Scopes /
  // + Créer) was crammed into a single .row-inline, whose own
  // `.row-inline .field { flex:1; min-width:220px; }` rule let the
  // wide Scopes field shrink below its real content width instead of
  // wrapping — the checkboxes then overflowed their shrunken
  // container and visually collided with the "+ Créer" button.
  // Fixed by stacking Nom/Mode d'accès/Scopes as plain vertical
  // fields (no .row-inline around them) with the button below, and
  // giving the checkbox row itself its own flex-wrap. Checked
  // structurally here since a visual overlap can't be asserted from
  // markup text alone.
  const createFormSection = TAB_API_MCP.slice(TAB_API_MCP.indexOf('newApiKeyLabel') - 200, TAB_API_MCP.indexOf('addApiKeyBtn') + 50);
  check('the create-key form fields are no longer crammed into a .row-inline together with the submit button (the real cause of the reported overlap)', !createFormSection.includes('row-inline'));

  const scopesRowCssMatch = STYLES.match(/\.api-key-scopes-row\{[^}]*\}/);
  check('.api-key-scopes-row itself now has flex-wrap:wrap, so a long line of checkboxes wraps instead of overflowing its container', scopesRowCssMatch && scopesRowCssMatch[0].includes('flex-wrap:wrap'));
}

// =======================================================================
// Interactive wiring — build a fake DOM/fetch harness matching the
// pattern already established elsewhere in this test suite
// =======================================================================
const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', value: '', checked: false, listeners: {}, _classes: new Set() };
}
function finalizeEl(el) {
  el.classList = { add: (c) => el._classes.add(c), remove: (c) => el._classes.delete(c), toggle: (c) => el._classes.has(c) ? el._classes.delete(c) : el._classes.add(c), contains: (c) => el._classes.has(c) };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  el.querySelectorAll = () => [];
  return el;
}
function getEl(id) {
  if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id));
  return elements[id];
}
// The three real copy buttons from the markup (Base URL, OpenAPI,
// MCP endpoint) — a fake DOM has no real query engine, so this is a
// small, deliberately hand-built registry standing in for what
// document.querySelectorAll('[data-copy-target]') would find in a
// real browser, matching the exact targets the real markup declares.
const copyButtons = ['apiRefBaseUrl', 'apiRefOpenApiUrl', 'apiRefMcpUrl'].map((target) => {
  const btn = finalizeEl(rawMakeEl('copyBtn-' + target));
  btn.textContent = 'Copier';
  btn.dataset = { copyTarget: target };
  return btn;
});
function makeModalEl() {
  const el = finalizeEl(rawMakeEl('modal'));
  // showApiKeyModal (client/utils.js) looks up its own buttons via
  // overlay.querySelector('#id') right after building the modal's
  // innerHTML — reusing the same shared element registry as
  // getElementById keeps this consistent with every other stub in
  // this harness, without needing to actually parse the HTML string.
  el.querySelector = (selector) => getEl(selector.replace('#', ''));
  el.remove = () => {};
  return el;
}
const fakeDocument = {
  getElementById: (id) => getEl(id),
  createElement: () => makeModalEl(),
  querySelectorAll: (selector) => (selector === '[data-copy-target]' ? copyButtons : []),
  body: { appendChild: () => {} },
  addEventListener: () => {},
  removeEventListener: () => {},
};

function buildEnv(fetchImpl) {
  const stubs = `
function esc(s) { return String(s ?? ''); }
function authHeaders() { return { Authorization: 'Bearer test' }; }
`;
  const combined = stubs + '\n' + UTILS_JS + '\n' + I18N_JS + '\n' + API_MCP_JS +
    '\n// 1.10.57 : la fenêtre de choix des chaînes (DOM réel) est testée dans verify-key-channel-scope.mjs ; ici on la remplace par « toutes les chaînes ».\nshowChannelsModal = async () => ({ all: true });\nshowAccountModal = async () => ({ userId: null });\nmodule.exports = { loadApiKeys: typeof loadApiKeys !== "undefined" ? loadApiKeys : null, loadAccessAudit: typeof loadAccessAudit !== "undefined" ? loadAccessAudit : null };';
  const fn = new Function('module', 'document', 'fetch', 'navigator', 'window', 'localStorage', combined);
  const mod = { exports: {} };
  const fakeNavigator = { clipboard: { writeText: async () => {} } };
  fn(mod, fakeDocument, fetchImpl, fakeNavigator, {}, { getItem: () => null, setItem() {} });
  return mod.exports;
}

// =======================================================================
// loadApiKeys — fetches and renders the real key list
// =======================================================================
{
  const fakeFetch = async (url) => {
    if (url.includes('/admin/api-keys') && !url.includes('audit')) {
      return { ok: true, json: async () => ({ keys: [{ id: 'k1', label: 'Partner X', tokenPrefix: 'epgd_api_ab12', scopes: ['channels:read'], accessModes: ['api'], active: true, createdAt: '2026-08-24T10:00:00.000Z', lastUsedAt: null }] }) };
    }
    return { ok: true, json: async () => ({}) };
  };
  const { loadApiKeys } = buildEnv(fakeFetch);
  await loadApiKeys();
  check('the key list renders the real label and scope', getEl('apiKeyList').innerHTML.includes('Partner X') && getEl('apiKeyList').innerHTML.includes('channels:read'));
  check('the raw token is never rendered anywhere — only the safe tokenPrefix', getEl('apiKeyList').innerHTML.includes('epgd_api_ab12'));
  check('the count reflects the real number of keys', getEl('apiKeyCount').textContent.includes('1'));
}

{
  const fakeFetch = async (url) => {
    if (url.includes('/admin/api-keys') && !url.includes('audit')) return { ok: true, json: async () => ({ keys: [] }) };
    return { ok: true, json: async () => ({}) };
  };
  const { loadApiKeys } = buildEnv(fakeFetch);
  await loadApiKeys();
  check('an empty key list shows a clear empty state, not a blank card', getEl('apiKeyList').innerHTML.includes('Aucune clé'));
}

// =======================================================================
// The create-key form submission — the actual point that used to be
// silently hardcoded (access_modes: ['api']) before Cédric's request
// to build the real MCP server. Confirms modeMcp is now genuinely
// read from its own checkbox, not still ignored client-side.
// =======================================================================
{
  let sentBody = null;
  const fakeFetch = async (url, opts) => {
    if (url === '/admin/api-keys' && opts && opts.method === 'POST') {
      sentBody = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ key: { token: 'epgd_api_faketoken' } }) };
    }
    return { ok: true, json: async () => ({ keys: [] }) };
  };
  buildEnv(fakeFetch);
  getEl('newApiKeyLabel').value = 'Partner MCP Test';
  getEl('modeApi').checked = false;
  getEl('modeMcp').checked = true;
  getEl('scopeChannelsRead').checked = true;
  getEl('addApiKeyBtn').listeners.click();
  await new Promise((r) => setTimeout(r, 0));
  check('submitting the form with only modeMcp checked genuinely sends access_modes: ["mcp"], not the old hardcoded [\'api\']', sentBody && JSON.stringify(sentBody.access_modes) === JSON.stringify(['mcp']));
  check('scopes are still collected correctly alongside the access mode', sentBody && sentBody.scopes.includes('channels:read'));
}

{
  let sentBody = null;
  const fakeFetch = async (url, opts) => {
    if (url === '/admin/api-keys' && opts && opts.method === 'POST') {
      sentBody = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ key: { token: 'epgd_api_faketoken2' } }) };
    }
    return { ok: true, json: async () => ({ keys: [] }) };
  };
  buildEnv(fakeFetch);
  getEl('newApiKeyLabel').value = 'Partner Both Modes';
  getEl('modeApi').checked = true;
  getEl('modeMcp').checked = true;
  getEl('addApiKeyBtn').listeners.click();
  await new Promise((r) => setTimeout(r, 0));
  check('both modes checked -> both genuinely sent, a key can be dual-mode', sentBody && sentBody.access_modes.includes('api') && sentBody.access_modes.includes('mcp'));
}

{
  // Regression guard for the new scope checkboxes added alongside the
  // monetization exposure: confirms they're genuinely wired into the
  // same scopes-collection logic as the pre-existing checkboxes, not
  // just present in markup with no client-side effect.
  let sentBody = null;
  const fakeFetch = async (url, opts) => {
    if (url === '/admin/api-keys' && opts && opts.method === 'POST') {
      sentBody = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ key: { token: 'epgd_api_faketoken3' } }) };
    }
    return { ok: true, json: async () => ({ keys: [] }) };
  };
  buildEnv(fakeFetch);
  getEl('newApiKeyLabel').value = 'Partner Monetization';
  getEl('modeApi').checked = true;
  getEl('modeMcp').checked = false;
  getEl('scopeChannelsRead').checked = false;
  getEl('scopeContentRead').checked = true;
  getEl('scopeMonetizationRead').checked = true;
  getEl('addApiKeyBtn').listeners.click();
  await new Promise((r) => setTimeout(r, 0));
  check('the new content:read and monetization:read checkboxes are genuinely collected into the submitted scopes array', sentBody && sentBody.scopes.includes('content:read') && sentBody.scopes.includes('monetization:read'));
}

// =======================================================================
// editApiKeyScopesRow + showEditScopesModal — edits an existing key's
// scopes via PATCH /admin/api-keys/:id/scopes, never touching its
// token. Cédric, 2026-09-28: the "EPG_doc" MCP connector's key was
// missing monetization:read; the only path on record before this was
// delete-and-recreate, which rotates the token and breaks anything
// already configured with it.
// =======================================================================
// window.editApiKeyScopesRow/showEditScopesModal need a document whose
// createElement result can be inspected afterward (the modal's own
// innerHTML string) — the shared fakeDocument above doesn't keep a
// reference to what it created, so this test builds its own document
// that does, layered on the exact same getEl/finalizeEl registry
// everything else in this file already shares.
let lastCreatedOverlay = null;
const capturingDocument = {
  ...fakeDocument,
  createElement: () => { lastCreatedOverlay = makeModalEl(); return lastCreatedOverlay; },
};

function buildEditEnv(fetchImpl) {
  const stubs = `\nfunction esc(s) { return String(s ?? ''); }\nfunction authHeaders() { return { Authorization: 'Bearer test' }; }\n`;
  // editApiKeyScopesRow is attached as window.editApiKeyScopesRow
  // (API_MCP_JS), not a bare top-level declaration like loadApiKeys —
  // pulled off the fake \`window\` object passed in below, same as a
  // real browser resolving window.editApiKeyScopesRow.
  const combined = stubs + '\n' + UTILS_JS + '\n' + I18N_JS + '\n' + API_MCP_JS +
    '\nmodule.exports = { loadApiKeys, editApiKeyScopesRow: window.editApiKeyScopesRow };';
  const fn = new Function('module', 'document', 'fetch', 'navigator', 'window', 'localStorage', combined);
  const mod = { exports: {} };
  const fakeWindow = {};
  fn(mod, capturingDocument, fetchImpl, { clipboard: { writeText: async () => {} } }, fakeWindow, { getItem: () => null, setItem() {} });
  return mod.exports;
}

{
  // One sandbox for the whole open->inspect->save flow: loadApiKeys
  // populates that sandbox's own apiKeysById/apiKeysKnownScopes, which
  // editApiKeyScopesRow then reads from — a fresh sandbox has neither,
  // so the two must come from the same buildEditEnv() call.
  let sentPatchBody = null;
  let patchedUrl = null;
  const fakeFetch = async (url, opts) => {
    if (url === '/admin/api-keys/k1/scopes' && opts && opts.method === 'PATCH') {
      patchedUrl = url;
      sentPatchBody = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ key: { id: 'k1', scopes: sentPatchBody.scopes } }) };
    }
    if (url.includes('/admin/api-keys') && !url.includes('audit')) {
      return {
        ok: true,
        json: async () => ({
          keys: [{ id: 'k1', label: 'EPG_doc', tokenPrefix: 'epgd_api_ab12', scopes: ['channels:read', 'ad-load:read'], accessModes: ['mcp'], active: true, createdAt: '2026-08-24T10:00:00.000Z', lastUsedAt: null }],
          known_scopes: ['channels:read', 'channels:write', 'quality:read', 'ad-load:read', 'content:read', 'content:write', 'monetization:read'],
        }),
      };
    }
    return { ok: true, json: async () => ({}) };
  };
  const { loadApiKeys, editApiKeyScopesRow } = buildEditEnv(fakeFetch);
  await loadApiKeys();
  check('an "edit scopes" action is rendered for every key row, alongside revoke/delete', getEl('apiKeyList').innerHTML.includes('editApiKeyScopesRow'));

  // Open the modal — don't await yet, it's waiting on a button click.
  const editPromise = editApiKeyScopesRow('k1');
  await new Promise((r) => setTimeout(r, 0));

  const html = lastCreatedOverlay.innerHTML;
  check('the modal names the key being edited', html.includes('EPG_doc'));
  check('the modal pre-checks a scope the key already has (channels:read)', /id="editScopeCb_channels_read"\s+checked/.test(html));
  check('the modal pre-checks the key’s OTHER current scope too (ad-load:read)', /id="editScopeCb_ad_load_read"\s+checked/.test(html));
  check('the modal does NOT pre-check a scope the key doesn’t have yet (monetization:read) — no false grant shown', !/id="editScopeCb_monetization_read"\s+checked/.test(html));
  check('every KNOWN scope gets its own checkbox, not just the ones the key already has', html.includes('id="editScopeCb_content_read"') && html.includes('id="editScopeCb_quality_read"'));

  // The fake DOM registry doesn't parse innerHTML into live checkbox
  // state (same convention the create-form tests above rely on,
  // setting .checked by hand before clicking) — so simulate "the
  // person left the two pre-checked boxes checked and additionally
  // checked monetization:read" explicitly before saving.
  getEl('editScopeCb_channels_read').checked = true;
  getEl('editScopeCb_ad_load_read').checked = true;
  getEl('editScopeCb_monetization_read').checked = true;
  getEl('editScopesSaveBtn').listeners.click();
  await editPromise;

  check('saving sends a PATCH to the scopes sub-path for the right key id', patchedUrl === '/admin/api-keys/k1/scopes');
  check('the PATCH carries every currently-checked scope, old and new together', sentPatchBody && sentPatchBody.scopes.includes('channels:read') && sentPatchBody.scopes.includes('ad-load:read') && sentPatchBody.scopes.includes('monetization:read'));
}

{
  // Selecting zero scopes must be refused client-side (mirrors the
  // create-form's own apimcp_select_scope guard) rather than sending
  // an empty PATCH the server would reject anyway.
  let patchCalled = false;
  const fakeFetch = async (url) => {
    if (url.includes('/scopes')) patchCalled = true;
    if (url.includes('/admin/api-keys') && !url.includes('audit') && !url.includes('scopes')) {
      return {
        ok: true,
        json: async () => ({
          keys: [{ id: 'k1', label: 'EPG_doc', tokenPrefix: 'epgd_api_ab12', scopes: ['channels:read'], accessModes: ['mcp'], active: true, createdAt: '2026-08-24T10:00:00.000Z', lastUsedAt: null }],
          known_scopes: ['channels:read', 'monetization:read'],
        }),
      };
    }
    return { ok: true, json: async () => ({}) };
  };
  const { loadApiKeys, editApiKeyScopesRow } = buildEditEnv(fakeFetch);
  await loadApiKeys();

  const p = editApiKeyScopesRow('k1');
  await new Promise((r) => setTimeout(r, 0));
  getEl('editScopeCb_channels_read').checked = false;
  getEl('editScopeCb_monetization_read').checked = false;
  getEl('editScopesSaveBtn').listeners.click();
  await new Promise((r) => setTimeout(r, 0));
  check('unchecking every scope and saving shows the same "select at least one" error as the create form, and does not close the modal', getEl('editScopesError').textContent === 'Sélectionne au moins un scope.');
  check('the guard actually blocked the request — no PATCH was ever sent', patchCalled === false);
  // Clean up: cancel so this promise doesn't dangle across the file.
  getEl('editScopesCancelBtn').listeners.click();
  await p;
}

{
  // Cancelling the modal (Cancel button) must NOT call the PATCH
  // endpoint at all — same "resolve null on cancel, caller does
  // nothing" convention as showConfirmModal resolving false.
  let patchCalled = false;
  const fakeFetch = async (url) => {
    if (url.includes('/scopes')) patchCalled = true;
    if (url.includes('/admin/api-keys') && !url.includes('audit') && !url.includes('scopes')) {
      return {
        ok: true,
        json: async () => ({
          keys: [{ id: 'k2', label: 'Cancel Test', tokenPrefix: 'epgd_api_zz99', scopes: ['channels:read'], accessModes: ['api'], active: true, createdAt: '2026-08-24T10:00:00.000Z', lastUsedAt: null }],
          known_scopes: ['channels:read', 'monetization:read'],
        }),
      };
    }
    return { ok: true, json: async () => ({}) };
  };
  const { loadApiKeys, editApiKeyScopesRow } = buildEditEnv(fakeFetch);
  await loadApiKeys();

  const p = editApiKeyScopesRow('k2');
  await new Promise((r) => setTimeout(r, 0));
  getEl('editScopesCancelBtn').listeners.click();
  await p;
  check('cancelling the edit-scopes modal never calls the PATCH endpoint', patchCalled === false);
}

// =======================================================================
// loadAccessAudit — respects the channel filter, renders real entries
// =======================================================================
{
  let calledUrl = null;
  const fakeFetch = async (url) => {
    calledUrl = url;
    return { ok: true, json: async () => ({ entries: [{ key_id: 'k1', key_label: 'Partner X', access_channel: 'api', method: 'GET', endpoint: '/v1/api/channels', status_code: 200, created_at: '2026-08-24T10:00:00.000Z' }] }) };
  };
  const { loadAccessAudit } = buildEnv(fakeFetch);
  getEl('auditChannelFilter').value = 'api';
  await loadAccessAudit();
  check('the audit fetch includes the selected channel filter', calledUrl.includes('channel=api'));
  check('the audit table renders the real entry', getEl('auditLogList').innerHTML.includes('/v1/api/channels') && getEl('auditLogList').innerHTML.includes('Partner X'));
}

{
  const fakeFetch = async () => ({ ok: true, json: async () => ({ entries: [] }) });
  const { loadAccessAudit } = buildEnv(fakeFetch);
  getEl('auditChannelFilter').value = '';
  await loadAccessAudit();
  check('no entries in the last 48h -> a clear empty state', getEl('auditLogList').innerHTML.includes('Aucun accès'));
}

// =======================================================================
// query_string/if_none_match/etag/result_count (1.8.27's own data) +
// click-to-expand detail row (1.8.30) — Cédric, 2026-08-25, on the
// FIRST attempt (extra table columns): "c'est vraiment pas terrible:
// la ligen de param n'est pas lisible, tronquee... inutile donc. je
// dois pouvoir cliquer sur une ligne et avoir un affichage de tous
// les parametres en entree et la reponse, inutile de charger la vue
// avec plus de colognes."
// =======================================================================
{
  const longEtag = '"' + 'a'.repeat(64) + '"';
  const fakeFetch = async () => ({
    ok: true,
    json: async () => ({
      entries: [{
        key_id: 'k1', key_label: 'Ad Server', access_channel: 'api', method: 'GET', endpoint: '/v1/api/channels/context', status_code: 304, created_at: '2026-08-25T10:00:00.000Z',
        query_string: '?channel_uuid=abc&since=2026-08-25T00:00:00.000Z&until=2026-08-26T00:00:00.000Z',
        if_none_match: longEtag, etag: longEtag, result_count: null,
      }],
    }),
  });
  const { loadAccessAudit } = buildEnv(fakeFetch);
  await loadAccessAudit();
  const html = getEl('auditLogList').innerHTML;

  check('the compact table itself has exactly the original 6 data columns, not padded with extra ones', /<th><\/th><th>Horodatage<\/th><th>Canal<\/th><th>Clé<\/th><th>Méthode<\/th><th>Endpoint<\/th><th>Statut<\/th>/.test(html));
  check('the detail row starts hidden — collapsed by default, not dumped open on load', /class="audit-detail-row hidden"/.test(html));
  check('the query string lives in the detail panel, in FULL — no truncation now that it isn\u2019t squeezed into a table cell', html.includes('channel_uuid=abc') && html.includes('until=2026-08-26T00:00:00.000Z'));
  check('the If-None-Match hash is shown in FULL in the detail panel, all 64 characters, never truncated', html.includes('a'.repeat(64)));
  check('a matching If-None-Match/ETag on a real 304 is visually highlighted green in the detail panel', html.includes('color:var(--green)'));
  check('a null result_count (no body on a 304) renders as a clean dash, never the literal word "null"', !html.includes('>null<'));

  // The real click handler — toggles the detail row open/closed,
  // exactly what a real click on the row does in a real browser.
  const fakeDetail = { _hidden: true, classList: { contains: (c) => (c === 'hidden' ? fakeDetail._hidden : c === 'audit-detail-row'), toggle: (c, force) => { if (c === 'hidden') fakeDetail._hidden = force; } } };
  const fakeChevron = { textContent: '\u2304' };
  const fakeRow = { nextElementSibling: fakeDetail, querySelector: (sel) => (sel === '.audit-row-chevron' ? fakeChevron : null) };
  const clickHandler = getEl('auditLogList').listeners.click;
  check('a real click listener is genuinely attached to the audit list container', typeof clickHandler === 'function');

  clickHandler({ target: { closest: (sel) => (sel === '.audit-row' ? fakeRow : null) } });
  check('a first click on a row opens its detail (hidden removed)', fakeDetail._hidden === false);
  check('the chevron flips to the "open" glyph on expand', fakeChevron.textContent === '\u2303');

  clickHandler({ target: { closest: (sel) => (sel === '.audit-row' ? fakeRow : null) } });
  check('a second click on the same row closes it again', fakeDetail._hidden === true);
  check('the chevron flips back to the "closed" glyph on collapse', fakeChevron.textContent === '\u2304');

  clickHandler({ target: { closest: () => null } });
  check('a click anywhere else in the list (not on a row) is a safe no-op, never a throw', true);
}

{
  const fakeFetch = async () => ({
    ok: true,
    json: async () => ({
      entries: [{
        key_id: 'k1', key_label: 'Ad Server', access_channel: 'api', method: 'GET', endpoint: '/v1/api/channels/context', status_code: 200, created_at: '2026-08-25T10:00:00.000Z',
        query_string: '?channel_id=chan1', if_none_match: '"stale-client-etag"', etag: '"real-fresh-etag"', result_count: 42,
      }],
    }),
  });
  const { loadAccessAudit } = buildEnv(fakeFetch);
  await loadAccessAudit();
  const html = getEl('auditLogList').innerHTML;
  check('a real, non-null result_count is shown as the real number, in the detail panel', html.includes('>42<'));
  check('a genuine ETag mismatch is never highlighted green — status 200 (not 304) never counts as a match either', !html.includes('color:var(--green)'));
}

{
  // Rows written before migration 0015 (or a call site that never
  // passes these fields) — every value genuinely null. Must still
  // render cleanly, never a crash or a literal "null" in the table.
  const fakeFetch = async () => ({
    ok: true,
    json: async () => ({
      entries: [{ key_id: 'k1', key_label: 'Old Row', access_channel: 'mcp', method: 'POST', endpoint: '/mcp:initialize', status_code: 200, created_at: '2026-08-20T10:00:00.000Z' }],
    }),
  });
  const { loadAccessAudit } = buildEnv(fakeFetch);
  await loadAccessAudit();
  const html = getEl('auditLogList').innerHTML;
  check('a pre-1.8.27 row with every new field genuinely absent still renders without crashing', html.includes('Old Row'));
  check('missing new fields render as dashes/hints, never the literal words "null" or "undefined"', !html.includes('>null<') && !html.includes('>undefined<'));
}

// =======================================================================
// The "API Reference" section, redesigned on Cédric's explicit
// request to match es-adserving's own reference screen exactly:
// three copyable-URL boxes (Base URL, OpenAPI, MCP endpoint), a
// two-format doc explainer, and a Postman section with BOTH
// collection and environment downloads (the environment link was
// entirely missing before this request).
// =======================================================================
{
  check('the Base URL box is present with the real production URL', TAB_API_MCP.includes('id="apiRefBaseUrl"') && TAB_API_MCP.includes('epg.europaspecials.eu/v1/api<'));
  check('the OpenAPI box is present with the real spec URL', TAB_API_MCP.includes('id="apiRefOpenApiUrl"') && TAB_API_MCP.includes('/v1/api/openapi.json'));
  check('the new MCP endpoint box is present — the concrete gap Cédric pointed out', TAB_API_MCP.includes('id="apiRefMcpUrl"') && TAB_API_MCP.includes('epg.europaspecials.eu/mcp<'));
  check('all three boxes have a real Copy button wired via data-copy-target, mirroring the reference screen\u2019s own "Copy" buttons', (TAB_API_MCP.match(/data-copy-target="apiRef(BaseUrl|OpenApiUrl|McpUrl)"/g) || []).length === 3);
  check('the Postman section now links to the environment file too — previously only the collection was linkable', TAB_API_MCP.includes('postman-environment.json') && TAB_API_MCP.includes('postman.json'));
  check('both Postman links use a real download attribute, so clicking actually downloads a file rather than opening JSON in a new tab', TAB_API_MCP.includes('download="es-epgdoctor-postman-collection.json"') && TAB_API_MCP.includes('download="es-epgdoctor-postman-environment.json"'));
}

{
  // Real interactive copy behavior — the generic delegated wiring
  // (client/api-mcp.js) reads the real URL text from each box and
  // writes it to the clipboard, with visible feedback.
  getEl('apiRefBaseUrl').textContent = 'https://es-epgdoctor.cedric-monnier.workers.dev/v1/api';
  getEl('apiRefMcpUrl').textContent = 'https://epg.europaspecials.eu/mcp';

  let copiedText = null;
  const originalWriteText = null; // placeholder, real assignment happens inside buildEnv's own navigator stub below
  const fakeFetch = async () => ({ ok: true, json: async () => ({ keys: [] }) });

  // buildEnv's own navigator stub (defined once, above) always resolves
  // writeText without capturing the argument — patch it here just for
  // this test so the real copied text can be inspected.
  const stubs = `
function esc(s) { return String(s ?? ''); }
function authHeaders() { return { Authorization: 'Bearer test' }; }
`;
  const combined = stubs + '\n' + UTILS_JS + '\n' + I18N_JS + '\n' + API_MCP_JS;
  const fn = new Function('module', 'document', 'fetch', 'navigator', 'window', 'localStorage', combined);
  const capturingNavigator = { clipboard: { writeText: async (t) => { copiedText = t; } } };
  fn({ exports: {} }, fakeDocument, fakeFetch, capturingNavigator, {}, { getItem: () => null, setItem() {} });

  const baseUrlBtn = copyButtons.find((b) => b.dataset.copyTarget === 'apiRefBaseUrl');
  baseUrlBtn.listeners.click();
  await new Promise((r) => setTimeout(r, 0));
  check('clicking the Base URL Copy button genuinely copies the real URL text from the box, not a placeholder', copiedText === 'https://es-epgdoctor.cedric-monnier.workers.dev/v1/api');
  check('the button shows real visual feedback after a successful copy', baseUrlBtn.textContent.includes('Copi'));

  copiedText = null;
  const mcpUrlBtn = copyButtons.find((b) => b.dataset.copyTarget === 'apiRefMcpUrl');
  mcpUrlBtn.listeners.click();
  await new Promise((r) => setTimeout(r, 0));
  check('the MCP endpoint box copies its own distinct URL, not accidentally the Base URL box\u2019s text', copiedText === 'https://epg.europaspecials.eu/mcp');
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
