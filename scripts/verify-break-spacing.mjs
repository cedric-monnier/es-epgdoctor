// Verifies computeBreakSpacing (lib/adload.js): average / median / min
// start-to-start interval between ad breaks, the flag for intervals
// shorter than the platform cadence (default 12 min), the exclusion of
// >3h data holes (counted, never averaged), and the null cases.
import { computeBreakSpacing } from '../src/lib/adload.js';

let failures = 0;
function check(name, cond) {
  if (cond) console.log('  ok   -', name);
  else { console.log('  FAIL -', name); failures++; }
}
const at = (iso) => ({ break_start: iso });

// Day of breaks: 10:00, 10:12, 10:24, 10:30 (6 min), 10:36 (6 min), then a
// 5 h hole (data missing), then 15:36, 15:48.
const rows = [
  at('2026-09-01T10:00:00.000Z'), at('2026-09-01T10:12:00.000Z'), at('2026-09-01T10:24:00.000Z'),
  at('2026-09-01T10:30:00.000Z'), at('2026-09-01T10:36:00.000Z'),
  at('2026-09-01T15:36:00.000Z'), at('2026-09-01T15:48:00.000Z'),
];
const r = computeBreakSpacing(rows);
// intervals: 12, 12, 6, 6, [hole excluded], 12  => 5 intervals, avg 9.6
check('5 intervals kept, 1 hole excluded', r.intervals_count === 5 && r.gaps_excluded === 1);
check('average = 9.6 min', r.avg_interval_min === 9.6);
check('median = 12 min', r.median_interval_min === 12);
check('min = 6 min, max = 12 min', r.min_interval_min === 6 && r.max_interval_min === 12);
check('avg below the 12 min target is flagged', r.avg_below_target === true);
check('2 intervals below target (the two 6 min ones), 40%', r.below_target_count === 2 && r.below_target_pct === 40);
check('exactly 12 min is NOT below target (strict <)', r.below_target_count === 2);
check('forbidden (<= 5 min) = 0 since the shortest is 6', r.forbidden_count === 0 && r.forbidden_max_minutes === 5);
check('worst_intervals lists the 2 short ones, shortest first', r.worst_intervals.length === 2 && r.worst_intervals[0].interval_min === 6);
check('short_by_hour_utc counts by the hour of the ending break (10h -> 2)', r.short_by_hour_utc[10] === 2 && r.short_by_hour_utc.reduce((a, b) => a + b, 0) === 2);

// Unsorted input gives the same result
const shuffled = [rows[3], rows[0], rows[6], rows[2], rows[5], rows[1], rows[4]];
check('input order does not matter', computeBreakSpacing(shuffled).avg_interval_min === 9.6);

// Custom target
const t15 = computeBreakSpacing(rows, { targetMinutes: 15 });
check('custom target 15: all 5 intervals below, avg flagged', t15.below_target_count === 5 && t15.target_minutes === 15);
const tBad = computeBreakSpacing(rows, { targetMinutes: -3 });
check('invalid target falls back to 12', tBad.target_minutes === 12);
check('string target "8" accepted; 0 and 99 fall back', computeBreakSpacing(rows, { targetMinutes: '8' }).target_minutes === 8 && computeBreakSpacing(rows, { targetMinutes: 0 }).target_minutes === 12 && computeBreakSpacing(rows, { targetMinutes: 99 }).target_minutes === 12);
check('null target (missing query param) falls back to 12', computeBreakSpacing(rows, { targetMinutes: null }).target_minutes === 12);
const fb = computeBreakSpacing([at('2026-09-01T10:00:00.000Z'), at('2026-09-01T10:05:00.000Z'), at('2026-09-01T10:10:01.000Z'), at('2026-09-01T10:22:00.000Z')]);
check('forbidden: exactly 5 min counts, 5m01s does not', fb.forbidden_count === 1 && fb.forbidden_pct === 33.3);

// Healthy channel: every interval >= 12 -> avg not below target, nothing flagged
const ok = computeBreakSpacing([at('2026-09-01T10:00:00.000Z'), at('2026-09-01T10:15:00.000Z'), at('2026-09-01T10:30:00.000Z')]);
check('healthy channel: avg 15, nothing flagged', ok.avg_interval_min === 15 && ok.avg_below_target === false && ok.below_target_count === 0 && ok.worst_intervals.length === 0);

// Null cases
check('no rows -> null', computeBreakSpacing([]) === null && computeBreakSpacing(null) === null);
check('one break -> null', computeBreakSpacing([at('2026-09-01T10:00:00.000Z')]) === null);
check('only a >3h hole between two breaks -> null', computeBreakSpacing([at('2026-09-01T10:00:00.000Z'), at('2026-09-01T20:00:00.000Z')]) === null);
check('invalid timestamps ignored', computeBreakSpacing([{ break_start: 'nope' }, at('2026-09-01T10:00:00.000Z'), at('2026-09-01T10:10:00.000Z')]).intervals_count === 1);
check('exactly 180 min is kept, 181 is a hole', computeBreakSpacing([at('2026-09-01T10:00:00.000Z'), at('2026-09-01T13:00:00.000Z')]).intervals_count === 1 && computeBreakSpacing([at('2026-09-01T10:00:00.000Z'), at('2026-09-01T13:01:00.000Z')]) === null);


// --- Chevauchements / enchaînées / histogramme (2026-09-30) ---
const D = 137; // durée de coupure en secondes
const atd = (iso, dur = D) => ({ break_start: iso, break_duration_s: dur });
const ov = computeBreakSpacing([
  atd('2026-09-01T10:00:00.000Z'), atd('2026-09-01T10:00:01.000Z'), // redéclenchement à 1 s : chevauchement
  atd('2026-09-01T10:10:00.000Z'), // mesuré depuis 10:00:00 (la coupure d'origine) = 10 min
  atd('2026-09-01T10:12:20.000Z'), // 2 min 20 s après = enchaînée (démarre 3 s après la fin de 137 s)
  atd('2026-09-01T10:30:00.000Z'),
]);
check('overlap detected and counted apart (1)', ov.overlap_count === 1 && ov.overlap_examples.length === 1 && ov.overlap_examples[0].gap_s === 1);
check('overlap removed from the sequence: 3 intervals, not 4', ov.intervals_count === 3);
check('interval after an overlap is measured from the ORIGINAL break: 600 s start-to-start, 463 s of content (7 min bucket)', ov.histogram[7] === 1);
check('chained break (next starts <= 30 s after the end of the previous) flagged', ov.chained_count === 1 && ov.forbidden_count === 1);
check('forbidden excludes overlaps: only the 2 min 20 s interval', ov.forbidden_count === 1 && ov.worst_intervals[0].kind === 'chained' && ov.worst_intervals[0].interval_s === 140);
check('overlap_pct = 1 of (3 + 1) pairs = 25 %', ov.overlap_pct === 25);
check('histogram: 1 x 2 min, 1 x 10 min, 1 x 17 min; total = intervals_count', ov.histogram[0] === 1 && ov.histogram[15] === 1 && ov.histogram.reduce((a, b) => a + b, 0) === ov.intervals_count && ov.histogram.length === 31);
check('intervals_by_hour_utc sums to intervals_count, short_by_hour <= it', ov.intervals_by_hour_utc.reduce((a, b) => a + b, 0) === 3 && ov.short_by_hour_utc[10] === 2);
check('unknown duration -> no overlap detection (back-compat)', computeBreakSpacing([{ break_start: '2026-09-01T10:00:00.000Z' }, { break_start: '2026-09-01T10:00:01.000Z' }, { break_start: '2026-09-01T10:12:00.000Z' }]).overlap_count === 0);
check('30+ bucket holds long intervals', computeBreakSpacing([atd('2026-09-01T10:00:00.000Z'), atd('2026-09-01T10:45:00.000Z')]).histogram[30] === 1);

// --- Mesure fin -> début (2026-10-02) ---
const e2s = computeBreakSpacing([atd('2026-09-01T10:00:00.000Z', 138), atd('2026-09-01T10:02:34.000Z', 138), atd('2026-09-01T10:31:34.000Z', 138)]);
check('end-to-start: 154 s start-to-start with a 138 s break = 16 s of content, chained', e2s.worst_intervals[0].interval_s === 154 && e2s.worst_intervals[0].content_s === 16 && e2s.worst_intervals[0].kind === 'chained');
check('end-to-start: stats are on content, start-to-start kept apart', e2s.measure === 'end_to_start' && e2s.min_interval_min === 0.3 && e2s.avg_start_to_start_min > e2s.avg_interval_min);
check('end-to-start: 7 min start-to-start with a 138 s break = 4 min 42 s of content = forbidden', computeBreakSpacing([atd('2026-09-01T10:00:00.000Z', 138), atd('2026-09-01T10:07:00.000Z', 138)]).forbidden_count === 1);
check('end-to-start: 8 min start-to-start with a 138 s break = 5 min 42 s of content = not forbidden', computeBreakSpacing([atd('2026-09-01T10:00:00.000Z', 138), atd('2026-09-01T10:08:00.000Z', 138)]).forbidden_count === 0);

console.log(failures ? '\n' + failures + ' FAILURE(S)' : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
check('a real 12 min break right after a 137 s break is NOT an overlap', computeBreakSpacing([atd('2026-09-01T10:00:00.000Z'), atd('2026-09-01T10:12:00.000Z')]).overlap_count === 0);
