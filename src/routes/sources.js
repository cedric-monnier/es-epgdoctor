// routes/sources.js — GET /sources (any authenticated session),
// PATCH /sources/:id (master only — sets logo_url, player_url and/or
// broadpeak_services), DELETE /sources/:id (master only, enforced by
// the caller in index.js).

import { listSources, deleteSourceAndAllData, updateSourceLogo, updateSourcePlayerUrl, updateSourceOkastFastChannelUuid, setSourceOkastApiKey, updateSourceBroadpeakServices, updateSourceDistributionPlatforms, getSourceBroadpeakServices } from '../models/sources.js';
import { json, requireKv } from '../lib/http.js';
import { mergeDuplicateSources } from '../models/source-duplicates.js';

export async function handleListSources(request, env, auth) {
  const kvError = requireKv(env);
  if (kvError) return kvError;
  const sources = await listSources(env.EPGDOCTOR_USERS);
  // channelIds: null means unrestricted (master key, or a per-user
  // account with no explicit scoping — see resolveAuth in
  // models/users.js) — only filter when there's an actual allow-list.
  // A source without a channelId at all (nothing parsed yet) is
  // excluded once a real restriction is in place — it can't be
  // matched against an allow-list of channel_id values it doesn't
  // have, and the picker grid already excludes channelId-less sources
  // regardless, so this doesn't change behavior for unrestricted users.
  const visible = auth?.channelIds ? sources.filter((s) => s.channelId && auth.channelIds.includes(s.channelId)) : sources;
  // broadpeakServices, normalized (the legacy-broadpeakServiceId
  // fallback already applied — see getSourceBroadpeakServices) — the
  // admin editor (client/sources.js) reads this directly instead of
  // duplicating that fallback logic client-side.
  const withBroadpeak = visible.map((s) => ({ ...s, broadpeakServices: getSourceBroadpeakServices(s) }));
  return json({ sources: withBroadpeak });
}

export async function handleUpdateSource(request, env, pathname) {
  const kvError = requireKv(env);
  if (kvError) return kvError;
  const id = pathname.slice('/sources/'.length);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps de requête JSON invalide.' }, 400);
  }

  const hasLogo = 'logo_url' in body;
  const hasPlayerUrl = 'player_url' in body;
  const hasBroadpeakServices = 'broadpeak_services' in body;
  const hasOkastFast = 'okast_fast_channel_uuid' in body;
  const hasOkastKey = 'okast_api_key' in body;
  const hasPlatforms = 'distribution_platforms' in body;
  if (!hasLogo && !hasPlayerUrl && !hasBroadpeakServices && !hasOkastFast && !hasOkastKey && !hasPlatforms) {
    return json({ error: 'Champ requis : logo_url, player_url, distribution_platforms, okast_fast_channel_uuid, okast_api_key et/ou broadpeak_services (tableau, vide pour tout retirer).' }, 400);
  }
  // Clé API OKAST de la chaîne : écrite ici, jamais relue (GET /sources n'expose que okastApiKeySet).
  let cleanOkastKey = null;
  if (hasOkastKey) {
    const k = body.okast_api_key;
    if (k !== null && k !== '' && !(typeof k === 'string' && /^\S{8,300}$/.test(k.trim()))) {
      return json({ error: 'okast_api_key doit être une clé d\u2019au moins 8 caractères sans espace, ou vide pour la retirer.' }, 400);
    }
    cleanOkastKey = k ? k.trim() : null;
  }
  // Identifiant de la chaîne FAST chez OKAST : un uuid, ou vide pour retirer la synchro des ad breaks.
  let cleanOkastFast = null;
  if (hasOkastFast) {
    const v = body.okast_fast_channel_uuid;
    if (v !== null && v !== '' && !(typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v.trim()))) {
      return json({ error: 'okast_fast_channel_uuid doit être un uuid (ex. 9f2b7c14-3d5a-4e81-b6c2-7a1d04e9f358), ou vide pour le retirer.' }, 400);
    }
    cleanOkastFast = v ? v.trim() : null;
  }
  // broadpeak_services — Cédric, 2026-09-25: "chaque chaine avec BPK
  // est donc distribuable sur plusieurs plateformes. j'ai des codes
  // service ID differents dans ce cas la" (Rakuten TV, Xiaomi TV+,
  // TCL, Plex, etc.) — replaces the old single broadpeak_service_id
  // number with a real array of {platform, service_id} pairs, one per
  // distribution platform this channel's Broadpeak SSAI access covers.
  // Validated by hand here (not just Number.isFinite on one value like
  // the old field) — every entry must carry both a real platform name
  // AND a real numeric service_id, same defensive posture as the old
  // field had for its single number: catching a hand-typed admin
  // mistake (an empty platform, a pasted channel name where a number
  // was expected) before it's stored and silently breaks the real
  // Broadpeak API call later (lib/broadpeak.js sends every configured
  // serviceId straight through as `serviceIds`).
  let cleanBroadpeakServices = null;
  if (hasBroadpeakServices) {
    if (!Array.isArray(body.broadpeak_services)) {
      return json({ error: 'broadpeak_services doit être un tableau (vide pour tout retirer).' }, 400);
    }
    cleanBroadpeakServices = [];
    for (const entry of body.broadpeak_services) {
      const platform = entry && typeof entry.platform === 'string' ? entry.platform.trim() : '';
      if (!platform) {
        return json({ error: 'Chaque entrée de broadpeak_services doit avoir un platform (texte) non vide.' }, 400);
      }
      if (!entry || !Number.isFinite(Number(entry.service_id))) {
        return json({ error: `service_id manquant ou invalide pour la plateforme "${platform}" — doit être un nombre.` }, 400);
      }
      cleanBroadpeakServices.push({ platform, serviceId: Number(entry.service_id) });
    }
  }

  // Applied sequentially (not in parallel) so a call patching several
  // fields at once can't race against itself — each call reads the
  // freshest KV state left by the previous one, same "read-modify-
  // write, one at a time" discipline the rest of this model already
  // relies on rather than assuming KV offers atomic partial updates.
  let updated = null;
  if (hasLogo) {
    updated = await updateSourceLogo(env.EPGDOCTOR_USERS, id, body.logo_url);
    if (!updated) return json({ error: 'Source introuvable.' }, 404);
  }
  if (hasPlayerUrl) {
    updated = await updateSourcePlayerUrl(env.EPGDOCTOR_USERS, id, body.player_url);
    if (!updated) return json({ error: 'Source introuvable.' }, 404);
  }
  if (hasOkastFast) {
    updated = await updateSourceOkastFastChannelUuid(env.EPGDOCTOR_USERS, id, cleanOkastFast);
    if (!updated) return json({ error: 'Source introuvable.' }, 404);
  }
  if (hasOkastKey) {
    updated = await setSourceOkastApiKey(env.EPGDOCTOR_USERS, id, cleanOkastKey);
    if (!updated) return json({ error: 'Source introuvable.' }, 404);
  }
  if (hasPlatforms) {
    if (!Array.isArray(body.distribution_platforms) || body.distribution_platforms.some((p) => typeof p !== 'string')) {
      return json({ error: 'distribution_platforms doit être un tableau de textes (vide pour tout retirer).' }, 400);
    }
    updated = await updateSourceDistributionPlatforms(env.EPGDOCTOR_USERS, id, body.distribution_platforms);
    if (!updated) return json({ error: 'Source introuvable.' }, 404);
  }
  if (hasBroadpeakServices) {
    updated = await updateSourceBroadpeakServices(env.EPGDOCTOR_USERS, id, cleanBroadpeakServices);
    if (!updated) return json({ error: 'Source introuvable.' }, 404);
  }

  return json({ ...updated, broadpeakServices: getSourceBroadpeakServices(updated) });
}

// Cédric, 2026-09-04: "en tant qu'admin je devrais pouvoir supprimer
// une chaine et ses données." Now genuinely deletes everything a
// channel accumulates (D1 rows across every real table that tracks
// one, every user's own stale access-list reference) — see
// deleteSourceAndAllData's own comment (models/sources.js) for the
// real full inventory of what this touches. requireD1 is
// deliberately NOT enforced here the way it is elsewhere in this app
// — a deployment with no D1 binding at all can still delete the
// memorized-channel record itself; deleteSourceAndAllData's own env.DB
// check already skips the D1 cleanup gracefully in that case rather
// than blocking the whole deletion on a binding that was never there.
export async function handleDeleteSource(request, env, pathname) {
  const kvError = requireKv(env);
  if (kvError) return kvError;
  const id = pathname.slice('/sources/'.length);
  const report = await deleteSourceAndAllData(env, id);
  if (!report) return json({ error: 'Source introuvable.' }, 404);
  return json({ deleted: true, report });
}

// POST /admin/merge-duplicate-sources — 1.10.91. Corps : {"dry_run": false} pour exécuter ; par défaut (ou {}), simple plan.
export async function handleMergeDuplicateSources(request, env) {
  const kvError = requireKv(env);
  if (kvError) return kvError;
  let body = {};
  try { body = await request.json(); } catch { /* corps vide = plan seulement */ }
  try {
    return json(await mergeDuplicateSources(env, { dryRun: body.dry_run !== false }));
  } catch (e) {
    return json({ error: e && e.message ? e.message : String(e) }, 500);
  }
}
