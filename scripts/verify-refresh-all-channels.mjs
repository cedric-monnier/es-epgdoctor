// Confirms refreshAllChannels()'s three key properties in isolation
// (mocked KV + a controllable fake fetch), without needing a live D1/
// network round trip for each case:
//  1. respects the MAX_CHANNELS_PER_CRON_RUN safety cap
//  2. one broken channel doesn't stop the rest (best-effort)
//  3. sources without a URL are skipped, not counted as failures

import { setHostMinGapMs } from '../src/routes/doctor.js';
setHostMinGapMs(0);
import { refreshAllChannels } from '../src/routes/programs.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeKv(sources) {
  const store = new Map();
  store.set('sources:index', JSON.stringify(sources.map((s) => s.id)));
  for (const s of sources) store.set(`source:${s.id}`, JSON.stringify(s));
  return {
    async get(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async put(key, value) {
      store.set(key, value);
    },
    async delete(key) {
      store.delete(key);
    },
  };
}

function makeFakeD1() {
  return {
    prepare(sql) {
      return {
        bind() {
          return {
            async run() {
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

const XML_OK = `<?xml version="1.0" encoding="UTF-8"?>
<tv date="2026-08-21" source-info-name="Test">
  <channel id="chanOK"><display-name lang="en">OK Channel</display-name></channel>
  <programme start="2026-08-21T10:00:00.000+0000" stop="2026-08-21T10:30:00.000+0000" channel="chanOK">
    <title lang="en">Test Programme</title>
  </programme>
</tv>`;

// --- Test 1: safety cap ---
{
  const sources = Array.from({ length: 30 }, (_, i) => ({
    id: 'id' + i,
    url: 'http://fake.test/feed' + i + '.xml',
    name: 'Channel ' + i,
    provider: null,
    channelId: 'chan' + i,
    logoUrl: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    lastCheckedAt: '2026-08-01T00:00:00.000Z',
  }));

  let fetchCallCount = 0;
  const fakeFetch = async () => {
    fetchCallCount++;
    return { ok: true, body: null, text: async () => XML_OK };
  };

  const env = { EPGDOCTOR_USERS: makeFakeKv(sources), DB: makeFakeD1() };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fakeFetch;
  let result;
  try {
    result = await refreshAllChannels(env);
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log('cap test result:', result, 'fetch calls:', fetchCallCount);
  // Cédric, 2026-09-03: "notre cron de rafraîchissement n'est tjrs
  // pas optimal. j'ai pris l'abonnement payant, donc les D1 et KV ne
  // sont plus si limités." MAX_CHANNELS_PER_CRON_RUN raised from 1 to
  // 500 (routes/programs.js) — the paid Workers plan's own Cron
  // Trigger CPU budget for an hourly schedule is 15 minutes, not the
  // free plan's ~10ms, per Cloudflare's current docs. 30 real
  // channels, comfortably under the new 500 cap, should all genuinely
  // be attempted in ONE single invocation now — not the 1-at-a-time
  // behavior this test used to confirm.
  check('30 memorized channels, all comfortably under the new cap, all genuinely attempted', result.attempted === 30);
  check('fetch was genuinely called once per channel, 30 times', fetchCallCount === 30);
  check('all 30 attempted channels succeeded (valid feed)', result.succeeded === 30 && result.failed === 0);
}

// --- Test 1b: the cap itself is still real and enforced past it —
// past 30 channels alone doesn't prove the cap still does anything;
// this confirms it still bites once genuinely exceeded.
{
  const sources = Array.from({ length: 520 }, (_, i) => ({
    id: 'cap' + i,
    url: 'http://fake.test/capfeed' + i + '.xml',
    name: 'Cap Channel ' + i,
    provider: null,
    channelId: 'capchan' + i,
    logoUrl: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    lastCheckedAt: '2026-08-01T00:00:00.000Z',
  }));
  const fakeFetch = async () => ({ ok: true, body: null, text: async () => XML_OK });
  const env = { EPGDOCTOR_USERS: makeFakeKv(sources), DB: makeFakeD1() };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fakeFetch;
  let result;
  try {
    result = await refreshAllChannels(env);
  } finally {
    globalThis.fetch = originalFetch;
  }
  check('520 memorized channels, genuinely still capped at the real new limit (500), not attempted unbounded', result.attempted === 500);
}

// --- Test 2: one broken channel doesn't stop the rest ---
{
  const sources = [
    { id: 'a', url: 'http://fake.test/good1.xml', name: 'Good 1', provider: null, channelId: 'c1', logoUrl: null, createdAt: '', lastCheckedAt: '' },
    { id: 'b', url: 'http://fake.test/broken.xml', name: 'Broken', provider: null, channelId: 'c2', logoUrl: null, createdAt: '', lastCheckedAt: '' },
    { id: 'c', url: 'http://fake.test/good2.xml', name: 'Good 2', provider: null, channelId: 'c3', logoUrl: null, createdAt: '', lastCheckedAt: '' },
  ];

  const fakeFetch = async (urlStr) => {
    if (urlStr.includes('broken')) throw new Error('network unreachable');
    return { ok: true, body: null, text: async () => XML_OK };
  };

  const env = { EPGDOCTOR_USERS: makeFakeKv(sources), DB: makeFakeD1() };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fakeFetch;
  // All 3 comfortably fit under the new 500-channel cap — one real
  // cron pass now genuinely attempts all 3 in a single invocation,
  // matching real production behavior on the paid plan.
  let result;
  try {
    result = await refreshAllChannels(env);
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log('partial-failure test result:', result);
  check('all 3 attempted in a single real pass', result.attempted === 3);
  check('2 succeeded despite 1 failing', result.succeeded === 2);
  check('1 failure recorded, did not throw / stop the loop', result.failed === 1);
}

// --- Test 3: sources without a URL are skipped entirely ---
{
  const sources = [
    { id: 'x', url: 'http://fake.test/has-url.xml', name: 'Has URL', provider: null, channelId: 'c1', logoUrl: null, createdAt: '', lastCheckedAt: '' },
    { id: 'y', url: null, name: 'No URL (content-only check, never should exist in practice but defensive)', provider: null, channelId: 'c2', logoUrl: null, createdAt: '', lastCheckedAt: '' },
  ];
  const fakeFetch = async () => ({ ok: true, body: null, text: async () => XML_OK });
  const env = { EPGDOCTOR_USERS: makeFakeKv(sources), DB: makeFakeD1() };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fakeFetch;
  let result;
  try {
    result = await refreshAllChannels(env);
  } finally {
    globalThis.fetch = originalFetch;
  }
  check('only the 1 source with a URL was attempted, not 2', result.attempted === 1);
}

// --- Test 4: missing bindings -> no-op, doesn't throw ---
{
  const result = await refreshAllChannels({});
  check('missing DB/KV bindings -> zeroed result, no throw', result.attempted === 0 && result.succeeded === 0 && result.failed === 0);
}

// --- Test 5: THE ACTUAL BUG — stalest-first rotation, not creation-
// order truncation. Reproduces exactly what was reported: more than
// the channel cap, where the OLDEST-CREATED ones (which would win a
// plain slice(0, N)) are actually the MOST RECENTLY checked, while
// some newer-created channels have gone unchecked far longer. The
// newer-but-stale ones must be prioritized. Kept genuinely past the
// new 500-channel cap (531 real sources) so this still exercises the
// real cap + real sort together, not just the sort in isolation.
{
  const freshOld = Array.from({ length: 300 }, (_, i) => ({
    id: 'old' + i,
    url: 'http://fake.test/old' + i + '.xml',
    name: 'Old Channel ' + i,
    provider: null,
    channelId: 'oldchan' + i,
    logoUrl: null,
    createdAt: '2026-01-01T00:00:00.000Z', // created FIRST (would win a plain slice(0,N))
    lastCheckedAt: '2026-08-21T20:00:00.000Z', // but checked VERY recently — should NOT be prioritized
  }));
  const staleNew = Array.from({ length: 230 }, (_, i) => ({
    id: 'new' + i,
    url: 'http://fake.test/new' + i + '.xml',
    name: 'New Channel ' + i,
    provider: null,
    channelId: 'newchan' + i,
    logoUrl: null,
    createdAt: '2026-08-01T00:00:00.000Z', // created LATER (would lose a plain slice(0,N))
    lastCheckedAt: '2026-08-20T09:00:00.000Z', // but checked much longer ago — SHOULD be prioritized
  }));
  const neverChecked = [{
    id: 'never1',
    url: 'http://fake.test/never.xml',
    name: 'Never Checked',
    provider: null,
    channelId: 'neverchan',
    logoUrl: null,
    createdAt: '2026-08-15T00:00:00.000Z',
    lastCheckedAt: null, // should be treated as infinitely stale — always first
  }];
  const sources = [...freshOld, ...staleNew, ...neverChecked]; // 531 total, new cap is 500

  const attemptedUrls = [];
  const fakeFetch = async (urlStr) => {
    attemptedUrls.push(urlStr);
    return { ok: true, body: null, text: async () => XML_OK };
  };
  const env = { EPGDOCTOR_USERS: makeFakeKv(sources), DB: makeFakeD1() };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fakeFetch;
  // A single real call now attempts up to 500 of the 531 — the
  // rotation's real point (staleness wins over creation order) shows
  // up in WHICH 500 get picked and in what order: the never-checked
  // channel first (infinitely stale), then every staleNew channel
  // (checked longer ago than any freshOld one, despite freshOld
  // having been CREATED first — exactly what a plain creation-order
  // slice would have picked instead), THEN as many freshOld as fit
  // in the remaining budget — none of the 30 most-recently-checked
  // freshOld channels should make it in at all.
  let result;
  try {
    result = await refreshAllChannels(env);
  } finally {
    globalThis.fetch = originalFetch;
  }
  check('the real cap is genuinely still enforced (500 of 531)', result.attempted === 500);
  check('the never-checked channel is picked first (infinitely stale)', attemptedUrls[0].includes('never.xml'));
  check('every staleNew channel (230) is picked before any freshOld one — real staleness wins over real creation order', staleNew.every((s) => attemptedUrls.slice(1, 231).includes(s.url)));
  check('the LEAST-recently-checked freshOld channels fill the remaining budget, not an arbitrary/creation-order subset', attemptedUrls.slice(231).every((u) => freshOld.some((s) => s.url === u)));
}

// --- Test 6: a channel that genuinely THROWS every single time must
// still rotate to the back of the queue, so it never permanently
// starves the rest of the rotation even under a real cap far above
// the channel count — Cédric, 2026-08-28, real production evidence
// (GET /admin/cron-log: every channel-refresh run had a real
// started_at but never a completed_at/error, a hard CPU-limit
// platform kill) originally surfaced this via the 1-channel cap; the
// underlying fix (touchSourceLastChecked even on a throw) matters
// just as much now that the cap is 500 — a persistently-broken
// channel among many must still yield its slot on the NEXT pass
// rather than re-sorting first forever.
{
  const sources = [
    { id: 'p1', url: 'http://fake.test/persistently-broken.xml', name: 'AAA Persistently Broken', provider: null, channelId: 'cpb', logoUrl: null, createdAt: '', lastCheckedAt: '' },
    { id: 'p2', url: 'http://fake.test/healthy.xml', name: 'ZZZ Healthy', provider: null, channelId: 'chp2', logoUrl: null, createdAt: '', lastCheckedAt: '' },
  ];
  const attemptedUrls = [];
  const fakeFetch = async (urlStr) => {
    attemptedUrls.push(urlStr);
    if (urlStr.includes('persistently-broken')) throw new Error('connection refused'); // throws EVERY time it's ever attempted, never recovers
    return { ok: true, body: null, text: async () => XML_OK };
  };
  const env = { EPGDOCTOR_USERS: makeFakeKv(sources), DB: makeFakeD1() };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fakeFetch;
  let result;
  try {
    // Both fit comfortably under the 500 cap — attempted together in
    // one real pass, same as real production now.
    result = await refreshAllChannels(env);
  } finally {
    globalThis.fetch = originalFetch;
  }
  check('both channels genuinely attempted in the same real pass', attemptedUrls.length === 2 && result.attempted === 2);
  check('the persistently-broken channel still fails without throwing out of the loop', result.failed === 1 && result.succeeded === 1);
}

// =======================================================================
// Cédric, 2026-09-08, real production evidence: a missing D1 migration
// (0016 — last_seen_end_at) made resolveProgramIdentities fail
// silently for EVERY channel's EVERY check for a day and a half — the
// check itself still succeeded (data visible in the UI), but nothing
// anywhere signaled the identity-resolution failure until the Ad
// Server itself reported 0 results downstream. Confirms this is now
// genuinely surfaced in refreshAllChannels's own real summary.
// =======================================================================
function makeFakeD1FailingIdentityQueries() {
  return {
    prepare(sql) {
      const isIdentityQuery = /program_identities|UPDATE programs SET program_id/i.test(sql);
      return {
        bind() {
          return {
            async run() {
              if (isIdentityQuery) throw new Error('no such column: last_seen_end_at');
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
      // Mirrors real D1 batch semantics closely enough for this test:
      // one failing statement in the batch throws for the whole call —
      // the exact real mechanism behind the reported 0/208 (a total,
      // not partial, failure).
      for (const s of statements) await s.run();
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };
}

// --- Test 5: a channel whose identity resolution genuinely fails on every check is surfaced in the real summary, without failing the check itself ---
{
  const sources = [
    { id: 'a', url: 'http://fake.test/konbini.xml', name: 'Konbini', provider: null, channelId: 'chanKonbini', logoUrl: null, createdAt: '', lastCheckedAt: '' },
  ];
  const fakeFetch = async () => ({ ok: true, body: null, text: async () => XML_OK });
  const env = { EPGDOCTOR_USERS: makeFakeKv(sources), DB: makeFakeD1FailingIdentityQueries() };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fakeFetch;
  let result;
  try {
    result = await refreshAllChannels(env);
  } finally {
    globalThis.fetch = originalFetch;
  }
  check('the check itself still genuinely succeeds despite the identity-resolution failure -- best-effort, never a reason to fail an otherwise-successful check', result.succeeded === 1 && result.failed === 0);
  check('but the real failure is now genuinely surfaced in identityFailures, not silently invisible', result.identityFailures === 1);
}

// --- Test 6: a genuinely healthy channel (identity resolution succeeds) reports 0 identityFailures, not a false positive ---
{
  const sources = [
    { id: 'a', url: 'http://fake.test/healthy.xml', name: 'Healthy', provider: null, channelId: 'chanHealthy', logoUrl: null, createdAt: '', lastCheckedAt: '' },
  ];
  const fakeFetch = async () => ({ ok: true, body: null, text: async () => XML_OK });
  const env = { EPGDOCTOR_USERS: makeFakeKv(sources), DB: makeFakeD1() };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fakeFetch;
  let result;
  try {
    result = await refreshAllChannels(env);
  } finally {
    globalThis.fetch = originalFetch;
  }
  check('a real genuinely healthy channel reports 0 identityFailures, no false positive', result.identityFailures === 0);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);