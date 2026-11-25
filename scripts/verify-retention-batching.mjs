import { deleteOlderThan } from '../src/models/programs.js';

// A tiny in-memory D1 mock: rows is an array of {id, checked_at}.
// Mimics the exact prepare().bind().run() chain deleteOlderThan uses,
// including the "DELETE ... WHERE id IN (SELECT id ... LIMIT ?)" shape.
function makeFakeD1(initialRows) {
  let rows = initialRows.slice();
  return {
    prepare(sql) {
      return {
        bind(cutoffIso, limit) {
          return {
            async run() {
              const eligible = rows.filter((r) => r.checked_at < cutoffIso).slice(0, limit);
              const eligibleIds = new Set(eligible.map((r) => r.id));
              const before = rows.length;
              rows = rows.filter((r) => !eligibleIds.has(r.id));
              const changes = before - rows.length;
              return { meta: { changes } };
            },
          };
        },
      };
    },
    _rows: () => rows,
  };
}

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// 137 old rows (should all be deleted) + 15 recent rows (should survive),
// with a small batchSize=20 to force ~7 loop iterations — the part
// never exercised by the real-D1 test (which only had one batch's worth).
const oldRows = Array.from({ length: 137 }, (_, i) => ({ id: i + 1, checked_at: '2026-01-01T00:00:00.000Z' }));
const recentRows = Array.from({ length: 15 }, (_, i) => ({ id: 1000 + i, checked_at: '2026-08-20T00:00:00.000Z' }));
const fakeDb = makeFakeD1([...oldRows, ...recentRows]);

const result = await deleteOlderThan(fakeDb, '2026-06-01T00:00:00.000Z', 20);

console.log('deleteOlderThan result:', result);
check('reports exactly 137 deleted (not 140, not 100 — no off-by-one across batch boundaries)', result.deleted === 137);
check('all old rows actually gone from the store', fakeDb._rows().filter((r) => r.checked_at < '2026-06-01T00:00:00.000Z').length === 0);
check('all 15 recent rows survive untouched', fakeDb._rows().length === 15);

// Edge case: nothing to delete at all — should return {deleted: 0}
// without looping forever or throwing.
const emptyDb = makeFakeD1(recentRows);
const emptyResult = await deleteOlderThan(emptyDb, '2026-06-01T00:00:00.000Z', 20);
check('nothing-to-delete case returns {deleted: 0} cleanly', emptyResult.deleted === 0);

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
