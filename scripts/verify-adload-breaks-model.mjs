// Direct test of models/adload.js's break-level functions
// (upsertAdLoadBreaks/getAdLoadBreaksRange/getAllAdLoadBreaks) — no
// existing test exercised the model layer directly (only through
// routes/adload.js with a fake D1 simulating the route's own SQL),
// so this fills a real gap while also covering break_name (the field
// just added to persist the real OKAST export's break template name
// alongside the already-existing avails_number).

import { upsertAdLoadBreaks, getAdLoadBreaksRange, getAllAdLoadBreaks } from '../src/models/adload.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeD1() {
  const rows = new Map(); // key: channel_id|break_start
  return {
    prepare(sql) {
      const isUpsert = /^\s*INSERT INTO ad_load_breaks/i.test(sql);
      const isRangeSelect = /^\s*SELECT date, break_start, break_duration_s, avails_number, break_name, stable_id, okast_break_id FROM ad_load_breaks WHERE channel_id = \? AND break_start >= \? AND break_start < \?/i.test(sql);
      const isAllSelect = /^\s*SELECT date, break_start, break_duration_s, avails_number, break_name, stable_id, okast_break_id FROM ad_load_breaks WHERE channel_id = \?\s*ORDER/i.test(sql);
      const stmt = {
        bind(...args) {
          return {
            async run() {
              if (isUpsert) {
                const [channelId, channelUuid, date, breakStart, breakDurationS, availsNumber, breakName, stableId, okastBreakId, importedAt] = args;
                const existing = rows.get(`${channelId}|${breakStart}`);
                rows.set(`${channelId}|${breakStart}`, {
                  channel_id: channelId, channel_uuid: channelUuid, date, break_start: breakStart, break_duration_s: breakDurationS,
                  avails_number: availsNumber, break_name: breakName,
                  stable_id: existing ? existing.stable_id : stableId, // COALESCE(ad_load_breaks.stable_id, excluded.stable_id) — real semantics
                  okast_break_id: okastBreakId ?? (existing ? existing.okast_break_id : null),
                  imported_at: importedAt,
                });
              }
              return { meta: { changes: 1 } };
            },
            async all() {
              if (isRangeSelect) {
                const [channelId, sinceIso, untilIso] = args;
                const results = [...rows.values()]
                  .filter((r) => r.channel_id === channelId && r.break_start >= sinceIso && r.break_start < untilIso)
                  .sort((a, b) => a.break_start.localeCompare(b.break_start))
                  .map(({ date, break_start, break_duration_s, avails_number, break_name, stable_id, okast_break_id }) => ({ date, break_start, break_duration_s, avails_number, break_name, stable_id, okast_break_id }));
                return { results };
              }
              if (isAllSelect) {
                const [channelId] = args;
                const results = [...rows.values()]
                  .filter((r) => r.channel_id === channelId)
                  .sort((a, b) => a.break_start.localeCompare(b.break_start))
                  .map(({ date, break_start, break_duration_s, avails_number, break_name, stable_id, okast_break_id }) => ({ date, break_start, break_duration_s, avails_number, break_name, stable_id, okast_break_id }));
                return { results };
              }
              return { results: [] };
            },
          };
        },
      };
      return stmt;
    },
    batch(stmts) {
      return Promise.all(stmts.map((s) => s.run()));
    },
    _rows: rows,
  };
}

// =======================================================================
// upsertAdLoadBreaks -> getAdLoadBreaksRange round-trip, real-format rows
// =======================================================================
{
  const db = makeFakeD1();
  const rows = [
    { date: '2026-08-01', break_start: '2026-08-01T02:17:02.000Z', break_duration_s: 64.8, avails_number: null, break_name: 'Ad break 1min' },
    { date: '2026-08-01', break_start: '2026-08-01T10:00:00.000Z', break_duration_s: 124.8, avails_number: null, break_name: 'Ad break - interprogrammes' },
  ];
  const result = await upsertAdLoadBreaks(db, { channelId: 'chan1', channelUuid: 'uuid-1', rows });
  check('upsert reports the real number of rows written', result.upserted === 2);

  const fetched = await getAdLoadBreaksRange(db, 'chan1', '2026-08-01T00:00:00.000Z', '2026-08-02T00:00:00.000Z');
  check('the range query returns both real rows back', fetched.length === 2);
  check('break_name round-trips exactly for the 1min break', fetched[0].break_name === 'Ad break 1min');
  check('break_name round-trips exactly for the interprogrammes break', fetched[1].break_name === 'Ad break - interprogrammes');
  check('avails_number round-trips as null for real-format rows, never silently coerced to 0 or a guessed number', fetched[0].avails_number === null && fetched[1].avails_number === null);
}

// =======================================================================
// Provisional-format rows (avails_number set, break_name null) still
// round-trip correctly too — the new column doesn't break the older shape
// =======================================================================
{
  const db = makeFakeD1();
  const rows = [
    { date: '2026-08-10', break_start: '2026-08-10T00:00:00.000Z', break_duration_s: 46, avails_number: 3, break_name: null },
  ];
  await upsertAdLoadBreaks(db, { channelId: 'chan2', channelUuid: null, rows });
  const fetched = await getAllAdLoadBreaks(db, 'chan2');
  check('a provisional-format row (real avails_number, no break_name) still round-trips correctly through the same upsert/get path', fetched.length === 1 && fetched[0].avails_number === 3 && fetched[0].break_name === null);
}

// =======================================================================
// Re-importing the same break_start upserts in place — break_name
// changing on a re-import (e.g. a corrected export) takes effect
// =======================================================================
{
  const db = makeFakeD1();
  await upsertAdLoadBreaks(db, { channelId: 'chan3', channelUuid: null, rows: [
    { date: '2026-08-01', break_start: '2026-08-01T02:17:02.000Z', break_duration_s: 64.8, avails_number: null, break_name: 'Ad break 1min' },
  ] });
  await upsertAdLoadBreaks(db, { channelId: 'chan3', channelUuid: null, rows: [
    { date: '2026-08-01', break_start: '2026-08-01T02:17:02.000Z', break_duration_s: 64.8, avails_number: null, break_name: 'Ad break - interprogrammes' },
  ] });
  const fetched = await getAllAdLoadBreaks(db, 'chan3');
  check('re-importing the same channel_id+break_start upserts in place (no duplicate row) and the corrected break_name wins', fetched.length === 1 && fetched[0].break_name === 'Ad break - interprogrammes');
}

// =======================================================================
// stable_id (migrations/0011) — assigned once on real INSERT, never
// regenerated by a later re-import of the same break_start. The
// concrete answer to the OKAST Ad Server V7 spec's own blocking
// question about break identity persistence.
// =======================================================================
{
  const db = makeFakeD1();
  await upsertAdLoadBreaks(db, { channelId: 'chan5', channelUuid: null, rows: [
    { date: '2026-08-25', break_start: '2026-08-25T10:00:00.000Z', break_duration_s: 60, avails_number: null, break_name: 'Ad break 1min' },
  ] });
  const firstFetch = await getAllAdLoadBreaks(db, 'chan5');
  const firstStableId = firstFetch[0].stable_id;
  check('a real stable_id is assigned on the very first import', typeof firstStableId === 'string' && firstStableId.length > 0);

  // Re-import the SAME break_start (unchanged position, just a
  // slightly corrected duration) — stable_id must be preserved
  // exactly, not regenerated.
  await upsertAdLoadBreaks(db, { channelId: 'chan5', channelUuid: null, rows: [
    { date: '2026-08-25', break_start: '2026-08-25T10:00:00.000Z', break_duration_s: 65, avails_number: null, break_name: 'Ad break 1min' },
  ] });
  const secondFetch = await getAllAdLoadBreaks(db, 'chan5');
  check('stable_id survives a re-import of the same break_start unchanged \u2014 the actual property the Ad Server contract needs', secondFetch[0].stable_id === firstStableId);
  check('the break_duration_s correction DID still apply (65, not the original 60) \u2014 stable_id staying fixed never blocks a real data correction', secondFetch[0].break_duration_s === 65);

  // A genuinely different break_start on the same channel gets its own, different stable_id.
  await upsertAdLoadBreaks(db, { channelId: 'chan5', channelUuid: null, rows: [
    { date: '2026-08-25', break_start: '2026-08-25T11:00:00.000Z', break_duration_s: 60, avails_number: null, break_name: 'Ad break 1min' },
  ] });
  const thirdFetch = await getAllAdLoadBreaks(db, 'chan5');
  const otherBreak = thirdFetch.find((r) => r.break_start === '2026-08-25T11:00:00.000Z');
  check('a genuinely different break_start gets its own distinct stable_id, never reusing an unrelated break\u2019s identity', otherBreak.stable_id !== firstStableId);
}

// =======================================================================
// okast_break_id (migrations/0011) — reserved for OKAST's own future
// persistent ID, not yet shipped in real exports as of 2026-08-25.
// Always updatable (unlike stable_id), so a row imported before OKAST
// ships this can still pick it up on a later re-import.
// =======================================================================
{
  const db = makeFakeD1();
  await upsertAdLoadBreaks(db, { channelId: 'chan6', channelUuid: null, rows: [
    { date: '2026-08-25', break_start: '2026-08-25T10:00:00.000Z', break_duration_s: 60, avails_number: null, break_name: 'Ad break 1min' },
  ] });
  const beforeOkastId = await getAllAdLoadBreaks(db, 'chan6');
  check('okast_break_id is null for every real row today \u2014 no real export carries it yet', beforeOkastId[0].okast_break_id === null);

  // Simulate a future re-import where the parser has started
  // populating okast_break_id from a real OKAST column.
  await upsertAdLoadBreaks(db, { channelId: 'chan6', channelUuid: null, rows: [
    { date: '2026-08-25', break_start: '2026-08-25T10:00:00.000Z', break_duration_s: 60, avails_number: null, break_name: 'Ad break 1min', okast_break_id: 'okast-break-xyz-789' },
  ] });
  const afterOkastId = await getAllAdLoadBreaks(db, 'chan6');
  check('okast_break_id is picked up as soon as a re-import genuinely provides one \u2014 unlike stable_id, this column IS meant to be updatable', afterOkastId[0].okast_break_id === 'okast-break-xyz-789');
  check('stable_id itself is untouched by okast_break_id finally arriving \u2014 the two identities coexist, they don\u2019t replace each other in storage', afterOkastId[0].stable_id === beforeOkastId[0].stable_id);
}

// =======================================================================
// Empty input
// =======================================================================
{
  const db = makeFakeD1();
  const result = await upsertAdLoadBreaks(db, { channelId: 'chan4', channelUuid: null, rows: [] });
  check('upserting an empty row list is a clean no-op, not a throw', result.upserted === 0);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
