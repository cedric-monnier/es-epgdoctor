// parseAdLoadBreaksCsv's auto-detection of the two known break-level
// formats, tested against the REAL OKAST scheduling export Cédric
// uploaded (ad_break_scte_report-2026-08-01-2026-08-23.csv, copied
// into fixtures/ as ad_break_scte_report-real-2026-08-01-2026-08-23.csv)
// alongside the original synthetic fixture — confirming both parse
// correctly, that the real file's genuinely different structure
// (adbreak_name/start_time/duration_s, date+time combined, no avails
// count at all) is handled without a single warning, and that
// Cédric's own explicit clarification ("on n'a pas cette information
// dans l'outil de scheduling") is reflected exactly: avails_number is
// always null for real-format rows, never guessed or defaulted to
// something else at parse time.

import { readFileSync } from 'fs';
import { parseAdLoadBreaksCsv } from '../src/lib/adload.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// =======================================================================
// The real file — 1508 rows, 2026-08-01 through 2026-08-23
// =======================================================================
{
  const text = readFileSync(new URL('../fixtures/ad_break_scte_report-real-2026-08-01-2026-08-23.csv', import.meta.url), 'utf8');
  const { rows, warnings } = parseAdLoadBreaksCsv(text, { timezone: 'UTC' });

  check('the real file parses with zero warnings', warnings.length === 0);
  check('all 1508 real rows are parsed', rows.length === 1508);
  check('avails_number is null for every single row — the scheduling tool genuinely never provides it, confirmed directly by Cédric', rows.every((r) => r.avails_number === null));
  check('break_name is populated for every row from this real export', rows.every((r) => typeof r.break_name === 'string' && r.break_name.length > 0));

  const names = new Set(rows.map((r) => r.break_name));
  check('both real break templates are present', names.has('Ad break 1min') && names.has('Ad break - interprogrammes'));

  const interprogrammes = rows.filter((r) => r.break_name === 'Ad break - interprogrammes');
  check('the 6 "interprogrammes" breaks are found, each at their real doubled duration (124.8s)', interprogrammes.length === 6 && interprogrammes.every((r) => r.break_duration_s === 124.8));

  const oneMin = rows.filter((r) => r.break_name === 'Ad break 1min');
  check('the 1502 "1min" breaks all carry their real fixed duration (64.8s)', oneMin.length === 1502 && oneMin.every((r) => r.break_duration_s === 64.8));

  check('date and start_time were genuinely combined into a real ISO break_start (not left as a bare time)', rows[0].break_start === '2026-08-01T02:17:02.000Z');
  check('rows are sorted chronologically by their combined break_start', rows.every((r, i) => i === 0 || rows[i - 1].break_start <= r.break_start));

  const dates = new Set(rows.map((r) => r.date));
  check('all 23 real distinct days are represented', dates.size === 23);
}

// =======================================================================
// The original synthetic fixture still works — auto-detection doesn't
// break backward compatibility with the provisional format
// =======================================================================
{
  const text = readFileSync(new URL('../fixtures/ad-load-breaks-sample.csv', import.meta.url), 'utf8');
  const { rows, warnings } = parseAdLoadBreaksCsv(text, { timezone: 'UTC' });
  check('the original synthetic fixture (provisional format) still parses with zero warnings', warnings.length === 0);
  check('the original fixture\u2019s 850 rows are still all parsed', rows.length === 850);
  check('the provisional format\u2019s own avails_number values are still respected, not overwritten to null', rows.some((r) => r.avails_number !== null));
  check('break_name is null for every row from the provisional format (it never carried that information)', rows.every((r) => r.break_name === null));
}

// =======================================================================
// Format auto-detection edge cases
// =======================================================================
{
  const neitherFormat = 'date,foo,bar\n2026-08-01,x,y\n';
  const { rows, warnings } = parseAdLoadBreaksCsv(neitherFormat);
  check('a file matching neither known format is rejected, not silently parsed as garbage', rows.length === 0 && warnings.length === 1);
  check('the rejection message names BOTH expected formats, so a person knows what to fix', warnings[0].includes('break_start') && warnings[0].includes('adbreak_name'));
}

{
  // Real-format header order shouldn't matter (column lookup by name).
  const reordered = 'duration_s,date,start_time,adbreak_name\n64.8,2026-08-24,10:00:00,Ad break 1min\n';
  const { rows, warnings } = parseAdLoadBreaksCsv(reordered, { timezone: 'UTC' });
  check('the real format is still detected and parsed correctly with reordered columns', rows.length === 1 && warnings.length === 0);
  check('the reordered row\u2019s fields land in the right places', rows[0].break_duration_s === 64.8 && rows[0].break_name === 'Ad break 1min');
}

{
  // A real-format file missing the optional adbreak_name column entirely.
  const noName = 'date,start_time,duration_s\n2026-08-24,10:00:00,64.8\n';
  const { rows, warnings } = parseAdLoadBreaksCsv(noName, { timezone: 'UTC' });
  check('the real format still works with adbreak_name entirely absent (it\u2019s optional)', rows.length === 1 && warnings.length === 0);
  check('break_name is null when the column is simply absent, not an empty string', rows[0].break_name === null);
}

{
  // A malformed start_time in the real format.
  const badTime = 'date,adbreak_name,start_time,duration_s\n2026-08-24,X,not-a-time,64.8\n';
  const { rows, warnings } = parseAdLoadBreaksCsv(badTime);
  check('an invalid start_time in the real format is rejected for that row, with a clear warning, not a silent NaN timestamp', rows.length === 0 && warnings.length === 1 && warnings[0].includes('start_time'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
