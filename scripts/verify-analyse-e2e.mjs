// Self-contained end-to-end test: real fixture -> normalize() ->
// runDoctor() -> the same ERROR_FLAG_KEYS extraction doctor-run.js
// does -> real client rendering. No network, no D1 dependency (the
// D1 round-trip itself is covered separately by
// verify-timeline-d1-sourced.mjs) — this test is about confirming
// the whole chain from "Doctor flags a program" to "the timeline
// actually shows a red bar for it" with genuine fixture data, not a
// captured server response that wouldn't survive on a fresh machine.

import { readFileSync } from 'fs';
import { normalize } from '../src/lib/normalizer.js';
import { runDoctor } from '../src/lib/doctor.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { STATE_JS } from '../src/frontend/client/state.js';
import { SOURCE_VIEWER_JS } from '../src/frontend/client/source-viewer.js';
import { DNA_VIEW_JS } from '../src/frontend/client/dna-view.js';
import { ADLOAD_VIEW_JS } from '../src/frontend/client/adload-view.js';
import { CONTENT_VIEW_JS } from '../src/frontend/client/content-view.js';
import { TIMELINE_JS } from '../src/frontend/client/timeline.js';
import { WEEK_VIEW_JS } from '../src/frontend/client/week-view.js';
import { HEATMAP_JS } from '../src/frontend/client/heatmap.js';
import { CHANNELS_JS } from '../src/frontend/client/channels.js';
import { STREAM_VIEW_JS } from '../src/frontend/client/stream-view.js';
import { ISSUES_TABLE_JS } from '../src/frontend/client/issues-table.js';
import { PROGRAMS_TABLE_JS } from '../src/frontend/client/programs-table.js';
import { DOCTOR_RUN_JS } from '../src/frontend/client/doctor-run.js';
// Globaux définis ailleurs dans l'app réelle (sources.js, onglet Monétisation) : stubs pour ces tests isolés.
const TEST_CHANNELS_PRE = 'function allDistributionPlatforms() { return []; }\nfunction refreshMonetizationTab() {}\nvar window = (typeof window !== \"undefined\") ? window : {};\n';


const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', disabled: false, value: '', listeners: {}, dataset: {}, _classes: new Set() };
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
const fakeWindow = {};

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// Build a report exactly like routes/doctor.js does, minus the D1
// round-trip (already covered elsewhere) — timeline_programs falls
// back to the raw pivot reshaped, same as when D1 is unavailable.
const raw = readFileSync('fixtures/xmltv-error-test.xml', 'utf8');
const { pivot, format, parseError } = normalize(raw);
const report = runDoctor(pivot, format, parseError);
report.dna = null;
report.pivot_sample = pivot.programs.slice(0, 3);
report.raw_preview = raw;
report.raw_truncated = false;
report.raw_kind = 'xml';
report.timeline_programs = pivot.programs.map((p) => ({
  title: p.title, subtitle: p.subtitle, description: p.description,
  start: p.start, end: p.end, duration_seconds: p.duration_seconds,
  category: p.category || [], image_url: p.image_url, language: p.language,
}));

const sourcesStub = `let sourcesAll = [];`;

const combined = UTILS_JS + '\n' + I18N_JS + '\n' + STATE_JS + '\n' + sourcesStub + '\n' + SOURCE_VIEWER_JS + '\n' + DNA_VIEW_JS + '\n' + ADLOAD_VIEW_JS + '\n' + CONTENT_VIEW_JS + '\n' + TIMELINE_JS + '\n' + WEEK_VIEW_JS + '\n' + HEATMAP_JS + '\n' + (TEST_CHANNELS_PRE + CHANNELS_JS) + '\n' + STREAM_VIEW_JS + '\n' + ISSUES_TABLE_JS + '\n' + PROGRAMS_TABLE_JS + '\n' + DOCTOR_RUN_JS +
  '\nmodule.exports = { renderReport };';
const fn = new Function('module', 'document', 'window', 'fetch', 'confirm', 'localStorage', combined);
const mod = { exports: {} };
fn(mod, fakeDocument, fakeWindow, async () => ({ ok: true, json: async () => ({}) }), () => true, { getItem: () => null, setItem() {}, removeItem() {} });
const { renderReport } = mod.exports;

renderReport(report);

const analyseHtml = elements['analyseHeaderWrap'].innerHTML;
check('channel name appears in the Analyse header (now written to the persistent analyseHeaderWrap slot, not inside analyseResults)', analyseHtml.includes('Chaine Test Erreur'));
check('provider appears in the Analyse header', analyseHtml.includes('Test Erreur'));

const trackHtml = elements['timelineTrack'].innerHTML;
console.log('\n=== timeline track HTML ===');
console.log(trackHtml);

check('clean program has no error class', !/tl-block[^"]*error[^"]*"[^>]*>[\s\S]{0,200}?Programme Propre/.test(trackHtml));
check('the invalid-range program DOES get tl-block-error, end to end', /tl-block[^"]*error[^"]*"[^>]*>[\s\S]{0,200}?Programme Plage Invalide/.test(trackHtml));

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
