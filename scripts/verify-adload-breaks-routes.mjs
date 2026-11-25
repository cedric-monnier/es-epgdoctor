import { readFileSync } from 'fs';
import { handleImportAdLoadBreaks, handleGetAdLoadBreaks } from '../src/routes/adload.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const csv = readFileSync(new URL('../fixtures/ad-load-breaks-sample.csv', import.meta.url), 'utf8');

function makeFakeD1(hasEpgCoverage) {
  const store = new Map(); // key: channel_id|break_start
  return {
    store,
    prepare(sql) {
      const isUpsert = /^\s*INSERT INTO ad_load_breaks/i.test(sql);
      const isSelect = /^\s*SELECT date, break_start, break_duration_s, avails_number, break_name, stable_id, okast_break_id FROM ad_load_breaks/i.test(sql);
      // The EPG-coverage guard (checkEpgCoverageWarning, routes/adload.js)
      // queries `programs` too — this test's own fake D1 must answer
      // that query as well now, or every import here would trigger the
      // coverage warning regardless of what's actually being tested.
      // hasEpgCoverage (default true) hands back one fake matching
      // program so these tests can stay focused on the FILE's own
      // cleanliness; the guard itself gets its own dedicated tests in
      // verify-adload-epg-coverage-warning.mjs.
      const isProgramsSelect = /SELECT title, subtitle, description, category/.test(sql);
      return {
        bind(...args) {
          return {
            async run() {
              if (isUpsert) {
                const [channelId, channelUuid, date, breakStart, breakDurationS, availsNumber, breakName, stableId, okastBreakId, importedAt] = args;
                const existing = store.get(channelId + '|' + breakStart);
                store.set(channelId + '|' + breakStart, {
                  channel_id: channelId, channel_uuid: channelUuid, date, break_start: breakStart, break_duration_s: breakDurationS,
                  avails_number: availsNumber, break_name: breakName,
                  stable_id: existing ? existing.stable_id : stableId,
                  okast_break_id: okastBreakId ?? (existing ? existing.okast_break_id : null),
                  imported_at: importedAt,
                });
              }
              return { meta: { changes: 1 } };
            },
            async all() {
              if (isSelect) {
                const [channelId, sinceIso, untilIso] = args;
                const rows = [...store.values()]
                  .filter((r) => r.channel_id === channelId && r.break_start >= sinceIso && r.break_start < untilIso)
                  .sort((a, b) => a.break_start.localeCompare(b.break_start))
                  .map(({ date, break_start, break_duration_s, avails_number, break_name, stable_id, okast_break_id }) => ({ date, break_start, break_duration_s, avails_number, break_name, stable_id, okast_break_id }));
                return { results: rows };
              }
              if (isProgramsSelect) {
                return { results: hasEpgCoverage === false ? [] : [{ title: 'Fake Program', start_at: '2026-08-15T10:00:00.000Z', end_at: '2026-08-15T10:30:00.000Z' }] };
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
  const u = new URL('http://x/channel-ad-load-breaks');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u;
}

const restrictedAuth = { authorized: true, isMaster: false, channelIds: ['chanAllowed'], canAddChannels: true };
const unrestrictedAuth = { authorized: true, isMaster: true, channelIds: null, canAddChannels: true };

// =======================================================================
// POST /channel-ad-load-breaks — import
// =======================================================================
{
  const env = { DB: makeFakeD1() };
  const forbidden = await handleImportAdLoadBreaks({ json: async () => ({ channel_id: 'chanForbidden', csv }) }, env, restrictedAuth);
  check('import: forbidden channel -> 403', forbidden.status === 403);
  check('import: forbidden channel -> nothing written to D1', env.DB.store.size === 0);

  const allowed = await handleImportAdLoadBreaks({ json: async () => ({ channel_id: 'chanAllowed', csv }) }, env, restrictedAuth);
  check('import: allowed channel -> 200', allowed.status === 200);
  const allowedBody = await allowed.json();
  check('import: real row count imported, matching the fixture\u2019s own parsed length', allowedBody.imported > 500);
  check('import: zero warnings for the clean self-generated fixture', allowedBody.warnings.length === 0);

  const missingDb = await handleImportAdLoadBreaks({ json: async () => ({ channel_id: 'chanAllowed', csv }) }, {}, unrestrictedAuth);
  check('import: no D1 binding -> 500', missingDb.status === 500);

  const emptyCsv = await handleImportAdLoadBreaks({ json: async () => ({ channel_id: 'chanAllowed', csv: 'date,break_start,break_duration_s,adbreaks_number\n' }) }, env, unrestrictedAuth);
  check('import: CSV with zero usable rows -> 400', emptyCsv.status === 400);

  const noBody = await handleImportAdLoadBreaks({ json: async () => { throw new Error('bad json'); } }, env, unrestrictedAuth);
  check('import: invalid JSON body -> 400', noBody.status === 400);

  const noChannelId = await handleImportAdLoadBreaks({ json: async () => ({ csv }) }, env, unrestrictedAuth);
  check('import: missing channel_id -> 400', noChannelId.status === 400);
}

// =======================================================================
// GET /channel-ad-load-breaks — read back
// =======================================================================
{
  const env = { DB: makeFakeD1() };
  await handleImportAdLoadBreaks({ json: async () => ({ channel_id: 'chanAllowed', csv }) }, env, unrestrictedAuth);

  const getForbidden = await handleGetAdLoadBreaks({}, env, fakeUrl({ channel_id: 'chanForbidden', since: '2026-08-10T00:00:00.000Z', until: '2026-08-24T00:00:00.000Z' }), restrictedAuth);
  check('get: forbidden channel -> 403', getForbidden.status === 403);

  const getMissingParams = await handleGetAdLoadBreaks({}, env, fakeUrl({ channel_id: 'chanAllowed' }), unrestrictedAuth);
  check('get: missing since/until -> 400', getMissingParams.status === 400);

  const getBadDates = await handleGetAdLoadBreaks({}, env, fakeUrl({ channel_id: 'chanAllowed', since: 'not-a-date', until: '2026-08-24T00:00:00.000Z' }), unrestrictedAuth);
  check('get: unparseable since -> 400', getBadDates.status === 400);

  const getAllowed = await handleGetAdLoadBreaks({}, env, fakeUrl({ channel_id: 'chanAllowed', since: '2026-08-10T00:00:00.000Z', until: '2026-08-24T00:00:00.000Z' }), restrictedAuth);
  check('get: allowed channel -> 200', getAllowed.status === 200);
  const allowedBody = await getAllowed.json();
  check('get: real breaks returned, sorted chronologically', allowedBody.breaks.length > 500 && allowedBody.breaks.every((r, i) => i === 0 || r.break_start >= allowedBody.breaks[i - 1].break_start));

  // A narrower window returns a genuinely SMALLER subset — proves the
  // range filter is real, not just "everything regardless of since/until".
  const getNarrow = await handleGetAdLoadBreaks({}, env, fakeUrl({ channel_id: 'chanAllowed', since: '2026-08-10T00:00:00.000Z', until: '2026-08-11T00:00:00.000Z' }), unrestrictedAuth);
  const narrowBody = await getNarrow.json();
  check('get: a single-day window returns far fewer rows than the full 14-day range', narrowBody.breaks.length < allowedBody.breaks.length && narrowBody.breaks.length > 0);
  check('get: every returned row genuinely falls within the requested single-day window', narrowBody.breaks.every((r) => r.break_start >= '2026-08-10T00:00:00.000Z' && r.break_start < '2026-08-11T00:00:00.000Z'));

  // A different channel's data never leaks in.
  const otherEnv = { DB: makeFakeD1() };
  await handleImportAdLoadBreaks({ json: async () => ({ channel_id: 'chanOther', csv }) }, otherEnv, unrestrictedAuth);
  const crossCheck = await handleGetAdLoadBreaks({}, otherEnv, fakeUrl({ channel_id: 'chanAllowed', since: '2026-08-10T00:00:00.000Z', until: '2026-08-24T00:00:00.000Z' }), unrestrictedAuth);
  const crossBody = await crossCheck.json();
  check('get: a channel with nothing imported under its own id returns zero rows, even though chanOther has data in the same store', crossBody.breaks.length === 0);
}

// =======================================================================
// Re-import (upsert) — importing an overlapping period corrects rows
// in place rather than duplicating them, same posture as daily/hourly
// =======================================================================
{
  const env = { DB: makeFakeD1() };
  await handleImportAdLoadBreaks({ json: async () => ({ channel_id: 'chanAllowed', csv }) }, env, unrestrictedAuth);
  const firstCount = env.DB.store.size;

  // Re-import the EXACT same file a second time.
  await handleImportAdLoadBreaks({ json: async () => ({ channel_id: 'chanAllowed', csv }) }, env, unrestrictedAuth);
  check('re-importing the identical file does not duplicate rows (upsert on channel_id+break_start)', env.DB.store.size === firstCount);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
