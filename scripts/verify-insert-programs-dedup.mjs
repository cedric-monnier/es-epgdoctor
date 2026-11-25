// Cédric, 2026-09-07, real production evidence pasted in full
// (Canal 32's own /channel-history response): dozens of exact
// duplicate entries for the same real program (identical
// title/start/end), all sharing one real checked_at — the real cause
// behind the Frise's own 500-row limit and the weekly density view's
// own 5000-row limit both getting exhausted well before the real end
// of the requested window, while "EPG disponible jusqu'au"
// (getLatestEpgDate, an unfiltered MAX(end_at)) never hit either
// limit, hence the real disagreement Cédric noticed.

import { insertPrograms, queryProgramsInRange, deleteDuplicatePrograms, diagnoseDuplicatePrograms, collapseRedundantProgramSnapshots, collapseDuplicateIdentitySlots, diagnoseChannelIdentityCoverage } from '../src/models/programs.js';
import { readFileSync } from 'fs';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// A real, minimal in-memory fake D1 that genuinely stores rows (not
// just counts calls) — needed here specifically to confirm the real
// row COUNT after insertion, and to let queryProgramsInRange's own
// real SQL run against real accumulated data.
function makeFakeD1() {
  const rows = [];
  return {
    rows,
    prepare(sql) {
      const isInsert = /INSERT INTO programs/i.test(sql);
      // Cédric, 2026-09-17: real second production incident, same
      // day as the duplicate-blocks fix this whole file is about —
      // the real query's own internal shape changed (correlated
      // sub-query \u2192 ROW_NUMBER(), after the correlated version was
      // confirmed to take over 300 real seconds at realistic real
      // volume) but its own real SELECT column list didn't \u2014 this
      // detector now keys on that instead of the real table alias
      // ("FROM programs p"), which no longer exists in the real
      // query at all.
      const isProgramsSelect = /SELECT title, subtitle, description, category/i.test(sql);
      const isIdentitySelect = isProgramsSelect && /program_id IS NOT NULL/i.test(sql);
      return {
        bind(...args) {
          return {
            async run() {
              if (isInsert) {
                const [channelId, channelUuid, channelName, provider, format, sourceUrl, uid, idScheme, title, subtitle, description, category, startAt, endAt, durationSeconds, imageUrl, language, checkedAt, hasError] = args;
                rows.push({ channel_id: channelId, title, start_at: startAt, end_at: endAt, category, checked_at: checkedAt, program_id: null });
              }
              return { meta: { changes: 1 } };
            },
            async all() {
              if (!isProgramsSelect) return { results: [] };
              // Real bySlotStmt-equivalent behavior (program_id IS NULL path — every row created above has none): group by (channel_id, start_at, end_at), keep only rows matching the real max checked_at per group.
              if (isIdentitySelect) return { results: [] };
              const groups = new Map();
              for (const r of rows) {
                const key = r.channel_id + '|' + r.start_at + '|' + r.end_at;
                const cur = groups.get(key);
                if (!cur || r.checked_at > cur) groups.set(key, r.checked_at);
              }
              const results = rows.filter((r) => {
                const key = r.channel_id + '|' + r.start_at + '|' + r.end_at;
                return groups.get(key) === r.checked_at;
              });
              return { results };
            },
          };
        },
      };
    },
    async batch(statements) {
      const out = [];
      for (const s of statements) out.push(await s.run());
      return out;
    },
  };
}

// --- Test 1: the real exact bug scenario — 50 exact duplicates in one real check's own programs array ---
{
  const db = makeFakeD1();
  const duplicated = Array.from({ length: 50 }, () => ({
    title: 'Le Grand JT des Territoires',
    start: '2026-09-07T16:00:00.000Z',
    end: '2026-09-07T16:30:00.000Z',
    category: ['actu'],
  }));

  const result = await insertPrograms(db, { programs: duplicated, channelId: 'canal32', checkedAt: '2026-09-07T18:00:00.000Z' });
  check('50 real exact duplicates genuinely collapse to a single real inserted row', result.inserted === 1);
  check('the real report genuinely counts 49 duplicates skipped, not silently dropped without a trace', result.duplicatesSkipped === 49);
  check('exactly one real row genuinely lands in D1, not 50', db.rows.length === 1);
}

// --- Test 2: Cédric, 2026-09-07: "base la déduplication sur les horaires seuls" — a genuinely different title at the exact same slot is now treated as the same real duplicate (a real broadcast slot's title can genuinely vary between checks, e.g. title/subtitle swapped — confirmed directly in Canal 32's own real feed); only a genuinely different start/end is treated as a real distinct program ---
{
  const db = makeFakeD1();
  const sameSlotDifferentTitle = [
    { title: 'Show A', start: '2026-09-07T16:00:00.000Z', end: '2026-09-07T16:30:00.000Z', category: [] },
    { title: 'Show B', start: '2026-09-07T16:00:00.000Z', end: '2026-09-07T16:30:00.000Z', category: [] }, // same exact slot, different title — now genuinely treated as the same real duplicate
    { title: 'Show A', start: '2026-09-07T17:00:00.000Z', end: '2026-09-07T17:30:00.000Z', category: [] }, // genuinely different slot — a real distinct program
  ];
  const result = await insertPrograms(db, { programs: sameSlotDifferentTitle, channelId: 'canal32', checkedAt: '2026-09-07T18:00:00.000Z' });
  check('a genuinely different title at the exact same slot now collapses as a real duplicate, only the genuinely distinct slot survives', result.inserted === 2 && result.duplicatesSkipped === 1);
}

// --- Test 3: the real end-to-end fix — the Frise/weekly-view truncation this whole bug caused is genuinely gone now ---
{
  const db = makeFakeD1();
  // Simulates the real shape of Cédric's own pasted evidence: a real
  // channel whose feed genuinely reports each program dozens of times
  // per single check.
  const oneChecksWorthOfPrograms = [];
  for (let hour = 16; hour < 20; hour++) {
    for (let rep = 0; rep < 50; rep++) {
      oneChecksWorthOfPrograms.push({
        title: 'Programme ' + hour + 'h',
        start: `2026-09-07T${String(hour).padStart(2, '0')}:00:00.000Z`,
        end: `2026-09-07T${String(hour).padStart(2, '0')}:30:00.000Z`,
        category: [],
      });
    }
  }
  await insertPrograms(db, { programs: oneChecksWorthOfPrograms, channelId: 'canal32', checkedAt: '2026-09-07T20:00:00.000Z' });

  // Before this fix, a real 500-row Frise limit would have been
  // entirely consumed by hour 16's own 50 duplicates alone (times
  // several real hours) long before genuinely reaching hour 19 —
  // confirmed: only 4 real distinct programs now exist for this whole
  // real window, nowhere near exhausting even the smallest real limit.
  const queried = await queryProgramsInRange(db, { channelId: 'canal32', sinceIso: '2026-09-07T16:00:00.000Z', untilIso: '2026-09-07T20:00:00.000Z', limit: 500 });
  check('the real Frise window genuinely resolves to exactly the 4 real distinct programs, not truncated by duplicate noise', queried.length === 4);
  check('every real hour from 16h through 19h genuinely has its own real program present', ['16h', '17h', '18h', '19h'].every((h) => queried.some((p) => p.title === 'Programme ' + h)));
}

// =======================================================================
// deleteDuplicatePrograms — Cédric, 2026-09-07: "aucun changement"
// après avoir recliqué Actualiser sur Canal 32 — confirmed insertPrograms'
// own dedup-at-insert fix (1.9.34) genuinely cannot touch rows already
// sitting in D1 from before it existed, and a live feed generally
// never re-reports a time slot already in the past, so those old
// duplicate rows are never naturally superseded. A real, minimal fake
// D1 here that genuinely simulates this exact real SQL shape (GROUP
// BY + MIN(id) + NOT IN), since the simpler fake used above can't run
// real SQL — rather than reaching for an experimental real SQLite
// dependency for a permanent regression test.
// =======================================================================
function makeFakeD1ForCleanup(initialRows) {
  // initialRows: array of { id, channel_id, title, start_at, end_at, checked_at }
  let rows = [...initialRows];
  return {
    get rows() { return rows; },
    prepare(sql) {
      const isCandidatesSelect = /SELECT channel_id, start_at, end_at, checked_at FROM programs/i.test(sql);
      const isSingleDelete = /^\s*DELETE FROM programs\s+WHERE channel_id = \?/i.test(sql);
      if (isCandidatesSelect) {
        return {
          bind(limit) {
            return {
              async all() {
                const counts = new Map();
                for (const r of rows) {
                  const key = [r.channel_id, r.start_at, r.end_at, r.checked_at].join('\u0000');
                  counts.set(key, (counts.get(key) || 0) + 1);
                }
                const results = [...counts.entries()]
                  .filter(([, count]) => count > 1)
                  .sort((a, b) => (a[0] < b[0] ? -1 : 1))
                  .slice(0, limit)
                  .map(([key]) => {
                    const [channel_id, start_at, end_at, checked_at] = key.split('\u0000');
                    return { channel_id, start_at, end_at, checked_at };
                  });
                return { results };
              },
            };
          },
        };
      }
      if (isSingleDelete) {
        return {
          bind(channelId, startAt, endAt, checkedAt) {
            return {
              async run() {
                const forThisGroup = rows.filter((r) => r.channel_id === channelId && r.start_at === startAt && r.end_at === endAt && r.checked_at === checkedAt);
                if (forThisGroup.length <= 1) return { meta: { changes: 0 } };
                const minId = Math.min(...forThisGroup.map((r) => r.id));
                const before = rows.length;
                rows = rows.filter((r) => !(r.channel_id === channelId && r.start_at === startAt && r.end_at === endAt && r.checked_at === checkedAt) || r.id === minId);
                return { meta: { changes: before - rows.length } };
              },
            };
          },
        };
      }
      return { async run() { return { meta: { changes: 0 } }; } };
    },
    async batch(stmts) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
}

// --- Test 4: real existing duplicate rows already in D1 (simulating exactly what a pre-1.9.34 buggy insert already wrote) get genuinely cleaned up ---
{
  const initialRows = [
    { id: 1, channel_id: 'canal32', title: 'Le Grand JT des Territoires', start_at: '2026-09-07T16:00:00.000Z', end_at: '2026-09-07T16:30:00.000Z', checked_at: '2026-09-05T10:00:00.000Z' },
    { id: 2, channel_id: 'canal32', title: 'Le Grand JT des Territoires', start_at: '2026-09-07T16:00:00.000Z', end_at: '2026-09-07T16:30:00.000Z', checked_at: '2026-09-05T10:00:00.000Z' },
    { id: 3, channel_id: 'canal32', title: 'Le Grand JT des Territoires', start_at: '2026-09-07T16:00:00.000Z', end_at: '2026-09-07T16:30:00.000Z', checked_at: '2026-09-05T10:00:00.000Z' },
    { id: 4, channel_id: 'canal32', title: 'Un dernier regard', start_at: '2026-09-07T17:50:00.000Z', end_at: '2026-09-07T17:52:00.000Z', checked_at: '2026-09-05T10:00:00.000Z' }, // genuinely distinct, must survive
  ];
  const db = makeFakeD1ForCleanup(initialRows);
  const result = await deleteDuplicatePrograms(db);
  check('the real cleanup genuinely reports 2 deleted (3 duplicates -> 1 kept)', result.deleted === 2);
  check('exactly 2 real rows genuinely survive: one JT, one dernier regard', db.rows.length === 2);
  check('the real genuinely distinct row (different title) was never touched', db.rows.some((r) => r.id === 4));
}

// --- Test 5: running the cleanup a second time (no duplicates left) is genuinely idempotent — 0 deleted, never throws ---
{
  const db = makeFakeD1ForCleanup([
    { id: 1, channel_id: 'canal32', title: 'Show A', start_at: '2026-09-07T16:00:00.000Z', end_at: '2026-09-07T16:30:00.000Z', checked_at: '2026-09-05T10:00:00.000Z' },
    { id: 2, channel_id: 'canal32', title: 'Show B', start_at: '2026-09-07T17:00:00.000Z', end_at: '2026-09-07T17:30:00.000Z', checked_at: '2026-09-05T10:00:00.000Z' },
  ]);
  const result = await deleteDuplicatePrograms(db);
  check('a real table with genuinely no duplicates left reports 0 deleted, not an error', result.deleted === 0);
  check('every real genuinely distinct row survives untouched', db.rows.length === 2);
}

// --- Test 6: genuinely global — spans multiple real channels in one single cleanup pass, not scoped to just one ---
{
  const db = makeFakeD1ForCleanup([
    { id: 1, channel_id: 'canal32', title: 'Show A', start_at: '2026-09-07T16:00:00.000Z', end_at: '2026-09-07T16:30:00.000Z', checked_at: '2026-09-05T10:00:00.000Z' },
    { id: 2, channel_id: 'canal32', title: 'Show A', start_at: '2026-09-07T16:00:00.000Z', end_at: '2026-09-07T16:30:00.000Z', checked_at: '2026-09-05T10:00:00.000Z' },
    { id: 3, channel_id: 'ardivision', title: 'Show X', start_at: '2026-09-07T18:00:00.000Z', end_at: '2026-09-07T18:30:00.000Z', checked_at: '2026-09-05T10:00:00.000Z' },
    { id: 4, channel_id: 'ardivision', title: 'Show X', start_at: '2026-09-07T18:00:00.000Z', end_at: '2026-09-07T18:30:00.000Z', checked_at: '2026-09-05T10:00:00.000Z' },
  ]);
  const result = await deleteDuplicatePrograms(db);
  check('a real cleanup pass genuinely cleans up duplicates across multiple real channels at once, per Cédric\u2019s own explicit "toutes les cha\u00eenes d\u2019un coup"', result.deleted === 2 && db.rows.length === 2);
}

// --- Test 7: the real /admin/cleanup-duplicate-programs route is genuinely master-gated in index.js, same convention as /admin/db-stats right above it ---
{
  const indexSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  check('the real route is genuinely wired in index.js', indexSrc.includes("'/admin/cleanup-duplicate-programs'"));
  check('the real global admin guard genuinely covers it -- centralized in 1.9.47, not pasted per-route', /pathname\.startsWith\('\/admin\/'\)\s*&&\s*!auth\.isMaster/.test(indexSrc));
}

// =======================================================================
// diagnoseDuplicatePrograms — Cédric, 2026-09-07: "tjrs deleted 0" even
// after dropping title from the cleanup's own grouping key. A real,
// read-only diagnostic confirming precisely why: rows sharing the
// same (channel_id, start_at, end_at) but genuinely DIFFERENT
// checked_at values are real separate checks over time, never
// duplicates deleteDuplicatePrograms was ever designed to target
// (checked_at deliberately stays in its own grouping key).
// =======================================================================
function makeFakeD1ForDiagnosis(rows) {
  return {
    prepare(sql) {
      const hasWhereChannelId = /WHERE channel_id = \?/i.test(sql);
      return {
        bind: (...args) => {
          const [channelId, limit] = hasWhereChannelId ? args : [null, args[0]];
          return {
            async all() {
              const scoped = channelId ? rows.filter((r) => r.channel_id === channelId) : rows;
              const groups = new Map();
              for (const r of scoped) {
                const key = [r.channel_id, r.start_at, r.end_at].join('\u0000');
                if (!groups.has(key)) groups.set(key, []);
                groups.get(key).push(r);
              }
              const results = [...groups.entries()]
                .filter(([, g]) => g.length > 1)
                .map(([key, g]) => {
                  const [channel_id, start_at, end_at] = key.split('\u0000');
                  return {
                    channel_id, start_at, end_at,
                    row_count: g.length,
                    distinct_checked_at: new Set(g.map((r) => r.checked_at)).size,
                    distinct_program_ids: new Set(g.map((r) => r.program_id)).size,
                  };
                })
                .sort((a, b) => b.row_count - a.row_count)
                .slice(0, limit);
              return { results };
            },
          };
        },
      };
    },
  };
}

// --- Test 8: the real exact bug scenario — same schedule, DIFFERENT checked_at and program_id per row (separate real checks over time, not one batch) ---
{
  const rows = Array.from({ length: 50 }, (_, i) => ({
    channel_id: 'canal32', start_at: '2026-09-07T16:00:00.000Z', end_at: '2026-09-07T16:30:00.000Z',
    checked_at: new Date(Date.parse('2026-09-05T10:00:00.000Z') + i * 3600000).toISOString(),
    program_id: 'identity-' + i, // each got its OWN distinct identity — the real bug already fixed in 1.9.36, but pre-existing rows never get retroactively merged
  }));
  const db = makeFakeD1ForDiagnosis(rows);
  const result = await diagnoseDuplicatePrograms(db);
  check('the real diagnostic genuinely surfaces this group', result.groups.length === 1);
  check('row_count genuinely reflects all 50 real rows', result.groups[0].row_count === 50);
  check('distinct_checked_at genuinely shows 50 -- confirms these are real separate checks over time, exactly why deleteDuplicatePrograms (checked_at in its own key) could never touch them', result.groups[0].distinct_checked_at === 50);
  check('distinct_program_ids genuinely shows 50 too -- confirms the pre-1.9.36 identity bug already assigned each one its own distinct identity', result.groups[0].distinct_program_ids === 50);
}

// --- Test 9: a genuinely healthy table (no duplicate groups at all) reports zero groups, not an error ---
{
  const rows = [
    { channel_id: 'canal32', start_at: '2026-09-07T16:00:00.000Z', end_at: '2026-09-07T16:30:00.000Z', checked_at: '2026-09-07T18:00:00.000Z', program_id: 'a' },
    { channel_id: 'canal32', start_at: '2026-09-07T17:00:00.000Z', end_at: '2026-09-07T17:30:00.000Z', checked_at: '2026-09-07T18:00:00.000Z', program_id: 'b' },
  ];
  const db = makeFakeD1ForDiagnosis(rows);
  const result = await diagnoseDuplicatePrograms(db);
  check('a real genuinely healthy table reports zero duplicate groups', result.groups.length === 0);
}

// --- Test 9b: Cédric, 2026-09-08, real code-analysis finding — the original GROUP BY ran unbounded across the entire real table; a real optional channelId now narrows it directly, same real precedent as diagnoseChannelIdentityCoverage ---
{
  const rows = [
    { channel_id: 'canal32', start_at: '2026-09-07T16:00:00.000Z', end_at: '2026-09-07T16:30:00.000Z', checked_at: '2026-09-07T18:00:00.000Z', program_id: 'a' },
    { channel_id: 'canal32', start_at: '2026-09-07T16:00:00.000Z', end_at: '2026-09-07T16:30:00.000Z', checked_at: '2026-09-07T19:00:00.000Z', program_id: 'b' },
    { channel_id: 'ina70', start_at: '2026-09-07T20:00:00.000Z', end_at: '2026-09-07T20:30:00.000Z', checked_at: '2026-09-07T21:00:00.000Z', program_id: 'c' },
    { channel_id: 'ina70', start_at: '2026-09-07T20:00:00.000Z', end_at: '2026-09-07T20:30:00.000Z', checked_at: '2026-09-07T22:00:00.000Z', program_id: 'd' },
  ];
  const db = makeFakeD1ForDiagnosis(rows);
  const resultScoped = await diagnoseDuplicatePrograms(db, 20, 'canal32');
  check('a real channelId genuinely scopes the diagnostic to just that channel\u2019s own duplicate groups', resultScoped.groups.length === 1 && resultScoped.groups[0].channel_id === 'canal32');
  const resultUnscoped = await diagnoseDuplicatePrograms(db, 20, null);
  check('genuinely omitting channelId still surfaces every real channel\u2019s own duplicate groups, unchanged behavior', resultUnscoped.groups.length === 2);
}

// --- Test 10: the real /admin/diagnose-duplicate-programs route is genuinely master-gated too ---
{
  const indexSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  check('the real diagnostic route is genuinely wired in index.js', indexSrc.includes("'/admin/diagnose-duplicate-programs'"));
}

// =======================================================================
// collapseRedundantProgramSnapshots — Cédric, 2026-09-08, real
// production evidence (channel "Ina 70"): 133 real rows sharing the
// exact same slot, but genuinely only ONE distinct program_id among
// them — the identity system already correctly recognized every
// single check as the same real program; the real cost was purely
// physical row count, never a wrong result. Deliberately safe: only
// removes rows that byIdentityStmt's own real read logic was already
// ignoring.
// =======================================================================
function makeFakeD1ForCollapse(initialRows) {
  let rows = [...initialRows];
  return {
    get rows() { return rows; },
    prepare(sql) {
      const isCandidatesSelect = /SELECT program_id FROM programs/i.test(sql);
      const isSingleDelete = /^\s*DELETE FROM programs\s+WHERE program_id = \?/i.test(sql);
      if (isCandidatesSelect) {
        return {
          bind(cursor, limit) {
            return {
              async all() {
                const counts = new Map();
                for (const r of rows) {
                  if (r.program_id == null || !(r.program_id > cursor)) continue;
                  counts.set(r.program_id, (counts.get(r.program_id) || 0) + 1);
                }
                const results = [...counts.entries()]
                  .filter(([, count]) => count > 1)
                  .sort((a, b) => (a[0] < b[0] ? -1 : 1))
                  .slice(0, limit)
                  .map(([program_id]) => ({ program_id }));
                return { results };
              },
            };
          },
        };
      }
      if (isSingleDelete) {
        return {
          bind(programId) {
            return {
              async run() {
                // 2026-10-08 : même sémantique que le SQL réel — une ligne n'est
                // supprimée que si une ligne PLUS FRAÎCHE du même program_id
                // chevauche sa plage horaire (même diffusion).
                const before = rows.length;
                const fresher = (p2, r) => p2.checked_at > r.checked_at || (p2.checked_at === r.checked_at && p2.id < r.id);
                const overlaps = (p2, r) => p2.start_at < r.end_at && p2.end_at > r.start_at;
                const doomed = new Set(
                  rows
                    .filter((r) => r.program_id === programId && r.start_at && r.end_at)
                    .filter((r) => rows.some((p2) => p2.program_id === programId && p2.id !== r.id && p2.start_at && p2.end_at && overlaps(p2, r) && fresher(p2, r)))
                    .map((r) => r.id)
                );
                rows = rows.filter((r) => !doomed.has(r.id));
                return { meta: { changes: before - rows.length } };
              },
            };
          },
        };
      }
      return { async run() { return { meta: { changes: 0 } }; } };
    },
    async batch(stmts) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
}

// --- Test 11: the real exact bug scenario — 133 real rows, same program_id, different checked_at each (real separate checks) ---
{
  const rows = Array.from({ length: 133 }, (_, i) => ({
    id: i + 1, program_id: 'ina70-identity-1', start_at: '2026-09-01T10:00:00.000Z', end_at: '2026-09-01T11:00:00.000Z', 
    checked_at: new Date(Date.parse('2026-09-01T00:00:00.000Z') + i * 3600000).toISOString(),
  }));
  const db = makeFakeD1ForCollapse(rows);
  const result = await collapseRedundantProgramSnapshots(db);
  check('the real cleanup genuinely removes 132 real redundant snapshots, keeping only 1', result.deleted === 132 && db.rows.length === 1);
  check('the real surviving row is genuinely the one with the real freshest checked_at, not an arbitrary one', db.rows[0].id === 133);
}

// --- Test 12: rows with NO program_id at all (never resolved to an identity) are genuinely left untouched ---
{
  const rows = [
    { id: 1, program_id: null, checked_at: '2026-09-01T00:00:00.000Z' },
    { id: 2, program_id: null, checked_at: '2026-09-02T00:00:00.000Z' },
  ];
  const db = makeFakeD1ForCollapse(rows);
  const result = await collapseRedundantProgramSnapshots(db);
  check('rows with genuinely no program_id are never touched by this cleanup — deleteDuplicatePrograms\u2019s own bySlotStmt-path dedup already covers those', result.deleted === 0 && db.rows.length === 2);
}

// --- Test 13: multiple genuinely DIFFERENT real identities each keep their own real freshest row, independently ---
{
  const rows = [
    { id: 1, program_id: 'identity-A', start_at: '2026-09-01T10:00:00.000Z', end_at: '2026-09-01T11:00:00.000Z', checked_at: '2026-09-01T00:00:00.000Z' },
    { id: 2, program_id: 'identity-A', start_at: '2026-09-01T10:00:00.000Z', end_at: '2026-09-01T11:00:00.000Z', checked_at: '2026-09-02T00:00:00.000Z' },
    { id: 3, program_id: 'identity-B', start_at: '2026-09-01T10:00:00.000Z', end_at: '2026-09-01T11:00:00.000Z', checked_at: '2026-09-01T00:00:00.000Z' },
    { id: 4, program_id: 'identity-B', start_at: '2026-09-01T10:00:00.000Z', end_at: '2026-09-01T11:00:00.000Z', checked_at: '2026-09-03T00:00:00.000Z' },
  ];
  const db = makeFakeD1ForCollapse(rows);
  const result = await collapseRedundantProgramSnapshots(db);
  check('two real genuinely different identities each keep their own real freshest row, independently', result.deleted === 2 && db.rows.length === 2);
  check('identity-A\u2019s real surviving row is genuinely its own freshest (id 2), not identity-B\u2019s', db.rows.some((r) => r.id === 2));
  check('identity-B\u2019s real surviving row is genuinely its own freshest (id 4)', db.rows.some((r) => r.id === 4));
}

// --- Test 14: genuinely idempotent — running it again with nothing left to collapse reports 0, never throws ---
{
  const rows = [{ id: 1, program_id: 'identity-A', start_at: '2026-09-01T10:00:00.000Z', end_at: '2026-09-01T11:00:00.000Z', checked_at: '2026-09-01T00:00:00.000Z' }];
  const db = makeFakeD1ForCollapse(rows);
  const result = await collapseRedundantProgramSnapshots(db);
  check('a real table with genuinely no redundant snapshots left reports 0 deleted, not an error', result.deleted === 0 && db.rows.length === 1);
}

// --- Test 14b: Cédric, 2026-09-08, real production evidence — the first version of this cleanup genuinely hit "D1_ERROR: out of memory: SQLITE_NOMEM" on a single unbounded GROUP BY across the whole table. Confirms the real bounded-batch loop genuinely processes MORE identities than fit in one small batch, across multiple real iterations — not just the single-batch happy path already covered above ---
{
  const rows = [];
  for (let identity = 0; identity < 7; identity++) {
    for (let dup = 0; dup < 3; dup++) {
      rows.push({ id: identity * 10 + dup, program_id: 'identity-' + identity, start_at: '2026-09-01T10:00:00.000Z', end_at: '2026-09-01T11:00:00.000Z',  checked_at: `2026-09-0${dup + 1}T00:00:00.000Z` });
    }
  }
  const db = makeFakeD1ForCollapse(rows);
  const result = await collapseRedundantProgramSnapshots(db, 3); // real small batchSize -- forces 3 real iterations for 7 real identities
  check('a real batchSize smaller than the total real identity count genuinely still processes every single one across multiple iterations', result.deleted === 14 && db.rows.length === 7);
  check('every real surviving row is genuinely the freshest for its own real identity, regardless of which batch iteration processed it', db.rows.every((r) => r.checked_at === '2026-09-03T00:00:00.000Z'));
}

// --- Test 15: the real /admin/collapse-redundant-programs route is genuinely master-gated ---
{
  const indexSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  check('the real collapse route is genuinely wired in index.js', indexSrc.includes("'/admin/collapse-redundant-programs'"));
}

// =======================================================================
// collapseDuplicateIdentitySlots — Cédric, 2026-09-08, real production
// evidence (Canal 32): rows sharing the exact same slot but with as
// many DISTINCT program_ids as rows (76 rows, 76 distinct identities)
// — the real leftover fossils of the pre-1.9.36 identity bug itself,
// never retroactively merged by that fix. Genuinely different from
// both cleanups above: not same-check duplicates (deleteDuplicatePrograms),
// not many checks resolved to the SAME identity
// (collapseRedundantProgramSnapshots) — here every single row
// legitimately has its OWN distinct identity, yet they all still
// share the literal same real schedule.
// =======================================================================
function makeFakeD1ForIdentitySlots(initialRows) {
  let rows = [...initialRows];
  return {
    get rows() { return rows; },
    prepare(sql) {
      const isCandidatesSelect = /SELECT channel_id, start_at, end_at FROM programs/i.test(sql);
      const isSingleDelete = /^\s*DELETE FROM programs\s+WHERE channel_id = \?/i.test(sql);
      if (isCandidatesSelect) {
        return {
          bind(limit) {
            return {
              async all() {
                const counts = new Map();
                for (const r of rows) {
                  const key = [r.channel_id, r.start_at, r.end_at].join('\u0000');
                  counts.set(key, (counts.get(key) || 0) + 1);
                }
                const results = [...counts.entries()]
                  .filter(([, count]) => count > 1)
                  .sort((a, b) => (a[0] < b[0] ? -1 : 1))
                  .slice(0, limit)
                  .map(([key]) => {
                    const [channel_id, start_at, end_at] = key.split('\u0000');
                    return { channel_id, start_at, end_at };
                  });
                return { results };
              },
            };
          },
        };
      }
      if (isSingleDelete) {
        return {
          bind(channelId, startAt, endAt) {
            return {
              async run() {
                const forThisSlot = rows.filter((r) => r.channel_id === channelId && r.start_at === startAt && r.end_at === endAt);
                if (forThisSlot.length <= 1) return { meta: { changes: 0 } };
                let keep = forThisSlot[0];
                for (const r of forThisSlot) {
                  if (r.checked_at > keep.checked_at || (r.checked_at === keep.checked_at && r.id < keep.id)) keep = r;
                }
                const before = rows.length;
                rows = rows.filter((r) => !(r.channel_id === channelId && r.start_at === startAt && r.end_at === endAt) || r.id === keep.id);
                return { meta: { changes: before - rows.length } };
              },
            };
          },
        };
      }
      return { async run() { return { meta: { changes: 0 } }; } };
    },
    async batch(stmts) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
}

// --- Test 16: the real exact bug scenario — 76 rows, same exact slot, 76 DIFFERENT program_ids each (real fossils of the pre-1.9.36 identity bug) ---
{
  const rows = Array.from({ length: 76 }, (_, i) => ({
    id: i + 1, channel_id: 'CANAL32', start_at: '2026-09-06T05:00:00.000Z', end_at: '2026-09-06T05:30:00.000Z',
    program_id: 'fossil-identity-' + i,
    checked_at: new Date(Date.parse('2026-09-01T00:00:00.000Z') + i * 3600000).toISOString(),
  }));
  const db = makeFakeD1ForIdentitySlots(rows);
  const result = await collapseDuplicateIdentitySlots(db);
  check('the real cleanup genuinely collapses 76 fossil-identity rows for the same exact slot down to 1', result.deleted === 75 && db.rows.length === 1);
  check('the real surviving row is genuinely the one with the real freshest checked_at, regardless of its own program_id', db.rows[0].id === 76);
}

// --- Test 17: genuinely different real slots (different start_at) are never merged together, even on the same real channel ---
{
  const rows = [
    { id: 1, channel_id: 'CANAL32', start_at: '2026-09-06T05:00:00.000Z', end_at: '2026-09-06T05:30:00.000Z', program_id: 'a', checked_at: '2026-09-01T00:00:00.000Z' },
    { id: 2, channel_id: 'CANAL32', start_at: '2026-09-06T05:00:00.000Z', end_at: '2026-09-06T05:30:00.000Z', program_id: 'b', checked_at: '2026-09-02T00:00:00.000Z' },
    { id: 3, channel_id: 'CANAL32', start_at: '2026-09-06T06:00:00.000Z', end_at: '2026-09-06T06:30:00.000Z', program_id: 'c', checked_at: '2026-09-01T00:00:00.000Z' },
  ];
  const db = makeFakeD1ForIdentitySlots(rows);
  const result = await collapseDuplicateIdentitySlots(db);
  check('only the real genuinely duplicated slot (id 1+2) is collapsed, the real distinct slot (id 3) survives untouched', result.deleted === 1 && db.rows.length === 2 && db.rows.some((r) => r.id === 2) && db.rows.some((r) => r.id === 3));
}

// --- Test 18: genuinely idempotent, and processes more slots than fit in one small batch ---
{
  const rows = [];
  for (let slot = 0; slot < 5; slot++) {
    for (let dup = 0; dup < 2; dup++) {
      rows.push({ id: slot * 10 + dup, channel_id: 'CANAL32', start_at: `2026-09-06T0${slot}:00:00.000Z`, end_at: `2026-09-06T0${slot}:30:00.000Z`, program_id: `id-${slot}-${dup}`, checked_at: `2026-09-0${dup + 1}T00:00:00.000Z` });
    }
  }
  const db = makeFakeD1ForIdentitySlots(rows);
  const result = await collapseDuplicateIdentitySlots(db, 2); // real small batchSize -- forces multiple real iterations for 5 real slots
  check('a real batchSize smaller than the total real slot count still processes every single one across multiple iterations', result.deleted === 5 && db.rows.length === 5);

  const second = await collapseDuplicateIdentitySlots(db, 2);
  check('a second real run with genuinely nothing left to collapse reports 0, never throws', second.deleted === 0);
}

// --- Test 19: the real /admin/collapse-duplicate-identity-slots route is genuinely master-gated ---
{
  const indexSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  check('the real identity-slots collapse route is genuinely wired in index.js', indexSrc.includes("'/admin/collapse-duplicate-identity-slots'"));
}

// =======================================================================
// diagnoseChannelIdentityCoverage — Cédric, 2026-09-08, real
// production evidence: the Ad Server calls GET /v1/api/channels/context
// for a real channel and genuinely gets 0 results, even though that
// same channel's own Frise/Analyse tab shows real programs fine — a
// likely sign that resolveProgramIdentities genuinely failed for that
// channel's most recent check (routes/doctor.js's own silent
// try/catch around it), leaving every real row with program_id NULL,
// which queryProgramsForContext strictly requires non-null.
// =======================================================================
function makeFakeD1ForChannelIdentity(rows) {
  return {
    prepare(sql) {
      return {
        bind(channelId) {
          return {
            async first() {
              const matching = rows.filter((r) => r.channel_id === channelId);
              if (!matching.length) return { latest_checked_at: null, total_programs: 0, with_program_id: 0, without_program_id: 0 };
              const latest = matching.map((r) => r.checked_at).sort().at(-1);
              const atLatest = matching.filter((r) => r.checked_at === latest);
              return {
                latest_checked_at: latest,
                total_programs: atLatest.length,
                with_program_id: atLatest.filter((r) => r.program_id != null).length,
                without_program_id: atLatest.filter((r) => r.program_id == null).length,
              };
            },
          };
        },
      };
    },
  };
}

// --- Test 20: the real exact bug scenario — a channel whose most recent check's own identity resolution genuinely failed entirely (every row program_id NULL) ---
{
  const rows = [
    { channel_id: 'chanX', checked_at: '2026-09-08T06:00:00.000Z', program_id: null },
    { channel_id: 'chanX', checked_at: '2026-09-08T06:00:00.000Z', program_id: null },
    { channel_id: 'chanX', checked_at: '2026-09-08T06:00:00.000Z', program_id: null },
  ];
  const db = makeFakeD1ForChannelIdentity(rows);
  const result = await diagnoseChannelIdentityCoverage(db, 'chanX');
  check('the real diagnostic genuinely surfaces all 3 real programs from the latest check', result.total_programs === 3);
  check('with_program_id genuinely shows 0 -- confirms the real failure scenario reported', result.with_program_id === 0);
  check('without_program_id genuinely shows all 3', result.without_program_id === 3);
}

// --- Test 21: a genuinely healthy channel (every row has a real program_id) reports full coverage ---
{
  const rows = [
    { channel_id: 'chanY', checked_at: '2026-09-08T06:00:00.000Z', program_id: 'id-1' },
    { channel_id: 'chanY', checked_at: '2026-09-08T06:00:00.000Z', program_id: 'id-2' },
  ];
  const db = makeFakeD1ForChannelIdentity(rows);
  const result = await diagnoseChannelIdentityCoverage(db, 'chanY');
  check('a real genuinely healthy channel reports full program_id coverage', result.total_programs === 2 && result.with_program_id === 2 && result.without_program_id === 0);
}

// --- Test 22: only the real LATEST check's own rows are counted, older superseded checks never inflate the real numbers ---
{
  const rows = [
    { channel_id: 'chanZ', checked_at: '2026-09-01T00:00:00.000Z', program_id: 'old-id' }, // older, superseded check
    { channel_id: 'chanZ', checked_at: '2026-09-08T06:00:00.000Z', program_id: null }, // the real latest check, genuinely failed
  ];
  const db = makeFakeD1ForChannelIdentity(rows);
  const result = await diagnoseChannelIdentityCoverage(db, 'chanZ');
  check('only the real latest check\u2019s own row is counted, the real older superseded one is excluded', result.total_programs === 1 && result.without_program_id === 1);
  check('latest_checked_at genuinely reflects the real most recent check', result.latest_checked_at === '2026-09-08T06:00:00.000Z');
}

// --- Test 23: a genuinely unknown channel with no data at all reports zeros, not an error ---
{
  const db = makeFakeD1ForChannelIdentity([]);
  const result = await diagnoseChannelIdentityCoverage(db, 'never-checked-channel');
  check('a real channel with genuinely no data at all reports zeros, not a crash', result.total_programs === 0 && result.latest_checked_at === null);
}

// --- Test 24: the real /admin/diagnose-channel-identity route is genuinely master-gated ---
{
  const indexSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  check('the real channel-identity diagnostic route is genuinely wired in index.js', indexSrc.includes("'/admin/diagnose-channel-identity'"));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
