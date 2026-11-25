// Cédric's report: "dans Pression publicitaire horaire, tu demandes à
// importer un cvs de repartition horaire, alors que dans Coupures
// publicitaires détaillées tu demandes un autre fichier [...] on a
// juste un fichier avec la liste des coupures détaillées par jour".
//
// A break-level file contains EVERY hourly count/duration already —
// an hourly figure is just the sum of whichever breaks fall in that
// hour. This tests the fix: the heatmap now derives itself from
// ad_load_breaks whenever break data exists for the requested week,
// with the legacy ad_load_hourly table kept only as a fallback for
// weeks that predate any break-level import.

import { readFileSync } from 'fs';
import { aggregateBreaksToHourly, buildAdLoadHeatmap, parseAdLoadBreaksCsv } from '../src/lib/adload.js';
import { handleGetAdLoadHourly } from '../src/routes/adload.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// =======================================================================
// aggregateBreaksToHourly
// =======================================================================
{
  const breaks = [
    { break_start: '2026-08-17T20:10:00.000Z', break_duration_s: 60, avails_number: 4 },
    { break_start: '2026-08-17T20:35:00.000Z', break_duration_s: 30, avails_number: 2 }, // same hour as above -> must sum, not overwrite
    { break_start: '2026-08-17T02:05:00.000Z', break_duration_s: 20, avails_number: null }, // no known spot count -> counts as 1
  ];
  const hourly = aggregateBreaksToHourly(breaks);
  check('produces one row per distinct (date, hour), not per break', hourly.length === 2);

  const hour20 = hourly.find((r) => r.hour === 20);
  check('two breaks in the same hour are SUMMED, not the last one winning', hour20.avails_number === 6 && hour20.avails_duration_s === 90);

  const hour2 = hourly.find((r) => r.hour === 2);
  check('a break with an unknown avails_number counts as 1, not 0 or dropped entirely', hour2.avails_number === 1 && hour2.avails_duration_s === 20);

  check('empty/null input -> empty array, no throw', aggregateBreaksToHourly([]).length === 0 && aggregateBreaksToHourly(null).length === 0);

  const withBadTimestamp = aggregateBreaksToHourly([{ break_start: 'not-a-date', break_duration_s: 30, avails_number: 1 }, { break_start: '2026-08-17T10:00:00.000Z', break_duration_s: 30, avails_number: 1 }]);
  check('a break with an unparseable break_start is skipped, the valid one survives', withBadTimestamp.length === 1);
}

// --- The aggregated output feeds the EXACT same grid-building function the legacy hourly rows already used — same shape, same downstream behavior ---
{
  const breaks = [
    { break_start: '2026-08-17T20:10:00.000Z', break_duration_s: 60, avails_number: 9 },
    { break_start: '2026-08-17T02:05:00.000Z', break_duration_s: 20, avails_number: 1 },
  ];
  const hm = buildAdLoadHeatmap(aggregateBreaksToHourly(breaks), Date.parse('2026-08-17T00:00:00Z'));
  check('Monday 20h shows the real derived count (9)', hm.avails[0][20] === 9);
  check('Monday 2h shows the real derived count (1)', hm.avails[0][2] === 1);
  check('an hour with no break at all is null (no data), not a fabricated 0', hm.avails[0][10] === null);
}

// =======================================================================
// handleGetAdLoadHourly — prefers break-level data, real fixture
// =======================================================================

function makeFakeD1(hourlyRows, breakRows) {
  return {
    prepare(sql) {
      const isHourlySelect = /FROM ad_load_hourly/.test(sql);
      const isBreaksSelect = /FROM ad_load_breaks/.test(sql);
      return {
        bind(...args) {
          return {
            async all() {
              if (isBreaksSelect) {
                const [channelId, sinceIso, untilIso] = args;
                const rows = (breakRows || [])
                  .filter((r) => r.channel_id === channelId && r.break_start >= sinceIso && r.break_start < untilIso)
                  .map((r) => ({ date: r.date, break_start: r.break_start, break_duration_s: r.break_duration_s, avails_number: r.avails_number }));
                return { results: rows };
              }
              if (isHourlySelect) {
                const [channelId, sinceDate, untilDate] = args;
                const rows = (hourlyRows || [])
                  .filter((r) => r.channel_id === channelId && r.date >= sinceDate && r.date < untilDate)
                  .map((r) => ({ date: r.date, hour: r.hour, avails_number: r.avails_number, avails_duration_s: r.avails_duration_s }));
                return { results: rows };
              }
              return { results: [] };
            },
          };
        },
      };
    },
  };
}

function fakeUrl(params) {
  const u = new URL('http://x/channel-ad-load-hourly');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u;
}

const unrestrictedAuth = { authorized: true, isMaster: true, channelIds: null, canAddChannels: true };

{
  // Break data exists for the requested week -> derived from breaks, the legacy hourly table is never even consulted for its own data.
  const breakRows = [
    { channel_id: 'chan1', date: '2026-08-17', break_start: '2026-08-17T20:10:00.000Z', break_duration_s: 60, avails_number: 9 },
    { channel_id: 'chan1', date: '2026-08-17', break_start: '2026-08-17T20:35:00.000Z', break_duration_s: 30, avails_number: 3 },
  ];
  const staleHourlyRows = [{ channel_id: 'chan1', date: '2026-08-17', hour: 20, avails_number: 1, avails_duration_s: 5 }]; // deliberately WRONG/stale — must be ignored when breaks exist
  const env = { DB: makeFakeD1(staleHourlyRows, breakRows) };
  const res = await handleGetAdLoadHourly({}, env, fakeUrl({ channel_id: 'chan1', week_start: '2026-08-17' }), unrestrictedAuth);
  const body = await res.json();
  check('200', res.status === 200);
  check('the heatmap reflects the DERIVED break totals (9+3=12), not the stale legacy hourly row (1)', body.heatmap.avails[0][20] === 12);
}

{
  // No break data for this week at all -> falls back to the legacy ad_load_hourly table.
  const hourlyRows = [{ channel_id: 'chan1', date: '2026-08-17', hour: 20, avails_number: 9, avails_duration_s: 400 }];
  const env = { DB: makeFakeD1(hourlyRows, []) };
  const res = await handleGetAdLoadHourly({}, env, fakeUrl({ channel_id: 'chan1', week_start: '2026-08-17' }), unrestrictedAuth);
  const body = await res.json();
  check('no break data for this week -> falls back to the legacy hourly table', res.status === 200 && body.heatmap.avails[0][20] === 9);
}

{
  // Neither source has data -> a well-formed, entirely empty grid, not an error.
  const env = { DB: makeFakeD1([], []) };
  const res = await handleGetAdLoadHourly({}, env, fakeUrl({ channel_id: 'chan1', week_start: '2026-08-17' }), unrestrictedAuth);
  const body = await res.json();
  check('neither source has data -> a well-formed empty grid, not an error', res.status === 200 && body.heatmap.avails.every((row) => row.every((v) => v === null)));
}

// --- End-to-end with the real self-generated fixture (scripts/gen-ad-load-breaks-fixture.mjs) ---
{
  const csv = readFileSync(new URL('../fixtures/ad-load-breaks-sample.csv', import.meta.url), 'utf8');
  const { rows } = parseAdLoadBreaksCsv(csv);
  const breakRows = rows.map((r) => ({ channel_id: 'chan1', ...r }));
  const env = { DB: makeFakeD1([], breakRows) };
  // The fixture covers 2026-08-10 through 2026-08-23 — Monday 2026-08-17 falls within it.
  const res = await handleGetAdLoadHourly({}, env, fakeUrl({ channel_id: 'chan1', week_start: '2026-08-17' }), unrestrictedAuth);
  const body = await res.json();
  check('the real generated fixture, imported as breaks only, produces a genuinely non-empty derived heatmap for a week it covers', res.status === 200 && body.heatmap.avails.some((row) => row.some((v) => v !== null && v > 0)));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
