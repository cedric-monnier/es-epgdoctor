import { UTILS_JS } from '../src/frontend/client/utils.js';
import { CHANNELS_JS } from '../src/frontend/client/channels.js';
import { STREAM_VIEW_JS } from '../src/frontend/client/stream-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
// Globaux définis ailleurs dans l'app réelle (sources.js, onglet Monétisation) : stubs pour ces tests isolés.
const TEST_CHANNELS_PRE = 'function allDistributionPlatforms() { return []; }\nfunction refreshMonetizationTab() {}\nvar window = (typeof window !== \"undefined\") ? window : {};\n';


const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', disabled: false, value: '', dataset: {}, setAttribute() {}, listeners: {}, _classes: new Set() };
}
function finalizeEl(el) {
  el.setAttribute = (n, v) => { el._attrs = el._attrs || {}; el._attrs[n] = v; };
  el.classList = {
    add: (c) => el._classes.add(c),
    remove: (c) => el._classes.delete(c),
    toggle: (c, force) => { const on = force !== undefined ? force : !el._classes.has(c); if (on) el._classes.add(c); else el._classes.delete(c); },
    contains: (c) => el._classes.has(c),
  };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  el.querySelectorAll = () => [];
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

const stub = `function activateTab() {} function loadCheckD1Preview() {} function updateSourceFieldsVisibility() {} let IS_ADMIN = true; const CAN_ADD_CHANNELS = true; function authHeaders() { return {}; } function fetch() { return Promise.reject(new Error('no network')); }`;
const combined = UTILS_JS + '\n' + I18N_JS + '\n' + stub + '\n' + (TEST_CHANNELS_PRE + CHANNELS_JS) + '\n' + STREAM_VIEW_JS + '\nmodule.exports = { renderChannelGrid, fmtRelativeSince };';
const fn = new Function('module', 'document', 'localStorage', combined);
const mod = { exports: {} };
fn(mod, fakeDocument, { getItem: () => null, setItem() {} });
const { renderChannelGrid, fmtRelativeSince } = mod.exports;

// --- Direct unit checks on the formatter ---
check('null lastCheckedAt -> "jamais vérifiée"', fmtRelativeSince(null) === 'jamais vérifiée');
check('a few minutes ago -> "il y a N min"', fmtRelativeSince(new Date(Date.now() - 5 * 60000).toISOString()) === 'il y a 5 min');
check('a few hours ago -> "il y a Nh"', fmtRelativeSince(new Date(Date.now() - 3 * 3600000).toISOString()) === 'il y a 3h');
check('a few days ago -> "il y a Nj"', fmtRelativeSince(new Date(Date.now() - 2 * 86400000).toISOString()) === 'il y a 2j');
check('invalid date string -> "jamais vérifiée", not NaN/crash', fmtRelativeSince('not-a-date') === 'jamais vérifiée');

// --- Full sidebar render: each row shows the channel name AND the relative check time ---
const sources = [
  { id: 's1', name: 'Chaîne Test', channelId: 'c1', logoUrl: null, lastCheckedAt: new Date(Date.now() - 10 * 60000).toISOString() },
  { id: 's2', name: 'Jamais Vérifiée', channelId: 'c2', logoUrl: null, lastCheckedAt: null },
  { id: 's3', name: 'Sans Chaîne', channelId: null, logoUrl: null, lastCheckedAt: new Date().toISOString() }, // excluded — no channelId
];
renderChannelGrid(sources);
const html = getEl('channelSidebarList').innerHTML;

check('row 1 includes the channel name', html.includes('Cha\u00eene Test'));
check('row 1 includes "il y a 10 min"', html.includes('il y a 10 min'));
check('row 2 (never checked) says "jamais vérifiée"', html.includes('jamais v\u00e9rifi\u00e9e'));
check('channel without channelId is excluded from the list entirely', !html.includes('Sans Cha\u00eene'));

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
