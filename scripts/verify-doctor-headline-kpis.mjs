import { runDoctor } from '../src/lib/doctor.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function pivot(programs) {
  return { source: { channel_id: 'c', channel_name: 'C', provider: 'P' }, programs };
}
function p(overrides) {
  return {
    raw_index: overrides.raw_index ?? 0,
    title: 'T', subtitle: null, description: 'd', category: ['x'], image_url: 'http://i',
    start: null, end: null, duration_seconds: null, language: null, id_scheme: 'assetid',
    ...overrides,
  };
}

// --- Test 1: perfectly clean feed, no transitions issue, all durations consistent ---
{
  const programs = [
    p({ raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z', duration_seconds: 1800 }),
    p({ raw_index: 1, start: '2026-08-21T10:30:00.000Z', end: '2026-08-21T11:00:00.000Z', duration_seconds: 1800 }),
    p({ raw_index: 2, start: '2026-08-21T11:00:00.000Z', end: '2026-08-21T11:30:00.000Z', duration_seconds: 1800 }),
  ];
  const r = runDoctor(pivot(programs), 'xmltv_generic', null);
  check('clean feed: timeline_integrity_pct = 100', r.summary.timeline_integrity_pct === 100);
  check('clean feed: identity_coverage_pct = 100', r.summary.identity_coverage_pct === 100);
  check('clean feed: duration_consistency_pct = 100', r.summary.duration_consistency_pct === 100);
  check('clean feed: duration_field_present_count = 3', r.summary.duration_field_present_count === 3);
}

// --- Test 2: one overlap, one gap, out of 4 programs (3 transitions) ---
{
  const programs = [
    p({ raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z' }),
    p({ raw_index: 1, start: '2026-08-21T10:25:00.000Z', end: '2026-08-21T11:00:00.000Z' }), // overlaps prev by 5 min
    p({ raw_index: 2, start: '2026-08-21T11:30:00.000Z', end: '2026-08-21T12:00:00.000Z' }), // 30 min gap after prev
    p({ raw_index: 3, start: '2026-08-21T12:00:00.000Z', end: '2026-08-21T12:30:00.000Z' }), // clean transition
  ];
  const r = runDoctor(pivot(programs), 'xmltv_generic', null);
  console.log('overlap/gap summary:', { overlaps: r.summary.overlap_count, gaps: r.summary.gap_count, integrity: r.summary.timeline_integrity_pct });
  check('3 transitions, 1 overlap + 1 gap -> integrity = (3-1-1)/3 = 33.3%', r.summary.timeline_integrity_pct === 33.3);
}

// --- Test 3: identity coverage with unresolvable IDs ---
{
  const programs = [
    p({ raw_index: 0, id_scheme: 'assetid' }),
    p({ raw_index: 1, id_scheme: 'none' }),
    p({ raw_index: 2, id_scheme: 'unknown' }),
    p({ raw_index: 3, id_scheme: 'assetid' }),
  ];
  const r = runDoctor(pivot(programs), 'xmltv_generic', null);
  check('2/4 resolvable -> identity_coverage_pct = 50', r.summary.identity_coverage_pct === 50);
}

// --- Test 4: duration consistency denominator excludes programs with no duration field at all ---
{
  const programs = [
    p({ raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z', duration_seconds: 1800 }), // consistent
    p({ raw_index: 1, start: '2026-08-21T10:30:00.000Z', end: '2026-08-21T11:00:00.000Z', duration_seconds: 0 }), // zero-duration bug (actual=1800s>30s)
    p({ raw_index: 2, start: '2026-08-21T11:00:00.000Z', end: '2026-08-21T11:30:00.000Z', duration_seconds: null }), // no duration field at all -> excluded from denominator
  ];
  const r = runDoctor(pivot(programs), 'xmltv_generic', null);
  console.log('duration consistency:', { present: r.summary.duration_field_present_count, pct: r.summary.duration_consistency_pct });
  check('denominator only counts the 2 programs WITH a duration field, not all 3', r.summary.duration_field_present_count === 2);
  check('1/2 consistent (the zero-duration one fails) -> 50%', r.summary.duration_consistency_pct === 50);
}

// --- Test 5: single-program feed -> timeline_integrity_pct is null (not 100, not 0 — undefined) ---
{
  const programs = [p({ raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z' })];
  const r = runDoctor(pivot(programs), 'xmltv_generic', null);
  check('single program: no transitions to measure -> timeline_integrity_pct is null', r.summary.timeline_integrity_pct === null);
}

// --- Test 6: no programs have a duration field at all -> duration_consistency_pct is null ---
{
  const programs = [
    p({ raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z', duration_seconds: null }),
    p({ raw_index: 1, start: '2026-08-21T10:30:00.000Z', end: '2026-08-21T11:00:00.000Z', duration_seconds: null }),
  ];
  const r = runDoctor(pivot(programs), 'xmltv_generic', null);
  check('no duration fields present -> duration_consistency_pct is null, not 0 or 100', r.summary.duration_consistency_pct === null);
}

// --- Test 7: every issue has an action (or explicitly null for codes not in the map) ---
{
  const programs = [
    p({ raw_index: 0, title: '', start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z' }), // missing title
    p({ raw_index: 1, start: null, end: null }), // missing time
  ];
  const r = runDoctor(pivot(programs), 'xmltv_generic', null);
  check('at least 2 issues generated', r.issues.length >= 2);
  const missingTitleIssue = r.issues.find((i) => i.code === 'MISSING_TITLE');
  const missingTimeIssue = r.issues.find((i) => i.code === 'MISSING_TIME');
  check('MISSING_TITLE issue has a non-empty action', missingTitleIssue && typeof missingTitleIssue.action === 'string' && missingTitleIssue.action.length > 0);
  check('MISSING_TIME issue has a non-empty action', missingTimeIssue && typeof missingTimeIssue.action === 'string' && missingTimeIssue.action.length > 0);
}

// --- Test 8: overlap and gap issues get their actions too ---
{
  const programs = [
    p({ raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z' }),
    p({ raw_index: 1, start: '2026-08-21T10:25:00.000Z', end: '2026-08-21T11:00:00.000Z' }),
    p({ raw_index: 2, start: '2026-08-21T12:00:00.000Z', end: '2026-08-21T12:30:00.000Z' }),
  ];
  const r = runDoctor(pivot(programs), 'xmltv_generic', null);
  const overlapIssue = r.issues.find((i) => i.code === 'OVERLAP');
  const gapIssue = r.issues.find((i) => i.code === 'GAP');
  check('OVERLAP issue has an action', overlapIssue && overlapIssue.action);
  check('GAP issue has an action', gapIssue && gapIssue.action);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
