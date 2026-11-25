// "Se connecter en tant que" (1.10.18): the master key holder gets a temporary session token
// for a user, without the user's password and without touching the account.
import { readFileSync } from 'node:fs';
import { createUser, updateUser, resolveAuth } from '../src/models/users.js';
import { handleImpersonateUser } from '../src/routes/auth.js';

let failures = 0;
const check = (l, c) => { console.log((c ? 'OK   ' : 'FAIL ') + '— ' + l); if (!c) failures++; };
const store = new Map(); const ttls = new Map();
const kv = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v, o) => { store.set(k, v); if (o && o.expirationTtl) ttls.set(k, o.expirationTtl); }, delete: async (k) => { store.delete(k); } };
const env = { EPGDOCTOR_USERS: kv, DOCTOR_KEY: 'MASTER' };
const ctx = { waitUntil() {} };
const req = (tok) => new Request('http://x/', { headers: { Authorization: 'Bearer ' + tok } });

const u = await createUser(kv, { name: 'Philippe', email: 'p@example.com' });
await updateUser(kv, u.id, { channelIds: ['c1'], canAddChannels: false });
const before = store.get('user:' + u.id);
const res = await handleImpersonateUser(new Request('http://x/', { method: 'POST' }), env, '/admin/users/' + u.id + '/impersonate');
const body = await res.json();
check('returns a token and the user identity', res.status === 200 && body.token && body.user.name === 'Philippe');
check('the token is not the permanent user token', body.token !== u.token);
check('the token expires by itself (8 h)', ttls.get('token:' + body.token) === 8 * 3600);
check('the account is not modified', store.get('user:' + u.id) === before);
const a = await resolveAuth(req(body.token), env, ctx);
check('the temporary token resolves to that user, never to master', a.authorized && !a.isMaster && a.name === 'Philippe' && a.canAddChannels === false && a.channelIds.length === 1);
await updateUser(kv, u.id, { active: false });
const off = await handleImpersonateUser(new Request('http://x/', { method: 'POST' }), env, '/admin/users/' + u.id + '/impersonate');
check('a deactivated user cannot be impersonated', off.status === 404);
const none = await handleImpersonateUser(new Request('http://x/', { method: 'POST' }), env, '/admin/users/nope/impersonate');
check('unknown user gives 404', none.status === 404);

const idx = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
check('the route sits under /admin/ (global master-only guard) and is not in the admin content exceptions', /\/admin\\\/users\\\/\[\^\/\]\+\\\/impersonate/.test(idx) && !/adminContentPath =[^;]*impersonate/.test(idx));
const users = readFileSync(new URL('../src/frontend/client/users.js', import.meta.url), 'utf8');
check('users list has the button and the handler', users.includes('users_impersonate') && users.includes('window.impersonateUser'));
const auth = readFileSync(new URL('../src/frontend/client/auth.js', import.meta.url), 'utf8');
check('the session line offers to go back, and logout forgets the backup', auth.includes('session_impersonation_back') && /removeItem\(IMPERSONATION_BACKUP_KEY\)/.test(auth));
if (failures) { console.log('\n' + failures + ' FAILED'); process.exit(1); }
console.log('\nAll checks passed.');
