// 1.10.57 — périmètre de chaînes des clés API / MCP / OAuth. Cédric, 2026-11-22 : « si je donne un accès MCP à un
// utilisateur, il peut voir toutes les chaînes. ça ne marche pas comme système ». Une clé restreinte ne doit ni lister,
// ni lire, ni rafraîchir une chaîne hors périmètre, sur REST comme sur MCP ; les clés historiques restent ouvertes.
import { DatabaseSync } from 'node:sqlite';
import { createApiKey, resolveApiKeyAuth, updateApiKeyChannels, removeChannelFromApiKeys, normalizeChannelIds, listApiKeys } from '../src/models/api-keys.js';
import { handleApiKeys } from '../src/routes/api-keys.js';
import { handleMcpMessage, MCP_TOOLS } from '../src/lib/mcp-server.js';
import * as V1 from '../src/routes/v1-api.js';
import { API_MCP_JS } from '../src/frontend/client/api-mcp.js';
import { TAB_API_AUDIT } from '../src/frontend/markup/tab-api-audit.js';
import { TAB_API_MCP } from '../src/frontend/markup/tab-api-mcp.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
const check = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) failures++; };

const store = new Map();
const kv = { async get(k) { return store.has(k) ? store.get(k) : null; }, async put(k, v) { store.set(k, v); }, async delete(k) { store.delete(k); } };
const chans = [
  { id: 'src-a', channelId: 'A', name: 'Chaîne A', provider: 'p', url: 'https://x/a.xml' },
  { id: 'src-b', channelId: 'B', name: 'Chaîne B', provider: 'p', url: 'https://x/b.xml' },
  { id: 'src-c', channelId: 'C', name: 'Chaîne C', provider: 'p', url: 'https://x/c.xml' },
];
store.set('sources:index', JSON.stringify(chans.map((c) => c.id)));
for (const c of chans) store.set('source:' + c.id, JSON.stringify(c));

const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE programs(id INTEGER PRIMARY KEY, channel_id TEXT, program_id TEXT, title TEXT, subtitle TEXT, description TEXT, category TEXT, start_at TEXT, end_at TEXT, duration_seconds INT, image_url TEXT, language TEXT, has_error INT, checked_at TEXT)`);
for (const c of ['A', 'B', 'C']) db.prepare('INSERT INTO programs(channel_id,title,start_at,end_at,duration_seconds,checked_at) VALUES (?,?,?,?,?,?)').run(c, 'Prog ' + c, '2026-11-22T08:00:00Z', '2026-11-22T10:00:00Z', 7200, '2026-11-22T04:00:00Z');
const d1 = { prepare(sql) { let st; try { st = db.prepare(sql); } catch { st = { all: () => [] }; } const mk = (a) => ({ async all() { try { return { results: st.all(...a) }; } catch { return { results: [] }; } }, async run() { return {}; }, async first() { return null; } }); return { ...mk([]), bind: (...a) => mk(a) }; } };
const env = { DB: d1, EPGDOCTOR_USERS: kv };

const ALL_SCOPES = ['channels:read', 'channels:write', 'quality:read', 'ad-load:read', 'content:read', 'monetization:read'];
const req = (token) => ({ method: 'GET', headers: { get: (h) => (h === 'Authorization' ? 'Bearer ' + token : null) } });
const authOf = async (token) => resolveApiKeyAuth(req(token), env, null);

// --- modèle ---
const kAB = await createApiKey(kv, { label: 'Partenaire AB', scopes: ALL_SCOPES, accessModes: ['api', 'mcp'], channelIds: [' A ', 'B', 'B', '', 42] });
const kNone = await createApiKey(kv, { label: 'Aucune', scopes: ALL_SCOPES, accessModes: ['api', 'mcp'], channelIds: [] });
const kLegacy = await createApiKey(kv, { label: 'Historique', scopes: ALL_SCOPES, accessModes: ['api', 'mcp'] });
{
  const raw = JSON.parse(store.get('apikey:' + kLegacy.id)); delete raw.channelIds; store.set('apikey:' + kLegacy.id, JSON.stringify(raw)); // clé d'avant 1.10.57
  check('normalizeChannelIds : nettoie, déduplique, ignore les non-chaînes', JSON.stringify(kAB.channelIds) === JSON.stringify(['A', 'B']));
  check('normalizeChannelIds : null/undefined = toutes, non-tableau = aucune', normalizeChannelIds(null) === null && normalizeChannelIds(undefined) === null && normalizeChannelIds('A').length === 0);
  const a = await authOf(kAB.token), n = await authOf(kNone.token), l = await authOf(kLegacy.token);
  check('resolveApiKeyAuth : tableau restreint / vide / clé historique sans champ (= toutes)', JSON.stringify(a.channelIds) === '["A","B"]' && JSON.stringify(n.channelIds) === '[]' && l.channelIds === null);
  const listed = await listApiKeys(kv);
  check('listApiKeys expose channelIds (jamais le hash)', listed.find((k) => k.id === kAB.id).channelIds.length === 2 && !('tokenHash' in listed[0]));
}

// --- REST ---
const url = (path, params) => { const u = new URL('http://x/v1/api/channels' + path); for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, v); return u; };
const body = (obj) => ({ method: 'POST', headers: { get: () => null }, async json() { return obj; } });
const authAB = await authOf(kAB.token), authNone = await authOf(kNone.token), authLegacy = await authOf(kLegacy.token);
{
  const ids = async (a) => (await (await V1.handleV1Channels(req('x'), env, url(''), a)).json()).data.channels.map((c) => c.channel_id).sort();
  check('REST /channels : clé A+B ne liste que A et B', JSON.stringify(await ids(authAB)) === '["A","B"]');
  check('REST /channels : clé sans chaîne -> liste vide ; clé historique -> les 3', (await ids(authNone)).length === 0 && JSON.stringify(await ids(authLegacy)) === '["A","B","C"]');
  const P = { since: '2026-11-22T00:00:00Z', until: '2026-11-23T00:00:00Z' };
  const okA = await V1.handleV1ChannelPrograms(req('x'), env, url('/programs', { channel_id: 'A', ...P }), authAB);
  check('REST /programs : chaîne autorisée -> 200 avec ses programmes', okA.status === 200 && (await okA.json()).data.programs.length === 1);
  const noC = await V1.handleV1ChannelPrograms(req('x'), env, url('/programs', { channel_id: 'C', ...P }), authAB);
  const noCj = await noC.json();
  check('REST /programs : chaîne hors périmètre -> 403 CHANNEL_FORBIDDEN, aucun programme', noC.status === 403 && noCj.code === 'CHANNEL_FORBIDDEN' && !noCj.data);
  const byUuid = await V1.handleV1ChannelPrograms(req('x'), env, url('/programs', { channel_uuid: 'src-c', ...P }), authAB);
  check('REST : le contournement par channel_uuid est aussi refusé (403)', byUuid.status === 403);
  const legacyC = await V1.handleV1ChannelPrograms(req('x'), env, url('/programs', { channel_id: 'C', ...P }), authLegacy);
  check('REST : une clé historique (sans périmètre) lit toujours C', legacyC.status === 200);
  const forbidden = {
    quality: V1.handleV1ChannelQuality(req('x'), env, url('/quality', { channel_id: 'C', range: 'week' }), authAB),
    heatmap: V1.handleV1ChannelHeatmap(req('x'), env, url('/heatmap', { channel_id: 'C' }), authAB),
    'ad-load': V1.handleV1ChannelAdLoad(req('x'), env, url('/ad-load', { channel_id: 'C' }), authAB),
    'ad-fill-rate': V1.handleV1ChannelAdFillRate(req('x'), env, url('/ad-fill-rate', { channel_id: 'C' }), authAB),
    monetization: V1.handleV1ChannelMonetization(req('x'), env, url('/monetization', { channel_id: 'C' }), authAB),
    'ssai-heatmap': V1.handleV1ChannelSsaiHeatmap(req('x'), env, url('/ssai-heatmap', { channel_id: 'C' }), authAB),
    refresh: V1.handleV1ChannelRefresh(body({ channel_id: 'C' }), env, url('/refresh'), authAB),
    context: V1.handleV1ChannelContext(req('x'), env, url('/context', { channel_id: 'C', ...P }), authAB),
  };
  for (const [name, p] of Object.entries(forbidden)) check('REST /' + name + ' : chaîne C refusée (403)', (await p).status === 403);
}

// --- MCP ---
const mcpCall = (name, args, auth) => handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, env, auth, '1.10.57');
const textOf = (r) => JSON.stringify(r.result ? r.result.content : r.error);
{
  const list = JSON.parse((await mcpCall('list_channels', {}, authAB)).result.content[0].text);
  check('MCP list_channels : ne montre que A et B', list.count === 2 && list.channels.every((c) => ['A', 'B'].includes(c.channel_id)));
  check('MCP list_channels : clé historique -> les 3', JSON.parse((await mcpCall('list_channels', {}, authLegacy)).result.content[0].text).count === 3);
  const ok = await mcpCall('get_channel_programs', { channel_id: 'A', since: '2026-11-22T00:00:00Z', until: '2026-11-23T00:00:00Z' }, authAB);
  check('MCP get_channel_programs : chaîne autorisée OK', !ok.result.isError && textOf(ok).includes('Prog A'));
  const channelTools = MCP_TOOLS.filter((t) => t.inputSchema && t.inputSchema.properties && 'channel_id' in t.inputSchema.properties);
  check('MCP : tous les outils par chaîne sont couverts par le test (10 : tous sauf list_channels)', channelTools.length === MCP_TOOLS.length - 1);
  for (const t of channelTools) {
    const args = { channel_id: 'C', since: '2026-11-22T00:00:00Z', until: '2026-11-22T04:00:00Z', week_start: '2026-11-16T00:00:00Z' };
    const r = await mcpCall(t.name, args, authAB);
    const msg = textOf(r);
    check('MCP ' + t.name + ' : chaîne C refusée, aucune donnée de C', r.result && r.result.isError === true && /accès à cette chaîne/.test(msg) && !msg.includes('Prog C'));
  }
  const viaUuid = await mcpCall('get_channel_programs', { channel_uuid: 'src-c', since: '2026-11-22T00:00:00Z', until: '2026-11-23T00:00:00Z' }, authAB);
  check('MCP : le contournement par channel_uuid est aussi refusé', viaUuid.result.isError === true);
  const cardsA = await mcpCall('show_program_cards', { channel_id: 'A', at: '2026-11-22T08:30:00Z' }, authAB);
  check('MCP show_program_cards : chaîne autorisée OK', !cardsA.result.isError);
  const none = await mcpCall('get_channel_programs', { channel_id: 'A', since: '2026-11-22T00:00:00Z', until: '2026-11-23T00:00:00Z' }, authNone);
  check('MCP : clé « aucune chaîne » ne lit rien', none.result.isError === true);
}

// --- admin (routes) ---
const adminReq = (method, b) => ({ method, headers: { get: () => null }, async json() { return b; } });
{
  const refuse = await handleApiKeys(adminReq('POST', { label: 'X', scopes: ['channels:read'] }), env, '/admin/api-keys');
  check('admin POST : une NOUVELLE clé sans choix de chaînes est refusée (400)', refuse.status === 400);
  const empty = await handleApiKeys(adminReq('POST', { label: 'X', scopes: ['channels:read'], channel_ids: [] }), env, '/admin/api-keys');
  check('admin POST : channel_ids vide refusé', empty.status === 400);
  const ok = await handleApiKeys(adminReq('POST', { label: 'Konbini', scopes: ['channels:read'], access_modes: ['mcp'], channel_ids: ['A'] }), env, '/admin/api-keys');
  const k = (await ok.json()).key;
  check('admin POST : clé créée avec ses chaînes', ok.status === 201 && JSON.stringify(k.channelIds) === '["A"]');
  const all = await handleApiKeys(adminReq('POST', { label: 'Interne', scopes: ['channels:read'], all_channels: true }), env, '/admin/api-keys');
  check('admin POST : all_channels:true = toutes (null), choix explicite', (await all.json()).key.channelIds === null);
  const patch = await handleApiKeys(adminReq('PATCH', { channel_ids: ['A', 'C'] }), env, '/admin/api-keys/' + k.id + '/channels');
  check('admin PATCH /channels : met à jour sans changer le token', patch.status === 200 && JSON.stringify((await patch.json()).key.channelIds) === '["A","C"]' && (await authOf(k.token)).authorized);
  const bad = await handleApiKeys(adminReq('PATCH', {}), env, '/admin/api-keys/' + k.id + '/channels');
  check('admin PATCH /channels : corps sans choix refusé', bad.status === 400);
  const nf = await handleApiKeys(adminReq('PATCH', { all_channels: true }), env, '/admin/api-keys/inconnu/channels');
  check('admin PATCH /channels : clé inconnue -> 404', nf.status === 404);
  const back = await handleApiKeys(adminReq('PATCH', { all_channels: true }), env, '/admin/api-keys/' + k.id + '/channels');
  check('admin PATCH /channels : all_channels:true repasse en « toutes »', (await back.json()).key.channelIds === null);
  const touched = await removeChannelFromApiKeys(kv, 'B', 'src-b');
  const afterAB = (await authOf(kAB.token)).channelIds;
  check('suppression d’une chaîne : retirée des listes des clés (A+B -> A)', touched === 1 && JSON.stringify(afterAB) === '["A"]');
  await updateApiKeyChannels(kv, kAB.id, ['A', 'B']);
}

// --- écran (navigateur réel) ---
let chromium = null;
try { ({ chromium } = await import('playwright')); } catch { try { ({ chromium } = (await import('module')).createRequire(import.meta.url)('playwright')); } catch { /* absent */ } }
if (!chromium) console.log('SKIP — Playwright absent : écran ignoré');
else {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  const keys = [
    { id: 'k1', label: 'Interne', tokenPrefix: 'epgd_api_aaaa', scopes: ['channels:read'], accessModes: ['api'], active: true, createdAt: '2026-08-24T10:00:00Z', lastUsedAt: null },
    { id: 'k2', label: 'Konbini', tokenPrefix: 'epgd_api_bbbb', scopes: ['channels:read'], accessModes: ['mcp'], active: true, createdAt: '2026-11-22T10:00:00Z', lastUsedAt: null, channelIds: ['A', 'B', 'ZZ'] },
  ];
  await page.route('http://app.test/**', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body>' + TAB_API_MCP + TAB_API_AUDIT + '</body></html>' }));
  await page.goto('http://app.test/');
  await page.evaluate(({ utils, i18n, api, keys }) => {
    window.__calls = [];
    window.authHeaders = () => ({ Authorization: 'Bearer t' });
    window.fetch = async (u, o) => {
      window.__calls.push({ u, m: (o && o.method) || 'GET', b: o && o.body });
      if (u === '/sources') return { ok: true, json: async () => ({ sources: [{ channelId: 'A', name: 'Chaîne A' }, { channelId: 'B', name: 'Chaîne B' }, { channelId: 'C', name: 'Chaîne C' }] }) };
      if (u === '/admin/api-keys') return { ok: true, json: async () => ({ keys, known_scopes: [] }) };
      return { ok: true, json: async () => ({}) };
    };
    const s = document.createElement('script');
    s.textContent = utils + '\n' + i18n + '\n' + api + '\nwindow.__ready = { loadApiKeys, showChannelsModal };';
    document.body.appendChild(s);
  }, { utils: UTILS_JS, i18n: I18N_JS, api: API_MCP_JS, keys });
  if (errs.length) console.log('PAGEERR', errs.slice(0, 3));
  await page.evaluate(() => window.__ready.loadApiKeys());
  const html = await page.locator('#apiKeyList').innerHTML();
  check('écran : clé sans périmètre = « toutes les chaînes ⚠ » en rouge', /toutes les cha.nes/.test(html) && html.includes('color:var(--red)'));
  check('écran : clé restreinte = nombre et noms des chaînes', html.includes('3 · A, B, ZZ'));
  check('écran : bouton « Chaînes » sur chaque clé', (await page.locator('#apiKeyList button', { hasText: 'Chaînes' }).count()) === 2);
  // modal d'édition
  await page.locator('#apiKeyList .user-row').nth(1).locator('button', { hasText: 'Chaînes' }).click();
  await page.waitForSelector('.modal-box');
  check('écran : cases cochées = périmètre actuel ; chaîne supprimée (ZZ) toujours visible pour être décochée', (await page.locator('.chCb:checked').count()) === 3 && (await page.locator('.chCb[data-id="ZZ"]').count()) === 1);
  await page.locator('.chCb[data-id="ZZ"]').uncheck();
  await page.locator('.chCb[data-id="B"]').uncheck();
  await page.locator('#chSaveBtn').click();
  await page.waitForTimeout(100);
  const patch = await page.evaluate(() => window.__calls.filter((c) => c.m === 'PATCH'));
  check('écran : enregistrer envoie PATCH /channels avec la liste choisie (A)', patch.length === 1 && patch[0].u === '/admin/api-keys/k2/channels' && patch[0].b === JSON.stringify({ channel_ids: ['A'] }));
  // « toutes » désactive les cases ; vide refusé
  await page.evaluate(() => { window.__p = window.__ready.showChannelsModal('Test', [], [{ id: 'A', name: 'Chaîne A' }]); });
  await page.waitForSelector('.modal-box');
  await page.locator('#chSaveBtn').click();
  check('écran : aucune chaîne cochée -> refus avec message, fenêtre toujours ouverte', (await page.locator('#chError').innerText()).length > 10 && (await page.locator('.modal-box').count()) === 1);
  await page.locator('#chAllCb').check();
  check('écran : « Toutes les chaînes » désactive les cases', (await page.locator('.chCb:disabled').count()) === 1);
  await page.locator('#chSaveBtn').click();
  check('écran : « Toutes » est renvoyé explicitement', JSON.stringify(await page.evaluate(() => window.__p)) === '{"all":true}');
  await page.evaluate(() => { window.__p2 = window.__ready.showChannelsModal('Test', null, [{ id: 'A', name: 'Chaîne A' }]); });
  await page.waitForSelector('.modal-box');
  check('écran : périmètre null ouvre la fenêtre sur « Toutes » coché', await page.locator('#chAllCb').isChecked());
  await page.keyboard.press('Escape');
  check('écran : Échap annule (null) et ferme la fenêtre', (await page.evaluate(() => window.__p2)) === null && (await page.locator('.modal-box').count()) === 0);
  check('écran : aucune erreur de page', errs.length === 0);
  await browser.close();
}
console.log(failures ? `\n${failures} échec(s)` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
