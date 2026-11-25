// getDbStats (models/programs.js) — the program_id coverage fields
// added 2026-08-25, Cédric: "peut etre doit on vider la base des
// programmes et laisser faire le refresh par chaine?" This is the
// real number that answers that without a costly, destructive wipe:
// only rows WITHOUT a resolved program_id still use the old
// exact-(start_at,end_at) fallback dedup in queryProgramsInRange
// (1.8.24's own fix) — a wipe only ever meaningfully helps that
// slice, never the rows that already have one.
//
// A real fake D1 that actually computes the aggregate from an
// in-memory row set (semantically faithful to the real SQL), not a
// canned response — same posture as verify-programs-identity-dedup.mjs.

import { getDbStats } from '../src/models/programs.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeD1(rows) {
  return {
    prepare() {
      return {
        first: async () => {
          const total_rows = rows.length;
          const distinct_channels = new Set(rows.map((r) => r.channel_id)).size;
          const checkedAts = rows.map((r) => r.checked_at).filter(Boolean).sort();
          const approx_content_bytes = rows.reduce((sum, r) =>
            sum + (r.title || '').length + (r.subtitle || '').length + (r.description || '').length + (r.category || '').length + (r.image_url || '').length, 0);
          const rows_with_program_id = rows.filter((r) => r.program_id != null).length;
          const rows_without_program_id = rows.filter((r) => r.program_id == null).length;
          return {
            total_rows,
            distinct_channels,
            oldest_checked_at: checkedAts[0] || null,
            newest_checked_at: checkedAts[checkedAts.length - 1] || null,
            approx_content_bytes,
            rows_with_program_id,
            rows_without_program_id,
          };
        },
      };
    },
  };
}

{
  const rows = [
    { channel_id: 'chan1', checked_at: '2026-08-24T10:00:00.000Z', title: 'A', program_id: 'id-1' },
    { channel_id: 'chan1', checked_at: '2026-08-25T10:00:00.000Z', title: 'B', program_id: 'id-2' },
    { channel_id: 'chan1', checked_at: '2026-08-25T10:00:00.000Z', title: 'C', program_id: null },
    { channel_id: 'chan2', checked_at: '2026-08-25T10:00:00.000Z', title: 'D', program_id: null },
  ];
  const stats = await getDbStats(makeFakeD1(rows));

  check('rows_with_program_id counts only the real resolved rows', stats.rows_with_program_id === 2);
  check('rows_without_program_id counts only the real unresolved rows', stats.rows_without_program_id === 2);
  check('the two counts add up to total_rows, nothing double-counted or dropped', stats.rows_with_program_id + stats.rows_without_program_id === stats.total_rows);
  check('program_id_coverage_pct is the real percentage (2/4 = 50%), not a placeholder', stats.program_id_coverage_pct === 50);
  check('every pre-existing field (unrelated to this change) is still present and correct', stats.total_rows === 4 && stats.distinct_channels === 2 && stats.retention_days === 180);
}

{
  // 100% coverage — the case where a wipe would genuinely add nothing,
  // since every row already benefits from the 1.8.24 identity-based
  // dedup regardless of whether the table is ever cleared.
  const rows = [
    { channel_id: 'chan1', checked_at: '2026-08-25T10:00:00.000Z', title: 'A', program_id: 'id-1' },
    { channel_id: 'chan1', checked_at: '2026-08-25T10:00:00.000Z', title: 'B', program_id: 'id-2' },
  ];
  const stats = await getDbStats(makeFakeD1(rows));
  check('100% program_id coverage is reported honestly as 100, not rounded away or omitted', stats.program_id_coverage_pct === 100);
  check('rows_without_program_id is genuinely 0, not null or undefined', stats.rows_without_program_id === 0);
}

{
  // Empty table — must never throw dividing by zero.
  const stats = await getDbStats(makeFakeD1([]));
  check('an empty table reports program_id_coverage_pct as null, not NaN or a divide-by-zero throw', stats.program_id_coverage_pct === null);
  check('an empty table still reports zero counts cleanly, not undefined', stats.rows_with_program_id === 0 && stats.rows_without_program_id === 0);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
