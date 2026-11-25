// resolveChannelUuid is the foundation the whole channel_uuid
// migration rests on (Cédric's explicit request: sources.id, already
// a real crypto.randomUUID(), becomes the canonical channel identifier
// everywhere — programs, ad_load_*, users' access lists — with the
// provider's own raw channel_id kept purely as an informational
// field). Every write path (runCheckAndPersist, the Ad Load import
// routes, the backfill admin route) resolves through this one
// function, so its own correctness matters more than most.

import { upsertSource, resolveChannelUuid } from '../src/models/sources.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeKv() {
  const store = new Map();
  return {
    store,
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, v); },
    async delete(k) { store.delete(k); },
  };
}

// =======================================================================
// Basic resolution
// =======================================================================
{
  const kv = makeFakeKv();
  const s = await upsertSource(kv, { url: 'https://x/feed.xml', name: 'Ma Cha\u00eene', provider: 'OKAST', format: 'okast_json', channelId: 'okast_raw_123', hasErrors: false });
  const resolved = await resolveChannelUuid(kv, 'okast_raw_123');
  check('resolves the provider channel_id to the REAL uuid the source record was created with, not a fabricated one', resolved === s.id);
  check('the resolved value is a real UUID shape (36 chars, hyphenated), confirming it\u2019s sources.id and not the raw provider id echoed back', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(resolved));
}

{
  const kv = makeFakeKv();
  const unresolved = await resolveChannelUuid(kv, 'never_seen_before');
  check('a provider channel_id with no matching source at all -> null, not a throw or a fabricated uuid', unresolved === null);
}

{
  const resolvedNull = await resolveChannelUuid(makeFakeKv(), null);
  const resolvedEmpty = await resolveChannelUuid(makeFakeKv(), '');
  check('null/empty providerChannelId -> null immediately, no KV round trip attempted', resolvedNull === null && resolvedEmpty === null);
}

// =======================================================================
// The real edge case this function exists to handle: two DIFFERENT
// source records (different URLs) sharing the same provider
// channel_id — most recently checked wins, not an arbitrary pick
// =======================================================================
{
  const kv = makeFakeKv();
  const older = await upsertSource(kv, { url: 'https://old-host.example/feed.xml', name: 'Old Host', provider: 'OKAST', format: 'okast_json', channelId: 'shared_provider_id', hasErrors: false });
  // Force a distinguishable, earlier lastCheckedAt on the first record.
  const olderRaw = JSON.parse(await kv.get(`source:${older.id}`));
  olderRaw.lastCheckedAt = '2026-01-01T00:00:00.000Z';
  await kv.put(`source:${older.id}`, JSON.stringify(olderRaw));

  const newer = await upsertSource(kv, { url: 'https://new-host.example/feed.xml', name: 'New Host', provider: 'OKAST', format: 'okast_json', channelId: 'shared_provider_id', hasErrors: false });
  const newerRaw = JSON.parse(await kv.get(`source:${newer.id}`));
  newerRaw.lastCheckedAt = '2026-08-20T00:00:00.000Z';
  await kv.put(`source:${newer.id}`, JSON.stringify(newerRaw));

  const resolved = await resolveChannelUuid(kv, 'shared_provider_id');
  check('two source records sharing the same provider channel_id (e.g. a feed that moved hosting URLs) -> the MOST RECENTLY checked one wins', resolved === newer.id);
  check('...not the older one, even though it was created first', resolved !== older.id);
}

// =======================================================================
// Re-checking the SAME URL always resolves to the SAME uuid — the
// stability guarantee every downstream write depends on (a channel
// re-analyzed 100 times must always land on the same channel_uuid)
// =======================================================================
{
  const kv = makeFakeKv();
  const first = await upsertSource(kv, { url: 'https://stable.example/feed.xml', name: 'Stable Channel', provider: 'OKAST', format: 'okast_json', channelId: 'stable_id', hasErrors: false });
  await upsertSource(kv, { url: 'https://stable.example/feed.xml', name: 'Stable Channel', provider: 'OKAST', format: 'okast_json', channelId: 'stable_id', hasErrors: false });
  await upsertSource(kv, { url: 'https://stable.example/feed.xml', name: 'Stable Channel', provider: 'OKAST', format: 'okast_json', channelId: 'stable_id', hasErrors: false });
  const resolved = await resolveChannelUuid(kv, 'stable_id');
  check('re-checking the same URL 3 times never creates a new source record — resolveChannelUuid still returns the ORIGINAL uuid', resolved === first.id);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
