// The internal OAuth adapter routes (routes/oauth-mcp-adapter.js) —
// the two endpoints the shared OKAST OAuth server calls via service
// binding to resolve and re-verify our own partner API keys, per
// brief-epgdoctor-oauth-integration.md. Uses REAL signed assertions
// (real ES256 key pair, real signing) against the real
// createApiKey/revokeApiKey model functions, not mocked contracts —
// this is the actual security boundary between an arbitrary caller
// reaching these routes and the real shared OAuth server.

import { createUser, updateUser } from '../src/models/users.js';
import { handleOAuthMcpResolve, handleOAuthMcpStatus } from '../src/routes/oauth-mcp-adapter.js';
import { createApiKey, revokeApiKey } from '../src/models/api-keys.js';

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

function fakeRequest(headers, body) {
  return { headers: { get: (h) => headers[h] || null }, json: async () => body };
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

async function makeResolveAssertion() {
  const now = nowSeconds();
  return signJwt(privateKey, { iss: ISSUER, sub: 'okast-shared-oauth', aud: RESOURCE, iat: now, nbf: now - 5, exp: now + 30, purpose: 'credential:resolve' });
}
async function makeStatusAssertion() {
  const now = nowSeconds();
  return signJwt(privateKey, { iss: ISSUER, sub: 'okast-shared-oauth', aud: RESOURCE, iat: now, nbf: now - 5, exp: now + 30, purpose: 'credential:status' });
}

function buildEnv(kv) {
  return {
    EPGDOCTOR_USERS: kv,
    OAUTH_SIGNING_PUBLIC_JWK: JSON.stringify(publicJwk),
    OAUTH_ISSUER_URL: ISSUER,
    MCP_RESOURCE_URL: RESOURCE,
  };
}

// =======================================================================
// /internal/oauth/mcp/resolve — the /authorize-time token resolution
// =======================================================================
{
  const kv = makeFakeKv();
  const env = buildEnv(kv);
  const mcpKey = await createApiKey(kv, { label: 'Claude Desktop', scopes: ['channels:read', 'quality:read'], accessModes: ['mcp'] });
  const assertion = await makeResolveAssertion();

  const res = await handleOAuthMcpResolve(fakeRequest({ Authorization: 'Bearer ' + mcpKey.token, 'X-OKAST-OAuth-Assertion': assertion }, {}), env);
  const body = await res.json();
  check('a real mcp-mode key resolves successfully', res.status === 200 && body.active === true);
  check('the resolved credential_id matches the key\u2019s own real id', body.credential_id === mcpKey.id);
  check('the resolved scopes match exactly what the key was granted', JSON.stringify(body.scopes) === JSON.stringify(['channels:read', 'quality:read']));
}

{
  const kv = makeFakeKv();
  const env = buildEnv(kv);
  const restOnlyKey = await createApiKey(kv, { label: 'REST only', scopes: ['channels:read'], accessModes: ['api'] });
  const assertion = await makeResolveAssertion();

  const res = await handleOAuthMcpResolve(fakeRequest({ Authorization: 'Bearer ' + restOnlyKey.token, 'X-OKAST-OAuth-Assertion': assertion }, {}), env);
  const body = await res.json();
  check('a key without the mcp access mode resolves as inactive, even with a valid REST token and valid assertion — the actual dissociation enforcement point for OAuth onboarding', res.status === 200 && body.active === false);
}

{
  const kv = makeFakeKv();
  const env = buildEnv(kv);
  const mcpKey = await createApiKey(kv, { label: 'Claude Desktop', scopes: ['channels:read'], accessModes: ['mcp'] });

  const noAssertion = await handleOAuthMcpResolve(fakeRequest({ Authorization: 'Bearer ' + mcpKey.token }, {}), env);
  check('a resolve call with NO assertion header at all is rejected with 401 before any key lookup happens', noAssertion.status === 401);

  const wrongPurpose = await handleOAuthMcpResolve(fakeRequest({ Authorization: 'Bearer ' + mcpKey.token, 'X-OKAST-OAuth-Assertion': await makeStatusAssertion() }, {}), env);
  check('a resolve call carrying a status-purpose assertion (not resolve) is rejected with 401', wrongPurpose.status === 401);

  const noBearer = await handleOAuthMcpResolve(fakeRequest({ 'X-OKAST-OAuth-Assertion': await makeResolveAssertion() }, {}), env);
  const noBearerBody = await noBearer.json();
  check('a resolve call with a valid assertion but no Bearer token at all resolves as inactive, not a crash', noBearer.status === 200 && noBearerBody.active === false);

  const bogusToken = await handleOAuthMcpResolve(fakeRequest({ Authorization: 'Bearer totally-made-up-token', 'X-OKAST-OAuth-Assertion': await makeResolveAssertion() }, {}), env);
  const bogusBody = await bogusToken.json();
  check('a resolve call with a valid assertion but an unrecognized token resolves as inactive', bogusToken.status === 200 && bogusBody.active === false);
}

// =======================================================================
// /internal/oauth/mcp/status — the exchange-time AND refresh-time
// re-verification, by credential_id
// =======================================================================
{
  const kv = makeFakeKv();
  const env = buildEnv(kv);
  const mcpKey = await createApiKey(kv, { label: 'Claude Desktop', scopes: ['channels:read', 'ad-load:read'], accessModes: ['mcp'] });
  const assertion = await makeStatusAssertion();

  const res = await handleOAuthMcpStatus(fakeRequest({ 'X-OKAST-OAuth-Assertion': assertion }, { credential_id: mcpKey.id }), env);
  const body = await res.json();
  check('status resolves a real, active key by its credential_id alone \u2014 never needing the raw token again', res.status === 200 && body.active === true && body.credential_id === mcpKey.id);
}

// 1.10.58 — clé rattachée à un compte : le compte désactivé ou supprimé coupe aussi le refresh OAuth.
{
  const kv = makeFakeKv();
  const env = buildEnv(kv);
  const partner = await createUser(kv, { name: 'Konbini', access: { web: false, api: true, mcp: true } });
  const mcpKey = await createApiKey(kv, { label: 'Konbini MCP', scopes: ['channels:read'], accessModes: ['mcp'], userId: partner.id });
  const status = async () => (await (await handleOAuthMcpStatus(fakeRequest({ 'X-OKAST-OAuth-Assertion': await makeStatusAssertion() }, { credential_id: mcpKey.id }), env)).json()).active;
  check('clé rattachée à un compte actif : status actif', (await status()) === true);
  await updateUser(kv, partner.id, { active: false });
  check('compte désactivé : status inactif au prochain refresh', (await status()) === false);
  await updateUser(kv, partner.id, { active: true });
  check('compte réactivé : status de nouveau actif (la clé n\u2019a jamais été touchée)', (await status()) === true);
  await kv.delete('user:' + partner.id);
  check('compte supprimé : status inactif', (await status()) === false);
}

{
  const kv = makeFakeKv();
  const env = buildEnv(kv);
  const mcpKey = await createApiKey(kv, { label: 'Claude Desktop', scopes: ['channels:read'], accessModes: ['mcp'] });
  await revokeApiKey(kv, mcpKey.id);
  const assertion = await makeStatusAssertion();

  const res = await handleOAuthMcpStatus(fakeRequest({ 'X-OKAST-OAuth-Assertion': assertion }, { credential_id: mcpKey.id }), env);
  const body = await res.json();
  check('a revoked key\u2019s status comes back inactive immediately \u2014 revoking from the admin tab takes effect at the very next refresh, not whenever the outstanding JWT happens to expire on its own', res.status === 200 && body.active === false);
}

{
  const kv = makeFakeKv();
  const env = buildEnv(kv);
  const assertion = await makeStatusAssertion();

  const unknownId = await handleOAuthMcpStatus(fakeRequest({ 'X-OKAST-OAuth-Assertion': assertion }, { credential_id: 'this-id-does-not-exist' }), env);
  const unknownBody = await unknownId.json();
  check('an unknown credential_id resolves as inactive, not a throw', unknownId.status === 200 && unknownBody.active === false);

  const noAssertion = await handleOAuthMcpStatus(fakeRequest({}, { credential_id: 'anything' }), env);
  check('a status call with no assertion at all is rejected with 401', noAssertion.status === 401);

  const malformedBody = await handleOAuthMcpStatus({ headers: { get: () => assertion }, json: async () => { throw new Error('bad json'); } }, env);
  check('a malformed JSON body -> 400, not a throw', malformedBody.status === 400);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
