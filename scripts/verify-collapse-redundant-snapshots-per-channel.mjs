// Direct test for collapseRedundantProgramSnapshotsForChannel
// (models/programs.js), added 2026-09-25 alongside the one-off
// production cleanup — Cédric: "il faut dedoublonner et netoyer la
// base des doublons, c'est ingerable". This is the "dedoublonner"
// half: called after every check (routes/doctor.js) so the table
// doesn't silently re-accumulate the same redundancy the one-off
// cleanup just removed from production (5 966 404 -> 96 213 rows).
//
// Runs the REAL SQL string against a REAL SQLite engine (node:sqlite,
// built into Node 22+) rather than a hand-rolled JS reimplementation
// of its semantics — this codebase has an explicit, documented
// precedent (verify-programs-identity-dedup.mjs's own header, citing
// "Cédric, 2026-09-18, real fourth incident on this exact function")
// for why a semantics-faithful re-implementation is itself a source
// of real bugs: it can drift from what the actual SQL actually does.
// A thin adapter below makes node:sqlite's API look like the
// db.prepare(sql).bind(...).run() shape the D1 binding exposes, so
// the function under test runs completely unmodified.

import { DatabaseSync } from 'node:sqlite';
import { collapseRedundantProgramSnapshotsForChannel, collapseRedundantProgramSnapshots } from '../src/models/programs.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeD1Adapter(sqliteDb) {
  return {
    prepare(sql) {
      const stmt = sqliteDb.prepare(sql);
      return {
        bind(...params) {
          return {
            run() {
              const info = stmt.run(...params);
              return { meta: { changes: info.changes } };
            },
            all() {
              const results = stmt.all(...params);
              return { results };
            },
          };
        },
      };
    },
  };
}

function setup() {
  const sqliteDb = new DatabaseSync(':memory:');
  sqliteDb.exec(`
    CREATE TABLE programs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id TEXT,
      program_id TEXT,
      start_at TEXT,
      end_at TEXT,
      title TEXT,
      checked_at TEXT
    );
  `);
  return sqliteDb;
}

function insertRow(sqliteDb, { channelId, programId, startAt, endAt, title, checkedAt }) {
  sqliteDb
    .prepare('INSERT INTO programs (channel_id, program_id, start_at, end_at, title, checked_at) VALUES (?,?,?,?,?,?)')
    .run(channelId, programId, startAt, endAt, title, checkedAt);
}

function rowsFor(sqliteDb, channelId) {
  return sqliteDb.prepare('SELECT * FROM programs WHERE channel_id = ? ORDER BY id').all(channelId);
}

// =======================================================================
// Core case: three checks of the same real occurrence (same program_id)
// for one channel — only the freshest checked_at row should survive.
// =======================================================================
{
  const sqliteDb = setup();
  insertRow(sqliteDb, { channelId: 'CH1', programId: 'p1', startAt: '2026-09-25T10:00:00Z', endAt: '2026-09-25T11:00:00Z', title: 'Show A', checkedAt: '2026-09-25T08:00:00Z' });
  insertRow(sqliteDb, { channelId: 'CH1', programId: 'p1', startAt: '2026-09-25T10:00:00Z', endAt: '2026-09-25T11:00:00Z', title: 'Show A', checkedAt: '2026-09-25T09:00:00Z' });
  insertRow(sqliteDb, { channelId: 'CH1', programId: 'p1', startAt: '2026-09-25T10:00:00Z', endAt: '2026-09-25T11:00:00Z', title: 'Show A', checkedAt: '2026-09-25T10:00:00Z' });

  const result = await collapseRedundantProgramSnapshotsForChannel(makeD1Adapter(sqliteDb), 'CH1');
  check('reports exactly 2 rows deleted', result.deleted === 2);

  const remaining = rowsFor(sqliteDb, 'CH1');
  check('exactly 1 row survives', remaining.length === 1);
  check('the SURVIVING row is the one with the freshest checked_at, not an arbitrary one', remaining[0].checked_at === '2026-09-25T10:00:00Z');
}

// =======================================================================
// Distinct real occurrences (different program_id) must never be
// collapsed into each other — this is the core correctness invariant.
// =======================================================================
{
  const sqliteDb = setup();
  insertRow(sqliteDb, { channelId: 'CH1', programId: 'p1', startAt: '2026-09-25T10:00:00Z', endAt: '2026-09-25T11:00:00Z', title: 'Show A', checkedAt: '2026-09-25T08:00:00Z' });
  insertRow(sqliteDb, { channelId: 'CH1', programId: 'p2', startAt: '2026-09-25T11:00:00Z', endAt: '2026-09-25T12:00:00Z', title: 'Show B', checkedAt: '2026-09-25T08:00:00Z' });

  const result = await collapseRedundantProgramSnapshotsForChannel(makeD1Adapter(sqliteDb), 'CH1');
  check('two genuinely distinct real occurrences -> nothing deleted', result.deleted === 0);
  check('both rows survive', rowsFor(sqliteDb, 'CH1').length === 2);
}

// =======================================================================
// Rows with no resolved identity (program_id IS NULL) must be left
// completely untouched — this function is not the tool for those (see
// its own comment; the one-off historical cleanup handled that
// separately, scoped by (channel_id, start_at, end_at) instead).
// =======================================================================
{
  const sqliteDb = setup();
  insertRow(sqliteDb, { channelId: 'CH1', programId: null, startAt: '2026-09-25T10:00:00Z', endAt: '2026-09-25T11:00:00Z', title: 'Unresolved', checkedAt: '2026-09-25T08:00:00Z' });
  insertRow(sqliteDb, { channelId: 'CH1', programId: null, startAt: '2026-09-25T10:00:00Z', endAt: '2026-09-25T11:00:00Z', title: 'Unresolved', checkedAt: '2026-09-25T09:00:00Z' });

  const result = await collapseRedundantProgramSnapshotsForChannel(makeD1Adapter(sqliteDb), 'CH1');
  check('program_id IS NULL rows with an identical slot ARE collapsed since 1.9.83 (slot-level pass, keeps the newest)', result.deleted === 1);
  check('one unresolved row left for that slot', rowsFor(sqliteDb, 'CH1').length === 1);
}

// =======================================================================
// Channel isolation — a duplicate group belonging to a DIFFERENT
// channel must never be touched when cleaning up the channel that was
// just checked (this runs after every single check, one channel at a
// time — it must never reach across channels).
// =======================================================================
{
  const sqliteDb = setup();
  insertRow(sqliteDb, { channelId: 'CH1', programId: 'shared-id-collision', startAt: '2026-09-25T10:00:00Z', endAt: '2026-09-25T11:00:00Z', title: 'A', checkedAt: '2026-09-25T08:00:00Z' });
  insertRow(sqliteDb, { channelId: 'CH1', programId: 'shared-id-collision', startAt: '2026-09-25T10:00:00Z', endAt: '2026-09-25T11:00:00Z', title: 'A', checkedAt: '2026-09-25T09:00:00Z' });
  insertRow(sqliteDb, { channelId: 'CH2', programId: 'other-id', startAt: '2026-09-25T10:00:00Z', endAt: '2026-09-25T11:00:00Z', title: 'B', checkedAt: '2026-09-25T08:00:00Z' });
  insertRow(sqliteDb, { channelId: 'CH2', programId: 'other-id', startAt: '2026-09-25T10:00:00Z', endAt: '2026-09-25T11:00:00Z', title: 'B', checkedAt: '2026-09-25T09:00:00Z' });

  const result = await collapseRedundantProgramSnapshotsForChannel(makeD1Adapter(sqliteDb), 'CH1');
  check('only CH1 rows deleted', result.deleted === 1);
  check('CH1 collapsed to 1 row', rowsFor(sqliteDb, 'CH1').length === 1);
  check('CH2’s own duplicate is completely untouched by a CH1 cleanup call', rowsFor(sqliteDb, 'CH2').length === 2);
}

// =======================================================================
// Idempotency — safe to call repeatedly (every check calls this),
// a table already collapsed must report 0 and change nothing further.
// =======================================================================
{
  const sqliteDb = setup();
  insertRow(sqliteDb, { channelId: 'CH1', programId: 'p1', startAt: '2026-09-25T10:00:00Z', endAt: '2026-09-25T11:00:00Z', title: 'Show A', checkedAt: '2026-09-25T08:00:00Z' });

  const first = await collapseRedundantProgramSnapshotsForChannel(makeD1Adapter(sqliteDb), 'CH1');
  const second = await collapseRedundantProgramSnapshotsForChannel(makeD1Adapter(sqliteDb), 'CH1');
  check('nothing to delete the first time (single row, no duplicate)', first.deleted === 0);
  check('idempotent — calling again deletes nothing further', second.deleted === 0);
  check('the row is still there', rowsFor(sqliteDb, 'CH1').length === 1);
}

// =======================================================================
// Tie-break on identical checked_at — must match
// collapseRedundantProgramSnapshots' own real tie-break rule (ORDER BY
// checked_at DESC, id ASC), i.e. keep the LOWEST id among ties, not an
// arbitrary one — real callers rely on this being deterministic.
// =======================================================================
{
  const sqliteDb = setup();
  insertRow(sqliteDb, { channelId: 'CH1', programId: 'p1', startAt: '2026-09-25T10:00:00Z', endAt: '2026-09-25T11:00:00Z', title: 'Show A', checkedAt: '2026-09-25T08:00:00Z' });
  insertRow(sqliteDb, { channelId: 'CH1', programId: 'p1', startAt: '2026-09-25T10:00:00Z', endAt: '2026-09-25T11:00:00Z', title: 'Show A', checkedAt: '2026-09-25T08:00:00Z' });

  await collapseRedundantProgramSnapshotsForChannel(makeD1Adapter(sqliteDb), 'CH1');
  const remaining = rowsFor(sqliteDb, 'CH1');
  check('a tie on checked_at keeps the lowest id (first inserted), not an arbitrary survivor', remaining.length === 1 && remaining[0].id === 1);
}

// =======================================================================
// No channelId -> a clean no-op, not a throw (real call sites can hit
// this — an ad-hoc pasted-content check has no channelId at all).
// =======================================================================
{
  const sqliteDb = setup();
  const result = await collapseRedundantProgramSnapshotsForChannel(makeD1Adapter(sqliteDb), null);
  check('no channelId -> { deleted: 0 }, no throw', result.deleted === 0);
}

// =======================================================================
// 2026-10-08 — chaîne en boucle (Voyages & Saveurs, Radio Times) : les
// rediffusions d'un même contenu partagent UN program_id (match_key =
// assetID). Elles ne doivent JAMAIS être fusionnées ; seules les
// versions d'une même diffusion (plages qui se chevauchent) le sont.
// =======================================================================
{
  const sqliteDb = setup();
  const T = (hhmm, day = '07') => `2026-10-${day}T${hhmm}:00.000Z`;
  // même contenu (même program_id) diffusé 4 fois dans la journée, vu à 2 contrôles
  for (const [chk, base] of [['2026-10-07T04:03:00Z', 0], ['2026-10-08T04:03:00Z', 0]]) {
    for (const [s0, e0] of [['00:59', '02:00'], ['07:17', '08:18'], ['13:06', '14:07'], ['18:53', '19:54']]) {
      insertRow(sqliteDb, { channelId: 'CH1', programId: 'LOOP', startAt: T(s0), endAt: T(e0), title: 'Val-de-Loire', checkedAt: chk });
    }
  }
  const result = await collapseRedundantProgramSnapshotsForChannel(makeD1Adapter(sqliteDb), 'CH1');
  const left = rowsFor(sqliteDb, 'CH1');
  check('loop: 8 rows (4 airings x 2 checks) -> the 4 older snapshots deleted', result.deleted === 4);
  check('loop: all 4 distinct airings survive', left.length === 4 && new Set(left.map((r) => r.start_at)).size === 4);
  check('loop: every survivor is the freshest snapshot', left.every((r) => r.checked_at === '2026-10-08T04:03:00Z'));
}
{
  // correction d'horaire d'une même diffusion (décalage de 5 min, plages qui se chevauchent) : fusion
  const sqliteDb = setup();
  insertRow(sqliteDb, { channelId: 'CH1', programId: 'P', startAt: '2026-10-07T10:00:00.000Z', endAt: '2026-10-07T11:00:00.000Z', title: 'X', checkedAt: '2026-10-06T04:00:00Z' });
  insertRow(sqliteDb, { channelId: 'CH1', programId: 'P', startAt: '2026-10-07T10:05:00.000Z', endAt: '2026-10-07T11:05:00.000Z', title: 'X', checkedAt: '2026-10-07T04:00:00Z' });
  const result = await collapseRedundantProgramSnapshotsForChannel(makeD1Adapter(sqliteDb), 'CH1');
  check('schedule correction (overlapping ranges, same program_id): old version deleted', result.deleted === 1 && rowsFor(sqliteDb, 'CH1')[0].start_at === '2026-10-07T10:05:00.000Z');
}
{
  // version « tout-table » : mêmes garanties + pagination par curseur
  const sqliteDb = setup();
  for (const chk of ['2026-10-07T04:03:00Z', '2026-10-08T04:03:00Z']) {
    for (const [s0, e0] of [['00:59', '02:00'], ['07:17', '08:18'], ['13:06', '14:07']]) {
      insertRow(sqliteDb, { channelId: 'CH1', programId: 'LOOP', startAt: `2026-10-07T${s0}:00.000Z`, endAt: `2026-10-07T${e0}:00.000Z`, title: 'A', checkedAt: chk });
    }
  }
  const raw = makeD1Adapter(sqliteDb);
  const d1 = {
    prepare: raw.prepare,
    batch(stmts) { return stmts.map((s) => s.run()); },
  };
  const result = await collapseRedundantProgramSnapshots(d1);
  check('whole-table collapse: 3 older snapshots deleted, 3 airings kept', result.deleted === 3 && rowsFor(sqliteDb, 'CH1').length === 3);
  const again = await collapseRedundantProgramSnapshots(d1);
  check('whole-table collapse is idempotent and terminates even though program_id stays duplicated', again.deleted === 0);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
