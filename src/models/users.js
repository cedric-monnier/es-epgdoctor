// users.js
import { hashPassword, verifyPassword } from '../lib/password-hashing.js';

// Minimal user management backed by Workers KV, mirroring the pattern
// already used on es-shoppable's admin.html Users tab, scaled down to
// the permissions this tool actually has: "can run Doctor", plus (since
// 1.5.47) per-user channel scoping.
//
// KV layout:
//   user:<id>      -> { id, name, email, token, active, createdAt,
//                        lastUsedAt, channelIds, canAddChannels,
//                        epgAlertChannelIds, passwordSalt, passwordHash,
//                        passwordSetupToken, passwordSetupExpiresAt }
//   token:<token>  -> id                          (reverse index for auth)
//   email:<email>  -> id   (since 1.9.21, lowercased — reverse index for login)
//   passwordSetupToken:<token> -> id  (since 1.9.21, reverse index for the
//                        "choose your password" email link)
//   users:index    -> [id, id, ...]                (listing)
//
// The master key (env.DOCTOR_KEY) always works regardless of what's in
// KV — same guarantee as the existing shoppable admin ("your own master
// key keeps working regardless of what happens here"), so a KV mistake
// or empty store can never lock Cédric out. The master key is also
// ALWAYS unrestricted (channelIds: null, canAddChannels: true) —
// per-user scoping only ever applies to non-master accounts. Cédric,
// 2026-09-04, confirmed explicitly rather than assumed: the master key
// itself is UNAFFECTED by the whole password-login feature below — it
// stays a single shared secret entered directly, never an email+
// password account of its own.
//
// channelIds semantics: `null` means "sees every channel" (the
// pre-1.5.47 behavior, and the default for both new users and any
// existing user record read before this field existed — a missing
// field must never silently narrow someone's access on the next
// deploy). A real array restricts to exactly those channel_id values
// — the raw EPG channel id from the parsed feed (what /channel-history
// etc. actually key their D1 queries on), NOT the internal source
// KV id, which is a different identifier for a different purpose.
//
// canAddChannels semantics: `true` (default, same backward-
// compatibility reasoning) means this user can introduce a genuinely
// NEW channel_id into the system, whether via a URL or pasted content.
// `false` restricts them to checking/refreshing channel_ids that
// already exist AND are in their own channelIds allow-list — visibility
// and add-permission are two independent checks, not one flag standing
// in for both.
//
// epgAlertChannelIds semantics (since 1.9.19) — Cédric: "cette
// fonction doit etre attachée aussi aux user, l'idée c'est d'activer
// par user par chaine accessibles pour lui, si il recoit un email ou
// pas." A real array of channel_id values this user has explicitly
// opted INTO receiving the EPG-runway alert email for (see
// lib/epg-runway-alert.js). Default `[]` (empty array), NOT the same
// "null means unrestricted" convention channelIds itself uses — this
// is a deliberately different default direction from channelIds/
// canAddChannels above. Those default OPEN because silently
// NARROWING someone's access on a routine deploy would be the worse
// failure. An alert email is the opposite risk: silently opting
// someone INTO unwanted email on a routine deploy (a missing field
// defaulting to "alert on everything") is the worse failure there —
// unwanted notification is real spam, a missed one is comparatively
// harmless since the visual badge (client/channels.js) still shows
// it regardless of anyone's email preference. Genuinely independent
// from channelIds: a channel_id here that ISN'T also in this same
// user's own channelIds (or channelIds is a real restricting array
// that no longer includes it) is simply never alertable for them —
// lib/epg-runway-alert.js intersects both before ever sending
// anything, so this field alone can never grant visibility into a
// channel this user wouldn't otherwise be allowed to see.

// passwordSalt/passwordHash/passwordSetupToken/passwordSetupExpiresAt
// semantics (since 1.9.21) — Cédric: "il faut que l'utilisateur entre
// son email et son mot de passe, pas uniquement une clé comme
// maintenant, c'est pas tres secure." The real complaint isn't that a
// bearer token is cryptographically weak (a random 20-byte token is
// genuinely strong) — it's that the ADMIN generates it and manually
// hands it to someone, which is a real trust/handling weak point a
// self-chosen password doesn't have. The bearer token itself doesn't
// go away — it stays the actual session mechanism every other route
// already checks (resolveAuth below, unchanged) — email+password is
// only a NEW WAY TO OBTAIN that same token (see routes/auth.js's own
// handleLogin), not a parallel auth system layered on top of it.
//
// passwordSalt/passwordHash: never the password itself, only a salted
// PBKDF2-HMAC-SHA256 derivation of it (lib/password-hashing.js). Both
// null until a real password has been set — a user created before
// this feature, or one who hasn't clicked their setup email yet, has
// neither, and can only ever be authenticated the pre-existing way
// (their own raw token) until they do. Genuinely no forced migration:
// existing tokens keep working exactly as before, indefinitely,
// precisely so this ships without locking anyone out mid-transition.
//
// passwordSetupToken/passwordSetupExpiresAt: a real, single-use,
// time-limited token powering the "choose your password" email link
// (routes/auth.js's own handleSendPasswordSetup/handleSetPassword) —
// same random-token shape as the session token above, but a
// genuinely separate value/purpose, never reused as a session token
// itself. Expires 48h after being issued (PASSWORD_SETUP_TTL_MS
// below) — long enough that a normal person checking email once a day
// doesn't miss it, short enough that a stale, unused link from months
// ago isn't still sitting there as a real attack surface. Cleared
// (both fields set back to null, its own KV reverse index entry
// deleted) the moment it's successfully used, or replaced outright by
// a fresh one if requested again before that — never left valid after
// its one real use, and only ever one genuinely live link per user at
// a time.

const PASSWORD_SETUP_TTL_MS = 48 * 60 * 60 * 1000;

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `epgd_${hex}`;
}

function randomId() {
  return crypto.randomUUID();
}

async function getUsersIndex(kv) {
  const raw = await kv.get('users:index');
  return raw ? JSON.parse(raw) : [];
}

async function saveUsersIndex(kv, ids) {
  await kv.put('users:index', JSON.stringify(ids));
}

export async function listUsers(kv) {
  const ids = await getUsersIndex(kv);
  // Same fix as listSources' own listSources() — parallel reads
  // instead of a sequential for-await loop, same reasoning (no
  // ordering dependency between fetching different user records).
  const raws = await Promise.all(ids.map((id) => kv.get(`user:${id}`)));
  const users = [];
  for (const raw of raws) {
    if (raw) users.push(JSON.parse(raw));
  }
  return users.sort((a, b) => a.name.localeCompare(b.name));
}

// "Connected" is inherently approximate here — this is a stateless
// HTTP Worker with no websocket/session infrastructure, so there is
// no real "connection" to track, only "made an authenticated request
// recently". lastUsedAt already updates on every successful per-user
// request (see resolveAuth's touchLastUsed below), so re-using it as
// an activity heartbeat is free — no new tracking to build. A 5-minute
// window is a deliberately simple default: long enough that normal
// navigation between tabs/channels doesn't flicker someone in and out,
// short enough that "online" doesn't linger for hours after someone
// closed the tab. Documented as a literal number (not a hidden
// constant) so it's easy to retune once real usage shows if it's off.
//
// The master key is NEVER included — it is a single shared secret,
// not an individual identity (resolveAuth returns it without any KV
// lookup, so it has no lastUsedAt to check), and could be open in
// several browser tabs/people at once with no way to count them
// separately. Trying to fold it into this count would misrepresent
// what's actually being measured.
const ONLINE_WINDOW_MS = 5 * 60 * 1000;
export async function listOnlineUsers(kv, nowMs = Date.now()) {
  const users = await listUsers(kv);
  return users.filter((u) => u.active && u.lastUsedAt && nowMs - Date.parse(u.lastUsedAt) < ONLINE_WINDOW_MS);
}

/** Lecture d'un compte par id (sans passer par un jeton) — utilisée par les clés rattachées à un compte (models/api-keys.js). */
export async function getUserById(kv, id) {
  if (!id) return null;
  const raw = await kv.get(`user:${id}`);
  return raw ? JSON.parse(raw) : null;
}

/**
 * 1.10.60 : un compte = des DROITS D'ACCÈS (web, api, mcp) + un périmètre de chaînes (`channelIds`).
 * `access: { web, api, mcp }`. Comptes d'avant : web = oui (sauf ancien `kind: 'partner'` de la 1.10.58),
 * api/mcp = non tant qu'ils ne sont pas accordés explicitement. Une clé API/MCP rattachée au compte ne peut
 * utiliser que les modes que le compte accorde (intersection, relue à chaque requête).
 */
export function accountAccess(user) {
  const a = user && user.access && typeof user.access === 'object' ? user.access : {};
  const legacyWeb = user ? user.webAccess !== false && user.kind !== 'partner' : true;
  return {
    web: a.web !== undefined ? Boolean(a.web) : legacyWeb,
    api: Boolean(a.api),
    mcp: Boolean(a.mcp),
  };
}
export function hasWebAccess(user) {
  return accountAccess(user).web;
}
function normalizeAccessInput(input, legacy) {
  const base = { web: true, api: false, mcp: false };
  if (legacy && (legacy.webAccess === false || legacy.kind === 'partner')) base.web = false;
  if (input && typeof input === 'object') {
    for (const k of ['web', 'api', 'mcp']) if (input[k] !== undefined) base[k] = Boolean(input[k]);
  }
  return base;
}

export async function createUser(kv, { name, email, access, webAccess, kind }) {
  const normalizedEmail = email ? email.trim().toLowerCase() : null;
  if (normalizedEmail) {
    const existingId = await kv.get(`email:${normalizedEmail}`);
    if (existingId) {
      throw new Error(`Un utilisateur existe déjà avec l'email ${normalizedEmail}.`);
    }
  }
  const id = randomId();
  const token = randomToken();
  const user = {
    id,
    name,
    email: normalizedEmail,
    token,
    active: true,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    access: normalizeAccessInput(access, { webAccess, kind }), // web=false : ni jeton de session, ni mot de passe, ni « se connecter en tant que »
    channelIds: null, // unrestricted by default — an admin has to deliberately narrow access, it's never narrowed by omission
    canAddChannels: true,
    isAdmin: false, // droit admin (onglet Stream, lecteur complet, vumètres) : fermé par défaut, à accorder explicitement (Cédric, 2026-10-21)
    epgAlertChannelIds: [], // opt-in, empty by default — see this field's own comment above for why this defaults CLOSED while channelIds/canAddChannels default OPEN
    passwordSalt: null, // see this field's own comment above — set only once a real password is chosen, never at creation
    passwordHash: null,
    passwordSetupToken: null,
    passwordSetupExpiresAt: null,
  };
  await kv.put(`user:${id}`, JSON.stringify(user));
  await kv.put(`token:${token}`, id);
  if (normalizedEmail) await kv.put(`email:${normalizedEmail}`, id);
  const ids = await getUsersIndex(kv);
  ids.push(id);
  await saveUsersIndex(kv, ids);
  return user;
}

export async function updateUser(kv, id, patch) {
  const raw = await kv.get(`user:${id}`);
  if (!raw) return null;
  const user = JSON.parse(raw);

  if (patch.name !== undefined) user.name = patch.name;
  if (patch.email !== undefined) {
    const normalizedEmail = patch.email ? patch.email.trim().toLowerCase() : null;
    if (normalizedEmail !== user.email) {
      if (normalizedEmail) {
        const existingId = await kv.get(`email:${normalizedEmail}`);
        if (existingId && existingId !== id) {
          throw new Error(`Un utilisateur existe déjà avec l'email ${normalizedEmail}.`);
        }
      }
      if (user.email) await kv.delete(`email:${user.email}`);
      if (normalizedEmail) await kv.put(`email:${normalizedEmail}`, id);
      user.email = normalizedEmail;
    }
  }
  if (patch.active !== undefined) user.active = Boolean(patch.active);
  // Explicit `null` (not just omission) is how the admin UI clears a
  // restriction back to "sees everything" — Array.isArray guards
  // against a malformed non-array, non-null value slipping through
  // and silently doing something worse than either state.
  if (patch.channelIds !== undefined) user.channelIds = patch.channelIds === null ? null : (Array.isArray(patch.channelIds) ? patch.channelIds : user.channelIds);
  if (patch.canAddChannels !== undefined) user.canAddChannels = Boolean(patch.canAddChannels);
  if (patch.isAdmin !== undefined) user.isAdmin = Boolean(patch.isAdmin);
  if (patch.access && typeof patch.access === 'object') {
    const cur = accountAccess(user);
    for (const k of ['web', 'api', 'mcp']) if (patch.access[k] !== undefined) cur[k] = Boolean(patch.access[k]);
    user.access = cur; delete user.webAccess; delete user.kind;
  }
  // Array.isArray guard, same reasoning as channelIds above — but no
  // `null` special case here, since epgAlertChannelIds has no
  // "unrestricted" meaning to fall back to; a malformed patch simply
  // leaves the existing value untouched rather than accepting
  // anything non-array.
  if (patch.epgAlertChannelIds !== undefined) user.epgAlertChannelIds = Array.isArray(patch.epgAlertChannelIds) ? patch.epgAlertChannelIds : user.epgAlertChannelIds;

  if (patch.regenerateToken) {
    await kv.delete(`token:${user.token}`);
    user.token = randomToken();
    await kv.put(`token:${user.token}`, id);
  }

  await kv.put(`user:${id}`, JSON.stringify(user));
  return user;
}

export async function deleteUser(kv, id) {
  const raw = await kv.get(`user:${id}`);
  if (!raw) return false;
  const user = JSON.parse(raw);
  await kv.delete(`user:${id}`);
  await kv.delete(`token:${user.token}`);
  if (user.email) await kv.delete(`email:${user.email}`);
  if (user.passwordSetupToken) await kv.delete(`passwordSetupToken:${user.passwordSetupToken}`);
  const ids = (await getUsersIndex(kv)).filter((x) => x !== id);
  await saveUsersIndex(kv, ids);
  return true;
}

// Cédric, 2026-08-25 — vrai message Cloudflare reçu : "Your account
// has used 50% of the daily Workers KV free tier limit." touchLastUsed
// était appelée SANS aucune limitation de fréquence, via
// ctx.waitUntil, sur CHAQUE requête authentifiée — y compris le
// polling de présence côté client (`/presence`, toutes les 60s par
// utilisateur actif, auth.js) et toute navigation normale dans
// l'app. Un seul utilisateur laissant un onglet ouvert toute la
// journée pouvait à lui seul générer ~1440 écritures KV rien que
// pour ce polling — sur un quota gratuit historiquement de l'ordre
// de 1000 écritures/jour, ça suffit déjà à expliquer "50% atteint".
// Throttle à la même précision que ce que `lastUsedAt` sert
// réellement (ONLINE_WINDOW_MS, déjà 5 minutes, juste au-dessus) —
// une écriture plus fréquente que cette fenêtre n'apporterait de
// toute façon aucune précision supplémentaire utile à
// listOnlineUsers.
const TOUCH_LAST_USED_THROTTLE_MS = 5 * 60 * 1000;

/**
 * Issues a fresh password-setup token for a user (replacing any
 * previous still-live one), for the "choose your password" email
 * link — routes/auth.js's own handleSendPasswordSetup builds the
 * actual link from the token this returns.
 * @param {object} kv
 * @param {string} userId
 * @returns {Promise<{token: string, expiresAt: string}|null>} null if the user doesn't exist
 */
export async function startPasswordSetup(kv, userId) {
  const raw = await kv.get(`user:${userId}`);
  if (!raw) return null;
  const user = JSON.parse(raw);

  // A previous still-live link must never remain valid alongside a
  // freshly-issued one — only ever one genuinely live link per user.
  if (user.passwordSetupToken) await kv.delete(`passwordSetupToken:${user.passwordSetupToken}`);

  const token = randomToken();
  const expiresAt = new Date(Date.now() + PASSWORD_SETUP_TTL_MS).toISOString();
  user.passwordSetupToken = token;
  user.passwordSetupExpiresAt = expiresAt;
  await kv.put(`user:${userId}`, JSON.stringify(user));
  await kv.put(`passwordSetupToken:${token}`, userId);
  return { token, expiresAt };
}

/**
 * Completes a password-setup link — verifies the token is real,
 * unexpired, and still the CURRENT one for that user (not a stale one
 * superseded by a later request), then hashes and stores the new
 * password (lib/password-hashing.js) and clears the setup token so it
 * can never be reused. Returns the full user record on success (its
 * own existing `token` field is the real session token the caller —
 * routes/auth.js's own handleSetPassword — returns to log the person
 * straight in, no separate login step required right after choosing
 * a password) or null on any failure (unknown/expired/stale token).
 * @param {object} kv
 * @param {string} setupToken
 * @param {string} newPassword
 * @returns {Promise<object|null>}
 */
export async function completePasswordSetup(kv, setupToken, newPassword) {
  const userId = await kv.get(`passwordSetupToken:${setupToken}`);
  if (!userId) return null;
  const raw = await kv.get(`user:${userId}`);
  if (!raw) return null;
  const user = JSON.parse(raw);

  if (user.passwordSetupToken !== setupToken) return null; // stale — a newer link has since been issued
  if (!user.passwordSetupExpiresAt || Date.parse(user.passwordSetupExpiresAt) < Date.now()) {
    // Expired — clean up rather than leaving a dead reverse-index entry around.
    await kv.delete(`passwordSetupToken:${setupToken}`);
    user.passwordSetupToken = null;
    user.passwordSetupExpiresAt = null;
    await kv.put(`user:${userId}`, JSON.stringify(user));
    return null;
  }

  const { salt, hash } = await hashPassword(newPassword);
  user.passwordSalt = salt;
  user.passwordHash = hash;
  user.passwordSetupToken = null;
  user.passwordSetupExpiresAt = null;
  await kv.put(`user:${userId}`, JSON.stringify(user));
  await kv.delete(`passwordSetupToken:${setupToken}`);
  return user;
}

/** Mot de passe lisible (sans 0/O/1/l/I) pour les comptes créés par l'admin — 12 caractères, ~62 bits. */
export function generatePassword() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

/**
 * 1.10.62 — l'admin définit directement le mot de passe d'un compte (plus de lien par email obligatoire).
 * Remplace l'éventuel mot de passe précédent et invalide tout lien de définition encore vivant.
 * @returns {Promise<object|null>} le compte, ou null si inconnu
 */
export async function setUserPassword(kv, userId, password) {
  const raw = await kv.get(`user:${userId}`);
  if (!raw) return null;
  const user = JSON.parse(raw);
  const { salt, hash } = await hashPassword(password);
  user.passwordSalt = salt;
  user.passwordHash = hash;
  if (user.passwordSetupToken) await kv.delete(`passwordSetupToken:${user.passwordSetupToken}`);
  user.passwordSetupToken = null;
  user.passwordSetupExpiresAt = null;
  await kv.put(`user:${userId}`, JSON.stringify(user));
  return user;
}

/**
 * Verifies an email+password login attempt. Returns the full user
 * record on success (routes/auth.js's own handleLogin returns its
 * existing `token` field as the real session token — the same bearer
 * token every other route already checks, unaffected by any of this)
 * or null on any failure — unknown email, inactive account, no
 * password ever set yet (still on the pre-existing raw-token-only
 * flow), or a genuinely wrong password. Deliberately the same `null`
 * for every failure reason — the caller must never distinguish
 * "unknown email" from "wrong password" in its own response, or a
 * login form becomes a way to enumerate which emails have accounts.
 * @param {object} kv
 * @param {string} email
 * @param {string} password
 * @returns {Promise<object|null>}
 */
export async function loginWithPassword(kv, email, password) {
  const normalizedEmail = (email || '').trim().toLowerCase();
  if (!normalizedEmail || !password) return null;
  const userId = await kv.get(`email:${normalizedEmail}`);
  if (!userId) return null;
  const raw = await kv.get(`user:${userId}`);
  if (!raw) return null;
  const user = JSON.parse(raw);
  if (!user.active) return null;
  if (!hasWebAccess(user)) return null; // compte sans accès web
  if (!user.passwordHash || !user.passwordSalt) return null;
  const ok = await verifyPassword(password, user.passwordSalt, user.passwordHash);
  return ok ? user : null;
}

// Jeton temporaire pour « se connecter en tant que » (réservé à la clé maître, voir
// handleImpersonateUser). Ce n'est pas le jeton permanent de l'utilisateur : il expire seul
// (KV expirationTtl) et ne change rien au compte. null si l'utilisateur est inconnu ou désactivé.
export const IMPERSONATION_TTL_SECONDS = 8 * 3600;
export async function createImpersonationToken(kv, userId) {
  const raw = await kv.get(`user:${userId}`);
  if (!raw) return null;
  const user = JSON.parse(raw);
  if (!user.active) return null;
  if (!hasWebAccess(user)) return null; // pas de session web pour un compte sans accès web
  const token = randomToken();
  await kv.put(`token:${token}`, userId, { expirationTtl: IMPERSONATION_TTL_SECONDS });
  return { token, user: { id: user.id, name: user.name, email: user.email || null }, expiresInSeconds: IMPERSONATION_TTL_SECONDS };
}

async function touchLastUsed(kv, id) {
  const raw = await kv.get(`user:${id}`);
  if (!raw) return;
  const user = JSON.parse(raw);
  const now = Date.now();
  if (user.lastUsedAt && now - Date.parse(user.lastUsedAt) < TOUCH_LAST_USED_THROTTLE_MS) return;
  user.lastUsedAt = new Date(now).toISOString();
  await kv.put(`user:${id}`, JSON.stringify(user));
}

/**
 * Resolves a bearer token to an auth result.
 * @returns {{ authorized: boolean, isMaster: boolean, name: string|null, channelIds: string[]|null, canAddChannels: boolean }}
 */
export async function resolveAuth(request, env, ctx) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return { authorized: false, isMaster: false, name: null, channelIds: null, canAddChannels: false, isAdmin: false };

  if (env.DOCTOR_KEY && token === env.DOCTOR_KEY) {
    return { authorized: true, isMaster: true, name: 'Master key', channelIds: null, canAddChannels: true, isAdmin: true };
  }

  if (!env.EPGDOCTOR_USERS) {
    // KV not provisioned yet — master key is the only working credential.
    return { authorized: false, isMaster: false, name: null, channelIds: null, canAddChannels: false, isAdmin: false };
  }

  const userId = await env.EPGDOCTOR_USERS.get(`token:${token}`);
  if (!userId) return { authorized: false, isMaster: false, name: null, channelIds: null, canAddChannels: false, isAdmin: false };

  const raw = await env.EPGDOCTOR_USERS.get(`user:${userId}`);
  if (!raw) return { authorized: false, isMaster: false, name: null, channelIds: null, canAddChannels: false, isAdmin: false };
  const user = JSON.parse(raw);
  if (!user.active) return { authorized: false, isMaster: false, name: null, channelIds: null, canAddChannels: false, isAdmin: false };
  // Un compte sans accès web n'ouvre jamais de session web, même avec son jeton `epgd_…` (il n'a que des clés API/MCP).
  if (!hasWebAccess(user)) return { authorized: false, isMaster: false, name: null, channelIds: null, canAddChannels: false, isAdmin: false };

  // Best-effort, non-blocking — a missed update under a race is harmless.
  ctx.waitUntil(touchLastUsed(env.EPGDOCTOR_USERS, userId));

  // ?? rather than a plain read — a user record created before 1.5.47
  // won't have these fields at all, and undefined must resolve to the
  // unrestricted defaults (null / true), matching createUser's own
  // defaults, not to undefined/falsy which would behave as "sees
  // nothing" and "can't add anything" for every pre-existing account
  // the moment this ships.
  return {
    authorized: true,
    isMaster: false,
    name: user.name,
    channelIds: user.channelIds ?? null,
    canAddChannels: user.canAddChannels ?? true,
    // Absent (compte créé avant 1.10.10) = pas admin : le droit ne s'accorde jamais par omission.
    isAdmin: user.isAdmin === true,
  };
}
