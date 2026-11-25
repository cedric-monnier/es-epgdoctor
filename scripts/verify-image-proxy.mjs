// 1.10.81 — relais d'images /img des cartes MCP Apps (Cédric, 2026-11-24).
import { isPublicImageUrl, signedImageUrl, proxifyCardImages, handleImageProxy, IMAGE_PROXY_ORIGIN } from '../src/lib/image-proxy.js';
import { PROGRAM_CARDS_CSP, buildProgramCardsResult, IMAGE_DOMAINS } from '../src/lib/mcp-program-cards.js';
import { readFileSync } from 'node:fs';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
const env = { DOCTOR_KEY: 'secret-test-key' };
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);

ck('URL publique http acceptée', isPublicImageUrl('http://tv78.alterpop.fr/images/logo-tv78.png'));
for (const bad of ['http://127.0.0.1/a.png', 'http://10.0.0.5/a.png', 'http://localhost/a.png', 'http://[::1]/a.png', 'http://intranet/a.png', 'http://x.internal/a.png', 'ftp://a.fr/a.png', 'http://a.fr:8080/a.png', 'http://user:pw@a.fr/a.png', 'javascript:alert(1)', 'http://2130706433/a.png'])
  ck('refusée : ' + bad, !isPublicImageUrl(bad));

const signed = await signedImageUrl(env, 'http://tv78.alterpop.fr/images/logo-tv78.png');
ck('URL signée sur notre domaine https', signed.startsWith(IMAGE_PROXY_ORIGIN + '/img?u=') && /&s=[0-9a-f]{32}$/.test(signed));
ck('sans DOCTOR_KEY, pas de relais', (await signedImageUrl({}, 'http://a.fr/a.png')) === null);
ck('la CSP des cartes autorise notre domaine', PROGRAM_CARDS_CSP.resourceDomains.includes(IMAGE_PROXY_ORIGIN));

// Cartes : http -> relais ; domaine déjà autorisé -> inchangé ; IP -> null
const meta = { cards: [{ image_url: 'http://tv78.alterpop.fr/x.png' }, { image_url: IMAGE_DOMAINS[0] + '/ok.jpg' }, { image_url: 'http://10.0.0.1/x.png' }], channel: { logo_url: 'https://inconnu.example.org/l.png' } };
await proxifyCardImages(meta, env);
ck('image http relayée', meta.cards[0].image_url.startsWith(IMAGE_PROXY_ORIGIN + '/img?'));
ck('image d\'un domaine déjà autorisé laissée telle quelle', meta.cards[1].image_url === IMAGE_DOMAINS[0] + '/ok.jpg');
ck('image vers une IP privée supprimée', meta.cards[2].image_url === null);
ck('logo d\'un domaine inconnu relayé aussi', meta.channel.logo_url.startsWith(IMAGE_PROXY_ORIGIN + '/img?'));
const r = buildProgramCardsResult({ channelId: 'tv78', channelName: 'tv78', logoUrl: null, programs: [{ title: 'T', start: '2026-11-24T20:00:00Z', end: '2026-11-24T21:00:00Z', image_url: 'http://tv78.alterpop.fr/images/logo-tv78.png' }], atMs: Date.parse('2026-11-24T20:30:00Z'), count: 1, tz: 'Europe/Paris', lang: 'fr' });
await proxifyCardImages(r._meta, env);
ck('carte réelle : l\'image http de tv78 passe par le relais', JSON.stringify(r._meta).includes(IMAGE_PROXY_ORIGIN + '/img?u=http'));

// Relais
const realFetch = globalThis.fetch;
function reqFor(raw, sig) { const u = new URL(IMAGE_PROXY_ORIGIN + '/img'); u.searchParams.set('u', raw); u.searchParams.set('s', sig); return [new Request(u, { method: 'GET' }), u]; }
const sigOf = (s) => new URL(s).searchParams.get('s');
async function run(raw, sig, fetchImpl, method = 'GET') {
  globalThis.fetch = fetchImpl || realFetch;
  const [rq, u] = reqFor(raw, sig); const rq2 = method === 'GET' ? rq : new Request(u, { method });
  try { return await handleImageProxy(rq2, env, u); } finally { globalThis.fetch = realFetch; }
}
const okFetch = async () => new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } });
const raw = 'http://tv78.alterpop.fr/images/logo-tv78.png';
let res = await run(raw, sigOf(signed), okFetch);
ck('signature valide -> 200 image/png', res.status === 200 && res.headers.get('content-type') === 'image/png');
ck('en-têtes de sécurité (nosniff, CSP vide, cache 24 h)', res.headers.get('x-content-type-options') === 'nosniff' && res.headers.get('content-security-policy') === "default-src 'none'" && /max-age=86400/.test(res.headers.get('cache-control')));
ck('corps identique', (await res.arrayBuffer()).byteLength === PNG.byteLength);
res = await run(raw, 'deadbeefdeadbeefdeadbeefdeadbeef', okFetch);
ck('mauvaise signature -> 403, aucune requête sortante', res.status === 403);
let called = false;
res = await run('http://autre.example.org/a.png', sigOf(signed), async () => { called = true; return okFetch(); });
ck('URL modifiée avec une ancienne signature -> 403 sans appel sortant', res.status === 403 && !called);
res = await run(raw, sigOf(signed), okFetch, 'POST');
ck('méthode POST refusée (405)', res.status === 405);
res = await run(raw, sigOf(signed), async () => new Response('<svg onload=alert(1)/>', { status: 200, headers: { 'content-type': 'image/svg+xml' } }));
ck('SVG refusé (415)', res.status === 415);
res = await run(raw, sigOf(signed), async () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }));
ck('HTML refusé (415)', res.status === 415);
res = await run(raw, sigOf(signed), async () => new Response(new Uint8Array(3 * 1024 * 1024), { status: 200, headers: { 'content-type': 'image/png' } }));
ck('image de plus de 2 Mo refusée (413), même sans Content-Length', res.status === 413);
res = await run(raw, sigOf(signed), async () => new Response('', { status: 404 }));
ck('amont en 404 -> 502', res.status === 502);
res = await run(raw, sigOf(signed), async () => { throw new Error('boom'); });
ck('amont injoignable -> 502', res.status === 502);
let hops = 0;
res = await run(raw, sigOf(signed), async () => { hops++; return hops === 1 ? new Response('', { status: 302, headers: { location: 'http://127.0.0.1/secret.png' } }) : okFetch(); });
ck('redirection vers une IP privée refusée (400), pas suivie', res.status === 400 && hops === 1);
hops = 0;
res = await run(raw, sigOf(signed), async () => { hops++; return hops === 1 ? new Response('', { status: 302, headers: { location: 'https://cdn.alterpop.fr/logo.png' } }) : okFetch(); });
ck('redirection vers un hôte public suivie', res.status === 200 && hops === 2);
res = await run(raw, sigOf(signed), async () => new Response('', { status: 302, headers: { location: 'http://a.fr/b.png' } }));
ck('boucle de redirections coupée', res.status === 502);

const idx = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
ck('la route /img est branchée avant l\'authentification', /pathname === '\/img'\) return handleImageProxy/.test(idx) && idx.indexOf("'/img'") < idx.indexOf('resolveAuth(request, env, ctx)'));
const srv = readFileSync(new URL('../src/lib/mcp-server.js', import.meta.url), 'utf8');
ck('le serveur MCP réécrit les images avant de répondre', /await proxifyCardImages\(result\.__mcpResult\._meta, env\)/.test(srv));
console.log(f ? f + ' échec(s)' : 'All checks passed.'); process.exit(f ? 1 : 0);
