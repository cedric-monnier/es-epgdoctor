// 1.10.52 — show_program_cards (MCP Apps) : protocole, choix des programmes, contenu pour le modèle vs pour la vue,
// sécurité du rendu (aucun HTML injecté depuis les données EPG), et rendu réel de la vue dans un navigateur sans tête
// avec un hôte simulé (poignée de main, résultat d'outil, redimensionnement). Le rendu navigateur est ignoré (avec
// message) si Playwright n'est pas installé.
import { DatabaseSync } from 'node:sqlite';
import { handleMcpMessage, MCP_TOOLS } from '../src/lib/mcp-server.js';
import { PROGRAM_CARDS_URI, PROGRAM_CARDS_HTML, MCP_APP_MIME, CARDS_META_KEY, pickPrograms, buildProgramCardsResult, buildProgramTimelineResult, pickWindowPrograms, timelineWindowStart, TIMELINE_WINDOW_MS } from '../src/lib/mcp-program-cards.js';

let failures = 0;
const check = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) failures++; };

const auth = { authorized: true, scopes: ['channels:read'], accessModes: ['mcp'] };
const noScope = { authorized: true, scopes: [], accessModes: ['mcp'] };
const call = (env, args, a = auth) => handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'show_program_cards', arguments: args } }, env, a, '1.10.52');

// --- environnement : D1 simulée (SQLite) + KV avec une source ---
const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE programs(id INTEGER PRIMARY KEY, channel_id TEXT, program_id TEXT, title TEXT, subtitle TEXT, description TEXT, category TEXT, start_at TEXT, end_at TEXT, duration_seconds INT, image_url TEXT, language TEXT, has_error INT, checked_at TEXT)`);
const ins = db.prepare('INSERT INTO programs(channel_id,program_id,title,subtitle,description,category,start_at,end_at,duration_seconds,image_url,language,has_error,checked_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
const AT = Date.parse('2026-11-21T20:50:00Z');
const rows = [
  ['Question QUIZ 10', 'Estac europe', 'q', '["Société"]', '2026-11-21T20:45:12Z', '2026-11-21T20:46:24Z', 72, 'https://serveur-canal32.fr/q.jpg', 'fr', 0],
  ['25 ans avec vous : les reportages marquants', "2019 : Ecole Normale d'Instituteurs", 'À l’occasion de ses 25 ans…', '["Société","Society"]', '2026-11-21T20:46:24Z', '2026-11-21T20:54:09Z', 465, 'https://serveur-canal32.fr/a.jpg', 'fr', 0],
  ['<img src=x onerror=alert(1)>Piège', '<script>alert(2)</script>', 'desc <b>gras</b>', '["Test"]', '2026-11-21T20:54:09Z', '2026-11-21T20:56:47Z', 158, 'http://insecure.example/a.jpg', 'fr', 1],
  ['Publicité', null, null, '[]', '2026-11-21T20:56:47Z', '2026-11-21T21:00:08Z', 201, null, null, null],
  ["L'Heure Éco, L'Interview", null, null, '["Info"]', '2026-11-21T21:00:08Z', '2026-11-21T21:14:25Z', 857, null, 'fr', 0],
  ['Publicité', null, null, '[]', '2026-11-21T21:14:25Z', '2026-11-21T21:15:39Z', 74, null, null, null],
  ['Plus tard', null, null, '[]', '2026-11-21T21:15:39Z', '2026-11-21T22:00:00Z', 2661, null, 'fr', 0],
];
let n = 0;
for (const [t, sub, d, cat, s, e, dur, img, lang, err] of rows) ins.run('CANAL32', 'pid' + (n++), t, sub, d, cat, s, e, dur, img, lang, err, '2026-11-21T04:02:21.000Z');
const d1 = { prepare(sql) { const st = db.prepare(sql); return { bind(...a) { return { async all() { return { results: st.all(...a) }; } }; } }; } };
const kv = new Map();
kv.set('sources:index', JSON.stringify(['uuid-canal32']));
kv.set('source:uuid-canal32', JSON.stringify({ id: 'uuid-canal32', channelId: 'CANAL32', name: 'CANAL32', provider: 'okast', logoUrl: 'https://serveur-canal32.fr/logo.png' }));
const env = { DB: d1, EPGDOCTOR_USERS: { async get(k) { return kv.has(k) ? kv.get(k) : null; }, async put(k, v) { kv.set(k, v); } } };

// --- protocole ---
{
  const init = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, env, auth, '1.10.52');
  check('initialize : capacité resources déclarée', init.result.capabilities.resources !== undefined && init.result.capabilities.tools !== undefined);
  check('initialize : version demandée reconnue reprise', init.result.protocolVersion === '2025-06-18');
  const unk = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '1999-01-01' } }, env, auth, 'x');
  check('initialize : version inconnue -> comportement historique 2024-11-05', unk.result.protocolVersion === '2024-11-05');
  const list = await handleMcpMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, env, auth, 'x');
  const t = list.result.tools.find((x) => x.name === 'show_program_cards');
  check('tools/list : show_program_cards annonce sa vue ui:// (clé standard et clé héritée)', t && t._meta.ui.resourceUri === PROGRAM_CARDS_URI && t._meta['ui/resourceUri'] === PROGRAM_CARDS_URI);
  check('tools/list : les autres outils n’ont pas de _meta ui', list.result.tools.filter((x) => x.name !== 'show_program_cards' && x.name !== 'show_channel_rotation' && x.name !== 'show_channel_format' && x.name !== 'show_channel_daypart').every((x) => !x._meta));
  const rl = await handleMcpMessage({ jsonrpc: '2.0', id: 3, method: 'resources/list', params: {} }, env, auth, 'x');
  check('resources/list : la vue des cartes avec le type MCP App', rl.result.resources.length === 1 && rl.result.resources[0].uri === PROGRAM_CARDS_URI && rl.result.resources[0].mimeType === MCP_APP_MIME);
  const rr = await handleMcpMessage({ jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: PROGRAM_CARDS_URI } }, env, auth, 'x');
  const c0 = rr.result.contents[0];
  check('resources/read : HTML de la vue + CSP déclarée', c0.mimeType === MCP_APP_MIME && c0.text === PROGRAM_CARDS_HTML && Array.isArray(c0._meta.ui.csp.resourceDomains) && c0._meta.ui.csp.resourceDomains.includes('https://serveur-canal32.fr'));
  const bad = await handleMcpMessage({ jsonrpc: '2.0', id: 5, method: 'resources/read', params: { uri: 'ui://autre' } }, env, auth, 'x');
  check('resources/read : ressource inconnue -> erreur JSON-RPC', bad.error && bad.error.code === -32002);
  const tpl = await handleMcpMessage({ jsonrpc: '2.0', id: 6, method: 'resources/templates/list', params: {} }, env, auth, 'x');
  check('resources/templates/list : liste vide', Array.isArray(tpl.result.resourceTemplates) && tpl.result.resourceTemplates.length === 0);
}

// --- outil ---
{
  const denied = await call(env, { channel_id: 'CANAL32' }, noScope);
  check('sans le scope channels:read : refusé', denied.result.isError === true);
  const res = await call(env, { channel_id: 'CANAL32', at: new Date(AT).toISOString(), count: 3 });
  const r = res.result;
  check('résultat : isError false, texte + structuredContent + _meta de la vue', r.isError === false && r.content[0].type === 'text' && r.structuredContent && r._meta && r._meta[CARDS_META_KEY]);
  const sc = r.structuredContent;
  check('programme à l’antenne à 21:50 CET en tête, puis les suivants', sc.shown === 3 && sc.programs[0].title.startsWith('25 ans') && sc.programs[0].status === 'on_air' && sc.programs[1].status === 'next');
  check('heures locales Europe/Paris (CET) pour le modèle', sc.programs[0].local_time === '21:46–21:54' && sc.timezone === 'Europe/Paris');
  check('chaîne nommée par la source', sc.channel.name === 'CANAL32');
  const meta = r._meta[CARDS_META_KEY];
  check('la vue reçoit les descriptions ; le modèle non', meta.cards[0].description && meta.cards[0].description.startsWith('À l’occasion') && !JSON.stringify(sc).includes('occasion'));
  check('image http (non sécurisée) écartée, image https gardée', meta.cards[0].image_url === 'https://serveur-canal32.fr/a.jpg' && meta.cards[1].image_url === null);
  check('erreur EPG signalée', meta.cards[1].has_error === true && sc.programs[1].epg_error === true);
  check('le texte du modèle reste court', r.content[0].text.length < 3000);
  const none = await call(env, { channel_id: 'CANAL32', at: '2027-01-01T00:00:00Z' });
  check('aucun programme : shown 0 + message, sans erreur', none.result.isError === false && none.result.structuredContent.shown === 0 && /Aucun/.test(none.result.structuredContent.note));
  const byUuid = await call(env, { channel_uuid: 'uuid-canal32', at: new Date(AT).toISOString(), count: 1 });
  check('channel_uuid accepté', byUuid.result.structuredContent.shown === 1);
  const noChan = await call(env, {});
  check('sans chaîne : erreur d’outil claire', noChan.result.isError === true && /channel_id/.test(noChan.result.content[0].text));
  check('count invalide : erreur d’outil', (await call(env, { channel_id: 'CANAL32', count: 99 })).result.isError === true);
  check('at invalide : erreur d’outil', (await call(env, { channel_id: 'CANAL32', at: 'pas une date' })).result.isError === true);
  const tz = await call(env, { channel_id: 'CANAL32', at: new Date(AT).toISOString(), count: 1, timezone: 'Mars/Olympus' });
  check('fuseau invalide : repli sur Europe/Paris', tz.result.structuredContent.timezone === 'Europe/Paris');
  const utc = await call(env, { channel_id: 'CANAL32', at: new Date(AT).toISOString(), count: 1, timezone: 'UTC' });
  check('fuseau UTC respecté', utc.result.structuredContent.programs[0].local_time === '20:46–20:54');
}

// --- choix des programmes (pur) ---
{
  const p = (s, e) => ({ title: 't', start: s, end: e });
  const L = [p('2026-11-21T10:00:00Z', '2026-11-21T11:00:00Z'), p('2026-11-21T11:00:00Z', '2026-11-21T12:00:00Z'), p('2026-11-21T12:00:00Z', '2026-11-21T13:00:00Z')];
  const at = (iso) => Date.parse(iso);
  check('entre deux programmes (trou) : le prochain ouvre la liste', pickPrograms([p('2026-11-21T10:00:00Z', '2026-11-21T10:30:00Z'), p('2026-11-21T11:00:00Z', '2026-11-21T12:00:00Z')], at('2026-11-21T10:45:00Z'), 2)[0].status === 'next');
  check('à la frontière exacte, le suivant est à l’antenne', pickPrograms(L, at('2026-11-21T11:00:00Z'), 1)[0].program.start === '2026-11-21T11:00:00Z' && pickPrograms(L, at('2026-11-21T11:00:00Z'), 1)[0].status === 'on_air');
  check('count borné à 6', pickPrograms(Array.from({ length: 20 }, (_, i) => p(new Date(Date.UTC(2026, 10, 21, i)).toISOString(), new Date(Date.UTC(2026, 10, 21, i + 1)).toISOString())), at('2026-11-21T00:30:00Z'), 50).length === 6);
  check('liste vide ou tout passé : aucun programme', pickPrograms([], 0, 3).length === 0 && pickPrograms(L, at('2026-11-22T00:00:00Z'), 3).length === 0);
  const big = buildProgramCardsResult({ channelId: 'X', channelName: 'X', logoUrl: null, programs: [{ title: 'a'.repeat(5000), description: 'd'.repeat(5000), start: '2026-11-21T10:00:00Z', end: '2026-11-21T11:00:00Z', category: [], image_url: null }], atMs: at('2026-11-21T10:30:00Z'), count: 1 });
  check('titre et description tronqués', big._meta[CARDS_META_KEY].cards[0].title.length <= 200 && big._meta[CARDS_META_KEY].cards[0].description.length <= 600);
}

// --- mini-frise (1.10.53) : serveur ---
{
  const tr = await call(env, { channel_id: 'CANAL32', at: new Date(AT).toISOString(), layout: 'timeline' });
  const r = tr.result, sc = r.structuredContent, meta = r._meta[CARDS_META_KEY];
  check('frise : résultat complet (texte + structuredContent + _meta de la vue)', r.isError === false && sc.layout === 'timeline' && meta.layout === 'timeline');
  check('frise : la fenêtre démarre au DÉBUT du programme en cours (21:46:24 CET) et dure 4 h', sc.window.start === '2026-11-21T20:46:24.000Z' && sc.window.end === '2026-11-22T00:46:24.000Z');
  check('frise : seuls les programmes de la fenêtre (le quiz d’avant, qui finit à son début, n’y est pas), triés', meta.cards.length === 6 && meta.cards[0].title.startsWith('25 ans') && meta.cards.every((c, i, a) => i === 0 || a[i - 1].start <= c.start));
  check('frise : le premier programme est celui à l’antenne, les autres suivent', meta.cards[0].status === 'on_air' && meta.cards.slice(1).every((c) => c.status === 'next'));
  check('frise : programme sélectionné par défaut = celui à l’antenne (le premier)', meta.selected === 0);
  check('frise : descriptions seulement pour la vue, et tronquées à 300', meta.cards[0].description && !JSON.stringify(sc).includes('occasion') && meta.cards.every((c) => !c.description || c.description.length <= 300));
  check('frise : résumé du modèle court, avec heures locales', r.content[0].text.length < 6000 && sc.programs[0].local_time === '21:46–21:54');
  check('frise : image http écartée comme pour les cartes, image https gardée', meta.cards[1].image_url === null && meta.cards[0].image_url === 'https://serveur-canal32.fr/a.jpg');
  const noneT = await call(env, { channel_id: 'CANAL32', at: '2027-01-01T00:00:00Z', layout: 'timeline' });
  check('frise : fenêtre vide -> shown 0, sans erreur', noneT.result.isError === false && noneT.result.structuredContent.shown === 0);
  const inMid = await call(env, { channel_id: 'CANAL32', at: '2026-11-21T21:05:00Z', layout: 'timeline' });
  check('frise : au milieu d’un programme (22:05 CET), la fenêtre démarre à son début (22:00:08 CET)', inMid.result.structuredContent.window.start === '2026-11-21T21:00:08.000Z');
  check('frise : jamais plus de 4 h (fin = début + 4 h exactement)', Date.parse(sc.window.end) - Date.parse(sc.window.start) === 4 * 3600000);
  check('fuseau non précisé : timezone_source = default (la vue prend l’heure locale de l’utilisateur)', sc.timezone_source === 'default' && meta.timezone_source === 'default');
  check('fuseau précisé : timezone_source = explicit', (await call(env, { channel_id: 'CANAL32', at: new Date(AT).toISOString(), layout: 'timeline', timezone: 'UTC' })).result._meta[CARDS_META_KEY].timezone_source === 'explicit');
  check('layout invalide : erreur d’outil', (await call(env, { channel_id: 'CANAL32', layout: 'grille' })).result.isError === true);
  check('layout cards explicite = comportement par défaut', (await call(env, { channel_id: 'CANAL32', at: new Date(AT).toISOString(), layout: 'cards', count: 2 })).result.structuredContent.shown === 2);
  const tl = (await handleMcpMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, env, auth, 'x')).result.tools.find((x) => x.name === 'show_program_cards');
  check('tools/list : paramètre layout (cards | timeline) déclaré', JSON.stringify(tl.inputSchema.properties.layout.enum) === '["cards","timeline"]');
  const mk = (i) => ({ title: 'P' + i, start: new Date(AT - 3600000 + i * 60000).toISOString(), end: new Date(AT - 3600000 + (i + 1) * 60000).toISOString(), category: [] });
  check('frise : au plus 80 programmes', pickWindowPrograms(Array.from({ length: 200 }, (_, i) => mk(i)), AT - 3600000).length === 80);
  const q = (s, e) => ({ title: 'q', start: s, end: e });
  const two = [q('2026-11-21T10:00:00Z', '2026-11-21T11:00:00Z'), q('2026-11-21T11:00:00Z', '2026-11-21T12:00:00Z')];
  check('début de fenêtre : programme en cours', timelineWindowStart(two, Date.parse('2026-11-21T10:30:00Z')) === Date.parse('2026-11-21T10:00:00Z'));
  check('début de fenêtre : pile à la frontière = le programme qui commence', timelineWindowStart(two, Date.parse('2026-11-21T11:00:00Z')) === Date.parse('2026-11-21T11:00:00Z'));
  check('début de fenêtre : trou de grille = début du prochain programme', timelineWindowStart([q('2026-11-21T10:00:00Z', '2026-11-21T10:30:00Z'), q('2026-11-21T11:00:00Z', '2026-11-21T12:00:00Z')], Date.parse('2026-11-21T10:45:00Z')) === Date.parse('2026-11-21T11:00:00Z'));
  check('début de fenêtre : aucune donnée -> l’instant demandé', timelineWindowStart([], 123456) === 123456);
  check('frise : un programme qui finit pile au début de la fenêtre n’y figure pas', pickWindowPrograms([{ title: 'x', start: new Date(AT - 7200000).toISOString(), end: new Date(AT - 3600000).toISOString() }], AT - 3600000).length === 0);
  check('frise : un long programme qui chevauche la fenêtre y figure', pickWindowPrograms([{ title: 'film', start: new Date(AT - 10800000).toISOString(), end: new Date(AT + 20000000).toISOString() }], AT - 3600000).length === 1);
  check('constantes : fenêtre = 4 h', TIMELINE_WINDOW_MS === 4 * 3600000);
}

// --- la vue ne doit jamais injecter de HTML issu des données ---
{
  const script = PROGRAM_CARDS_HTML.slice(PROGRAM_CARDS_HTML.indexOf('<script>'));
  check('la vue n’utilise ni innerHTML ni insertAdjacentHTML ni document.write', !/innerHTML|insertAdjacentHTML|document\.write|outerHTML/.test(script));
  check('la vue n’appelle aucun service (ni fetch ni XMLHttpRequest ni WebSocket)', !/\bfetch\s*\(|XMLHttpRequest|WebSocket/.test(script));
}

// --- rendu réel de la vue, hôte simulé ---
let chromium = null;
try { ({ chromium } = await import('playwright')); } catch { try { ({ chromium } = (await import('module')).createRequire(import.meta.url)('playwright')); } catch { /* absent */ } }
if (!chromium) {
  console.log('SKIP — Playwright indisponible : rendu navigateur non vérifié.');
} else {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 700, height: 600 }, timezoneId: 'Europe/Paris' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => { errors.push('DIALOG ' + d.message()); d.dismiss(); });
  // Hôte simulé : la vue est chargée dans un iframe, l'hôte répond à ui/initialize puis pousse le résultat de l'outil.
  const res = await call(env, { channel_id: 'CANAL32', at: new Date(AT).toISOString(), count: 3 });
  await page.setContent('<iframe id="f" style="width:680px;height:500px;border:0"></iframe>');
  await page.evaluate(({ html, result }) => {
    window.__log = [];
    const f = document.getElementById('f');
    window.addEventListener('message', (e) => {
      const m = e.data;
      if (!m || typeof m !== 'object') return;
      window.__log.push(m.method || 'response');
      if (m.method === 'ui/initialize') {
        e.source.postMessage({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2026-01-26', hostInfo: { name: 'test', version: '1' }, hostCapabilities: {} } }, '*');
        setTimeout(() => e.source.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: result }, '*'), 50);
      }
      if (m.method === 'ui/notifications/size-changed') window.__height = m.params.height;
    });
    f.srcdoc = html;
  }, { html: PROGRAM_CARDS_HTML, result: res.result });
  await page.waitForFunction(() => window.__height && window.__log.includes('ui/notifications/initialized'), null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(600);
  const frame = page.frameLocator('#f');
  const cards = await frame.locator('.card').count();
  check('rendu : 3 cartes dessinées', cards === 3);
  check('rendu : la carte à l’antenne porte le badge « À l’antenne » et une barre de progression', (await frame.locator('.card.now .badge').innerText()).toLowerCase() === "à l'antenne" && (await frame.locator('.card.now .bar i').count()) === 1);
  check('rendu : heures en CET dans la carte', (await frame.locator('.card.now .meta b').innerText()) === '21:46–21:54');
  check('rendu : titre piégé affiché comme TEXTE (aucune balise ni image injectée)', (await frame.locator('.card.err .title').innerText()).includes('<img src=x') && (await frame.locator('.card.err img.pic[src^="http:"]').count()) === 0 && (await frame.locator('img[src="x"]').count()) === 0);
  check('rendu : description à balises affichée comme texte', (await frame.locator('.card.err .desc').innerText()).includes('<b>gras</b>'));
  check('rendu : carte en erreur EPG marquée', (await frame.locator('.card.err .errtag').count()) === 1);
  check('rendu : la vue a signalé sa hauteur à l’hôte', (await page.evaluate(() => window.__height)) > 150);
  check('rendu : poignée de main ui/initialize puis initialized', await page.evaluate(() => window.__log.includes('ui/initialize') && window.__log.includes('ui/notifications/initialized')));
  check('rendu : aucune erreur de page, aucune boîte de dialogue', errors.length === 0);
  // --- mini-frise : rendu réel et clic ---
  {
    const tlRes = await call(env, { channel_id: 'CANAL32', at: new Date(AT).toISOString(), layout: 'timeline' });
    const page2 = await browser.newPage({ viewport: { width: 760, height: 620 }, timezoneId: 'Europe/Paris' });
    const errs = [];
    page2.on('pageerror', (e) => errs.push(String(e)));
    page2.on('dialog', (d) => { errs.push('DIALOG ' + d.message()); d.dismiss(); });
    await page2.setContent('<iframe id="f" style="width:720px;height:560px;border:0"></iframe>');
    await page2.evaluate(({ html, result }) => {
      window.__h = 0;
      window.addEventListener('message', (e) => {
        const m = e.data;
        if (!m || typeof m !== 'object') return;
        if (m.method === 'ui/initialize') {
          e.source.postMessage({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2026-01-26' } }, '*');
          setTimeout(() => e.source.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: result }, '*'), 50);
        }
        if (m.method === 'ui/notifications/size-changed') window.__h = m.params.height;
      });
      document.getElementById('f').srcdoc = html;
    }, { html: PROGRAM_CARDS_HTML, result: tlRes.result });
    await page2.waitForTimeout(900);
    const fr = page2.frameLocator('#f');
    check('frise rendu : un bloc par programme', (await fr.locator('.blk').count()) === 6);
    check('frise rendu : graduations horaires (4 h) et repère de l’instant', (await fr.locator('.tick').count()) === 4 && (await fr.locator('.track .nowline').count()) === 1);
    check('frise rendu : le programme à l’antenne est sélectionné et sa carte est affichée dessous', (await fr.locator('.blk.sel').count()) === 1 && (await fr.locator('.detail .card .title').innerText()).startsWith('25 ans'));
    check('frise rendu : 1re graduation 22:00 (heure locale Paris), 1er bloc collé à gauche', (await fr.locator('.tick').first().innerText()) === '22:00' && parseFloat(await fr.locator('.blk').first().evaluate((e) => e.style.left)) === 0);
    const box = await fr.locator('.detail .card').boundingBox();
    check('frise rendu : la carte de détail est visible, en flux normal, sous la frise (pas de style de repère hérité)', box && box.width > 300 && box.height > 40 && (await fr.locator('.detail .card').evaluate((e) => getComputedStyle(e).position)) === 'relative');
    const w = await fr.locator('.blk').evaluateAll((els) => els.map((e) => ({ l: parseFloat(e.style.left), w: parseFloat(e.style.width), n: e.classList.contains('narrow') })));
    check('frise rendu : blocs ordonnés, jamais superposés (fin de l’un <= début du suivant, à 0,35 % près)', w.every((b, i) => i === 0 || w[i - 1].l + w[i - 1].w <= b.l + 0.35));
    check('frise rendu : les vignettes de moins de 0,8 % sont des traits', w.every((b) => b.n === (b.w < 0.8)) && w.some((b) => b.n));
    await fr.locator('.blk').nth(2).click();
    check('frise rendu : un clic ouvre la carte du programme cliqué', (await fr.locator('.blk.sel').count()) === 1 && (await fr.locator('.detail .card .title').innerText()) === 'Publicité' && (await fr.locator('.blk').nth(2).getAttribute('class')).includes('sel'));
    await fr.locator('.blk').nth(1).focus();
    await page2.keyboard.press('Enter');
    check('frise rendu : accessible au clavier (Entrée)', (await fr.locator('.detail .card .title').innerText()).includes('<img src=x'));
    check('frise rendu : titre piégé en texte (aucune balise injectée)', (await fr.locator('img[src="x"]').count()) === 0 && (await fr.locator('.detail .card .sub').innerText()).includes('<script>'));
    check('frise rendu : l’hôte a reçu une hauteur', (await page2.evaluate(() => window.__h)) > 150);
    check('frise rendu : aucune erreur, aucune boîte de dialogue', errs.length === 0);
    await page2.close();
  }

  // --- heure locale : celle de l'ordinateur de l'utilisateur, sauf fuseau imposé ---
  {
    const run = async (timezoneId, args) => {
      const r = await call(env, { channel_id: 'CANAL32', at: new Date(AT).toISOString(), count: 1, ...args });
      const pg = await browser.newPage({ viewport: { width: 700, height: 400 }, timezoneId });
      await pg.setContent('<iframe id="f" style="width:680px;height:360px;border:0"></iframe>');
      await pg.evaluate(({ html, result }) => {
        window.addEventListener('message', (e) => { const m = e.data; if (m && m.method === 'ui/initialize') { e.source.postMessage({ jsonrpc: '2.0', id: m.id, result: {} }, '*'); setTimeout(() => e.source.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: result }, '*'), 50); } });
        document.getElementById('f').srcdoc = html;
      }, { html: PROGRAM_CARDS_HTML, result: r.result });
      await pg.waitForTimeout(700);
      const t = await pg.frameLocator('#f').locator('.card .meta b').first().innerText();
      await pg.close();
      return t;
    };
    check('heure locale : utilisateur à Paris -> 21:46–21:54', (await run('Europe/Paris', {})) === '21:46–21:54');
    check('heure locale : utilisateur à New York -> 15:46–15:54 (la vue suit l’ordinateur)', (await run('America/New_York', {})) === '15:46–15:54');
    check('fuseau imposé (Europe/Paris) : respecté même si l’ordinateur est à New York', (await run('America/New_York', { timezone: 'Europe/Paris' })) === '21:46–21:54');
  }

  // résultat vide et résultat en erreur
  await page.evaluate(() => document.getElementById('f').contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { isError: true } }, '*'));
  await page.waitForTimeout(200);
  check('rendu : résultat en erreur -> message, pas de carte', (await frame.locator('.card').count()) === 0 && /pas pu/.test(await frame.locator('.msg').innerText()));
  await browser.close();
}

if (failures) { console.log(failures + ' check(s) FAILED.'); process.exit(1); }
console.log('All checks passed.');
