import { listSources } from '../src/models/sources.js';
import { listUsers } from '../src/models/users.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// A fake KV whose .get() takes a real, fixed amount of wall-clock time
// (setTimeout, not just a resolved Promise) — this is what actually
// proves parallel vs sequential reads, not just that the function
// still returns correct data. A purely synchronous fake KV would pass
// even with the old sequential for-await loop, since there'd be no
// real latency for sequentiality to compound.
const READ_LATENCY_MS = 20;
function makeFakeKv(records) {
  const store = new Map(Object.entries(records));
  let getCalls = 0;
  return {
    async get(key) {
      getCalls++;
      await new Promise((resolve) => setTimeout(resolve, READ_LATENCY_MS));
      return store.has(key) ? store.get(key) : null;
    },
    async put(key, value) {
      store.set(key, value);
    },
    async delete(key) {
      store.delete(key);
    },
    _getCallCount: () => getCalls,
  };
}

// --- The actual performance fix: N sources should take roughly ONE
// round of read latency, not N rounds. A generous threshold (3x one
// round) keeps this robust against timer jitter in CI while still
// failing hard if the old sequential loop regresses. ---
{
  const N = 25;
  const ids = Array.from({ length: N }, (_, i) => 'src' + i);
  const records = { 'sources:index': JSON.stringify(ids) };
  for (const id of ids) {
    records['source:' + id] = JSON.stringify({ id, url: 'https://x/' + id, name: 'Channel ' + id, provider: null, format: null, channelId: 'chan-' + id, logoUrl: null, playerUrl: null, createdAt: '2026-08-01T00:00:00.000Z', lastCheckedAt: '2026-08-20T00:00:00.000Z' });
  }
  const kv = makeFakeKv(records);

  const start = Date.now();
  const result = await listSources(kv);
  const elapsed = Date.now() - start;

  check('returns all ' + N + ' sources correctly despite the parallel fetch', result.length === N);
  // Sequential would take N * READ_LATENCY_MS (25 * 20 = 500ms) — the
  // threshold here is HALF of that, a generous margin that still fails
  // hard if this ever regresses back to a sequential loop, without
  // being so tight that ordinary timer-scheduling jitter (many
  // concurrent setTimeout callbacks) makes the test flaky.
  const sequentialWouldTake = N * READ_LATENCY_MS;
  check('25 sources complete in well under half of what a sequential loop would take (parallel reads) — took ' + elapsed + 'ms vs. ' + sequentialWouldTake + 'ms sequential', elapsed < sequentialWouldTake / 2);
}

// --- listUsers: same fix, same proof ---
{
  const N = 15;
  const ids = Array.from({ length: N }, (_, i) => 'u' + i);
  const records = { 'users:index': JSON.stringify(ids) };
  for (const id of ids) {
    records['user:' + id] = JSON.stringify({ id, name: 'User ' + id, email: null, token: 't-' + id, active: true, channelIds: null, canAddChannels: true, lastUsedAt: null });
  }
  const kv = makeFakeKv(records);

  const start = Date.now();
  const result = await listUsers(kv);
  const elapsed = Date.now() - start;

  check('returns all ' + N + ' users correctly despite the parallel fetch', result.length === N);
  const sequentialWouldTake = N * READ_LATENCY_MS;
  check('15 users complete in well under half of what a sequential loop would take (parallel reads) — took ' + elapsed + 'ms vs. ' + sequentialWouldTake + 'ms sequential', elapsed < sequentialWouldTake / 2);
}

// --- Correctness preserved: listSources' own dedup/sort/stale-cleanup behavior is unaffected by the parallel fetch ---
{
  const records = {
    'sources:index': JSON.stringify(['a', 'b', 'c']),
    'source:a': JSON.stringify({ id: 'a', url: 'https://same-url/', name: 'Zebra Channel', lastCheckedAt: '2026-08-10T00:00:00.000Z' }),
    'source:b': JSON.stringify({ id: 'b', url: 'https://same-url/', name: 'Zebra Channel (dup)', lastCheckedAt: '2026-08-20T00:00:00.000Z' }), // same URL, checked MORE recently -> should win
    'source:c': JSON.stringify({ id: 'c', url: 'https://other-url/', name: 'Alpha Channel', lastCheckedAt: '2026-08-15T00:00:00.000Z' }),
  };
  const kv = makeFakeKv(records);
  const result = await listSources(kv);

  check('duplicate-URL dedup still works after parallelizing the reads: 2 distinct URLs remain, not 3', result.length === 2);
  check('the MORE RECENTLY checked duplicate wins (source b, not source a)', result.some((s) => s.id === 'b') && !result.some((s) => s.id === 'a'));
  check('sorted alphabetically by name (Alpha before Zebra) still works', result[0].name === 'Alpha Channel' && result[1].name.startsWith('Zebra'));

  // The stale duplicate should have been cleaned up in KV too (self-healing dedup, unaffected by parallelizing the initial read).
  const staleRaw = await kv.get('source:a');
  check('the losing duplicate (source a) was actually deleted from KV, not just excluded from this response', staleRaw === null);
}

// --- Missing/deleted records mid-index (a raw KV get returning null for a stale id) don't crash or produce a hole ---
{
  const records = {
    'sources:index': JSON.stringify(['x', 'y-deleted', 'z']),
    'source:x': JSON.stringify({ id: 'x', url: 'https://x/', name: 'X Channel', lastCheckedAt: null }),
    // 'source:y-deleted' deliberately absent — index still references it (stale index entry)
    'source:z': JSON.stringify({ id: 'z', url: 'https://z/', name: 'Z Channel', lastCheckedAt: null }),
  };
  const kv = makeFakeKv(records);
  const result = await listSources(kv);
  check('a stale index entry pointing at a deleted record is silently skipped, not a crash or a null entry', result.length === 2 && result.every((s) => s != null));
}

// --- Empty index -> empty result, no throw, no wasted parallel fetch of zero items ---
{
  const kv = makeFakeKv({ 'sources:index': JSON.stringify([]) });
  const result = await listSources(kv);
  check('empty index -> empty array, no throw', Array.isArray(result) && result.length === 0);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
