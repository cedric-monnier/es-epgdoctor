// summarizeTopIssues (generate-frontend-modules.mjs, real source of
// doctor-run.js) and doctor.js's own aggregated pushIssue calls —
// Cédric, 2026-08-25, on a real screenshot: "dans le check, la
// section pb detecté dit 1 sans catégories puis plus loin 316
// contenus sans catégorie. ce n'est pas coherent (pareil pour autre
// type de pb)."
//
// The real bug: aggregated issue codes (MISSING_CATEGORY,
// DURATION_FIELD_UNRELIABLE, EMPTY_DESCRIPTIONS, MISSING_IMAGE,
// UNRESOLVABLE_IDS) only ever produce ONE issue object per report
// (doctor.js's own "one issue per category, not one per program"
// comment) — the top summary card was counting that one OBJECT, not
// the real affected-program count already baked into the object's
// own message text.

import { runDoctor } from '../src/lib/doctor.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';
import { ISSUES_TABLE_JS } from '../src/frontend/client/issues-table.js';
import { DOCTOR_RUN_JS } from '../src/frontend/client/doctor-run.js';
import { STREAM_VIEW_JS } from '../src/frontend/client/stream-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// Real summarizeTopIssues, extracted from the real generated bundle —
// not a reimplementation that could silently drift from the real one.
// doctor-run.js wires real event listeners at its top level
// ($('runBtn').addEventListener(...)), so a minimal fake document is
// needed just to let that run without throwing — never exercised by
// these tests, only summarizeTopIssues itself is. SEVERITY_ORDER
// (used inside summarizeTopIssues) lives in issues-table.js, not
// doctor-run.js itself — included for the same reason.
function makeFakeEl() {
  return { addEventListener() {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } } };
}
const fakeDocument = { getElementById: () => makeFakeEl(), querySelectorAll: () => [] };
const fakeWindow = {};
const combined = UTILS_JS + '\n' + I18N_JS + '\n' + ISSUES_TABLE_JS + '\n' + DOCTOR_RUN_JS + '\n' + STREAM_VIEW_JS + '\nmodule.exports = { summarizeTopIssues: typeof summarizeTopIssues !== "undefined" ? summarizeTopIssues : null };';
const fn = new Function('module', 'document', 'window', 'localStorage', combined);
const mod = { exports: {} };
fn(mod, fakeDocument, fakeWindow, { getItem: () => null, setItem() {} });
const { summarizeTopIssues } = mod.exports;

check('summarizeTopIssues is genuinely exported from the real bundle, not undefined', typeof summarizeTopIssues === 'function');

// =======================================================================
// The exact real-world case from Cédric's screenshot — a real 316-program
// pivot with a category on none of them, and a duration field
// diverging from start/end on most of them.
// =======================================================================
{
  const TOTAL = 316;
  const programs = [];
  for (let i = 0; i < TOTAL; i++) {
    const startMs = Date.UTC(2026, 7, 25, 0, i * 3, 0);
    const endMs = startMs + 3 * 60 * 1000;
    programs.push({
      title: 'Programme ' + i,
      subtitle: null,
      description: 'Une vraie description exploitable pour ce programme.',
      category: [], // every single one — real 100% MISSING_CATEGORY
      start: new Date(startMs).toISOString(),
      end: new Date(endMs).toISOString(),
      // duration_seconds diverges from the real start/end gap (180s)
      // by far more than the tolerance, for all but a real handful —
      // reconstitutes the real "294/316 (93%)" from the screenshot.
      duration_seconds: i < 294 ? 9999 : 180,
      image_url: 'https://example.com/img.png',
      image_width: null,
      image_height: null,
      language: null,
      rating: null,
      production_date: null,
      episode: null,
      raw_index: i,
      uid: 'uid-' + i,
      id_scheme: 'unknown',
    });
  }
  const pivot = { programs, source: { format: 'xmltv_generic', channel_id: 'chan1', channel_name: 'Test', provider: null } };
  const report = runDoctor(pivot, 'xmltv_generic', null);

  const missingCategoryIssue = report.issues.find((i) => i.code === 'MISSING_CATEGORY');
  check('runDoctor genuinely produces exactly ONE MISSING_CATEGORY issue object for the whole report (confirmed still true — the aggregation itself is correct, only the summary card\u2019s OWN count was wrong)', report.issues.filter((i) => i.code === 'MISSING_CATEGORY').length === 1);
  check('that single object now carries the REAL affected count as a genuine field, not just prose', missingCategoryIssue.affected_count === TOTAL);

  const top = summarizeTopIssues(report.issues);
  const missingCategoryEntry = top.find((t) => t.code === 'MISSING_CATEGORY');
  check('the top summary card genuinely shows the real 316 affected programs, not "1" (Cédric\u2019s exact real screenshot)', missingCategoryEntry && missingCategoryEntry.count === TOTAL);

  const durationEntry = top.find((t) => t.code === 'DURATION_FIELD_UNRELIABLE');
  check('the same real fix applies to every other aggregated code too (Cédric: "pareil pour autre type de pb") — DURATION_FIELD_UNRELIABLE shows the real 294, not 1', durationEntry && durationEntry.count === 294);
}

// =======================================================================
// A genuinely per-program issue (MISSING_TITLE) must keep counting
// real occurrences correctly — this fix must never break the
// already-correct codes.
// =======================================================================
{
  const programs = [
    { title: '', description: 'x', category: ['Fiction'], start: '2026-08-25T10:00:00.000Z', end: '2026-08-25T10:30:00.000Z', duration_seconds: 1800, raw_index: 0, uid: 'u0', id_scheme: 'unknown' },
    { title: '', description: 'x', category: ['Fiction'], start: '2026-08-25T11:00:00.000Z', end: '2026-08-25T11:30:00.000Z', duration_seconds: 1800, raw_index: 1, uid: 'u1', id_scheme: 'unknown' },
    { title: 'A Real Title', description: 'x', category: ['Fiction'], start: '2026-08-25T12:00:00.000Z', end: '2026-08-25T12:30:00.000Z', duration_seconds: 1800, raw_index: 2, uid: 'u2', id_scheme: 'unknown' },
  ];
  const pivot = { programs, source: { format: 'xmltv_generic', channel_id: 'chan1', channel_name: 'Test', provider: null } };
  const report = runDoctor(pivot, 'xmltv_generic', null);

  check('MISSING_TITLE genuinely produces one real issue object per actual empty-title program (2), not aggregated', report.issues.filter((i) => i.code === 'MISSING_TITLE').length === 2);

  const top = summarizeTopIssues(report.issues);
  const titleEntry = top.find((t) => t.code === 'MISSING_TITLE');
  check('a genuinely per-occurrence code (MISSING_TITLE) still counts real object occurrences correctly (2), unaffected by this fix', titleEntry && titleEntry.count === 2);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
