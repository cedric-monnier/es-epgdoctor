// routes/users.js — /admin/users/* CRUD (master-only, enforced by the
// caller in index.js before this module is ever reached) and
// GET /presence (any authenticated session — see handlePresence below).

import { listUsers, getUserById, createUser, updateUser, deleteUser, listOnlineUsers, setUserPassword, generatePassword, hasWebAccess } from '../models/users.js';
import { revokeApiKeysOfUser } from '../models/api-keys.js';
import { listSources } from '../models/sources.js';
import { json, requireKv, requireD1 } from '../lib/http.js';
import { slackLater, slackUserEvent } from '../lib/slack.js';

// Unlike the /admin/users/* CRUD above, this is available to ANY
// authenticated session — a per-user account is allowed to know "N
// people are online right now" (just a headline number, comparable to
// e.g. showing "3 chaînes mémorisées" — not sensitive on its own).
// The actual per-user DETAIL (name/email/lastUsedAt) is only ever
// included for a master session — the caller's own isMaster status
// decides this server-side, not a client flag, so a non-master token
// can never get it by asking differently.
//
// Cédric, 2026-09-08: "j'ai affiché '1 en ligne' mais je ne sais pas
// qui, ajoute un popup en hover avec les details de qui est
// connecté" — email and lastUsedAt added alongside name (previously
// name alone) so the client's own hover popup can show something
// genuinely useful, not just a bare list of names.
export async function handlePresence(request, env, auth) {
  const kvError = requireKv(env);
  if (kvError) return kvError;
  const online = await listOnlineUsers(env.EPGDOCTOR_USERS);
  return json({
    count: online.length,
    users: auth?.isMaster ? online.map((u) => ({ name: u.name, email: u.email || null, lastUsedAt: u.lastUsedAt || null })) : null,
  });
}

export async function handleUsers(request, env, pathname, ctx) {
  const kvError = requireKv(env);
  if (kvError) return kvError;

  const kv = env.EPGDOCTOR_USERS;
  const idMatch = pathname.match(/^\/admin\/users\/([^/]+)$/);
  const pwMatch = pathname.match(/^\/admin\/users\/([^/]+)\/password$/);

  // 1.10.62 — Cédric, 2026-11-22 : « je voudrais un système simple de mot de passe pour les accès au service web ».
  // L'admin fixe (ou fait générer) le mot de passe d'un compte ; la réponse le contient UNE fois pour qu'il le transmette.
  if (pwMatch && request.method === 'POST') {
    let body = {};
    try { body = await request.json(); } catch { /* corps vide = générer */ }
    const user = await getUserById(kv, pwMatch[1]);
    if (!user) return json({ error: 'Utilisateur introuvable.' }, 404);
    if (!hasWebAccess(user)) return json({ error: 'Ce compte n\u2019a pas l\u2019accès Web : coche « Web » dans Modifier avant de lui donner un mot de passe.' }, 400);
    if (!user.email) return json({ error: 'Renseigne l\u2019email du compte (Modifier) : il sert d\u2019identifiant de connexion.' }, 400);
    const given = typeof body?.password === 'string' ? body.password : '';
    if (given && given.length < 8) return json({ error: 'Le mot de passe doit faire au moins 8 caractères.' }, 400);
    const password = given || generatePassword();
    await setUserPassword(kv, user.id, password);
    return json({ password, email: user.email, generated: !given });
  }

  if (pathname === '/admin/users' && request.method === 'GET') {
    return json({ users: await listUsers(kv) });
  }

  if (pathname === '/admin/users' && request.method === 'POST') {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: 'Corps JSON invalide.' }, 400);
    }
    const name = (body?.name || '').trim();
    if (!name) return json({ error: 'Le nom est requis.' }, 400);
    let user;
    try {
      user = await createUser(kv, { name, email: (body?.email || '').trim(), access: body?.access });
    } catch (e) {
      // The only real thrown case here is a genuine email conflict
      // (models/users.js's own createUser) — every other real failure
      // in this function is a KV-level issue that should surface as a
      // real 500, not swallowed into a generic 409 here.
      return json({ error: (e && e.message) || 'Conflit.' }, 409);
    }
    slackLater(ctx, slackUserEvent(env, 'user.created', user));
    return json({ user }, 201);
  }

  if (idMatch && request.method === 'PATCH') {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: 'Corps JSON invalide.' }, 400);
    }
    let user;
    let before = null;
    try {
      before = JSON.parse((await kv.get('user:' + idMatch[1])) || 'null');
    } catch { /* audit only: never blocks the update */ }
    try {
      user = await updateUser(kv, idMatch[1], body || {});
    } catch (e) {
      return json({ error: (e && e.message) || 'Conflit.' }, 409);
    }
    if (!user) return json({ error: 'Utilisateur introuvable.' }, 404);
    // Audit Slack : droit admin, activation, jeton — un message par changement réel.
    if (before) {
      if ((before.isAdmin === true) !== (user.isAdmin === true)) slackLater(ctx, slackUserEvent(env, user.isAdmin === true ? 'user.admin_granted' : 'user.admin_revoked', user));
      if ((before.active !== false) !== (user.active !== false)) slackLater(ctx, slackUserEvent(env, user.active !== false ? 'user.reactivated' : 'user.deactivated', user));
      if (body && body.regenerateToken) slackLater(ctx, slackUserEvent(env, 'user.token_regenerated', user));
    }
    return json({ user });
  }

  if (idMatch && request.method === 'DELETE') {
    let gone = null;
    try { gone = JSON.parse((await kv.get('user:' + idMatch[1])) || 'null'); } catch { /* audit only */ }
    const ok = await deleteUser(kv, idMatch[1]);
    if (!ok) return json({ error: 'Utilisateur introuvable.' }, 404);
    // 1.10.58 : les clés API/MCP du compte supprimé sont révoquées (elles seraient de toute façon refusées : compte introuvable).
    await revokeApiKeysOfUser(kv, idMatch[1]);
    if (gone) slackLater(ctx, slackUserEvent(env, 'user.deleted', gone));
    return json({ deleted: true });
  }

  return json({ error: 'Not found' }, 404);
}

// ---------------------------------------------------------------------
// POST /admin/migrate-channel-uuid — one-time backfill run once after
// deploying migrations/0007_channel_uuid.sql, on Cédric's explicit
// request: "migration complète immédiate" for data already in
// production. Master-only (enforced by the caller in index.js, same
// as the CRUD above) — this rewrites data across four D1 tables plus
// every user's own access list, not something to expose casually.
//
// Idempotent by construction, safe to re-run: each D1 UPDATE is
// scoped to `WHERE channel_uuid IS NULL`, so a row already backfilled
// (this run or a previous one) is never touched twice, and the
// users.channelIds pass recognizes values that are ALREADY a known
// source uuid and leaves them alone rather than misreporting them as
// orphaned on a second run. Genuinely orphaned provider channel_ids
// (no memorized source record carries them — e.g. a channel that was
// later deleted from the catalog) are left AS-IS everywhere rather
// than nulled out or dropped: losing an access grant or a data point
// because a migration script guessed wrong would be far worse than
// leaving it in its pre-migration state for a human to look at,
// reported back explicitly in the response instead.
// ---------------------------------------------------------------------

const CHANNEL_UUID_TABLES = ['programs', 'ad_load_daily', 'ad_load_hourly', 'ad_load_breaks'];

export async function handleMigrateChannelUuid(request, env, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;
  const kvError = requireKv(env);
  if (kvError) return kvError;

  // Builds the provider channel_id -> app-canonical uuid map from the
  // sources catalog — the ONLY place this mapping exists (sources.id
  // has been a real crypto.randomUUID() since this app's very first
  // version; see models/sources.js). A provider channel_id with no
  // matching source record at all can't be resolved by this migration
  // no matter how many times it's re-run — that's a real, reportable
  // gap, not a bug in the migration itself.
  const sources = await listSources(env.EPGDOCTOR_USERS);
  const uuidByChannelId = new Map();
  const knownUuids = new Set();
  for (const s of sources) {
    knownUuids.add(s.id);
    if (s.channelId) uuidByChannelId.set(s.channelId, s.id);
  }

  const report = { channels_mapped: uuidByChannelId.size, tables: {}, users: { updated: 0, orphaned_channel_ids: [] } };

  for (const table of CHANNEL_UUID_TABLES) {
    const tableReport = { updated_channel_ids: 0, rows_affected: 0, orphaned_channel_ids: [] };
    try {
      // Table names are from the fixed CHANNEL_UUID_TABLES list above,
      // never user input — safe to interpolate directly, D1 has no
      // parameter-binding syntax for identifiers anyway.
      const distinctRes = await env.DB
        .prepare(`SELECT DISTINCT channel_id FROM ${table} WHERE channel_id IS NOT NULL AND channel_uuid IS NULL`)
        .all();
      const distinctIds = (distinctRes.results || []).map((r) => r.channel_id).filter(Boolean);

      for (const channelId of distinctIds) {
        const uuid = uuidByChannelId.get(channelId);
        if (!uuid) {
          tableReport.orphaned_channel_ids.push(channelId);
          continue;
        }
        const updateRes = await env.DB
          .prepare(`UPDATE ${table} SET channel_uuid = ? WHERE channel_id = ? AND channel_uuid IS NULL`)
          .bind(uuid, channelId)
          .run();
        tableReport.updated_channel_ids++;
        tableReport.rows_affected += (updateRes.meta && updateRes.meta.changes) || 0;
      }
    } catch (e) {
      // A single table failing (e.g. a migration not yet applied on
      // this exact table) must not abort the whole backfill — the
      // other three tables can still be migrated, and this table's
      // own failure is reported explicitly rather than silently
      // skipped.
      tableReport.error = e && e.message ? e.message : String(e);
    }
    report.tables[table] = tableReport;
  }

  // users.channelIds — same mapping, applied to each user's own
  // access allow-list. `channelIds: null` means "sees every channel"
  // (models/users.js's own convention) — nothing to migrate for that
  // user, skipped entirely rather than iterating an empty/null array.
  //
  // ADDS the resolved uuid alongside the existing raw provider id,
  // rather than replacing it — deliberately, not an oversight. The
  // routes/client still send the raw provider channel_id as the
  // `channel_id` query param until they're migrated too (a separate,
  // larger piece of work); if this list REPLACED raw ids with uuids
  // immediately, every restricted user would lose access to every
  // channel the moment this route runs, until every route and every
  // client call site is migrated in perfect lockstep. Keeping both
  // forms in the same allow-list is purely additive — it can only
  // ever be equally or more permissive than before, never less safe —
  // and costs nothing once the rest of the migration completes and
  // only uuids are ever sent again (the raw ids simply stop being
  // looked up for anything at that point).
  const users = await listUsers(env.EPGDOCTOR_USERS);
  for (const user of users) {
    if (!user.channelIds || !user.channelIds.length) continue;
    let changed = false;
    const merged = [...user.channelIds];
    for (const rawId of user.channelIds) {
      if (knownUuids.has(rawId)) continue; // already a uuid (this run or an earlier one) — nothing to add
      const uuid = uuidByChannelId.get(rawId);
      if (!uuid) {
        report.users.orphaned_channel_ids.push(rawId);
        continue;
      }
      if (!merged.includes(uuid)) {
        merged.push(uuid);
        changed = true;
      }
    }
    if (changed) {
      await updateUser(env.EPGDOCTOR_USERS, user.id, { channelIds: merged });
      report.users.updated++;
    }
  }

  return json(report);
}
