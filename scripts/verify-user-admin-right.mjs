// Droit admin par utilisateur (Cédric, 2026-10-21).
import { createUser, updateUser, resolveAuth } from '../src/models/users.js';
import { handleChannelStreamSessions } from '../src/routes/stream.js';

let failures = 0;
function check(l, c) { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) failures++; }
const store = new Map();
const kv = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); } };
const env = { EPGDOCTOR_USERS: kv, DOCTOR_KEY: 'MASTER' };
const ctx = { waitUntil() {} };
const req = (tok) => new Request('http://x/', { headers: { Authorization: 'Bearer ' + tok } });

const u = await createUser(kv, 'Alice', 'alice@example.com');
check('a new user is NOT admin by default', u.isAdmin === false);
check('resolveAuth: plain user is not admin', (await resolveAuth(req(u.token), env, ctx)).isAdmin === false);
await updateUser(kv, u.id, { isAdmin: true });
const a = await resolveAuth(req(u.token), env, ctx);
check('after the right is granted: admin, but still not master', a.isAdmin === true && a.isMaster === false);
check('the master key is always admin', (await resolveAuth(req('MASTER'), env, ctx)).isAdmin === true);
// legacy record without the field
store.set('user:' + u.id, JSON.stringify({ ...JSON.parse(store.get('user:' + u.id)), isAdmin: undefined }));
check('a legacy record without the field is not admin (never by omission)', (await resolveAuth(req(u.token), env, ctx)).isAdmin === false);
await updateUser(kv, u.id, { isAdmin: true });
await updateUser(kv, u.id, { isAdmin: false });
check('the right can be revoked', (await resolveAuth(req(u.token), env, ctx)).isAdmin === false);
check('a patch without isAdmin leaves it untouched', (await (async () => { await updateUser(kv, u.id, { isAdmin: true }); await updateUser(kv, u.id, { name: 'Alice B' }); return (await resolveAuth(req(u.token), env, ctx)).isAdmin; })()) === true);
const r = await handleChannelStreamSessions(new Request('http://x/'), {}, { isMaster: false, isAdmin: false }, new URL('http://x/?channel_id=c'));
check('stream routes refuse a non-admin', r.status === 403);
console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' FAILED');
process.exit(failures === 0 ? 0 : 1);
