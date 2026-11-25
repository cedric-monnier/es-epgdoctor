// Proves report.timeline_programs is sourced from D1's re-query, not
// from the raw in-memory pivot — by mocking D1's query response with
// data that is DELIBERATELY DIFFERENT from what the raw XML parse
// would ever produce (a marker string, an extra synthetic program).
// If timeline_programs ever silently falls back to using the raw
// pivot instead of the D1 re-read, this test catches it immediately
// because the marker/extra-program would be absent.

import { handleDoctor } from '../src/routes/doctor.js';

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<tv date="2026-08-21" source-info-name="Test Feed">
  <channel id="chanMock"><display-name lang="en">Mock Channel</display-name></channel>
  <programme start="2026-08-21T10:00:00.000+0000" stop="2026-08-21T10:30:00.000+0000" channel="chanMock">
    <title lang="en">Raw Parsed Title (should NOT appear verbatim if D1-sourced)</title>
    <category lang="en">Sciences</category>
  </programme>
</tv>`;

// D1 mock: insert succeeds (records what it received, for a sanity
// check), and the re-query returns data that could only have come
// from THIS mock — a distinctive marker title plus an extra program
// that was never in the raw XML at all.
let insertedRows = 0;
function makeFakeD1() {
  return {
    prepare(sql) {
      const isInsert = /^\s*INSERT/i.test(sql);
      const isQuery = /^\s*SELECT/i.test(sql);
      // queryProgramsInRange now runs TWO real queries in parallel
      // (identity-based dedup for program_id-having rows, plus the
      // original exact-slot fallback for rows without one — see
      // models/programs.js, 2026-08-25). This mock has no program_id
      // data at all, so only the fallback (program_id IS NULL) path
      // should ever see these rows; the identity path must see none,
      // or this mock would double the result count.
      const isIdentityQuery = isQuery && /program_id IS NOT NULL/i.test(sql);
      return {
        bind(...args) {
          return {
            // insertPrograms builds one bound statement per program,
            // then calls db.batch([...]) — batch() runs each .run()-like
            // statement. We don't need real execution semantics here,
            // just something batch() can iterate without throwing.
            async run() {
              if (isInsert) insertedRows++;
              return { meta: { changes: 1 } };
            },
            async all() {
              if (isIdentityQuery) return { results: [] };
              if (isQuery) {
                return {
                  results: [
                    {
                      title: 'FROM_D1_MOCK — Ceci ne peut venir que de la relecture D1',
                      subtitle: null,
                      description: null,
                      category: '["FromD1"]',
                      start_at: '2026-08-21T10:00:00.000Z',
                      end_at: '2026-08-21T10:30:00.000Z',
                      duration_seconds: null,
                      image_url: null,
                      language: null,
                    },
                    {
                      // A program that never existed in the raw XML at
                      // all — proves this isn't just the same array
                      // filtered/reshaped, it's genuinely different data.
                      title: 'Programme Fantome Uniquement En D1',
                      subtitle: null,
                      description: null,
                      category: null,
                      start_at: '2026-08-21T11:00:00.000Z',
                      end_at: '2026-08-21T11:30:00.000Z',
                      duration_seconds: null,
                      image_url: null,
                      language: null,
                    },
                  ],
                };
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

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const fakeRequest = { json: async () => ({ content: XML }) };
const fakeEnv = { DB: makeFakeD1() };

const unrestrictedAuth = { authorized: true, isMaster: true, channelIds: null, canAddChannels: true };
const res = await handleDoctor(fakeRequest, fakeEnv, unrestrictedAuth);
const body = await res.json();

console.log('\nreport.timeline_programs:', JSON.stringify(body.timeline_programs, null, 2));
console.log('\nreport.programs (Doctor/Programmes table — should still be the RAW parse, untouched):');
console.log(JSON.stringify(body.programs, null, 2));

check('insert was actually called', insertedRows > 0);
check('timeline_programs contains the D1-mock marker title (proves it came from the re-query)', body.timeline_programs.some((p) => p.title.includes('FROM_D1_MOCK')));
check('timeline_programs contains the D1-only "phantom" program absent from the raw XML', body.timeline_programs.some((p) => p.title.includes('Programme Fantome')));
check('timeline_programs does NOT contain the raw XML title (would mean it silently used the pivot instead)', !body.timeline_programs.some((p) => p.title.includes('Raw Parsed Title')));
check('timeline_programs has exactly 2 entries (matching the mock, not the 1 raw program)', body.timeline_programs.length === 2);

// report.programs (used by the Programmes/Constats tables, which need
// validation flags D1 doesn't store) must remain the RAW parse — this
// change should NOT have touched that path.
check('report.programs (flags table) still reflects the RAW parse, untouched by D1', body.programs.length === 1 && body.programs[0].title.includes('Raw Parsed Title'));
check('report.programs rows still carry validation flags (D1 has none)', 'flags' in body.programs[0]);

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
