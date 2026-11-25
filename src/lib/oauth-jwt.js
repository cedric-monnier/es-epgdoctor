// lib/oauth-jwt.js — local ES256 JWT verification for the shared
// OKAST OAuth integration (see brief-epgdoctor-oauth-integration.md).
// Symmetric counterpart to the OAuth server's own signJwt() —
// verifies two distinct kinds of tokens it issues:
//
// 1. The internal assertion (X-OKAST-OAuth-Assertion header) sent
//    alongside a call to our own /internal/oauth/mcp/resolve or
//    /status — proves the call genuinely comes from the shared OAuth
//    server, not an arbitrary caller who happened to reach the
//    service binding. Short-lived (issued with a 30s TTL by the
//    OAuth server), purpose-scoped ('credential:resolve' vs
//    'credential:status').
// 2. The at+jwt access token a client presents as its Bearer token on
//    POST /mcp once it has completed the OAuth flow. Verified
//    entirely LOCALLY here (signature + claims), never by calling
//    back to the OAuth server — this is the design property that
//    avoids the Widget<->OAuth<->Widget call loop (Cloudflare error
//    1042) the Shoppable merge ran into. The underlying credential's
//    live status is still re-confirmed afterward, in-process, against
//    this Worker's own KV (models/api-keys.js:getApiKeyById) — never
//    a network round trip either.
//
// Both verifications require env.OAUTH_SIGNING_PUBLIC_JWK (the shared
// OAuth server's own public P-256 signing key, public material by
// design — safe to hold as a Worker secret purely for easy rotation,
// not because it's confidential) and env.OAUTH_ISSUER_URL (to check
// `iss`). env.MCP_RESOURCE_URL is this Worker's own advertised
// resource identity, checked against `aud`.

const encoder = new TextEncoder();

function base64UrlToBytes(b64url) {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(b64url.length / 4) * 4, '=');
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function base64UrlToText(b64url) {
  return new TextDecoder().decode(base64UrlToBytes(b64url));
}

let cachedPublicKey = null;
let cachedPublicKeyRaw = null;

async function importOauthPublicKey(env) {
  const raw = String(env.OAUTH_SIGNING_PUBLIC_JWK || '').trim();
  if (!raw) return null;
  // Cache the imported CryptoKey across invocations within the same
  // isolate — importKey isn't free, and this value only changes on a
  // deliberate key rotation (a redeploy), never per-request.
  if (cachedPublicKey && cachedPublicKeyRaw === raw) return cachedPublicKey;
  let jwk;
  try {
    jwk = JSON.parse(raw);
  } catch {
    return null;
  }
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.x || !jwk.y) return null;
  try {
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    cachedPublicKey = key;
    cachedPublicKeyRaw = raw;
    return key;
  } catch {
    return null;
  }
}

/**
 * Verifies a compact JWT's ES256 signature and returns its parsed
 * claims, or null if the token is malformed or the signature doesn't
 * verify. Does NOT check any claim (iss/aud/exp/etc.) — callers do
 * that themselves, since the two token kinds here have different
 * claim requirements.
 */
async function verifySignatureAndDecode(token, publicKey) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [encodedHeader, encodedPayload, encodedSignature] = parts;

  let header, claims;
  try {
    header = JSON.parse(base64UrlToText(encodedHeader));
    claims = JSON.parse(base64UrlToText(encodedPayload));
  } catch {
    return null;
  }
  if (header.alg !== 'ES256') return null;

  const signatureBytes = base64UrlToBytes(encodedSignature);
  const signingInput = encoder.encode(`${encodedHeader}.${encodedPayload}`);
  let valid = false;
  try {
    valid = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, signatureBytes, signingInput);
  } catch {
    return null;
  }
  return valid ? claims : null;
}

function claimsAreFresh(claims, { clockSkewSeconds = 10 } = {}) {
  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp === 'number' && now > claims.exp + clockSkewSeconds) return false;
  if (typeof claims.nbf === 'number' && now < claims.nbf - clockSkewSeconds) return false;
  return true;
}

/**
 * Verifies the X-OKAST-OAuth-Assertion header on a call to
 * /internal/oauth/mcp/resolve or /status. Checks signature, issuer,
 * audience (must match THIS Worker's own advertised resource
 * identity), subject (always 'okast-shared-oauth' for this assertion
 * type), purpose (must match the specific endpoint being called —
 * an assertion minted for 'credential:status' must never authorize a
 * /resolve call or vice versa), and freshness (30s TTL by design).
 *
 * @returns {Promise<boolean>}
 */
export async function verifyInternalAssertion(env, assertionToken, expectedPurpose) {
  const publicKey = await importOauthPublicKey(env);
  if (!publicKey) return false;
  const claims = await verifySignatureAndDecode(assertionToken, publicKey);
  if (!claims) return false;

  const issuer = String(env.OAUTH_ISSUER_URL || '').replace(/\/$/, '');
  const resource = String(env.MCP_RESOURCE_URL || '').replace(/\/$/, '');
  if (!issuer || !resource) return false;

  if (claims.iss !== issuer) return false;
  if (claims.sub !== 'okast-shared-oauth') return false;
  if (String(claims.aud || '').replace(/\/$/, '') !== resource) return false;
  if (claims.purpose !== expectedPurpose) return false;
  if (!claimsAreFresh(claims)) return false;

  return true;
}

/**
 * Verifies an at+jwt access token presented as a Bearer token on
 * POST /mcp. Checks signature, issuer, audience (this Worker's own
 * resource identity), and freshness. Returns the claims the caller
 * needs to build an auth result (subject, credential_id, scope,
 * client_id) — the caller is responsible for re-confirming the
 * underlying credential is still active (see
 * models/api-keys.js:getApiKeyById), this function only proves the
 * token itself is a genuine, unexpired, correctly-addressed grant
 * from the shared OAuth server.
 *
 * @returns {Promise<{subject: string, credentialId: string, scope: string, clientId: string} | null>}
 */
export async function verifyAccessJwt(env, token) {
  const publicKey = await importOauthPublicKey(env);
  if (!publicKey) return null;
  const claims = await verifySignatureAndDecode(token, publicKey);
  if (!claims) return null;

  const issuer = String(env.OAUTH_ISSUER_URL || '').replace(/\/$/, '');
  const resource = String(env.MCP_RESOURCE_URL || '').replace(/\/$/, '');
  if (!issuer || !resource) return null;

  if (claims.iss !== issuer) return null;
  if (String(claims.aud || '').replace(/\/$/, '') !== resource) return null;
  if (!claims.credential_id || !claims.sub) return null;
  if (!claimsAreFresh(claims)) return null;

  return {
    subject: String(claims.sub),
    credentialId: String(claims.credential_id),
    scope: String(claims.scope || ''),
    clientId: claims.client_id ? String(claims.client_id) : null,
  };
}

// Exposed for tests only — lets a test reset the module-level cache
// between fake-key scenarios without needing a real module reload.
export function _resetPublicKeyCacheForTests() {
  cachedPublicKey = null;
  cachedPublicKeyRaw = null;
}
