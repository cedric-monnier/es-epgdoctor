// 1.10.56 — get_channel_ad_breaks + repères de pub sur la mini-frise. Données réelles d'ARDIVISION 2.0 du 22/11/2026
// (relevé en production, table ad_load_breaks) : 3 programmes, coupures de 100 s, dont 3 hors cadence.
import { DatabaseSync } from 'node:sqlite';
import { handleMcpMessage, MCP_TOOLS } from '../src/lib/mcp-server.js';
import { PROGRAM_CARDS_HTML, buildProgramTimelineResult, pickWindowBreaks, CARDS_META_KEY } from '../src/lib/mcp-program-cards.js';
import { buildAdBreaksResult } from '../src/lib/mcp-ad-breaks.js';

let failures = 0;
const check = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) failures++; };
const auth = { authorized: true, scopes: ['ad-load:read', 'channels:read'], accessModes: ['mcp'] };
const call = (env, name, args, a = auth) => handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, env, a, '1.10.56');

const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE programs(id INTEGER PRIMARY KEY, channel_id TEXT, program_id TEXT, title TEXT, subtitle TEXT, description TEXT, category TEXT, start_at TEXT, end_at TEXT, duration_seconds INT, image_url TEXT, language TEXT, has_error INT, checked_at TEXT)`);
db.exec(`CREATE TABLE ad_load_breaks(id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id TEXT, channel_uuid TEXT, date TEXT, break_start TEXT, break_duration_s REAL, avails_number INT, break_name TEXT, stable_id TEXT, okast_break_id TEXT, imported_at TEXT)`);
const insP = db.prepare('INSERT INTO programs(channel_id,program_id,title,subtitle,description,category,start_at,end_at,duration_seconds,image_url,language,has_error,checked_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
[
  ['Rive Droite / Rive Gauche - 06/07/00', '2026-11-22T07:20:00.004Z', '2026-11-22T09:00:00.004Z'],
  ['Frou Frou : interdit aux hommes - 06/11/1993', '2026-11-22T09:00:00.005Z', '2026-11-22T10:10:00.005Z'],
  ['Ardimat du 06/03/1993', '2026-11-22T10:10:00.006Z', '2026-11-22T12:00:00.006Z'],
].forEach(([t, s, e], i) => insP.run('ARDIVISION 2.0', 'p' + i, t, null, null, '["Talk"]', s, e, Math.round((Date.parse(e) - Date.parse(s)) / 1000), null, 'fr', 0, '2026-11-22T04:01:53.000Z'));
const BR = ['07:04:57', '07:32:00', '07:45:40', '07:59:20', '08:13:00', '08:26:40', '08:40:20', '08:50:32', '09:12:00', '09:25:40', '09:39:20', '09:53:00', '09:57:43', '10:22:00', '10:35:40', '10:49:20', '11:03:00', '11:16:40', '11:33:07', '12:12:00', '12:25:40'];
const insB = db.prepare('INSERT INTO ad_load_breaks(channel_id,date,break_start,break_duration_s,break_name,imported_at) VALUES (?,?,?,?,?,?)');
BR.forEach((t) => insB.run('ARDIVISION 2.0', '2026-11-22', '2026-11-22T' + t + '.000Z', 100.031, 'Ad break 1m30', '2026-11-22T04:00:00Z'));
const d1 = { prepare(sql) { const st = db.prepare(sql); return { bind(...a) { return { async all() { return { results: st.all(...a) }; } }; } }; } };
const kv = new Map();
kv.set('sources:index', JSON.stringify(['u-ardi']));
kv.set('source:u-ardi', JSON.stringify({ id: 'u-ardi', channelId: 'ARDIVISION 2.0', name: 'ARDIVISION 2.0', provider: 'okast' }));
const env = { DB: d1, EPGDOCTOR_USERS: { async get(k) { return kv.has(k) ? kv.get(k) : null; }, async put(k, v) { kv.set(k, v); } } };
const AT = Date.parse('2026-11-22T08:55:03Z');

// --- outil ---
check('outil déclaré, scope ad-load:read, sans _meta ui', (() => { const t = MCP_TOOLS.find((x) => x.name === 'get_channel_ad_breaks'); return t && t.scope === 'ad-load:read' && !t.meta; })());
{
  const r = await call(env, 'get_channel_ad_breaks', { channel_id: 'ARDIVISION 2.0', since: '2026-11-22T07:20:00Z', until: '2026-11-22T12:00:00Z' });
  const j = JSON.parse(r.result.content[0].text);
  check('18 coupures entre 08:20 et 13:00 (Paris)', j.count === 18 && j.breaks.length === 18);
  check('heures locales Paris (UTC+1) : première 08:32:00, dernière 12:33:07', j.breaks[0].local_time === '08:32:00' && j.breaks[17].local_time === '12:33:07' && j.timezone === 'Europe/Paris');
  check('durée 100 s par coupure, total ≈ 1800 s', j.breaks.every((b) => b.duration_s === 100) && Math.abs(j.total_s - 1800.5) < 1);
  const bp = Object.fromEntries(j.by_program.map((g) => [g.program, g.breaks]));
  check('par programme : 7 / 5 / 6', bp['Rive Droite / Rive Gauche - 06/07/00'] === 7 && bp['Frou Frou : interdit aux hommes - 06/11/1993'] === 5 && bp['Ardimat du 06/03/1993'] === 6);
  check('la coupure 10:57:43 (Paris) est rattachée à Frou Frou, 4,7 min après la précédente', j.breaks[11].local_time === '10:57:43' && j.breaks[11].program.startsWith('Frou Frou') && j.breaks[11].since_previous_min === 4.7);
  check('la coupure de 08:04:57 (avant la fenêtre) est exclue', !j.breaks.some((b) => b.local_time === '08:04:57'));
  const ny = JSON.parse((await call(env, 'get_channel_ad_breaks', { channel_id: 'ARDIVISION 2.0', since: '2026-11-22T07:20:00Z', until: '2026-11-22T08:00:00Z', timezone: 'America/New_York' })).result.content[0].text);
  check('fuseau imposé : New York (UTC-5) 02:32:00', ny.breaks[0].local_time === '02:32:00' && ny.timezone === 'America/New_York');
  const def = JSON.parse((await call(env, 'get_channel_ad_breaks', { channel_id: 'ARDIVISION 2.0' })).result.content[0].text);
  check('sans paramètres : fenêtre maintenant + 4 h, pas d’erreur', def.window && Date.parse(def.window.until) - Date.parse(def.window.since) === 4 * 3600 * 1000);
  const none = JSON.parse((await call(env, 'get_channel_ad_breaks', { channel_id: 'ARDIVISION 2.0', since: '2026-01-01T00:00:00Z', until: '2026-01-01T04:00:00Z' })).result.content[0].text);
  check('fenêtre sans donnée : count 0 et note explicite', none.count === 0 && /Aucune coupure/.test(none.note));
  const big = await call(env, 'get_channel_ad_breaks', { channel_id: 'ARDIVISION 2.0', since: '2026-11-20T00:00:00Z', until: '2026-11-23T00:00:00Z' });
  check('fenêtre > 48 h refusée', !!(big.error || (big.result && big.result.isError)));
  const inv = await call(env, 'get_channel_ad_breaks', { channel_id: 'ARDIVISION 2.0', since: 'pas une date' });
  check('date invalide refusée', !!(inv.error || (inv.result && inv.result.isError)));
  const noScope = await call(env, 'get_channel_ad_breaks', { channel_id: 'ARDIVISION 2.0' }, { authorized: true, scopes: ['channels:read'], accessModes: ['mcp'] });
  check('sans le scope ad-load:read : refusé', !!(noScope.error || (noScope.result && noScope.result.isError)));
}
check('fonction pure : liste vide -> count 0', buildAdBreaksResult({ channelId: 'x', breaks: [], programs: [], sinceMs: 0, untilMs: 1000 }).count === 0);

// --- frise : repères ---
const tl = await call(env, 'show_program_cards', { channel_id: 'ARDIVISION 2.0', at: new Date(AT).toISOString(), layout: 'timeline' });
{
  const meta = tl.result._meta[CARDS_META_KEY];
  const sc = tl.result.structuredContent;
  check('frise : fenêtre 07:20–11:20 UTC, 17 coupures en repères', sc.window.start === '2026-11-22T07:20:00.004Z' && meta.breaks.length === 17 && sc.ad_breaks.count === 17);
  check('frise : le modèle ne reçoit qu’un récapitulatif (pas la liste des coupures)', sc.ad_breaks.total_s === 1700 && !('breaks' in sc) && JSON.stringify(sc).length < 3000);
  check('frise : sans coupures importées, aucune erreur (repères absents)', buildProgramTimelineResult({ channelId: 'x', programs: [], atMs: AT }).structuredContent.ad_breaks.count === 0);
  check('frise : pickWindowBreaks ignore les lignes invalides et borne la fenêtre', pickWindowBreaks([{ break_start: 'nope' }, null, { break_start: '2026-11-22T07:00:00Z', break_duration_s: 60 }, { break_start: '2026-11-22T07:30:00Z', break_duration_s: 100 }], Date.parse('2026-11-22T07:20:00Z'), Date.parse('2026-11-22T11:20:00Z')).length === 1);
}
// table ad_load_breaks absente : la frise doit rester affichée
{
  const db2 = new DatabaseSync(':memory:');
  db2.exec(`CREATE TABLE programs(id INTEGER PRIMARY KEY, channel_id TEXT, program_id TEXT, title TEXT, subtitle TEXT, description TEXT, category TEXT, start_at TEXT, end_at TEXT, duration_seconds INT, image_url TEXT, language TEXT, has_error INT, checked_at TEXT)`);
  db2.prepare('INSERT INTO programs(channel_id,program_id,title,start_at,end_at,duration_seconds,checked_at) VALUES (?,?,?,?,?,?,?)').run('ARDIVISION 2.0', 'p', 'Seul', '2026-11-22T08:00:00Z', '2026-11-22T10:00:00Z', 7200, '2026-11-22T04:00:00Z');
  const d2 = { prepare(sql) { const st = db2.prepare(sql); return { bind(...a) { return { async all() { return { results: st.all(...a) }; } }; } }; } };
  const r = await call({ ...env, DB: d2 }, 'show_program_cards', { channel_id: 'ARDIVISION 2.0', at: '2026-11-22T08:55:03Z', layout: 'timeline' });
  check('frise : table ad_load_breaks absente -> frise quand même rendue, 0 repère', !r.error && r.result._meta[CARDS_META_KEY].cards.length === 1 && r.result._meta[CARDS_META_KEY].breaks.length === 0);
}

// --- rendu navigateur ---
let chromium = null;
try { ({ chromium } = await import('playwright')); } catch { try { ({ chromium } = (await import('module')).createRequire(import.meta.url)('playwright')); } catch { /* absent */ } }
if (!chromium) console.log('SKIP — Playwright absent : rendu navigateur ignoré');
else {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 760, height: 640 }, timezoneId: 'Europe/Paris' });
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.setContent('<iframe id="f" style="width:720px;height:600px;border:0"></iframe>');
  await page.evaluate(({ html, result }) => {
    window.addEventListener('message', (e) => {
      const m = e.data;
      if (m && m.method === 'ui/initialize') {
        e.source.postMessage({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2026-01-26' } }, '*');
        setTimeout(() => e.source.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: result }, '*'), 50);
      }
    });
    document.getElementById('f').srcdoc = html;
  }, { html: PROGRAM_CARDS_HTML, result: tl.result });
  await page.waitForTimeout(900);
  const fr = page.frameLocator('#f');
  check('rendu : 17 repères de pub sous la frise', (await fr.locator('.adrow .adbrk').count()) === 17);
  check('rendu : légende « Pub : 17 · 28,3 min »', (await fr.locator('.adlegend').innerText()) === 'Pub : 17 · 28.3 min');
  check('rendu : info-bulle du 1er repère = heure locale + durée (08:32 · 100 s)', (await fr.locator('.adbrk').first().getAttribute('title')) === 'Pub 08:32 · 100 s');
  const pos = await fr.locator('.adbrk').evaluateAll((els) => els.map((e) => parseFloat(e.style.left)));
  check('rendu : repères ordonnés et dans la fenêtre (0–100 %)', pos.every((p, i) => p >= 0 && p <= 100 && (i === 0 || pos[i - 1] < p)));
  const rowBox = await fr.locator('.adrow').boundingBox();
  const trackBox = await fr.locator('.track').boundingBox();
  check('rendu : la rangée de pub est sous la piste (ne recouvre pas les programmes)', rowBox && trackBox && rowBox.y >= trackBox.y + trackBox.height - 1);
  check('rendu : les blocs programme restent cliquables et sélectionnés', (await fr.locator('.blk.sel').count()) === 1);
  check('rendu : aucune erreur de page', errs.length === 0);
  await browser.close();
}
console.log(failures ? `\n${failures} échec(s)` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
