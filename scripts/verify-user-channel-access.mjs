import { createUser, updateUser, resolveAuth } from '../src/models/users.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeKv() {
  const store = new Map();
  return {
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, v); },
    async delete(k) { store.delete(k); },
  };
}

function makeRequest(token) {
  const headers = new Map(token ? [['Authorization', 'Bearer ' + token]] : []);
  return { headers: { get: (k) => headers.get(k) || null } };
}

const fakeCtx = { waitUntil: () => {} };
const env = (kv) => ({ EPGDOCTOR_USERS: kv, DOCTOR_KEY: 'master123' });

// --- Test 1: a brand-new user defaults to fully unrestricted ---
{
  const kv = makeFakeKv();
  const created = await createUser(kv, { name: 'Alice', email: null });
  check('new user: channelIds defaults to null (sees everything)', created.channelIds === null);
  check('new user: canAddChannels defaults to true', created.canAddChannels === true);

  const auth = await resolveAuth(makeRequest(created.token), env(kv), fakeCtx);
  check('resolveAuth for a new user reflects the same unrestricted defaults', auth.channelIds === null && auth.canAddChannels === true);
}

// --- Test 2: restricting a user via updateUser persists and resolves correctly ---
{
  const kv = makeFakeKv();
  const created = await createUser(kv, { name: 'Bob', email: null });
  await updateUser(kv, created.id, { channelIds: ['chanA', 'chanB'], canAddChannels: false });

  const auth = await resolveAuth(makeRequest(created.token), env(kv), fakeCtx);
  check('restricted user: channelIds correctly resolved', JSON.stringify(auth.channelIds) === JSON.stringify(['chanA', 'chanB']));
  check('restricted user: canAddChannels correctly resolved to false', auth.canAddChannels === false);
}

// --- Test 3: explicitly clearing a restriction (channelIds: null) reverts to unrestricted, not just omission ---
{
  const kv = makeFakeKv();
  const created = await createUser(kv, { name: 'Carol', email: null });
  await updateUser(kv, created.id, { channelIds: ['chanA'] });
  await updateUser(kv, created.id, { channelIds: null });

  const auth = await resolveAuth(makeRequest(created.token), env(kv), fakeCtx);
  check('explicit null clear reverts channelIds to unrestricted', auth.channelIds === null);
}

// --- Test 4: THE CRITICAL backward-compatibility case — a user record created BEFORE these fields existed, with no trace of them in KV at all ---
{
  const kv = makeFakeKv();
  const legacyUser = { id: 'legacy1', name: 'Legacy User', email: null, token: 'epgd_legacytoken123', active: true, createdAt: '2026-01-01T00:00:00.000Z', lastUsedAt: null };
  await kv.put('user:legacy1', JSON.stringify(legacyUser)); // note: NO channelIds/canAddChannels keys at all
  await kv.put('token:epgd_legacytoken123', 'legacy1');

  const auth = await resolveAuth(makeRequest('epgd_legacytoken123'), env(kv), fakeCtx);
  check('pre-existing user (fields entirely absent from KV) resolves to UNRESTRICTED, not locked out', auth.authorized === true && auth.channelIds === null && auth.canAddChannels === true);
}

// --- Test 5: the master key is ALWAYS fully unrestricted, regardless of any KV state ---
{
  const kv = makeFakeKv();
  const auth = await resolveAuth(makeRequest('master123'), env(kv), fakeCtx);
  check('master key: authorized and isMaster', auth.authorized === true && auth.isMaster === true);
  check('master key: channelIds null, canAddChannels true, unconditionally', auth.channelIds === null && auth.canAddChannels === true);
}

// --- Test 6: an inactive (disabled) user is still fully rejected, restriction fields don't leak through a rejected auth ---
{
  const kv = makeFakeKv();
  const created = await createUser(kv, { name: 'Disabled', email: null });
  await updateUser(kv, created.id, { active: false, channelIds: ['chanA'] });
  const auth = await resolveAuth(makeRequest(created.token), env(kv), fakeCtx);
  check('disabled user: not authorized at all', auth.authorized === false);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
