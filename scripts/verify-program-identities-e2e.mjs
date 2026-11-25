// End-to-end confirmation that resolveProgramIdentities
// (models/program-identities.js) is genuinely wired into
// runCheckAndPersist (routes/doctor.js), not just correct in
// isolation (already covered by verify-program-identities.mjs). This
// fake D1 is strict about programs AND program_identities — unlike
// several other existing runCheckAndPersist tests whose fake D1s
// silently swallow queries they don't recognize, which would hide a
// wiring failure here (a broken import or a wrong call site could
// pass those tests while doing nothing at all for identity
// resolution).

import { runCheckAndPersist } from '../src/routes/doctor.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const XML_OK = `<?xml version="1.0" encoding="UTF-8"?>
<tv date="2026-08-25" source-info-name="Test Provider">
  <channel id="raw_provider_id_ctx"><display-name lang="en">Test Channel</display-name></channel>
  <programme start="2026-08-25T10:00:00.000+0000" stop="2026-08-25T10:30:00.000+0000" channel="raw_provider_id_ctx">
    <title lang="en">Test Programme</title>
  </programme>
  <programme start="2026-08-25T10:30:00.000+0000" stop="2026-08-25T11:00:00.000+0000" channel="raw_provider_id_ctx">
    <title lang="en">Second Programme</title>
  </programme>
</tv>`;

function makeFakeKv() {
  const store = new Map();
  return {
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, v); },
    async delete(k) { store.delete(k); },
  };
}

function makeFakeD1() {
  const programs = new Map(); // key: channel_id|checked_at|title|start_at -> row
  const identities = new Map(); // id -> row

  return {
    _programs: programs,
    _identities: identities,
    prepare(sql) {
      const isProgramsInsert = /^\s*INSERT INTO programs/i.test(sql);
      const isProgramsUpdate = /UPDATE programs SET program_id/i.test(sql);
      const isIdentitySelect = /SELECT id, match_key, title, last_seen_start_at, last_seen_end_at FROM program_identities/i.test(sql);
      const isIdentityInsert = /INSERT INTO program_identities/i.test(sql);
      const isIdentityUpdate = /UPDATE program_identities SET/i.test(sql);
      return {
        bind(...args) {
          return {
            async run() {
              if (isProgramsInsert) {
                const [channelId, , , , , , uid, idScheme, title, subtitle, description, category, startAt, endAt, durationSeconds, imageUrl, language, checkedAt] = args;
                const key = `${channelId}|${checkedAt}|${title}|${startAt}`;
                programs.set(key, { channel_id: channelId, title, start_at: startAt, checked_at: checkedAt, program_id: null });
              }
              if (isProgramsUpdate) {
                const [programId, channelId, checkedAt, title, startAt] = args;
                const key = `${channelId}|${checkedAt}|${title}|${startAt}`;
                const row = programs.get(key);
                if (row) row.program_id = programId;
              }
              if (isIdentityInsert) {
                const [id, channelId, matchKey, title, lastSeenStartAt, lastSeenEndAt, firstSeenAt, lastSeenAt] = args;
                const existing = matchKey ? [...identities.values()].find((r) => r.channel_id === channelId && r.match_key === matchKey) : null;
                if (existing) {
                  existing.title = title;
                  existing.last_seen_start_at = lastSeenStartAt;
                  existing.last_seen_end_at = lastSeenEndAt;
                  existing.last_seen_at = lastSeenAt;
                } else {
                  identities.set(id, { id, channel_id: channelId, match_key: matchKey, title, last_seen_start_at: lastSeenStartAt, last_seen_end_at: lastSeenEndAt, first_seen_at: firstSeenAt, last_seen_at: lastSeenAt });
                }
              }
              if (isIdentityUpdate) {
                const [title, lastSeenStartAt, lastSeenEndAt, lastSeenAt, id] = args;
                const row = identities.get(id);
                if (row) { row.title = title; row.last_seen_start_at = lastSeenStartAt; row.last_seen_end_at = lastSeenEndAt; row.last_seen_at = lastSeenAt; }
              }
              return { meta: { changes: 1 } };
            },
            async all() {
              if (isIdentitySelect) {
                const [channelId, minIso, maxIso] = args;
                const results = [...identities.values()].filter((r) => r.channel_id === channelId && r.last_seen_start_at >= minIso && r.last_seen_start_at <= maxIso);
                return { results };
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

// =======================================================================
// A single fresh check genuinely populates programs.program_id — not
// left null, proving resolveProgramIdentities is actually called and
// its results actually land where the future context endpoint will
// read them from.
// =======================================================================
{
  const env = { EPGDOCTOR_USERS: makeFakeKv(), DB: makeFakeD1() };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, body: null, text: async () => XML_OK });
  try {
    await runCheckAndPersist(env, { url: 'https://fake.test/ctx-channel.xml' });
  } finally {
    globalThis.fetch = originalFetch;
  }

  const rows = [...env.DB._programs.values()];
  check('both programs from this check were inserted', rows.length === 2);
  check('every inserted program genuinely has a non-null program_id after the check completes — the actual wiring this test exists to confirm', rows.every((r) => r.program_id));
  check('the two distinct programs (different titles) got two DIFFERENT program_ids', rows[0].program_id !== rows[1].program_id);
  check('a real identity row was created in program_identities for each program', env.DB._identities.size === 2);
}

// =======================================================================
// Re-checking the SAME channel resolves the SAME programs to the SAME
// program_id — the actual stability property the OKAST Ad Server V7
// context endpoint spec needs.
// =======================================================================
{
  const kv = makeFakeKv();
  const db = makeFakeD1(); // SAME db instance reused across both checks, so program_identities persists between them
  const env = { EPGDOCTOR_USERS: kv, DB: db };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, body: null, text: async () => XML_OK });
  try {
    await runCheckAndPersist(env, { url: 'https://fake.test/stable-ctx-channel.xml' });
    const firstRows = [...db._programs.values()];
    const firstProgramIds = new Map(firstRows.map((r) => [r.title, r.program_id]));

    // A second, later check of the exact same feed (same titles, same
    // start times — the ordinary "nothing changed" re-check case).
    await runCheckAndPersist(env, { url: 'https://fake.test/stable-ctx-channel.xml' });
    const secondRows = [...db._programs.values()].filter((r) => !firstRows.includes(r));

    check('the re-check inserted its own fresh batch of program rows (insert-only, unchanged)', secondRows.length === 2);
    for (const row of secondRows) {
      check(`"${row.title}" resolves to the SAME program_id on re-check as the original check`, row.program_id === firstProgramIds.get(row.title));
    }
    check('program_identities was NOT duplicated by the re-check — still exactly 2 identities, not 4', db._identities.size === 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
