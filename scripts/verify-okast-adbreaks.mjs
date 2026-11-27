// 1.10.24: ad break sync from the OKAST API (lib/okast-adbreaks.js).
import { handleUpdateSource, handleListSources } from '../src/routes/sources.js';
import { setSourceOkastApiKey, getSourceOkastApiKey, deleteSource, upsertSource, listSources } from '../src/models/sources.js';
import { handleOkastAdBreaksSync } from '../src/routes/adload.js';
import { pickOkastSource, keyHint } from '../src/lib/okast-adbreaks.js';
import { buildWindows, mapAdBreakRows, fetchAdBreaksWindow, syncChannelAdBreaks, runOkastAdBreaksSync, OkastApiError } from '../src/lib/okast-adbreaks.js';

let failures = 0;
const check = (l, c) => { console.log((c ? 'OK   ' : 'FAIL ') + '— ' + l); if (!c) failures++; };

// ---- windows: <= 31 days, overlapping by one day, covering the whole range
const w = buildWindows('2026-10-03', '2026-11-05');
check('34 days -> 2 windows', w.length === 2);
check('first window is 31 days inclusive', w[0].start === '2026-10-03' && w[0].end === '2026-11-02');
check('second window starts on the first one\'s last day (overlap)', w[1].start === '2026-11-02' && w[1].end === '2026-11-05');
check('short range -> one window', buildWindows('2026-11-01', '2026-11-05').length === 1);
check('inverted range -> none', buildWindows('2026-11-05', '2026-11-01').length === 0);
check('no window longer than 31 days', buildWindows('2026-01-01', '2026-12-31').every((x) => (Date.parse(x.end) - Date.parse(x.start)) / 86400000 <= 30));

// ---- row mapping
const m = mapAdBreakRows([
  { date: '2026-10-12', start_time: '08:14:30', duration_s: 120, name: 'Morning break' },
  { date: '2026-10-12', start_time: '08:44:30', duration_s: 90.5, name: 'unknown' },
  { date: '2026-10-12', start_time: '08:14:30', duration_s: 60, name: 'Dup wins' },
  { date: 'bad', start_time: '08:00:00', duration_s: 10, name: 'x' },
  { date: '2026-10-12', start_time: '25:00:00', duration_s: 10, name: 'x' },
  { date: '2026-10-12', start_time: '09:00:00', duration_s: -1, name: 'x' },
]);
check('3 invalid rows skipped', m.skipped === 3);
check('duplicate start: last wins', m.rows.length === 2 && m.rows[0].break_name === 'Dup wins' && m.rows[0].break_duration_s === 60);
check('UTC ISO start', m.rows[0].break_start === '2026-10-12T08:14:30.000Z' && m.rows[0].date === '2026-10-12');
check('"unknown" name becomes null, fractional duration kept', m.rows[1].break_name === null && m.rows[1].break_duration_s === 90.5);
check('no avails in this API', m.rows.every((r) => r.avails_number === null));

// ---- fetch: URL, header, error mapping
const KEY = 'sekret-key';
const env = { OKAST_API_KEY: KEY };
const reply = (status, body, ct = 'application/json') => async (url, init) => { reply.last = { url, init }; return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': ct } }); };
const ok = { type: 'all_adbreak_played', data: [{ date: '2026-10-12', start_time: '08:14:30', duration_s: 120, name: 'A' }], indexes: { uuid: {} }, page: { number: 1, total: 1, total_items: 1 } };
let data = await fetchAdBreaksWindow(env, 'abc-uuid', '2026-10-12', '2026-10-13', reply(200, ok));
check('returns the data array', data.length === 1);
check('URL carries path, dates, no per_page', reply.last.url === 'https://api.okast.tv/okast/analytics/fast_channel/abc-uuid/all_adbreak_played?start_date=2026-10-12&end_date=2026-10-13');
check('key sent in okast-api-authorization header only', reply.last.init.headers['okast-api-authorization'] === KEY && !reply.last.url.includes(KEY));
const err = async (status, body) => { try { await fetchAdBreaksWindow(env, 'u', '2026-10-12', '2026-10-13', reply(status, body, 'text/plain')); return null; } catch (e) { return e; } };
let e = await err(401, '');
check('401 -> clear key message', e instanceof OkastApiError && e.status === 401 && /clé API OKAST/.test(e.message));
e = await err(403, '');
check('403 -> unknown key', e && e.status === 403);
e = await err(429, '');
check('429 -> rate limit', e && /limite de débit/.test(e.message));
e = await err(400, 'unknown fast_channel_uuid');
check('400 unknown fast channel explained', e && /identifiant FAST inconnu/.test(e.message));
e = await err(400, 'invalid time period');
check('400 other body quoted', e && /invalid time period/.test(e.message));
e = await err(500, 'boom');
check('500 -> HTTP code', e && /HTTP 500/.test(e.message));
try { await fetchAdBreaksWindow(env, 'u', 'a', 'b', async () => { const t = new Error('t'); t.name = 'TimeoutError'; throw t; }); check('timeout throws', false); } catch (x) { check('timeout -> délai', /délai/.test(x.message)); }
try { await fetchAdBreaksWindow(env, 'u', 'a', 'b', reply(200, { type: 'other', data: [] })); check('wrong type throws', false); } catch (x) { check('wrong response type refused', /inattendue/.test(x.message)); }
check('error messages never contain the key', ![e].some((x) => x.message.includes(KEY)));

// ---- fake D1 for sync
class FakeDb {
  constructor() { this.rows = new Map(); this.upsertCalls = []; }
  prepare(sql) {
    const db = this;
    return {
      sql,
      bind(...args) { return { sql, args }; },
      all() { return { results: [] }; },
    };
  }
}
// The model functions use db.prepare(...).bind(...) + db.batch / .all; give a tiny interpreter for the 3 statements used.
function makeDb() {
  const rows = new Map(); // key: channel|start -> row
  const db = {
    rows,
    prepare(sql) {
      return {
        bind(...args) {
          const st = { sql, args, async all() {
            if (/SELECT .* FROM ad_load_breaks WHERE channel_id = \? AND break_start >= \? AND break_start < \?/.test(sql)) {
              const [ch, lo, hi] = args;
              return { results: [...rows.values()].filter((r) => r.channel_id === ch && r.break_start >= lo && r.break_start < hi).sort((a, b) => a.break_start.localeCompare(b.break_start)) };
            }
            throw new Error('unexpected all: ' + sql.slice(0, 60));
          } };
          return st;
        },
      };
    },
    async batch(stmts) {
      const out = [];
      for (const s of stmts) {
        if (/^INSERT INTO ad_load_breaks/.test(s.sql.trim())) {
          const [channel_id, channel_uuid, date, break_start, break_duration_s, avails_number, break_name, stable_id, okast_break_id] = s.args;
          const key = channel_id + '|' + break_start;
          const prev = rows.get(key);
          const keepAvails = /COALESCE\(excluded\.avails_number/.test(s.sql);
          rows.set(key, { channel_id, channel_uuid, date, break_start, break_duration_s, avails_number: prev ? (keepAvails ? (avails_number ?? prev.avails_number) : avails_number) : avails_number, break_name, stable_id: prev ? prev.stable_id : stable_id, okast_break_id });
          out.push({ meta: { changes: 1 } });
        } else if (/^DELETE FROM ad_load_breaks WHERE channel_id = \? AND break_start = \?/.test(s.sql.trim())) {
          out.push({ meta: { changes: rows.delete(s.args[0] + '|' + s.args[1]) ? 1 : 0 } });
        } else throw new Error('unexpected batch statement: ' + s.sql.slice(0, 60));
      }
      return out;
    },
  };
  return db;
}
const NOW = Date.parse('2026-11-06T09:00:00Z');
const source = { id: 'src-1', name: 'Adrenaline', channelId: 'adr', okastFastChannelUuid: '9f2b7c14-3d5a-4e81-b6c2-7a1d04e9f358' };
const mkFetch = (rowsFor) => async (url) => {
  const u = new URL(url);
  const data = rowsFor(u.searchParams.get('start_date'), u.searchParams.get('end_date')) || [];
  return new Response(JSON.stringify({ type: 'all_adbreak_played', data, indexes: { uuid: {} }, page: {} }), { status: 200 });
};
const mk = (iso, name = 'B', dur = 120) => ({ date: iso.slice(0, 10), start_time: iso.slice(11, 19), duration_s: dur, name });

const db = makeDb();
// existing: a past CSV row with avails + stable id, a future row that will vanish, a future row that stays
db.rows.set('adr|2026-11-05T10:00:00.000Z', { channel_id: 'adr', break_start: '2026-11-05T10:00:00.000Z', break_duration_s: 120, avails_number: 4, stable_id: 'keep-me', break_name: 'old' });
db.rows.set('adr|2026-11-08T10:00:00.000Z', { channel_id: 'adr', break_start: '2026-11-08T10:00:00.000Z', break_duration_s: 120, avails_number: null, stable_id: 'gone', break_name: 'x' });
db.rows.set('adr|2026-11-09T10:00:00.000Z', { channel_id: 'adr', break_start: '2026-11-09T10:00:00.000Z', break_duration_s: 120, avails_number: null, stable_id: 'stay', break_name: 'x' });
db.rows.set('adr|2026-10-01T10:00:00.000Z', { channel_id: 'adr', break_start: '2026-10-01T10:00:00.000Z', break_duration_s: 120, avails_number: null, stable_id: 'old-past', break_name: 'x' });
const calls = [];
const fetchFn = mkFetch((s, e) => { calls.push([s, e]); return [mk('2026-11-05T10:00:00Z', 'new name'), mk('2026-11-09T10:00:00Z'), mk('2026-11-10T11:00:00Z'), mk('2026-11-03T22:00:00Z')]; });
const denv = { DB: db, OKAST_API_KEY: KEY };
const r = await syncChannelAdBreaks(denv, source, { fetchFn, nowMs: NOW });
check('range is today-3 .. today+30', r.start === '2026-11-03' && r.end === '2026-12-06');
check('two API calls (34 days)', calls.length === 2 && calls[0][0] === '2026-11-03' && calls[1][0] === calls[0][1]);
check('overlap rows deduplicated (4 distinct rows upserted)', r.upserted === 4 && r.fetched === 8);
check('vanished future break removed', r.deleted === 1 && !db.rows.has('adr|2026-11-08T10:00:00.000Z'));
check('kept future break keeps its stable id', db.rows.get('adr|2026-11-09T10:00:00.000Z').stable_id === 'stay');
check('past break keeps stable id and CSV avails count', db.rows.get('adr|2026-11-05T10:00:00.000Z').stable_id === 'keep-me' && db.rows.get('adr|2026-11-05T10:00:00.000Z').avails_number === 4);
check('past break name refreshed', db.rows.get('adr|2026-11-05T10:00:00.000Z').break_name === 'new name');
check('older past rows (outside the window) untouched', db.rows.has('adr|2026-10-01T10:00:00.000Z'));
check('new break inserted with the app channel uuid', db.rows.get('adr|2026-11-10T11:00:00.000Z').channel_uuid === 'src-1');

// failing window: nothing written or deleted
const db2 = makeDb();
db2.rows.set('adr|2026-11-08T10:00:00.000Z', { channel_id: 'adr', break_start: '2026-11-08T10:00:00.000Z', break_duration_s: 1, stable_id: 's' });
let n = 0;
const flaky = async (url) => (++n === 2 ? new Response('', { status: 401 }) : new Response(JSON.stringify({ type: 'all_adbreak_played', data: [mk('2026-11-04T10:00:00Z')] }), { status: 200 }));
try { await syncChannelAdBreaks({ DB: db2, OKAST_API_KEY: KEY }, source, { fetchFn: flaky, nowMs: NOW }); check('failure propagates', false); } catch (x) { check('second window 401 propagates', x instanceof OkastApiError); }
check('failed sync wrote and deleted nothing', db2.rows.size === 1 && db2.rows.has('adr|2026-11-08T10:00:00.000Z'));
try { await syncChannelAdBreaks({ DB: db2, OKAST_API_KEY: KEY }, { id: 's', channelId: 'adr' }, { fetchFn, nowMs: NOW }); check('missing uuid throws', false); } catch (x) { check('source without FAST uuid refused', /non renseigné/.test(x.message)); }

// ---- cron runner: no key, state changes, Slack
class Kv { constructor() { this.m = new Map(); } async get(k) { return this.m.has(k) ? this.m.get(k) : null; } async put(k, v) { this.m.set(k, v); } async list() { return { keys: [...this.m.keys()].map((name) => ({ name })) }; } async delete(k) { this.m.delete(k); } }
const kv = new Kv();
const ids = [];
const put = async (id, o) => { ids.push(id); await kv.put('source:' + id, JSON.stringify({ id, name: id, url: 'https://x/' + id, ...o })); await kv.put('sources:index', JSON.stringify(ids)); };
await put('a', { channelId: 'ca', okastFastChannelUuid: '11111111-1111-1111-1111-111111111111' });
await put('b', { channelId: 'cb', okastFastChannelUuid: '22222222-2222-2222-2222-222222222222' });
await put('c', { channelId: 'cc' });
const slackCalls = [];
const SLACK = { fetch: async (u, init) => { slackCalls.push(JSON.parse(init.body)); return new Response('{}', { status: 200 }); } };
check('no key anywhere: nothing happens, no error', /clé API OKAST/.test((await runOkastAdBreaksSync({ EPGDOCTOR_USERS: kv, DB: makeDb(), SLACK })).skipped));
const good = async () => new Response(JSON.stringify({ type: 'all_adbreak_played', data: [mk('2026-11-07T10:00:00Z')] }), { status: 200 });
const bFails = async (url) => (url.includes('2222') ? new Response('', { status: 401 }) : good());
let res = await runOkastAdBreaksSync({ EPGDOCTOR_USERS: kv, DB: makeDb(), OKAST_API_KEY: KEY, SLACK }, { fetchFn: bFails, nowMs: NOW });
check('only channels with a FAST uuid are synced', res.attempted === 2 && res.synced === 1 && res.failed === 1);
check('one Slack alert on first failure, without the key', slackCalls.length === 1 && slackCalls[0].event === 'okast.adbreaks_sync_failed' && !JSON.stringify(slackCalls[0]).includes(KEY));
res = await runOkastAdBreaksSync({ EPGDOCTOR_USERS: kv, DB: makeDb(), OKAST_API_KEY: KEY, SLACK }, { fetchFn: bFails, nowMs: NOW });
check('same failure the next day: no second alert', slackCalls.length === 1);
res = await runOkastAdBreaksSync({ EPGDOCTOR_USERS: kv, DB: makeDb(), OKAST_API_KEY: KEY, SLACK }, { fetchFn: good, nowMs: NOW });
check('recovery: one success message', slackCalls.length === 2 && slackCalls[1].event === 'okast.adbreaks_sync_recovered' && res.failed === 0);
res = await runOkastAdBreaksSync({ EPGDOCTOR_USERS: kv, DB: makeDb(), OKAST_API_KEY: KEY, SLACK }, { fetchFn: good, nowMs: NOW });
check('stays quiet when all is fine', slackCalls.length === 2);

// ---- per-channel API keys (each channel belongs to another OKAST platform)
{
  const kv2 = new Kv(); const ids2 = [];
  const put2 = async (id, o) => { ids2.push(id); await kv2.put('source:' + id, JSON.stringify({ id, name: id, url: 'https://x/' + id, ...o })); await kv2.put('sources:index', JSON.stringify(ids2)); };
  await put2('p', { channelId: 'cp', okastFastChannelUuid: '33333333-3333-3333-3333-333333333333' });
  await put2('q', { channelId: 'cq', okastFastChannelUuid: '44444444-4444-4444-4444-444444444444' });
  const patch = (id, body) => handleUpdateSource(new Request('https://x/sources/' + id, { method: 'PATCH', body: JSON.stringify(body) }), { EPGDOCTOR_USERS: kv2 }, '/sources/' + id);
  let pr = await patch('p', { okast_api_key: 'key-for-platform-P' });
  let pj = await pr.json();
  check('PATCH okast_api_key accepted, answer carries only the flag', pr.status === 200 && pj.okastApiKeySet === true && !JSON.stringify(pj).includes('key-for-platform-P'));
  check('key stored apart from the source record', (await getSourceOkastApiKey(kv2, 'p')) === 'key-for-platform-P' && !(await kv2.get('source:p')).includes('key-for-platform-P'));
  const listed = await (await handleListSources(new Request('https://x/sources'), { EPGDOCTOR_USERS: kv2 }, null)).json();
  check('GET /sources never exposes a key', !JSON.stringify(listed).includes('key-for-platform-P') && listed.sources.find((x) => x.id === 'p').okastApiKeySet === true && !listed.sources.find((x) => x.id === 'q').okastApiKeySet);
  check('too short / blank key refused', (await patch('p', { okast_api_key: 'short' })).status === 400 && (await patch('p', { okast_api_key: 'has space inside' })).status === 400);
  check('saving only the uuid keeps the key', (await patch('p', { okast_fast_channel_uuid: '33333333-3333-3333-3333-333333333333' })).status === 200 && (await getSourceOkastApiKey(kv2, 'p')) === 'key-for-platform-P');

  const seenKeys = [];
  const spy = async (url, init) => { seenKeys.push(init.headers['okast-api-authorization']); return new Response(JSON.stringify({ type: 'all_adbreak_played', data: [] }), { status: 200 }); };
  const srcP = JSON.parse(await kv2.get('source:p')); const srcQ = JSON.parse(await kv2.get('source:q'));
  await syncChannelAdBreaks({ EPGDOCTOR_USERS: kv2, DB: makeDb() }, srcP, { fetchFn: spy, nowMs: NOW });
  check('the channel own key is the one sent', seenKeys.length > 0 && seenKeys.every((k) => k === 'key-for-platform-P'));
  try { await syncChannelAdBreaks({ EPGDOCTOR_USERS: kv2, DB: makeDb() }, srcQ, { fetchFn: spy, nowMs: NOW }); check('no key at all throws', false); } catch (x) { check('channel without key and without global key refused', /aucune clé API OKAST/.test(x.message)); }
  seenKeys.length = 0;
  await syncChannelAdBreaks({ EPGDOCTOR_USERS: kv2, DB: makeDb(), OKAST_API_KEY: 'global-ES-key' }, srcQ, { fetchFn: spy, nowMs: NOW });
  check('without own key, falls back to the global secret', seenKeys.every((k) => k === 'global-ES-key'));
  seenKeys.length = 0;
  await syncChannelAdBreaks({ EPGDOCTOR_USERS: kv2, DB: makeDb(), OKAST_API_KEY: 'global-ES-key' }, srcP, { fetchFn: spy, nowMs: NOW });
  check('own key wins over the global secret', seenKeys.every((k) => k === 'key-for-platform-P'));

  // cron: only P (own key) is synced when there is no global secret
  seenKeys.length = 0;
  const cr = await runOkastAdBreaksSync({ EPGDOCTOR_USERS: kv2, DB: makeDb() }, { fetchFn: spy, nowMs: NOW });
  check('cron syncs only channels that have a key', cr.attempted === 1 && seenKeys.every((k) => k === 'key-for-platform-P'));

  await patch('p', { okast_api_key: null });
  check('key removed on null', (await getSourceOkastApiKey(kv2, 'p')) === null && JSON.parse(await kv2.get('source:p')).okastApiKeySet === false);
  await setSourceOkastApiKey(kv2, 'p', 'another-key-123');
  await deleteSource(kv2, 'p');
  check('deleting the source deletes its key', (await getSourceOkastApiKey(kv2, 'p')) === null);
}

// ---- regressions found in production review (1.10.26)
{
  const kv3 = new Kv();
  // a routine re-check (analysis or 04:00 cron) rebuilds the record: it must keep the OKAST settings
  const first = await upsertSource(kv3, { url: 'https://epg.example/spica', name: 'Spica', provider: 'okast', format: 'okast', channelId: 'spica', hasErrors: false });
  await handleUpdateSource(new Request('https://x', { method: 'PATCH', body: JSON.stringify({ okast_fast_channel_uuid: '55555555-5555-5555-5555-555555555555', okast_api_key: 'spica-key-abcd1234' }) }), { EPGDOCTOR_USERS: kv3 }, '/sources/' + first.id);
  const again = await upsertSource(kv3, { url: 'https://epg.example/spica', name: 'Spica', provider: 'okast', format: 'okast', channelId: 'spica', hasErrors: false });
  check('re-check keeps the FAST uuid, the key flag and the hint', again.okastFastChannelUuid === '55555555-5555-5555-5555-555555555555' && again.okastApiKeySet === true && again.okastApiKeyHint === '\u20261234 (18 car.)');
  check('re-check never touches the stored key', (await getSourceOkastApiKey(kv3, first.id)) === 'spica-key-abcd1234');
  check('hint is the last 4 chars and the length, not the key', !JSON.stringify(again).includes('spica-key') && keyHint('spica-key-abcd1234') === '\u20261234 (18 car.)');

  // two records for the same channelId: the sync uses the one that carries the OKAST setting and a key
  // 1.10.91 : une 2e fiche pour la même source n'est plus créable (même serveur + même channelId) ; on garde le cas
  // d'une fiche en double ANCIENNE, écrite directement, que la synchro doit continuer à bien choisir.
  const blocked = await upsertSource(kv3, { url: 'https://epg.example/spica-bis', name: 'Spica bis', provider: 'okast', format: 'okast', channelId: 'spica', hasErrors: false });
  check('creating a second record for the same source returns the existing one', blocked.id === first.id);
  const dup = { id: 'legacy-dup', url: 'https://epg.example/spica-bis', name: 'Spica bis', channelId: 'spica', lastCheckedAt: new Date().toISOString() };
  await kv3.put('source:' + dup.id, JSON.stringify(dup));
  await kv3.put('sources:index', JSON.stringify([...JSON.parse(await kv3.get('sources:index')), dup.id]));
  const all2 = await listSources(kv3);
  const picked = pickOkastSource(all2, 'spica');
  check('duplicate records: picks the one with the FAST uuid and key', picked && picked.id === first.id && dup.id !== first.id);
  check('no record with a FAST uuid -> null', pickOkastSource([{ channelId: 'z' }], 'z') === null);

  // route: a 401 names the key origin and its hint, never the key
  const seen = [];
  const f401 = async (u, init) => { seen.push(init.headers['okast-api-authorization']); return new Response('', { status: 401 }); };
  const realFetch = globalThis.fetch; globalThis.fetch = f401;
  const mkReq = () => new Request('https://x/channel-ad-load-okast-sync', { method: 'POST', body: JSON.stringify({ channel_id: 'spica' }) });
  let rr = await handleOkastAdBreaksSync(mkReq(), { EPGDOCTOR_USERS: kv3, DB: {} }, { isMaster: true });
  let rj = await rr.json();
  globalThis.fetch = realFetch;
  check('route sends the stored key of the picked record', seen.length > 0 && seen.every((k) => k === 'spica-key-abcd1234'));
  check('401 message says which key was used (hint only)', rr.status === 502 && /clé de la chaîne \u20261234 \(18 car\.\)/.test(rj.error) && !rj.error.includes('spica-key'));
  // fallback origin is named too
  await handleUpdateSource(new Request('https://x', { method: 'PATCH', body: JSON.stringify({ okast_api_key: null }) }), { EPGDOCTOR_USERS: kv3 }, '/sources/' + first.id);
  globalThis.fetch = f401;
  rr = await handleOkastAdBreaksSync(mkReq(), { EPGDOCTOR_USERS: kv3, DB: {}, OKAST_API_KEY: 'es-global-key-9999' }, { isMaster: true });
  rj = await rr.json(); globalThis.fetch = realFetch;
  check('fallback to the global key is announced in the 401 message', /clé globale du Worker.*\u20269999 \(18 car\.\)/.test(rj.error) && !rj.error.includes('es-global'));
}

if (failures) { console.log('\n' + failures + ' FAILED'); process.exit(1); }
console.log('\nAll checks passed.');
