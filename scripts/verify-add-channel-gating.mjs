import { UTILS_JS } from '../src/frontend/client/utils.js';
import { CHANNELS_JS } from '../src/frontend/client/channels.js';
import { STREAM_VIEW_JS } from '../src/frontend/client/stream-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
// Globaux définis ailleurs dans l'app réelle (sources.js, onglet Monétisation) : stubs pour ces tests isolés.
const TEST_CHANNELS_PRE = 'function allDistributionPlatforms() { return []; }\nfunction refreshMonetizationTab() {}\nvar window = (typeof window !== \"undefined\") ? window : {};\n';


const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', disabled: false, value: '', dataset: {}, listeners: {}, _classes: new Set() };
}
function finalizeEl(el) {
  el.setAttribute = (n, v) => { el._attrs = el._attrs || {}; el._attrs[n] = v; };
  el.classList = { add: (c) => el._classes.add(c), remove: (c) => el._classes.delete(c), contains: (c) => el._classes.has(c) };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  el.querySelectorAll = () => [];
  return el;
}
function getEl(id) { if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id)); return elements[id]; }
const fakeDocument = { getElementById: (id) => getEl(id), querySelectorAll: () => [] };

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const stub = `function activateTab() {} function loadCheckD1Preview() {} function updateSourceFieldsVisibility() {} let IS_ADMIN = true; function authHeaders() { return {}; } function fetch() { return Promise.reject(new Error('no network')); }`;

function render(sources, canAdd) {
  elements.channelSidebarList = finalizeEl(rawMakeEl('channelSidebarList')); // fresh each render
  const combined = UTILS_JS + '\n' + I18N_JS + '\n' + stub + ' const CAN_ADD_CHANNELS = ' + canAdd + ';\n' + (TEST_CHANNELS_PRE + CHANNELS_JS) + '\n' + STREAM_VIEW_JS + '\nmodule.exports = { renderChannelGrid };';
  const fn = new Function('module', 'document', 'localStorage', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, { getItem: () => null, setItem() {} });
  mod.exports.renderChannelGrid(sources);
  return getEl('channelSidebarList').innerHTML;
}

const sources = [{ id: 's1', name: 'Chaîne A', channelId: 'c1', logoUrl: null, lastCheckedAt: null, hasErrors: false }];

// --- Test 1: canAddChannels true -> "+" tile present ---
{
  const html = render(sources, true);
  check('CAN_ADD_CHANNELS=true: "+" row (channelAddRow) is present', html.includes('channelAddRow'));
  check('CAN_ADD_CHANNELS=true: the permitted channel tile is still rendered', html.includes('Cha\u00eene A'));
}

// --- Test 2: canAddChannels false -> "+" tile absent, permitted channels still shown ---
{
  const html = render(sources, false);
  check('CAN_ADD_CHANNELS=false: "+" row is ABSENT', !html.includes('channelAddRow'));
  check('CAN_ADD_CHANNELS=false: the permitted channel tile is STILL rendered (view access unaffected)', html.includes('Cha\u00eene A'));
}

// --- Test 3: empty grid + canAddChannels false -> adapted hint text, not referencing a "+" that doesn't exist ---
{
  const html = render([], false);
  check('empty grid, no add rights: hint does NOT reference the (absent) "+" tile', !html.includes('clique "+"'));
  check('empty grid, no add rights: shows a sensible "nothing accessible yet" message instead', html.includes('rendue accessible'));
}

// --- Test 4: empty grid + canAddChannels true -> original hint referencing "+" still shown ---
{
  const html = render([], true);
  check('empty grid, WITH add rights: original "+" hint text still shown', html.includes('clique "+"'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
