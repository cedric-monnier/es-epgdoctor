// 1.10.58 — fusion comptes / clés (option A, Cédric 2026-11-22) : un compte par partenaire (sans connexion web), ses clés API/MCP
// héritent de ses chaînes (une clé ne peut que restreindre), s'arrêtent avec le compte, et le détachement ne donne jamais plus d'accès.
import { accountAccess, createUser, updateUser, resolveAuth, createImpersonationToken, loginWithPassword } from '../src/models/users.js';
import { getUserById } from '../src/models/users.js';
import { hasScope, createApiKey, resolveApiKeyAuth, resolveKeyOwnerAccess, setApiKeyOwner, revokeApiKeysOfUser, getApiKeyById } from '../src/models/api-keys.js';
import { resolveMcpAuth } from '../src/lib/mcp-auth.js';
import { handleApiKeys } from '../src/routes/api-keys.js';
import { handleUsers } from '../src/routes/users.js';
import { handleMcpMessage } from '../src/lib/mcp-server.js';
import { API_MCP_JS } from '../src/frontend/client/api-mcp.js';
import { USERS_JS } from '../src/frontend/client/users.js';
import { TAB_API_AUDIT } from '../src/frontend/markup/tab-api-audit.js';
import { TAB_API_MCP } from '../src/frontend/markup/tab-api-mcp.js';
import { TAB_USERS } from '../src/frontend/markup/tab-users.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
const check = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) failures++; };
const store = new Map();
const kv = { async get(k) { return store.has(k) ? store.get(k) : null; }, async put(k, v) { store.set(k, v); }, async delete(k) { store.delete(k); } };
const chans = ['A', 'B', 'C'].map((c) => ({ id: 'src-' + c.toLowerCase(), channelId: c, name: 'Chaîne ' + c, provider: 'p', url: 'https://x.test/' + c.toLowerCase() }));
store.set('sources:index', JSON.stringify(chans.map((c) => c.id)));
for (const c of chans) store.set('source:' + c.id, JSON.stringify(c));
const env = { EPGDOCTOR_USERS: kv };
const req = (token) => ({ headers: { get: (h) => (h === 'Authorization' ? 'Bearer ' + token : null) } });
const authOf = (token) => resolveApiKeyAuth(req(token), env, null);
const SC = ['channels:read'];

// --- comptes ---
const konbini = await createUser(kv, { name: 'Konbini', access: { web: false, api: true, mcp: true } });
const camille = await createUser(kv, { name: 'Camille', access: { web: true, api: true, mcp: true } });
check('compte : droits explicites {web,api,mcp} ; sans précision = web seul', konbini.access.web === false && konbini.access.api && konbini.access.mcp && JSON.stringify((await createUser(kv, { name: 'Défaut' })).access) === '{"web":true,"api":false,"mcp":false}');
{
  const old = { kind: 'partner' }, olduser = {};
  check('comptes d\u2019avant : ancien « partner » = sans web ; sans champ = web, et jamais api/mcp sans octroi explicite', accountAccess(old).web === false && accountAccess(olduser).web === true && accountAccess(olduser).api === false && accountAccess(olduser).mcp === false);
}
await updateUser(kv, konbini.id, { channelIds: ['A', 'B'] });
{
  const web = await resolveAuth({ headers: { get: (h) => (h === 'Authorization' ? 'Bearer ' + konbini.token : null) } }, env, { waitUntil() {} });
  check('partenaire : son jeton de session web n’ouvre rien', web.authorized === false);
  const web2 = await resolveAuth({ headers: { get: (h) => (h === 'Authorization' ? 'Bearer ' + camille.token : null) } }, env, { waitUntil() {} });
  check('compte normal : session web inchangée', web2.authorized === true);
  check('partenaire : pas de « se connecter en tant que », pas de login par mot de passe', (await createImpersonationToken(kv, konbini.id)) === null && (await loginWithPassword(kv, 'x@y.z', 'pw')) === null);
}

// --- héritage ---
const kInherit = await createApiKey(kv, { label: 'Konbini MCP', scopes: SC, accessModes: ['api', 'mcp'], userId: konbini.id });
const kNarrow = await createApiKey(kv, { label: 'Konbini étroit', scopes: SC, accessModes: ['api', 'mcp'], channelIds: ['B', 'C'], userId: konbini.id });
const kOwn = await createApiKey(kv, { label: 'Autonome', scopes: SC, accessModes: ['api', 'mcp'], channelIds: ['C'] });
{
  const a = await authOf(kInherit.token), n = await authOf(kNarrow.token), o = await authOf(kOwn.token);
  check('clé rattachée sans chaînes propres : hérite du compte (A, B)', JSON.stringify(a.channelIds) === '["A","B"]' && a.userId === konbini.id);
  check('clé rattachée restreinte à B,C : intersection avec le compte = B seulement (ne peut jamais élargir)', JSON.stringify(n.channelIds) === '["B"]');
  check('clé autonome : comportement 1.10.57 inchangé (C)', JSON.stringify(o.channelIds) === '["C"]' && o.userId === null);
  await updateUser(kv, camille.id, { channelIds: null });
  const kAll = await createApiKey(kv, { label: 'Camille', scopes: SC, accessModes: ['mcp'], channelIds: ['A'], userId: camille.id });
  check('compte « toutes les chaînes » + clé restreinte : la clé garde les siennes (A)', JSON.stringify((await authOf(kAll.token)).channelIds) === '["A"]');
  const kAll2 = await createApiKey(kv, { label: 'Camille 2', scopes: SC, accessModes: ['mcp'], userId: camille.id });
  check('compte « toutes » + clé sans chaînes : toutes (null)', (await authOf(kAll2.token)).channelIds === null);
}
// MCP : ce que voit réellement le partenaire
const mcp = async (name, args, a) => handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { ...env, DB: { prepare: () => ({ bind: () => ({ async all() { return { results: [] }; } }) }) } }, a, '1.10.58');
{
  const a = await authOf(kInherit.token);
  const rr = await mcp('list_channels', {}, a); const list = JSON.parse(rr.result.content[0].text);
  check('MCP : list_channels du partenaire = A et B', list.channels.map((c) => c.channel_id).sort().join() === 'A,B');
  const denied = await mcp('get_channel_programs', { channel_id: 'C', since: '2026-11-22T00:00:00Z', until: '2026-11-23T00:00:00Z' }, a);
  check('MCP : la chaîne C lui est refusée', denied.result.isError === true);
}

// --- effet immédiat des changements du compte ---
{
  await updateUser(kv, konbini.id, { channelIds: ['A'] });
  check('retirer B au compte la retire à TOUTES ses clés, tout de suite', JSON.stringify((await authOf(kInherit.token)).channelIds) === '["A"]' && JSON.stringify((await authOf(kNarrow.token)).channelIds) === '[]');
  await updateUser(kv, konbini.id, { channelIds: ['A', 'B'] });
  await updateUser(kv, konbini.id, { active: false });
  check('compte désactivé : toutes ses clés refusées (REST/MCP brut)', (await authOf(kInherit.token)).authorized === false && (await authOf(kNarrow.token)).authorized === false);
  check('… sans toucher aux clés (aucune n’est révoquée) ; la clé autonome n’est pas concernée', (await getApiKeyById(kv, kInherit.id)).active === true && (await authOf(kOwn.token)).authorized === true);
  const viaMcp = await resolveMcpAuth(req(kInherit.token), env, null);
  check('… idem par resolveMcpAuth', viaMcp.authorized === false);
  await updateUser(kv, konbini.id, { active: true });
  check('compte réactivé : les clés refonctionnent', (await authOf(kInherit.token)).authorized === true);
  const ghost = await createApiKey(kv, { label: 'Orpheline', scopes: SC, accessModes: ['api'], userId: 'inexistant' });
  check('clé dont le compte est introuvable : refusée (jamais ouverte par défaut)', (await authOf(ghost.token)).authorized === false);
  check('resolveKeyOwnerAccess : compte inconnu -> ok:false', (await resolveKeyOwnerAccess(kv, { userId: 'zzz', channelIds: null })).ok === false);
}

// --- routes admin ---
const adm = (method, b) => ({ method, headers: { get: () => null }, async json() { return b; } });
const ctx = { waitUntil() {} };
{
  const ok = await handleApiKeys(adm('POST', { label: 'Rakuten', scopes: SC, access_modes: ['mcp'], user_id: camille.id }), env, '/admin/api-keys');
  const k = (await ok.json()).key;
  check('admin POST avec user_id : plus besoin de choisir les chaînes (héritage)', ok.status === 201 && k.userId === camille.id && k.channelIds === null);
  const bad = await handleApiKeys(adm('POST', { label: 'X', scopes: SC, user_id: 'nope' }), env, '/admin/api-keys');
  check('admin POST : user_id inconnu refusé (400)', bad.status === 400);
  const none = await handleApiKeys(adm('POST', { label: 'X', scopes: SC }), env, '/admin/api-keys');
  check('admin POST sans compte NI chaînes : toujours refusé (1.10.57)', none.status === 400);
  const narrow = await handleApiKeys(adm('POST', { label: 'Y', scopes: SC, user_id: konbini.id, channel_ids: ['A'] }), env, '/admin/api-keys');
  check('admin POST avec compte + channel_ids : la clé restreint en plus', JSON.stringify((await narrow.json()).key.channelIds) === '["A"]');
  // rattachement / détachement
  const standalone = await createApiKey(kv, { label: 'Libre', scopes: SC, accessModes: ['mcp'], channelIds: ['A', 'B', 'C'] });
  const att = await handleApiKeys(adm('PATCH', { user_id: konbini.id }), env, '/admin/api-keys/' + standalone.id + '/owner');
  check('admin PATCH /owner : rattache la clé (le token ne change pas), chaînes = A,B (∩ compte)', att.status === 200 && JSON.stringify((await authOf(standalone.token)).channelIds) === '["A","B"]');
  const det = await handleApiKeys(adm('PATCH', { user_id: null }), env, '/admin/api-keys/' + standalone.id + '/owner');
  const detKey = (await det.json()).key;
  check('admin PATCH /owner null : détache en GELANT les chaînes effectives (A,B), jamais « toutes »', det.status === 200 && detKey.userId === null && JSON.stringify(detKey.channelIds) === '["A","B"]' && JSON.stringify((await authOf(standalone.token)).channelIds) === '["A","B"]');
  const inheritKey = await createApiKey(kv, { label: 'Héritière', scopes: SC, accessModes: ['mcp'], userId: konbini.id });
  await updateUser(kv, konbini.id, { active: false });
  const detOff = await handleApiKeys(adm('PATCH', { user_id: null }), env, '/admin/api-keys/' + inheritKey.id + '/owner');
  check('détacher une clé dont le compte est désactivé la laisse SANS accès ([]), pas ouverte', JSON.stringify((await detOff.json()).key.channelIds) === '[]');
  await updateUser(kv, konbini.id, { active: true });
  const miss = await handleApiKeys(adm('PATCH', {}), env, '/admin/api-keys/' + standalone.id + '/owner');
  const unk = await handleApiKeys(adm('PATCH', { user_id: 'nope' }), env, '/admin/api-keys/' + standalone.id + '/owner');
  const nf = await handleApiKeys(adm('PATCH', { user_id: null }), env, '/admin/api-keys/inconnu/owner');
  check('admin PATCH /owner : corps vide 400, compte inconnu 400, clé inconnue 404', miss.status === 400 && unk.status === 400 && nf.status === 404);
}
// suppression du compte : clés révoquées
{
  const tmp = await createUser(kv, { name: 'Temp', access: { web: false, api: true, mcp: false } });
  const k1 = await createApiKey(kv, { label: 'T1', scopes: SC, accessModes: ['api'], userId: tmp.id });
  const keep = await createApiKey(kv, { label: 'Autre', scopes: SC, accessModes: ['api'], channelIds: ['A'] });
  const del = await handleUsers({ method: 'DELETE', headers: { get: () => null } }, env, '/admin/users/' + tmp.id, ctx);
  check('suppression du compte : ses clés sont révoquées (visibles « révoquées »)', del.status === 200 && (await getApiKeyById(kv, k1.id)).active === false);
  check('… les autres clés ne sont pas touchées', (await getApiKeyById(kv, keep.id)).active === true && (await authOf(keep.token)).authorized === true);
  check('revokeApiKeysOfUser : compte sans clé -> 0', (await revokeApiKeysOfUser(kv, 'personne')) === 0);
  const created = await handleUsers({ method: 'POST', headers: { get: () => null }, async json() { return { name: 'Via route', access: { web: false, api: true } }; } }, env, '/admin/users', ctx);
  check('route POST /admin/users : droits pris en compte', (await created.json()).user.access.web === false);
}

// --- droits d'accès du compte (web / api / mcp) ---
{
  const lim = await createUser(kv, { name: 'Limité', access: { web: true, api: true, mcp: false } });
  const kBoth = await createApiKey(kv, { label: 'Deux modes', scopes: SC, accessModes: ['api', 'mcp'], userId: lim.id });
  const a = await authOf(kBoth.token);
  check('clé api+mcp sur un compte sans MCP : seul « api » reste utilisable', JSON.stringify(a.accessModes) === '["api"]' && a.authorized === true);
  check('… MCP brut et JWT OAuth refusés pour cette clé', hasScope(await resolveMcpAuth(req(kBoth.token), env, null), 'channels:read', 'mcp') === false);
  await updateUser(kv, lim.id, { access: { mcp: true } });
  check('droit MCP accordé au compte : la clé l\u2019obtient aussitôt, sans changer de jeton', (await authOf(kBoth.token)).accessModes.join() === 'api,mcp' && hasScope(await resolveMcpAuth(req(kBoth.token), env, null), 'channels:read', 'mcp') === true);
  await updateUser(kv, lim.id, { access: { api: false } });
  check('droit API retiré : « api » coupé, « mcp » conservé ; le web du compte est intact', (await authOf(kBoth.token)).accessModes.join() === 'mcp' && accountAccess(await getUserById(kv, lim.id)).web === true);
  const refus = await handleApiKeys(adm('POST', { label: 'Trop', scopes: SC, access_modes: ['mcp', 'api'], user_id: konbini.id === lim.id ? '' : (await createUser(kv, { name: 'WebSeul' })).id }), env, '/admin/api-keys');
  check('création d\u2019une clé demandant un mode que le compte n\u2019accorde pas : refusée (400, message clair)', refus.status === 400 && /droit/.test((await refus.json()).error));
  const route = await handleUsers({ method: 'PATCH', headers: { get: () => null }, async json() { return { access: { web: false } }; } }, env, '/admin/users/' + lim.id, ctx);
  check('route PATCH /admin/users : change un droit sans toucher aux autres', route.status === 200 && JSON.stringify(accountAccess(await getUserById(kv, lim.id))) === '{"web":false,"api":false,"mcp":true}');
}

// --- écrans (navigateur réel) ---
let chromium = null;
try { ({ chromium } = await import('playwright')); } catch { try { ({ chromium } = (await import('module')).createRequire(import.meta.url)('playwright')); } catch { /* absent */ } }
if (!chromium) console.log('SKIP — Playwright absent : écrans ignorés');
else {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.route('http://app.test/**', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body>' + TAB_USERS + TAB_API_MCP + TAB_API_AUDIT + '</body></html>' }));
  await page.goto('http://app.test/');
  const users = [
    { id: 'u1', name: 'Konbini', access: { web: false, api: true, mcp: true }, active: true, email: null, token: 'epgd_secret_partner', channelIds: ['A', 'B'], canAddChannels: true, epgAlertChannelIds: [], lastUsedAt: null },
    { id: 'u2', name: 'Camille', access: { web: true, api: false, mcp: false }, active: true, email: 'c@x.fr', token: 'epgd_secret_user', channelIds: null, canAddChannels: true, epgAlertChannelIds: [], lastUsedAt: null },
    { id: 'u3', name: 'Rakuten', access: { web: false, api: true, mcp: true }, active: false, email: null, token: 'epgd_secret_off', channelIds: ['C'], canAddChannels: true, epgAlertChannelIds: [], lastUsedAt: null },
  ];
  const keys = [
    { id: 'k1', label: 'Konbini MCP', tokenPrefix: 'epgd_api_aaaa', scopes: ['channels:read'], accessModes: ['mcp'], active: true, createdAt: '2026-11-22T10:00:00Z', lastUsedAt: null, channelIds: null, userId: 'u1' },
    { id: 'k2', label: 'Étroite', tokenPrefix: 'epgd_api_bbbb', scopes: ['channels:read'], accessModes: ['mcp'], active: true, createdAt: '2026-11-22T10:00:00Z', lastUsedAt: null, channelIds: ['A'], userId: 'u1' },
    { id: 'k3', label: 'Rakuten key', tokenPrefix: 'epgd_api_cccc', scopes: ['channels:read'], accessModes: ['mcp'], active: true, createdAt: '2026-11-22T10:00:00Z', lastUsedAt: null, channelIds: null, userId: 'u3' },
    { id: 'k4', label: 'Autonome', tokenPrefix: 'epgd_api_dddd', scopes: ['channels:read'], accessModes: ['api'], active: true, createdAt: '2026-11-22T10:00:00Z', lastUsedAt: null, channelIds: ['C'], userId: null },
    { id: 'k5', label: 'Orpheline', tokenPrefix: 'epgd_api_eeee', scopes: ['channels:read'], accessModes: ['api'], active: true, createdAt: '2026-11-22T10:00:00Z', lastUsedAt: null, channelIds: null, userId: 'disparu' },
  ];
  await page.evaluate(({ utils, i18n, api, usersJs, users, keys }) => {
    window.__calls = [];
    window.authHeaders = () => ({ Authorization: 'Bearer t' });
    window.fetch = async (u, o) => {
      window.__calls.push({ u, m: (o && o.method) || 'GET', b: o && o.body });
      if (u === '/admin/users') return { ok: true, json: async () => ({ users }) };
      if (u === '/admin/api-keys') return { ok: true, json: async () => ({ keys, known_scopes: [] }) };
      if (u === '/sources') return { ok: true, json: async () => ({ sources: [{ channelId: 'A', name: 'Chaîne A' }, { channelId: 'B', name: 'Chaîne B' }] }) };
      return { ok: true, json: async () => ({}) };
    };
    const s = document.createElement('script');
    s.textContent = utils + '\n' + i18n + '\n' + usersJs + '\n' + api + '\nwindow.__r = { loadApiKeys, loadUsers, showAccountModal };';
    document.body.appendChild(s);
  }, { utils: UTILS_JS, i18n: I18N_JS, api: API_MCP_JS, usersJs: USERS_JS, users, keys });
  if (errs.length) console.log('PAGEERR', errs.slice(0, 3));
  await page.evaluate(() => window.__r.loadUsers());
  const rows = await page.locator('#userList .user-row').allInnerTexts();
  const partnerRow = rows.find((r) => r.includes('Konbini')), userRow = rows.find((r) => r.includes('Camille'));
  check('écran comptes : droits affichés (API · MCP, pas Web) et 2 clés API/MCP', /Droits : API · MCP/.test(partnerRow) && /2 clés API\/MCP/.test(partnerRow));
  check('écran comptes : pas de jeton de session, ni lien mot de passe, ni « se connecter en tant que » pour un compte sans accès web', !/epgd_secret_partner/.test(partnerRow) && !/Régénérer|Se connecter en tant|mot de passe/i.test(partnerRow.replace(/Mot de passe non défini/i, '')));
  check('écran comptes : un compte avec Web n\u2019affiche plus de jeton, mais le bouton mot de passe', !/epgd_secret_user/.test(userRow) && /Définir le mot de passe/.test(userRow) && /0 clés API\/MCP/.test(userRow));
  check('écran comptes : les trois droits à cocher à la création (Web coché par défaut)', (await page.locator('#newUserWeb').isChecked()) && !(await page.locator('#newUserApi').isChecked()) && (await page.locator('#newUserMcp').count()) === 1);
  check('panneau Modifier : les droits du compte sont pré-cochés (Web non, API oui, MCP oui)', !(await page.locator('#editWeb-u1').isChecked()) && (await page.locator('#editApi-u1').isChecked()) && (await page.locator('#editMcp-u1').isChecked()));
  await page.locator('#editWeb-u1').check();
  await page.evaluate(() => window.saveEditPanel('u1'));
  await page.waitForTimeout(100);
  const editCall = await page.evaluate(() => window.__calls.filter((c) => c.m === 'PATCH' && c.u === '/admin/users/u1'));
  check('panneau Modifier : enregistrer envoie access {web,api,mcp} (un seul compte par personne, droits réglables)', editCall.length === 1 && JSON.parse(editCall[0].b).access.web === true && JSON.parse(editCall[0].b).access.api === true && JSON.parse(editCall[0].b).access.mcp === true);
  await page.evaluate(() => window.__calls.length = 0);
  await page.evaluate(() => window.__r.loadApiKeys());
  const krows = await page.locator('#apiKeyList .user-row').allInnerTexts();
  const k = (label) => krows.find((r) => r.includes(label));
  check('écran clés : « Compte : Konbini » (+ ses droits) + chaînes héritées (2)', /Compte : Konbini/.test(k('Konbini MCP')) && /héritées du compte \(2\)/.test(k('Konbini MCP')));
  check('écran clés : clé rattachée et restreinte -> « restreintes à 1 »', /restreintes à 1/.test(k('Étroite')));
  check('écran clés : compte désactivé signalé « clé coupée »', /désactivé — clé coupée/.test(k('Rakuten key')));
  check('écran clés : clé autonome et clé orpheline signalées', /aucun \(clé autonome\)/.test(k('Autonome')) && /introuvable — clé refusée/.test(k('Orpheline')));
  // modal compte
  await page.locator('#apiKeyList .user-row').nth(3).locator('button', { hasText: 'Compte' }).click();
  await page.waitForSelector('.modal-box');
  check('modal compte : aucun coché pour une clé autonome ; comptes actifs listés (le désactivé non)', (await page.locator('.acctRb:checked').getAttribute('value')) === '' && (await page.locator('.acctRb').count()) === 3);
  await page.locator('.acctRb[value="u2"]').check();
  await page.locator('#acctSaveBtn').click();
  await page.waitForTimeout(100);
  const patch = await page.evaluate(() => window.__calls.filter((c) => c.m === 'PATCH'));
  check('modal compte : enregistrer envoie PATCH /owner avec le user_id choisi', patch.length === 1 && patch[0].u === '/admin/api-keys/k4/owner' && patch[0].b === JSON.stringify({ user_id: 'u2' }));
  await page.evaluate(() => { window.__p = window.__r.showAccountModal('T', 'u1', [{ id: 'u1', name: 'Konbini', kind: 'partner', active: true, channelIds: ['A'] }]); });
  await page.waitForSelector('.modal-box');
  check('modal compte : le compte actuel est pré-coché', (await page.locator('.acctRb:checked').getAttribute('value')) === 'u1');
  await page.locator('.acctRb[value=""]').check();
  await page.locator('#acctSaveBtn').click();
  check('modal compte : « Aucun » renvoie userId null (détacher)', JSON.stringify(await page.evaluate(() => window.__p)) === '{"userId":null}');
  await page.evaluate(() => { window.__p2 = window.__r.showAccountModal('T', null, []); });
  await page.waitForSelector('.modal-box');
  await page.keyboard.press('Escape');
  check('modal compte : Échap annule (null)', (await page.evaluate(() => window.__p2)) === null);
  check('écrans : aucune erreur de page', errs.length === 0);
  await browser.close();
}
console.log(failures ? `\n${failures} échec(s)` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
