// SCTE-35 marker monitor (1.9.105): client decoder copy freshness,
// marker extraction from a real MPEG-TS segment, playlist tags,
// dedupe, server storage/route, and the Frise's second lane.
import { buildModuleText } from './generate-stream-ts-decoder.mjs';
import { readFileSync } from 'fs';

let failures = 0;
function check(l, c) { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) failures++; }

// ---- 0. generated decoder is current ----
const onDisk = readFileSync(new URL('../src/frontend/client/stream-ts-decoder.js', import.meta.url), 'utf8');
check('client decoder copy is up to date (run scripts/generate-stream-ts-decoder.mjs)', onDisk === buildModuleText());

const { STREAM_TS_DECODER_JS } = await import('../src/frontend/client/stream-ts-decoder.js');
const { STREAM_SCTE_JS } = await import('../src/frontend/client/stream-scte.js');
const fn = new Function('module', "function tzShift(ms) { return ms; } function tzHMS(ms) { return new Date(ms).toISOString().slice(11, 19); } function tzLabel() { return 'UTC'; }\n" + STREAM_TS_DECODER_JS + '\n' + STREAM_SCTE_JS + '\nmodule.exports = { analyzeTsSegment, stscParsePlaylist, stscMarkersFromAnalysis, stscMerge, stscToPayload, stscSegmentStartMs, stscDecodeText };');
const mod = { exports: {} };
fn(mod);
const { analyzeTsSegment, stscParsePlaylist, stscMarkersFromAnalysis, stscMerge, stscToPayload, stscSegmentStartMs, stscDecodeText } = mod.exports;

// ---- fixtures: SCTE-35 section + a TS segment around it ----
class BitWriter {
  constructor() { this.bits = []; }
  w(value, n) { for (let i = n - 1; i >= 0; i--) this.bits.push(Math.floor(value / Math.pow(2, i)) % 2); return this; }
  bytes() { while (this.bits.length % 8) this.bits.push(0); const b = new Uint8Array(this.bits.length / 8); for (let i = 0; i < b.length; i++) { let v = 0; for (let j = 0; j < 8; j++) v = (v << 1) | this.bits[i * 8 + j]; b[i] = v; } return b; }
}
function crc32(bytes) { let c = 0xffffffff; for (const x of bytes) { c = (c ^ (x << 24)) >>> 0; for (let k = 0; k < 8; k++) c = (c & 0x80000000) ? ((c << 1) ^ 0x04c11db7) >>> 0 : (c << 1) >>> 0; } return c >>> 0; }
function section(commandType, commandBytes, descriptorBytes = new Uint8Array(0)) {
  const h = new BitWriter().w(0, 8).w(0, 1).w(0, 6).w(0, 33).w(0xff, 8).w(0xfff, 12).w(commandBytes.length, 12).w(commandType, 8).bytes();
  const body = new Uint8Array(h.length + commandBytes.length + 2 + descriptorBytes.length);
  body.set(h, 0); body.set(commandBytes, h.length);
  const o = h.length + commandBytes.length;
  body[o] = descriptorBytes.length >> 8; body[o + 1] = descriptorBytes.length & 0xff; body.set(descriptorBytes, o + 2);
  const len = body.length + 4;
  const head = Uint8Array.from([0xfc, 0xb0 | ((len >> 8) & 0x0f), len & 0xff]);
  const all = new Uint8Array(head.length + body.length); all.set(head, 0); all.set(body, head.length);
  const crc = crc32(all);
  const full = new Uint8Array(all.length + 4); full.set(all, 0);
  full[full.length - 4] = crc >>> 24; full[full.length - 3] = (crc >>> 16) & 255; full[full.length - 2] = (crc >>> 8) & 255; full[full.length - 1] = crc & 255;
  return full;
}
function spliceInsert({ eventId, out, pts, dur }) {
  const b = new BitWriter().w(eventId, 32).w(0, 1).w(0x7f, 7).w(out ? 1 : 0, 1).w(1, 1).w(dur != null ? 1 : 0, 1).w(0, 1).w(0xf, 4);
  b.w(1, 1).w(0x3f, 6).w(Math.round(pts * 90000), 33);
  if (dur != null) b.w(1, 1).w(0x3f, 6).w(Math.round(dur * 90000), 33);
  b.w(1, 16).w(0, 8).w(0, 8);
  return b.bytes();
}
function pkt(pid, pusi, payload) {
  const p = new Uint8Array(188).fill(0xff);
  p[0] = 0x47; p[1] = (pusi ? 0x40 : 0) | ((pid >> 8) & 0x1f); p[2] = pid & 0xff; p[3] = 0x10;
  p.set(payload.subarray(0, 184), 4);
  return p;
}
function encPts(sec, nib) {
  const t = Math.round(sec * 90000);
  const hi = Math.floor(t / 0x40000000) & 7, mid = Math.floor((t % 0x40000000) / 0x8000) & 0x7fff, lo = t % 0x8000;
  return [(nib << 4) | (hi << 1) | 1, (mid >> 7) & 255, ((mid << 1) & 255) | 1, (lo >> 7) & 255, ((lo << 1) & 255) | 1];
}
function pes(pts) { return Uint8Array.from([0, 0, 1, 0xe0, 0, 0, 0x80, 0x80, 5, ...encPts(pts, 2)]); }
const PAT = Uint8Array.from([0, 0, 0xb0, 0x0d, 0, 1, 0xc1, 0, 0, 0, 1, 0xe1, 0, 0xff, 0xff, 0xff, 0xff]);
const PMT = Uint8Array.from([0, 2, 0xb0, 0x17, 0, 1, 0xc1, 0, 0, 0xe1, 0x01, 0xf0, 0, 0x1b, 0xe1, 0x01, 0xf0, 0, 0x86, 0xe1, 0x03, 0xf0, 0, 0xff, 0xff, 0xff, 0xff]);
function segment(firstPts, sectionBytes) {
  const sc = new Uint8Array(1 + sectionBytes.length); sc[0] = 0; sc.set(sectionBytes, 1);
  const pk = [pkt(0, true, PAT), pkt(0x100, true, PMT), pkt(0x101, true, pes(firstPts)), pkt(0x101, true, pes(firstPts + 5.9)), pkt(0x103, true, sc)];
  const out = new Uint8Array(188 * pk.length); pk.forEach((p, i) => out.set(p, i * 188)); return out;
}

// splice_insert OUT at PTS 1005.0 (5 s after the segment's first PTS 1000), 137 s break
const seg = segment(1000, section(0x05, spliceInsert({ eventId: 7, out: true, pts: 1005.0, dur: 137 })));
const analysis = analyzeTsSegment(seg);
check('client decoder reads the SCTE-35 track', analysis.ok && analysis.tracks.some((t) => t.scteEvents && t.scteEvents.length === 1));
const segStart = Date.parse('2026-10-20T12:07:00.000Z');
const found = stscMarkersFromAnalysis(analysis, { segStartMs: segStart, fetchedAtMs: segStart + 7000 });
check('one break-start marker found', found.length === 1 && found[0].kind === 'out');
check('time = segment start + 5 s (PTS offset)', found[0].at_ms === segStart + 5000);
check('duration 137 s and precise (not approx)', found[0].duration_s === 137 && found[0].approx === false);
const noPdt = stscMarkersFromAnalysis(analysis, { segStartMs: null, fetchedAtMs: segStart + 7000 });
check('without program date time the marker is flagged approximate', noPdt.length === 1 && noPdt[0].approx === true);
const farPts = analyzeTsSegment(segment(1000, section(0x05, spliceInsert({ eventId: 8, out: true, pts: 5000, dur: 30 }))));
const far = stscMarkersFromAnalysis(farPts, { segStartMs: segStart, fetchedAtMs: segStart });
check('marker far from the segment falls back to segment start, approximate', far.length === 1 && far[0].at_ms === segStart && far[0].approx === true);
const inMarker = stscMarkersFromAnalysis(analyzeTsSegment(segment(1000, section(0x05, spliceInsert({ eventId: 9, out: false, pts: 1002, dur: null })))), { segStartMs: segStart, fetchedAtMs: segStart });
check('return-to-programme marker kind in', inMarker.length === 1 && inMarker[0].kind === 'in');
const nullSection = section(0x00, new Uint8Array(0));
check('splice_null heartbeat produces no marker', stscMarkersFromAnalysis(analyzeTsSegment(segment(1000, nullSection)), { segStartMs: segStart, fetchedAtMs: segStart }).length === 0);
const bad = Uint8Array.from(section(0x05, spliceInsert({ eventId: 1, out: true, pts: 1003, dur: 10 }))); bad[bad.length - 1] ^= 0xff;
check('invalid CRC section ignored', stscMarkersFromAnalysis(analyzeTsSegment(segment(1000, bad)), { segStartMs: segStart, fetchedAtMs: segStart }).length === 0);

// ---- playlist tags ----
const playlist = [
  '#EXTM3U', '#EXT-X-TARGETDURATION:6',
  '#EXT-X-PROGRAM-DATE-TIME:2026-10-20T12:07:00.000Z', '#EXTINF:6.0,', 'seg1.ts',
  '#EXTINF:6.0,', 'seg2.ts',
  '#EXT-X-CUE-OUT:DURATION=120', '#EXTINF:6.0,', 'seg3.ts',
  '#EXT-X-DATERANGE:ID="ad1",START-DATE="2026-10-20T12:26:40.000Z",DURATION=150,SCTE35-OUT=0xFC30', '#EXTINF:6.0,', 'seg4.ts',
  '#EXT-X-CUE-IN', '#EXTINF:6.0,', 'seg5.ts',
].join('\n');
const info = stscParsePlaylist(playlist, 'https://cdn.example/live/index.m3u8');
check('segment dates resolved against the playlist uri', info.pdtBySeg['https://cdn.example/live/seg1.ts'] === segStart && info.pdtBySeg['https://cdn.example/live/seg2.ts'] === segStart + 6000);
const cueOut = info.markers.find((m) => m.label === 'CUE-OUT');
check('CUE-OUT anchored on its segment start with duration', cueOut && cueOut.at_ms === segStart + 12000 && cueOut.duration_s === 120);
const dr = info.markers.find((m) => m.label === 'DATERANGE');
check('DATERANGE SCTE35-OUT read with START-DATE and duration', dr && dr.at_ms === Date.parse('2026-10-20T12:26:40.000Z') && dr.duration_s === 150 && dr.kind === 'out');
check('CUE-IN marker kind in', info.markers.some((m) => m.label === 'CUE-IN' && m.kind === 'in'));
check('segment start lookup ignores query string', stscSegmentStartMs({ 'https://cdn.example/live/seg1.ts': 5 }, 'https://cdn.example/live/seg1.ts?token=1', null) === 5);

// ---- merge ----
const list = [];
stscMerge(list, [{ at_ms: 1000, kind: 'out', duration_s: null, source: 'playlist', label: 'x', approx: true }]);
const added = stscMerge(list, [{ at_ms: 2500, kind: 'out', duration_s: 90, source: 'ts', label: 'y', approx: false }, { at_ms: 2500, kind: 'in', duration_s: null, source: 'ts', label: 'z', approx: false }]);
check('repeat within 3 s merged (kind in is separate)', list.length === 2 && added === 1);
check('precise duplicate upgrades an approximate one and fills duration', list[0].approx === false && list[0].at_ms === 2500 && list[0].duration_s === 90);
const payload = stscToPayload(list);
check('payload is ISO + plain fields', payload[0].at === new Date(2500).toISOString() && payload[0].kind === 'out');

// ---- server side ----
const { sanitizeScteEvents } = await import('../src/models/stream-scte-events.js');
const { handleChannelStreamSessionSave, handleChannelStreamScte } = await import('../src/routes/stream.js');
const now = Date.now();
const clean = sanitizeScteEvents([
  { at: new Date(now - 60000).toISOString(), kind: 'out', duration_s: 120.04, source: 'ts', label: 'splice_insert', approx: false },
  { at: new Date(now - 60000).toISOString(), kind: 'weird' },
  { at: '2020-01-01T00:00:00Z', kind: 'out' },
  { at: new Date(now + 3600000).toISOString(), kind: 'out' },
  { at: new Date(now - 1000).toISOString(), kind: 'in', duration_s: -5, source: 'zzz', label: 'L'.repeat(100), approx: 1 },
  null, 'x',
], now);
check('only well-formed recent markers kept', clean.length === 2 && clean[0].duration_s === 120 && clean[1].duration_s === null);
check('source whitelisted, label truncated, approx flag', clean[1].source === 'ts' && clean[1].label.length === 40 && clean[1].approx === 1);
check('non-array input safe', sanitizeScteEvents('x').length === 0);

const kvStore = new Map();
kvStore.set('sources:index', JSON.stringify(['s1']));
kvStore.set('source:s1', JSON.stringify({ id: 's1', channelId: 'chan1', playerUrl: 'https://cdn.example/index.m3u8' }));
const kv = { async get(k) { return kvStore.has(k) ? kvStore.get(k) : null; }, async put() {}, async delete() {} };
const sessions = []; const events = [];
const db = {
  prepare(sql) {
    return {
      bind: (...a) => ({
        async run() {
          if (/^INSERT INTO stream_sessions/.test(sql)) sessions.push(a);
          if (/^INSERT OR IGNORE INTO stream_scte_events/.test(sql)) events.push(a);
          return { meta: { changes: 0 } };
        },
        async all() {
          if (/FROM stream_scte_events/.test(sql)) return { results: events.map((e) => ({ event_at: e[1], kind: e[2], duration_s: e[3], source: e[4], label: e[5], approx: e[6] })) };
          if (/FROM stream_sessions/.test(sql)) return { results: sessions.map((s) => ({ started_at: s[1], duration_s: s[2] })) };
          return { results: [] };
        },
      }),
    };
  },
};
const env = { DB: db, EPGDOCTOR_USERS: kv };
const master = { authorized: true, isMaster: true, isAdmin: true, channelIds: null };
const started = new Date(now - 300000).toISOString();
const res = await handleChannelStreamSessionSave({ json: async () => ({ channel_id: 'chan1', started_at: started, duration_s: 240, metrics: {}, scte_events: [{ at: new Date(now - 100000).toISOString(), kind: 'out', duration_s: 90, source: 'ts', label: 'splice_insert' }] }), headers: { get: () => 'UA' } }, env, master);
const body = await res.json();
check('session save stores its markers', res.status === 200 && body.scte_events_stored === 1 && events.length === 1);
check('stored marker bound to channel and session', events[0][0] === 'chan1' && events[0][7] === started);

const u = new URL('http://x/channel-stream-scte?channel_id=chan1&since=' + encodeURIComponent(new Date(now - 3600000).toISOString()) + '&until=' + encodeURIComponent(new Date(now).toISOString()));
const r2 = await handleChannelStreamScte({}, env, master, u);
const d2 = await r2.json();
check('GET returns events and watched coverage', r2.status === 200 && d2.events.length === 1 && d2.events[0].kind === 'out' && d2.coverage.length === 1);
check('coverage spans the session', Date.parse(d2.coverage[0].end) - Date.parse(d2.coverage[0].start) === 240000);
const bad2 = await handleChannelStreamScte({}, env, master, new URL('http://x/r?channel_id=chan1&since=nope&until=nope'));
check('bad window refused', bad2.status === 400);
const huge = await handleChannelStreamScte({}, env, master, new URL('http://x/r?channel_id=chan1&since=2026-01-01T00:00:00Z&until=2026-03-01T00:00:00Z'));
check('window over 8 days refused', huge.status === 400);
const forb = await handleChannelStreamScte({}, env, { authorized: true, isMaster: false, channelIds: ['other'] }, u);
check('channel access enforced', forb.status === 403);

// ---- Frise second lane ----
const { TIMELINE_JS } = await import('../src/frontend/client/timeline.js');
const els = {};
const mkEl = (id) => ({ id, innerHTML: '', _c: new Set(['hidden']), classList: { toggle(c, on) { on ? els[id]._c.add(c) : els[id]._c.delete(c); }, add(c) { els[id]._c.add(c); }, remove(c) { els[id]._c.delete(c); }, contains: (c) => els[id]._c.has(c) } });
const doc = { getElementById: (id) => (els[id] || (els[id] = mkEl(id))), querySelectorAll: () => [] };
const stub = 'function tzShift(ms){return new Date(typeof ms === "number" ? ms : Date.parse(ms));} function tzHMS(ms){return new Date(ms).toISOString().slice(11,19);} function tzLabel(){return "UTC";} function tzHM(ms){return new Date(typeof ms === "number" ? ms : Date.parse(ms)).toISOString().slice(11,16);} var sourcesAll = [{ channelId: "chan1", playerUrl: "u" }]; function esc(s){return String(s);} function t(k){return k;} function authHeaders(){return {};} function tlFmtHM(){return "12:07";} function tlFmtDay(){return "20 oct.";}';
const tl = new Function('module', 'document', 'window', 'localStorage', 'fetch', stub + '\n' + TIMELINE_JS + '\nmodule.exports = { setState: (o) => { Object.assign(globalThis, {}); tlWindowStart = o.start; tlAdBreaks = o.breaks; tlStreamEvents = o.events; tlStreamCoverage = o.coverage; tlChannelId = o.channel === undefined ? null : o.channel; }, tlRenderAdBreaks, tlNearestStreamOut };');
const tm = { exports: {} };
let tlOk = true;
try { tl(tm, doc, {}, { getItem: () => null, setItem() {} }, async () => ({ ok: false })); } catch (e) { tlOk = false; console.log('Frise load error:', e.message); }
check('timeline module loads in the harness', tlOk);
if (tlOk) {
  const W = Date.parse('2026-10-20T12:00:00Z');
  const brk = (iso) => ({ break_start: iso, break_duration_s: 120 });
  tm.exports.setState({
    start: W,
    breaks: [brk('2026-10-20T12:07:02Z'), brk('2026-10-20T12:26:40Z'), brk('2026-10-20T13:03:15Z'), brk('2026-10-20T13:21:50Z')],
    events: [
      { at: '2026-10-20T12:07:03Z', kind: 'out', duration_s: 137, source: 'ts', label: 'splice_insert' },
      { at: '2026-10-20T13:21:58Z', kind: 'out', duration_s: 150, source: 'ts', label: 'splice_insert' },
      { at: '2026-10-20T12:50:00Z', kind: 'out', duration_s: 60, source: 'ts', label: 'time_signal' },
      { at: '2026-10-20T12:27:00Z', kind: 'in', duration_s: null, source: 'ts', label: 'splice_insert' },
    ],
    coverage: [{ start: '2026-10-20T12:00:00Z', end: '2026-10-20T14:00:00Z' }],
  });
  check('nearest marker gap is signed', tm.exports.tlNearestStreamOut(Date.parse('2026-10-20T12:07:02Z')) === 1000);
  tm.exports.tlRenderAdBreaks();
  const lane = els.timelineStreamBreaksRuler;
  const ruler = els.timelineAdBreaksRuler;
  check('second lane shown when markers exist', !lane._c.has('hidden'));
  check('window shows 3 break-start dots (the in marker is not drawn)', (lane.innerHTML.match(/tl-streambreak-dot/g) || []).length === 3);
  check('on-time marker green', lane.innerHTML.includes('tl-streambreak-dot ok'));
  check('marker with no calendar break is blue (extra)', lane.innerHTML.includes('tl-streambreak-dot extra'));
  check('calendar breaks with no marker in a watched interval are red (2: 12:26 and 13:03)', (ruler.innerHTML.match(/tl-adbreak-missing/g) || []).length === 2);
  check('missing tooltip text', ruler.innerHTML.includes('tl_scte_tip_missing'));
  // outside any watched interval: nothing claimed
  tm.exports.setState({ start: W, breaks: [brk('2026-10-20T12:07:02Z')], events: [], coverage: [] });
  tm.exports.tlRenderAdBreaks();
  check('no session watching: no red claim and lane hidden (channel without stream)', !els.timelineAdBreaksRuler.innerHTML.includes('tl-adbreak-missing') && els.timelineStreamBreaksRuler._c.has('hidden'));
}

if (tlOk) {
  const W2 = Date.parse('2026-10-20T12:00:00Z');
  tm.exports.setState({ start: W2, breaks: [], events: [], coverage: [], channel: 'chan1' });
  tm.exports.tlRenderAdBreaks();
  check('channel with a stream URL always shows the lane, with how-to text when empty', !els.timelineStreamBreaksRuler._c.has('hidden') && els.timelineStreamLegend.innerHTML.includes('tl_scte_empty'));
  tm.exports.setState({ start: W2, breaks: [], events: [], coverage: [], channel: 'other' });
  tm.exports.tlRenderAdBreaks();
  check('channel without stream URL keeps the lane hidden', els.timelineStreamBreaksRuler._c.has('hidden'));
}

// ---- 1.10.14: richer SCTE detail (OATCLS tags, decoded descriptions, manual decoder) ----
{
  const b64 = '/DAlAAAAAAAAAP/wFAUAAAABf+/+kybGyP4BSvaQAAEBAQAAfa6C8w==';
  const dec = stscDecodeText(b64);
  check('manual decoder reads a base64 splice_insert', dec.ok && dec.desc.kind === 'out' && dec.desc.event_id === '1' && dec.desc.duration_s === 241);
  const hex = Array.from(Buffer.from(b64, 'base64')).map((b) => b.toString(16).padStart(2, '0')).join('');
  check('manual decoder reads the same section as hex', stscDecodeText('0x' + hex).ok);
  check('manual decoder rejects garbage', stscDecodeText('zzz not scte').ok === false);
  const pl = '#EXTM3U\n#EXT-X-PROGRAM-DATE-TIME:2026-10-21T09:35:00Z\n#EXT-OATCLS-SCTE35:' + b64 + '\n#EXT-X-CUE-OUT:60\n#EXTINF:9,\nseg1.ts\n#EXT-X-CUE-OUT-CONT:9/60\n#EXTINF:9,\nseg2.ts\n';
  const info = stscParsePlaylist(pl, 'http://x/p.m3u8');
  check('OATCLS tag becomes a described marker', info.markers.some((m) => m.label === 'OATCLS' && m.kind === 'out' && /splice_insert/.test(m.summary)));
  check('CUE-OUT-CONT is not a new marker', info.markers.filter((m) => m.label === 'CUE-OUT').length === 1);
  const bad = stscParsePlaylist('#EXTM3U\n#EXT-X-PROGRAM-DATE-TIME:2026-10-21T09:35:00Z\n#EXT-OATCLS-SCTE35:@@@not-base64@@@\n#EXT-X-CUE-OUT:30\n#EXTINF:9,\nseg9.ts\n', 'http://x/p.m3u8');
  check('an unreadable OATCLS tag does not cost the rest of the playlist', bad.markers.some((m) => m.label === 'CUE-OUT') && Object.keys(bad.pdtBySeg).length === 1);
  const list = [];
  stscMerge(list, info.markers);
  check('sources announcing the same break are merged but all kept', list.length === 1 && list[0].srcs.length === 2);
}

if (failures) { console.log('\n' + failures + ' FAILED'); process.exit(1); }
console.log('\nAll checks passed.');
