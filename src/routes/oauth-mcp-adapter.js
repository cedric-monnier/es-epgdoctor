// routes/oauth-mcp-adapter.js — the two internal-only endpoints the
// shared OKAST OAuth server calls (via a Cloudflare service binding,
// never over the public internet) to resolve and re-verify our own
// partner API keys, per brief-epgdoctor-oauth-integration.md, mirroring
// the contract already proven for the Ad Server's own v3-jwt resource.
//
// Both routes require a valid X-OKAST-OAuth-Assertion header —
// without it, or with an assertion whose purpose doesn't match the
// specific endpoint, the request is rejected outright before any key
// lookup happens. This is the ONLY thing standing between these
// routes and an arbitrary caller reaching them, since they carry no
// separate shared secret of their own (matching the reference
// mechanism's own "no per-product bridge secret" design).
//
// Response shape (both routes): {active, credential_id, sub, scopes, name}
// on success, {active: false} otherwise — an inactive/not-found
// credential is a normal 200 response (RFC 7662 introspection
// convention: "not active" is data, not an error), while a missing or
// invalid assertion is a real 401 (a caller who can't even prove it's
// the OAuth server shouldn't learn anything about the request at all,
// not even a shaped "inactive" response).

import { resolveApiKeyAuth, getApiKeyById, resolveKeyOwnerAccess, effectiveKeyModes } from '../models/api-keys.js';
import { verifyInternalAssertion } from '../lib/oauth-jwt.js';
import { json } from '../lib/http.js';

function inactive() {
  return json({ active: false });
}

function keyToIdentity(key) {
  return {
    active: true,
    credential_id: key.id,
    sub: key.label,
    scopes: key.scopes || [],
    name: key.label,
  };
}

/**
 * POST /internal/oauth/mcp/resolve — called once, from /authorize,
 * when a person pastes a raw epgd_api_... token into the shared
 * OAuth server's own form. Resolves that token exactly the same way
 * /v1/api/* and /mcp already do (resolveApiKeyAuth), but additionally
 * requires the 'mcp' access mode — a REST-only key can't be used to
 * start an MCP OAuth connection, matching the same dissociation
 * enforced everywhere else in this system.
 */
export async function handleOAuthMcpResolve(request, env) {
  const assertion = request.headers.get('X-OKAST-OAuth-Assertion') || '';
  const assertionValid = await verifyInternalAssertion(env, assertion, 'credential:resolve');
  if (!assertionValid) {
    return json({ error: 'Missing or invalid internal assertion.' }, 401);
  }

  // resolveApiKeyAuth reads the Authorization header directly off the
  // request object — this request carries the same Bearer token the
  // person pasted into the OAuth server's form, so no re-extraction
  // needed here.
  const auth = await resolveApiKeyAuth(request, env);
  if (!auth.authorized || !Array.isArray(auth.accessModes) || !auth.accessModes.includes('mcp')) {
    return inactive();
  }

  const key = await getApiKeyById(env.EPGDOCTOR_USERS, auth.keyId);
  if (!key || !key.active) return inactive();

  return json(keyToIdentity(key));
}

/**
 * POST /internal/oauth/mcp/status — called both at the initial
 * authorization-code exchange AND at every refresh, by credential_id
 * rather than the raw token (the OAuth server never stores or
 * re-presents the raw token after the initial /authorize resolve).
 * Re-confirms the key is still active and still carries the mcp
 * mode — if Cédric revokes a key from the "API & MCP" admin tab, any
 * outstanding OAuth grant built on it stops working at the very next
 * refresh, not just whenever the underlying JWT happens to expire.
 */
export async function handleOAuthMcpStatus(request, env) {
  const assertion = request.headers.get('X-OKAST-OAuth-Assertion') || '';
  const assertionValid = await verifyInternalAssertion(env, assertion, 'credential:status');
  if (!assertionValid) {
    return json({ error: 'Missing or invalid internal assertion.' }, 401);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  const credentialId = String(body?.credential_id || '').trim();
  if (!credentialId) return inactive();

  const key = await getApiKeyById(env.EPGDOCTOR_USERS, credentialId);
  if (!key || !key.active || !Array.isArray(key.accessModes) || !key.accessModes.includes('mcp')) {
    return inactive();
  }
  // 1.10.58 : compte propriétaire désactivé ou supprimé -> la clé n'est plus active (le serveur OAuth refuse alors le refresh).
  const owner = await resolveKeyOwnerAccess(env.EPGDOCTOR_USERS, key);
  if (!owner.ok || !effectiveKeyModes(key, owner).includes('mcp')) return inactive();

  return json(keyToIdentity(key));
}
