import { handleChannelHistory, handleChannelDna, handleChannelHeatmap, handleChannelRefresh } from '../src/routes/programs.js';
import { handleListSources } from '../src/routes/sources.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeD1() {
  return {
    prepare() {
      return {
        bind() {
          return {
            async run() { return { meta: { changes: 1 } }; },
            async all() { return { results: [] }; }, // empty is fine — these tests check ACCESS CONTROL, not data correctness (covered elsewhere)
          };
        },
      };
    },
  };
}

function makeFakeKv(sources) {
  const store = new Map();
  store.set('sources:index', JSON.stringify(sources.map((s) => s.id)));
  for (const s of sources) store.set(`source:${s.id}`, JSON.stringify(s));
  return {
    async get(key) { return store.has(key) ? store.get(key) : null; },
    async put(key, value) { store.set(key, value); },
    async delete(key) { store.delete(key); },
  };
}

function fakeUrl(params) {
  const u = new URL('http://x/route');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u;
}

const restrictedAuth = { authorized: true, isMaster: false, channelIds: ['chanAllowed'], canAddChannels: true };
const unrestrictedAuth = { authorized: true, isMaster: true, channelIds: null, canAddChannels: true };

// --- handleChannelHistory ---
{
  const env = { DB: makeFakeD1() };
  const forbidden = await handleChannelHistory({}, env, fakeUrl({ channel_id: 'chanForbidden', since: '2026-08-01T00:00:00Z', until: '2026-08-02T00:00:00Z' }), restrictedAuth);
  check('handleChannelHistory: forbidden channel -> 403', forbidden.status === 403);

  const allowed = await handleChannelHistory({}, env, fakeUrl({ channel_id: 'chanAllowed', since: '2026-08-01T00:00:00Z', until: '2026-08-02T00:00:00Z' }), restrictedAuth);
  check('handleChannelHistory: allowed channel -> 200', allowed.status === 200);

  const unrestricted = await handleChannelHistory({}, env, fakeUrl({ channel_id: 'chanAnything', since: '2026-08-01T00:00:00Z', until: '2026-08-02T00:00:00Z' }), unrestrictedAuth);
  check('handleChannelHistory: unrestricted auth -> 200 for any channel', unrestricted.status === 200);
}

// --- handleChannelDna ---
{
  const env = { DB: makeFakeD1() };
  const forbidden = await handleChannelDna({}, env, fakeUrl({ channel_id: 'chanForbidden', range: '90d' }), restrictedAuth);
  check('handleChannelDna: forbidden channel -> 403', forbidden.status === 403);

  const allowed = await handleChannelDna({}, env, fakeUrl({ channel_id: 'chanAllowed', range: '90d' }), restrictedAuth);
  check('handleChannelDna: allowed channel -> 200', allowed.status === 200);
}

// --- handleChannelHeatmap ---
{
  const env = { DB: makeFakeD1() };
  const forbidden = await handleChannelHeatmap({}, env, fakeUrl({ channel_id: 'chanForbidden', week_start: '2026-08-17' }), restrictedAuth);
  check('handleChannelHeatmap: forbidden channel -> 403', forbidden.status === 403);

  const allowed = await handleChannelHeatmap({}, env, fakeUrl({ channel_id: 'chanAllowed', week_start: '2026-08-17' }), restrictedAuth);
  check('handleChannelHeatmap: allowed channel -> 200', allowed.status === 200);
}

// --- handleChannelRefresh — 403 must fire BEFORE attempting any fetch of the source URL ---
{
  const sources = [
    { id: 's1', url: 'http://fake.test/allowed.xml', name: 'Allowed', channelId: 'chanAllowed', provider: null, logoUrl: null, createdAt: '', lastCheckedAt: '' },
    { id: 's2', url: 'http://fake.test/forbidden.xml', name: 'Forbidden', channelId: 'chanForbidden', provider: null, logoUrl: null, createdAt: '', lastCheckedAt: '' },
  ];
  const env = { EPGDOCTOR_USERS: makeFakeKv(sources), DB: makeFakeD1() };

  let fetchCalled = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { fetchCalled = true; return { ok: true, body: null, text: async () => '<?xml version="1.0"?><tv><channel id="c1"><display-name>T</display-name></channel></tv>' }; };

  const forbiddenReq = { json: async () => ({ channel_id: 'chanForbidden' }) };
  let forbidden;
  try {
    forbidden = await handleChannelRefresh(forbiddenReq, env, restrictedAuth);
  } finally {
    globalThis.fetch = originalFetch;
  }
  check('handleChannelRefresh: forbidden channel -> 403', forbidden.status === 403);
  check('handleChannelRefresh: forbidden channel -> fetch was NEVER attempted (403 fires before touching the network)', fetchCalled === false);
}

// --- handleListSources — filters the returned list ---
{
  const sources = [
    { id: 's1', url: 'http://x/a.xml', name: 'Allowed Chan', channelId: 'chanAllowed', provider: null, logoUrl: null, createdAt: '', lastCheckedAt: '' },
    { id: 's2', url: 'http://x/b.xml', name: 'Forbidden Chan', channelId: 'chanForbidden', provider: null, logoUrl: null, createdAt: '', lastCheckedAt: '' },
    { id: 's3', url: 'http://x/c.xml', name: 'No Channel Yet', channelId: null, provider: null, logoUrl: null, createdAt: '', lastCheckedAt: '' },
  ];
  const env = { EPGDOCTOR_USERS: makeFakeKv(sources) };

  const restrictedRes = await handleListSources({}, env, restrictedAuth);
  const restrictedBody = JSON.parse(await restrictedRes.text());
  check('handleListSources: restricted auth sees only the 1 allowed source', restrictedBody.sources.length === 1 && restrictedBody.sources[0].channelId === 'chanAllowed');

  const unrestrictedRes = await handleListSources({}, env, unrestrictedAuth);
  const unrestrictedBody = JSON.parse(await unrestrictedRes.text());
  check('handleListSources: unrestricted auth sees all 3 sources unfiltered', unrestrictedBody.sources.length === 3);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
