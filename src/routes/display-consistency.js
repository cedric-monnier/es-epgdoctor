// GET /admin/diagnose-display-consistency — 1.10.47, LECTURE SEULE.
//
// Cédric, 2026-11-21 : sur la chaîne 1933, le 3 novembre apparaît avec 44
// programmes dans une vue d'un jour et 0 dans une vue de deux semaines
// (queryProgramsInRange : la déduplication par program_id enchaîne les
// passages rapprochés d'un contenu en boucle, puis ne garde que les lignes
// du relevé le plus récent du groupe). Avant de toucher à quoi que ce soit
// dans l'affichage (zone sensible : empilements factices de septembre,
// grilles de chaînes en boucle effacées en octobre), cette route MESURE :
// pour chaque jour, ce que montre une vue d'un jour (la timeline) face à
// ce que montrent une vue de semaine (DNA, heatmap, contenu) et une vue
// longue. Elle ne modifie aucune donnée et ne change aucun comportement.
//
// Paramètres : channel_id (ou channels=a,b,c ; sinon les `limit` chaînes les
// plus volumineuses, 8 par défaut, 12 au plus), days (14 par défaut, 30 au
// plus), end (YYYY-MM-DD exclu ; par défaut aujourd'hui UTC).
import { json, requireD1, readDb } from '../lib/http.js';
import { queryProgramsInRange, DEFAULT_OVERLAP_TOLERANCE_MS } from '../models/programs.js';

const DAY_MS = 86400000;
const WEEK_MS = 7 * DAY_MS;
const QUERY_LIMIT = 50000;
const CONCURRENCY = 6;

function mondayMs(ms) {
  const d = new Date(ms);
  const dow = (d.getUTCDay() + 6) % 7; // lundi = 0
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - dow * DAY_MS;
}

const keyOf = (p) => p.start + '|' + p.end + '|' + p.title;

/**
 * Nombre de programmes affichés qui en chevauchent un autre de façon VISIBLE (définition de l'empilement factice).
 * Les recouvrements d'au plus `toleranceMs` (10 s, la tolérance d'affichage de resolveOverlapsByRecency) ne comptent
 * pas : ce sont les 1 s que certains diffuseurs (ProdifTV) écrivent entre deux programmes consécutifs.
 */
export function countOverlaps(programs, toleranceMs = DEFAULT_OVERLAP_TOLERANCE_MS) {
  const sorted = programs.slice().sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  let maxEnd = -Infinity;
  let n = 0;
  for (const p of sorted) {
    const s = Date.parse(p.start);
    const e = Date.parse(p.end);
    if (maxEnd - s > toleranceMs) n++;
    if (e > maxEnd) maxEnd = e;
  }
  return n;
}

async function inChunks(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  }
  return out;
}

export async function diagnoseChannelConsistency(db, channelId, startMs, days) {
  const q = (a, b) => queryProgramsInRange(db, { channelId, sinceIso: new Date(a).toISOString(), untilIso: new Date(b).toISOString(), limit: QUERY_LIMIT, light: true });
  const dayStarts = [];
  for (let i = 0; i < days; i++) dayStarts.push(startMs + i * DAY_MS);
  const endMs = startMs + days * DAY_MS;

  const dayViews = await inChunks(dayStarts, CONCURRENCY, (d) => q(d, d + DAY_MS));
  const weekStarts = [...new Set(dayStarts.map(mondayMs))];
  const weekViews = new Map(await inChunks(weekStarts, CONCURRENCY, async (w) => [w, await q(w, w + WEEK_MS)]));
  const longView = await q(startMs, endMs);

  const total = { day_programs: 0, lost_in_week: 0, extra_in_week: 0, lost_in_long: 0, extra_in_long: 0, overlaps_day_views: 0, overlaps_week_views: 0, overlaps_long_view: countOverlaps(longView) };
  const perDay = [];
  const lostSamples = [];
  dayStarts.forEach((d, i) => {
    const dayEnd = d + DAY_MS;
    const dayProgs = dayViews[i];
    const week = weekViews.get(mondayMs(d)).filter((p) => Date.parse(p.start) < dayEnd && Date.parse(p.end) > d);
    const long = longView.filter((p) => Date.parse(p.start) < dayEnd && Date.parse(p.end) > d);
    const dayKeys = new Set(dayProgs.map(keyOf));
    const weekKeys = new Set(week.map(keyOf));
    const longKeys = new Set(long.map(keyOf));
    const lostWeek = dayProgs.filter((p) => !weekKeys.has(keyOf(p)));
    const extraWeek = week.filter((p) => !dayKeys.has(keyOf(p)));
    const lostLong = dayProgs.filter((p) => !longKeys.has(keyOf(p)));
    const extraLong = long.filter((p) => !dayKeys.has(keyOf(p)));
    total.day_programs += dayProgs.length;
    total.lost_in_week += lostWeek.length;
    total.extra_in_week += extraWeek.length;
    total.lost_in_long += lostLong.length;
    total.extra_in_long += extraLong.length;
    total.overlaps_day_views += countOverlaps(dayProgs);
    total.overlaps_week_views += countOverlaps(week);
    if (lostWeek.length || extraWeek.length || lostLong.length || extraLong.length) {
      perDay.push({
        date: new Date(d).toISOString().slice(0, 10),
        day_view: dayProgs.length, week_view: week.length, long_view: long.length,
        lost_in_week: lostWeek.length, extra_in_week: extraWeek.length,
        lost_in_long: lostLong.length, extra_in_long: extraLong.length,
      });
      if (lostSamples.length < 5) for (const p of lostLong.slice(0, 5 - lostSamples.length)) lostSamples.push({ start: p.start, end: p.end, title: p.title });
    }
  });
  const consistent = total.lost_in_week + total.extra_in_week + total.lost_in_long + total.extra_in_long === 0;
  return { channel_id: channelId, consistent, ...total, days_with_difference: perDay.length, worst_days: perDay.sort((a, b) => (b.lost_in_long + b.lost_in_week) - (a.lost_in_long + a.lost_in_week)).slice(0, 5), lost_samples: lostSamples };
}

export async function handleDiagnoseDisplayConsistency(request, env, url) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;
  const days = Math.min(Math.max(parseInt(url.searchParams.get('days'), 10) || 14, 1), 30);
  const endParam = url.searchParams.get('end');
  const endMs = endParam && !Number.isNaN(Date.parse(endParam)) ? Date.parse(endParam.slice(0, 10) + 'T00:00:00Z') : Math.floor(Date.now() / DAY_MS) * DAY_MS;
  const startMs = endMs - days * DAY_MS;
  const db = readDb(env, request);

  let channels = [];
  const one = url.searchParams.get('channel_id');
  const many = url.searchParams.get('channels');
  try {
    if (one) channels = [one];
    else if (many) channels = many.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 12);
    else {
      const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit'), 10) || 8, 1), 12);
      const { results } = await db
        .prepare('SELECT channel_id, COUNT(*) AS n FROM programs WHERE start_at >= ? AND start_at < ? GROUP BY channel_id ORDER BY n DESC LIMIT ?')
        .bind(new Date(startMs).toISOString(), new Date(endMs).toISOString(), limit)
        .all();
      channels = (results || []).map((r) => r.channel_id);
    }
    const out = [];
    for (const ch of channels) out.push(await diagnoseChannelConsistency(db, ch, startMs, days));
    return json({
      period: { from: new Date(startMs).toISOString().slice(0, 10), to_exclusive: new Date(endMs).toISOString().slice(0, 10), days },
      read_only: true,
      legend: 'day_view = ce que montre la timeline d\'un jour ; week_view = même jour extrait d\'une vue de semaine (lundi-dimanche) ; long_view = extrait d\'une vue sur toute la période. lost_* = programmes de la vue jour absents de la vue large ; extra_* = présents seulement dans la vue large. overlaps_* = programmes affichés qui en chevauchent un autre (empilement factice) : doit rester à 0.',
      channels: out,
    });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}
