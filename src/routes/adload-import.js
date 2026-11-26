// adload-import.js — routes d'import (CSV quotidien, horaire, coupures, as-run, import automatique), suppression et synchronisation OKAST des coupures.
// (Extrait de routes/adload.js en 1.10.87 — aucun changement de comportement.)

import { parseAdLoadCsv, parseAdLoadHourlyCsv, parseAdLoadBreaksCsv, detectAdLoadCsvFormat, filterRowsBeforeEarliestEpg } from '../lib/adload.js';
import { upsertAdLoadDaily, upsertAdLoadHourly, upsertAdLoadBreaks, deleteAdLoadBreaksInRange, deleteAllAdLoadForChannel, getEarliestEpgDate } from '../models/adload.js';
import { insertPrograms, getEarliestRealEpgStart, getAsRunStarts, getChannelLabels, ASRUN_FORMAT } from '../models/programs.js';
import { isAsRunCsv, parseAsRunCsv, asRunSummaryWarnings, ASRUN_DEFAULT_SINCE } from '../lib/asrun.js';
import { listSources } from '../models/sources.js';
import { syncChannelAdBreaks, pickOkastSource } from '../lib/okast-adbreaks.js';
import { json, requireD1, channelForbidden, explainD1SchemaError } from '../lib/http.js';
import { MAX_CSV_BYTES, DAY_MS, checkEpgCoverageWarning, resolveChannelUuidBestEffort, buildAdLoadResponsePayload } from './adload-read.js';

// Plage de remplacement d'un réimport « horaires convertis » : ±3 h autour des
// coupures du fichier, pour emporter les anciennes lignes décalées de 2 h
// (lues à tort comme UTC avant 1.9.91) sans toucher au reste.
const BREAKS_REPLACE_MARGIN_MS = 3 * 60 * 60 * 1000;

async function replaceShiftedBreaksInWindow(db, channelId, rows, warnings, timezone) {
  if (!rows.length || !timezone || timezone === 'UTC') return;
  const times = rows.map((r) => r.break_start).sort();
  const minIso = new Date(Date.parse(times[0]) - BREAKS_REPLACE_MARGIN_MS).toISOString();
  const maxIso = new Date(Date.parse(times[times.length - 1]) + BREAKS_REPLACE_MARGIN_MS).toISOString();
  try {
    const { deleted } = await deleteAdLoadBreaksInRange(db, channelId, minIso, maxIso);
    if (deleted > 0) warnings.push(`${deleted} coupure(s) déjà en base sur cette période remplacée(s) par celles du fichier (horaires corrigés en UTC).`);
  } catch { /* best effort : un échec ne bloque pas l'import lui-même */ }
}

// Min/max of `rows[*][key]`, sorted lexicographically — safe for both
// plain YYYY-MM-DD date strings and full ISO 8601 timestamps (both
// compare correctly as strings), which is all checkEpgCoverageWarning
// needs to build its [sinceIso, untilIso) window.
function dateRangeFromRows(rows, key) {
  const values = rows.map((r) => r[key]).filter(Boolean).sort();
  if (!values.length) return null;
  return { min: values[0], max: values[values.length - 1] };
}

// ---------------------------------------------------------------------
// As run (diffusé réel exporté du playout) — passé de l'EPG.
// Cédric, 2026-10-01 : les XML d'EPG ne vont que vers le futur ; l'as run
// permet de reconstituer l'historique (import depuis le 1er juin, refait
// ensuite pour d'autres chaînes). Règles : cf. lib/asrun.js. Ici :
//  - on ne comble QUE le passé d'avant la première vraie EPG (XML) de la
//    chaîne — jamais de chevauchement avec une EPG réelle existante
//  - un créneau déjà importé n'est jamais réinséré (réimport idempotent,
//    chevauchements d'exports sans doublon)
// ---------------------------------------------------------------------
const MAX_ASRUN_CSV_BYTES = 8 * 1024 * 1024;

export async function importAsRunCore(env, channelId, csv, since) {
  const effectiveSince = since === undefined || since === null || since === '' ? ASRUN_DEFAULT_SINCE : since;
  const { programs, stats, warnings: parseWarnings } = parseAsRunCsv(csv, { since: effectiveSince });
  if (!programs.length) {
    return { ok: false, error: 'Aucune diffusion exploitable dans ce fichier (après doublons, habillages et date plancher).', warnings: parseWarnings.concat(asRunSummaryWarnings(stats, { since: effectiveSince })), stats };
  }

  const earliestEpg = await getEarliestRealEpgStart(env.DB, channelId);
  let candidates = programs;
  let overlap = 0;
  if (earliestEpg) {
    candidates = programs.filter((p) => p.start < earliestEpg);
    overlap = programs.length - candidates.length;
  }
  let already = 0;
  if (candidates.length) {
    const existing = await getAsRunStarts(env.DB, channelId, candidates[0].start, candidates[candidates.length - 1].start);
    const fresh = candidates.filter((p) => !existing.has(p.start));
    already = candidates.length - fresh.length;
    candidates = fresh;
  }

  const warnings = parseWarnings.concat(asRunSummaryWarnings(stats, { since: effectiveSince, overlap_epg: overlap, earliest_epg: earliestEpg, already_imported: already }));
  if (!candidates.length) {
    return { ok: false, error: 'Rien de nouveau à importer : ' + (overlap ? 'les diffusions du fichier sont déjà couvertes par l’EPG réelle de la chaîne ou ' : '') + 'déjà importées.', warnings, stats };
  }

  const channelUuid = await resolveChannelUuidBestEffort(env, channelId);
  const labels = await getChannelLabels(env.DB, channelId);
  const checkedAt = new Date().toISOString();
  // Par lots : D1 limite le nombre de requêtes d'un batch.
  const BATCH = 400;
  try {
    for (let i = 0; i < candidates.length; i += BATCH) {
      await insertPrograms(env.DB, {
        programs: candidates.slice(i, i + BATCH),
        channelId, channelUuid,
        channelName: labels.channelName, provider: labels.provider,
        format: ASRUN_FORMAT, sourceUrl: 'asrun-import', checkedAt,
      });
    }
  } catch (e) {
    return { ok: false, status: 500, error: explainD1SchemaError(e).message, warnings, stats };
  }
  const period = { start: candidates[0].start, end: candidates[candidates.length - 1].end };
  return {
    ok: true,
    imported: candidates.length,
    warnings,
    asrun: {
      period,
      rows_read: stats.rows_read,
      duplicates_in_file: stats.duplicates_in_file,
      fillers_skipped: stats.fillers_skipped,
      before_since: stats.before_since,
      overlap_with_epg: overlap,
      already_imported: already,
      holes: stats.holes,
      hole_hours: Math.round(stats.hole_minutes_total / 60),
      since: effectiveSince,
      earliest_real_epg: earliestEpg,
    },
  };
}

export async function handleImportAdLoad(request, env, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps de requête JSON invalide.' }, 400);
  }

  const { channel_id: channelId, csv } = body || {};
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);
  if (typeof csv !== 'string' || !csv.trim()) return json({ error: 'Paramètre requis : csv (contenu du fichier, en texte).' }, 400);
  if (csv.length > MAX_CSV_BYTES) {
    return json({ error: `Fichier trop volumineux (>${MAX_CSV_BYTES / 1024 / 1024}MB) — ce n'est probablement pas le bon fichier.` }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  let { rows, warnings } = parseAdLoadCsv(csv);
  if (!rows.length) {
    return json({ error: 'Aucune ligne exploitable dans ce fichier.', warnings }, 400);
  }

  // Cédric's own observation: a row with no EPG program on roughly
  // the same date is useless — every cross-reference feature this app
  // has needs a program on the same dates to mean anything against.
  const earliestEpg = await getEarliestEpgDate(env.DB, channelId);
  const filtered = filterRowsBeforeEarliestEpg(rows, 'date', earliestEpg);
  if (filtered.skipped > 0) {
    warnings.push(`${filtered.skipped} ligne(s) antérieure(s) au premier programme EPG connu (${earliestEpg.slice(0, 10)}) ignorée(s) — aucune diffusion EPG à croiser pour ces dates.`);
  }
  rows = filtered.kept;
  if (!rows.length) {
    return json({ error: 'Toutes les lignes de ce fichier sont antérieures au premier programme EPG connu pour cette chaîne — rien à importer.', warnings }, 400);
  }

  const channelUuid = await resolveChannelUuidBestEffort(env, channelId);
  try {
    await upsertAdLoadDaily(env.DB, { channelId, channelUuid, rows });
  } catch (e) {
    return json({ error: explainD1SchemaError(e).message }, 500);
  }

  const range = dateRangeFromRows(rows, 'date');
  if (range) {
    const coverageWarning = await checkEpgCoverageWarning(env, channelId, range.min + 'T00:00:00.000Z', new Date(Date.parse(range.max + 'T00:00:00.000Z') + DAY_MS).toISOString());
    if (coverageWarning) warnings.push(coverageWarning);
  }

  // Re-read from D1 (not just the rows just parsed) so the returned
  // stats reflect the channel's FULL stored history, including any
  // earlier import — an overlapping re-import naturally merges rather
  // than the response only ever showing "just this file"'s narrower
  // window.
  const payload = await buildAdLoadResponsePayload(env, channelId);
  return json({ imported: rows.length, warnings, ...payload });
}

export async function handleImportAdLoadHourly(request, env, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps de requête JSON invalide.' }, 400);
  }

  const { channel_id: channelId, csv } = body || {};
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);
  if (typeof csv !== 'string' || !csv.trim()) return json({ error: 'Paramètre requis : csv (contenu du fichier, en texte).' }, 400);
  if (csv.length > MAX_CSV_BYTES) {
    return json({ error: `Fichier trop volumineux (>${MAX_CSV_BYTES / 1024 / 1024}MB) — ce n'est probablement pas le bon fichier.` }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  let { rows, warnings } = parseAdLoadHourlyCsv(csv);
  if (!rows.length) {
    return json({ error: 'Aucune ligne exploitable dans ce fichier.', warnings }, 400);
  }

  const earliestEpgHourly = await getEarliestEpgDate(env.DB, channelId);
  const filteredHourly = filterRowsBeforeEarliestEpg(rows, 'date', earliestEpgHourly);
  if (filteredHourly.skipped > 0) {
    warnings.push(`${filteredHourly.skipped} ligne(s) antérieure(s) au premier programme EPG connu (${earliestEpgHourly.slice(0, 10)}) ignorée(s) — aucune diffusion EPG à croiser pour ces dates.`);
  }
  rows = filteredHourly.kept;
  if (!rows.length) {
    return json({ error: 'Toutes les lignes de ce fichier sont antérieures au premier programme EPG connu pour cette chaîne — rien à importer.', warnings }, 400);
  }

  const channelUuid = await resolveChannelUuidBestEffort(env, channelId);
  try {
    await upsertAdLoadHourly(env.DB, { channelId, channelUuid, rows });
  } catch (e) {
    return json({ error: explainD1SchemaError(e).message }, 500);
  }

  const range = dateRangeFromRows(rows, 'date');
  if (range) {
    const coverageWarning = await checkEpgCoverageWarning(env, channelId, range.min + 'T00:00:00.000Z', new Date(Date.parse(range.max + 'T00:00:00.000Z') + DAY_MS).toISOString());
    if (coverageWarning) warnings.push(coverageWarning);
  }

  return json({ imported: rows.length, warnings });
}

export async function handleImportAdLoadBreaks(request, env, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps de requête JSON invalide.' }, 400);
  }

  const { channel_id: channelId, csv } = body || {};
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);
  if (typeof csv !== 'string' || !csv.trim()) return json({ error: 'Paramètre requis : csv (contenu du fichier, en texte).' }, 400);
  if (csv.length > MAX_CSV_BYTES) {
    return json({ error: `Fichier trop volumineux (>${MAX_CSV_BYTES / 1024 / 1024}MB) — ce n'est probablement pas le bon fichier.` }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  let { rows, warnings, timezone: breaksTz } = parseAdLoadBreaksCsv(csv, { timezone: body.timezone });
  if (!rows.length) {
    return json({ error: 'Aucune ligne exploitable dans ce fichier.', warnings }, 400);
  }

  const earliestEpgBreaks = await getEarliestEpgDate(env.DB, channelId);
  const filteredBreaks = filterRowsBeforeEarliestEpg(rows, 'break_start', earliestEpgBreaks);
  if (filteredBreaks.skipped > 0) {
    warnings.push(`${filteredBreaks.skipped} ligne(s) antérieure(s) au premier programme EPG connu (${earliestEpgBreaks.slice(0, 10)}) ignorée(s) — aucune diffusion EPG à croiser pour ces dates.`);
  }
  rows = filteredBreaks.kept;
  if (!rows.length) {
    return json({ error: 'Toutes les lignes de ce fichier sont antérieures au premier programme EPG connu pour cette chaîne — rien à importer.', warnings }, 400);
  }

  const channelUuid = await resolveChannelUuidBestEffort(env, channelId);
  await replaceShiftedBreaksInWindow(env.DB, channelId, rows, warnings, breaksTz);
  try {
    await upsertAdLoadBreaks(env.DB, { channelId, channelUuid, rows });
  } catch (e) {
    // The exact error Cédric hit: a fresh migration
    // (0006_ad_load_breaks.sql) shipped in code but never applied to
    // the real D1 instance, surfacing as a raw "no such table:
    // ad_load_breaks" SQLITE_ERROR here — explainD1SchemaError turns
    // that into the actionable "run this wrangler command" message
    // instead.
    return json({ error: explainD1SchemaError(e).message }, 500);
  }

  const range = dateRangeFromRows(rows, 'break_start');
  if (range) {
    const coverageWarning = await checkEpgCoverageWarning(env, channelId, range.min, new Date(Date.parse(range.max) + 1000).toISOString());
    if (coverageWarning) warnings.push(coverageWarning);
  }

  return json({ imported: rows.length, warnings });
}

export async function handleImportAsRun(request, env, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Corps de requête JSON invalide.' }, 400); }
  const { channel_id: channelId, csv, since } = body || {};
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);
  if (typeof csv !== 'string' || !csv.trim()) return json({ error: 'Paramètre requis : csv (contenu du fichier, en texte).' }, 400);
  if (csv.length > MAX_ASRUN_CSV_BYTES) return json({ error: 'Fichier trop volumineux (>' + MAX_ASRUN_CSV_BYTES / 1024 / 1024 + 'MB).' }, 400);
  if (channelForbidden(auth, channelId)) return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  if (!isAsRunCsv(csv)) return json({ error: 'Ce fichier n’est pas un rapport « as run » (colonnes attendues : custom_id, start_time, end_time, cuepoints).' }, 400);
  const r = await importAsRunCore(env, channelId, csv, since);
  if (!r.ok) return json({ error: r.error, warnings: r.warnings, asrun_stats: r.stats }, r.status || 400);
  return json({ imported: r.imported, warnings: r.warnings, detected_format: 'asrun', asrun: r.asrun });
}

export async function handleImportAdLoadAuto(request, env, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps de requête JSON invalide.' }, 400);
  }

  const { channel_id: channelId, csv } = body || {};
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);
  if (typeof csv !== 'string' || !csv.trim()) return json({ error: 'Paramètre requis : csv (contenu du fichier, en texte).' }, 400);
  if (csv.length > (isAsRunCsv(csv) ? MAX_ASRUN_CSV_BYTES : MAX_CSV_BYTES)) {
    return json({ error: `Fichier trop volumineux — ce n'est probablement pas le bon fichier.` }, 400);
  }
  if (channelForbidden(auth, channelId)) {
    return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  }

  if (isAsRunCsv(csv)) {
    const r = await importAsRunCore(env, channelId, csv, body.since);
    if (!r.ok) return json({ error: r.error, warnings: r.warnings, detected_format: 'asrun' }, r.status || 400);
    return json({ imported: r.imported, warnings: r.warnings, detected_format: 'asrun', asrun: r.asrun });
  }

  const format = detectAdLoadCsvFormat(csv);
  const channelUuid = await resolveChannelUuidBestEffort(env, channelId);
  const earliestEpgAuto = await getEarliestEpgDate(env.DB, channelId);

  if (format === 'breaks') {
    let { rows, warnings, timezone: breaksTz } = parseAdLoadBreaksCsv(csv, { timezone: body.timezone });
    if (!rows.length) return json({ error: 'Aucune ligne exploitable dans ce fichier.', warnings, detected_format: format }, 400);
    const filtered = filterRowsBeforeEarliestEpg(rows, 'break_start', earliestEpgAuto);
    if (filtered.skipped > 0) {
      warnings.push(`${filtered.skipped} ligne(s) antérieure(s) au premier programme EPG connu (${earliestEpgAuto.slice(0, 10)}) ignorée(s) — aucune diffusion EPG à croiser pour ces dates.`);
    }
    rows = filtered.kept;
    if (!rows.length) return json({ error: 'Toutes les lignes de ce fichier sont antérieures au premier programme EPG connu pour cette chaîne — rien à importer.', warnings, detected_format: format }, 400);
    await replaceShiftedBreaksInWindow(env.DB, channelId, rows, warnings, breaksTz);
    try {
      await upsertAdLoadBreaks(env.DB, { channelId, channelUuid, rows });
    } catch (e) {
      return json({ error: explainD1SchemaError(e).message }, 500);
    }
    const range = dateRangeFromRows(rows, 'break_start');
    if (range) {
      const coverageWarning = await checkEpgCoverageWarning(env, channelId, range.min, new Date(Date.parse(range.max) + 1000).toISOString());
      if (coverageWarning) warnings.push(coverageWarning);
    }
    // Re-read the FULL merged picture (daily-aggregate + breaks,
    // buildAdLoadResponsePayload) rather than just acknowledging the
    // import — the client updates the daily card, the cross-reference
    // table, and the insights straight from this response, no second
    // round trip needed, same posture the original daily-only import
    // already had.
    const payload = await buildAdLoadResponsePayload(env, channelId);
    return json({ imported: rows.length, warnings, detected_format: format, ...payload });
  }

  if (format === 'hourly') {
    let { rows, warnings } = parseAdLoadHourlyCsv(csv);
    if (!rows.length) return json({ error: 'Aucune ligne exploitable dans ce fichier.', warnings, detected_format: format }, 400);
    const filtered = filterRowsBeforeEarliestEpg(rows, 'date', earliestEpgAuto);
    if (filtered.skipped > 0) {
      warnings.push(`${filtered.skipped} ligne(s) antérieure(s) au premier programme EPG connu (${earliestEpgAuto.slice(0, 10)}) ignorée(s) — aucune diffusion EPG à croiser pour ces dates.`);
    }
    rows = filtered.kept;
    if (!rows.length) return json({ error: 'Toutes les lignes de ce fichier sont antérieures au premier programme EPG connu pour cette chaîne — rien à importer.', warnings, detected_format: format }, 400);
    try {
      await upsertAdLoadHourly(env.DB, { channelId, channelUuid, rows });
    } catch (e) {
      return json({ error: explainD1SchemaError(e).message }, 500);
    }
    const range = dateRangeFromRows(rows, 'date');
    if (range) {
      const coverageWarning = await checkEpgCoverageWarning(env, channelId, range.min + 'T00:00:00.000Z', new Date(Date.parse(range.max + 'T00:00:00.000Z') + DAY_MS).toISOString());
      if (coverageWarning) warnings.push(coverageWarning);
    }
    const payload = await buildAdLoadResponsePayload(env, channelId);
    return json({ imported: rows.length, warnings, detected_format: format, ...payload });
  }

  if (format === 'daily') {
    let { rows, warnings } = parseAdLoadCsv(csv);
    if (!rows.length) return json({ error: 'Aucune ligne exploitable dans ce fichier.', warnings, detected_format: format }, 400);
    const filtered = filterRowsBeforeEarliestEpg(rows, 'date', earliestEpgAuto);
    if (filtered.skipped > 0) {
      warnings.push(`${filtered.skipped} ligne(s) antérieure(s) au premier programme EPG connu (${earliestEpgAuto.slice(0, 10)}) ignorée(s) — aucune diffusion EPG à croiser pour ces dates.`);
    }
    rows = filtered.kept;
    if (!rows.length) return json({ error: 'Toutes les lignes de ce fichier sont antérieures au premier programme EPG connu pour cette chaîne — rien à importer.', warnings, detected_format: format }, 400);
    try {
      await upsertAdLoadDaily(env.DB, { channelId, channelUuid, rows });
    } catch (e) {
      return json({ error: explainD1SchemaError(e).message }, 500);
    }
    const range = dateRangeFromRows(rows, 'date');
    if (range) {
      const coverageWarning = await checkEpgCoverageWarning(env, channelId, range.min + 'T00:00:00.000Z', new Date(Date.parse(range.max + 'T00:00:00.000Z') + DAY_MS).toISOString());
      if (coverageWarning) warnings.push(coverageWarning);
    }
    const payload = await buildAdLoadResponsePayload(env, channelId);
    return json({ imported: rows.length, warnings, detected_format: format, ...payload });
  }

  // format === 'unknown' — none of the three recognized marker columns
  // (break_start, hour, date) were found in the header. Naming what
  // WAS found, not just "invalid file", so the actual mismatch is
  // diagnosable from the response alone.
  const firstLine = (csv.split(/\r?\n/)[0] || '').trim();
  return json(
    { error: `Format de fichier non reconnu. En-tête trouvé : "${firstLine}". Colonnes attendues : soit "date, adbreaks_number, adbreaks_global_duration_s, ..." (rapport quotidien), soit "date, break_start, break_duration_s, ..." (coupures détaillées).`, detected_format: 'unknown' },
    400
  );
}

// ---------------------------------------------------------------------
// DELETE /channel-ad-load — wipes EVERY imported Ad Load row for one
// channel, across all three tables (daily, hourly, breaks), on
// Cédric's explicit request for a "start over" button. Master-only
// and requires the client to have already gotten an explicit
// confirmation from the person — same access level and same
// confirm()-before-fetch convention as deleteSource
// (routes/sources.js, client/sources.js), the closest existing
// precedent for an irreversible delete in this app.
// ---------------------------------------------------------------------

export async function handleDeleteAdLoad(request, env, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const url = new URL(request.url);
  const channelId = url.searchParams.get('channel_id');
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);

  let deleted;
  try {
    deleted = await deleteAllAdLoadForChannel(env.DB, channelId);
  } catch (e) {
    return json({ error: explainD1SchemaError(e).message }, 500);
  }

  return json({ deleted });
}

// ---------------------------------------------------------------------
// POST /channel-ad-load-okast-sync — synchronisation à la demande des ad breaks depuis l'API OKAST
// (même chose que le cron de 04:00 UTC, pour une seule chaîne). Demande : l'identifiant FAST OKAST et la
// clé API OKAST de la chaîne (onglet Check ; à défaut, le secret OKAST_API_KEY du Worker). Voir lib/okast-adbreaks.js.
export async function handleOkastAdBreaksSync(request, env, auth) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Corps de requête JSON invalide.' }, 400); }
  const channelId = body && body.channel_id;
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);
  if (channelForbidden(auth, channelId)) return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  const source = env.EPGDOCTOR_USERS ? pickOkastSource(await listSources(env.EPGDOCTOR_USERS), channelId) : null;
  if (!source) {
    return json({ error: 'Identifiant FAST OKAST non renseigné pour cette chaîne (onglet Check, réglages de la chaîne).' }, 400);
  }
  try {
    const r = await syncChannelAdBreaks(env, source);
    return json({ synced: true, ...r });
  } catch (e) {
    if (e && e.name === 'OkastApiError') return json({ error: 'Synchro OKAST impossible : ' + e.message + (e.keyDetail ? ' \u2014 ' + e.keyDetail : '') + '.' }, 502);
    return json({ error: explainD1SchemaError(e).message }, 500);
  }
}
