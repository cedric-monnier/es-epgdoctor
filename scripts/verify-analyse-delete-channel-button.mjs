// Cédric, 2026-09-25: "on n'a pas de bouton pour faire une suppression
// de chaine. ajoutes en un accessible unqiuement a un compte admin."
// DELETE /sources/:id (deleteSourceAndAllData, models/sources.js) —
// the real, full-inventory channel deletion — already existed and was
// already master-only server-side (index.js: !auth.isMaster -> 403),
// and even already had its own button (client/sources.js's
// #deleteSourceBtn), just tucked away in the Check tab's saved-link
// dropdown — nowhere near where someone is actually looking at the
// channel they want gone. This tests the SECOND entry point added
// right in the Analyse header (renderAnalyseChannelHeader), next to
// "Actualiser": rendered only for a master session with a real
// channelUuid, wired to the same DELETE route, and resetting the
// Analyse view back to its empty state on success.

import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { STATE_JS } from '../src/frontend/client/state.js';
import { CHANNELS_JS } from '../src/frontend/client/channels.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', disabled: false, value: '', listeners: {}, _classes: new Set(), dataset: {} };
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
  return el;
}
function getEl(id) {
  if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id));
  return elements[id];
}
const fakeDocument = { getElementById: (id) => getEl(id), querySelectorAll: () => [] };

// loadSources itself (client/sources.js) is real, tested elsewhere
// (verify-channel-picker.mjs) — stubbed here to a call counter so this
// file only tests what deleteChannelFromAnalyse/initAnalyseDeleteChannelButton
// themselves are actually responsible for: confirming, calling DELETE
// with the right id, and resetting the Analyse view on success.
// Function declarations in the same scope: this redeclaration (below
// CHANNELS_JS in the combined script) wins over CHANNELS_JS's own
// stray reference to the real one — same technique other verify-*.mjs
// files already use to isolate one function's own behavior.
const stubs = `
function esc(s) { return String(s ?? ''); }
function infoIcon() { return ''; }
let loadSourcesCalls = 0;
function loadSources() { loadSourcesCalls++; return Promise.resolve(); }
function setMaster(v) { IS_ADMIN = v; }
function getLoadSourcesCalls() { return loadSourcesCalls; }
`;

const combined = stubs + '\n' + UTILS_JS + '\n' + I18N_JS + '\n' + STATE_JS + '\n' + CHANNELS_JS +
  '\nmodule.exports = { renderAnalyseChannelHeader, initAnalyseDeleteChannelButton, markActiveChannelRow, setMaster, getLoadSourcesCalls };';

function buildHarness(fetchImpl, confirmImpl) {
  const fn = new Function('module', 'document', 'localStorage', 'fetch', 'confirm', combined);
  const mod = { exports: {} };
  fn(mod, fakeDocument, { getItem: () => null, setItem() {} }, fetchImpl, confirmImpl);
  return mod.exports;
}

// =======================================================================
// Header markup — master-gating and channelUuid-gating
// =======================================================================
{
  const { renderAnalyseChannelHeader, setMaster } = buildHarness(async () => ({ ok: true }), () => true);
  setMaster(false);
  const html = renderAnalyseChannelHeader('chan1', 'Chan', 'Provider', null, null, null, 'uuid1');
  check('non-master session with a real channelUuid still gets no delete button at all', !html.includes('analyseDeleteChannelBtn'));
}

{
  const { renderAnalyseChannelHeader, setMaster } = buildHarness(async () => ({ ok: true }), () => true);
  setMaster(true);
  const html = renderAnalyseChannelHeader('chan1', 'Chan', 'Provider', null, null, null, 'uuid1');
  check('master session with a real channelUuid gets the delete button', html.includes('analyseDeleteChannelBtn'));
  check('the delete button uses the shared danger icon-btn styling (same convention as #deleteSourceBtn)', html.includes('class="icon-btn danger" id="analyseDeleteChannelBtn"'));
}

{
  const { renderAnalyseChannelHeader, setMaster } = buildHarness(async () => ({ ok: true }), () => true);
  setMaster(true);
  // No channelUuid at all — a brand-new, never-memorized channel (live
  // check, no source record yet): nothing real to delete.
  const html = renderAnalyseChannelHeader('chan1', 'Chan', 'Provider', null, null, null, undefined);
  check('master session but no channelUuid yet -> no delete button (nothing real to delete)', !html.includes('analyseDeleteChannelBtn'));
}

// =======================================================================
// Wiring — confirm, the real DELETE call, and success/failure handling
// =======================================================================
{
  let confirmCalled = false;
  let confirmMessage = '';
  const { initAnalyseDeleteChannelButton } = buildHarness(async () => ({ ok: true }), (msg) => { confirmCalled = true; confirmMessage = msg; return false; });

  getEl('analyseDeleteChannelBtn').innerHTML = '';
  const btn = getEl('analyseDeleteChannelBtn');
  btn.textContent = '🗑 Supprimer';
  initAnalyseDeleteChannelButton('uuid1', 'Konbini');
  check('a click listener was genuinely attached', typeof btn.listeners.click === 'function');

  btn.listeners.click();
  await new Promise((r) => setTimeout(r, 0));
  check('confirm() is genuinely asked before anything else', confirmCalled);
  check('the confirmation message names the real channel', confirmMessage.includes('Konbini'));
  check('declining the confirmation never disables the button', btn.disabled === false);
}

{
  let fetchUrl = null;
  let fetchMethod = null;
  const { initAnalyseDeleteChannelButton, getLoadSourcesCalls } = buildHarness(
    async (url, opts) => { fetchUrl = url; fetchMethod = opts && opts.method; return { ok: true }; },
    () => true
  );

  const btn = getEl('analyseDeleteChannelBtn');
  btn.disabled = false;
  btn.textContent = '🗑 Supprimer';
  getEl('analyseHeaderWrap').innerHTML = '<div>stale header</div>';
  getEl('analyseResults').innerHTML = '<div>stale results</div>';
  getEl('analyseResults').classList.remove('hidden');
  getEl('analyseEmpty').classList.add('hidden');

  initAnalyseDeleteChannelButton('uuid-konbini', 'Konbini');
  btn.listeners.click();
  await new Promise((r) => setTimeout(r, 0));

  check('confirming genuinely calls DELETE /sources/<the real channelUuid>, not channelId or name', fetchUrl === '/sources/uuid-konbini');
  check('genuinely uses the DELETE method', fetchMethod === 'DELETE');
  check('a stale header for the now-deleted channel is genuinely cleared', getEl('analyseHeaderWrap').innerHTML === '');
  check('stale Analyse results are genuinely cleared and hidden again', getEl('analyseResults').innerHTML === '' && getEl('analyseResults')._classes.has('hidden'));
  check('the Analyse empty-state placeholder genuinely comes back', !getEl('analyseEmpty')._classes.has('hidden'));
  check('the picker/sidebar are genuinely refreshed so the deleted channel disappears from there too', getLoadSourcesCalls() === 1);
}

{
  // A failed DELETE (e.g. a genuine server error) — the button must
  // show that plainly and re-enable itself, not silently pretend the
  // channel is gone.
  const { initAnalyseDeleteChannelButton } = buildHarness(async () => ({ ok: false }), () => true);
  const btn = getEl('analyseDeleteChannelBtn');
  btn.disabled = false;
  const originalText = '🗑 Supprimer';
  btn.textContent = originalText;
  btn.listeners = {};
  initAnalyseDeleteChannelButton('uuid3', 'Konbini');
  btn.listeners.click();
  await new Promise((r) => setTimeout(r, 0));

  check('a failed DELETE shows the real French error label, not a silent no-op', btn.textContent === 'La suppression a échoué.');
  check('the button is genuinely disabled while the failed request is being handled', btn.disabled === true);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
