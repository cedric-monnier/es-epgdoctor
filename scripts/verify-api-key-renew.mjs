// 1.10.61 — « Renouveler » une clé (nouveau jeton, mêmes réglages) / « Réactiver » une clé révoquée (Cédric, 2026-11-22).
import { createApiKey, renewApiKey, revokeApiKey, resolveApiKeyAuth, getApiKeyById, listApiKeys } from '../src/models/api-keys.js';
import { handleApiKeys } from '../src/routes/api-keys.js';
import { resolveMcpAuth } from '../src/lib/mcp-auth.js';
import { API_MCP_JS } from '../src/frontend/client/api-mcp.js';
import { TAB_API_AUDIT } from '../src/frontend/markup/tab-api-audit.js';
import { TAB_API_MCP } from '../src/frontend/markup/tab-api-mcp.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
const store = new Map();
const kv = { async get(k) { return store.has(k) ? store.get(k) : null; }, async put(k, v) { store.set(k, v); }, async delete(k) { store.delete(k); } };
const env = { EPGDOCTOR_USERS: kv };
const req = (t) => ({ headers: { get: (h) => (h === 'Authorization' ? 'Bearer ' + t : null) } });
const auth = (t) => resolveApiKeyAuth(req(t), env, null);
const k = await createApiKey(kv, { label: 'Konbini MCP', scopes: ['channels:read', 'ad-load:read'], accessModes: ['api', 'mcp'], channelIds: ['A', 'B'] });
await auth(k.token);
const before = await getApiKeyById(kv, k.id);
const r = await renewApiKey(kv, k.id);
ck('renouvellement : nouveau jeton, différent, préfixe mis à jour, hash jamais renvoyé', r.token && r.token !== k.token && r.tokenPrefix === r.token.slice(0, 17) && r.tokenPrefix !== k.tokenPrefix && !('tokenHash' in r));
ck('ancien jeton refusé immédiatement', (await auth(k.token)).authorized === false);
const a = await auth(r.token);
ck('nouveau jeton accepté avec les MÊMES réglages (scopes, modes, chaînes), même id', a.authorized === true && a.keyId === k.id && JSON.stringify(a.channelIds) === '["A","B"]' && a.accessModes.join() === 'api,mcp' && a.scopes.join() === 'channels:read,ad-load:read');
ck('« dernier accès » remis à zéro, date de renouvellement posée, date de création conservée', (await getApiKeyById(kv, k.id)).lastUsedAt === null && !!(await getApiKeyById(kv, k.id)).renewedAt && (await getApiKeyById(kv, k.id)).createdAt === before.createdAt);
ck('une seule entrée dans la liste (pas de doublon)', (await listApiKeys(kv)).filter((x) => x.id === k.id).length === 1 && !JSON.stringify(await listApiKeys(kv)).includes('tokenHash'));
ck('le jeton MCP brut suit la même règle', (await resolveMcpAuth(req(k.token), env, null)).authorized === false && (await resolveMcpAuth(req(r.token), env, null)).authorized === true);
await revokeApiKey(kv, k.id);
ck('clé révoquée : le jeton courant est refusé', (await auth(r.token)).authorized === false);
const r2 = await renewApiKey(kv, k.id);
ck('renouveler une clé révoquée la RÉACTIVE (nouveau jeton, revokedAt vidé)', (await auth(r2.token)).authorized === true && (await getApiKeyById(kv, k.id)).revokedAt === null && (await auth(r.token)).authorized === false);
ck('clé inconnue : null', (await renewApiKey(kv, 'nope')) === null);
const adm = (m) => ({ method: m, headers: { get: () => null }, async json() { return {}; } });
const ok = await handleApiKeys(adm('POST'), env, '/admin/api-keys/' + k.id + '/renew');
const body = await ok.json();
ck('route POST /admin/api-keys/:id/renew : 200 + key.token', ok.status === 200 && body.key.token && body.key.id === k.id && !('tokenHash' in body.key));
ck('route : clé inconnue 404', (await handleApiKeys(adm('POST'), env, '/admin/api-keys/nope/renew')).status === 404);
// écran
let chromium = null; try { ({ chromium } = await import('playwright')); } catch { try { ({ chromium } = (await import('module')).createRequire(import.meta.url)('playwright')); } catch {} }
if (!chromium) console.log('SKIP Playwright'); else {
  const b = await chromium.launch(); const p = await b.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.route('http://app.test/**', (rt) => rt.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body>' + TAB_API_MCP + TAB_API_AUDIT + '</body></html>' }));
  await p.goto('http://app.test/');
  const keys = [
    { id: 'k1', label: 'Active', tokenPrefix: 'epgd_api_aaaa', scopes: ['channels:read'], accessModes: ['mcp'], active: true, createdAt: '2026-11-22T10:00:00Z', lastUsedAt: null, channelIds: ['A'], userId: null },
    { id: 'k2', label: 'Révoquée', tokenPrefix: 'epgd_api_bbbb', scopes: ['channels:read'], accessModes: ['mcp'], active: false, createdAt: '2026-11-22T10:00:00Z', lastUsedAt: null, channelIds: ['A'], userId: null },
  ];
  await p.evaluate(({ utils, i18n, api, keys }) => {
    window.__calls = []; window.authHeaders = () => ({});
    window.fetch = async (u, o) => { window.__calls.push({ u, m: (o && o.method) || 'GET' });
      if (u === '/admin/api-keys') return { ok: true, json: async () => ({ keys, known_scopes: [] }) };
      if (u === '/admin/users') return { ok: true, json: async () => ({ users: [] }) };
      if (u.endsWith('/renew')) return { ok: true, json: async () => ({ key: { id: 'k1', token: 'epgd_api_NEWSECRET' } }) };
      return { ok: true, json: async () => ({}) }; };
    const s = document.createElement('script'); s.textContent = utils + '\n' + i18n + '\n' + api + '\nwindow.__r = { loadApiKeys };'; document.body.appendChild(s);
    window.__modal = []; window.showConfirmModal = async (t, d, c) => { window.__modal.push(t + '|' + c); return true; };
    window.showApiKeyModal = async (tok) => { window.__shown = tok; };
  }, { utils: UTILS_JS, i18n: I18N_JS, api: API_MCP_JS, keys });
  await p.evaluate(() => window.__r.loadApiKeys());
  const rows = await p.locator('#apiKeyList .user-row').allInnerTexts();
  ck('écran : « Renouveler » sur la clé active, « Réactiver » sur la clé révoquée', /Renouveler/.test(rows[0]) && /Révoquer/.test(rows[0]) && /Réactiver/.test(rows[1]) && !/Révoquer/.test(rows[1].replace('Révoquée', '')));
  await p.locator('#apiKeyList .user-row').nth(0).locator('button', { hasText: 'Renouveler' }).click();
  await p.waitForTimeout(150);
  const st = await p.evaluate(() => ({ calls: window.__calls.filter((c) => c.m === 'POST'), shown: window.__shown, modal: window.__modal }));
  ck('écran : confirmation puis POST /renew, et le NOUVEAU jeton est affiché (une fois)', st.calls.length === 1 && st.calls[0].u === '/admin/api-keys/k1/renew' && st.shown === 'epgd_api_NEWSECRET' && /Renouveler cette clé/.test(st.modal[0]));
  await p.locator('#apiKeyList .user-row').nth(1).locator('button', { hasText: 'Réactiver' }).click();
  await p.waitForTimeout(150);
  ck('écran : la clé révoquée demande « Réactiver cette clé ? »', /Réactiver cette clé/.test(await p.evaluate(() => window.__modal[1])));
  ck('aucune erreur de page', errs.length === 0); await b.close();
}
console.log(f ? f + ' échec(s)' : 'All checks passed.'); process.exit(f ? 1 : 0);
