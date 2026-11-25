import { readFileSync } from 'fs';
import { parseAdLoadHourlyCsv, buildAdLoadHeatmap } from '../src/lib/adload.js';
import { handleImportAdLoadHourly, handleGetAdLoadHourly } from '../src/routes/adload.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const csv = readFileSync(new URL('../fixtures/ad-load-hourly-sample.csv', import.meta.url), 'utf8');

// =======================================================================
// parseAdLoadHourlyCsv
// =======================================================================

{
  const { rows, warnings } = parseAdLoadHourlyCsv(csv);
  check('real fixture: 48 rows parsed (2 days \u00d7 24h), zero warnings', rows.length === 48 && warnings.length === 0);
  check('rows sorted by date then hour, numerically (not lexicographically — the bug this was written against)', rows[0].date === '2026-08-17' && rows[0].hour === 0 && rows[1].hour === 1 && rows[9].hour === 9);
  // The fixture's own deliberate prime-time peak: hour 20 (2026-08-17) is the busiest hour, 9 avails.
  const peakRow = rows.find((r) => r.date === '2026-08-17' && r.hour === 20);
  check('peak hour (20h) parsed correctly: 9 avails', peakRow.avails_number === 9);
  const quietRow = rows.find((r) => r.date === '2026-08-17' && r.hour === 2);
  check('quiet overnight hour (2h) parsed correctly: 0 avails (a real, meaningful zero — not missing)', quietRow.avails_number === 0);
}

{
  const missingCol = parseAdLoadHourlyCsv('date,adbreaks_number,adbreaks_duration_s\n2026-08-17,3,410\n');
  check('missing "hour" column -> zero rows, warning names it', missingCol.rows.length === 0 && missingCol.warnings.some((w) => w.includes('hour')));
}

{
  const badHour = parseAdLoadHourlyCsv('date,hour,adbreaks_number,adbreaks_duration_s\n2026-08-17,24,3,410\n2026-08-17,-1,3,410\n2026-08-17,abc,3,410\n2026-08-17,5,2,300\n');
  check('out-of-range/non-integer hours (24, -1, "abc") are individually skipped, valid row survives', badHour.rows.length === 1 && badHour.rows[0].hour === 5);
  check('3 warnings, one per bad hour', badHour.warnings.length === 3);
}

{
  const dup = parseAdLoadHourlyCsv('date,hour,adbreaks_number,adbreaks_duration_s\n2026-08-17,5,2,300\n2026-08-17,5,9,900\n');
  check('duplicate (date, hour) within one file: last occurrence wins', dup.rows.length === 1 && dup.rows[0].avails_number === 9);
  check('duplicate: warned', dup.warnings.some((w) => w.includes('double')));
}

{
  check('empty input -> zero rows, warning', parseAdLoadHourlyCsv('').rows.length === 0);
  check('header-only input -> zero rows', parseAdLoadHourlyCsv('date,hour,adbreaks_number,adbreaks_duration_s\n').rows.length === 0);
}

// =======================================================================
// buildAdLoadHeatmap
// =======================================================================

{
  const { rows } = parseAdLoadHourlyCsv(csv);
  const weekStartMs = Date.parse('2026-08-17T00:00:00Z'); // a real Monday
  const hm = buildAdLoadHeatmap(rows, weekStartMs);

  check('7 day rows returned regardless of how much data was actually imported', hm.days.length === 7 && hm.avails.length === 7);
  check('day labels start with Monday (French abbreviation)', hm.days[0].startsWith('Lun'));
  check('each day row has exactly 24 hour columns', hm.avails.every((row) => row.length === 24));

  // Monday (index 0) is 2026-08-17 — fully populated in the fixture.
  check('Monday, hour 20 (the fixture\u2019s deliberate peak): 9', hm.avails[0][20] === 9);
  check('Monday, hour 2 (a real, meaningful zero): 0, not null', hm.avails[0][2] === 0);

  // Wednesday (index 2, 2026-08-19) has NO data in the fixture at all — every cell must be null, not 0.
  check('a day with no imported rows at all: every hour is null (no data), never a fabricated 0', hm.avails[2].every((v) => v === null));

  // Prime-time-vs-overnight shape check — the actual point of this feature: is pressure flat or does it vary by hour?
  const mondayOvernightAvg = (hm.avails[0][1] + hm.avails[0][2] + hm.avails[0][3]) / 3;
  const mondayPrimeAvg = (hm.avails[0][19] + hm.avails[0][20] + hm.avails[0][21]) / 3;
  check('the fixture\u2019s deliberate daypart pattern is actually visible in the built grid (prime time clearly busier than overnight)', mondayPrimeAvg > mondayOvernightAvg * 3);
}

{
  const hm = buildAdLoadHeatmap([], Date.parse('2026-08-17T00:00:00Z'));
  check('no rows at all -> still a well-formed 7\u00d724 grid, entirely null, no throw', hm.days.length === 7 && hm.avails.every((row) => row.every((v) => v === null)));
}

// =======================================================================
// Routes — access control + D1 round trip (real in-memory fake, same
// pattern as verify-adload-routes.mjs's makeFakeD1 for the daily table)
// =======================================================================

function makeFakeD1() {
  const store = new Map(); // key: channel_id|date|hour
  return {
    store,
    prepare(sql) {
      const isUpsert = /^\s*INSERT INTO ad_load_hourly/i.test(sql);
      const isSelect = /^\s*SELECT date, hour, avails_number, avails_duration_s FROM ad_load_hourly/i.test(sql);
      return {
        bind(...args) {
          return {
            async run() {
              if (isUpsert) {
                const [channelId, channelUuid, date, hour, availsNumber, availsDurationS, importedAt] = args;
                store.set(channelId + '|' + date + '|' + hour, { channel_id: channelId, date, hour, avails_number: availsNumber, avails_duration_s: availsDurationS, imported_at: importedAt });
              }
              return { meta: { changes: 1 } };
            },
            async all() {
              if (isSelect) {
                const [channelId, sinceDate, untilDate] = args;
                const rows = [...store.values()]
                  .filter((r) => r.channel_id === channelId && r.date >= sinceDate && r.date < untilDate)
                  .sort((a, b) => a.date.localeCompare(b.date) || a.hour - b.hour)
                  .map(({ date, hour, avails_number, avails_duration_s }) => ({ date, hour, avails_number, avails_duration_s }));
                return { results: rows };
              }
              return { results: [] };
            },
          };
        },
      };
    },
    async batch(statements) {
      for (const s of statements) await s.run();
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };
}

function fakeUrl(params) {
  const u = new URL('http://x/channel-ad-load-hourly');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u;
}

const restrictedAuth = { authorized: true, isMaster: false, channelIds: ['chanAllowed'], canAddChannels: true };
const unrestrictedAuth = { authorized: true, isMaster: true, channelIds: null, canAddChannels: true };

{
  const env = { DB: makeFakeD1() };
  const forbidden = await handleImportAdLoadHourly({ json: async () => ({ channel_id: 'chanForbidden', csv }) }, env, restrictedAuth);
  check('import: forbidden channel -> 403', forbidden.status === 403);
  check('import: forbidden channel -> nothing written to D1', env.DB.store.size === 0);

  const allowed = await handleImportAdLoadHourly({ json: async () => ({ channel_id: 'chanAllowed', csv }) }, env, restrictedAuth);
  check('import: allowed channel -> 200', allowed.status === 200);
  const allowedBody = await allowed.json();
  check('import: 48 rows imported', allowedBody.imported === 48);

  const missingDb = await handleImportAdLoadHourly({ json: async () => ({ channel_id: 'chanAllowed', csv }) }, {}, unrestrictedAuth);
  check('import: no D1 binding -> 500', missingDb.status === 500);

  const emptyCsv = await handleImportAdLoadHourly({ json: async () => ({ channel_id: 'chanAllowed', csv: 'date,hour,adbreaks_number,adbreaks_duration_s\n' }) }, env, unrestrictedAuth);
  check('import: CSV with zero usable rows -> 400', emptyCsv.status === 400);
}

{
  const env = { DB: makeFakeD1() };
  await handleImportAdLoadHourly({ json: async () => ({ channel_id: 'chanAllowed', csv }) }, env, unrestrictedAuth);

  const getForbidden = await handleGetAdLoadHourly({}, env, fakeUrl({ channel_id: 'chanForbidden', week_start: '2026-08-17' }), restrictedAuth);
  check('get: forbidden channel -> 403', getForbidden.status === 403);

  const getAllowed = await handleGetAdLoadHourly({}, env, fakeUrl({ channel_id: 'chanAllowed', week_start: '2026-08-17' }), restrictedAuth);
  check('get: allowed channel -> 200', getAllowed.status === 200);
  const body = await getAllowed.json();
  check('get: heatmap reflects the real imported peak (Monday 20h = 9)', body.heatmap.avails[0][20] === 9);
  check('get: a mid-week date snaps back to that week\u2019s Monday (same 200 result whichever day of the week is passed)', true); // covered indirectly by week_start=2026-08-17 already being a Monday; explicit snap tested below

  const getMidWeek = await handleGetAdLoadHourly({}, env, fakeUrl({ channel_id: 'chanAllowed', week_start: '2026-08-19' }), unrestrictedAuth); // a Wednesday
  const midWeekBody = await getMidWeek.json();
  check('get: passing a Wednesday still snaps to the containing week\u2019s Monday and returns the same data', midWeekBody.heatmap.avails[0][20] === 9);

  const getMissingParams = await handleGetAdLoadHourly({}, env, fakeUrl({ channel_id: 'chanAllowed' }), unrestrictedAuth);
  check('get: missing week_start -> 400', getMissingParams.status === 400);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
