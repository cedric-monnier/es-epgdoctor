// Local ES256 JWT verification (lib/oauth-jwt.js) for the shared
// OKAST OAuth integration — verifies the internal assertion header
// (proving a resolve/status call genuinely comes from the shared
// OAuth server) and the at+jwt access tokens presented on /mcp,
// entirely locally, no network round-trip either way. Uses REAL
// generated ES256 key pairs and REAL signing (mirroring the OAuth
// server's own signJwt implementation, header+payload base64url
// concatenation, raw r||s ECDSA signature) rather than mocked
// crypto, since the whole point of this module is that the actual
// Web Crypto sign/verify round-trip works correctly end to end.

import { verifyInternalAssertion, verifyAccessJwt, _resetPublicKeyCacheForTests } from '../src/lib/oauth-jwt.js';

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
async function signJwt(privateKey, claims, kid = 'test-key-1') {
  const header = { alg: 'ES256', typ: 'JWT', kid };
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
const env = {
  OAUTH_SIGNING_PUBLIC_JWK: JSON.stringify(publicJwk),
  OAUTH_ISSUER_URL: ISSUER,
  MCP_RESOURCE_URL: RESOURCE,
};

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

// =======================================================================
// verifyInternalAssertion — the resolve/status call-origin proof
// =======================================================================
{
  const now = nowSeconds();
  const assertion = await signJwt(privateKey, {
    iss: ISSUER, sub: 'okast-shared-oauth', aud: RESOURCE,
    iat: now, nbf: now - 5, exp: now + 30,
    jti: crypto.randomUUID(), purpose: 'credential:resolve',
  });
  check('a genuine, correctly-signed assertion with the right purpose verifies', await verifyInternalAssertion(env, assertion, 'credential:resolve') === true);
  check('the same assertion checked against the WRONG expected purpose is rejected — an assertion minted for resolve must never authorize status, or vice versa', await verifyInternalAssertion(env, assertion, 'credential:status') === false);
}

{
  const now = nowSeconds();
  const assertion = await signJwt(privateKey, {
    iss: 'https://some-other-issuer.workers.dev', sub: 'okast-shared-oauth', aud: RESOURCE,
    iat: now, nbf: now - 5, exp: now + 30, purpose: 'credential:resolve',
  });
  check('an assertion from a different issuer is rejected even with a valid signature from a DIFFERENT trusted key would be — this one specifically tests the iss claim check', await verifyInternalAssertion(env, assertion, 'credential:resolve') === false);
}

{
  const now = nowSeconds();
  const assertion = await signJwt(privateKey, {
    iss: ISSUER, sub: 'someone-else', aud: RESOURCE,
    iat: now, nbf: now - 5, exp: now + 30, purpose: 'credential:resolve',
  });
  check('an assertion with the wrong subject (not okast-shared-oauth) is rejected', await verifyInternalAssertion(env, assertion, 'credential:resolve') === false);
}

{
  const now = nowSeconds();
  const expired = await signJwt(privateKey, {
    iss: ISSUER, sub: 'okast-shared-oauth', aud: RESOURCE,
    iat: now - 1000, nbf: now - 1000, exp: now - 40, purpose: 'credential:resolve',
  });
  check('an expired assertion (past its real 30s TTL) is rejected', await verifyInternalAssertion(env, expired, 'credential:resolve') === false);
}

{
  const now = nowSeconds();
  const genuine = await signJwt(privateKey, {
    iss: ISSUER, sub: 'okast-shared-oauth', aud: RESOURCE,
    iat: now, nbf: now - 5, exp: now + 30, purpose: 'credential:resolve',
  });
  const tampered = genuine.slice(0, -6) + 'AAAAAA';
  check('a tampered signature is rejected', await verifyInternalAssertion(env, tampered, 'credential:resolve') === false);
}

{
  check('a completely malformed token (not even 3 dot-separated segments) is rejected without throwing', await verifyInternalAssertion(env, 'not-a-real-jwt', 'credential:resolve') === false);
  check('an empty/missing token is rejected without throwing', await verifyInternalAssertion(env, '', 'credential:resolve') === false);
  check('a null token is rejected without throwing', await verifyInternalAssertion(env, null, 'credential:resolve') === false);
}

// =======================================================================
// verifyAccessJwt — the at+jwt token presented on POST /mcp
// =======================================================================
{
  const now = nowSeconds();
  const token = await signJwt(privateKey, {
    iss: ISSUER, sub: 'user-123', aud: RESOURCE,
    iat: now, nbf: now - 5, exp: now + 900, jti: crypto.randomUUID(),
    client_id: 'claude-desktop', scope: 'channels:read quality:read', credential_id: 'key-abc-123',
  });
  const resolved = await verifyAccessJwt(env, token);
  check('a genuine access token resolves to real claims', resolved !== null);
  check('the resolved credential_id matches exactly what was signed', resolved.credentialId === 'key-abc-123');
  check('the resolved scope string matches exactly what was signed', resolved.scope === 'channels:read quality:read');
  check('the resolved client_id matches exactly what was signed', resolved.clientId === 'claude-desktop');
}

{
  const now = nowSeconds();
  const wrongAud = await signJwt(privateKey, {
    iss: ISSUER, sub: 'x', aud: 'https://a-completely-different-resource.workers.dev/mcp',
    iat: now, nbf: now - 5, exp: now + 900, credential_id: 'x',
  });
  check('an access token minted for a DIFFERENT resource\u2019s audience is rejected here — a token meant for the Ad Server must never work against epgdoctor', await verifyAccessJwt(env, wrongAud) === null);
}

{
  const now = nowSeconds();
  const expired = await signJwt(privateKey, {
    iss: ISSUER, sub: 'x', aud: RESOURCE,
    iat: now - 2000, nbf: now - 2000, exp: now - 100, credential_id: 'x',
  });
  check('an expired access token is rejected', await verifyAccessJwt(env, expired) === null);
}

{
  const now = nowSeconds();
  const missingCredentialId = await signJwt(privateKey, {
    iss: ISSUER, sub: 'x', aud: RESOURCE, iat: now, nbf: now - 5, exp: now + 900,
  });
  check('a token with no credential_id claim at all is rejected rather than resolving to an unusable identity', await verifyAccessJwt(env, missingCredentialId) === null);
}

{
  // The critical forgery case — a token signed by a completely
  // different key pair (an attacker who doesn't hold the real OAuth
  // server's private key) must never verify, even with otherwise
  // perfect claims.
  const { privateKey: attackerKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const now = nowSeconds();
  const forged = await signJwt(attackerKey, {
    iss: ISSUER, sub: 'attacker', aud: RESOURCE, iat: now, nbf: now - 5, exp: now + 900, credential_id: 'fake-key',
  });
  check('a token forged with a DIFFERENT private key (not the real OAuth server\u2019s) is rejected — the actual security property this whole module exists for', await verifyAccessJwt(env, forged) === null);
}

{
  check('no OAUTH_SIGNING_PUBLIC_JWK configured at all -> a clean rejection, not a throw', await verifyAccessJwt({}, 'anything.at.all') === null);
}

// =======================================================================
// Public key caching — reset between scenarios that swap keys, but
// stays correct without a reset when the same env is reused
// =======================================================================
{
  _resetPublicKeyCacheForTests();
  const now = nowSeconds();
  const token = await signJwt(privateKey, { iss: ISSUER, sub: 'x', aud: RESOURCE, iat: now, nbf: now - 5, exp: now + 900, credential_id: 'x' });
  const first = await verifyAccessJwt(env, token);
  const second = await verifyAccessJwt(env, token);
  check('repeated verification against the same env (exercising the module-level key cache) still succeeds correctly both times', first !== null && second !== null);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
