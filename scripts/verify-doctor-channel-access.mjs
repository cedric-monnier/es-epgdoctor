import { handleDoctor } from '../src/routes/doctor.js';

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
    async get(key) { return store.has(key) ? store.get(key) : null; },
    async put(key, value) { store.set(key, value); },
    async delete(key) { store.delete(key); },
  };
}

function makeFakeD1() {
  return {
    prepare() {
      return { bind() { return { async run() { return { meta: { changes: 1 } }; }, async all() { return { results: [] }; } }; } };
    },
    async batch(statements) {
      for (const s of statements) await s.run();
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };
}

function xmlFor(channelId) {
  return `<?xml version="1.0"?><tv><channel id="${channelId}"><display-name>${channelId}</display-name></channel>
<programme start="2026-08-21T10:00:00.000+0000" stop="2026-08-21T10:30:00.000+0000" channel="${channelId}"><title lang="en">Show</title></programme></tv>`;
}

function makeRequest(bodyObj) {
  return { json: async () => bodyObj };
}

async function withFetch(xml, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, body: null, text: async () => xml });
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

// --- Test 1: a genuinely NEW channel, user has canAddChannels: false -> 403 ---
{
  const env = { EPGDOCTOR_USERS: makeFakeKv([]), DB: makeFakeD1() };
  const auth = { authorized: true, isMaster: false, channelIds: null, canAddChannels: false };
  const res = await withFetch(xmlFor('brandNewChan'), () => handleDoctor(makeRequest({ url: 'http://fake.test/new.xml' }), env, auth));
  check('new channel + no add permission -> 403', res.status === 403);
}

// --- Test 2: a genuinely NEW channel, user HAS canAddChannels: true -> succeeds ---
{
  const env = { EPGDOCTOR_USERS: makeFakeKv([]), DB: makeFakeD1() };
  const auth = { authorized: true, isMaster: false, channelIds: null, canAddChannels: true };
  const res = await withFetch(xmlFor('brandNewChan2'), () => handleDoctor(makeRequest({ url: 'http://fake.test/new2.xml' }), env, auth));
  check('new channel + HAS add permission -> 200', res.status === 200);
}

// --- Test 3: an EXISTING channel already in the user's allow-list, user has canAddChannels: false -> still succeeds (re-checking a permitted channel is not "adding") ---
{
  const existingSource = { id: 's1', url: 'http://fake.test/existing.xml', name: 'Existing', channelId: 'chanKnown', provider: null, logoUrl: null, createdAt: '', lastCheckedAt: '' };
  const env = { EPGDOCTOR_USERS: makeFakeKv([existingSource]), DB: makeFakeD1() };
  const auth = { authorized: true, isMaster: false, channelIds: ['chanKnown'], canAddChannels: false };
  const res = await withFetch(xmlFor('chanKnown'), () => handleDoctor(makeRequest({ url: 'http://fake.test/existing.xml' }), env, auth));
  check('re-checking an EXISTING, PERMITTED channel succeeds even without add rights', res.status === 200);
}

// --- Test 4: an EXISTING channel NOT in the user's allow-list -> 403, regardless of canAddChannels ---
{
  const existingSource = { id: 's1', url: 'http://fake.test/other.xml', name: 'Other', channelId: 'chanOther', provider: null, logoUrl: null, createdAt: '', lastCheckedAt: '' };
  const env = { EPGDOCTOR_USERS: makeFakeKv([existingSource]), DB: makeFakeD1() };
  const authNoAdd = { authorized: true, isMaster: false, channelIds: ['chanSomethingElse'], canAddChannels: false };
  const resNoAdd = await withFetch(xmlFor('chanOther'), () => handleDoctor(makeRequest({ url: 'http://fake.test/other.xml' }), env, authNoAdd));
  check('existing channel outside allow-list -> 403 (canAddChannels:false)', resNoAdd.status === 403);

  const authWithAdd = { authorized: true, isMaster: false, channelIds: ['chanSomethingElse'], canAddChannels: true };
  const resWithAdd = await withFetch(xmlFor('chanOther'), () => handleDoctor(makeRequest({ url: 'http://fake.test/other.xml' }), env, authWithAdd));
  check('existing channel outside allow-list -> STILL 403 even WITH add rights (visibility trumps add-permission)', resWithAdd.status === 403);
}

// --- Test 5: unrestricted auth (channelIds: null) is never blocked, whether the channel is new or existing ---
{
  const env = { EPGDOCTOR_USERS: makeFakeKv([]), DB: makeFakeD1() };
  const auth = { authorized: true, isMaster: true, channelIds: null, canAddChannels: true };
  const res = await withFetch(xmlFor('anyChanAtAll'), () => handleDoctor(makeRequest({ url: 'http://fake.test/any.xml' }), env, auth));
  check('unrestricted (master) auth -> always 200', res.status === 200);
}

// --- Test 6: content-paste path (no url) is covered by the SAME enforcement, not bypassable by omitting the url ---
{
  const env = { EPGDOCTOR_USERS: makeFakeKv([]), DB: makeFakeD1() };
  const auth = { authorized: true, isMaster: false, channelIds: null, canAddChannels: false };
  const res = await handleDoctor(makeRequest({ content: xmlFor('pastedNewChan') }), env, auth);
  check('content-paste (no url) for a new channel is ALSO blocked without add rights — not a loophole', res.status === 403);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
