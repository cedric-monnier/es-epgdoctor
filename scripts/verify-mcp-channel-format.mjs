// 1.10.72 — show_channel_format : carte « Format & rythme » d'une chaîne dans la conversation (MCP Apps).
import { DatabaseSync } from 'node:sqlite';
import { handleMcpMessage } from '../src/lib/mcp-server.js';
import { PROGRAM_CARDS_URI, PROGRAM_CARDS_HTML, CARDS_META_KEY } from '../src/lib/mcp-program-cards.js';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
const auth = { authorized: true, scopes: ['channels:read'], accessModes: ['mcp'] };
const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE programs(id INTEGER PRIMARY KEY, channel_id TEXT, program_id TEXT, title TEXT, subtitle TEXT, description TEXT, category TEXT, start_at TEXT, end_at TEXT, duration_seconds INT, image_url TEXT, language TEXT, has_error INT, checked_at TEXT)`);
const ins = db.prepare('INSERT INTO programs(channel_id,program_id,title,subtitle,description,category,start_at,end_at,duration_seconds,image_url,language,has_error,checked_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
const now = Date.now(), H = 3600000; let n = 0;
const add = (title, offH, mins, img) => { const s = new Date(now + offH * H); ins.run('SPICA', 'p' + n++, title, null, null, '["Documentaire"]', s.toISOString(), new Date(s.getTime() + mins * 60000).toISOString(), mins * 60, img, 'fr', 0, new Date().toISOString()); };
for (let i = 0; i < 5; i++) add('Flash court', 1 + i * 6, 15, 'https://img.example/flash.jpg');
for (let i = 0; i < 3; i++) add('Reportage', 2 + i * 30, 55, 'https://img.example/rep.jpg');
add('Unique', 40, 30, null);
add('<img src=x onerror=alert(1)>Piège', 3, 20, 'http://insecure/x.jpg'); add('<img src=x onerror=alert(1)>Piège', 27, 20, null);
const d1 = { prepare(sql) { const st = db.prepare(sql); return { bind(...a) { return { async all() { return { results: st.all(...a) }; } }; } }; } };
const kv = new Map();
kv.set('sources:index', JSON.stringify(['u1']));
kv.set('source:u1', JSON.stringify({ id: 'u1', channelId: 'SPICA', name: 'ADRENALINE SPICA LIFE', provider: 'okast', logoUrl: 'https://img.example/logo.png' }));
const env = { DB: d1, EPGDOCTOR_USERS: { async get(k) { return kv.has(k) ? kv.get(k) : null; }, async put(k, v) { kv.set(k, v); } } };
const call = (args, a = auth) => handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'show_channel_format', arguments: args } }, env, a, 'x');
const list = await handleMcpMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, env, auth, 'x');
const tl = list.result.tools.find((x) => x.name === 'show_channel_format');
ck('tools/list : outil annoncé avec la vue ui://', tl && tl._meta.ui.resourceUri === PROGRAM_CARDS_URI);
const r = await call({ channel_id: 'SPICA', lang: 'fr' });
ck('appel OK', !r.result.isError);
const sc = r.result.structuredContent; const meta = r.result._meta[CARDS_META_KEY];
ck('durée médiane et moyenne présentes', sc.stats.median_duration_minutes > 0 && sc.stats.mean_duration_minutes > 0 && sc.stats.program_count === 11);
ck('histogramme non vide, pourcentages cohérents', sc.histogram.length > 0 && sc.histogram.every((b) => b.pct >= 0 && b.pct <= 100));
ck('plus court = Flash court (15 min), plus long = Reportage (55 min)', sc.shortest[0].title === 'Flash court' && sc.shortest[0].duration_min === 15 && sc.longest[0].title === 'Reportage' && sc.longest[0].duration_min === 55);
ck('images http écartées', !JSON.stringify(meta).includes('http://insecure'));
ck('clé limitée à une autre chaîne → refusé', (await call({ channel_id: 'SPICA' }, { authorized: true, scopes: ['channels:read'], accessModes: ['mcp'], channelIds: ['AUTRE'] })).result.isError === true);
ck('scope manquant refusé', (await call({ channel_id: 'SPICA' }, { authorized: true, scopes: [], accessModes: ['mcp'] })).result.isError === true);
const empty = await call({ channel_id: 'SPICA', since: '2020-01-01T00:00:00Z', until: '2020-01-05T00:00:00Z' });
ck('période vide : pas d’erreur, stats null', !empty.result.isError && empty.result.structuredContent.stats === null);
let chromium = null; try { ({ chromium } = await import('playwright')); } catch { try { ({ chromium } = (await import('module')).createRequire(import.meta.url)('playwright')); } catch {} }
if (!chromium) console.log('SKIP Playwright'); else {
  const b = await chromium.launch(); const p = await b.newPage();
  await p.route('http://app.test/**', (rt) => rt.fulfill({ contentType: 'text/html', body: PROGRAM_CARDS_HTML }));
  await p.goto('http://app.test/');
  await p.evaluate((result) => { Object.defineProperty(window, 'parent', { value: window }); window.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: result }, '*'); }, r.result);
  await p.waitForSelector('.fmt-row', { timeout: 3000 }).catch(() => {});
  const out = await p.evaluate(() => ({ rows: document.querySelectorAll('.fmt-row').length, tiles: document.querySelectorAll('.rot-tile').length, text: document.body.innerText, inj: !!document.querySelector('img[onerror]') }));
  ck('vue : barres de répartition + tuiles courts/longs', out.rows > 0 && out.tiles >= 2);
  ck('vue : libellés français', /durée médiane/i.test(out.text) && /formats les plus courts/i.test(out.text) && /ADRENALINE SPICA LIFE/.test(out.text));
  ck('vue : aucun HTML injecté', !out.inj);
  await b.close();
}
console.log(f ? f + ' échec(s)' : 'All checks passed.'); process.exit(f ? 1 : 0);
