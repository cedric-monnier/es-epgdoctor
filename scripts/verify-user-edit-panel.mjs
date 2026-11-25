// Cédric, 2026-09-04: "je n'ai aucun moyen dans l'interface admin
// user de changer l'email ou le nom d'un utilisateur." The server
// side of this (updateUser accepting patch.name/patch.email, and
// genuine email-conflict detection) was already there and already
// tested (verify-password-login.mjs) — this file covers the real gap
// that actually existed: the client-side panel itself.

import { USERS_JS } from '../src/frontend/client/users.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeEl(id) {
  const el = { id, innerHTML: '', textContent: '', value: '', className: '', dataset: {}, listeners: {}, _classes: new Set() };
  el.classList = {
    add: (c) => el._classes.add(c),
    remove: (c) => el._classes.delete(c),
    contains: (c) => el._classes.has(c),
    toggle: (c, force) => {
      const on = force !== undefined ? force : !el._classes.has(c);
      if (on) el._classes.add(c); else el._classes.delete(c);
      return on;
    },
  };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  return el;
}

function buildEnv(fetchImpl) {
  const elements = {};
  function getEl(id) { if (!elements[id]) elements[id] = makeFakeEl(id); return elements[id]; }
  const fakeDocument = {
    getElementById: (id) => getEl(id),
    querySelectorAll: (sel) => {
      // Only real selector this file's own generated HTML for the
      // edit checkboxes needs — matches verify-channel-sidebar.mjs's
      // own approach of a tiny selector engine scoped to exactly what
      // the real markup under test produces, not a general one.
      if (sel.startsWith('.alert-checkbox-') || sel.startsWith('.chan-checkbox-')) return [];
      return [];
    },
  };
  const stubs = `
function authHeaders() { return {}; }
`;
  const combined = stubs + '\n' + I18N_JS + '\n' + UTILS_JS + '\n' + USERS_JS + '\nmodule.exports = { loadUsers, toggleEditPanel, saveEditPanel };';
  const fn = new Function('module', 'document', 'fetch', 'localStorage', 'window', combined);
  const mod = { exports: {} };
  const fakeLocalStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  fn(mod, fakeDocument, fetchImpl, fakeLocalStorage, globalThis);
  return { getEl, api: mod.exports };
}

const TEST_USER = {
  id: 'u1',
  name: 'Alice Existing',
  email: 'alice-old@example.test',
  token: 'epgd_faketoken',
  active: true,
  lastUsedAt: null,
  channelIds: null,
  canAddChannels: true,
  epgAlertChannelIds: [],
  passwordHash: null,
};

// --- Test 1: loadUsers genuinely renders the edit panel's name/email fields pre-filled with the CURRENT real values.
// Checked directly against the real generated HTML string, not a parsed DOM element — this harness (like this
// project's other client-side tests) never actually parses innerHTML into real child elements. ---
{
  const fetchImpl = async (url) => {
    if (url === '/admin/users') return { ok: true, json: async () => ({ users: [TEST_USER] }) };
    if (url === '/sources') return { ok: true, json: async () => ({ sources: [] }) };
    return { ok: false };
  };
  const { getEl, api } = buildEnv(fetchImpl);
  await api.loadUsers();
  const html = getEl('userList').innerHTML;
  check('the real edit panel\u2019s name field is genuinely pre-filled with the user\u2019s current real name', html.includes('id="editName-u1" value="Alice Existing"'));
  check('the real edit panel\u2019s email field is genuinely pre-filled with the user\u2019s current real email', html.includes('id="editEmail-u1" value="alice-old@example.test"'));
}

// --- Test 2: a user with no email gets a genuinely empty (not "null"/"undefined") pre-filled email field ---
{
  const noEmailUser = { ...TEST_USER, email: null };
  const fetchImpl = async (url) => {
    if (url === '/admin/users') return { ok: true, json: async () => ({ users: [noEmailUser] }) };
    if (url === '/sources') return { ok: true, json: async () => ({ sources: [] }) };
    return { ok: false };
  };
  const { getEl, api } = buildEnv(fetchImpl);
  await api.loadUsers();
  const html = getEl('userList').innerHTML;
  check('a real user with no email gets a genuinely empty pre-filled field, not the literal text "null"', html.includes('id="editEmail-u1" value=""'));
}

// --- Test 3: toggleEditPanel genuinely toggles visibility ---
{
  const fetchImpl = async () => ({ ok: false });
  const { getEl, api } = buildEnv(fetchImpl);
  const panel = getEl('editPanel-u1');
  panel.classList.add('hidden');
  api.toggleEditPanel('u1');
  check('toggleEditPanel genuinely reveals the real panel', !panel.classList.contains('hidden'));
  api.toggleEditPanel('u1');
  check('toggling again genuinely re-hides it', panel.classList.contains('hidden'));
}

// --- Test 4: an empty name is genuinely rejected client-side, before ever calling fetch ---
{
  let fetchWasCalled = false;
  const fetchImpl = async () => { fetchWasCalled = true; return { ok: true, json: async () => ({}) }; };
  const { getEl, api } = buildEnv(fetchImpl);
  getEl('editName-u1').value = '   '; // whitespace-only, genuinely empty after trim
  getEl('editEmail-u1').value = 'whatever@example.test';
  await api.saveEditPanel('u1');
  check('a genuinely empty (whitespace-only) name is rejected before ever calling fetch', fetchWasCalled === false);
  check('a real client-side error is genuinely shown', getEl('editStatus-u1').textContent.length > 0);
}

// --- Test 5: a real successful save genuinely PATCHes the correct real name/email ---
{
  let capturedBody = null;
  const fetchImpl = async (url, opts) => {
    if (url === '/admin/users/u1' && opts && opts.method === 'PATCH') {
      capturedBody = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ user: TEST_USER }) };
    }
    if (url === '/admin/users') return { ok: true, json: async () => ({ users: [TEST_USER] }) };
    if (url === '/sources') return { ok: true, json: async () => ({ sources: [] }) };
    return { ok: false };
  };
  const { getEl, api } = buildEnv(fetchImpl);
  getEl('editName-u1').value = 'Alice Renamed';
  getEl('editEmail-u1').value = 'alice-new@example.test';
  await api.saveEditPanel('u1');
  check('a real successful save genuinely sends the exact new real name', capturedBody && capturedBody.name === 'Alice Renamed');
  check('and the exact new real email too', capturedBody && capturedBody.email === 'alice-new@example.test');
}

// --- Test 6: a real server-side error (e.g. a genuine email conflict, 409) is genuinely SHOWN, not swallowed into a generic message ---
{
  const fetchImpl = async (url, opts) => {
    if (url === '/admin/users/u1' && opts && opts.method === 'PATCH') {
      return { ok: false, status: 409, json: async () => ({ error: 'Un utilisateur existe déjà avec l\u2019email bob@example.test.' }) };
    }
    return { ok: false };
  };
  const { getEl, api } = buildEnv(fetchImpl);
  getEl('editName-u1').value = 'Alice';
  getEl('editEmail-u1').value = 'bob@example.test';
  await api.saveEditPanel('u1');
  const statusText = getEl('editStatus-u1').textContent;
  check('a real genuine server-side conflict message is genuinely shown to the master session, not a generic one', statusText.includes('bob@example.test'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
