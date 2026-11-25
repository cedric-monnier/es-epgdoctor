// models/api-keys.js — partner-facing API credentials, redesigned to
// mirror the mechanism already proven in es-adserving (the OKAST Ad
// Server's own Management API + MCP credential system, V6.3.8-V6.7.8):
//
// - Secrets are HASHED (SHA-256) before storage — the raw token is
//   returned exactly once, at creation, and never persisted anywhere
//   in recoverable form afterward. A KV compromise or export leak
//   can never hand out working credentials, only hashes.
// - Each key carries an explicit `accessModes` array (`['api']` for
//   now; `'mcp'` is reserved for the future MCP layer built on top of
//   this same key system — Cédric's explicit "gestion de token
//   d'accès REST et MCP dissociés" requirement). A key without 'api'
//   in its modes can never authenticate against /v1/api/*, exactly
//   mirroring es-adserving's own "REST rejects MCP-only keys, MCP
//   rejects API-only keys" — the dissociation lives in per-key
//   modes on a shared credential system, not two separate storage
//   systems, matching the reference mechanism's own design.
// - Each key carries an explicit `scopes` array of named, granular
//   permissions (e.g. 'channels:read', 'channels:write') rather than
//   a single coarse read/read_write flag — mirrors es-adserving's own
//   scope model (campaigns:read, billing:read, etc.), where billing
//   staying read-only is a structural guarantee (no billing:write
//   scope exists anywhere), not a convention someone has to remember.
//
// KV layout:
//   apikey:<id>              -> { id, label, tokenHash, tokenPrefix,
//                                  scopes, accessModes, channelIds, userId, active,
//                                  createdAt, lastUsedAt, revokedAt }
//   apikeytoken:<sha256hash> -> id     (reverse index — HASH-keyed,
//                                        never the raw token itself)
//   apikeys:index             -> [id, id, ...]

import { getUserById, accountAccess } from './users.js';

// The full set of scopes this API currently recognizes. Deliberately
// centralized so adding a new widget's worth of endpoints later means
// adding one entry here, not hunting for every place a scope string
// might be typed by hand.
export const KNOWN_SCOPES = ['channels:read', 'channels:write', 'quality:read', 'ad-load:read', 'content:read', 'content:write', 'monetization:read'];
export const KNOWN_ACCESS_MODES = ['api', 'mcp'];

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomApiToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  // A distinct prefix from the internal app's own epgd_ user tokens —
  // immediately recognizable at a glance as a PARTNER API credential,
  // never confusable with an internal session token.
  return `epgd_api_${hex}`;
}

function randomId() {
  return crypto.randomUUID();
}

async function getApiKeysIndex(kv) {
  const raw = await kv.get('apikeys:index');
  return raw ? JSON.parse(raw) : [];
}

async function saveApiKeysIndex(kv, ids) {
  await kv.put('apikeys:index', JSON.stringify(ids));
}

function normalizeScopes(scopes) {
  if (!Array.isArray(scopes)) return [];
  // Silently drops anything not in KNOWN_SCOPES rather than storing a
  // typo as if it were a real, enforceable permission — a scope that
  // doesn't exist can never be checked for, so keeping it around would
  // just be confusing dead weight on the record, not a real grant.
  return [...new Set(scopes.filter((s) => KNOWN_SCOPES.includes(s)))];
}

// 1.10.57 — périmètre de chaînes d'une clé (Cédric, 2026-11-22 : « si je donne un accès MCP à un utilisateur, il peut voir
// toutes les chaînes. ça ne marche pas comme système »). Même sémantique que channelIds des comptes (models/users.js) :
// `null` = toutes les chaînes (clés créées avant la 1.10.57 : jamais restreintes par omission) ; un tableau = exactement
// ces channel_id (EPG réels), un tableau vide = aucune chaîne. Contrôlé partout par channelForbidden (lib/http.js).
export function normalizeChannelIds(ids) {
  if (ids === null || ids === undefined) return null;
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.filter((x) => typeof x === 'string').map((x) => x.trim()).filter(Boolean))];
}

export function normalizeAccessModes(modes) {
  if (!Array.isArray(modes)) return ['api'];
  const filtered = [...new Set(modes.filter((m) => KNOWN_ACCESS_MODES.includes(m)))];
  // Falls back to the safe default whenever nothing recognizable
  // survives filtering — whether the input was empty/missing, or
  // contained only unrecognized values (e.g. a typo, or a mode this
  // deploy doesn't know about yet). A key with accessModes: [] would
  // never authenticate anywhere, which is never a useful or clearly
  // intended state — same reasoning as an unrecognized scope being
  // dropped, but here the empty-result case needs its own fallback
  // since 'no valid access mode' isn't a meaningful key at all.
  return filtered.length ? filtered : ['api'];
}

/**
 * Lists all partner API keys — never includes the raw token OR its
 * hash, same "shown once, at creation, never again" convention real
 * API key systems (Stripe, GitHub, es-adserving itself) use.
 */
export async function listApiKeys(kv) {
  const ids = await getApiKeysIndex(kv);
  const raws = await Promise.all(ids.map((id) => kv.get(`apikey:${id}`)));
  return raws.filter(Boolean).map((raw) => {
    const { tokenHash, ...safe } = JSON.parse(raw);
    return safe;
  });
}

/**
 * Creates a new partner API key. The returned object is the ONLY
 * response that ever includes the real, raw token — the caller must
 * show/copy it immediately. Every other read of this key (listApiKeys,
 * a future lookup) only ever sees the hash and a short display prefix.
 */
export async function createApiKey(kv, { label, scopes, accessModes, channelIds, userId }) {
  const id = randomId();
  const token = randomApiToken();
  const tokenHash = await sha256Hex(token);
  const key = {
    id,
    label: (label || '').trim() || '(sans nom)',
    tokenHash,
    tokenPrefix: token.slice(0, 17), // "epgd_api_" + 8 hex chars — enough to recognize a specific key in a list without exposing anything usable as a credential
    scopes: normalizeScopes(scopes),
    accessModes: normalizeAccessModes(accessModes),
    channelIds: normalizeChannelIds(channelIds), // undefined/null = toutes les chaînes ; la route admin impose un choix explicite pour une NOUVELLE clé
    userId: userId || null, // 1.10.58 : compte propriétaire (nom, chaînes, activation) — null = clé autonome
    active: true,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    revokedAt: null,
  };
  await kv.put(`apikey:${id}`, JSON.stringify(key));
  await kv.put(`apikeytoken:${tokenHash}`, id);
  const ids = await getApiKeysIndex(kv);
  ids.push(id);
  await saveApiKeysIndex(kv, ids);
  return { ...key, token }; // the raw token, present in THIS return value only
}

/** Revokes a key — it stops authenticating but the record stays visible in listApiKeys, distinct from deleteApiKey. */
export async function revokeApiKey(kv, id) {
  const raw = await kv.get(`apikey:${id}`);
  if (!raw) return false;
  const key = JSON.parse(raw);
  key.active = false;
  key.revokedAt = new Date().toISOString();
  await kv.put(`apikey:${id}`, JSON.stringify(key));
  // The reverse hash->id index is deliberately NOT deleted here — a
  // revoked-but-still-indexed key still resolves to a real record
  // whose active:false denies auth, giving a clear "revoked"
  // rejection rather than a generic "token not found" that would
  // look identical to a typo or a key that never existed.
  return true;
}

/**
 * 1.10.61 — Renouvelle une clé : NOUVEAU jeton, mêmes réglages (nom, scopes, modes, chaînes, compte, id, historique).
 * L'ancien jeton cesse de fonctionner immédiatement (son index de hash est supprimé). Une clé révoquée est
 * réactivée par le renouvellement (Cédric, 2026-11-22 : « sur une clé on ne peut que révoquer, peut-on ajouter renouveler ? »).
 * Le nouveau jeton n'est renvoyé qu'ici, une seule fois. Les connecteurs OAuth (liés à l'id de la clé) continuent de se rafraîchir.
 */
export async function renewApiKey(kv, id) {
  const raw = await kv.get(`apikey:${id}`);
  if (!raw) return null;
  const key = JSON.parse(raw);
  const token = randomApiToken();
  const tokenHash = await sha256Hex(token);
  if (key.tokenHash) await kv.delete(`apikeytoken:${key.tokenHash}`);
  key.tokenHash = tokenHash;
  key.tokenPrefix = token.slice(0, 17);
  key.active = true;
  key.revokedAt = null;
  key.renewedAt = new Date().toISOString();
  key.lastUsedAt = null; // « dernier accès : jamais » = le nouveau jeton n'a pas encore servi
  await kv.put(`apikey:${id}`, JSON.stringify(key));
  await kv.put(`apikeytoken:${tokenHash}`, id);
  const { tokenHash: _h, ...safe } = key;
  return { ...safe, token };
}

/**
 * Updates just the scopes on an existing key, in place — the token
 * itself (and its hash, and the reverse `apikeytoken:` index) never
 * changes, so any client or MCP connector already configured with
 * this key keeps working with zero disruption. Added 2026-09-28:
 * until now, the only way to grant a key a scope it was missing was
 * delete-and-recreate (revokeApiKey/deleteApiKey + createApiKey),
 * which rotates the token — exactly the problem Cédric hit when the
 * "EPG_doc" MCP connector's key turned out to be missing
 * monetization:read, with no way to add it without regenerating (and
 * then having to go update) the token that connector was already
 * configured with. accessModes is deliberately left untouched here —
 * this is scoped to the one gap actually reported.
 */
export async function updateApiKeyScopes(kv, id, scopes) {
  const raw = await kv.get(`apikey:${id}`);
  if (!raw) return null;
  const key = JSON.parse(raw);
  key.scopes = normalizeScopes(scopes);
  await kv.put(`apikey:${id}`, JSON.stringify(key));
  const { tokenHash, ...safe } = key;
  return safe;
}

/** Change le périmètre de chaînes d'une clé existante, sans toucher au token (comme updateApiKeyScopes). null = toutes. */
export async function updateApiKeyChannels(kv, id, channelIds) {
  const raw = await kv.get(`apikey:${id}`);
  if (!raw) return null;
  const key = JSON.parse(raw);
  key.channelIds = normalizeChannelIds(channelIds);
  await kv.put(`apikey:${id}`, JSON.stringify(key));
  const { tokenHash, ...safe } = key;
  return safe;
}

/**
 * 1.10.58 — effet du COMPTE propriétaire sur une clé (Cédric : « une fusion des deux » ; option A : un compte par partenaire).
 *   - clé sans compte (userId null) : comportement 1.10.57 inchangé, ses propres channelIds (null = toutes) ;
 *   - clé rattachée : refusée si le compte est introuvable ou désactivé (coupure immédiate, sans toucher à la clé) ;
 *     chaînes effectives = chaînes du compte ∩ chaînes de la clé (une clé ne peut que RESTREINDRE, jamais élargir) ;
 *     compte « toutes les chaînes » (null) -> la clé garde les siennes ; clé « toutes » (null) -> celles du compte.
 * Relu à chaque requête (REST, MCP, JWT OAuth déjà émis) : retirer une chaîne au compte la retire à toutes ses clés tout de suite.
 * @returns {Promise<{ok: boolean, channelIds: string[]|null, userId: string|null, userName: string|null}>}
 */
export async function resolveKeyOwnerAccess(kv, key) {
  const own = Array.isArray(key.channelIds) ? key.channelIds : null;
  if (!key.userId) return { ok: true, channelIds: own, userId: null, userName: null, modes: null };
  const user = await getUserById(kv, key.userId);
  if (!user || user.active === false) return { ok: false, channelIds: [], userId: key.userId, userName: user ? user.name : null, modes: [] };
  const ownerIds = Array.isArray(user.channelIds) ? user.channelIds : null;
  let channelIds;
  if (ownerIds === null) channelIds = own;
  else if (own === null) channelIds = [...ownerIds];
  else channelIds = own.filter((c) => ownerIds.includes(c));
  const acc = accountAccess(user);
  return { ok: true, channelIds, userId: user.id, userName: user.name, modes: ['api', 'mcp'].filter((m) => acc[m]) };
}

/** Modes réellement utilisables par la clé : ses modes ∩ les droits du compte (clé autonome : ses modes). */
export function effectiveKeyModes(key, owner) {
  const own = Array.isArray(key.accessModes) ? key.accessModes : [];
  return owner && Array.isArray(owner.modes) ? own.filter((m) => owner.modes.includes(m)) : own;
}

/** Rattache une clé à un compte (userId) ou la détache (null). Le détachement GÈLE les chaînes effectives du moment : une clé ne devient jamais « toutes les chaînes » par simple détachement. */
export async function setApiKeyOwner(kv, id, userId) {
  const raw = await kv.get(`apikey:${id}`);
  if (!raw) return null;
  const key = JSON.parse(raw);
  if (userId) {
    key.userId = userId;
  } else if (key.userId) {
    const eff = await resolveKeyOwnerAccess(kv, key);
    key.channelIds = eff.ok ? eff.channelIds : [];
    key.userId = null;
  }
  await kv.put(`apikey:${id}`, JSON.stringify(key));
  const { tokenHash, ...safe } = key;
  return safe;
}

/** Révoque (sans supprimer) toutes les clés d'un compte — appelé à la suppression du compte. */
export async function revokeApiKeysOfUser(kv, userId) {
  if (!userId) return 0;
  const ids = await getApiKeysIndex(kv);
  let n = 0;
  for (const id of ids) {
    const raw = await kv.get(`apikey:${id}`);
    if (!raw) continue;
    const key = JSON.parse(raw);
    if (key.userId !== userId || !key.active) continue;
    key.active = false;
    key.revokedAt = new Date().toISOString();
    await kv.put(`apikey:${id}`, JSON.stringify(key));
    n++;
  }
  return n;
}

/** Retire un channel_id (ou un id de source) de toutes les listes de chaînes des clés — appelé à la suppression d'une chaîne. */
export async function removeChannelFromApiKeys(kv, ...channelIds) {
  const drop = channelIds.filter(Boolean);
  if (!drop.length) return 0;
  const ids = await getApiKeysIndex(kv);
  let updated = 0;
  for (const id of ids) {
    const raw = await kv.get(`apikey:${id}`);
    if (!raw) continue;
    const key = JSON.parse(raw);
    if (!Array.isArray(key.channelIds) || !key.channelIds.some((c) => drop.includes(c))) continue;
    key.channelIds = key.channelIds.filter((c) => !drop.includes(c));
    await kv.put(`apikey:${id}`, JSON.stringify(key));
    updated++;
  }
  return updated;
}

/** Permanently removes a key and its reverse index entry — distinct from revoke, which keeps the record for audit purposes. */
export async function deleteApiKey(kv, id) {
  const raw = await kv.get(`apikey:${id}`);
  if (!raw) return false;
  const key = JSON.parse(raw);
  await kv.delete(`apikey:${id}`);
  await kv.delete(`apikeytoken:${key.tokenHash}`);
  const ids = (await getApiKeysIndex(kv)).filter((x) => x !== id);
  await saveApiKeysIndex(kv, ids);
  return true;
}

// Même throttle que models/users.js — Cédric, 2026-08-25, sur le
// vrai message Cloudflare "50% of the daily Workers KV free tier
// limit" : touchLastUsed s'exécutait sans aucune limitation, sur
// CHAQUE appel authentifié par clé API — potentiellement chaque
// appel de l'Ad Server (/v1/api/*), un système automatisé qui peut
// interroger bien plus fréquemment qu'un humain. `lastUsedAt` n'a
// jamais eu besoin d'une précision à la seconde près.
const TOUCH_LAST_USED_THROTTLE_MS = 5 * 60 * 1000;

async function touchLastUsed(kv, id) {
  const raw = await kv.get(`apikey:${id}`);
  if (!raw) return;
  const key = JSON.parse(raw);
  const now = Date.now();
  if (key.lastUsedAt && now - Date.parse(key.lastUsedAt) < TOUCH_LAST_USED_THROTTLE_MS) return;
  key.lastUsedAt = new Date(now).toISOString();
  await kv.put(`apikey:${id}`, JSON.stringify(key));
}

/**
 * Resolves a key by its own internal id rather than by presenting the
 * raw token — needed by the shared OAuth adapter's own
 * /internal/oauth/mcp/status callback (checkCredentialStatus on the
 * OAuth server re-verifies by credential_id, deliberately never the
 * raw token, per the brief agreed with the OAuth server's own
 * maintainers), and by resolveMcpAuth's own in-process re-confirmation
 * step for a JWT-carried credential_id. Never returns tokenHash, same
 * "shown once, never again" convention every other read of a key
 * already follows.
 */
export async function getApiKeyById(kv, id) {
  if (!id) return null;
  const raw = await kv.get(`apikey:${id}`);
  if (!raw) return null;
  const { tokenHash, ...safe } = JSON.parse(raw);
  return safe;
}

/**
 * Resolves a Bearer token from the Authorization header against the
 * partner API key store — hashing the presented token and comparing
 * hashes, never comparing against a stored plaintext secret.
 * Completely independent from models/users.js's own resolveAuth
 * (internal app sessions/DOCTOR_KEY) — a valid internal session token
 * here resolves to nothing, and vice versa, by design.
 *
 * @returns {Promise<{authorized: boolean, scopes: string[], accessModes: string[], label: string|null, keyId: string|null}>}
 */
export async function resolveApiKeyAuth(request, env, ctx) {
  const authHeader = request.headers.get('Authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  const deny = { authorized: false, scopes: [], accessModes: [], label: null, keyId: null, channelIds: null };
  if (!token) return deny;

  if (!env.EPGDOCTOR_USERS) return deny;

  const tokenHash = await sha256Hex(token);
  const keyId = await env.EPGDOCTOR_USERS.get(`apikeytoken:${tokenHash}`);
  if (!keyId) return deny;

  const raw = await env.EPGDOCTOR_USERS.get(`apikey:${keyId}`);
  if (!raw) return deny;
  const key = JSON.parse(raw);
  if (!key.active) return deny;

  // Best-effort, non-blocking — a missed update under a race is harmless.
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(touchLastUsed(env.EPGDOCTOR_USERS, keyId));
  }

  // 1.10.58 : le compte propriétaire (s'il y en a un) peut couper la clé ou restreindre ses chaînes.
  const owner = await resolveKeyOwnerAccess(env.EPGDOCTOR_USERS, key);
  if (!owner.ok) return deny;

  return {
    authorized: true,
    scopes: key.scopes || [],
    accessModes: effectiveKeyModes(key, owner),
    label: key.label,
    keyId: key.id,
    // Absent (clé créée avant 1.10.57) = toutes les chaînes ; un tableau restreint (voir normalizeChannelIds) ; ∩ compte.
    channelIds: owner.channelIds,
    userId: owner.userId,
  };
}

/** True if this auth result is authorized, has the given access mode
 * (defaults to 'api' for REST callers — routes/v1-api.js's own call
 * sites stay unchanged), AND carries the specific scope required.
 * routes/mcp.js passes mode:'mcp' explicitly — the actual enforcement
 * point for "REST rejects MCP-only keys, MCP rejects API-only keys":
 * a key missing the mode a given caller checks for is denied
 * regardless of its scopes, exactly mirroring es-adserving's own
 * dissociation mechanism. */
export function hasScope(apiKeyAuth, scope, mode = 'api') {
  return !!apiKeyAuth
    && apiKeyAuth.authorized
    && Array.isArray(apiKeyAuth.accessModes)
    && apiKeyAuth.accessModes.includes(mode)
    && Array.isArray(apiKeyAuth.scopes)
    && apiKeyAuth.scopes.includes(scope);
}
