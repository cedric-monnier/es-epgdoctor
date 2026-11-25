import { createUser, updateUser, listOnlineUsers } from '../src/models/users.js';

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

const NOW = Date.parse('2026-08-22T12:00:00.000Z');

// --- Test 1: within the 5-minute window -> online ---
{
  const kv = makeFakeKv();
  const u = await createUser(kv, { name: 'Alice', email: null });
  await setLastUsed(kv, u.id, NOW - 60000); // 1 min ago
  const online = await listOnlineUsers(kv, NOW);
  check('active within 5 min -> counted as online', online.some((x) => x.name === 'Alice'));
}

// --- Test 2: outside the 5-minute window -> offline ---
{
  const kv = makeFakeKv();
  const u = await createUser(kv, { name: 'Bob', email: null });
  await setLastUsed(kv, u.id, NOW - 10 * 60000); // 10 min ago
  const online = await listOnlineUsers(kv, NOW);
  check('last active 10 min ago -> NOT counted as online', !online.some((x) => x.name === 'Bob'));
}

// --- Test 3: exactly at the boundary (just under 5 min) vs just over ---
{
  const kv = makeFakeKv();
  const uUnder = await createUser(kv, { name: 'JustUnder', email: null });
  await setLastUsed(kv, uUnder.id, NOW - (5 * 60000 - 1000)); // 4:59 ago
  const uOver = await createUser(kv, { name: 'JustOver', email: null });
  await setLastUsed(kv, uOver.id, NOW - (5 * 60000 + 1000)); // 5:01 ago
  const online = await listOnlineUsers(kv, NOW);
  check('just under the 5-minute boundary -> online', online.some((x) => x.name === 'JustUnder'));
  check('just over the 5-minute boundary -> offline', !online.some((x) => x.name === 'JustOver'));
}

// --- Test 4: recently active but DISABLED user -> never counted, regardless of recency ---
{
  const kv = makeFakeKv();
  const u = await createUser(kv, { name: 'Disabled Recent', email: null });
  await setLastUsed(kv, u.id, NOW - 30000); // 30 sec ago — very recent
  await updateUser(kv, u.id, { active: false });
  const online = await listOnlineUsers(kv, NOW);
  check('disabled user with very recent activity -> NOT counted as online', !online.some((x) => x.name === 'Disabled Recent'));
}

// --- Test 5: a user who has NEVER made an authenticated request (lastUsedAt: null) -> not online ---
{
  const kv = makeFakeKv();
  await createUser(kv, { name: 'Never Logged In', email: null }); // lastUsedAt defaults to null on creation
  const online = await listOnlineUsers(kv, NOW);
  check('a user who never authenticated (lastUsedAt: null) -> not counted as online', !online.some((x) => x.name === 'Never Logged In'));
}

// --- Test 6: multiple genuinely online users are all returned ---
{
  const kv = makeFakeKv();
  const u1 = await createUser(kv, { name: 'Online1', email: null });
  const u2 = await createUser(kv, { name: 'Online2', email: null });
  await setLastUsed(kv, u1.id, NOW - 60000);
  await setLastUsed(kv, u2.id, NOW - 120000);
  const online = await listOnlineUsers(kv, NOW);
  check('both genuinely-active users are returned together', online.length === 2 && online.some((x) => x.name === 'Online1') && online.some((x) => x.name === 'Online2'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
