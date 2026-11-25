// The real i18n infrastructure (client/i18n.js) and its first
// end-to-end slice — the app shell (header/tabs/login) — Cédric,
// 2026-08-25: "ensuite il faudrait rendre toute l'interafce
// multilangue et supporter l'anglais et le francias, via un
// selecteur dans el header." Agreed scope for this delivery: the
// real mechanism, working completely for the shell — not the whole
// app (a much larger, multi-delivery undertaking).

import { I18N_JS } from '../src/frontend/client/i18n.js';
import { HEAD, HEADER, GATE, CHANNEL_SIDEBAR, TABS_NAV } from '../src/frontend/markup/shell.js';
// Globaux définis ailleurs dans l'app réelle (sources.js, onglet Monétisation) : stubs pour ces tests isolés.
const TEST_CHANNELS_PRE = 'function allDistributionPlatforms() { return []; }\nfunction refreshMonetizationTab() {}\nvar window = (typeof window !== \"undefined\") ? window : {};\n';


let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeEl(tag) {
  return { tag, textContent: '', title: '', placeholder: '', dataset: {} };
}

function buildEnv(storedLocale) {
  const store = storedLocale ? { es_locale: storedLocale } : {};
  const fakeLocalStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } };
  // A tiny real fake DOM: elements carrying data-i18n/-title/-placeholder,
  // discoverable via querySelectorAll('[data-i18n]') the same way the
  // real applyI18n() looks for them.
  const dataI18nEls = [];
  const dataTitleEls = [];
  const dataPlaceholderEls = [];
  const dataHtmlEls = [];
  const fakeDocument = {
    querySelectorAll: (sel) => {
      if (sel === '[data-i18n]') return dataI18nEls;
      if (sel === '[data-i18n-title]') return dataTitleEls;
      if (sel === '[data-i18n-placeholder]') return dataPlaceholderEls;
      if (sel === '[data-i18n-html]') return dataHtmlEls;
      return [];
    },
  };
  const combined = I18N_JS + '\nmodule.exports = { t, getLocale, setLocale, applyI18n };';
  const fn = new Function('module', 'localStorage', 'document', combined);
  const mod = { exports: {} };
  fn(mod, fakeLocalStorage, fakeDocument);
  return { ...mod.exports, store, dataI18nEls, dataTitleEls, dataPlaceholderEls, dataHtmlEls };
}

// =======================================================================
// t() / getLocale() / setLocale() — the core mechanism
// =======================================================================
{
  const { t, getLocale } = buildEnv();
  check('with nothing stored yet, the default locale is genuinely French', getLocale() === 'fr');
  check('t() returns the real French string by default', t('gate_submit') === 'Entrer');
}

{
  const { t, setLocale, getLocale, store } = buildEnv();
  setLocale('en');
  check('setLocale genuinely switches the current locale', getLocale() === 'en');
  check('t() now returns the real English string, not the French one', t('gate_submit') === 'Enter');
  check('the choice is genuinely persisted to localStorage under the real es_locale key', store.es_locale === 'en');
}

{
  const { getLocale, t } = buildEnv('en');
  check('a previously-stored "en" choice is genuinely restored on a fresh load (simulating a page reload)', getLocale() === 'en');
  check('t() reflects that restored choice immediately, without an explicit setLocale call', t('gate_submit') === 'Enter');
}

{
  const { t } = buildEnv();
  check('an unknown key never throws and never returns undefined — it echoes the raw key back, a visible signal rather than a silent blank', t('this_key_does_not_exist') === 'this_key_does_not_exist');
}

{
  const { t } = buildEnv('en');
  // A key genuinely missing its own English translation must still
  // fall back to French rather than showing nothing — every current
  // key in the real dictionary has both, but the mechanism itself
  // must be defensive against a future omission.
  const combined = I18N_JS.replace("theme_toggle_title: { fr: 'Changer de thème', en: 'Switch theme' },", "theme_toggle_title: { fr: 'Changer de thème' },") + '\nmodule.exports = { t };';
  const fn = new Function('module', 'localStorage', 'document', combined);
  const mod = { exports: {} };
  fn(mod, { getItem: () => 'en', setItem() {} }, { querySelectorAll: () => [] });
  check('a key with a missing English entry falls back to its real French value rather than showing nothing', mod.exports.t('theme_toggle_title') === 'Changer de thème');
}

// =======================================================================
// applyI18n() — the real DOM-walking translator for the static shell
// =======================================================================
{
  const { applyI18n, dataI18nEls, dataTitleEls, dataPlaceholderEls, dataHtmlEls } = buildEnv('en');
  const textEl = makeFakeEl('span');
  textEl.dataset.i18n = 'gate_submit';
  dataI18nEls.push(textEl);

  const titleEl = makeFakeEl('button');
  titleEl.dataset.i18nTitle = 'theme_toggle_title';
  dataTitleEls.push(titleEl);

  const placeholderEl = makeFakeEl('input');
  placeholderEl.dataset.i18nPlaceholder = 'gate_key_placeholder';
  dataPlaceholderEls.push(placeholderEl);

  // Cédric, 2026-08-25 (onglet API & MCP) — certaines descriptions
  // contiennent volontairement des références techniques inline
  // (<code>...</code>) que data-i18n (textContent) échapperait
  // littéralement.
  const htmlEl = makeFakeEl('p');
  htmlEl.dataset.i18nHtml = 'apimcp_two_doc_formats_desc';
  dataHtmlEls.push(htmlEl);

  applyI18n();

  check('applyI18n genuinely sets textContent from a real data-i18n attribute', textEl.textContent === 'Enter');
  check('applyI18n genuinely sets the title attribute from data-i18n-title', titleEl.title === 'Switch theme');
  check('applyI18n genuinely sets the placeholder from data-i18n-placeholder', placeholderEl.placeholder === 'Access key');
  check('applyI18n genuinely sets real innerHTML (not escaped textContent) from data-i18n-html — the real inline <code> markup survives, unescaped', htmlEl.innerHTML.includes('<code>openapi.json</code>'));
}

// =======================================================================
// The real shell markup — every data-i18n attribute genuinely
// references a real key in the dictionary, no orphaned references
// =======================================================================
{
  const allMarkup = HEAD + HEADER + GATE + CHANNEL_SIDEBAR + TABS_NAV;
  const usedKeys = new Set();
  for (const m of allMarkup.matchAll(/data-i18n(?:-title|-placeholder|-html)?="([^"]+)"/g)) usedKeys.add(m[1]);
  check('the real shell markup genuinely uses at least one translation key', usedKeys.size > 0);

  const { t } = buildEnv('en');
  let allResolve = true;
  for (const key of usedKeys) {
    if (t(key) === key) { allResolve = false; console.log('  missing dictionary entry for key: ' + key); }
  }
  check('every data-i18n key actually referenced in the real shell markup has a real matching dictionary entry, none orphaned', allResolve);
}

{
  check('the header genuinely has a real locale selector, with both FR and EN as real options', HEADER.includes('id="localeSelect"') && HEADER.includes('value="fr"') && HEADER.includes('value="en"'));
}

// =======================================================================
// The real dynamic strings auth.js itself builds (session line,
// presence, invalid-key error) — genuinely translated, not just the
// static shell markup covered above
// =======================================================================
{
  const { AUTH_JS } = await import('../src/frontend/client/auth.js');

  function makeFakeEl(id) {
    const el = { id, textContent: '', innerHTML: '', title: '', listeners: {}, _classes: new Set(['hidden']) };
    el.setAttribute = (n, v) => { el._attrs = el._attrs || {}; el._attrs[n] = v; };
    el.classList = {
      add: (c) => el._classes.add(c), remove: (c) => el._classes.delete(c),
      toggle: (c, force) => { const s = force !== undefined ? force : !el._classes.has(c); if (s) el._classes.add(c); else el._classes.delete(c); },
      contains: (c) => el._classes.has(c),
    };
    el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
    return el;
  }
  const elements = {};
  function getEl(id) { return elements[id] || (elements[id] = makeFakeEl(id)); }
  const fakeDocument = { getElementById: (id) => getEl(id), querySelector: () => makeFakeEl('gate-p'), querySelectorAll: () => [] };
  // Simulates a page already reloaded once after picking English —
  // the real, realistic path (setLocale + location.reload) rather
  // than switching mid-session.
  const fakeLocalStorage = { setItem: () => {}, getItem: (k) => (k === 'es_locale' ? 'en' : null), removeItem: () => {} };
  const fakeFetch = async () => ({ ok: true, json: async () => ({ authorized: true, isMaster: false, canAddChannels: true, name: 'Alice' }) });
  const stubs = `
const STORAGE_KEY = 'epgdoctor_key';
let CURRENT_KEY = null, IS_MASTER = false, CAN_ADD_CHANNELS = true;
function $(id) { return document.getElementById(id); }
function loadUsers() {}
function loadApiKeys() {}
function loadAccessAudit() {}
function loadSources() {}
function refreshPresence() {}
`;
  const combined = stubs + '\n' + I18N_JS + '\n' + AUTH_JS + '\nmodule.exports = { enterWithKey };';
  const fn = new Function('module', 'document', 'fetch', 'localStorage', 'location', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeFetch, fakeLocalStorage, { search: '' });
  await mod.exports.enterWithKey('sometoken');

  check('with English chosen and persisted, a real non-master login shows the real English session line, not French', getEl('sessionLine').textContent === 'Signed in as Alice.');
}

// =======================================================================
// Onglet Check (client/doctor-run.js, markup/tab-check.js) — Cédric,
// 2026-08-25, ayant validé la poursuite du chantier: "ok" (en réponse
// à "je peux enchaîner sur le premier, par lequel veux-tu que je
// commence ?"). Premier onglet complet traduit après le shell.
// =======================================================================
{
  const { TAB_CHECK } = await import('../src/frontend/markup/tab-check.js');
  const usedKeys = new Set();
  for (const m of TAB_CHECK.matchAll(/data-i18n(?:-title|-placeholder|-html)?="([^"]+)"/g)) usedKeys.add(m[1]);
  check('the real tab-check.js markup genuinely uses translation keys', usedKeys.size > 0);

  const { t } = buildEnv('en');
  let allResolve = true;
  for (const key of usedKeys) {
    if (t(key) === key) { allResolve = false; console.log('  missing dictionary entry for key: ' + key); }
  }
  check('every data-i18n key in the real tab-check.js markup has a real matching dictionary entry, none orphaned', allResolve);
}

{
  // formatLabel/issueLabel/coverageLabel (doctor-run.js) — the same
  // "fall back to the raw code, never a broken translation key"
  // defensiveness already established for the shell's own t().
  const { DOCTOR_RUN_JS } = await import('../src/frontend/client/doctor-run.js');
  const { UTILS_JS } = await import('../src/frontend/client/utils.js');
  const { ISSUES_TABLE_JS } = await import('../src/frontend/client/issues-table.js');
  const fakeDocument = { getElementById: () => ({ addEventListener() {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } }), querySelectorAll: () => [] };
  const fakeWindow = {};
  const combined = 'let CURRENT_LOCALE = \'fr\';\n' + UTILS_JS + '\n' + ISSUES_TABLE_JS + '\n' + DOCTOR_RUN_JS +
    '\nmodule.exports = { formatLabel, issueLabel, coverageLabel };';
  // Real I18N_JS's own t()/CURRENT_LOCALE substituted with a minimal
  // local version here — doctor-run.js only needs t() itself, not
  // applyI18n()'s DOM-walking (irrelevant to these 3 pure functions).
  const miniT = 'function t(key) { const entry = I18N_DICT[key]; if (!entry) return key; return entry[CURRENT_LOCALE] || entry.fr || key; }\n';
  const { I18N_JS } = await import('../src/frontend/client/i18n.js');
  const dictMatch = I18N_JS.match(/const I18N_DICT = \{[\s\S]*?\n\};/);
  const fn = new Function('module', 'document', 'window', dictMatch[0] + '\n' + miniT + combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeWindow);
  const { formatLabel, issueLabel, coverageLabel } = mod.exports;

  check('formatLabel resolves a real known format to its real French label', formatLabel('xmltv_generic') === 'XMLTV générique');
  check('formatLabel falls back to the raw, unrecognized format code rather than a broken translation key', formatLabel('some_unknown_format') === 'some_unknown_format');
  check('issueLabel resolves a real known code to its real French label', issueLabel('MISSING_TITLE') === 'titres manquants');
  check('issueLabel falls back to the raw code for an unrecognized one', issueLabel('SOME_UNKNOWN_CODE') === 'SOME_UNKNOWN_CODE');
  check('coverageLabel resolves a real known status to its real French label', coverageLabel('yes') === 'Disponible');
  check('coverageLabel falls back to the raw status for an unrecognized one', coverageLabel('mystery') === 'mystery');
}

{
  // A real end-to-end render, in English — runDoctor's own real
  // output fed straight into the real renderReport(), confirming the
  // translated KPIs actually show up in a real rendered report, not
  // just that the dictionary happens to have the right keys.
  const { runDoctor } = await import('../src/lib/doctor.js');
  const { DOCTOR_RUN_JS } = await import('../src/frontend/client/doctor-run.js');
  const { UTILS_JS } = await import('../src/frontend/client/utils.js');
  const { STATE_JS } = await import('../src/frontend/client/state.js');
  const { ISSUES_TABLE_JS } = await import('../src/frontend/client/issues-table.js');
  const { SOURCE_VIEWER_JS } = await import('../src/frontend/client/source-viewer.js');
  const { TIMELINE_JS } = await import('../src/frontend/client/timeline.js');
  const { HEATMAP_JS } = await import('../src/frontend/client/heatmap.js');
  const { DNA_VIEW_JS } = await import('../src/frontend/client/dna-view.js');
  const { CHANNELS_JS } = await import('../src/frontend/client/channels.js');
  const { I18N_JS } = await import('../src/frontend/client/i18n.js');

  const pivot = {
    programs: [{
      title: 'A', subtitle: null, description: 'x', category: [], start: '2026-08-25T10:00:00.000Z', end: '2026-08-25T10:30:00.000Z',
      duration_seconds: 1800, image_url: null, image_width: null, image_height: null, language: null, rating: null,
      production_date: null, episode: null, raw_index: 0, uid: 'u0', id_scheme: 'unknown',
    }],
    source: { format: 'xmltv_generic', channel_id: null, channel_name: null, provider: null },
  };
  const report = runDoctor(pivot, 'xmltv_generic', null);

  const elements = {};
  function makeEl(id) {
    return elements[id] || (elements[id] = { id, innerHTML: '', textContent: '', value: '', dataset: {}, setAttribute() {}, addEventListener() {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } });
  }
  const fakeDocument = { getElementById: (id) => makeEl(id), querySelectorAll: () => [] };
  const fakeLocalStorage = { getItem: (k) => (k === 'es_locale' ? 'en' : null), setItem() {} };
  const stubs = `
function infoIcon(text) { return '<span class="info-icon">' + esc(text) + '</span>'; }
function initSourceViewer() {}
function initIssuesTable() {}
function initProgramsTable() {}
function renderSourceViewer() { return ''; }
function renderAnalyseChannelHeader() { return ''; }
function initAnalyseRefreshButton() {}
function initDna() {}
function initTimeline() {}
function initHeatmap() {}
function initAnalyseVideoPlayer() {}
function refreshAdsTab() {}
function refreshContentTab() {}
function refreshStreamTab() {}
function refreshMonetizationTab() {}
function periodSpanLabel() { return ''; }
let sourcesAll = [];
`;
  const combined = UTILS_JS + '\n' + I18N_JS + '\n' + STATE_JS + '\n' + stubs + '\n' + ISSUES_TABLE_JS + '\n' + SOURCE_VIEWER_JS + '\n' + TIMELINE_JS + '\n' + HEATMAP_JS + '\n' + DNA_VIEW_JS + '\n' + (TEST_CHANNELS_PRE + CHANNELS_JS) + '\n' + DOCTOR_RUN_JS +
    '\nmodule.exports = { renderReport };';
  const fn = new Function('module', 'document', 'window', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, {}, fakeLocalStorage);
  mod.exports.renderReport(report);

  const html = makeEl('results').innerHTML;
  check('a real end-to-end report render, in English, shows the real translated KPI label', html.includes('XML validity'));
  check('a real end-to-end report render, in English, shows the real translated card title', html.includes('Metadata completeness'));
  check('a real end-to-end report render, in English, shows the real translated filter option', html.includes('All severities'));
  check('the real French KPI label is genuinely NOT present when English is active (server-side rule_engine text like "Validité XML/JSON" is a separate, out-of-scope concern and legitimately still French)', !html.includes('kpi-label">Validité XML<') && !html.includes('Complétude des métadonnées'));
}

// =======================================================================
// Onglet Users (client/users.js, markup/tab-users.js) — Cédric,
// 2026-08-25: "fait tout" (traduire tous les onglets restants).
// =======================================================================
{
  const { TAB_USERS } = await import('../src/frontend/markup/tab-users.js');
  const usedKeys = new Set();
  for (const m of TAB_USERS.matchAll(/data-i18n(?:-title|-placeholder|-html)?="([^"]+)"/g)) usedKeys.add(m[1]);
  check('the real tab-users.js markup genuinely uses translation keys', usedKeys.size > 0);

  const { t } = buildEnv('en');
  let allResolve = true;
  for (const key of usedKeys) {
    if (t(key) === key) { allResolve = false; console.log('  missing dictionary entry for key: ' + key); }
  }
  check('every data-i18n key in the real tab-users.js markup has a real matching dictionary entry, none orphaned', allResolve);
}

{
  // A real end-to-end render of loadUsers(), in English — the real
  // /admin/users + /sources fetches, a real user list, confirming the
  // translated text actually reaches the rendered DOM.
  const { USERS_JS } = await import('../src/frontend/client/users.js');
  const { UTILS_JS } = await import('../src/frontend/client/utils.js');
  const { I18N_JS } = await import('../src/frontend/client/i18n.js');

  const elements = {};
  function makeEl(id) {
    return elements[id] || (elements[id] = {
      id, innerHTML: '', textContent: '', listeners: {},
      addEventListener(evt, fn) { this.listeners[evt] = fn; },
    });
  }
  const fakeDocument = { getElementById: (id) => makeEl(id), querySelectorAll: () => [] };
  const fakeWindow = {};
  const fakeLocalStorage = { getItem: (k) => (k === 'es_locale' ? 'en' : null), setItem() {} };
  const fakeFetch = async (url) => {
    if (url === '/admin/users') {
      return {
        ok: true,
        json: async () => ({
          users: [
            { id: 'u1', name: 'Alice', email: null, active: true, token: 'tok1', lastUsedAt: null, channelIds: null, canAddChannels: true },
            { id: 'u2', name: 'Bob', email: 'bob@example.com', active: false, token: 'tok2', lastUsedAt: '2026-08-20T10:00:00.000Z', channelIds: ['chan1'], canAddChannels: false },
          ],
        }),
      };
    }
    if (url === '/sources') return { ok: true, json: async () => ({ sources: [] }) };
    return { ok: false, json: async () => ({}) };
  };
  const combined = 'function authHeaders() { return {}; }\n' + UTILS_JS + '\n' + I18N_JS + '\n' + USERS_JS + '\nmodule.exports = { loadUsers };';
  const fn = new Function('module', 'document', 'window', 'fetch', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeWindow, fakeFetch, fakeLocalStorage);
  await mod.exports.loadUsers();

  const html = makeEl('userList').innerHTML;
  check('a real end-to-end render, in English, shows the real translated "all channels" access label', html.includes('All channels'));
  check('a real end-to-end render, in English, shows the real translated "can add channels" label', html.includes('can add channels'));
  check('a real end-to-end render, in English, shows the real translated inactive badge for the deactivated user', html.includes('Inactive'));
  check('a real end-to-end render, in English, shows the real translated action buttons', html.includes('Manage access') && html.includes('Reactivate') && html.includes('Delete'));
  check('the real French text is genuinely NOT present when English is active', !html.includes('Gérer l\u2019accès') && !html.includes('Toutes les chaînes'));
  check('the user count line reflects the real English pluralization for 2 users', makeEl('userCount').textContent === '2 users');
}

// =======================================================================
// Onglet API & MCP (client/api-mcp.js, markup/tab-api-mcp.js)
// =======================================================================
{
  const { TAB_API_MCP } = await import('../src/frontend/markup/tab-api-mcp.js');
  const usedKeys = new Set();
  for (const m of TAB_API_MCP.matchAll(/data-i18n(?:-title|-placeholder|-html)?="([^"]+)"/g)) usedKeys.add(m[1]);
  check('the real tab-api-mcp.js markup genuinely uses translation keys', usedKeys.size > 0);

  const { t } = buildEnv('en');
  let allResolve = true;
  for (const key of usedKeys) {
    if (t(key) === key) { allResolve = false; console.log('  missing dictionary entry for key: ' + key); }
  }
  check('every data-i18n key in the real tab-api-mcp.js markup has a real matching dictionary entry, none orphaned', allResolve);
}

{
  // A real end-to-end render of loadApiKeys() + loadAccessAudit(), in
  // English — confirming the translated text actually reaches the
  // rendered DOM, not just that the dictionary has the right keys.
  const { API_MCP_JS } = await import('../src/frontend/client/api-mcp.js');
  const { UTILS_JS } = await import('../src/frontend/client/utils.js');
  const { I18N_JS } = await import('../src/frontend/client/i18n.js');

  const elements = {};
  function makeEl(id) {
    return elements[id] || (elements[id] = {
      id, innerHTML: '', textContent: '', value: '', listeners: {},
      addEventListener(evt, fn) { this.listeners[evt] = fn; },
    });
  }
  const fakeDocument = { getElementById: (id) => makeEl(id), querySelectorAll: () => [] };
  const fakeWindow = {};
  const fakeLocalStorage = { getItem: (k) => (k === 'es_locale' ? 'en' : null), setItem() {} };
  const fakeFetch = async (url) => {
    if (url === '/admin/api-keys') {
      return {
        ok: true,
        json: async () => ({
          keys: [
            { id: 'k1', label: 'Ad Server', tokenPrefix: 'abc', createdAt: '2026-08-01T00:00:00.000Z', lastUsedAt: null, scopes: ['channels:read'], accessModes: ['api'], active: true },
            { id: 'k2', label: 'Old Partner', tokenPrefix: 'xyz', createdAt: '2026-01-01T00:00:00.000Z', lastUsedAt: '2026-08-20T10:00:00.000Z', scopes: [], accessModes: ['mcp'], active: false },
          ],
        }),
      };
    }
    if (url.startsWith('/admin/api-keys/audit')) {
      return {
        ok: true,
        json: async () => ({
          entries: [
            { key_id: 'k1', key_label: 'Ad Server', access_channel: 'api', method: 'GET', endpoint: '/v1/api/channels/context', status_code: 200, created_at: '2026-08-25T10:00:00.000Z' },
          ],
        }),
      };
    }
    return { ok: false, json: async () => ({}) };
  };
  const combined = 'function authHeaders() { return {}; }\nfunction showConfirmModal() { return Promise.resolve(false); }\nfunction showApiKeyModal() {}\n' + UTILS_JS + '\n' + I18N_JS + '\n' + API_MCP_JS + '\nmodule.exports = { loadApiKeys, loadAccessAudit };';
  const fn = new Function('module', 'document', 'window', 'fetch', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeWindow, fakeFetch, fakeLocalStorage);
  await mod.exports.loadApiKeys();
  await mod.exports.loadAccessAudit();

  const keysHtml = makeEl('apiKeyList').innerHTML;
  check('a real end-to-end key list render, in English, shows the real translated revoked badge', keysHtml.includes('Revoked'));
  check('a real end-to-end key list render, in English, shows the real translated action buttons', keysHtml.includes('Revoke') && keysHtml.includes('Delete'));
  check('the key count line reflects the real English pluralization for 2 keys', makeEl('apiKeyCount').textContent === '2 keys');
  check('the real French text is genuinely NOT present in the key list when English is active', !keysHtml.includes('Révoquée') && !keysHtml.includes('Supprimer'));

  const auditHtml = makeEl('auditLogList').innerHTML;
  check('a real end-to-end audit render, in English, shows the real translated column headers', auditHtml.includes('Timestamp') && auditHtml.includes('Channel') && auditHtml.includes('Method'));
  check('the real French text is genuinely NOT present in the audit table when English is active', !auditHtml.includes('Horodatage') && !auditHtml.includes('Canal'));
}

// =======================================================================
// Onglet Ads (client/adload-view.js, markup/tab-ads.js) — Cédric,
// 2026-08-25: "continue" (traduire tous les onglets restants).
// tab-ads.js itself carries no static text (#adsResults is filled
// entirely by refreshAdsTab/renderAdLoad, generated client-side) — no
// data-i18n coherence check needed for it, unlike the other tabs.
// =======================================================================
{
  // A real end-to-end render of the Ad Load Profile card + its stats
  // body + its insights, in English — confirming the translated text
  // actually reaches the rendered DOM through the real render chain
  // (renderAdLoad -> adLoadStatsBody -> buildAdLoadInsights), not
  // just that the dictionary has the right keys.
  const { ADLOAD_VIEW_JS } = await import('../src/frontend/client/adload-view.js');
  const { UTILS_JS } = await import('../src/frontend/client/utils.js');
  const { I18N_JS } = await import('../src/frontend/client/i18n.js');

  const stubs = `
function authHeaders() { return {}; }
function snapToMondayIso() { return '2026-08-24'; }
function esc(s) { return String(s ?? ''); }
function infoIcon() { return ''; }
function kpiCard(label, value, foot, tooltip) { return '<div class="kpi" data-label="' + label + '" data-foot="' + (foot||'') + '"></div>'; }
function dnaCard(title, tip, body, cls) { return '<div class="card ' + (cls||'') + '"><h3>' + title + '</h3>' + body + '</div>'; }
const HM_RAMPS = { density: ['#000'], fillrate: ['#A32D2D','#E24B4A','#F09595','#FFD966','#97C459','#639922','#27500A'] };
const IS_ADMIN = true;
`;
  const combined = stubs + '\n' + UTILS_JS + '\n' + I18N_JS + '\n' + ADLOAD_VIEW_JS +
    '\nmodule.exports = { renderAdLoad, adLoadStatsBody, buildAdLoadInsights, adLoadInsightsCard };';
  const fn = new Function('module', 'document', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, { getElementById: () => null, querySelectorAll: () => [] }, { getItem: (k) => (k === 'es_locale' ? 'en' : null), setItem() {} });
  const { renderAdLoad, adLoadStatsBody, buildAdLoadInsights, adLoadInsightsCard } = mod.exports;

  const cardHtml = renderAdLoad('chan1', 'OKAST', 'xmltv_generic');
  check('a real end-to-end Ad Load Profile card render, in English, shows the real translated import button', cardHtml.includes('Import a report (CSV)'));
  check('a real end-to-end Ad Load Profile card render, in English, shows the real translated delete button', cardHtml.includes('Delete imported data'));
  check('the real French text is genuinely NOT present in the card when English is active', !cardHtml.includes('Importer un rapport') && !cardHtml.includes('Supprimer données importées'));

  const statsBody = adLoadStatsBody({
    avails_per_day_avg: 110, avails_per_day_min: 100, avails_per_day_max: 120,
    avails_per_hour_avg: 4.6, avail_duration_avg_s: 30, avail_duration_stdev_s: 0.5,
    load_pct_avg: 18, load_pct_min: 17, load_pct_max: 19,
    period: { start: '2026-08-01', end: '2026-08-02', days: 2 },
    series: [{ date: '2026-08-01', avails_number: 100, load_pct: 17, avail_minutes_per_hour: 10 }],
  }, null);
  check('a real end-to-end stats body render, in English, shows the real translated KPI labels', statsBody.includes('Breaks / day') && statsBody.includes('Theoretical load'));
  check('the real French KPI labels are genuinely NOT present when English is active', !statsBody.includes('Coupures / jour') && !statsBody.includes('Charge théorique'));

  const stats = {
    avail_duration_avg_s: 30, avail_duration_stdev_s: 0.5,
    load_pct_max: 19, load_pct_avg: 16, load_pct_min: 14,
    series: Array.from({ length: 20 }, (_, i) => ({ date: '2026-08-' + String(1 + i).padStart(2, '0'), avails_number: 100 + i, load_pct: 15 + (i % 5) })),
  };
  const insights = buildAdLoadInsights(stats);
  check('a real end-to-end insights computation, in English, produces the real translated insight titles', insights.some((ins) => ins.title === 'Fixed break duration policy'));
  check('the real French insight titles are genuinely NOT present when English is active', !insights.some((ins) => ins.title.includes('Politique de durée')));

  const insightsCardHtml = adLoadInsightsCard(stats, []);
  check('a real end-to-end insights card render, in English, shows the real translated card title', insightsCardHtml.includes('Ad load leads'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
