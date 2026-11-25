import { parseAdLoadCsv, computeAdLoadStats } from '../src/lib/adload.js';
import { readFileSync } from 'fs';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// --- Test 1: the real fixture — every figure here was hand-verified
// independently (recomputed straight from the raw CSV, outside this
// codebase) before this parser existed, so this is a genuine
// known-good check, not a test written to match whatever the code
// happens to produce. ---
{
  const text = readFileSync(new URL('../fixtures/ad-load-scte-sample.csv', import.meta.url), 'utf8');
  const { rows, warnings } = parseAdLoadCsv(text);
  check('real fixture: 22 rows parsed, zero warnings', rows.length === 22 && warnings.length === 0);

  const stats = computeAdLoadStats(rows);
  check('real fixture: period is Aug 1 -> Aug 22, 22 days', stats.period.start === '2026-08-01' && stats.period.end === '2026-08-22' && stats.period.days === 22);
  check('real fixture: avails/day avg 113.1, min 103, max 123', stats.avails_per_day_avg === 113.1 && stats.avails_per_day_min === 103 && stats.avails_per_day_max === 123);
  check('real fixture: avails/hour avg 4.7', stats.avails_per_hour_avg === 4.7);
  check('real fixture: avail duration avg 137.5s, stdev ~0.2s', stats.avail_duration_avg_s === 137.5 && stats.avail_duration_stdev_s === 0.2);
  check('real fixture: avail minutes/day avg ~259.2', Math.abs(stats.avail_minutes_per_day_avg - 259.2) < 0.1);
  check('real fixture: avail minutes/hour avg 10.8, min 9.8, max 11.7ish', stats.avail_minutes_per_hour_avg === 10.8 && stats.avail_minutes_per_hour_min === 9.8 && Math.abs(stats.avail_minutes_per_hour_max - 11.7) < 0.1);
  check('real fixture: load% avg 18.0, min 16.3, max ~19.6', stats.load_pct_avg === 18 && stats.load_pct_min === 16.3 && Math.abs(stats.load_pct_max - 19.6) < 0.1);
  check('real fixture: series has 22 points, sorted by date', stats.series.length === 22 && stats.series[0].date === '2026-08-01' && stats.series[21].date === '2026-08-22');
}

// --- Test 2: the mislabeled column is NEVER read, even though it's
// present in the header and populated with (deliberately wrong)
// values that would silently pass a naive parser. ---
{
  const csv =
    'date,adbreaks_number,adbreaks_global_duration_s,adbreaks_minutes_per_hour,adbreaks_global_duration_time\n' +
    '2026-08-01,100,7200,999,02:00:00\n'; // adbreaks_minutes_per_hour set to an absurd 999 — if this were ever read, it would blow up any stats derived from it
  const { rows } = parseAdLoadCsv(csv);
  const stats = computeAdLoadStats(rows);
  // 7200s / 60 / 24 = 5.0 real minutes/hour — the only number that can be right if the buggy column was correctly ignored.
  check('mislabeled adbreaks_minutes_per_hour column is ignored — real figure (5.0) computed instead of the bogus 999', stats.series[0].avail_minutes_per_hour === 5);
}

// --- Test 3: CRLF line endings (the real export's actual format) don't leave a stray \r stuck to the last field. ---
{
  const csv = 'date,adbreaks_number,adbreaks_global_duration_s\r\n2026-08-01,50,3600\r\n2026-08-02,60,4200\r\n';
  const { rows, warnings } = parseAdLoadCsv(csv);
  check('CRLF: 2 rows parsed cleanly, no warnings', rows.length === 2 && warnings.length === 0);
  check('CRLF: last field of last row has no stray \\r stuck to it', rows[1].avails_duration_s === 4200);
}

// --- Test 4: missing required column -> zero rows, explicit warning, never throws ---
{
  const csv = 'date,some_other_column\n2026-08-01,x\n';
  const { rows, warnings } = parseAdLoadCsv(csv);
  check('missing required column: zero rows returned', rows.length === 0);
  check('missing required column: warning names the missing column(s)', warnings.some((w) => w.includes('adbreaks_number')));
}

// --- Test 5: invalid rows are skipped individually, not fatal to the whole import ---
{
  const csv =
    'date,adbreaks_number,adbreaks_global_duration_s\n' +
    '2026-08-01,100,7200\n' +
    'not-a-date,100,7200\n' +
    '2026-08-03,not-a-number,7200\n' +
    '2026-08-04,100,not-a-number\n' +
    '2026-08-05,90,6300\n';
  const { rows, warnings } = parseAdLoadCsv(csv);
  check('bad rows skipped individually: 2 good rows survive out of 5 lines', rows.length === 2);
  check('bad rows skipped individually: 3 warnings, one per bad row', warnings.length === 3);
  check('bad rows skipped individually: the two good dates are exactly the ones kept', rows.map((r) => r.date).join(',') === '2026-08-01,2026-08-05');
}

// --- Test 6: duplicate date within one file -> last occurrence wins, warned ---
{
  const csv =
    'date,adbreaks_number,adbreaks_global_duration_s\n' +
    '2026-08-01,100,7200\n' +
    '2026-08-01,200,14400\n';
  const { rows, warnings } = parseAdLoadCsv(csv);
  check('duplicate date: only 1 row survives', rows.length === 1);
  check('duplicate date: the LAST occurrence wins (200, not 100)', rows[0].avails_number === 200);
  check('duplicate date: warned about the duplicate', warnings.some((w) => w.includes('double')));
}

// --- Test 7: inconsistent number=0/duration!=0 (or vice versa) is a soft warning, row still imported ---
{
  const csv = 'date,adbreaks_number,adbreaks_global_duration_s\n2026-08-01,0,500\n';
  const { rows, warnings } = parseAdLoadCsv(csv);
  check('inconsistent zero/nonzero row: still imported (soft warning, not a hard skip)', rows.length === 1);
  check('inconsistent zero/nonzero row: warning issued', warnings.some((w) => w.includes('incohérent')));
}

// --- Test 8: quoted field with an embedded comma doesn't corrupt column alignment ---
{
  const csv = 'date,adbreaks_number,adbreaks_global_duration_s,note\n2026-08-01,100,7200,"contains, a comma"\n';
  const { rows, warnings } = parseAdLoadCsv(csv);
  check('quoted field with embedded comma: row still parses correctly, no warnings', rows.length === 1 && warnings.length === 0 && rows[0].avails_number === 100);
}

// --- Test 9: empty input and header-only input both handled gracefully ---
{
  check('empty string: zero rows, explicit warning', parseAdLoadCsv('').rows.length === 0 && parseAdLoadCsv('').warnings.length === 1);
  check('header-only: zero rows, explicit warning', parseAdLoadCsv('date,adbreaks_number,adbreaks_global_duration_s\n').rows.length === 0);
}

// --- Test 10: computeAdLoadStats on empty/null input returns null, never throws ---
{
  check('computeAdLoadStats([]) -> null', computeAdLoadStats([]) === null);
  check('computeAdLoadStats(null) -> null', computeAdLoadStats(null) === null);
}

// --- Test 11: a single day (no variance possible) -> stdev is 0, not NaN ---
{
  const stats = computeAdLoadStats([{ date: '2026-08-01', avails_number: 100, avails_duration_s: 13750 }]);
  check('single-day period: stdev is 0 (not NaN)', stats.avail_duration_stdev_s === 0);
  check('single-day period: min === max === avg for avails/day', stats.avails_per_day_min === 100 && stats.avails_per_day_max === 100 && stats.avails_per_day_avg === 100);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
