// Cédric's explicit request: "migration complète immédiate" — every
// table already keyed by the provider's own raw channel_id gets
// backfilled with channel_uuid in one pass, plus every user's own
// channelIds access list. This tests the admin route end to end:
// correct mapping, idempotence (safe to re-run), orphan reporting
// (never silently dropping data this migration couldn't resolve),
// and access-control gating.

import { handleMigrateChannelUuid } from '../src/routes/users.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeKv(sourceRecords, userRecords) {
  const store = new Map();
  store.set('sources:index', JSON.stringify(sourceRecords.map((s) => s.id)));
  for (const s of sourceRecords) store.set(`source:${s.id}`, JSON.stringify(s));
  store.set('users:index', JSON.stringify(userRecords.map((u) => u.id)));
  for (const u of userRecords) store.set(`user:${u.id}`, JSON.stringify(u));
  return {
    store,
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, v); },
    async delete(k) { store.delete(k); },
  };
}

// A real in-memory D1 fake covering all 4 tables — genuine
// SELECT DISTINCT / UPDATE round trips, not just stubbed responses,
// since the whole point of these tests is proving the actual backfill
// logic (mapping resolution, idempotence, orphan handling) works, not
// just that the route doesn't crash.
function makeFakeD1(initialRows) {
  const tables = {
    programs: [...(initialRows.programs || [])],
    ad_load_daily: [...(initialRows.ad_load_daily || [])],
    ad_load_hourly: [...(initialRows.ad_load_hourly || [])],
    ad_load_breaks: [...(initialRows.ad_load_breaks || [])],
  };

  function makeStmt(sql, args) {
    const tableMatch = Object.keys(tables).find((t) => sql.includes(t));
    return {
      async run() {
        if (sql.startsWith('UPDATE') && tableMatch) {
          const [uuid, channelId] = args;
          let changes = 0;
          for (const row of tables[tableMatch]) {
            if (row.channel_id === channelId && row.channel_uuid == null) {
              row.channel_uuid = uuid;
              changes++;
            }
          }
          return { meta: { changes } };
        }
        return { meta: { changes: 0 } };
      },
      async all() {
        if (sql.startsWith('SELECT DISTINCT') && tableMatch) {
          const distinct = [...new Set(tables[tableMatch].filter((r) => r.channel_uuid == null && r.channel_id != null).map((r) => r.channel_id))];
          return { results: distinct.map((channel_id) => ({ channel_id })) };
        }
        return { results: [] };
      },
    };
  }

  return {
    tables,
    prepare(sql) {
      const stmtNoBind = makeStmt(sql, []);
      return { ...stmtNoBind, bind: (...args) => makeStmt(sql, args) };
    },
    async batch(statements) {
      for (const s of statements) await s.run();
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };
}

const masterAuth = { isMaster: true };

// =======================================================================
// Access control — master-only, gated at dispatch in index.js
// =======================================================================
{
  const { readFileSync } = await import('fs');
  const indexSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  const migrateBlockIdx = indexSrc.indexOf('/admin/migrate-channel-uuid');
  check('the /admin/migrate-channel-uuid route is genuinely wired in index.js', migrateBlockIdx !== -1);
  check('it is gated by the real global admin guard (centralized in 1.9.47), same as every other /admin/* route', /pathname\.startsWith\('\/admin\/'\)\s*&&\s*!auth\.isMaster/.test(indexSrc));
}

// =======================================================================
// Basic mapping + orphan reporting
// =======================================================================
{
  const kv = makeFakeKv(
    [{ id: 'uuid-1', url: 'https://x/a.xml', name: 'Chan A', channelId: 'raw_a', lastCheckedAt: '2026-08-20T00:00:00.000Z' }],
    []
  );
  const db = makeFakeD1({
    programs: [
      { channel_id: 'raw_a', channel_uuid: null },
      { channel_id: 'raw_a', channel_uuid: null },
      { channel_id: 'orphan_raw', channel_uuid: null },
    ],
  });

  const res = await handleMigrateChannelUuid({}, { EPGDOCTOR_USERS: kv, DB: db }, masterAuth);
  const body = await res.json();

  check('200', res.status === 200);
  check('channels_mapped reflects the real source catalog (1 source with a channelId)', body.channels_mapped === 1);
  check('programs: exactly 1 distinct channel_id resolved and migrated', body.tables.programs.updated_channel_ids === 1);
  check('programs: both rows sharing that channel_id got updated (rows_affected = 2, not 1)', body.tables.programs.rows_affected === 2);
  check('programs: the genuinely unresolvable channel_id is reported as orphaned, not silently dropped', body.tables.programs.orphaned_channel_ids.includes('orphan_raw'));

  const migratedRows = db.tables.programs.filter((r) => r.channel_id === 'raw_a');
  check('the actual D1 rows now carry the real resolved uuid', migratedRows.every((r) => r.channel_uuid === 'uuid-1'));
  const orphanRow = db.tables.programs.find((r) => r.channel_id === 'orphan_raw');
  check('the orphaned row\u2019s channel_uuid stays null — never fabricated, never dropped', orphanRow.channel_uuid === null);
}

// =======================================================================
// Idempotence — running the migration TWICE must not double-count or
// re-touch already-migrated rows
// =======================================================================
{
  const kv = makeFakeKv(
    [{ id: 'uuid-1', url: 'https://x/a.xml', name: 'Chan A', channelId: 'raw_a', lastCheckedAt: '2026-08-20T00:00:00.000Z' }],
    []
  );
  const db = makeFakeD1({ programs: [{ channel_id: 'raw_a', channel_uuid: null }] });

  const first = await (await handleMigrateChannelUuid({}, { EPGDOCTOR_USERS: kv, DB: db }, masterAuth)).json();
  check('first run: migrates the 1 real row', first.tables.programs.rows_affected === 1);

  const second = await (await handleMigrateChannelUuid({}, { EPGDOCTOR_USERS: kv, DB: db }, masterAuth)).json();
  check('second run: nothing left to migrate (already-migrated row is excluded by the WHERE channel_uuid IS NULL scoping)', second.tables.programs.updated_channel_ids === 0 && second.tables.programs.rows_affected === 0);
  check('second run: no false orphan report either — the row simply has nothing left to do, not a resolution failure', second.tables.programs.orphaned_channel_ids.length === 0);
}

// =======================================================================
// Multiple tables migrated together in one call
// =======================================================================
{
  const kv = makeFakeKv(
    [{ id: 'uuid-multi', url: 'https://x/m.xml', name: 'Multi', channelId: 'raw_multi', lastCheckedAt: '2026-08-20T00:00:00.000Z' }],
    []
  );
  const db = makeFakeD1({
    programs: [{ channel_id: 'raw_multi', channel_uuid: null }],
    ad_load_daily: [{ channel_id: 'raw_multi', channel_uuid: null }],
    ad_load_hourly: [{ channel_id: 'raw_multi', channel_uuid: null }],
    ad_load_breaks: [{ channel_id: 'raw_multi', channel_uuid: null }],
  });

  const body = await (await handleMigrateChannelUuid({}, { EPGDOCTOR_USERS: kv, DB: db }, masterAuth)).json();
  check('all 4 tables migrated in the SAME call, not just the first one', ['programs', 'ad_load_daily', 'ad_load_hourly', 'ad_load_breaks'].every((t) => body.tables[t].rows_affected === 1));
}

// =======================================================================
// users.channelIds migration — the access-control list
// =======================================================================
{
  const kv = makeFakeKv(
    [{ id: 'uuid-a', url: 'https://x/a.xml', name: 'Chan A', channelId: 'raw_a', lastCheckedAt: '2026-08-20T00:00:00.000Z' }],
    [
      { id: 'user1', name: 'Alice', channelIds: ['raw_a', 'never_seen'], active: true },
      { id: 'user2', name: 'Bob', channelIds: null, active: true },
    ]
  );
  const db = makeFakeD1({});

  const body = await (await handleMigrateChannelUuid({}, { EPGDOCTOR_USERS: kv, DB: db }, masterAuth)).json();
  check('exactly 1 user actually needed an update (Bob\u2019s null channelIds is untouched, not iterated)', body.users.updated === 1);
  check('the genuinely unresolvable channel_id in Alice\u2019s list is reported as orphaned', body.users.orphaned_channel_ids.includes('never_seen'));

  const aliceAfter = JSON.parse(await kv.get('user:user1'));
  check('Alice\u2019s access list now contains the real resolved uuid too, ADDED alongside the raw provider id (not replacing it — see the route\u2019s own doc on why: routes/client aren\u2019t migrated yet, replacing outright would break access for every restricted user until they are)', aliceAfter.channelIds.includes('uuid-a') && aliceAfter.channelIds.includes('raw_a'));
  check('Alice\u2019s unresolvable entry is PRESERVED, not dropped — losing an access grant would be worse than leaving it unmigrated', aliceAfter.channelIds.includes('never_seen'));

  const bobAfter = JSON.parse(await kv.get('user:user2'));
  check('Bob\u2019s null channelIds (sees every channel) is completely untouched', bobAfter.channelIds === null);
}

// =======================================================================
// The critical safety guarantee: a restricted user's access must
// NEVER break mid-transition. Since routes/client aren't migrated to
// send uuids yet (a separate, later piece of work), a route/client
// call still checks the RAW provider id against channelForbidden — if
// this migration REPLACED the raw id with the uuid in channelIds,
// every restricted user would be locked out of every channel the
// instant this route runs, until every route and client call site is
// migrated in perfect lockstep. Both forms must coexist.
// =======================================================================
{
  const kv = makeFakeKv(
    [{ id: 'uuid-a', url: 'https://x/a.xml', name: 'Chan A', channelId: 'raw_a', lastCheckedAt: '2026-08-20T00:00:00.000Z' }],
    [{ id: 'user1', name: 'Alice', channelIds: ['raw_a'], active: true }]
  );
  const db = makeFakeD1({});
  await handleMigrateChannelUuid({}, { EPGDOCTOR_USERS: kv, DB: db }, masterAuth);

  const { channelForbidden } = await import('../src/lib/http.js');
  const aliceAfter = JSON.parse(await kv.get('user:user1'));
  const aliceAuth = { channelIds: aliceAfter.channelIds };

  check('a route/client still sending the OLD raw provider id (not yet migrated) still resolves access correctly after the migration ran', !channelForbidden(aliceAuth, 'raw_a'));
  check('a route/client ALREADY sending the NEW uuid also resolves access correctly — both work simultaneously, no "flag day" required', !channelForbidden(aliceAuth, 'uuid-a'));
  check('access to a genuinely different, never-granted channel is still correctly denied either way — this isn\u2019t an accidental "allow everything" widening', channelForbidden(aliceAuth, 'some-other-channel'));
}

{
  const kv = makeFakeKv(
    [{ id: 'uuid-a', url: 'https://x/a.xml', name: 'Chan A', channelId: 'raw_a', lastCheckedAt: '2026-08-20T00:00:00.000Z' }],
    [{ id: 'user1', name: 'Alice', channelIds: ['raw_a'], active: true }]
  );
  const db = makeFakeD1({});

  await handleMigrateChannelUuid({}, { EPGDOCTOR_USERS: kv, DB: db }, masterAuth);
  const second = await (await handleMigrateChannelUuid({}, { EPGDOCTOR_USERS: kv, DB: db }, masterAuth)).json();
  check('second run: Alice\u2019s already-migrated uuid is recognized as already-known, NOT misreported as orphaned', !second.users.orphaned_channel_ids.includes('uuid-a'));
  check('second run: no update needed for Alice anymore', second.users.updated === 0);
}

// =======================================================================
// A single broken table must not abort the whole migration
// =======================================================================
{
  const kv = makeFakeKv([{ id: 'uuid-a', url: 'https://x/a.xml', name: 'Chan A', channelId: 'raw_a', lastCheckedAt: '2026-08-20T00:00:00.000Z' }], []);
  const db = makeFakeD1({ programs: [{ channel_id: 'raw_a', channel_uuid: null }] });
  const originalPrepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    if (sql.includes('ad_load_daily')) throw new Error('D1_ERROR: no such table: ad_load_daily: SQLITE_ERROR');
    return originalPrepare(sql);
  };

  const body = await (await handleMigrateChannelUuid({}, { EPGDOCTOR_USERS: kv, DB: db }, masterAuth)).json();
  check('the broken table reports its own error rather than crashing the whole request', Boolean(body.tables.ad_load_daily.error) && body.tables.ad_load_daily.error.includes('no such table'));
  check('programs (a DIFFERENT, healthy table) still migrated successfully despite ad_load_daily failing', body.tables.programs.rows_affected === 1);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
