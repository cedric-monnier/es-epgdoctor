// 1.10.21: daily Slack digest — only when there is something to say.
import { buildDigest, runDigest } from '../src/lib/digest.js';
let failures = 0;
const check = (l, c) => { console.log((c ? 'OK   ' : 'FAIL ') + '— ' + l); if (!c) failures++; };
const mkKv = (init = {}) => { const m = new Map(Object.entries(init)); return { m, get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); } }; };
const sent = [];
const SLACK = { fetch: async (u, init) => { sent.push(JSON.parse(init.body)); return new Response('{}'); } };
const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const baseKv = (extra = {}) => mkKv({ 'sources:index': JSON.stringify(['a', 'b']), 'source:a': JSON.stringify({ id: 'a', name: 'Memocar', channelId: 'ch-a', url: 'http://x/a' }), 'source:b': JSON.stringify({ id: 'b', name: 'Adrenaline', channelId: 'ch-b', url: 'http://x/b' }), ...extra });
const db = (rows, size = 200) => ({ prepare: (sql) => (/stream_sessions/.test(sql) ? { bind: () => ({ all: async () => ({ results: rows }) }) } : { run: async () => ({ meta: { size_after: size * 1048576 } }) }) });

let env = { EPGDOCTOR_USERS: baseKv(), SLACK, DB: db([]), MCP_RESOURCE_URL: 'https://e.example/mcp' };
check('nothing to say: no digest', (await buildDigest(env)) === null && (await runDigest(env)).sent === false && sent.length === 0);

env = { ...env, EPGDOCTOR_USERS: baseKv({
  epg_runway_alert_state: JSON.stringify({ 'ch-a': 'low', 'ch-b': 'ok' }),
  slack_watchdog_state: JSON.stringify({ stale: { b: true } }),
  slack_fetch_failures_state: JSON.stringify({ Memocar: { n: 3, alerted: true } }),
  cron_log: JSON.stringify([{ id: '1', kind: 'channel-refresh', started_at: ago(4), completed_at: ago(4), result: { attempted: 43, succeeded: 41, invalid: 1, failed: 1 }, error: null }]),
}), DB: db([{ duration_s: 3600, metrics_json: JSON.stringify({ bufferingCount: 2, errors: [] }) }, { duration_s: 1800, metrics_json: JSON.stringify({ bufferingCount: 1, errors: ['x'] }) }]) };
const d = await buildDigest(env);
check('open issues listed (runway, stale, failing source, session errors)', d.issues.length === 4 && /Memocar/.test(d.issues[0]) && /Adrenaline/.test(d.issues[1]));
check('facts: refresh, stream sessions, D1, channels', d.fields.some((f) => f.label === 'Actualisation' && /41 \/ 43/.test(f.value)) && d.fields.some((f) => /Sessions Stream/.test(f.label) && /2 — 1 h 30/.test(f.value)) && d.fields.some((f) => f.label === 'Base D1' && /40 %/.test(f.value)));
const r = await runDigest(env);
check('digest sent once with level warning and a daily dedupe key', r.sent && sent.length === 1 && sent[0].event === 'digest.daily' && sent[0].level === 'warning' && /^digest:\d{4}-\d{2}-\d{2}$/.test(sent[0].dedupeKey));
env = { ...env, EPGDOCTOR_USERS: baseKv(), DB: db([{ duration_s: 600, metrics_json: '{}' }]) };
sent.length = 0;
await runDigest(env);
check('only stream sessions, no issue: info digest saying nothing is open', sent.length === 1 && sent[0].level === 'info' && sent[0].text === 'Aucun point ouvert.');
const quiet = console.error; console.error = () => {};
const bad = await runDigest({ EPGDOCTOR_USERS: { get: async () => { throw new Error('kv'); } }, SLACK });
console.error = quiet;
check('a failure never throws', bad.sent === false);
if (failures) { console.log('\n' + failures + ' FAILED'); process.exit(1); }
console.log('\nAll checks passed.');
