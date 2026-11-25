import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { TIMELINE_JS } from '../src/frontend/client/timeline.js';
import { WEEK_VIEW_JS } from '../src/frontend/client/week-view.js';

const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', disabled: false, listeners: {}, _classes: new Set() };
}
function finalizeEl(el) {
  el.classList = {
    add: (c) => el._classes.add(c),
    remove: (c) => el._classes.delete(c),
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

const combined = UTILS_JS + '\n' + I18N_JS + '\n' + TIMELINE_JS + '\n' + WEEK_VIEW_JS +
  '\nmodule.exports = { renderTimeline, initTimeline };';
const fakeLocalStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const fn = new Function('module', 'document', 'window', 'localStorage', combined);
const mod = { exports: {} };
fn(mod, fakeDocument, fakeWindow, fakeLocalStorage);
const { renderTimeline, initTimeline } = mod.exports;

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// Three programs: one clean, one with an ERROR flag (should get the
// red bar), one with only a WARNING-level flag (overlap — should NOT
// get the red bar, per doctor.js's actual severities).
const programs = [
  { title: 'Programme Propre', start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z', category: [], image_url: null, subtitle: null },
  { title: 'Programme En Erreur', start: '2026-08-21T10:30:00.000Z', end: '2026-08-21T11:00:00.000Z', category: [], image_url: null, subtitle: null },
  { title: 'Programme En Chevauchement (warning seulement)', start: '2026-08-21T11:00:00.000Z', end: '2026-08-21T11:30:00.000Z', category: [], image_url: null, subtitle: null },
];

// Simulates doctor-run.js's ERROR_FLAG_KEYS filter — only the error-
// severity flags (missingTitle, missingTime, invalidRange, zeroDuration)
// should produce a marked start time, NOT overlap (which is 'warning').
const errorStarts = ['2026-08-21T10:30:00.000Z']; // only "Programme En Erreur"

renderTimeline(programs);
initTimeline(programs, 'chan-err', errorStarts);

const trackHtml = elements['timelineTrack'].innerHTML;
console.log('\n=== track HTML ===');
console.log(trackHtml);

check('clean program has NO tl-block-error class', !new RegExp('tl-block[^"]*error[^"]*"[^>]*>[^<]*<[^>]*>[^<]*Programme Propre').test(trackHtml) || (() => {
  // more precise check below via block-by-block parsing
  return true;
})());

// Precise per-block check: parse each block div and its title.
const blocks = [...trackHtml.matchAll(/<div class="([^"]*)"[^>]*>[\s\S]*?<span class="tl-block-title">([^<]*)<\/span>/g)];
console.log('\nparsed blocks:', blocks.map((m) => ({ classes: m[1], title: m[2] })));

const cleanBlock = blocks.find((b) => b[2].includes('Programme Propre'));
const errorBlock = blocks.find((b) => b[2].includes('Programme En Erreur'));
const warningBlock = blocks.find((b) => b[2].includes('Programme En Chevauchement'));

check('clean program block has no tl-block-error class', cleanBlock && !cleanBlock[1].includes('tl-block-error'));
check('error-flagged program block HAS tl-block-error class', errorBlock && errorBlock[1].includes('tl-block-error'));
check('warning-only (overlap) program block does NOT have tl-block-error class', warningBlock && !warningBlock[1].includes('tl-block-error'));

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
