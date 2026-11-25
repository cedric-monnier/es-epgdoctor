// routes/monetization.js — POST /channel-monetization-import (import a
// platform-specific monetization spreadsheet, already parsed to plain
// row objects client-side — see client/monetization-view.js) and GET
// /channel-monetization (read back the computed summary). DELETE
// /channel-monetization wipes imported rows, master-only. Same auth
// tier as /channel-ad-load routes: any authenticated session, gated
// per-channel by channelForbidden — not master-only, matching how the
// Ad Load Profile import already works (a restricted user who can see
// a channel's Analyse tab can already import/view its ad load too).
//
// Cédric, 2026-09-25, on the first real report (Patrick Spica
// Productions, covering the Rakuten platform): "il faut referencer
// cela comme la monetisation sur Rakuten [...] on aura d'autres
// plateformes potentiellement, donc il faudra a un moment que cela
// soit un selecteur de plateforme" — platform is chosen explicitly by
// the person at import time (see PLATFORM_LABELS, lib/monetization.js)
// rather than guessed from the file's own shape, since different
// partners can report the same platform and the same partner can
// report several platforms.

import { normalizeMonetizationRows, computeMonetizationStats, KNOWN_PLATFORMS, PLATFORM_LABELS } from '../lib/monetization.js';
import { upsertMonetizationDaily, getMonetizationDaily, getMonetizationPlatforms, deleteMonetizationForChannel } from '../models/monetization.js';
import { resolveChannelUuid } from '../models/sources.js';
import { fetchSsaiHeatmap } from '../lib/broadpeak.js';
import { buildBreaksPerHourGrid, computeImpressionsPerBreak } from '../lib/ssai-heatmap.js';
import { getAdLoadBreaksRange } from '../models/adload.js';
import { snapToMondayMs } from './adload.js';
import { json, requireD1, requireKv, channelForbidden, explainD1SchemaError } from '../lib/http.js';

// A daily-granularity report is small even over a full year (a few
// thousand rows at most across every device/market split on one
// channel) — generous headroom over any legitimate file, so anything
// past it is far more likely a mistaken upload than a genuinely huge
// valid export. Rows arrive as parsed JSON (not raw file bytes, see
// client/monetization-view.js), so this caps row COUNT rather than
// a byte size like routes/adload.js's own MAX_CSV_BYTES.
const MAX_ROWS = 20000;

// Best-effort — a missing KV binding or a lookup failure must never
// block the import itself, that's the actual point of the request.
// Duplicated rather than imported from routes/adload.js's own
// (non-exported) resolveChannelUuidBestEffort — this codebase's
// existing precedent for this exact small utility (see e.g.
// snapToMondayMs, duplicated across routes/programs.js and
// routes/adload.js, and snapToMondayIso duplicated again in
// client/utils.js, all documented as such).
async function resolveChannelUuidBestEffort(env, channelId) {
  if (!env.EPGDOCTOR_USERS) return null;
  try {
    return await resolveChannelUuid(env.EPGDOCTOR_USERS, channelId);
  } catch {
    return null;
  }
}

// Shared by both handleImportMonetization and handleGetMonetization —
// the same "stats + known platforms" payload either way, so importing
// a fresh file and simply re-loading the page both end up with the
// exact same data (same reasoning as buildAdLoadResponsePayload,
// routes/adload.js).
async function buildMonetizationResponsePayload(env, channelId, platform) {
  const [rows, platforms] = await Promise.all([
    getMonetizationDaily(env.DB, channelId, platform),
    getMonetizationPlatforms(env.DB, channelId),
  ]);
  const stats = computeMonetizationStats(rows);
  return { stats, platforms, platform_labels: PLATFORM_LABELS };
}

export async function handleImportMonetization(request, env, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps de requête JSON invalide.' }, 400);
  }

  const { channel_id: channelId, platform, rows: rawRows, source_file: sourceFile } = body || {};
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);
  if (!platform || !KNOWN_PLATFORMS.includes(platform)) {
    return json({ error: 'Paramètre requis : platform (une valeur parmi : ' + KNOWN_PLATFORMS.join(', ') + ').' }, 400);
  }
  if (!Array.isArray(rawRows) || !rawRows.length) {
    return json({ error: 'Paramètre requis : rows (lignes du fichier, déjà converties en JSON côté client).' }, 400);
  }
  if (rawRows.length > MAX_ROWS) {
    return json({ error: `Fichier trop volumineux (>${MAX_ROWS} lignes) — ce n'est probablement pas le bon fichier.` }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  const { rows, warnings, distinctContentTitles } = normalizeMonetizationRows(platform, rawRows);
  if (!rows.length) {
    return json({ error: 'Aucune ligne exploitable dans ce fichier.', warnings }, 400);
  }

  // Informational only, never blocking — same "warn, don't block"
  // posture as checkEpgCoverageWarning (routes/adload.js). A file
  // covering more than one content title is unusual for a single-
  // channel import but not necessarily wrong; the person chose this
  // channel explicitly, exactly like every Ad Load Profile import
  // already works.
  if (distinctContentTitles.length > 1) {
    warnings.push(
      `Ce fichier contient plusieurs contenus distincts (${distinctContentTitles.join(', ')}) — toutes les lignes ont été importées sous la chaîne sélectionnée ; vérifiez que c'est bien voulu.`
    );
  }

  const channelUuid = await resolveChannelUuidBestEffort(env, channelId);
  try {
    await upsertMonetizationDaily(env.DB, { channelId, channelUuid, platform, rows, sourceFile });
  } catch (e) {
    return json({ error: explainD1SchemaError(e).message }, 500);
  }

  // Re-read from D1 (not just the rows just parsed) so the returned
  // stats reflect the channel's FULL stored history for this platform,
  // including any earlier import — an overlapping re-import naturally
  // merges rather than the response only ever showing "just this file".
  const payload = await buildMonetizationResponsePayload(env, channelId, platform);
  return json({ imported: rows.length, warnings, ...payload });
}

export async function handleGetMonetization(request, env, url, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const channelId = url.searchParams.get('channel_id');
  const platform = url.searchParams.get('platform') || 'all';
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  let payload;
  try {
    payload = await buildMonetizationResponsePayload(env, channelId, platform);
  } catch (e) {
    return json({ error: explainD1SchemaError(e).message }, 500);
  }
  return json(payload);
}

// DELETE /channel-monetization — wipes imported rows for one channel
// (every platform, or just one via ?platform=). Master-only and
// requires the client to have already gotten an explicit confirmation
// from the person — same access level and confirm()-before-fetch
// convention as handleDeleteAdLoad (routes/adload.js).
export async function handleDeleteMonetization(request, env, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const url = new URL(request.url);
  const channelId = url.searchParams.get('channel_id');
  const platform = url.searchParams.get('platform') || 'all';
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);

  let deleted;
  try {
    deleted = await deleteMonetizationForChannel(env.DB, channelId, platform);
  } catch (e) {
    return json({ error: explainD1SchemaError(e).message }, 500);
  }
  return json({ deleted: deleted.deleted });
}

// ---------------------------------------------------------------------
// GET /channel-ssai-heatmap — Cédric, 2026-09-25: "on peut raffiner
// notre heatmap et redescendre à l'heure plutôt que la journée" (pour
// les chaînes qui ont un accès SSAI Broadpeak, comme SPICA/Adrenaline).
// Real hourly ad insertions/impressions, straight from Broadpeak
// (lib/broadpeak.js) — a genuinely different, complementary data
// source from monetization_daily/getMonetizationDaily above (a
// partner's own daily REVENUE report), not a replacement: this
// endpoint has no money in it at all, just real ad-event counts at
// hour granularity, for whichever channels OKAST has direct Broadpeak
// SSAI access to.
//
// No D1 involved at all — unlike every other handler in this file,
// broadpeakServiceId lives on the KV source record itself
// (models/sources.js, same place as logoUrl/playerUrl), and the
// consumption data itself comes live from Broadpeak's own API, never
// persisted locally. Only requireKv, not requireD1.
//
// Graceful, not an error, in the two real "nothing to show" cases —
// same "best-effort external call" posture as
// handleGetAdFillRateHeatmap (routes/adload.js) for the Ad Server:
//   1. no source record, or one with no Broadpeak platform configured
//      at all — ssai_configured:false, heatmap:null. Most channels are
//      in this state (Broadpeak SSAI access is real but per-contract,
//      not universal) and it's not a misconfiguration to flag as an
//      error.
//   2. a source WITH at least one platform configured, but Broadpeak
//      itself is unreachable/erroring right now — ssai_configured:true,
//      heatmap:null, ssai_warning explaining why, so the person (or a
//      partner reading the REST/MCP mirror) can tell "not set up for
//      this channel" apart from "set up, but broken right now".
//
// Cédric, 2026-09-25, right after shipping the original single-
// serviceId version: "chaque chaine avec BPK est donc distribuable sur
// plusieurs plateformes. j'ai des codes service ID differents dans ce
// cas la" (Rakuten TV, Xiaomi TV+, TCL, Plex...) — a channel can now
// carry several Broadpeak platforms (models/sources.js's
// broadpeakServices), so this endpoint also accepts an optional
// `platform` query param: omitted (or 'all') combines every configured
// platform's real activity into one heatmap, and any other value picks
// out exactly one platform's own numbers — same 'all' vs named-platform
// convention as the existing revenue platform selector
// (GET /channel-monetization's own `platform` param), just for a
// different, unrelated axis (Broadpeak distribution platform, not
// imported-report source). `platforms` in the response is always the
// full configured list, so the client can build/hide its own selector
// without a second call.
export async function handleGetSsaiHeatmap(request, env, url, auth) {
  const kvError = requireKv(env);
  if (kvError) return kvError;

  const channelId = url.searchParams.get('channel_id');
  const weekStart = url.searchParams.get('week_start');
  const platformParam = url.searchParams.get('platform');
  if (!channelId || !weekStart || Number.isNaN(Date.parse(weekStart))) {
    return json({ error: 'Paramètres requis : channel_id, week_start (ISO, date de début).' }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  const weekStartMs = snapToMondayMs(Date.parse(weekStart));
  const wantDiagnostic = url.searchParams.get('diagnostic') === '1';
  const result = await fetchSsaiHeatmap(env, channelId, weekStartMs, platformParam, { diagnostic: wantDiagnostic });
  if (result.invalidPlatform) {
    return json({ error: `Plateforme Broadpeak inconnue pour cette chaîne : "${platformParam}". Plateformes configurées : ${result.platforms.map((p) => p || '(sans nom)').join(', ')}.` }, 400);
  }

  // Impressions par coupure (2026-09-30, mockup A1) : croisement avec les
  // coupures détaillées de la même semaine. Best-effort — sans D1 ou sans
  // import détaillé, per_break reste null et la heatmap existante
  // fonctionne exactement comme avant.
  let perBreak = null;
  if (result.heatmap && env.DB) {
    try {
      const rows = await getAdLoadBreaksRange(env.DB, channelId, new Date(weekStartMs).toISOString(), new Date(weekStartMs + 7 * 24 * 60 * 60 * 1000).toISOString());
      perBreak = computeImpressionsPerBreak(result.heatmap, buildBreaksPerHourGrid(rows, weekStartMs));
    } catch {
      perBreak = null;
    }
  }

  return json({
    heatmap: result.heatmap,
    per_break: perBreak,
    range: result.range,
    ssai_configured: result.configured,
    ssai_warning: result.warning,
    platforms: result.platforms,
    platform: result.platform,
    ...(wantDiagnostic ? { diagnostic: result.diagnostic || [] } : {}),
  });
}
