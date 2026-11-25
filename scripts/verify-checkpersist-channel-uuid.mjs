// Confirms the actual wiring Cédric asked for: a fresh check resolves
// the channel's canonical UUID (via upsertSource's own return value,
// models/sources.js) BEFORE persisting programs, and that UUID lands
// on every inserted program's channel_uuid column — not the provider's
// own raw channel_id, which stays as a plain informational field
// (migrations/0007_channel_uuid.sql).

import { runCheckAndPersist } from '../src/routes/doctor.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const XML_OK = `<?xml version="1.0" encoding="UTF-8"?>
<tv date="2026-08-21" source-info-name="Test Provider">
  <channel id="raw_provider_id_123"><display-name lang="en">Test Channel</display-name></channel>
  <programme start="2026-08-21T10:00:00.000+0000" stop="2026-08-21T10:30:00.000+0000" channel="raw_provider_id_123">
    <title lang="en">Test Programme</title>
  </programme>
  <programme start="2026-08-21T10:30:00.000+0000" stop="2026-08-21T11:00:00.000+0000" channel="raw_provider_id_123">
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
  const insertedPrograms = [];
  return {
    insertedPrograms,
    prepare(sql) {
      const isProgramsInsert = /INSERT INTO programs/i.test(sql);
      return {
        bind(...args) {
          return {
            async run() {
              if (isProgramsInsert) {
                // Positional order matches insertPrograms' own bind() call — channel_id, channel_uuid, channel_name, ...
                const [channelId, channelUuid, channelName] = args;
                insertedPrograms.push({ channelId, channelUuid, channelName });
              }
              return { meta: { changes: 1 } };
            },
            async all() {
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
// A brand-new channel (never checked before) — no source record exists
// yet, so upsertSource creates one during THIS check, and that freshly
// created UUID must be what lands on the programs.
// =======================================================================
{
  const kv = makeFakeKv();
  const db = makeFakeD1();
  const env = { EPGDOCTOR_USERS: kv, DB: db };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, body: null, text: async () => XML_OK });
  let checkResult;
  try {
    checkResult = await runCheckAndPersist(env, { url: 'https://fake.test/new-channel.xml' });
  } finally {
    globalThis.fetch = originalFetch;
  }

  check('the check itself succeeds', checkResult.report.valid === true);
  check('exactly 2 programs were inserted', db.insertedPrograms.length === 2);

  const uuids = new Set(db.insertedPrograms.map((p) => p.channelUuid));
  check('every inserted program carries a REAL, non-null channel_uuid', db.insertedPrograms.every((p) => p.channelUuid) && !uuids.has(null));
  check('all programs from the SAME check share the exact same channel_uuid', uuids.size === 1);
  check('the channel_uuid is a real UUID shape, not the raw provider id echoed back', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test([...uuids][0]));

  check('channel_id (the provider\u2019s own raw value) is STILL written, unchanged — kept as plain info, not removed', db.insertedPrograms.every((p) => p.channelId === 'raw_provider_id_123'));
  check('channel_uuid is genuinely DIFFERENT from channel_id — proves it\u2019s not just the same value duplicated into a new column', db.insertedPrograms[0].channelUuid !== db.insertedPrograms[0].channelId);
}

// =======================================================================
// Re-checking the SAME URL a second time must resolve to the SAME
// channel_uuid as the first check — the stability guarantee every
// downstream feature (access control, ad load cross-referencing)
// depends on.
// =======================================================================
{
  const kv = makeFakeKv();
  const env = { EPGDOCTOR_USERS: kv, DB: makeFakeD1() };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, body: null, text: async () => XML_OK });
  let firstUuid;
  let secondUuid;
  try {
    const db1 = makeFakeD1();
    await runCheckAndPersist({ EPGDOCTOR_USERS: kv, DB: db1 }, { url: 'https://fake.test/stable-channel.xml' });
    firstUuid = db1.insertedPrograms[0].channelUuid;

    const db2 = makeFakeD1();
    await runCheckAndPersist({ EPGDOCTOR_USERS: kv, DB: db2 }, { url: 'https://fake.test/stable-channel.xml' });
    secondUuid = db2.insertedPrograms[0].channelUuid;
  } finally {
    globalThis.fetch = originalFetch;
  }

  check('re-checking the same URL twice resolves to the SAME channel_uuid both times', firstUuid === secondUuid);
}

// =======================================================================
// A check with pasted content (no URL) never creates a source record —
// channel_uuid must be a real, honest NULL, not a fabricated value.
// =======================================================================
{
  const env = { EPGDOCTOR_USERS: makeFakeKv(), DB: makeFakeD1() };
  await runCheckAndPersist(env, { content: XML_OK });
  const db = env.DB;
  check('a content-pasted check (no URL) still inserts programs', db.insertedPrograms.length === 2);
  check('but channel_uuid stays null — no source record exists to resolve a stable uuid from for an ad-hoc, URL-less check', db.insertedPrograms.every((p) => p.channelUuid === null));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
