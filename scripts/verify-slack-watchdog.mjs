// 1.10.20: Slack watchdog (stuck cron, stale channels, D1 size) and the access/account audit.
import { runWatchdog, d1Level } from '../src/lib/watchdog.js';
import { createUser, updateUser } from '../src/models/users.js';
import { handleUsers } from '../src/routes/users.js';
import { handleImpersonateUser } from '../src/routes/auth.js';

let failures = 0;
const check = (l, c) => { console.log((c ? 'OK   ' : 'FAIL ') + '— ' + l); if (!c) failures++; };
const mkKv = (init = {}) => { const m = new Map(Object.entries(init)); return { m, get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); } }; };
const sent = [];
const SLACK = { fetch: async (url, init) => { sent.push(JSON.parse(init.body)); return new Response('{}'); } };
const hoursAgo = (h) => new Date(Date.now() - h * 3600 * 1000).toISOString();
const quiet = () => { const o = console.error; console.error = () => {}; return () => { console.error = o; }; };

// ---- watchdog ----
const src = (id, name, last) => JSON.stringify({ id, name, channelId: 'ch-' + id, url: 'http://x/' + id, lastCheckedAt: last });
const kv = mkKv({
  'sources:index': JSON.stringify(['a', 'b']),
  'source:a': src('a', 'Fresh', hoursAgo(2)),
  'source:b': src('b', 'Old', hoursAgo(40)),
  cron_log: JSON.stringify([
    { id: 'r1', kind: 'channel-refresh', started_at: hoursAgo(30), completed_at: hoursAgo(30), result: {}, error: null },
    { id: 'r2', kind: 'retention-cleanup', started_at: hoursAgo(3), completed_at: null, result: null, error: null },
    { id: 'r3', kind: 'channel-refresh', started_at: hoursAgo(0.2), completed_at: null, result: null, error: null },
  ]),
});
const DB = { prepare: () => ({ run: async () => ({ meta: { size_after: 380 * 1024 * 1024 } }) }) };
const env = { EPGDOCTOR_USERS: kv, SLACK, DB, MCP_RESOURCE_URL: 'https://e.example/mcp', D1_LIMIT_MB: '500' };
let r = await runWatchdog(env);
check('stuck run (> 1 h) alerted, a run started 12 min ago is not', r.stuck === 1 && sent.some((m) => m.event === 'cron.stuck' && m.lines.length === 1 && /retention-cleanup/.test(m.lines[0])));
check('stale channel (> 36 h) alerted, the fresh one is not', sent.some((m) => m.event === 'channel.stale' && m.lines.length === 1 && /Old/.test(m.lines[0])));
check('D1 at 76 % gives a warning', sent.some((m) => m.event === 'd1.size_high' && m.level === 'warning') && r.d1Level === 'warning');
const n1 = sent.length;
await runWatchdog(env);
check('same state an hour later: silence', sent.length === n1);
kv.m.set('source:b', src('b', 'Old', hoursAgo(1)));
await runWatchdog(env);
check('stale channel refreshed: one recovery message', sent.length === n1 + 1 && sent[sent.length - 1].event === 'channel.stale_recovered');
const DB2 = { prepare: () => ({ run: async () => ({ meta: { size_after: 100 * 1024 * 1024 } }) }) };
await runWatchdog({ ...env, DB: DB2 });
check('D1 back under 70 %: one ok message', sent[sent.length - 1].event === 'd1.size_ok');
await runWatchdog({ ...env, DB: { prepare: () => ({ run: async () => ({ meta: { size_after: 470 * 1024 * 1024 } }) }) } });
check('D1 at 94 % is an error', sent[sent.length - 1].level === 'error');
check('d1Level thresholds', d1Level(349, 500) === 'ok' && d1Level(350, 500) === 'warning' && d1Level(450, 500) === 'critical');
const restore = quiet();
const broken = await runWatchdog({ EPGDOCTOR_USERS: { get: async () => { throw new Error('kv down'); }, put: async () => { throw new Error('kv down'); } }, SLACK });
restore();
check('KV failure: never throws', broken && typeof broken.stuck === 'number');
check('no binding: runs without error', (await runWatchdog({ EPGDOCTOR_USERS: mkKv() })).stuck === 0);

// ---- audit ----
const ukv = mkKv();
const uenv = { EPGDOCTOR_USERS: ukv, SLACK, MCP_RESOURCE_URL: 'https://e.example/mcp' };
const pending = [];
const ctx = { waitUntil: (p) => pending.push(p) };
const call = async (method, path, body) => { const res = await handleUsers(new Request('http://x' + path, { method, body: body ? JSON.stringify(body) : undefined }), uenv, path, ctx); await Promise.all(pending.splice(0)); return res; };
sent.length = 0;
const created = await (await call('POST', '/admin/users', { name: 'Philippe', email: 'p@example.com' })).json();
check('account created: audit message without e-mail', sent.length === 1 && sent[0].event === 'user.created' && !JSON.stringify(sent[0]).includes('example.com'));
const id = created.user.id;
await call('PATCH', '/admin/users/' + id, { isAdmin: true });
check('admin right granted: warning', sent[sent.length - 1].event === 'user.admin_granted' && sent[sent.length - 1].level === 'warning');
const n2 = sent.length;
await call('PATCH', '/admin/users/' + id, { isAdmin: true, name: 'Philippe G' });
check('same value again: no message', sent.length === n2);
await call('PATCH', '/admin/users/' + id, { isAdmin: false });
check('admin right revoked', sent[sent.length - 1].event === 'user.admin_revoked');
await call('PATCH', '/admin/users/' + id, { active: false });
check('deactivated', sent[sent.length - 1].event === 'user.deactivated');
await call('PATCH', '/admin/users/' + id, { active: true });
await call('PATCH', '/admin/users/' + id, { regenerateToken: true });
check('token regenerated, and the token value is never in the message', sent[sent.length - 1].event === 'user.token_regenerated' && !JSON.stringify(sent[sent.length - 1]).includes('epgd_'));
const imp = await handleImpersonateUser(new Request('http://x', { method: 'POST' }), uenv, '/admin/users/' + id + '/impersonate', ctx);
await Promise.all(pending.splice(0));
const impBody = await imp.json();
check('impersonation: one warning, no token in it', sent[sent.length - 1].event === 'auth.impersonation' && !JSON.stringify(sent[sent.length - 1]).includes(impBody.token));
await call('DELETE', '/admin/users/' + id);
check('account deleted: warning with the name', sent[sent.length - 1].event === 'user.deleted' && /Philippe/.test(sent[sent.length - 1].title));
const quietEnv = { EPGDOCTOR_USERS: mkKv() };
const r2 = await handleUsers(new Request('http://x/admin/users', { method: 'POST', body: JSON.stringify({ name: 'NoSlack' }) }), quietEnv, '/admin/users', undefined);
check('without binding and without ctx the route still works', r2.status === 201);
if (failures) { console.log('\n' + failures + ' FAILED'); process.exit(1); }
console.log('\nAll checks passed.');
