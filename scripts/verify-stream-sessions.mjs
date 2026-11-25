// Stream tab playback sessions (1.9.103): save/list routes, metrics
// sanitising, retention, and the channel-delete cascade coverage.
import { handleChannelStreamSessionSave, handleChannelStreamSessions } from '../src/routes/stream.js';
import { sanitizeSessionMetrics, pruneOldStreamSessions, STREAM_SESSION_RETENTION_DAYS } from '../src/models/stream-sessions.js';
import { readFileSync } from 'fs';

let failures = 0;
function check(l, c) { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) failures++; }

const kvStore = new Map();
const src = { id: 's1', channelId: 'chan1', playerUrl: 'https://cdn.example/index.m3u8' };
kvStore.set('sources:index', JSON.stringify(['s1']));
kvStore.set('source:s1', JSON.stringify(src));
const kv = { async get(k) { return kvStore.has(k) ? kvStore.get(k) : null; }, async put() {}, async delete() {} };

const rows = [];
const db = {
  prepare(sql) {
    return {
      bind: (...a) => ({
        async run() { if (/^INSERT INTO stream_sessions/.test(sql)) rows.push(a); return { meta: { changes: 0 } }; },
        async all() {
          if (/^SELECT .* FROM stream_sessions/.test(sql)) return { results: rows.map((r, i) => ({ id: i + 1, started_at: r[1], duration_s: r[2], user_agent: r[4], metrics_json: r[5] })) };
          return { results: [] };
        },
      }),
    };
  },
};
const env = { DB: db, EPGDOCTOR_USERS: kv };
const master = { authorized: true, isMaster: true, isAdmin: true, channelIds: null };
const restricted = { authorized: true, isMaster: false, isAdmin: true, channelIds: ['other'] };
const req = (body) => ({ json: async () => body, headers: { get: () => 'TestAgent/1.0' } });
const now = new Date().toISOString();
const good = { channel_id: 'chan1', started_at: now, duration_s: 120, metrics: { startupSec: 1.8, bufferingCount: 2, bufferingSec: 3.2, evil: 'x'.repeat(5000), errors: ['e1'] } };

let res = await handleChannelStreamSessionSave(req(good), env, master);
check('valid session accepted', res.status === 200 && rows.length === 1);
check('player_url comes from the source, not the body', rows[0][3] === src.playerUrl);
check('unknown metric keys dropped', !rows[0][5].includes('evil') && rows[0][5].includes('"bufferingCount":2'));
check('user agent stored', rows[0][4] === 'TestAgent/1.0');

res = await handleChannelStreamSessionSave(req(Object.assign({}, good, { duration_s: 5 })), env, master);
check('session under 10 s refused', res.status === 400 && rows.length === 1);
res = await handleChannelStreamSessionSave(req(Object.assign({}, good, { started_at: '2020-01-01T00:00:00Z' })), env, master);
check('stale started_at refused', res.status === 400);
res = await handleChannelStreamSessionSave(req(Object.assign({}, good, { channel_id: 'nope' })), env, master);
check('unknown channel refused', res.status === 400);
res = await handleChannelStreamSessionSave(req(good), env, restricted);
check('channel access enforced on save', res.status === 403);
res = await handleChannelStreamSessionSave(req({ started_at: now, duration_s: 60 }), env, master);
check('channel_id required', res.status === 400);

const u = new URL('http://x/channel-stream-sessions?channel_id=chan1');
res = await handleChannelStreamSessions({}, env, master, u);
const data = await res.json();
check('list returns parsed metrics', res.status === 200 && data.sessions.length === 1 && data.sessions[0].metrics.bufferingSec === 3.2);
res = await handleChannelStreamSessions({}, env, restricted, u);
check('channel access enforced on list', res.status === 403);

const m = JSON.parse(sanitizeSessionMetrics({ startupSec: NaN, resolution: 'x'.repeat(40), errors: Array(9).fill('e') }));
check('NaN becomes null, resolution truncated, errors capped', m.startupSec === null && m.resolution.length === 16 && m.errors.length === 5);
check('garbage input safe', JSON.parse(sanitizeSessionMetrics('nope')).errors.length === 0);
check('retention is 15 days', STREAM_SESSION_RETENTION_DAYS === 15);
const pr = await pruneOldStreamSessions(db);
check('prune runs', pr.deleted === 0);

const sources = readFileSync(new URL('../src/models/sources.js', import.meta.url), 'utf8');
check('stream_sessions in channel-delete cascade', /CHANNEL_DATA_TABLES_ID_ONLY = \[[^\]]*'stream_sessions'/.test(sources));
const mig = readFileSync(new URL('../migrations/0020_stream_sessions.sql', import.meta.url), 'utf8');
check('migration creates table + index', mig.includes('CREATE TABLE IF NOT EXISTS stream_sessions') && mig.includes('idx_stream_sessions_channel_time'));

if (failures) { console.log('\n' + failures + ' FAILED'); process.exit(1); }
console.log('\nAll checks passed.');
