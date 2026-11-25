// 1.10.22: server-side live stream probe — playlist level only, alert after 2 failures in a row.
import { probeStream, parseMasterVariants, parseMediaPlaylist, runStreamProbe, PROBE_FAILS_BEFORE_ALERT } from '../src/lib/stream-probe.js';
import { buildDigest } from '../src/lib/digest.js';

let failures = 0;
const check = (l, c) => { console.log((c ? 'OK   ' : 'FAIL ') + '— ' + l); if (!c) failures++; };
const MASTER = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080\nhd/index.m3u8?s=1\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360\nsd/index.m3u8?s=1\n';
const media = (seq, last, extra = '') => '#EXTM3U\n#EXT-X-TARGETDURATION:9\n#EXT-X-MEDIA-SEQUENCE:' + seq + '\n#EXTINF:9,\nseg' + (seq) + '.ts\n#EXTINF:9,\n' + last + '.ts\n' + extra;
const noSleep = { sleep: async () => {} };
const fetchFor = (routes) => async (url) => { const r = routes(url); if (r instanceof Error) throw r; return new Response(r.body ?? '', { status: r.status ?? 200 }); };

check('master variants sorted lightest first and resolved', (() => { const v = parseMasterVariants(MASTER, 'https://cdn.example/live/master.m3u8'); return v.length === 2 && v[0].bandwidth === 900000 && v[0].url === 'https://cdn.example/live/sd/index.m3u8?s=1'; })());
check('media playlist parsing', (() => { const m = parseMediaPlaylist(media(5, 'seg6') + '#EXT-X-ENDLIST\n'); return m.mediaSequence === 5 && m.segments === 2 && m.lastSegment === 'seg6.ts' && m.endList && m.targetDuration === 9; })());

let n = 0;
let r = await probeStream('https://cdn.example/live/master.m3u8', { ...noSleep, fetchFn: fetchFor((u) => (u.endsWith('master.m3u8') ? { body: MASTER } : { body: media(10 + n++, 'x' + n) })) });
check('advancing live playlist is healthy (lightest rendition probed)', r.ok === true);
r = await probeStream('https://cdn.example/live/master.m3u8', { ...noSleep, fetchFn: fetchFor((u) => (u.endsWith('master.m3u8') ? { body: MASTER } : { body: media(10, 'same') })) });
check('same sequence and last segment twice: frozen', r.ok === false && /figée/.test(r.reason));
r = await probeStream('https://cdn.example/m.m3u8', { ...noSleep, fetchFn: fetchFor(() => ({ status: 404 })) });
check('master HTTP 404 reported', r.ok === false && /HTTP 404/.test(r.reason));
r = await probeStream('https://cdn.example/m.m3u8', { ...noSleep, fetchFn: fetchFor((u) => (u.endsWith('m.m3u8') ? { body: MASTER } : { status: 503 })) });
check('rendition HTTP 503 reported', r.ok === false && /HTTP 503/.test(r.reason));
r = await probeStream('https://cdn.example/m.m3u8', { ...noSleep, fetchFn: fetchFor(() => ({ body: '#EXTM3U\n#EXT-X-TARGETDURATION:9\n' })) });
check('empty playlist reported', r.ok === false && /sans segment/.test(r.reason));
r = await probeStream('https://cdn.example/m.m3u8', { ...noSleep, fetchFn: fetchFor(() => ({ body: media(1, 'a', '#EXT-X-ENDLIST\n') })) });
check('ENDLIST reported', r.ok === false && /ENDLIST/.test(r.reason));
const to = new Error('t'); to.name = 'TimeoutError';
r = await probeStream('https://cdn.example/m.m3u8', { ...noSleep, fetchFn: fetchFor(() => to) });
check('timeout reported', r.ok === false && /délai/.test(r.reason));
r = await probeStream('https://cdn.example/m.m3u8', { ...noSleep, fetchFn: fetchFor(() => new Error('dns')) });
check('network error reported, never thrown', r.ok === false && /injoignable/.test(r.reason));
check('a media playlist given directly is probed without a master', await (async () => { let k = 0; return (await probeStream('https://cdn.example/direct.m3u8', { ...noSleep, fetchFn: fetchFor(() => ({ body: media(20 + k++, 'd' + k) })) })).ok; })());

// ---- runStreamProbe: state machine and Slack ----
const store = new Map([['sources:index', JSON.stringify(['a', 'b', 'c'])],
  ['source:a', JSON.stringify({ id: 'a', name: 'Memocar', channelId: 'ch-a', url: 'http://x/a', playerUrl: 'https://cdn.example/a/master.m3u8' })],
  ['source:b', JSON.stringify({ id: 'b', name: 'Adrenaline', channelId: 'ch-b', url: 'http://x/b', playerUrl: 'https://cdn.example/b/master.m3u8' })],
  ['source:c', JSON.stringify({ id: 'c', name: 'NoPlayer', channelId: 'ch-c', url: 'http://x/c' })]]);
const kv = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); } };
const sent = [];
const SLACK = { fetch: async (u, init) => { sent.push(JSON.parse(init.body)); return new Response('{}'); } };
const env = { EPGDOCTOR_USERS: kv, SLACK, MCP_RESOURCE_URL: 'https://e.example/mcp' };
let bDown = true; let seq = 100;
const routes = (u) => {
  if (u.includes('/a/')) return u.endsWith('master.m3u8') ? { body: MASTER } : { body: media(seq++, 's' + seq) };
  if (bDown) return { status: 502 };
  return u.endsWith('master.m3u8') ? { body: MASTER } : { body: media(seq++, 's' + seq) };
};
const deps = { ...noSleep, fetchFn: fetchFor(routes) };
let s = await runStreamProbe(env, deps);
check('only channels with a player URL are probed', s.probed === 2);
check('first failure: no message (threshold ' + PROBE_FAILS_BEFORE_ALERT + ')', sent.length === 0);
s = await runStreamProbe(env, deps);
check('second failure in a row: one error message naming the channel and the reason', sent.length === 1 && sent[0].event === 'stream.down' && sent[0].level === 'error' && /Adrenaline/.test(sent[0].lines[0]) && /502/.test(sent[0].lines[0]) && !/Memocar/.test(sent[0].lines.join()));
await runStreamProbe(env, deps);
check('still down: silence (one message per incident)', sent.length === 1);
const dg = await buildDigest({ ...env, DB: undefined });
check('open stream outage is listed in the digest', dg && dg.issues.some((x) => /flux en direct en panne/.test(x) && /Adrenaline/.test(x)));
bDown = false;
await runStreamProbe(env, deps);
check('recovery: one success message in the same thread', sent.length === 2 && sent[1].event === 'stream.recovered' && sent[1].threadKey === sent[0].threadKey);
await runStreamProbe(env, deps);
check('nothing more afterwards', sent.length === 2);
check('STREAM_PROBE_ENABLED=0 switches it off', (await runStreamProbe({ ...env, STREAM_PROBE_ENABLED: '0' }, deps)).probed === 0);
check('no KV: no error', (await runStreamProbe({ SLACK }, deps)).probed === 0);
if (failures) { console.log('\n' + failures + ' FAILED'); process.exit(1); }
console.log('\nAll checks passed.');
