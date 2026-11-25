import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { TIMELINE_JS } from '../src/frontend/client/timeline.js';
import { HEATMAP_JS } from '../src/frontend/client/heatmap.js';
import { DNA_VIEW_JS } from '../src/frontend/client/dna-view.js';
import { ADLOAD_VIEW_JS } from '../src/frontend/client/adload-view.js';
import { CHANNELS_JS } from '../src/frontend/client/channels.js';
import { STREAM_VIEW_JS } from '../src/frontend/client/stream-view.js';
import { SOURCE_VIEWER_JS } from '../src/frontend/client/source-viewer.js';
import { ISSUES_TABLE_JS } from '../src/frontend/client/issues-table.js';
import { PROGRAMS_TABLE_JS } from '../src/frontend/client/programs-table.js';
import { DOCTOR_RUN_JS } from '../src/frontend/client/doctor-run.js';
// Globaux définis ailleurs dans l'app réelle (sources.js, onglet Monétisation) : stubs pour ces tests isolés.
const TEST_CHANNELS_PRE = 'function allDistributionPlatforms() { return []; }\nfunction refreshMonetizationTab() {}\nvar window = (typeof window !== \"undefined\") ? window : {};\n';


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
  el.querySelectorAll = () => [];
  return el;
}
function getEl(id) {
  if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id));
  return elements[id];
}
const fakeDocument = { getElementById: (id) => getEl(id), querySelectorAll: () => [] };
const fakeWindow = {};

let fetchCalls = [];
let doctorResponse = null;
const fakeFetch = async (urlStr, opts) => {
  fetchCalls.push({ url: urlStr, opts });
  if (urlStr === '/doctor') {
    // A real gap here (not just an already-resolved microtask) is
    // what makes the "disabled while in flight" state below actually
    // observable — a same-tick resolution can complete the whole
    // request before the test gets a chance to check anything mid-flight.
    await new Promise((r) => setTimeout(r, 5));
    return { ok: true, text: async () => JSON.stringify(doctorResponse) };
  }
  if (urlStr === '/sources') return { ok: true, json: async () => ({ sources: [] }) };
  if (urlStr.includes('/channel-history')) return { ok: true, json: async () => ({ programs: [] }) };
  if (urlStr.includes('/channel-heatmap')) return { ok: true, json: async () => ({ heatmap: { days: [], density: [], freshness: [], quality: [] }, truncated: false }) };
  if (urlStr.includes('/channel-dna')) return { ok: true, json: async () => ({ dna: null, range: {} }) };
  return { ok: false };
};

let activateTabCalls = [];
const stub = `
const STORAGE_KEY = 'epg_doctor_key';
let CURRENT_KEY = 'test-key';
function authHeaders() { return {}; }
let IS_ADMIN = true;
let CAN_ADD_CHANNELS = true;
let sourcesAll = [];
function updateSourceFieldsVisibility() {
  const url = $('epgSourceSelect').value;
  $('deleteSourceBtn').classList.toggle('hidden', !url);
  $('sourceLogoField').classList.toggle('hidden', !url);
}
function loadCheckD1Preview() {}
function activateTab(name) { window.__activateTabCalls.push(name); }
`;
const combined = UTILS_JS + '\n' + I18N_JS + '\n' + stub + '\n' + SOURCE_VIEWER_JS + '\n' + DNA_VIEW_JS + '\n' + ADLOAD_VIEW_JS + '\n' + TIMELINE_JS + '\n' + HEATMAP_JS + '\n' + (TEST_CHANNELS_PRE + CHANNELS_JS) + '\n' + STREAM_VIEW_JS + '\n' + ISSUES_TABLE_JS + '\n' + PROGRAMS_TABLE_JS + '\n' + DOCTOR_RUN_JS +
  '\nmodule.exports = { loadChannelAnalyse, selectSourceInCheckForm, resetCheckForm, renderChannelGrid };';
const fn = new Function('module', 'document', 'window', 'fetch', 'localStorage', combined);
const mod = { exports: {} };
fakeWindow.__activateTabCalls = activateTabCalls;
fn(mod, fakeDocument, fakeWindow, fakeFetch, { getItem: () => null, setItem() {} });
const { selectSourceInCheckForm, resetCheckForm, renderChannelGrid } = mod.exports;

const source = {
  id: 's1', url: 'http://example.com/feed.xml', name: 'Ma Cha\u00eene', provider: 'Prov', format: 'xmltv_generic',
  channelId: 'chan1', logoUrl: null, playerUrl: null, lastCheckedAt: '2026-08-20T14:32:00.000Z',
};

// =======================================================================
// Part 1: the "+" row must actually clear the form, not just switch tabs
// =======================================================================

{
  // Pollute every field the way a previous channel's selection would.
  selectSourceInCheckForm(source);
  getEl('epgRaw').value = 'some leftover pasted content';
  getEl('statusLine').textContent = 'Erreur précédente';
  getEl('statusLine').className = 'status-line err';
  getEl('results').classList.remove('hidden');
  getEl('results').innerHTML = '<div>ancien rapport</div>';
  getEl('checkD1Preview').classList.remove('hidden');
  getEl('checkD1Preview').innerHTML = '<div>ancien aper\u00e7u</div>';

  check('setup: fields are genuinely dirty before reset', getEl('epgUrl').value !== '' && getEl('results').innerHTML !== '');

  resetCheckForm();

  check('reset: epgSourceSelect back to "\u2014 Nouveau lien \u2014"', getEl('epgSourceSelect').value === '');
  check('reset: epgUrl cleared', getEl('epgUrl').value === '');
  check('reset: epgRaw cleared', getEl('epgRaw').value === '');
  check('reset: statusLine cleared, error styling removed', getEl('statusLine').textContent === '' && getEl('statusLine').className === 'status-line');
  check('reset: results hidden and cleared', getEl('results').classList.contains('hidden') && getEl('results').innerHTML === '');
  check('reset: checkD1Preview hidden and cleared', getEl('checkD1Preview').classList.contains('hidden') && getEl('checkD1Preview').innerHTML === '');
}

// --- The "+" row itself calls resetCheckForm() AND switches to Check — not just the tab switch alone. ---
{
  selectSourceInCheckForm(source); // dirty the form again
  activateTabCalls.length = 0;

  elements.channelSidebarList = finalizeEl(rawMakeEl('channelSidebarList')); // fresh list container
  renderChannelGrid([source]);
  const addTile = getEl('channelAddRow');
  check('"+" row is rendered (master, canAddChannels true by default)', typeof addTile.listeners.click === 'function');

  addTile.listeners.click();

  check('"+" row click: the form was actually cleared, not just left as-is', getEl('epgUrl').value === '');
  check('"+" row click: switched to the Check tab', activateTabCalls.includes('check'));
}

// =======================================================================
// Part 2: the read-only panel — a restricted "reader" can still
// regenerate the analysis of their own already-selected channel
// =======================================================================

{
  selectSourceInCheckForm(source);
  check('selecting a channel populates the read-only URL display', getEl('checkReadOnlyUrl').textContent === source.url);
  check('selecting a channel enables the read-only "Analyser" button', getEl('checkReadOnlyRunBtn').disabled === false);
  // The editable form's own fields are populated too — whichever card
  // is actually visible for this session is a CSS-level concern
  // (auth.js), not something selectSourceInCheckForm needs to branch on.
  check('the editable form\u2019s epgUrl is populated too (shared source of truth)', getEl('epgUrl').value === source.url);
}

{
  fetchCalls = [];
  doctorResponse = {
    format: 'xmltv_generic', valid: true,
    channel: { channel_id: 'chan1', channel_name: 'Ma Cha\u00eene', provider: 'Prov' },
    summary: {
      program_count: 5, empty_description_pct: 0, missing_category_pct: 0, missing_image_pct: 0,
      zero_duration_bug_count: 0, overlap_count: 0, gap_count: 0, time_range: null,
      timeline_integrity_pct: 100, identity_coverage_pct: 100, duration_consistency_pct: 100,
      duration_field_present_count: 5,
    },
    issues: [], programs: [], timeline_programs: [], dna: null,
    raw_preview: '', raw_truncated: false, raw_kind: 'xml',
  };

  selectSourceInCheckForm(source); // read-only panel now has this channel's URL loaded
  const readOnlyBtn = getEl('checkReadOnlyRunBtn');
  const runBtn = getEl('runBtn');
  check('checkReadOnlyRunBtn has a click handler wired', typeof readOnlyBtn.listeners.click === 'function');

  const clickPromise = readOnlyBtn.listeners.click();
  check('while the request is in flight: both buttons are disabled together', runBtn.disabled === true && readOnlyBtn.disabled === true);
  await clickPromise;

  const postCall = fetchCalls.find((c) => c.url === '/doctor');
  check('clicking the read-only button triggers a real POST /doctor', Boolean(postCall));
  check('the request uses the channel\u2019s URL (from the shared #epgUrl field, populated by selectSourceInCheckForm)', postCall && JSON.parse(postCall.opts.body).url === source.url);
  check('after completion: both buttons re-enabled', runBtn.disabled === false && readOnlyBtn.disabled === false);
  check('after completion: the report actually rendered (results no longer hidden)', !getEl('results').classList.contains('hidden'));
}

// --- No URL/content at all -> a clear message, no network call, same behavior as the editable form's own guard ---
{
  fetchCalls = [];
  getEl('epgUrl').value = '';
  getEl('epgRaw').value = '';
  getEl('checkReadOnlyRunBtn').listeners.click();
  await new Promise((r) => setTimeout(r, 0));
  check('empty state: no /doctor call was made', !fetchCalls.some((c) => c.url === '/doctor'));
  check('empty state: status line explains why', getEl('statusLine').textContent.includes('URL') || getEl('statusLine').textContent.includes('contenu'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
