// lib/asrun.js — import du rapport « as run » (what was actually played,
// exporté du playout) pour reconstituer le PASSÉ de l'EPG d'une chaîne.
//
// Cédric, 2026-10-01 : les fichiers XML d'EPG ne vont que vers le futur ;
// pour avoir plus d'historique à traiter et comparer, il exporte le
// « as run » du playout. Format réel (Spica, 01/06 → 01/10/2026) :
//   day,title,custom_id,start_time,end_time,duration (sec),cuepoints,number_of_ad_breaks
// Constats sur ce fichier réel (cf. analyse du 2026-10-01) qui dictent
// les règles ci-dessous :
//  - 53 % des lignes sont des doublons exacts (même custom_id + même début)
//  - number_of_ad_breaks vaut 0 partout : champ inutilisable, ignoré
//  - « duration (sec) » = durée du CONTENU seul ; fin − début = contenu + pub
//    inséré. On garde donc les deux : la durée réelle sert d'horaire,
//    l'écart donne le temps de pub déduit (ad_seconds)
//  - les habillages (jingles 8 s, countdowns 60 s) ne sont pas des programmes
//  - titres avec espaces en tête, et « Titre_CODE » où CODE = custom_id
//  - heures en UTC ; la colonne `day` est une date locale (non utilisée)

import { splitCsvLine } from './adload.js';

// Plancher de l'import (Cédric, 2026-10-01 : « restreint à un import
// depuis le 1er juin »). Surchargeable par l'appelant (paramètre `since`).
export const ASRUN_DEFAULT_SINCE = '2026-06-01';
// Éléments plus courts que ça = habillage (jingle, countdown…), pas un programme.
export const ASRUN_MIN_PROGRAM_SECONDS = 120;
// Un trou entre deux diffusions au-delà de ce seuil est signalé (donnée manquante).
export const ASRUN_HOLE_MINUTES = 10;

const COLS = ['title', 'custom_id', 'start_time', 'end_time'];

/** Reconnaît le format as run à son en-tête (custom_id + cuepoints + start/end). */
export function isAsRunCsv(text) {
  if (!text || !text.trim()) return false;
  const header = splitCsvLine(text.split(/\r?\n/)[0] || '').map((h) => h.trim().toLowerCase());
  return header.includes('custom_id') && header.includes('start_time') && header.includes('end_time') && header.includes('cuepoints');
}

function cleanTitle(rawTitle, customId) {
  let t = String(rawTitle || '').trim();
  const id = String(customId || '').trim();
  // Titre = code seul (ex. « 06_EE_0021 ») : on le garde tel quel.
  if (id && t === id) return t;
  // « Programme de nuit_PLA_SBR_0012 » -> « Programme de nuit »
  if (id && t.endsWith('_' + id)) t = t.slice(0, -(id.length + 1)).trim();
  // « Justice rendue_L'affaire Bletry » -> « Justice rendue – L'affaire Bletry »
  if (t.includes('_')) t = t.split('_').map((x) => x.trim()).filter(Boolean).join(' – ');
  return t || id;
}

function toIso(s) {
  const ms = Date.parse(String(s || '').trim().replace(' ', 'T'));
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/**
 * Parse + nettoie. Retourne { programs, stats, warnings } où programs suit le
 * pivot de insertPrograms ({ uid, id_scheme, title, start, end, duration_seconds, category }).
 * Pur et synchrone. options.since : date ISO (AAAA-MM-JJ) plancher.
 */
export function parseAsRunCsv(text, options = {}) {
  const since = options.since === undefined ? ASRUN_DEFAULT_SINCE : options.since;
  const warnings = [];
  const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { programs: [], stats: emptyStats(), warnings: ['Fichier vide.'] };
  const header = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const idx = (name) => header.indexOf(name);
  const missing = COLS.filter((c) => idx(c) < 0);
  if (missing.length) return { programs: [], stats: emptyStats(), warnings: ['Colonnes manquantes : ' + missing.join(', ') + '.'] };
  const iDur = header.findIndex((h) => h.startsWith('duration'));
  const iCue = idx('cuepoints');

  const stats = emptyStats();
  const seen = new Set();
  const programs = [];
  for (let i = 1; i < lines.length; i++) {
    const c = splitCsvLine(lines[i]);
    stats.rows_read++;
    const customId = (c[idx('custom_id')] || '').trim();
    const startIso = toIso(c[idx('start_time')]);
    const endIso = toIso(c[idx('end_time')]);
    if (!startIso || !endIso || endIso <= startIso) { stats.invalid++; continue; }
    const key = customId + '\u0000' + startIso;
    if (seen.has(key)) { stats.duplicates_in_file++; continue; }
    seen.add(key);
    if (since && startIso.slice(0, 10) < since) { stats.before_since++; continue; }
    const slotSeconds = Math.round((Date.parse(endIso) - Date.parse(startIso)) / 1000);
    const contentSeconds = iDur >= 0 ? parseInt(c[iDur], 10) : NaN;
    if (slotSeconds < ASRUN_MIN_PROGRAM_SECONDS && !(contentSeconds >= ASRUN_MIN_PROGRAM_SECONDS)) { stats.fillers_skipped++; continue; }
    const adSeconds = Number.isFinite(contentSeconds) && slotSeconds > contentSeconds ? slotSeconds - contentSeconds : 0;
    programs.push({
      uid: customId || null,
      // 'none' volontairement : le custom_id se répète à chaque rediffusion,
      // ce n'est PAS un identifiant d'occurrence (ne doit jamais servir de match_key).
      id_scheme: 'none',
      title: cleanTitle(c[idx('title')], customId),
      subtitle: customId || null,
      start: startIso,
      end: endIso,
      duration_seconds: slotSeconds,
      has_cuepoints: String(c[iCue] || '').trim().toLowerCase() === 'yes',
      ad_seconds: adSeconds,
    });
  }
  programs.sort((a, b) => (a.start < b.start ? -1 : 1));
  stats.kept = programs.length;
  stats.period = programs.length ? { start: programs[0].start, end: programs[programs.length - 1].end } : null;

  // Trous d'enregistrement (> ASRUN_HOLE_MINUTES) : à signaler, jamais à combler.
  const holes = [];
  for (let i = 1; i < programs.length; i++) {
    const gapMin = (Date.parse(programs[i].start) - Date.parse(programs[i - 1].end)) / 60000;
    if (gapMin > ASRUN_HOLE_MINUTES) holes.push({ from: programs[i - 1].end, to: programs[i].start, minutes: Math.round(gapMin) });
  }
  stats.holes = holes.length;
  stats.hole_minutes_total = holes.reduce((s, h) => s + h.minutes, 0);
  stats.holes_examples = holes.slice(0, 5);
  return { programs, stats, warnings };
}

function emptyStats() {
  return { rows_read: 0, invalid: 0, duplicates_in_file: 0, before_since: 0, fillers_skipped: 0, kept: 0, period: null, holes: 0, hole_minutes_total: 0, holes_examples: [] };
}

/** Phrases (FR) pour le résumé d'import affiché à l'écran. */
export function asRunSummaryWarnings(stats, extra = {}) {
  const w = [];
  if (stats.duplicates_in_file) w.push(stats.duplicates_in_file + ' doublon(s) exact(s) dans le fichier ignoré(s).');
  if (stats.before_since) w.push(stats.before_since + ' ligne(s) antérieure(s) au ' + extra.since + ' ignorée(s).');
  if (stats.fillers_skipped) w.push(stats.fillers_skipped + ' habillage(s) (jingles, countdowns < ' + ASRUN_MIN_PROGRAM_SECONDS + ' s) ignoré(s).');
  if (stats.invalid) w.push(stats.invalid + ' ligne(s) invalide(s) ignorée(s).');
  if (extra.overlap_epg) w.push(extra.overlap_epg + ' diffusion(s) ignorée(s) : une EPG réelle (XML) existe déjà à partir du ' + String(extra.earliest_epg).slice(0, 10) + ' pour cette chaîne.');
  if (extra.already_imported) w.push(extra.already_imported + ' diffusion(s) déjà importée(s) précédemment, non dupliquée(s).');
  if (stats.holes) w.push(stats.holes + ' trou(s) de plus de ' + ASRUN_HOLE_MINUTES + ' min dans l’enregistrement du playout (' + Math.round(stats.hole_minutes_total / 60) + ' h au total) — période non enregistrée, pas une absence de diffusion.');
  return w;
}
