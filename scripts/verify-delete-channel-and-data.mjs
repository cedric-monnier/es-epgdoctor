// Cédric, 2026-09-04: "en tant qu'admin je devrais pouvoir supprimer
// une chaine et ses données." Confirms the whole real inventory
// deleteSourceAndAllData now cleans up (models/sources.js's own
// comment has the full real reasoning for each part), not just the
// old KV-only deletion (deleteSource) this replaces in
// routes/sources.js's own handleDeleteSource.

import { createUser, updateUser } from '../src/models/users.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeKv() {
  const store = new Map();
  return {
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, v); },
    async delete(k) { store.delete(k); },
    _dump: () => store,
  };
}

// A real minimal fake D1 that genuinely tracks rows per table and
// applies real WHERE-clause matching (channel_uuid = ? OR channel_id
// = ?, or channel_id = ? alone) — not just recording that SOME query
// happened, since the real point being tested here is exactly WHICH
// rows get deleted and which don't (e.g. a row belonging to a
// DIFFERENT channel must survive).
function makeFakeD1(initialRows) {
  const tables = {};
  for (const [table, rows] of Object.entries(initialRows)) tables[table] = [...rows];
  return {
    prepare(sql) {
      const tableMatch = sql.match(/DELETE FROM (\w+)/);
      const table = tableMatch ? tableMatch[1] : null;
      const usesUuidOrId = sql.includes('channel_uuid = ? OR channel_id = ?');
      return {
        bind(...args) {
          return {
            async run() {
              if (!table || !tables[table]) return { meta: { changes: 0 } };
              const before = tables[table].length;
              if (usesUuidOrId) {
                const [uuid, cid] = args;
                tables[table] = tables[table].filter((r) => r.channel_uuid !== uuid && r.channel_id !== cid);
              } else {
                const [cid] = args;
                tables[table] = tables[table].filter((r) => r.channel_id !== cid);
              }
              return { meta: { changes: before - tables[table].length } };
            },
          };
        },
      };
    },
    _tables: tables,
  };
}

function makeSourceRecord(id, name, channelId) {
  return { id, url: 'http://fake.test/' + id + '.xml', name, provider: null, format: null, channelId, logoUrl: null, playerUrl: null, createdAt: '2026-01-01T00:00:00.000Z', lastCheckedAt: '2026-01-01T00:00:00.000Z' };
}

async function seedSource(kv, source) {
  await kv.put('source:' + source.id, JSON.stringify(source));
  const idxRaw = await kv.get('sources:index');
  const idx = idxRaw ? JSON.parse(idxRaw) : [];
  idx.push(source.id);
  await kv.put('sources:index', JSON.stringify(idx));
}

// --- Test 1: deleting a genuinely unknown source id returns null, doesn't throw ---
{
  const kv = makeFakeKv();
  const { deleteSourceAndAllData } = await import('../src/models/sources.js');
  const result = await deleteSourceAndAllData({ EPGDOCTOR_USERS: kv }, 'totally-made-up-id');
  check('deleting a genuinely unknown source id returns null', result === null);
}

// --- Test 2: the real end-to-end deletion — D1 rows across every real table, only for the RIGHT channel ---
{
  const kv = makeFakeKv();
  const source = makeSourceRecord('src1', 'Channel One', 'chan1');
  await seedSource(kv, source);

  const db = makeFakeD1({
    programs: [
      { channel_uuid: 'src1', channel_id: 'chan1' }, // belongs to the deleted channel — must go
      { channel_uuid: 'other', channel_id: 'chanOther' }, // a DIFFERENT channel — must survive
    ],
    ad_load_daily: [{ channel_uuid: 'src1', channel_id: 'chan1' }],
    ad_load_hourly: [{ channel_uuid: 'src1', channel_id: 'chan1' }],
    ad_load_breaks: [{ channel_uuid: 'src1', channel_id: 'chan1' }],
    content_iab_tags: [
      { channel_id: 'chan1' },
      { channel_id: 'chanOther' }, // must survive — content_iab_tags has no channel_uuid, id-only match
    ],
    program_identities: [{ channel_id: 'chan1' }],
    // Cédric, 2026-09-25: these two were the actual gap found while
    // deleting a real channel ("konbini") and its data — added to
    // CHANNEL_DATA_TABLES_WITH_UUID/CHANNEL_DATA_TABLES_ID_ONLY after
    // being confirmed missing from both lists.
    monetization_daily: [
      { channel_uuid: 'src1', channel_id: 'chan1' },
      { channel_uuid: 'other', channel_id: 'chanOther' }, // a DIFFERENT channel — must survive
    ],
    stream_sessions: [
      { channel_id: 'chan1' },
      { channel_id: 'chanOther' }, // must survive — stream_sessions has no channel_uuid, id-only match
    ],
  });

  const { deleteSourceAndAllData } = await import('../src/models/sources.js');
  const report = await deleteSourceAndAllData({ EPGDOCTOR_USERS: kv, DB: db }, 'src1');

  check('a real report is genuinely returned', report !== null && report.source.id === 'src1');
  check('programs: the deleted channel\u2019s real row is genuinely gone', db._tables.programs.length === 1);
  check('programs: a DIFFERENT real channel\u2019s row genuinely survives', db._tables.programs[0].channel_id === 'chanOther');
  check('ad_load_daily genuinely cleared', db._tables.ad_load_daily.length === 0);
  check('ad_load_hourly genuinely cleared', db._tables.ad_load_hourly.length === 0);
  check('ad_load_breaks genuinely cleared', db._tables.ad_load_breaks.length === 0);
  check('content_iab_tags: only the real matching channel_id row is gone', db._tables.content_iab_tags.length === 1 && db._tables.content_iab_tags[0].channel_id === 'chanOther');
  check('program_identities genuinely cleared', db._tables.program_identities.length === 0);
  check('monetization_daily: the deleted channel’s real row is genuinely gone, matched on channel_uuid', db._tables.monetization_daily.length === 1 && db._tables.monetization_daily[0].channel_id === 'chanOther');
  check('stream_sessions: only the real matching channel_id row is gone', db._tables.stream_sessions.length === 1 && db._tables.stream_sessions[0].channel_id === 'chanOther');
  check('the real report genuinely records a nonzero row count per real table', report.tables.programs.rows_deleted === 1 && report.tables.ad_load_daily.rows_deleted === 1 && report.tables.monetization_daily.rows_deleted === 1 && report.tables.stream_sessions.rows_deleted === 1);

  const stillThere = await kv.get('source:src1');
  check('the real memorized-channel KV record itself is genuinely gone too', stillThere === null);
}

// --- Test 3: matches on channel_id alone too, for a real row that predates the channel_uuid migration (has channel_id but a null/different channel_uuid) ---
{
  const kv = makeFakeKv();
  const source = makeSourceRecord('src2', 'Channel Two', 'chan2');
  await seedSource(kv, source);
  const db = makeFakeD1({
    programs: [{ channel_uuid: null, channel_id: 'chan2' }], // pre-migration row: real channel_id present, channel_uuid never backfilled
    ad_load_daily: [], ad_load_hourly: [], ad_load_breaks: [], content_iab_tags: [], program_identities: [], monetization_daily: [], stream_sessions: [],
  });
  const { deleteSourceAndAllData } = await import('../src/models/sources.js');
  await deleteSourceAndAllData({ EPGDOCTOR_USERS: kv, DB: db }, 'src2');
  check('a real pre-migration row (channel_id only, no channel_uuid) is genuinely still caught and deleted', db._tables.programs.length === 0);
}

// --- Test 4: real stale references in user access lists are genuinely cleaned up (both channelIds and epgAlertChannelIds) ---
{
  const kv = makeFakeKv();
  const source = makeSourceRecord('src3', 'Channel Three', 'chan3');
  await seedSource(kv, source);
  const user = await createUser(kv, { name: 'Alice', email: 'alice@example.test' });
  await updateUser(kv, user.id, { channelIds: ['chan3', 'chanKeep'], epgAlertChannelIds: ['chan3', 'chanKeep'] });

  const db = makeFakeD1({ programs: [], ad_load_daily: [], ad_load_hourly: [], ad_load_breaks: [], content_iab_tags: [], program_identities: [], monetization_daily: [], stream_sessions: [] });
  const { deleteSourceAndAllData } = await import('../src/models/sources.js');
  const report = await deleteSourceAndAllData({ EPGDOCTOR_USERS: kv, DB: db }, 'src3');

  const updatedRaw = await kv.get('user:' + user.id);
  const updated = JSON.parse(updatedRaw);
  check('the deleted channel\u2019s real id is genuinely removed from the user\u2019s channelIds', !updated.channelIds.includes('chan3'));
  check('a DIFFERENT real channel the user still has access to genuinely survives in channelIds', updated.channelIds.includes('chanKeep'));
  check('the deleted channel\u2019s real id is genuinely removed from epgAlertChannelIds too', !updated.epgAlertChannelIds.includes('chan3'));
  check('a DIFFERENT real channel\u2019s alert opt-in genuinely survives', updated.epgAlertChannelIds.includes('chanKeep'));
  check('the real report genuinely records this one user as updated', report.users.updated === 1);
}

// --- Test 5: a user with NO reference to the deleted channel at all is genuinely left untouched (no needless write) ---
{
  const kv = makeFakeKv();
  const source = makeSourceRecord('src4', 'Channel Four', 'chan4');
  await seedSource(kv, source);
  const user = await createUser(kv, { name: 'Bob', email: 'bob@example.test' });
  await updateUser(kv, user.id, { channelIds: ['chanUnrelated'] });

  const db = makeFakeD1({ programs: [], ad_load_daily: [], ad_load_hourly: [], ad_load_breaks: [], content_iab_tags: [], program_identities: [], monetization_daily: [], stream_sessions: [] });
  const { deleteSourceAndAllData } = await import('../src/models/sources.js');
  const report = await deleteSourceAndAllData({ EPGDOCTOR_USERS: kv, DB: db }, 'src4');
  check('a real user with genuinely no reference to the deleted channel is not counted as updated', report.users.updated === 0);
}

// --- Test 6: a real stale epg_runway_alert_state entry is genuinely cleaned up ---
{
  const kv = makeFakeKv();
  const source = makeSourceRecord('src5', 'Channel Five', 'chan5');
  await seedSource(kv, source);
  await kv.put('epg_runway_alert_state', JSON.stringify({ chan5: 'low', chanOther: 'ok' }));

  const db = makeFakeD1({ programs: [], ad_load_daily: [], ad_load_hourly: [], ad_load_breaks: [], content_iab_tags: [], program_identities: [], monetization_daily: [], stream_sessions: [] });
  const { deleteSourceAndAllData } = await import('../src/models/sources.js');
  await deleteSourceAndAllData({ EPGDOCTOR_USERS: kv, DB: db }, 'src5');

  const stateRaw = await kv.get('epg_runway_alert_state');
  const state = JSON.parse(stateRaw);
  check('the deleted channel\u2019s own real entry is genuinely gone from epg_runway_alert_state', !('chan5' in state));
  check('a DIFFERENT real channel\u2019s entry genuinely survives', state.chanOther === 'ok');
}

// --- Test 7: no D1 binding at all — the KV deletion still genuinely succeeds, D1 cleanup just skipped, no throw ---
{
  const kv = makeFakeKv();
  const source = makeSourceRecord('src6', 'Channel Six', 'chan6');
  await seedSource(kv, source);
  const { deleteSourceAndAllData } = await import('../src/models/sources.js');
  const report = await deleteSourceAndAllData({ EPGDOCTOR_USERS: kv }, 'src6'); // no DB at all
  check('with no real D1 binding, the deletion genuinely still succeeds rather than throwing', report !== null);
  const stillThere = await kv.get('source:src6');
  check('the real KV source record is genuinely still deleted even without D1', stillThere === null);
}

// --- Test 8: one real table failing (e.g. not yet migrated) must never abort the rest of the cleanup ---
{
  const kv = makeFakeKv();
  const source = makeSourceRecord('src7', 'Channel Seven', 'chan7');
  await seedSource(kv, source);
  const db = makeFakeD1({ programs: [{ channel_uuid: 'src7', channel_id: 'chan7' }], ad_load_daily: [], ad_load_hourly: [], ad_load_breaks: [], content_iab_tags: [], program_identities: [], monetization_daily: [], stream_sessions: [] });
  // Break ONE table's prepare() to genuinely simulate a real per-table failure (e.g. "no such table").
  const originalPrepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    if (sql.includes('ad_load_hourly')) throw new Error('no such table: ad_load_hourly');
    return originalPrepare(sql);
  };
  const { deleteSourceAndAllData } = await import('../src/models/sources.js');
  const report = await deleteSourceAndAllData({ EPGDOCTOR_USERS: kv, DB: db }, 'src7');
  check('the real broken table\u2019s own failure is reported explicitly, not silently swallowed', Boolean(report.tables.ad_load_hourly.error));
  check('a DIFFERENT real table (programs), unaffected by the break, genuinely still got cleaned up', db._tables.programs.length === 0);
  const stillThere = await kv.get('source:src7');
  check('the real source is still genuinely deleted overall, despite the one broken table', stillThere === null);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
