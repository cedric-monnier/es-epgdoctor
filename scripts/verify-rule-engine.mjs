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
    start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z', duration_seconds: null, language: null,
    id_scheme: 'assetid', rating: { system: 'TVPG', value: 'TV-G' }, production_date: '2020', image_width: 1920, image_height: 1080,
    ...overrides,
  };
}

function findRule(report, ruleName) {
  return report.rule_engine.find((r) => r.rule === ruleName);
}

// --- Test 1: a fully clean feed -> every rule PASS (or N/A where genuinely unmeasurable) ---
{
  const programs = [
    p({ raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z' }),
    p({ raw_index: 1, start: '2026-08-21T10:30:00.000Z', end: '2026-08-21T11:00:00.000Z' }),
  ];
  const report = runDoctor(pivot(programs), 'xmltv_generic', null);
  check('clean feed: XML validity = pass', findRule(report, 'Validité XML/JSON').status === 'pass');
  check('clean feed: schedule continuity = pass', findRule(report, 'Continuité de la grille').status === 'pass');
  check('clean feed: identity = pass', findRule(report, 'Identité des programmes').status === 'pass');
  check('clean feed: missing titles = pass', findRule(report, 'Titres manquants').status === 'pass');
  check('clean feed: missing rating = pass (all programs have one)', findRule(report, 'Classification (rating) manquante').status === 'pass');
}

// --- Test 2: error-severity issue (missing title) -> FAIL, not WARN ---
{
  const programs = [p({ raw_index: 0, title: '' }), p({ raw_index: 1 })];
  const report = runDoctor(pivot(programs), 'xmltv_generic', null);
  const rule = findRule(report, 'Titres manquants');
  check('missing title (error severity) -> status = fail, not warn', rule.status === 'fail');
  check('observed count reflects the actual 1/2', rule.observed === '1/2');
  check('action text present for a failing rule', typeof rule.action === 'string' && rule.action.length > 0);
}

// --- Test 3: warning-severity issue (missing description) -> WARN, not FAIL ---
{
  const programs = [p({ raw_index: 0, description: '' }), p({ raw_index: 1 })];
  const report = runDoctor(pivot(programs), 'xmltv_generic', null);
  const rule = findRule(report, 'Descriptions manquantes');
  check('missing description (warning severity) -> status = warn, not fail', rule.status === 'warn');
}

// --- Test 4: schedule continuity with an overlap -> fail (worse than a gap alone) ---
{
  const programs = [
    p({ raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z' }),
    p({ raw_index: 1, start: '2026-08-21T10:25:00.000Z', end: '2026-08-21T11:00:00.000Z' }), // overlaps by 5 min
  ];
  const report = runDoctor(pivot(programs), 'xmltv_generic', null);
  const rule = findRule(report, 'Continuité de la grille');
  check('an overlap present -> status = fail', rule.status === 'fail');
  check('action mentions inspecting the conflicting events', rule.action.includes('conflit'));
}

// --- Test 5: only 1 program -> schedule continuity is genuinely N/A, not pass or warn ---
{
  const programs = [p({ raw_index: 0 })];
  const report = runDoctor(pivot(programs), 'xmltv_generic', null);
  const rule = findRule(report, 'Continuité de la grille');
  check('single program: no transitions -> status = na', rule.status === 'na');
}

// --- Test 6: no duration field declared anywhere -> duration consistency rule is N/A ---
{
  const programs = [p({ raw_index: 0, duration_seconds: null }), p({ raw_index: 1, duration_seconds: null })];
  const report = runDoctor(pivot(programs), 'xmltv_generic', null);
  const rule = findRule(report, 'Cohérence des durées');
  check('no duration field anywhere -> status = na', rule.status === 'na');
}

// --- Test 7: new metadata completeness fields correctly tracked ---
{
  const programs = [
    p({ raw_index: 0, rating: null, production_date: null, image_width: null, image_height: null }),
    p({ raw_index: 1 }), // has all three
  ];
  const report = runDoctor(pivot(programs), 'xmltv_generic', null);
  check('missing_rating_count = 1/2', report.summary.missing_rating_count === 1 && report.summary.missing_rating_pct === 50);
  check('missing_production_date_count = 1/2', report.summary.missing_production_date_count === 1);
  check('missing_artwork_dimensions_count = 1/2 (missing width AND height)', report.summary.missing_artwork_dimensions_count === 1);
}

// --- Test 8: image dimensions counted as missing if EITHER width or height is absent (partial data isn't usable) ---
{
  const programs = [p({ raw_index: 0, image_width: 1920, image_height: null })];
  const report = runDoctor(pivot(programs), 'xmltv_generic', null);
  check('width present but height missing -> still counted as missing artwork dimensions', report.summary.missing_artwork_dimensions_count === 1);
}

// --- Test 9: exactly 13 rules present, always (a stable table shape regardless of feed content) ---
{
  const programs = [p({ raw_index: 0 })];
  const report = runDoctor(pivot(programs), 'xmltv_generic', null);
  check('rule_engine has exactly 13 rows', report.rule_engine.length === 13);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
