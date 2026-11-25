import { handleImportAdLoad, handleGetAdLoad } from '../src/routes/adload.js';
import { readFileSync } from 'fs';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// A real in-memory D1 fake — not just access-control stubs like
// verify-channel-access-enforcement.mjs's makeFakeD1(), since these
// tests need an actual upsert-then-read round trip to be meaningful.
// Only implements the exact two query shapes models/adload.js issues
// (INSERT ... ON CONFLICT DO UPDATE, and the plain SELECT ... ORDER BY
// date ASC) — a generic SQL engine would be massive overkill here.
function makeFakeD1() {
  const store = new Map(); // key: channel_id + '|' + date
  return {
    store, // exposed for direct inspection in a couple of tests below
    prepare(sql) {
      const isUpsert = /^\s*INSERT INTO ad_load_daily/i.test(sql);
      const isSelect = /^\s*SELECT date, avails_number, avails_duration_s FROM ad_load_daily/i.test(sql);
      return {
        bind(...args) {
          return {
            async run() {
              if (isUpsert) {
                const [channelId, channelUuid, date, availsNumber, availsDurationS, importedAt] = args;
                store.set(channelId + '|' + date, { channel_id: channelId, channel_uuid: channelUuid, date, avails_number: availsNumber, avails_duration_s: availsDurationS, imported_at: importedAt });
              }
              return { meta: { changes: 1 } };
            },
            async all() {
              if (isSelect) {
                const [channelId] = args;
                const rows = [...store.values()]
                  .filter((r) => r.channel_id === channelId)
                  .sort((a, b) => a.date.localeCompare(b.date))
                  .map(({ date, avails_number, avails_duration_s }) => ({ date, avails_number, avails_duration_s }));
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
  const u = new URL('http://x/channel-ad-load');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u;
}

const restrictedAuth = { authorized: true, isMaster: false, channelIds: ['chanAllowed'], canAddChannels: true };
const unrestrictedAuth = { authorized: true, isMaster: true, channelIds: null, canAddChannels: true };

const SAMPLE_CSV = readFileSync(new URL('../fixtures/ad-load-scte-sample.csv', import.meta.url), 'utf8');

// --- handleImportAdLoad: validation ---
{
  const env = { DB: makeFakeD1() };
  const noChannel = await handleImportAdLoad({ json: async () => ({ csv: SAMPLE_CSV }) }, env, unrestrictedAuth);
  check('import: missing channel_id -> 400', noChannel.status === 400);

  const noCsv = await handleImportAdLoad({ json: async () => ({ channel_id: 'chanAllowed' }) }, env, unrestrictedAuth);
  check('import: missing csv -> 400', noCsv.status === 400);

  const badJson = await handleImportAdLoad({ json: async () => { throw new Error('bad'); } }, env, unrestrictedAuth);
  check('import: invalid JSON body -> 400', badJson.status === 400);

  const emptyCsv = await handleImportAdLoad({ json: async () => ({ channel_id: 'chanAllowed', csv: 'date,adbreaks_number,adbreaks_global_duration_s\n' }) }, env, unrestrictedAuth);
  check('import: CSV with zero usable rows -> 400', emptyCsv.status === 400);
}

// --- handleImportAdLoad: access control, enforced BEFORE any D1 write ---
{
  const env = { DB: makeFakeD1() };
  const forbidden = await handleImportAdLoad({ json: async () => ({ channel_id: 'chanForbidden', csv: SAMPLE_CSV }) }, env, restrictedAuth);
  check('import: forbidden channel -> 403', forbidden.status === 403);
  check('import: forbidden channel -> nothing was written to D1', env.DB.store.size === 0);

  const allowed = await handleImportAdLoad({ json: async () => ({ channel_id: 'chanAllowed', csv: SAMPLE_CSV }) }, env, restrictedAuth);
  check('import: allowed channel -> 200', allowed.status === 200);
  const allowedBody = await allowed.json();
  check('import: allowed channel -> 22 rows imported', allowedBody.imported === 22);
  check('import: allowed channel -> stats computed and returned inline', allowedBody.stats && allowedBody.stats.avails_per_day_avg === 113.1);
}

// --- D1 requirement ---
{
  const missingDb = await handleImportAdLoad({ json: async () => ({ channel_id: 'chanAllowed', csv: SAMPLE_CSV }) }, {}, unrestrictedAuth);
  check('import: no D1 binding -> 500', missingDb.status === 500);
}

// --- Full round trip: import via master key, then read back via GET (both master and a properly-scoped restricted user) ---
{
  const env = { DB: makeFakeD1() };
  await handleImportAdLoad({ json: async () => ({ channel_id: 'chanAllowed', csv: SAMPLE_CSV }) }, env, unrestrictedAuth);

  const getForbidden = await handleGetAdLoad({}, env, fakeUrl({ channel_id: 'chanForbidden' }), restrictedAuth);
  check('get: forbidden channel -> 403', getForbidden.status === 403);

  const getAllowed = await handleGetAdLoad({}, env, fakeUrl({ channel_id: 'chanAllowed' }), restrictedAuth);
  check('get: allowed channel -> 200', getAllowed.status === 200);
  const getAllowedBody = await getAllowed.json();
  check('get: stats match what was imported (avails/day avg 113.1)', getAllowedBody.stats.avails_per_day_avg === 113.1);
  check('get: series has all 22 days', getAllowedBody.stats.series.length === 22);

  const getNoChannel = await handleGetAdLoad({}, env, fakeUrl({}), unrestrictedAuth);
  check('get: missing channel_id -> 400', getNoChannel.status === 400);

  const getNoData = await handleGetAdLoad({}, env, fakeUrl({ channel_id: 'chanNeverImported' }), unrestrictedAuth);
  check('get: channel with no imported data -> 200, stats: null (not an error)', getNoData.status === 200);
  const getNoDataBody = await getNoData.json();
  check('get: stats is explicitly null, not an empty object or error', getNoDataBody.stats === null);
}

// --- Re-import (overlapping/updated CSV) corrects rows in place rather than duplicating them ---
{
  const env = { DB: makeFakeD1() };
  await handleImportAdLoad({ json: async () => ({ channel_id: 'chanAllowed', csv: 'date,adbreaks_number,adbreaks_global_duration_s\n2026-08-01,100,10000\n' }) }, env, unrestrictedAuth);
  await handleImportAdLoad({ json: async () => ({ channel_id: 'chanAllowed', csv: 'date,adbreaks_number,adbreaks_global_duration_s\n2026-08-01,150,15000\n' }) }, env, unrestrictedAuth);

  check('re-import same date: exactly 1 row stored for that channel/date, not 2', [...env.DB.store.values()].filter((r) => r.channel_id === 'chanAllowed' && r.date === '2026-08-01').length === 1);

  const res = await handleGetAdLoad({}, env, fakeUrl({ channel_id: 'chanAllowed' }), unrestrictedAuth);
  const body = await res.json();
  check('re-import same date: latest values win (150, not 100)', body.stats.avails_per_day_avg === 150);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
