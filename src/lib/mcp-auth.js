// lib/mcp-auth.js — dual-token auth resolution for POST /mcp only.
// /v1/api/* deliberately keeps using models/api-keys.js's own
// resolveApiKeyAuth directly and unchanged — REST never accepts an
// OAuth-issued JWT, only our own raw epgd_api_... token, exactly as
// before. This module exists purely so /mcp can ALSO accept a signed
// at+jwt access token once a client has completed the shared OAuth
// flow (see brief-epgdoctor-oauth-integration.md), without touching
// the REST auth path's own behavior or tests at all.

import { resolveApiKeyAuth, getApiKeyById, resolveKeyOwnerAccess, effectiveKeyModes } from '../models/api-keys.js';
import { verifyAccessJwt } from './oauth-jwt.js';

function looksLikeJwt(token) {
  // Our own opaque tokens are epgd_api_<hex>, which never contains a
  // '.' — a compact JWT is always exactly three dot-separated
  // base64url segments. No ambiguity between the two formats.
  return typeof token === 'string' && token.split('.').length === 3;
}

function denyResult() {
  return { authorized: false, scopes: [], accessModes: [], label: null, keyId: null, channelIds: null };
}

async function resolveViaOauthJwt(env, token) {
  const claims = await verifyAccessJwt(env, token);
  if (!claims) return denyResult();

  // The JWT's own claims are never trusted blindly for authorization
  // — re-confirm the underlying key is still active and still
  // carries the mcp mode, in-process, against our own KV. This is
  // the "rechecks its own credential/account state by credential_id
  // on every request" property from the brief: a key revoked from
  // the "API & MCP" admin tab stops working immediately, even
  // mid-JWT-lifetime, rather than waiting up to the token's own
  // 15-minute expiry.
  if (!env.EPGDOCTOR_USERS) return denyResult();
  const key = await getApiKeyById(env.EPGDOCTOR_USERS, claims.credentialId);
  if (!key || !key.active || !Array.isArray(key.accessModes) || !key.accessModes.includes('mcp')) {
    return denyResult();
  }

  // Effective scope = what the underlying key holds RIGHT NOW. The
  // JWT's own `scope` claim is frozen at issuance (and carried over by
  // every refresh), so intersecting with it meant a scope added to the
  // key afterwards (e.g. monetization:read, 1.10.38) could never reach
  // an already-connected MCP client, whatever the admin tab showed. The
  // JWT stays proof of identity (signature, issuer, audience, expiry,
  // credential_id); the key in KV is the single authority for scopes,
  // so additions AND removals both apply on the very next request.
  const effectiveScopes = Array.isArray(key.scopes) ? key.scopes : [];

  // 1.10.58 : compte propriétaire désactivé/supprimé -> refus ; chaînes = compte ∩ clé, relues à chaque requête.
  const owner = await resolveKeyOwnerAccess(env.EPGDOCTOR_USERS, key);
  if (!owner.ok) return denyResult();
  // Droits du compte : sans « mcp » accordé au compte, la clé n'a plus accès au MCP (relu à chaque requête).
  const modes = effectiveKeyModes(key, owner);
  if (!modes.includes('mcp')) return denyResult();

  return {
    authorized: true,
    scopes: effectiveScopes,
    accessModes: modes,
    label: key.label,
    keyId: key.id,
    // Périmètre de chaînes relu dans KV à chaque requête (comme les scopes) : un changement s'applique immédiatement.
    channelIds: owner.channelIds,
    userId: owner.userId,
  };
}

/**
 * Resolves the Bearer token on a /mcp request — either our own raw
 * epgd_api_... token (delegates to resolveApiKeyAuth unchanged) or an
 * OAuth-issued at+jwt access token (verified locally, no network
 * round-trip to the OAuth server).
 *
 * @returns {Promise<{authorized: boolean, scopes: string[], accessModes: string[], label: string|null, keyId: string|null}>}
 */
export async function resolveMcpAuth(request, env, ctx) {
  const authHeader = request.headers.get('Authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) return denyResult();

  if (looksLikeJwt(token)) {
    return resolveViaOauthJwt(env, token);
  }
  return resolveApiKeyAuth(request, env, ctx);
}
