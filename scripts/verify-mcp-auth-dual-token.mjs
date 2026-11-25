// The dual-token auth resolution for POST /mcp (lib/mcp-auth.js) —
// accepts either our own raw epgd_api_... token (delegating to the
// unchanged resolveApiKeyAuth) or a signed at+jwt access token from
// the shared OAuth server, verified locally. Real ES256 keys, real
// signing, real KV-backed key model — the actual security boundary,
// not a mocked contract.

import { resolveMcpAuth } from '../src/lib/mcp-auth.js';
import { createApiKey, updateApiKeyChannels, revokeApiKey } from '../src/models/api-keys.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const encoder = new TextEncoder();
function b64uBytes(bytes) {
  let raw = '';
  for (const b of bytes) raw += String.fromCharCode(b);
  return Buffer.from(raw, 'binary').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function b64uText(value) {
  return b64uBytes(encoder.encode(value));
}
async function signJwt(privateKey, claims) {
  const header = { alg: 'ES256', typ: 'JWT', kid: 'test-key-1' };
  const encodedHeader = b64uText(JSON.stringify(header));
  const encodedClaims = b64uText(JSON.stringify(claims));
  const signingInput = `${encodedHeader}.${encodedClaims}`;
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, encoder.encode(signingInput)));
  return `${signingInput}.${b64uBytes(signature)}`;
}

const ISSUER = 'https://es-shoppable-oauth.cedric-monnier.workers.dev';
const RESOURCE = 'https://es-epgdoctor.cedric-monnier.workers.dev/mcp';
const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const publicJwk = await crypto.subtle.exportKey('jwk', publicKey);

function makeFakeKv() {
  const store = new Map();
  return {
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, v); },
    async delete(k) { store.delete(k); },
  };
}
function fakeRequest(bearer) {
  return { headers: { get: (h) => (h === 'Authorization' ? 'Bearer ' + bearer : null) } };
}
function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}
function buildEnv(kv) {
  return { EPGDOCTOR_USERS: kv, OAUTH_SIGNING_PUBLIC_JWK: JSON.stringify(publicJwk), OAUTH_ISSUER_URL: ISSUER, MCP_RESOURCE_URL: RESOURCE };
}

// =======================================================================
// The raw epgd_api_... token path — must remain completely unchanged
// (delegates to resolveApiKeyAuth, no OAuth involvement at all)
// =======================================================================
{
  const kv = makeFakeKv();
  const env = buildEnv(kv);
  const key = await createApiKey(kv, { label: 'Test', scopes: ['channels:read', 'quality:read'], accessModes: ['mcp'] });

  const result = await resolveMcpAuth(fakeRequest(key.token), env);
  check('a raw epgd_api_ token still authorizes exactly as before', result.authorized === true && result.keyId === key.id);
  check('the raw-token path carries the key\u2019s own real scopes, unmodified', JSON.stringify(result.scopes) === JSON.stringify(['channels:read', 'quality:read']));
}

{
  const kv = makeFakeKv();
  const env = buildEnv(kv);
  const result = await resolveMcpAuth(fakeRequest('totally-bogus-nonexistent-token'), env);
  check('an unrecognized raw token is denied, same as before', result.authorized === false);
}

// =======================================================================
// The OAuth JWT path — real signature verification, in-process
// re-confirmation, scope intersection
// =======================================================================
{
  const kv = makeFakeKv();
  const env = buildEnv(kv);
  const key = await createApiKey(kv, { label: 'Claude Desktop', scopes: ['channels:read', 'quality:read', 'ad-load:read'], accessModes: ['mcp'] });
  const now = nowSeconds();
  const jwt = await signJwt(privateKey, { iss: ISSUER, sub: 'user-1', aud: RESOURCE, iat: now, nbf: now - 5, exp: now + 900, credential_id: key.id, scope: 'channels:read', client_id: 'claude-desktop' });

  const result = await resolveMcpAuth(fakeRequest(jwt), env);
  check('a genuine OAuth-issued JWT authorizes against the underlying key', result.authorized === true && result.keyId === key.id);
  check('the key\u2019s CURRENT scopes apply, not the JWT\u2019s frozen claim (scope added to the key after issuance reaches the client)', JSON.stringify(result.scopes) === JSON.stringify(['channels:read', 'quality:read', 'ad-load:read']));
}

// 1.10.57 — périmètre de chaînes : relu dans la clé à chaque requête, y compris via un JWT OAuth déjà émis.
{
  const kv = makeFakeKv();
  const env = buildEnv(kv);
  const key = await createApiKey(kv, { label: 'Partenaire', scopes: ['channels:read'], accessModes: ['mcp'], channelIds: ['CANAL32'] });
  const now = nowSeconds();
  const jwt = await signJwt(privateKey, { iss: ISSUER, sub: 'user-1', aud: RESOURCE, iat: now, nbf: now - 5, exp: now + 900, credential_id: key.id, scope: 'channels:read', client_id: 'claude' });
  const r1 = await resolveMcpAuth(fakeRequest(jwt), env);
  check('JWT : le périmètre de chaînes de la clé est repris (CANAL32 seulement)', r1.authorized && JSON.stringify(r1.channelIds) === JSON.stringify(['CANAL32']));
  await updateApiKeyChannels(kv, key.id, ['CANAL32', 'TVR']);
  const r2 = await resolveMcpAuth(fakeRequest(jwt), env);
  check('JWT : une chaîne ajoutée à la clé après coup s’applique à la requête suivante, sans nouveau jeton', JSON.stringify(r2.channelIds) === JSON.stringify(['CANAL32', 'TVR']));
  await updateApiKeyChannels(kv, key.id, null);
  const r3 = await resolveMcpAuth(fakeRequest(jwt), env);
  check('JWT : channelIds null = toutes les chaînes', r3.authorized && r3.channelIds === null);
  const raw = await resolveMcpAuth(fakeRequest(key.token), env);
  check('jeton brut : même champ channelIds', raw.authorized && raw.channelIds === null);
}

{
  const kv = makeFakeKv();
  const env = buildEnv(kv);
  const key = await createApiKey(kv, { label: 'Claude Desktop', scopes: ['channels:read'], accessModes: ['mcp'] });
  const now = nowSeconds();
  // A stale/tampered JWT claiming a scope the underlying key was never granted.
  const overreachingJwt = await signJwt(privateKey, { iss: ISSUER, sub: 'user-1', aud: RESOURCE, iat: now, nbf: now - 5, exp: now + 900, credential_id: key.id, scope: 'channels:read channels:write ad-load:read', client_id: 'x' });

  const result = await resolveMcpAuth(fakeRequest(overreachingJwt), env);
  check('a JWT claiming scopes beyond what the underlying key actually holds never widens it: effective scopes are the key\u2019s own', JSON.stringify(result.scopes) === JSON.stringify(['channels:read']));
}

{
  const kv = makeFakeKv();
  const env = buildEnv(kv);
  const key = await createApiKey(kv, { label: 'Claude Desktop', scopes: ['channels:read'], accessModes: ['mcp'] });
  const now = nowSeconds();
  const jwt = await signJwt(privateKey, { iss: ISSUER, sub: 'user-1', aud: RESOURCE, iat: now, nbf: now - 5, exp: now + 900, credential_id: key.id, scope: 'channels:read' });

  await revokeApiKey(kv, key.id);
  const result = await resolveMcpAuth(fakeRequest(jwt), env);
  check('a revoked key denies access via its own still-unexpired JWT immediately \u2014 the whole point of re-confirming in-process rather than trusting the JWT alone for the token\u2019s full 15-minute lifetime', result.authorized === false);
}

{
  const kv = makeFakeKv();
  const env = buildEnv(kv);
  const now = nowSeconds();
  const jwtForApiOnlyKey = await signJwt(privateKey, { iss: ISSUER, sub: 'user-1', aud: RESOURCE, iat: now, nbf: now - 5, exp: now + 900, credential_id: 'some-key-id', scope: 'channels:read' });
  // Create a key that only has the api mode, not mcp, then point a JWT at its id.
  const apiOnlyKey = await createApiKey(kv, { label: 'REST only', scopes: ['channels:read'], accessModes: ['api'] });
  const jwt = await signJwt(privateKey, { iss: ISSUER, sub: 'user-1', aud: RESOURCE, iat: now, nbf: now - 5, exp: now + 900, credential_id: apiOnlyKey.id, scope: 'channels:read' });

  const result = await resolveMcpAuth(fakeRequest(jwt), env);
  check('a JWT pointing at a credential_id whose underlying key never had the mcp mode is denied, even with a genuinely valid signature', result.authorized === false);
}

{
  const kv = makeFakeKv();
  const env = buildEnv(kv);
  const now = nowSeconds();
  const jwtForUnknownKey = await signJwt(privateKey, { iss: ISSUER, sub: 'user-1', aud: RESOURCE, iat: now, nbf: now - 5, exp: now + 900, credential_id: 'this-credential-id-was-never-created', scope: 'channels:read' });
  const result = await resolveMcpAuth(fakeRequest(jwtForUnknownKey), env);
  check('a well-formed, validly-signed JWT pointing at a credential_id that was never actually created is denied, not a throw', result.authorized === false);
}

{
  const kv = makeFakeKv();
  const env = buildEnv(kv);
  const { privateKey: attackerKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const key = await createApiKey(kv, { label: 'Claude Desktop', scopes: ['channels:read'], accessModes: ['mcp'] });
  const now = nowSeconds();
  const forged = await signJwt(attackerKey, { iss: ISSUER, sub: 'attacker', aud: RESOURCE, iat: now, nbf: now - 5, exp: now + 900, credential_id: key.id, scope: 'channels:read channels:write ad-load:read quality:read' });

  const result = await resolveMcpAuth(fakeRequest(forged), env);
  check('a token forged with a different private key is denied outright, regardless of how plausible its claims look', result.authorized === false);
}

// =======================================================================
// No Authorization header at all
// =======================================================================
{
  const kv = makeFakeKv();
  const env = buildEnv(kv);
  const result = await resolveMcpAuth({ headers: { get: () => null } }, env);
  check('no Authorization header at all -> denied, no throw', result.authorized === false);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
