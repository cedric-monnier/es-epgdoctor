import { readFileSync } from 'fs';
import { parseAdLoadBreaksCsv, detectAdLoadCsvFormat, aggregateBreaksToDaily, computeHourlyTrendSeries } from '../src/lib/adload.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const csv = readFileSync(new URL('../fixtures/ad-load-breaks-sample.csv', import.meta.url), 'utf8');

// =======================================================================
// Real (self-generated) fixture — see scripts/gen-ad-load-breaks-fixture.mjs
// =======================================================================
{
  const { rows, warnings } = parseAdLoadBreaksCsv(csv);
  check('real fixture parses cleanly, zero warnings', warnings.length === 0);
  check('real fixture: a realistic number of breaks over 14 days (hundreds, not a handful)', rows.length > 500 && rows.length < 2000);
  check('rows sorted by break_start chronologically', rows.every((r, i) => i === 0 || r.break_start >= rows[i - 1].break_start));
  check('every row has a real, positive break_duration_s', rows.every((r) => r.break_duration_s > 0));
  check('every row has a real, positive avails_number (the fixture always includes it)', rows.every((r) => r.avails_number > 0));
  check('break_start values are genuine ISO 8601 UTC timestamps, parseable back to a real date', rows.every((r) => !Number.isNaN(Date.parse(r.break_start))));
  check('the fixture spans exactly 14 distinct calendar days, as generated', new Set(rows.map((r) => r.date)).size === 14);

  // The generator deliberately makes evening (19-22h) breaks denser
  // and longer on average than overnight (0-4h) ones — confirms the
  // fixture is genuinely realistic-shaped, not flat/uniform noise.
  const eveningRows = rows.filter((r) => { const h = new Date(r.break_start).getUTCHours(); return h >= 19 && h <= 22; });
  const overnightRows = rows.filter((r) => { const h = new Date(r.break_start).getUTCHours(); return h >= 0 && h <= 4; });
  const avgDuration = (arr) => arr.reduce((s, r) => s + r.break_duration_s, 0) / arr.length;
  check('evening breaks run genuinely longer on average than overnight ones (realistic daypart shape, not uniform)', avgDuration(eveningRows) > avgDuration(overnightRows) * 1.3);
}

// =======================================================================
// Determinism — the generator itself must be reproducible, not
// Math.random-based, so regenerating the fixture never silently
// changes what other tests assert against it.
// =======================================================================
{
  const { execFileSync } = await import('child_process');
  const out1 = execFileSync('node', ['scripts/gen-ad-load-breaks-fixture.mjs'], { encoding: 'utf8' });
  const out2 = execFileSync('node', ['scripts/gen-ad-load-breaks-fixture.mjs'], { encoding: 'utf8' });
  check('the generator produces byte-identical output across two separate runs (seeded, not Math.random)', out1 === out2);
  check('the generator\u2019s current output matches the checked-in fixture file (fixture is up to date with the script)', out1 === csv);
}

// =======================================================================
// Validation edge cases — same rigor as parseAdLoadHourlyCsv's own tests
// =======================================================================
{
  const missingCol = parseAdLoadBreaksCsv('date,break_duration_s,adbreaks_number\n2026-08-17,45,3\n');
  check('missing "break_start" column -> zero rows, warning names it', missingCol.rows.length === 0 && missingCol.warnings.some((w) => w.includes('break_start')));
}

{
  const badTimestamp = parseAdLoadBreaksCsv('date,break_start,break_duration_s,adbreaks_number\n2026-08-17,not-a-timestamp,45,3\n2026-08-17,2026-08-17T10:00:00Z,60,4\n');
  check('an unparseable break_start is individually skipped, the valid row survives', badTimestamp.rows.length === 1 && badTimestamp.rows[0].break_duration_s === 60);
  check('warned by name (break_start)', badTimestamp.warnings.some((w) => w.includes('break_start')));
}

{
  const badDuration = parseAdLoadBreaksCsv('date,break_start,break_duration_s,adbreaks_number\n2026-08-17,2026-08-17T10:00:00Z,-5,3\n2026-08-17,2026-08-17T11:00:00Z,abc,3\n2026-08-17,2026-08-17T12:00:00Z,60,3\n');
  check('negative and non-numeric break_duration_s are both skipped, valid row survives', badDuration.rows.length === 1 && badDuration.rows[0].break_duration_s === 60);
  check('2 warnings, one per bad duration', badDuration.warnings.length === 2);
}

{
  // avails_number is OPTIONAL — unlike break_start/break_duration_s, a
  // file that omits it entirely (or has an unparseable value on one
  // row) should NOT be rejected wholesale; most of what this format
  // unlocks only needs the timing/duration.
  const noNumberColumn = parseAdLoadBreaksCsv('date,break_start,break_duration_s\n2026-08-17,2026-08-17T10:00:00Z,45\n');
  check('the adbreaks_number column can be entirely absent -> still parses, avails_number is null not an error', noNumberColumn.rows.length === 1 && noNumberColumn.rows[0].avails_number === null && noNumberColumn.warnings.length === 0);

  const badNumberValue = parseAdLoadBreaksCsv('date,break_start,break_duration_s,adbreaks_number\n2026-08-17,2026-08-17T10:00:00Z,45,not-a-number\n');
  check('an unparseable adbreaks_number on one row degrades to null for THAT row rather than dropping the whole row', badNumberValue.rows.length === 1 && badNumberValue.rows[0].avails_number === null);
  check('degraded (not dropped) rows still get a warning explaining what was ignored', badNumberValue.warnings.some((w) => w.includes('adbreaks_number')));
}

{
  const dup = parseAdLoadBreaksCsv('date,break_start,break_duration_s,adbreaks_number\n2026-08-17,2026-08-17T10:00:00Z,45,3\n2026-08-17,2026-08-17T10:00:00Z,90,7\n');
  check('duplicate break_start within one file: last occurrence wins', dup.rows.length === 1 && dup.rows[0].break_duration_s === 90);
  check('duplicate: warned', dup.warnings.some((w) => w.includes('double')));
}

{
  // Same instant, different string representations (Z vs +00:00) — must
  // still be recognized as the SAME break, not two distinct ones, since
  // both normalize to the identical ISO instant internally.
  const sameInstantDifferentFormat = parseAdLoadBreaksCsv('date,break_start,break_duration_s,adbreaks_number\n2026-08-17,2026-08-17T10:00:00Z,45,3\n2026-08-17,2026-08-17T10:00:00.000+00:00,90,7\n');
  check('the same instant written in two different valid ISO formats is deduped as one break, not two', sameInstantDifferentFormat.rows.length === 1);
}

{
  check('empty input -> zero rows, warning', parseAdLoadBreaksCsv('').rows.length === 0);
  check('header-only input -> zero rows', parseAdLoadBreaksCsv('date,break_start,break_duration_s,adbreaks_number\n').rows.length === 0);
  check('null input -> zero rows, no throw', parseAdLoadBreaksCsv(null).rows.length === 0);
}

// =======================================================================
// detectAdLoadCsvFormat — feature request: a single unified import
// should recognize a file's shape automatically, not make the person
// pick a matching button
// =======================================================================
{
  check('a real daily-aggregate header -> "daily"', detectAdLoadCsvFormat('date,adbreaks_number,adbreaks_global_duration_s,adbreaks_minutes_per_hour,adbreaks_global_duration_time\n2026-08-01,10,1000,1,00:16:40\n') === 'daily');
  check('a real break-level header -> "breaks"', detectAdLoadCsvFormat('date,break_start,break_duration_s,adbreaks_number\n2026-08-12,2026-08-12T10:15:00Z,45,3\n') === 'breaks');
  check('the legacy hourly header -> "hourly" (still recognized even though no longer offered as its own import button)', detectAdLoadCsvFormat('date,hour,adbreaks_number,adbreaks_duration_s\n2026-08-17,5,2,300\n') === 'hourly');
  check('an unrelated CSV -> "unknown"', detectAdLoadCsvFormat('foo,bar\n1,2\n') === 'unknown');
  check('empty input -> "unknown", no throw', detectAdLoadCsvFormat('') === 'unknown');
  check('null input -> "unknown", no throw', detectAdLoadCsvFormat(null) === 'unknown');
  check('break_start takes priority over hour if a file somehow had both (most specific signal wins)', detectAdLoadCsvFormat('date,hour,break_start,break_duration_s\n2026-08-17,5,2026-08-17T05:00:00Z,45\n') === 'breaks');
  check('the real self-generated breaks fixture is correctly detected as "breaks"', detectAdLoadCsvFormat(csv) === 'breaks');

  // The real bug this app hit: parseAdLoadBreaksCsv itself learned to
  // auto-detect the real OKAST export's own column shape
  // (adbreak_name/start_time/duration_s, no break_start at all -- see
  // its own header comment), but THIS earlier routing check was never
  // updated to match -- a real file has a `date` column too, so
  // without recognizing start_time/duration_s here, it silently fell
  // through to 'daily' and failed downstream with a confusing "aucune
  // ligne exploitable" that had nothing to do with the file's actual
  // content. Reported directly by Cédric against a real Ina 70 export.
  check('the REAL OKAST export\u2019s own header (no break_start, start_time/duration_s instead) is ALSO detected as "breaks", not misrouted to "daily" \u2014 the actual bug that shipped', detectAdLoadCsvFormat('date,adbreak_name,start_time,duration_s\n2026-08-01,Ad break 1min,02:17:02,64.8\n') === 'breaks');
  check('the real format is detected as breaks even with adbreak_name entirely absent (it\u2019s optional in the parser, must stay optional here too)', detectAdLoadCsvFormat('date,start_time,duration_s\n2026-08-01,02:17:02,64.8\n') === 'breaks');
}

// =======================================================================
// aggregateBreaksToDaily — feeds the daily "Ad Load Profile" card from
// break-level data, mirroring aggregateBreaksToHourly's own reasoning
// one level coarser
// =======================================================================
{
  const breaks = [
    { date: '2026-08-12', break_start: '2026-08-12T10:15:00.000Z', break_duration_s: 45, avails_number: 3 },
    { date: '2026-08-12', break_start: '2026-08-12T20:00:00.000Z', break_duration_s: 60, avails_number: 4 }, // same day as above -> must sum
    { date: '2026-08-13', break_start: '2026-08-13T05:00:00.000Z', break_duration_s: 20, avails_number: null }, // unknown spot count -> counts as 1
  ];
  const daily = aggregateBreaksToDaily(breaks);
  check('produces one row per distinct date, not per break', daily.length === 2);

  const day12 = daily.find((r) => r.date === '2026-08-12');
  check('two breaks on the same day are SUMMED (avails 3+4=7, duration 45+60=105)', day12.avails_number === 7 && day12.avails_duration_s === 105);

  const day13 = daily.find((r) => r.date === '2026-08-13');
  check('a break with an unknown avails_number counts as 1, not 0 or dropped entirely', day13.avails_number === 1 && day13.avails_duration_s === 20);

  check('sorted chronologically by date', daily[0].date === '2026-08-12' && daily[1].date === '2026-08-13');
  check('empty/null input -> empty array, no throw', aggregateBreaksToDaily([]).length === 0 && aggregateBreaksToDaily(null).length === 0);

  // A row missing its own `date` field falls back to deriving it from break_start's own date portion.
  const withoutDateField = aggregateBreaksToDaily([{ break_start: '2026-08-14T10:00:00.000Z', break_duration_s: 30, avails_number: 2 }]);
  check('a row without its own date field derives it from break_start instead', withoutDateField.length === 1 && withoutDateField[0].date === '2026-08-14');

  const realFixtureRows = parseAdLoadBreaksCsv(csv).rows;
  const realDaily = aggregateBreaksToDaily(realFixtureRows);
  check('the real self-generated fixture aggregates into exactly 14 distinct days', realDaily.length === 14);
  check('every aggregated day has a genuinely positive avails_number and duration', realDaily.every((r) => r.avails_number > 0 && r.avails_duration_s > 0));
}

// =======================================================================
// computeHourlyTrendSeries — Cédric's follow-up once break-level data
// actually existed in production: the daily trend chart only ever
// plotted one point per day; automatic switch to hourly points when
// break data exists (no selector, his explicit choice).
// =======================================================================
{
  const breaks = [
    { date: '2026-08-20', break_start: '2026-08-20T10:00:00.000Z', break_duration_s: 60, avails_number: 4 },
    { date: '2026-08-20', break_start: '2026-08-20T10:30:00.000Z', break_duration_s: 30, avails_number: 2 }, // same hour as above -> must merge
    { date: '2026-08-20', break_start: '2026-08-20T20:00:00.000Z', break_duration_s: 90, avails_number: 6 },
    { date: '2026-08-21', break_start: '2026-08-21T05:00:00.000Z', break_duration_s: 45, avails_number: 3 },
  ];
  const result = computeHourlyTrendSeries(breaks);
  check('produces one point per distinct (date, hour), not per break', result.series.length === 3);

  const hour10 = result.series.find((s) => s.date === '2026-08-20' && s.hour === 10);
  check('two breaks in the same hour are SUMMED (4+2=6 avails, 60+30=90s duration)', hour10.avails_number === 6 && hour10.avails_duration_s === 90);
  check('load_pct for an hourly point is scaled against 3600s (one hour), not 86400s (one day) like the daily series uses', hour10.load_pct === 2.5); // 90/3600*100

  check('points are sorted chronologically by date then hour, not just insertion order', result.series.map((s) => s.date + '|' + s.hour).join(',') === '2026-08-20|10,2026-08-20|20,2026-08-21|5');

  // tooltip_date used to be pre-built HERE (server-side), always in the
  // same day/month order regardless of the viewer's language — moved
  // client-side (adload-view.js's adLoadTrendNavPointLabel, 2026-09-25:
  // "les dates doivent suivre le format selon la langue", which this
  // server has no way to know) since the server has everything it
  // needs to build that label already, in plain date+hour fields.
  check('no server-side tooltip_date field anymore — the plain date+hour fields are enough for the client to build its own, language-aware label', hour10.tooltip_date === undefined && hour10.date === '2026-08-20' && hour10.hour === 10);

  check('avg_avails_per_hour is a real HOURLY average (6+6+3)/3=5, not the daily average — comparing an hourly point against a daily average would be meaningless', result.avg_avails_per_hour === 5);
}

{
  check('no break rows at all -> null, not an empty/fabricated series', computeHourlyTrendSeries([]) === null);
  check('null input -> null, no throw', computeHourlyTrendSeries(null) === null);
}

{
  // Defensive cap: break data spanning more than CAP_HOURLY_TREND_DAYS (30) days only shows the most RECENT 30 days' worth, not the whole multi-month history.
  const rows45 = [];
  const start = new Date('2026-06-01T00:00:00.000Z');
  for (let i = 0; i < 45; i++) {
    const d = new Date(start.getTime() + i * 86400000);
    const iso = d.toISOString().slice(0, 10);
    rows45.push({ date: iso, break_start: iso + 'T10:00:00.000Z', break_duration_s: 30, avails_number: 1 });
  }
  const result = computeHourlyTrendSeries(rows45);
  const distinctDatesShown = new Set(result.series.map((s) => s.date));
  check('45 distinct days of break coverage -> capped to the most recent 30, not all 45 rendered', distinctDatesShown.size === 30);
  const mostRecentExpected = new Date(start.getTime() + 44 * 86400000).toISOString().slice(0, 10);
  check('the cap keeps the MOST RECENT days, not the oldest ones', [...distinctDatesShown].includes(mostRecentExpected));
  const oldestExpectedDropped = new Date(start.getTime() + 0 * 86400000).toISOString().slice(0, 10);
  check('the earliest days are the ones dropped by the cap', !distinctDatesShown.has(oldestExpectedDropped));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
