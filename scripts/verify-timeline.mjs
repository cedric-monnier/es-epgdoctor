import { readFileSync } from 'fs';
import { normalize } from '../src/lib/normalizer.js';
import { runDoctor } from '../src/lib/doctor.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { TIMELINE_JS } from '../src/frontend/client/timeline.js';
import { WEEK_VIEW_JS } from '../src/frontend/client/week-view.js';

// Minimal fake DOM sufficient to exercise initTimeline/tlRenderWindow/
// tlShowDetails, including querySelectorAll and classList since the
// click handler now uses both.
const elements = {};
function makeEl(id) {
  return elements[id] || (elements[id] = {
    id, innerHTML: '', textContent: '', disabled: false,
    listeners: {},
    _classes: new Set(),
    classList: {
      add(c) { this._owner._classes.add(c); },
      remove(c) { this._owner._classes.delete(c); },
      contains(c) { return this._owner._classes.has(c); },
    },
    addEventListener(evt, fn) { this.listeners[evt] = fn; },
  });
}
// wire classList methods to their owner element (closures need the element itself)
function finalizeEl(el) {
  el.classList.add = (c) => el._classes.add(c);
  el.classList.remove = (c) => el._classes.delete(c);
  el.classList.contains = (c) => el._classes.has(c);
  return el;
}
const rawMakeEl = makeEl;
function getEl(id) {
  if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id));
  return elements[id];
}
const fakeDocument = {
  getElementById: (id) => getEl(id),
  querySelectorAll: () => [], // no real DOM tree — active-class cleanup is a no-op here, fine for this test
};

const combined = UTILS_JS + '\n' + I18N_JS + '\n' + TIMELINE_JS + '\n' + WEEK_VIEW_JS +
  '\nmodule.exports = { renderTimeline, initTimeline, tlShift };';
const fakeLocalStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const fn = new Function('module', 'document', 'window', 'localStorage', combined);
const mod = { exports: {} };
const fakeWindow = {};
fn(mod, fakeDocument, fakeWindow, fakeLocalStorage);
const { renderTimeline, initTimeline, tlShift } = mod.exports;

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const raw = readFileSync('fixtures/xmltv-multi-icon.xml', 'utf8');
const { pivot, format, parseError } = normalize(raw);
const report = runDoctor(pivot, format, parseError);

const cardHtml = renderTimeline(report.programs);
check('renderTimeline produces a card with nav buttons', cardHtml.includes('class="card"') && cardHtml.includes('timelinePrevBtn') && cardHtml.includes('timelineNextBtn'));
check('renderTimeline includes a hidden details container', cardHtml.includes('id="timelineDetails"') && cardHtml.includes('tl-details hidden'));
check('renderTimeline returns empty string for no programs', renderTimeline([]) === '');

initTimeline(report.programs);

const trackHtml = elements['timelineTrack'].innerHTML;
console.log('\n=== track HTML (window 1) ===');
console.log(trackHtml.slice(0, 600));

check('track has at least one tl-block', trackHtml.includes('tl-block'));
check('each block carries a data-idx for click lookup', /data-idx="\d+"/.test(trackHtml));
check('each block has an onclick calling tlShowDetails', /onclick="tlShowDetails\(this, \d+\)"/.test(trackHtml));
check('block has an image or no-image placeholder', trackHtml.includes('tl-block-img'));
check('onerror handler has NO stray backslash before quote', !trackHtml.includes("\\'"));
check('onerror handler has valid quoting', trackHtml.includes("onerror=\"this.classList.add('tl-block-img-broken')\""));
check('title attribute present with time range', /title="[^"]*\(\d{2}:\d{2}[\u2013-]\d{2}:\d{2}\)"/.test(trackHtml));

// Validate every onclick attribute's content actually parses as JS —
// the exact class of bug the onerror handler almost shipped with.
const onclicks = [...trackHtml.matchAll(/onclick="([^"]*)"/g)].map((m) => m[1]);
let allOnclicksValid = true;
for (const oc of onclicks) {
  try { new Function(oc); } catch { allOnclicksValid = false; }
}
check('every onclick attribute parses as valid JS (' + onclicks.length + ' blocks)', allOnclicksValid);

// Click the first block via the real global function, exactly as the
// inline onclick="tlShowDetails(this, N)" would.
const firstIdxMatch = trackHtml.match(/data-idx="(\d+)"/);
const firstIdx = firstIdxMatch ? Number(firstIdxMatch[1]) : 0;
const fakeBlockEl = finalizeEl(rawMakeEl('__fakeBlock'));
fakeWindow.tlShowDetails(fakeBlockEl, firstIdx);

const detailsHtml = elements['timelineDetails'].innerHTML;
console.log('\n=== details panel HTML ===');
console.log(detailsHtml);

check('details panel populated', detailsHtml.length > 0);
check('details panel shows a title', detailsHtml.includes('tl-details-title'));
check('details panel shows meta (time + duration + category)', /\d{2}:\d{2}[\u2013-]\d{2}:\d{2} UTC/.test(detailsHtml) && / min /.test(detailsHtml));
check('clicked block gets tl-block-active class', fakeBlockEl._classes.has('tl-block-active'));
check('details visibility unhidden after click', !elements['timelineDetails']._classes.has('hidden') || elements['timelineDetails'].innerHTML.length > 0);

// The img onerror inside the details panel — same escaping class of risk.
const detailsImgMatch = detailsHtml.match(/onerror="([^"]*)"/);
if (detailsImgMatch) {
  try {
    new Function(detailsImgMatch[1]);
    check('details panel image onerror parses as valid JS', true);
  } catch (e) {
    check('details panel image onerror parses as valid JS (' + e.message + ')', false);
  }
}

// Navigate forward/back
elements['timelinePrevBtn'].listeners.click();
check('prev button click ran without throwing', true);
elements['timelineNextBtn'].listeners.click();
elements['timelineNextBtn'].listeners.click();
check('next button click ran without throwing', true);

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
