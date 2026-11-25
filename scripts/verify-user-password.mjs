// 1.10.62 — mot de passe simple : l'admin définit (ou fait générer) le mot de passe d'un compte, connexion email + mot de passe.
import { createUser, getUserById, loginWithPassword, generatePassword, startPasswordSetup } from '../src/models/users.js';
import { handleUsers } from '../src/routes/users.js';
import { USERS_JS } from '../src/frontend/client/users.js';
import { TAB_USERS } from '../src/frontend/markup/tab-users.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
const store = new Map();
const kv = { async get(k) { return store.has(k) ? store.get(k) : null; }, async put(k, v) { store.set(k, v); }, async delete(k) { store.delete(k); }, async list() { return { keys: [] }; } };
const env = { EPGDOCTOR_USERS: kv };
const call = (id, body) => handleUsers({ method: 'POST', headers: { get: () => null }, async json() { return body; } }, env, '/admin/users/' + id + '/password', { waitUntil() {} });
const marie = await createUser(kv, { name: 'Marie', email: 'marie@x.fr', access: { web: true } });
const noMail = await createUser(kv, { name: 'SansMail', access: { web: true } });
const noWeb = await createUser(kv, { name: 'API seul', email: 'api@x.fr', access: { web: false, api: true } });
ck('mot de passe généré : 12 caractères lisibles, différents à chaque fois', /^[a-zA-Z2-9]{12}$/.test(generatePassword()) && !/[0OlI1]/.test(generatePassword() + generatePassword() + generatePassword()) && generatePassword() !== generatePassword());
let r = await call(marie.id, {});
let b = await r.json();
ck('route sans mot de passe : en génère un et le renvoie une fois', r.status === 200 && b.generated === true && b.password.length === 12 && b.email === 'marie@x.fr');
ck('connexion email + ce mot de passe : OK', (await loginWithPassword(kv, 'marie@x.fr', b.password))?.id === marie.id);
ck('mauvais mot de passe refusé', (await loginWithPassword(kv, 'marie@x.fr', b.password + 'x')) === null);
r = await call(marie.id, { password: 'MonMotDePasse1' });
b = await r.json();
ck('mot de passe saisi : pris tel quel, remplace le précédent', r.status === 200 && b.generated === false && b.password === 'MonMotDePasse1' && (await loginWithPassword(kv, 'marie@x.fr', 'MonMotDePasse1')) !== null);
ck('trop court (<8) : 400', (await call(marie.id, { password: 'court' })).status === 400);
ck('sans email : 400 explicite', (await call(noMail.id, {})).status === 400);
ck('compte sans accès Web : 400, aucun mot de passe posé', (await call(noWeb.id, {})).status === 400 && !(await getUserById(kv, noWeb.id)).passwordHash);
ck('compte inconnu : 404', (await call('nope', {})).status === 404);
ck('un lien de définition encore vivant est invalidé par le mot de passe posé', await (async () => { const t = await startPasswordSetup(kv, marie.id); await call(marie.id, {}); return (await kv.get('passwordSetupToken:' + t.token)) === null; })());
// écran
let chromium = null; try { ({ chromium } = await import('playwright')); } catch { try { ({ chromium } = (await import('module')).createRequire(import.meta.url)('playwright')); } catch {} }
if (!chromium) console.log('SKIP Playwright'); else {
  const br = await chromium.launch(); const p = await br.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.route('http://app.test/**', (rt) => rt.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body>' + TAB_USERS + '</body></html>' }));
  await p.goto('http://app.test/');
  const users = [
    { id: 'u1', name: 'Marie', email: 'marie@x.fr', access: { web: true, api: false, mcp: false }, active: true, token: 'epgd_SESSION_SECRET', passwordHash: null, channelIds: null, canAddChannels: false, epgAlertChannelIds: [], lastUsedAt: null },
    { id: 'u2', name: 'Paul', email: 'paul@x.fr', access: { web: true, api: false, mcp: false }, active: true, token: 'epgd_SESSION2', passwordHash: 'h', channelIds: null, canAddChannels: false, epgAlertChannelIds: [], lastUsedAt: null },
    { id: 'u3', name: 'Bot', email: null, access: { web: false, api: true, mcp: true }, active: true, token: 'epgd_SESSION3', passwordHash: null, channelIds: null, canAddChannels: false, epgAlertChannelIds: [], lastUsedAt: null },
  ];
  await p.evaluate(({ utils, i18n, js, users }) => {
    window.__calls = []; window.authHeaders = () => ({});
    window.fetch = async (u, o) => { const m = (o && o.method) || 'GET'; window.__calls.push({ u, m, b: o && o.body });
      if (u === '/admin/users' && m === 'GET') return { ok: true, json: async () => ({ users }) };
      if (u === '/admin/users' && m === 'POST') return { ok: true, status: 201, json: async () => ({ user: { id: 'u9', name: 'Neuf', email: 'n@x.fr' } }) };
      if (u.endsWith('/password')) return { ok: true, json: async () => ({ password: JSON.parse(o.body).password || 'GenPassw0rd12', email: 'marie@x.fr' }) };
      if (u === '/sources') return { ok: true, json: async () => ({ sources: [] }) };
      return { ok: true, json: async () => ({}) }; };
    const s = document.createElement('script'); s.textContent = utils + '\n' + i18n + '\n' + js + '\nwindow.__r = { loadUsers };'; document.body.appendChild(s);
  }, { utils: UTILS_JS, i18n: I18N_JS, js: USERS_JS, users });
  await p.evaluate(() => window.__r.loadUsers());
  const rows = await p.locator('#userList .user-row').allInnerTexts();
  ck('écran : plus de jeton, plus de « Régénérer », plus de « Envoyer le lien »', rows.every((x) => !/epgd_SESSION/.test(x) && !/Régénérer/.test(x) && !/Envoyer le lien/.test(x)));
  ck('écran : « Définir » si pas de mot de passe, « Changer » sinon, rien pour un compte sans Web', /Définir le mot de passe/.test(rows[0]) && /Changer le mot de passe/.test(rows[1]) && !/mot de passe/i.test(rows[2].replace(/Pas encore de mot de passe/i, '')));
  await p.locator('#userList .user-row').nth(0).locator('button', { hasText: 'Définir le mot de passe' }).click();
  await p.waitForSelector('#pwModalInput');
  await p.click('#pwModalSave'); await p.waitForTimeout(100);
  const shown = await p.inputValue('#pwModalInput');
  const post = await p.evaluate(() => window.__calls.filter((c) => c.u.endsWith('/password')));
  ck('écran : vide = génération ; le mot de passe est affiché UNE fois (champ figé) avec Copier / Fermer', post.length === 1 && post[0].u === '/admin/users/u1/password' && shown === 'GenPassw0rd12' && (await p.locator('#pwModalCopy').isVisible()) && /Fermer/.test(await p.locator('#pwModalSave').innerText()));
  await p.click('#pwModalSave');
  ck('écran : Fermer ferme la fenêtre', (await p.locator('#pwModalInput').count()) === 0);
  await p.fill('#newUserName', 'Neuf'); await p.fill('#newUserEmail', '');
  await p.click('#addUserBtn'); await p.waitForTimeout(100);
  ck('création avec Web sans email : refusée côté écran (message), rien envoyé', (await p.locator('#userStatusLine').innerText()).includes('email') && (await p.evaluate(() => window.__calls.filter((c) => c.m === 'POST' && c.u === '/admin/users').length)) === 0);
  await p.fill('#newUserEmail', 'n@x.fr'); await p.click('#addUserBtn');
  await p.waitForSelector('#pwModalInput', { timeout: 2000 });
  ck('création avec Web + email : enchaîne directement sur le mot de passe', (await p.locator('.modal-title').innerText()).includes('Mot de passe'));
  ck('aucune erreur de page', errs.length === 0); await br.close();
}
console.log(f ? f + ' échec(s)' : 'All checks passed.'); process.exit(f ? 1 : 0);
