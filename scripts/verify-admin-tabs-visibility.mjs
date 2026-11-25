// Cédric's explicit request: the "API & MCP" tab must only be
// visible to admins (the master key) — same requirement the sibling
// "Users" tab already had, but neither ever had dedicated test
// coverage until now. Tests the real enterWithKey() flow
// (client/auth.js) for both a master session and an ordinary
// (non-master) user session, plus a static confirmation that the
// server-side routes behind this tab (/admin/api-keys/*) are gated
// the same way — the tab being hidden client-side is cosmetic without
// the underlying routes ALSO refusing a non-master token directly.

import { AUTH_JS } from '../src/frontend/client/auth.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { readFileSync } from 'fs';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeEl(id) {
  const el = { id, textContent: '', innerHTML: '', listeners: {}, _classes: new Set(['hidden']) };
  el.classList = {
    add: (c) => el._classes.add(c),
    remove: (c) => el._classes.delete(c),
    toggle: (c, force) => {
      const shouldHave = force !== undefined ? force : !el._classes.has(c);
      if (shouldHave) el._classes.add(c); else el._classes.delete(c);
    },
    contains: (c) => el._classes.has(c),
  };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  return el;
}

function buildHarness({ isMaster, canAddChannels = true, name = 'Test User' }) {
  const elements = {};
  function getEl(id) {
    if (!elements[id]) elements[id] = makeFakeEl(id);
    return elements[id];
  }
  const fakeDocument = { getElementById: (id) => getEl(id), querySelector: () => makeFakeEl('gate-p'), querySelectorAll: () => [] };
  const fakeLocalStorage = { setItem: () => {}, getItem: () => null, removeItem: () => {} };
  const fakeFetch = async () => ({
    ok: true,
    json: async () => ({ authorized: true, isMaster, canAddChannels, name }),
  });

  // Stub every function enterWithKey() itself calls at the end
  // (loadUsers/loadApiKeys/loadAccessAudit/loadSources/refreshPresence)
  // so this stays a focused test of the visibility-toggling logic in
  // auth.js alone, not a full end-to-end boot of every other module.
  const stubs = `
const STORAGE_KEY = 'epgdoctor_key';
let CURRENT_KEY = null, IS_MASTER = false, CAN_ADD_CHANNELS = true;
function \$(id) { return document.getElementById(id); }
function loadUsers() {}
function loadApiKeys() {}
function loadAccessAudit() {}
function loadSources() {}
function refreshPresence() {}
`;
  const combined = stubs + '\n' + I18N_JS + '\n' + AUTH_JS + '\nmodule.exports = { enterWithKey: typeof enterWithKey !== "undefined" ? enterWithKey : null };';
  const fn = new Function('module', 'document', 'fetch', 'localStorage', 'setInterval', 'location', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeFetch, fakeLocalStorage, () => {}, { search: '' });
  return { enterWithKey: mod.exports.enterWithKey, getEl };
}

// =======================================================================
// A master session reveals both admin tabs
// =======================================================================
{
  const { enterWithKey, getEl } = buildHarness({ isMaster: true });
  const ok = await enterWithKey('fake-master-key');
  check('a valid master session logs in successfully', ok === true);
  check('the Users tab is revealed for a master session', !getEl('usersTabBtn').classList.contains('hidden'));
  check('the API & MCP tab is revealed for a master session \u2014 Cédric\u2019s explicit request', !getEl('apiMcpTabBtn').classList.contains('hidden'));
}

// =======================================================================
// An ordinary (non-master) user session keeps both admin tabs hidden
// =======================================================================
{
  const { enterWithKey, getEl } = buildHarness({ isMaster: false });
  const ok = await enterWithKey('fake-user-token');
  check('a valid non-master session still logs in successfully', ok === true);
  check('the Users tab stays hidden for a non-master session', getEl('usersTabBtn').classList.contains('hidden'));
  check('the API & MCP tab stays hidden for a non-master session \u2014 the actual bug report this test guards against', getEl('apiMcpTabBtn').classList.contains('hidden'));
}

{
  // A restricted "reader" (canAddChannels:false) is still non-master —
  // must not accidentally reveal either admin tab just because some
  // OTHER permission flag is set.
  const { enterWithKey, getEl } = buildHarness({ isMaster: false, canAddChannels: false });
  await enterWithKey('fake-reader-token');
  check('a restricted non-master reader account still never sees the API & MCP tab, regardless of its own other permissions', getEl('apiMcpTabBtn').classList.contains('hidden'));
}

// =======================================================================
// Static confirmation that the routes behind this tab are ALSO
// gated server-side — the tab being hidden client-side is cosmetic
// without this; a non-master token must be rejected directly.
// =======================================================================
{
  const indexSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  const blockStart = indexSrc.indexOf("pathname.startsWith('/admin/api-keys')");
  check('the /admin/api-keys/* route is genuinely wired in index.js', blockStart !== -1);
  check('the /admin/api-keys/* routes behind the API & MCP tab are gated by the real global admin guard server-side (centralized in 1.9.47), not just hidden in the UI', /pathname\.startsWith\('\/admin\/'\)\s*&&\s*!auth\.isMaster/.test(indexSrc));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
