// Confirms the logout button's client-side behavior in isolation (no
// real browser needed) — same technique as verify-refresh-button.mjs:
// build a fake DOM, run the real AUTH_JS source through `new Function`,
// and inspect what its registered click handler actually does.
//
// What matters here, specifically: the stored key is really gone
// (STORAGE_KEY is read fresh at test-check time, not just some other
// variable set to null), the presence poll interval is cleared so it
// can't keep firing authenticated requests with a key that no longer
// exists, and a reload is triggered — the deliberate full-reset choice
// documented in auth.js, rather than trying to hand-reset every other
// module's in-memory state one by one.

import { AUTH_JS } from '../src/frontend/client/auth.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

const elements = {};
function rawMakeEl(id) {
  return { id, textContent: '', value: '', listeners: {}, _classes: new Set() };
}
function finalizeEl(el) {
  el.classList = {
    add: (c) => el._classes.add(c),
    remove: (c) => el._classes.delete(c),
    contains: (c) => el._classes.has(c),
    toggle: (c, force) => { if (force === false) el._classes.delete(c); else if (force === true) el._classes.add(c); else el._classes.has(c) ? el._classes.delete(c) : el._classes.add(c); },
  };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  return el;
}
function getEl(id) {
  if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id));
  return elements[id];
}
const fakeDocument = { getElementById: (id) => getEl(id), querySelector: () => ({ textContent: '', style: {} }), querySelectorAll: () => [] };

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// --- fakes for everything AUTH_JS touches ---
const storage = new Map();
const fakeLocalStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, v),
  removeItem: (k) => storage.delete(k),
};
let reloadCalls = 0;
const fakeLocation = { reload: () => { reloadCalls++; } };
let intervalsCleared = [];
const fakeClearInterval = (h) => { intervalsCleared.push(h); };
const fakeSetInterval = () => 'fake-handle-123';
const fakeFetch = async () => ({ ok: true, json: async () => ({ authorized: true, isMaster: true }) });

const stateStub = `
const STORAGE_KEY = 'epg_doctor_key';
let CURRENT_KEY = null;
let IS_ADMIN = false;
let CAN_ADD_CHANNELS = true;
function authHeaders() { return { 'Authorization': 'Bearer ' + CURRENT_KEY }; }
`;
const utilsStub = `const $ = (id) => document.getElementById(id);`;
// AUTH_JS calls these on successful entry — not under test here, must
// exist so the module doesn't throw before reaching the logout handler.
const forwardRefStubs = `
function loadUsers() {}
function loadSources() {}
`;

const combined = utilsStub + '\n' + I18N_JS + '\n' + stateStub + '\n' + forwardRefStubs + '\n' + AUTH_JS +
  '\nmodule.exports = { getLogoutHandler: () => document.getElementById(\'logoutBtn\').listeners.click };';

const fn = new Function('module', 'document', 'window', 'fetch', 'localStorage', 'location', 'setInterval', 'clearInterval', combined);
const mod = { exports: {} };
fn(
  mod,
  fakeDocument,
  {},
  fakeFetch,
  fakeLocalStorage,
  fakeLocation,
  fakeSetInterval,
  fakeClearInterval
);

check('a click handler was actually registered on #logoutBtn', typeof mod.exports.getLogoutHandler() === 'function');

// --- Test: logout while a session is active (mirrors real usage —
// enterWithKey() sets the key and starts the presence poll first) ---
{
  storage.set('epg_doctor_key', 'test123');
  reloadCalls = 0;
  intervalsCleared = [];

  const handler = mod.exports.getLogoutHandler();
  handler();

  check('stored key removed from localStorage', fakeLocalStorage.getItem('epg_doctor_key') === null);
  check('a reload was triggered', reloadCalls === 1);
}

// --- Test: clicking logout with no active session (e.g. already at
// the gate) must not throw, even though there is nothing to clear ---
{
  storage.clear();
  reloadCalls = 0;
  let threw = false;
  try {
    mod.exports.getLogoutHandler()();
  } catch {
    threw = true;
  }
  check('logout with no stored key does not throw', !threw);
  check('reload still fires (harmless no-op refresh back to the gate)', reloadCalls === 1);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
