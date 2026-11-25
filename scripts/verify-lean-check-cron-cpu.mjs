// Cédric's cron staleness follow-up: channels sitting unrefreshed
// despite the 6h schedule, even after two earlier fixes (the
// pivot/upsertSource bug in 1.7.15, stalest-first rotation). With
// per-channel work having grown substantially since (DNA analysis, a
// full timeline re-read, the latest-EPG-date query), the free
// Workers plan's 10ms/request CPU budget across up to
// MAX_CHANNELS_PER_CRON_RUN channels in ONE cron invocation is a
// real suspect — a CPU-limit kill is a hard platform termination
// that never reaches scheduled()'s own try/catch, staying invisible
// regardless of logging. This tests the concrete fix: a `lean: true`
// mode on runCheckAndPersist that skips two computations neither the
// cron nor the "Actualiser" button ever reads from their own
// responses (report.dna, report.timeline_programs), while a genuine
// live /doctor check (default, lean omitted) keeps computing both,
// unchanged.

import { runCheckAndPersist } from '../src/routes/doctor.js';
import { readFileSync } from 'fs';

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
  return {
    prepare(sql) {
      const stmt = {
        async run() { return { meta: { changes: 1 } }; },
        async all() { return { results: [] }; },
      };
      return { ...stmt, bind: () => stmt };
    },
    async batch(statements) {
      for (const s of statements) await s.run();
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };
}

async function runCheck(lean) {
  const kv = makeFakeKv();
  const db = makeFakeD1();
  const env = { EPGDOCTOR_USERS: kv, DB: db };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, body: null, text: async () => XML_OK });
  try {
    return await runCheckAndPersist(env, { url: 'https://fake.test/channel.xml', lean });
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// =======================================================================
// lean: true — skips both expensive computations neither the cron nor
// the "Actualiser" button ever reads
// =======================================================================
{
  const { report } = await runCheck(true);
  check('lean mode still succeeds (a real, valid check)', report.valid === true);
  check('lean mode skips report.dna entirely — the cron/Actualiser response never reads it', report.dna === undefined);
  // timeline_programs always has an unconditional raw-pivot fallback
  // (toTimelineShape) assigned before the D1 re-read block — never
  // undefined, no data loss. lean mode's real effect is skipping the
  // EXPENSIVE re-read (up to 2000 rows from D1, with merged history
  // and persisted has_error) — leaving the plain 2-program fallback
  // in place, not the richer D1-backed version.
  check('lean mode skips the expensive D1 re-read for timeline_programs — stays at the raw 2-program fallback, not re-queried', report.timeline_programs.length === 2);
  check('lean mode still computes latest_epg_date — cheap, and handleChannelRefresh\u2019s response DOES read this one', 'latest_epg_date' in report);
}

// =======================================================================
// Default (lean omitted/false) — a genuine live /doctor check keeps
// computing both, completely unchanged from before this optimization
// =======================================================================
{
  const { report } = await runCheck(false);
  check('default mode (lean omitted) still computes report.dna, for a real live check\u2019s own Timeline/DNA rendering', report.dna !== undefined);
  check('default mode still computes report.timeline_programs too', Array.isArray(report.timeline_programs));
}

{
  // lean not passed at all (undefined) must behave identically to lean: false — the default parameter itself.
  const { report } = await runCheck(undefined);
  check('lean entirely omitted from the call defaults to the full (non-lean) behavior, not an accidental lean-by-default', report.dna !== undefined);
}

// =======================================================================
// Both real callers actually pass lean: true — a static source check,
// since the CPU-reduction only matters if they genuinely opt in
// =======================================================================
{
  const programsSrc = readFileSync(new URL('../src/routes/programs.js', import.meta.url), 'utf8');
  const refreshMatch = programsSrc.match(/runCheckAndPersist\(env,\s*\{\s*url:\s*source\.url\s*\}\)/);
  const leanCallCount = (programsSrc.match(/runCheckAndPersist\(env,\s*\{\s*url:\s*source\.url,\s*lean:\s*true\s*\}\)/g) || []).length;
  check('handleChannelRefresh and refreshAllChannels both genuinely pass lean: true (no un-opted-in call site slipped through)', leanCallCount === 2 && !refreshMatch);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
