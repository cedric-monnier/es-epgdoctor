import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { TIMELINE_JS } from '../src/frontend/client/timeline.js';
import { WEEK_VIEW_JS } from '../src/frontend/client/week-view.js';
import { HEATMAP_JS } from '../src/frontend/client/heatmap.js';
import { DNA_VIEW_JS } from '../src/frontend/client/dna-view.js';
import { ADLOAD_VIEW_JS } from '../src/frontend/client/adload-view.js';
import { MONETIZATION_VIEW_JS } from '../src/frontend/client/monetization-view.js';
import { CONTENT_VIEW_JS } from '../src/frontend/client/content-view.js';
import { CHANNELS_JS } from '../src/frontend/client/channels.js';
import { STREAM_VIEW_JS } from '../src/frontend/client/stream-view.js';
import { SOURCE_VIEWER_JS } from '../src/frontend/client/source-viewer.js';
import { ISSUES_TABLE_JS } from '../src/frontend/client/issues-table.js';
import { PROGRAMS_TABLE_JS } from '../src/frontend/client/programs-table.js';
import { DOCTOR_RUN_JS } from '../src/frontend/client/doctor-run.js';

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
const fakeDocument = {
  getElementById: (id) => getEl(id),
  querySelectorAll: () => [],
};
const fakeWindow = {};

let fetchCalls = [];
const channelHistoryPayload = {
  programs: [
    { title: 'A', start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z', has_error: false },
    { title: 'B', start: '2026-08-21T11:00:00.000Z', end: '2026-08-21T11:30:00.000Z', has_error: true },
    { title: 'C', start: '2026-08-21T12:00:00.000Z', end: '2026-08-21T12:30:00.000Z', has_error: false },
  ],
};
const fakeFetch = async (urlStr) => {
  fetchCalls.push(urlStr);
  if (urlStr.includes('/channel-history')) return { ok: true, json: async () => channelHistoryPayload };
  if (urlStr.includes('/channel-heatmap')) return { ok: true, json: async () => ({ heatmap: { days: [], density: [], freshness: [], quality: [] }, truncated: false }) };
  if (urlStr.includes('/channel-dna')) return { ok: true, json: async () => ({ dna: null, range: {} }) };
  return { ok: false };
};

const stub = `
function authHeaders() { return {}; }
let IS_ADMIN = true;
let sourcesAll = [];
function updateSourceFieldsVisibility() {
  const url = $('epgSourceSelect').value;
  $('deleteSourceBtn').classList.toggle('hidden', !url);
  $('sourceLogoField').classList.toggle('hidden', !url);
}
function activateTab() {}
`;
const combined = UTILS_JS + '\n' + I18N_JS + '\n' + stub + '\n' + SOURCE_VIEWER_JS + '\n' + DNA_VIEW_JS + '\n' + ADLOAD_VIEW_JS + '\n' + MONETIZATION_VIEW_JS + '\n' + CONTENT_VIEW_JS + '\n' + TIMELINE_JS + '\n' + WEEK_VIEW_JS + '\n' + HEATMAP_JS + '\n' + CHANNELS_JS + '\n' + STREAM_VIEW_JS + '\n' + ISSUES_TABLE_JS + '\n' + PROGRAMS_TABLE_JS + '\n' + DOCTOR_RUN_JS +
  '\nmodule.exports = { loadChannelAnalyse, renderReport };';
const fn = new Function('module', 'document', 'window', 'fetch', 'localStorage', combined);
const mod = { exports: {} };
fn(mod, fakeDocument, fakeWindow, fakeFetch, { getItem: () => null, setItem() {} });
const { loadChannelAnalyse, renderReport } = mod.exports;

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const source = {
  id: 's1', url: 'http://example.com/feed.xml', name: 'Ma Chaîne', provider: 'Prov',
  channelId: 'chan1', logoUrl: null, lastCheckedAt: '2026-08-20T14:32:00.000Z',
};

// hmMetricSelect/hmWeekStart/dnaScopeSelect/dnaWeekStart defaults, same
// reasoning as earlier tests: our fake DOM doesn't parse rendered HTML
// into real default attribute values.
getEl('hmMetricSelect').value = 'density';
getEl('hmWeekStart').value = '2026-08-15';
getEl('dnaScopeSelect').value = 'week';
getEl('dnaWeekStart').value = '2026-08-15';

await loadChannelAnalyse(source);
await new Promise((r) => setTimeout(r, 0));

check('epgSourceSelect got pre-filled with the channel URL', getEl('epgSourceSelect').value === source.url);
check('epgUrl field got pre-filled too', getEl('epgUrl').value === source.url);
check('epgRaw field was cleared (avoid a stale pasted-content conflicting with the URL)', getEl('epgRaw').value === '');
check('checkD1Preview became visible', !getEl('checkD1Preview').classList.contains('hidden'));

const previewHtml = getEl('checkD1Preview').innerHTML;
console.log('\n=== checkD1Preview HTML ===');
console.log(previewHtml);

check('preview shows the last-checked date', previewHtml.includes('20/08/2026'));
check('preview shows the program count (3)', />3</.test(previewHtml) || previewHtml.includes('kpi-value">3<'));
check('preview computes clean % correctly: 2 clean / 3 known = 66.7%', previewHtml.includes('66.7%'));
check('footer wording is unambiguous ("sur N évalué(s)", not "N évalué(s) sans erreur")', previewHtml.includes('sur 3 programme(s) évalué(s)'));
check('preview fetched from /channel-history, not /doctor', fetchCalls.some((c) => c.includes('/channel-history')) && !fetchCalls.some((c) => c === '/doctor'));

// --- Now simulate a REAL live check completing — the D1 preview must get hidden ---
const liveReport = {
  format: 'xmltv_generic',
  valid: true,
  channel: { channel_id: 'chan1', channel_name: 'Ma Chaîne', provider: 'Prov' },
  summary: {
    program_count: 5, empty_description_pct: 0, missing_category_pct: 0, missing_image_pct: 0,
    zero_duration_bug_count: 0, overlap_count: 0, gap_count: 0, time_range: null,
    timeline_integrity_pct: 100, identity_coverage_pct: 100, duration_consistency_pct: 100,
    duration_field_present_count: 5,
  },
  issues: [],
  programs: [],
  timeline_programs: [],
  dna: null,
  raw_preview: '', raw_truncated: false, raw_kind: 'xml',
};
renderReport(liveReport);

check('after a real check, checkD1Preview is hidden again', getEl('checkD1Preview').classList.contains('hidden'));
check('after a real check, checkD1Preview content is cleared', getEl('checkD1Preview').innerHTML === '');

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
