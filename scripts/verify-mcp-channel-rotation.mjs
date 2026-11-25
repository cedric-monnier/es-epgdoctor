// 1.10.71 — show_channel_rotation : carte « Rotation » d'une chaîne dans la conversation (MCP Apps).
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
const call = (args, a = auth) => handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'show_channel_rotation', arguments: args } }, env, a, 'x');
const list = await handleMcpMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, env, auth, 'x');
const t = list.result.tools.find((x) => x.name === 'show_channel_rotation');
ck('tools/list : outil annoncé avec la vue ui://', t && t._meta.ui.resourceUri === PROGRAM_CARDS_URI);
const r = await call({ channel_id: 'SPICA', lang: 'fr' });
ck('appel OK', !r.result.isError);
const meta = r.result._meta[CARDS_META_KEY]; const sc = r.result.structuredContent;
ck('stats : 11 programmes, 4 titres uniques', sc.stats.program_count === 11 && sc.stats.unique_title_count === 4);
ck('plus rapide : Flash court, 5 diffusions, intervalle médian 6 h', sc.fastest_rotation[0].title === 'Flash court' && sc.fastest_rotation[0].airings === 5 && sc.fastest_rotation[0].median_interval_hours === 6);
ck('titre diffusé une seule fois exclu des « plus rapides »', !sc.fastest_rotation.some((x) => x.title === 'Unique'));
ck('les plus rediffusés : Flash court en tête', sc.most_repeated[0].title === 'Flash court');
ck('images http non sécurisées écartées (https uniquement)', !JSON.stringify(meta).includes('http://insecure'));
ck('le texte pour le modèle demande de ne pas recopier la carte', /ne pas la recopier/.test(sc.note));
ck('clé limitée à une autre chaîne → refusé', (await call({ channel_id: 'SPICA' }, { authorized: true, scopes: ['channels:read'], accessModes: ['mcp'], channelIds: ['AUTRE'] })).result.isError === true);
ck('période > 31 jours refusée', (await call({ channel_id: 'SPICA', since: '2026-01-01T00:00:00Z', until: '2026-03-01T00:00:00Z' })).result.isError === true);
ck('scope manquant refusé', (await call({ channel_id: 'SPICA' }, { authorized: true, scopes: [], accessModes: ['mcp'] })).result.isError === true);
const empty = await call({ channel_id: 'SPICA', since: '2020-01-01T00:00:00Z', until: '2020-01-05T00:00:00Z' });
ck('période vide : message clair, pas d’erreur', !empty.result.isError && empty.result.structuredContent.stats === null);
let chromium = null; try { ({ chromium } = await import('playwright')); } catch { try { ({ chromium } = (await import('module')).createRequire(import.meta.url)('playwright')); } catch {} }
if (!chromium) console.log('SKIP Playwright'); else {
  const b = await chromium.launch(); const p = await b.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.route('http://app.test/**', (rt) => rt.fulfill({ contentType: 'text/html', body: PROGRAM_CARDS_HTML }));
  await p.goto('http://app.test/');
  await p.evaluate((result) => { window.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: result }, '*'); }, r.result);
  // le script ignore les messages dont la source n'est pas window.parent : on simule via parent === window
  await p.evaluate((result) => { Object.defineProperty(window, 'parent', { value: window }); window.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: result }, '*'); }, r.result);
  await p.waitForSelector('.rot-tile', { timeout: 3000 }).catch(() => {});
  const out = await p.evaluate(() => ({ tiles: document.querySelectorAll('.rot-tile').length, text: document.body.innerText, svg: !!document.querySelector('svg circle'), badges: [...document.querySelectorAll('.rot-badge')].map((x) => x.textContent), inj: !!document.querySelector('img[onerror]') }));
  console.log(out.badges.join(' | '));
  ck('vue : donut + tuiles (plus rapides + plus rediffusés)', out.svg && out.tiles >= 3);
  ck('vue : libellés en français et nom de chaîne', /reviennent le plus vite/i.test(out.text) && /ADRENALINE SPICA LIFE/.test(out.text) && /intervalle médian/i.test(out.text));
  ck('vue : badge intervalle · diffusions (6h00 · x5)', out.badges.some((x) => x.includes('6h00') && x.includes('x5')));
  ck('vue : aucun HTML injecté depuis les titres', !out.inj);
  await b.close();
}
console.log(f ? f + ' échec(s)' : 'All checks passed.'); process.exit(f ? 1 : 0);
