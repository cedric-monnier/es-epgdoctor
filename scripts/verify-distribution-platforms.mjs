// Vérifie la disponibilité par plateforme : normalisation, PATCH /sources/:id,
// conservation lors d'une re-vérification (upsertSource), exposition API v1.
import assert from 'node:assert/strict';
import { normalizeDistributionPlatforms, upsertSource, listSources } from '../src/models/sources.js';
import { handleUpdateSource } from '../src/routes/sources.js';

assert.deepEqual(normalizeDistributionPlatforms([' Locales  Plus ', 'locales plus', '', 'Europa Specials', 3]), ['Locales Plus', 'Europa Specials']);
assert.deepEqual(normalizeDistributionPlatforms(null), []);
assert.equal(normalizeDistributionPlatforms(Array.from({ length: 40 }, (_, i) => 'P' + i)).length, 20);

const store = new Map();
const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); } };
const env = { EPGDOCTOR_USERS: kv };
const src = await upsertSource(kv, { url: 'https://x/epg.xml', name: 'Canal 32', provider: 'p', format: 'xmltv', channelId: 'c32', hasErrors: false });
assert.deepEqual(src.distributionPlatforms, ['Europa Specials']);
// Une fiche antérieure à la fonction (champ absent) est sur Europa Specials par défaut.
store.set('source:legacy', JSON.stringify({ id: 'legacy', url: 'https://x/old.xml', name: 'Ancienne', channelId: 'old' }));
store.set('sources:index', JSON.stringify(['legacy', src.id]));

const patch = (body) => handleUpdateSource(new Request('http://x/sources/' + src.id, { method: 'PATCH', body: JSON.stringify(body) }), env, '/sources/' + src.id);
let res = await patch({ distribution_platforms: ['Locales Plus', 'Europa Specials'] });
assert.equal(res.status, 200);
assert.deepEqual((await res.json()).distributionPlatforms, ['Locales Plus', 'Europa Specials']);
res = await patch({ distribution_platforms: 'nope' });
assert.equal(res.status, 400);

// Une re-vérification de l'EPG ne doit pas effacer les plateformes.
await upsertSource(kv, { url: 'https://x/epg.xml', name: 'Canal 32', channelId: 'c32', hasErrors: false });
const all = await listSources(kv);
assert.deepEqual(all.find((x) => x.id === src.id).distributionPlatforms, ['Locales Plus', 'Europa Specials']);
assert.deepEqual(all.find((x) => x.id === 'legacy').distributionPlatforms, ['Europa Specials']);

// Retirer toutes les plateformes.
res = await patch({ distribution_platforms: [] });
assert.deepEqual((await res.json()).distributionPlatforms, []);
console.log('verify-distribution-platforms: OK');

// ---- Slack : notification de connexion (par mot de passe), sans e-mail ni jeton ----
const { createUser, startPasswordSetup, completePasswordSetup } = await import('../src/models/users.js');
const { handleLogin } = await import('../src/routes/auth.js');
const sent = [];
const slackEnv = { ...env, SLACK: { fetch: async (_u, init) => { sent.push(JSON.parse(init.body)); return new Response('{}', { status: 200 }); } } };
const u = await createUser(kv, { name: 'Alice Test', email: 'alice@example.com' });
const setup = await startPasswordSetup(kv, u.id);
await completePasswordSetup(kv, setup.token, 'motdepasse-solide');
const pending = [];
const ctx = { waitUntil: (p) => pending.push(p) };
const login = (pw) => handleLogin(new Request('http://x/login', { method: 'POST', body: JSON.stringify({ email: 'alice@example.com', password: pw }) }), slackEnv, ctx);
let r = await login('mauvais');
assert.equal(r.status, 401);
await Promise.all(pending);
assert.equal(sent.length, 0, 'pas de message pour un échec');
r = await login('motdepasse-solide');
assert.equal(r.status, 200);
await Promise.all(pending);
assert.equal(sent.length, 1);
assert.equal(sent[0].event, 'auth.login');
assert.equal(sent[0].source, 'epgdoctor');
assert.match(sent[0].title, /Alice Test/);
assert.ok(!JSON.stringify(sent[0]).includes('alice@example.com'), 'aucun e-mail dans le message');
console.log('verify-login-slack: OK');
