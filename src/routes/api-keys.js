// routes/api-keys.js — /admin/api-keys/* CRUD for partner-facing REST
// API credentials (models/api-keys.js), plus /admin/api-keys/audit for
// the unified access audit trail (models/access-audit.js) — mirroring
// es-adserving's own "MCP & REST API Access Audit" admin view with the
// same access_channel filter. Master-only, enforced by the caller in
// index.js — same convention as /admin/users/* (routes/users.js),
// which this file's dispatch shape deliberately mirrors.

import { listApiKeys, createApiKey, revokeApiKey, renewApiKey, deleteApiKey, updateApiKeyScopes, updateApiKeyChannels, setApiKeyOwner, normalizeChannelIds, normalizeAccessModes, KNOWN_SCOPES, KNOWN_ACCESS_MODES } from '../models/api-keys.js';
import { getUserById, accountAccess } from '../models/users.js';
import { listAccessAudit, getAccessAuditStats } from '../models/access-audit.js';
import { json, requireKv, requireD1 } from '../lib/http.js';

export async function handleApiKeys(request, env, pathname, url) {
  const kvError = requireKv(env);
  if (kvError) return kvError;

  const kv = env.EPGDOCTOR_USERS;
  const renewMatch = pathname.match(/^\/admin\/api-keys\/([^/]+)\/renew$/);
  const revokeMatch = pathname.match(/^\/admin\/api-keys\/([^/]+)\/revoke$/);
  const scopesMatch = pathname.match(/^\/admin\/api-keys\/([^/]+)\/scopes$/);
  const ownerMatch = pathname.match(/^\/admin\/api-keys\/([^/]+)\/owner$/);
  const channelsMatch = pathname.match(/^\/admin\/api-keys\/([^/]+)\/channels$/);
  const idMatch = pathname.match(/^\/admin\/api-keys\/([^/]+)$/);

  if (pathname === '/admin/api-keys' && request.method === 'GET') {
    return json({ keys: await listApiKeys(kv), known_scopes: KNOWN_SCOPES, known_access_modes: KNOWN_ACCESS_MODES });
  }

  if (pathname === '/admin/api-keys' && request.method === 'POST') {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: 'Corps JSON invalide.' }, 400);
    }
    const label = (body?.label || '').trim();
    const requestedScopes = Array.isArray(body?.scopes) ? body.scopes : [];
    const validScopes = requestedScopes.filter((s) => KNOWN_SCOPES.includes(s));
    if (!validScopes.length) {
      return json({ error: `Paramètre requis : scopes (au moins un parmi ${KNOWN_SCOPES.join(', ')}).` }, 400);
    }
    // 1.10.57 : une NOUVELLE clé doit dire explicitement quelles chaînes elle voit — aucune valeur ouverte par défaut.
    // channel_ids : tableau non vide de channel_id, ou all_channels: true (toutes les chaînes, y compris les futures).
    // 1.10.58 : user_id = compte propriétaire (le partenaire). La clé hérite alors de ses chaînes : le choix explicite devient
    // facultatif (channel_ids ne fait que RESTREINDRE davantage). Sans compte, le choix explicite reste obligatoire (1.10.57).
    const ownerId = typeof body?.user_id === 'string' && body.user_id.trim() ? body.user_id.trim() : null;
    const ownerUser = ownerId ? await getUserById(kv, ownerId) : null;
    if (ownerId && !ownerUser) return json({ error: 'Compte introuvable (user_id).' }, 400);
    if (ownerUser) {
      // Un compte = des droits d'accès (web / api / mcp) : la clé ne peut pas avoir un mode que le compte n'accorde pas.
      const acc = accountAccess(ownerUser);
      const missing = normalizeAccessModes(body?.access_modes).filter((m) => !acc[m]);
      if (missing.length) return json({ error: 'Le compte « ' + ownerUser.name + ' » n\u2019a pas le droit ' + missing.map((m) => m.toUpperCase()).join(' / ') + ' : accorde-le d\u2019abord au compte (onglet Comptes).' }, 400);
    }
    const requestedChannels = normalizeChannelIds(body?.channel_ids);
    const allChannels = body?.all_channels === true;
    if (!ownerId && !allChannels && !(requestedChannels && requestedChannels.length)) {
      return json({ error: 'Paramètre requis : user_id (compte propriétaire), channel_ids (au moins une chaîne) ou all_channels: true.' }, 400);
    }
    const ownChannels = allChannels || (ownerId && !(requestedChannels && requestedChannels.length)) ? null : requestedChannels;
    const key = await createApiKey(kv, { label, scopes: requestedScopes, accessModes: body?.access_modes, channelIds: ownChannels, userId: ownerId });
    // The only response that will ever include the real token — the
    // caller must copy it now, same convention listApiKeys itself
    // deliberately withholds it for.
    return json({ key }, 201);
  }

  if (pathname === '/admin/api-keys/audit/stats' && request.method === 'GET') {
    const d1Error = requireD1(env);
    if (d1Error) return d1Error;
    const stats = await getAccessAuditStats(env.DB, {
      accessChannel: url?.searchParams.get('channel') || undefined,
      status: url?.searchParams.get('status') || undefined,
      endpointSearch: url?.searchParams.get('endpoint') || undefined,
    });
    return json(stats);
  }

  if (pathname === '/admin/api-keys/audit' && request.method === 'GET') {
    const d1Error = requireD1(env);
    if (d1Error) return d1Error;
    const accessChannel = url?.searchParams.get('channel') || undefined; // 'api' | 'mcp' | undefined (all)
    const status = url?.searchParams.get('status') || undefined; // 'success' | 'error' | undefined (all)
    const endpointSearch = url?.searchParams.get('endpoint') || undefined; // free-text substring match
    const before = url?.searchParams.get('before') || undefined; // ISO created_at cursor — the last row's own timestamp from the previous page
    const limitParam = url?.searchParams.get('limit');
    const limit = limitParam ? Number(limitParam) : undefined;
    const { entries, hasMore } = await listAccessAudit(env.DB, { accessChannel, status, endpointSearch, before, limit });
    return json({ entries, has_more: hasMore });
  }

  if (renewMatch && request.method === 'POST') {
    const key = await renewApiKey(kv, renewMatch[1]);
    if (!key) return json({ error: 'Clé introuvable.' }, 404);
    return json({ key });
  }

  if (revokeMatch && request.method === 'POST') {
    const ok = await revokeApiKey(kv, revokeMatch[1]);
    if (!ok) return json({ error: 'Clé introuvable.' }, 404);
    return json({ revoked: true });
  }

  // Édite les scopes d'une clé EXISTANTE, sans jamais toucher au token —
  // distinct de POST /admin/api-keys (nouvelle clé, nouveau token) et de
  // DELETE (suppression). Cédric, 2026-09-28 : la clé du connecteur MCP
  // "EPG_doc" manquait monetization:read, et jusqu'ici la seule façon de
  // l'ajouter était de supprimer/recréer la clé — ce qui aurait changé le
  // token déjà configuré côté connecteur MCP, cassant l'accès existant
  // pour rien. Ce endpoint permet d'ajuster les scopes en place.
  if (scopesMatch && request.method === 'PATCH') {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: 'Corps JSON invalide.' }, 400);
    }
    const requestedScopes = Array.isArray(body?.scopes) ? body.scopes : [];
    const validScopes = requestedScopes.filter((s) => KNOWN_SCOPES.includes(s));
    if (!validScopes.length) {
      return json({ error: `Paramètre requis : scopes (au moins un parmi ${KNOWN_SCOPES.join(', ')}).` }, 400);
    }
    const updated = await updateApiKeyScopes(kv, scopesMatch[1], requestedScopes);
    if (!updated) return json({ error: 'Clé introuvable.' }, 404);
    return json({ key: updated });
  }

  // 1.10.57 : édite le périmètre de chaînes d'une clé EXISTANTE (le token ne change pas). channel_ids : tableau non vide,
  // ou all_channels: true pour revenir à « toutes les chaînes ».
  if (channelsMatch && request.method === 'PATCH') {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: 'Corps JSON invalide.' }, 400);
    }
    const requestedChannels = normalizeChannelIds(body?.channel_ids);
    const allChannels = body?.all_channels === true;
    if (!allChannels && !(requestedChannels && requestedChannels.length)) {
      return json({ error: 'Paramètre requis : channel_ids (au moins une chaîne) ou all_channels: true.' }, 400);
    }
    const updated = await updateApiKeyChannels(kv, channelsMatch[1], allChannels ? null : requestedChannels);
    if (!updated) return json({ error: 'Clé introuvable.' }, 404);
    return json({ key: updated });
  }

  // 1.10.58 : rattache une clé à un compte, ou la détache (user_id: null) — le détachement fige les chaînes effectives du moment.
  if (ownerMatch && request.method === 'PATCH') {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: 'Corps JSON invalide.' }, 400);
    }
    const ownerId = typeof body?.user_id === 'string' && body.user_id.trim() ? body.user_id.trim() : null;
    if (body?.user_id !== null && !ownerId) return json({ error: 'Paramètre requis : user_id (id de compte, ou null pour détacher).' }, 400);
    if (ownerId && !(await getUserById(kv, ownerId))) return json({ error: 'Compte introuvable (user_id).' }, 400);
    const updated = await setApiKeyOwner(kv, ownerMatch[1], ownerId);
    if (!updated) return json({ error: 'Clé introuvable.' }, 404);
    return json({ key: updated });
  }

  if (idMatch && request.method === 'DELETE') {
    const ok = await deleteApiKey(kv, idMatch[1]);
    if (!ok) return json({ error: 'Clé introuvable.' }, 404);
    return json({ deleted: true });
  }

  return json({ error: 'Not found' }, 404);
}
