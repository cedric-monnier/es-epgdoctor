// 1.10.43/44 — /channel-dna-trend passe par un cache court (Cache API) :
// 2e appel identique = pas de recalcul D1 ; une erreur n'est jamais mise
// en cache ; sans `caches` (Node, workers.dev) on calcule normalement.
import { handleChannelDnaTrend } from '../src/routes/programs.js';

let failures = 0;
function check(label, cond) { console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label); if (!cond) failures++; }

let prepared = 0;
const env = { DB: { prepare() { prepared++; return { bind() { return { async all() { return { results: [] }; } }; } }; } } };
const url = new URL('https://x/channel-dna-trend?channel_id=CANAL32&week_start=2026-11-16');
const auth = { master: true };

// Sans caches : fonctionne, calcule à chaque fois.
let r = await handleChannelDnaTrend(new Request(url), env, url, auth);
check('sans Cache API : 200', r.status === 200);
const withoutCache = prepared;
check('sans Cache API : interroge D1', withoutCache > 0);

// Avec un faux caches.default.
const store = new Map();
globalThis.caches = { default: {
  async match(req) { const v = store.get(req.url); return v ? v.clone() : undefined; },
  async put(req, res) { store.set(req.url, res.clone()); },
} };
prepared = 0;
r = await handleChannelDnaTrend(new Request(url), env, url, auth);
const firstQueries = prepared;
const body1 = await r.json();
check('1er appel : calcule et stocke', firstQueries > 0 && store.size === 1);
prepared = 0;
r = await handleChannelDnaTrend(new Request(url), env, url, auth);
const body2 = await r.json();
check('2e appel identique : servi par le cache, 0 requête D1', prepared === 0 && r.headers.get('X-ES-Cache') === 'hit');
check('2e appel : même corps que le 1er', JSON.stringify(body1) === JSON.stringify(body2));

// Autre chaîne = autre clé.
const url2 = new URL('https://x/channel-dna-trend?channel_id=tv78&week_start=2026-11-16');
prepared = 0;
await handleChannelDnaTrend(new Request(url2), env, url2, auth);
check('autre chaîne : pas de collision de clé', prepared > 0 && store.size === 2);

// Accès refusé : jamais lu du cache.
const forbidden = await handleChannelDnaTrend(new Request(url), env, url, { channelIds: ['tv78'] });
check('chaîne non autorisée : 403 même si en cache', forbidden.status === 403);

// Erreur : pas mise en cache.
store.clear(); delete globalThis.caches;
globalThis.caches = { default: {
  async match(req) { const v = store.get(req.url); return v ? v.clone() : undefined; },
  async put(req, res) { store.set(req.url, res.clone()); },
} };
const badEnv = { DB: { prepare() { throw new Error('boom'); } } };
r = await handleChannelDnaTrend(new Request(url), badEnv, url, auth);
check('erreur D1 : 500 non mise en cache', r.status === 500 && store.size === 0);

if (failures) { console.log(failures + ' check(s) FAILED.'); process.exit(1); }
console.log('All checks passed.');
