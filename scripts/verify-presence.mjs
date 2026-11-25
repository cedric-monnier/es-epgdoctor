import { handlePresence } from '../src/routes/users.js';
import { createUser } from '../src/models/users.js';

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

async function setLastUsed(kv, id, ms) {
  const raw = JSON.parse(kv.store.get('user:' + id));
  raw.lastUsedAt = new Date(ms).toISOString();
  kv.store.set('user:' + id, JSON.stringify(raw));
}

// --- Test 1: master session -> gets both count AND per-user detail (name/email/lastUsedAt) ---
{
  const kv = makeFakeKv();
  const u1 = await createUser(kv, { name: 'Alice', email: 'alice@example.com' });
  const u2 = await createUser(kv, { name: 'Bob', email: null });
  await setLastUsed(kv, u1.id, Date.now() - 60000);
  await setLastUsed(kv, u2.id, Date.now() - 60000);

  const env = { EPGDOCTOR_USERS: kv };
  const masterAuth = { authorized: true, isMaster: true };
  const res = await handlePresence({}, env, masterAuth);
  const body = await res.json();
  console.log('master response:', body);
  check('master: count is correct', body.count === 2);
  check('master: users array is present and correct', Array.isArray(body.users) && body.users.some((u) => u.name === 'Alice') && body.users.some((u) => u.name === 'Bob'));
  const alice = body.users.find((u) => u.name === 'Alice');
  check('master: real email is genuinely included per user, not just the name', alice.email === 'alice@example.com');
  check('master: real lastUsedAt is genuinely included per user', typeof alice.lastUsedAt === 'string' && !Number.isNaN(Date.parse(alice.lastUsedAt)));
  const bob = body.users.find((u) => u.name === 'Bob');
  check('master: a real user with no email genuinely reports null, not undefined or a crash', bob.email === null);
}

// --- Test 2: non-master (per-user) session -> gets count but users is null, never leaks ---
{
  const kv = makeFakeKv();
  const u1 = await createUser(kv, { name: 'Carol', email: null });
  await setLastUsed(kv, u1.id, Date.now() - 60000);

  const env = { EPGDOCTOR_USERS: kv };
  const userAuth = { authorized: true, isMaster: false };
  const res = await handlePresence({}, env, userAuth);
  const body = await res.json();
  console.log('non-master response:', body);
  check('non-master: count is still correct', body.count === 1);
  check('non-master: users is explicitly null, not the actual list', body.users === null);
}

// --- Test 3: even when the requester THEMSELVES is the only online user, a non-master request still gets no detail ---
{
  const kv = makeFakeKv();
  const self = await createUser(kv, { name: 'Self Requester', email: null });
  await setLastUsed(kv, self.id, Date.now() - 10000);

  const env = { EPGDOCTOR_USERS: kv };
  const selfAuth = { authorized: true, isMaster: false };
  const res = await handlePresence({}, env, selfAuth);
  const body = await res.json();
  check('non-master requester sees the count (including themselves)', body.count === 1);
  check('but still never receives per-user detail, even for their own record', body.users === null);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
