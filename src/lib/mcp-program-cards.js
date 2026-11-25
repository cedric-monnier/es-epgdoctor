// lib/mcp-program-cards.js — 1.10.52 : cartes de programmes affichées directement dans la conversation (MCP Apps).
//
// Même mécanique que `show_product_cards` d'es-shoppable (v1.7.0) : l'outil `show_program_cards` déclare
// `_meta.ui.resourceUri = ui://epgdoctor/program-cards` ; les clients compatibles MCP Apps (Claude, ChatGPT, VS Code…)
// affichent cette page dans un cadre isolé et lui poussent le résultat de l'outil (protocole postMessage, sans SDK).
// Le modèle ne lit que le court résumé (`content` / `structuredContent`) ; les données complètes des cartes
// (description, image…) voyagent dans `_meta["es-epgdoctor/cards"]`, réservé à la vue.
//
// Les titres et descriptions viennent de flux EPG tiers : la vue ne les insère JAMAIS en HTML, uniquement via
// textContent / setAttribute (pas d'innerHTML sur des données). Les images ne sont chargées que si l'URL est en https.
//
// Règle d'édition du script : chaînes simples seulement (pas de backquote ni de ${...}), il vit dans un gabarit.

export const PROGRAM_CARDS_URI = 'ui://epgdoctor/program-cards';
export const MCP_APP_MIME = 'text/html;profile=mcp-app';
export const CARDS_META_KEY = 'es-epgdoctor/cards';

// Le cadre de la conversation bloque les images de domaines inconnus (CSP) : ici les hébergeurs d'images observés dans
// la base (relevés du 18-21/11/2026). Une image d'un autre domaine est simplement remplacée par un espace réservé.
export const IMAGE_DOMAINS = [
  'https://d1lvk5a9p6ko2q.cloudfront.net',
  'https://d31l2nn7dlh4li.cloudfront.net',
  'https://d3tckmvn7bpt4d.cloudfront.net',
  'https://dsa26zl2umi5a.cloudfront.net',
  'https://captacenter.fr',
  'https://serveur-canal32.fr',
  'https://production.content.okast.tv',
  'https://app.moselle.tv',
  'https://lovetvnews.demo.amagi.tv',
  'https://public-vod-tvmonaco.s3.amazonaws.com',
  'https://cdn-images.watch4.com',
  'https://epg.matele.tv',
];
// Notre propre domaine est autorisé pour le relais d'images (/img, lib/image-proxy.js).
export const PROGRAM_CARDS_CSP = { resourceDomains: ['https://fonts.googleapis.com', 'https://fonts.gstatic.com', 'https://epg.europaspecials.eu', ...IMAGE_DOMAINS] };

export const DEFAULT_TZ = 'Europe/Paris';
export const MAX_CARDS = 6;
const DESCRIPTION_MAX = 600;
const MODEL_DESCRIPTION_MAX = 0; // le modèle n'a pas besoin des descriptions (elles restent dans la vue)

export function validTz(tz) {
  if (!tz || typeof tz !== 'string') return DEFAULT_TZ;
  try { new Intl.DateTimeFormat('fr-FR', { timeZone: tz }); return tz; } catch { return DEFAULT_TZ; }
}

export function fmtHM(ms, tz) {
  return new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz }).format(new Date(ms));
}

/**
 * Choisit les programmes à montrer : celui à l'antenne à `atMs` (ou, à défaut, le prochain), puis les suivants.
 * `programs` : sortie de queryProgramsInRange (déjà dédoublonnée, sans chevauchement affiché).
 */
export function pickPrograms(programs, atMs, count) {
  const list = (programs || [])
    .filter((p) => p && p.start && p.end && !Number.isNaN(Date.parse(p.start)) && !Number.isNaN(Date.parse(p.end)))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const idx = list.findIndex((p) => Date.parse(p.end) > atMs);
  if (idx < 0) return [];
  const n = Math.max(1, Math.min(MAX_CARDS, Math.floor(count) || 3));
  return list.slice(idx, idx + n).map((p) => {
    const s = Date.parse(p.start);
    const e = Date.parse(p.end);
    return { program: p, status: s <= atMs && atMs < e ? 'on_air' : 'next' };
  });
}

function cleanText(v, max) {
  if (v == null) return null;
  const t = String(v).replace(/\s+/g, ' ').trim();
  if (!t) return null;
  return max && t.length > max ? t.slice(0, max - 1) + '…' : t;
}

// 1.10.81 : http:// accepté ici ; le relais /img (lib/image-proxy.js) le sert en https, sinon la vue l'écarte.
function httpsOrNull(u) {
  return typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null;
}

/** Construit le résultat MCP complet (texte + structuredContent pour le modèle, données de cartes dans _meta pour la vue). */
export function buildProgramCardsResult({ channelId, channelName, logoUrl, programs, atMs, count, tz, lang }) {
  const tzExplicit = !!tz;
  const zone = validTz(tz);
  const language = lang === 'en' ? 'en' : 'fr';
  const picked = pickPrograms(programs, atMs, count);

  const cards = picked.map(({ program: p, status }) => {
    const s = Date.parse(p.start);
    const e = Date.parse(p.end);
    return {
      status,
      title: cleanText(p.title, 200) || '',
      subtitle: cleanText(p.subtitle, 300),
      description: cleanText(p.description, DESCRIPTION_MAX),
      start: new Date(s).toISOString(),
      end: new Date(e).toISOString(),
      duration_min: Math.max(1, Math.round((e - s) / 60000)),
      categories: Array.isArray(p.category) ? p.category.filter((c) => typeof c === 'string' && c).slice(0, 4) : [],
      language: cleanText(p.language, 20),
      image_url: httpsOrNull(p.image_url),
      has_error: p.has_error === true,
    };
  });

  const summary = {
    channel: { id: channelId, name: channelName || channelId },
    at: new Date(atMs).toISOString(),
    timezone: zone,
    timezone_source: tzExplicit ? 'explicit' : 'default',
    shown: cards.length,
    programs: cards.map((c) => ({
      status: c.status,
      title: c.title,
      ...(c.subtitle ? { subtitle: c.subtitle } : {}),
      local_time: fmtHM(Date.parse(c.start), zone) + '–' + fmtHM(Date.parse(c.end), zone),
      start: c.start,
      end: c.end,
      duration_min: c.duration_min,
      ...(c.categories.length ? { categories: c.categories } : {}),
      ...(c.has_error ? { epg_error: true } : {}),
      ...(MODEL_DESCRIPTION_MAX ? { description: cleanText(c.description, MODEL_DESCRIPTION_MAX) } : {}),
    })),
    note: cards.length === 0
      ? 'Aucun programme trouvé à cette heure pour cette chaîne.'
      : 'Les cartes sont affichées à l’utilisateur par le client ; ne pas les recopier sous forme de liste.',
  };

  return {
    content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
    structuredContent: summary,
    _meta: { [CARDS_META_KEY]: { channel: { id: channelId, name: channelName || channelId, logo_url: httpsOrNull(logoUrl) }, at: summary.at, timezone: zone, timezone_source: summary.timezone_source, lang: language, cards } },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 1.10.53 — niveau C : mini-frise (bande horizontale de 4 h, comme la frise de l'app) + carte de détail au clic.
// ---------------------------------------------------------------------------------------------------------------
export const TIMELINE_WINDOW_MS = 4 * 60 * 60 * 1000;
export const TIMELINE_MAX_PROGRAMS = 80;
const TIMELINE_DESCRIPTION_MAX = 300;
const TIMELINE_MODEL_ROWS = 40;

/**
 * Début de la fenêtre de 4 h de la frise (1.10.53, demande de Cédric) : le début du programme en cours à `atMs` ;
 * s'il n'y en a pas (trou de grille), le début du prochain ; sinon `atMs` lui-même.
 */
export function timelineWindowStart(programs, atMs) {
  const list = (programs || [])
    .filter((p) => p && p.start && p.end && !Number.isNaN(Date.parse(p.start)) && !Number.isNaN(Date.parse(p.end)))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const onAir = list.find((p) => Date.parse(p.start) <= atMs && atMs < Date.parse(p.end));
  if (onAir) return Date.parse(onAir.start);
  const next = list.find((p) => Date.parse(p.start) > atMs);
  return next ? Date.parse(next.start) : atMs;
}

/** Programmes qui touchent la fenêtre [startMs, startMs + 4 h), triés, bornés à TIMELINE_MAX_PROGRAMS. */
export function pickWindowPrograms(programs, startMs) {
  const endMs = startMs + TIMELINE_WINDOW_MS;
  return (programs || [])
    .filter((p) => p && p.start && p.end && !Number.isNaN(Date.parse(p.start)) && !Number.isNaN(Date.parse(p.end)))
    .filter((p) => Date.parse(p.end) > startMs && Date.parse(p.start) < endMs)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .slice(0, TIMELINE_MAX_PROGRAMS);
}

export const TIMELINE_MAX_BREAKS = 200;

/** Coupures pub (lignes ad_load_breaks) qui touchent [startMs, endMs) : { start (ISO), duration_s }, triées, bornées. */
export function pickWindowBreaks(breaks, startMs, endMs) {
  return (breaks || [])
    .map((b) => ({ ms: Date.parse(b && b.break_start), dur: Number(b && b.break_duration_s) }))
    .filter((b) => Number.isFinite(b.ms))
    .map((b) => ({ ms: b.ms, dur: Number.isFinite(b.dur) && b.dur > 0 ? b.dur : 0 }))
    .filter((b) => b.ms + b.dur * 1000 > startMs && b.ms < endMs)
    .sort((a, b) => a.ms - b.ms)
    .slice(0, TIMELINE_MAX_BREAKS)
    .map((b) => ({ start: new Date(b.ms).toISOString(), duration_s: Math.round(b.dur * 10) / 10 }));
}

/** Résultat MCP complet de la mini-frise (même mécanique que buildProgramCardsResult). */
export function buildProgramTimelineResult({ channelId, channelName, logoUrl, programs, atMs, tz, lang, breaks }) {
  const tzExplicit = !!tz;
  const zone = validTz(tz);
  const language = lang === 'en' ? 'en' : 'fr';
  const startMs = timelineWindowStart(programs, atMs);
  const endMs = startMs + TIMELINE_WINDOW_MS;
  const picked = pickWindowPrograms(programs, startMs);
  const adBreaks = pickWindowBreaks(breaks, startMs, endMs);

  const cards = picked.map((p) => {
    const s = Date.parse(p.start);
    const e = Date.parse(p.end);
    const status = s <= atMs && atMs < e ? 'on_air' : e <= atMs ? 'past' : 'next';
    return {
      status,
      title: cleanText(p.title, 200) || '',
      subtitle: cleanText(p.subtitle, 300),
      description: cleanText(p.description, TIMELINE_DESCRIPTION_MAX),
      start: new Date(s).toISOString(),
      end: new Date(e).toISOString(),
      duration_min: Math.max(1, Math.round((e - s) / 60000)),
      categories: Array.isArray(p.category) ? p.category.filter((c) => typeof c === 'string' && c).slice(0, 4) : [],
      language: cleanText(p.language, 20),
      image_url: httpsOrNull(p.image_url),
      has_error: p.has_error === true,
    };
  });
  const selected = Math.max(0, cards.findIndex((c) => c.status === 'on_air'));

  const summary = {
    channel: { id: channelId, name: channelName || channelId },
    layout: 'timeline',
    at: new Date(atMs).toISOString(),
    window: { start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString() },
    timezone: zone,
    timezone_source: tzExplicit ? 'explicit' : 'default',
    shown: cards.length,
    ad_breaks: { count: adBreaks.length, total_s: Math.round(adBreaks.reduce((a, b) => a + b.duration_s, 0)), note: 'Détail heure par heure : outil get_channel_ad_breaks.' },
    programs: cards.slice(0, TIMELINE_MODEL_ROWS).map((c) => ({
      status: c.status,
      title: c.title,
      local_time: fmtHM(Date.parse(c.start), zone) + '–' + fmtHM(Date.parse(c.end), zone),
      duration_min: c.duration_min,
      ...(c.has_error ? { epg_error: true } : {}),
    })),
    ...(cards.length > TIMELINE_MODEL_ROWS ? { truncated_for_model: cards.length - TIMELINE_MODEL_ROWS } : {}),
    note: cards.length === 0
      ? 'Aucun programme dans cette fenêtre de 4 h pour cette chaîne.'
      : 'La frise est affichée à l’utilisateur par le client (un clic sur un programme ouvre sa carte) ; ne pas la recopier sous forme de liste.',
  };

  return {
    content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
    structuredContent: summary,
    _meta: {
      [CARDS_META_KEY]: {
        layout: 'timeline',
        channel: { id: channelId, name: channelName || channelId, logo_url: httpsOrNull(logoUrl) },
        at: summary.at,
        window: summary.window,
        timezone: zone,
        timezone_source: summary.timezone_source,
        lang: language,
        selected,
        cards,
        breaks: adBreaks,
      },
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 1.10.71 — carte « Rotation » d'une chaîne (même vue ui:// que les cartes programmes) : taux de rediffusion,
// intervalle médian, titres qui reviennent le plus vite et titres les plus rediffusés, avec visuels.
// ---------------------------------------------------------------------------------------------------------------
export function buildChannelRotationResult({ channelId, channelName, logoUrl, dna, sinceIso, untilIso, tz, lang }) {
  const zone = validTz(tz);
  const language = lang === 'en' ? 'en' : 'fr';
  const tile = (x, extra) => ({
    title: cleanText(x.title, 200) || '',
    image_url: httpsOrNull(x.image_url),
    categories: Array.isArray(x.category) ? x.category.filter((c) => typeof c === 'string' && c).slice(0, 3) : [],
    duration_min: x.duration_minutes ?? null,
    count: x.count || 0,
    ...extra,
  });
  const stats = dna ? {
    program_count: dna.program_count,
    unique_title_count: dna.unique_title_count,
    repetition_rate_pct: dna.repetition_rate_pct,
    repeat_airtime_pct: dna.repeat_airtime_pct,
    median_reair_interval_hours: dna.median_reair_interval_hours ?? null,
    reairs_within_24h_pct: dna.reairs_within_24h_pct ?? null,
    airings_per_asset: dna.airings_per_asset ?? null,
    is_short_sample: !!dna.is_short_sample,
    sample_span_hours: dna.sample_span_hours ?? null,
  } : null;
  const fastest = dna ? (dna.rotation_leaders || []).map((x) => tile(x, { median_interval_hours: x.median_interval_hours })) : [];
  const mostRepeated = dna ? (dna.most_repeated || []).map((x) => tile(x, {})) : [];
  const summary = {
    channel: { id: channelId, name: channelName || channelId },
    layout: 'rotation',
    window: { since: sinceIso, until: untilIso },
    stats,
    fastest_rotation: fastest.map((c) => ({ title: c.title, airings: c.count, median_interval_hours: c.median_interval_hours, duration_min: c.duration_min })),
    most_repeated: mostRepeated.map((c) => ({ title: c.title, airings: c.count, duration_min: c.duration_min })),
    note: dna
      ? 'La carte Rotation est affichée à l’utilisateur par le client ; ne pas la recopier sous forme de liste ou de tableau.'
      : 'Aucun programme sur cette période pour cette chaîne.',
  };
  return {
    content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
    structuredContent: summary,
    _meta: { [CARDS_META_KEY]: { layout: 'rotation', channel: { id: channelId, name: channelName || channelId, logo_url: httpsOrNull(logoUrl) }, at: new Date().toISOString(), window: { start: sinceIso, end: untilIso }, timezone: zone, timezone_source: tz ? 'explicit' : 'default', lang: language, stats, fastest, most_repeated: mostRepeated, cards: [{}] } },
  };
}

// 1.10.72 — carte « Format & rythme » d'une chaîne : durée médiane / moyenne, répartition des durées, formats extrêmes.
export function buildChannelFormatResult({ channelId, channelName, logoUrl, dna, sinceIso, untilIso, tz, lang }) {
  const zone = validTz(tz);
  const language = lang === 'en' ? 'en' : 'fr';
  const tile = (x) => ({
    title: cleanText(x.title, 200) || '',
    image_url: httpsOrNull(x.image_url),
    categories: Array.isArray(x.category) ? x.category.filter((c) => typeof c === 'string' && c).slice(0, 3) : [],
    duration_min: x.duration_minutes ?? null,
    count: x.count || 0,
  });
  const histSource = dna ? ((dna.duration_histogram && dna.duration_histogram.length > 1) ? dna.duration_histogram : dna.duration_profile) : [];
  const histogram = (histSource || []).map((b) => ({ label: String(b.label), count: b.count, pct: b.pct }));
  const stats = dna ? {
    program_count: dna.program_count,
    median_duration_minutes: dna.median_duration_minutes ?? null,
    mean_duration_minutes: dna.mean_duration_minutes ?? null,
    total_minutes: dna.total_minutes ?? null,
  } : null;
  const shortest = dna && dna.format_extremes ? dna.format_extremes.shortest.map(tile) : [];
  const longest = dna && dna.format_extremes ? dna.format_extremes.longest.map(tile) : [];
  const summary = {
    channel: { id: channelId, name: channelName || channelId },
    layout: 'format',
    window: { since: sinceIso, until: untilIso },
    stats,
    histogram,
    shortest: shortest.map((c) => ({ title: c.title, duration_min: c.duration_min })),
    longest: longest.map((c) => ({ title: c.title, duration_min: c.duration_min })),
    note: dna
      ? 'La carte Format & rythme est affichée à l’utilisateur par le client ; ne pas la recopier sous forme de liste ou de tableau.'
      : 'Aucun programme sur cette période pour cette chaîne.',
  };
  return {
    content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
    structuredContent: summary,
    _meta: { [CARDS_META_KEY]: { layout: 'format', channel: { id: channelId, name: channelName || channelId, logo_url: httpsOrNull(logoUrl) }, at: new Date().toISOString(), window: { start: sinceIso, end: untilIso }, timezone: zone, timezone_source: tz ? 'explicit' : 'default', lang: language, stats, histogram, shortest, longest, cards: [{}] } },
  };
}

// 1.10.73 — carte « Daypart DNA » d'une chaîne : ce qui passe réellement dans chaque tranche (nuit / matin / après-midi / soirée).
const DAYPART_FR = { nuit: 'Nuit (0h–6h)', matin: 'Matin (6h–12h)', apres_midi: 'Après-midi (12h–18h)', soiree: 'Soirée (18h–24h)' };
const DAYPART_EN = { nuit: 'Night (0–6h)', matin: 'Morning (6–12h)', apres_midi: 'Afternoon (12–18h)', soiree: 'Evening (18–24h)' };
export function buildChannelDaypartResult({ channelId, channelName, logoUrl, dna, sinceIso, untilIso, tz, lang }) {
  const zone = validTz(tz);
  const language = lang === 'en' ? 'en' : 'fr';
  const labels = language === 'en' ? DAYPART_EN : DAYPART_FR;
  const tile = (x) => ({
    title: cleanText(x.title, 200) || '',
    image_url: httpsOrNull(x.image_url),
    categories: Array.isArray(x.category) ? x.category.filter((c) => typeof c === 'string' && c).slice(0, 3) : [],
    duration_min: x.duration_minutes ?? null,
    minutes: x.minutes || 0,
  });
  const dayparts = dna && dna.daypart_dna ? dna.daypart_dna.map((d) => ({
    key: d.key,
    label: labels[d.key] || d.label,
    program_count: d.program_count,
    minutes: d.minutes,
    pct_of_total: d.pct_of_total,
    median_duration_minutes: d.median_duration_minutes ?? null,
    unique_title_count: d.unique_title_count,
    top5_airtime_pct: d.top5_airtime_pct,
    top_category: d.top_category ? { name: cleanText(d.top_category.name, 80), pct: d.top_category.pct } : null,
    top_titles: (d.top_titles || []).map(tile),
  })) : [];
  const hasData = dayparts.some((d) => d.program_count > 0);
  const summary = {
    channel: { id: channelId, name: channelName || channelId },
    layout: 'daypart',
    window: { since: sinceIso, until: untilIso },
    dayparts: hasData ? dayparts.map((d) => ({ slot: d.label, airtime_pct: d.pct_of_total, programs: d.program_count, median_duration_min: d.median_duration_minutes, unique_titles: d.unique_title_count, top5_airtime_pct: d.top5_airtime_pct, top_category: d.top_category, top_titles: d.top_titles.map((t) => t.title) })) : [],
    note: hasData
      ? 'La carte Daypart DNA est affichée à l’utilisateur par le client ; ne pas la recopier sous forme de liste ou de tableau. Tranches horaires calculées en UTC.'
      : 'Aucun programme sur cette période pour cette chaîne.',
  };
  return {
    content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
    structuredContent: summary,
    _meta: { [CARDS_META_KEY]: { layout: 'daypart', channel: { id: channelId, name: channelName || channelId, logo_url: httpsOrNull(logoUrl) }, at: new Date().toISOString(), window: { start: sinceIso, end: untilIso }, timezone: zone, timezone_source: tz ? 'explicit' : 'default', lang: language, dayparts: hasData ? dayparts : [], cards: [{}] } },
  };
}

export const PROGRAM_CARDS_HTML = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>EPG Doctor — programmes</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Fraunces:wght@600&family=Outfit:wght@400;600;700&family=EB+Garamond:ital@1&display=swap" rel="stylesheet">
<style>
:root { color-scheme: light dark; --navy:#00114A; --gold:#FFCC00; --bg:#ffffff; --surface:#f6f7fb; --text:#00114A; --muted:#5b6270; --line:#e7e9f2; --red:#c0392b; --green:#2ea043; --accent:#00114A; }
@media (prefers-color-scheme: dark) { :root { --bg:#0d1420; --surface:#17202f; --text:#eef1fa; --muted:#8b93a8; --line:#2a3548; --red:#ff6b5e; --green:#3ecf6a; --accent:#FFCC00; } }
html, body { margin:0; background:var(--bg); color:var(--text); font-family:"Outfit", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
.msg { margin:0; padding:18px 20px; color:var(--muted); font-size:14px; }
.head { display:flex; align-items:center; gap:10px; padding:12px 14px 4px; }
.head img { width:28px; height:28px; object-fit:contain; border-radius:4px; background:var(--surface); }
.head .ch { font-weight:700; font-size:14px; }
.head .when { font-family:"EB Garamond", serif; font-style:italic; font-size:13px; color:var(--muted); margin-left:auto; text-align:right; }
.list { display:flex; flex-direction:column; gap:10px; padding:8px 14px 14px; }
.card { display:flex; gap:12px; background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:10px; position:relative; overflow:hidden; }
.card.err { border-bottom:3px solid var(--red); }
.card.now { border-color:var(--accent); }
.pic { flex:0 0 150px; width:150px; aspect-ratio:16/9; border-radius:6px; background:var(--line); object-fit:cover; align-self:flex-start; }
.pic.empty { display:block; }
.body { min-width:0; flex:1; display:flex; flex-direction:column; gap:3px; }
.badge { align-self:flex-start; font-size:10.5px; font-weight:700; letter-spacing:.06em; text-transform:uppercase; padding:2px 8px; border-radius:10px; background:var(--line); color:var(--muted); }
.card.now .badge { background:var(--gold); color:var(--navy); }
.title { font-family:"Fraunces", Georgia, serif; font-weight:600; font-size:16px; line-height:1.25; margin:2px 0 0; overflow-wrap:anywhere; }
.sub { font-size:13px; color:var(--muted); line-height:1.35; overflow-wrap:anywhere; }
.meta { font-size:12.5px; color:var(--muted); }
.meta b { color:var(--text); font-weight:600; }
.desc { font-size:13px; line-height:1.45; margin-top:2px; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; overflow-wrap:anywhere; }
.bar { height:4px; background:var(--line); border-radius:2px; margin-top:6px; overflow:hidden; }
.bar i { display:block; height:100%; background:var(--gold); }
.errtag { color:var(--red); font-size:12px; font-weight:600; }
@media (max-width: 460px) { .card { flex-direction:column; } .pic { width:100%; flex-basis:auto; } }
.tl { padding:6px 14px 4px; }
.ruler { position:relative; height:18px; font-size:10.5px; color:var(--muted); }
.tick { position:absolute; top:0; bottom:0; border-left:1px solid var(--line); padding-left:3px; }
.track { position:relative; height:56px; background:var(--surface); border:1px solid var(--line); border-radius:6px; overflow:hidden; }
.blk { position:absolute; top:0; bottom:0; display:flex; align-items:center; gap:5px; padding:3px 5px; overflow:hidden; box-sizing:border-box; border:1px solid var(--muted); border-radius:3px; background:var(--surface); cursor:pointer; font:inherit; color:inherit; text-align:left; }
.blk:hover { background:var(--line); border-color:var(--accent); z-index:2; }
.blk.sel { border:2px solid var(--gold); background:var(--line); z-index:3; }
.blk.past { opacity:.62; }
.blk.err { border-bottom:3px solid var(--red); }
.blk img, .blk .ph { width:34px; height:19px; object-fit:cover; border-radius:3px; flex-shrink:0; background:var(--line); }
.blk .bt { font-size:10.5px; line-height:1.2; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.blk.narrow { padding:0; gap:0; border-width:0 1px; background:var(--muted); }
.blk.narrow img, .blk.narrow .ph, .blk.narrow .bt { display:none; }
.blk.narrow.sel { border-width:0 2px; background:var(--gold); }
.nowline { position:absolute; top:0; bottom:0; width:2px; margin-left:-1px; background:var(--red); z-index:4; pointer-events:none; }
.adrow { position:relative; height:10px; margin-top:3px; }
.adbrk { position:absolute; top:1px; height:6px; min-width:3px; border-radius:2px; background:var(--red); opacity:.85; }
.adlegend { font-size:10.5px; color:var(--muted); margin-top:3px; }
.detail { padding:8px 14px 14px; }
.rot-top { display:flex; align-items:center; gap:18px; flex-wrap:wrap; padding:8px 14px 4px; }
.rot-kpis { flex:1; min-width:180px; display:flex; flex-direction:column; gap:6px; font-size:13px; }
.rot-kpis div { display:flex; justify-content:space-between; gap:10px; }
.rot-kpis span { color:var(--muted); }
.rot-note { margin:4px 14px 0; font-size:12px; color:var(--muted); }
.rot-h { font-size:11.5px; font-weight:700; letter-spacing:.05em; text-transform:uppercase; color:var(--muted); padding:10px 14px 0; }
.rot-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(150px,1fr)); gap:10px; padding:8px 14px 14px; }
.rot-tile { min-width:0; }
.rot-img { position:relative; aspect-ratio:16/9; border-radius:8px; overflow:hidden; background:var(--line); }
.rot-img img { width:100%; height:100%; object-fit:cover; display:block; }
.rot-badge { position:absolute; left:6px; bottom:6px; background:rgba(0,0,0,.74); color:#fff; font-size:11px; font-weight:700; padding:2px 7px; border-radius:10px; }
.rot-t { font-family:"Fraunces", Georgia, serif; font-weight:600; font-size:13.5px; line-height:1.25; margin-top:6px; overflow-wrap:anywhere; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
.fmt-row { display:grid; grid-template-columns:110px 1fr 90px; align-items:center; gap:8px; font-size:12.5px; padding:2px 14px; }
.fmt-track { height:8px; background:var(--line); border-radius:4px; overflow:hidden; }
.fmt-track i { display:block; height:100%; background:var(--accent); }
.fmt-val { color:var(--muted); text-align:right; }
.dp-block { padding:8px 14px 4px; }
.dp-head { display:flex; align-items:baseline; justify-content:space-between; gap:10px; }
.dp-name { font-weight:700; font-size:14px; }
.dp-pct { font-size:12.5px; color:var(--muted); }
.dp-bar { height:6px; background:var(--line); border-radius:3px; overflow:hidden; margin:5px 0 6px; }
.dp-bar i { display:block; height:100%; background:var(--accent); }
.dp-stats { font-size:12.5px; color:var(--muted); display:flex; flex-wrap:wrap; gap:4px 14px; }
.dp-stats b { color:var(--text); font-weight:600; }
.dp-block .rot-grid { padding:8px 0 6px; grid-template-columns:repeat(auto-fill,minmax(130px,1fr)); }
.rot-m { font-size:12px; color:var(--muted); margin-top:2px; }
</style>
</head>
<body>
<div id="root"><p class="msg">Chargement…</p></div>
<script>
"use strict";
(function () {
  var PROTOCOL = "2026-01-26";
  var META_KEY = "es-epgdoctor/cards";
  var root = document.getElementById("root");
  var nextId = 1;
  var pending = {};
  var LABELS = {
    fr: { loading: "Chargement…", none: "Aucun programme à afficher.", fail: "Les programmes n'ont pas pu être chargés.", cancelled: "Annulé.", on_air: "À l'antenne", next: "Ensuite", past: "Terminé", min: "min", err: "Erreur EPG signalée", unknown: "Titre inconnu", ad: "Pub", r_rediff: "rediffusion", r_progs: "Programmes", r_unique: "Titres uniques", r_interval: "Intervalle médian de rotation", r_24h: "Reviennent en moins de 24 h", r_fastest: "Reviennent le plus vite à l'antenne", r_most: "Les plus rediffusés", r_airings: "diffusions", r_short: "Échantillon court : les chiffres de rotation sont à prendre avec prudence.", r_none: "Aucun programme sur cette période.", f_median: "Durée médiane", f_mean: "Durée moyenne", f_total: "Total programmé", f_dist: "Répartition des durées", f_short: "Formats les plus courts", f_long: "Formats les plus longs", f_progs: "prog.", d_airtime: "de l'antenne", d_median: "Durée typique", d_titles: "Titres uniques", d_conc: "Top 5 = ", d_cat: "Thème dominant", d_empty: "Aucun programme dans cette tranche.", d_utc: "Tranches horaires calculées en UTC (comme l'onglet ADN de l'app)." },
    en: { loading: "Loading…", none: "No programme to show.", fail: "The programmes could not be loaded.", cancelled: "Cancelled.", on_air: "On air", next: "Next", past: "Ended", min: "min", err: "EPG error flagged", unknown: "Untitled", ad: "Ads", r_rediff: "repeats", r_progs: "Programmes", r_unique: "Unique titles", r_interval: "Median rotation interval", r_24h: "Come back within 24 h", r_fastest: "Come back on air the fastest", r_most: "Most repeated", r_airings: "airings", r_short: "Short sample: rotation figures should be read with caution.", r_none: "No programme in this period.", f_median: "Median duration", f_mean: "Mean duration", f_total: "Total scheduled", f_dist: "Duration distribution", f_short: "Shortest formats", f_long: "Longest formats", f_progs: "progs", d_airtime: "of airtime", d_median: "Typical length", d_titles: "Unique titles", d_conc: "Top 5 = ", d_cat: "Dominant theme", d_empty: "No programme in this slot.", d_utc: "Time slots are computed in UTC (same as the app's DNA tab)." }
  };
  var lang = "fr";

  function post(msg) { msg.jsonrpc = "2.0"; window.parent.postMessage(msg, "*"); }
  function request(method, params) {
    var id = nextId++;
    return new Promise(function (resolve, reject) {
      pending[id] = { resolve: resolve, reject: reject };
      post({ id: id, method: method, params: params });
    });
  }
  function notify(method, params) { post({ method: method, params: params || {} }); }
  function L(k) { return (LABELS[lang] || LABELS.fr)[k]; }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function message(text) { root.replaceChildren(el("p", "msg", text)); }

  function fmt(iso, tz, opts) {
    try { return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "fr-FR", Object.assign({ timeZone: tz }, opts)).format(new Date(iso)); }
    catch (e) { return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "fr-FR", opts).format(new Date(iso)); }
  }
  function hm(iso, tz) { return fmt(iso, tz, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }); }

  function picture(c) {
    var url = c.image_url;
    if (typeof url === "string" && /^https:\\/\\//i.test(url)) {
      var img = el("img", "pic");
      img.alt = "";
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", function () { var ph = el("div", "pic empty"); img.replaceWith(ph); });
      img.src = url;
      return img;
    }
    return el("div", "pic empty");
  }

  function card(c, data) {
    var tz = data.timezone;
    var node = el("div", "card" + (c.status === "on_air" ? " now" : "") + (c.has_error ? " err" : ""));
    node.appendChild(picture(c));
    var body = el("div", "body");
    body.appendChild(el("span", "badge", L(c.status === "on_air" ? "on_air" : c.status === "past" ? "past" : "next")));
    body.appendChild(el("p", "title", c.title || L("unknown")));
    if (c.subtitle) body.appendChild(el("div", "sub", c.subtitle));
    var meta = el("div", "meta");
    var t = el("b", null, hm(c.start, tz) + "\\u2013" + hm(c.end, tz));
    meta.appendChild(t);
    var parts = [c.duration_min + " " + L("min")];
    if (c.categories && c.categories.length) parts.push(c.categories.join(", "));
    if (c.language) parts.push(c.language);
    meta.appendChild(document.createTextNode(" \\u00b7 " + parts.join(" \\u00b7 ")));
    body.appendChild(meta);
    if (c.description) body.appendChild(el("div", "desc", c.description));
    if (c.status === "on_air") {
      var s = Date.parse(c.start), e = Date.parse(c.end), a = Date.parse(data.at);
      if (e > s) {
        var pct = Math.max(0, Math.min(100, ((a - s) / (e - s)) * 100));
        var bar = el("div", "bar");
        var fill = el("i");
        fill.style.width = pct.toFixed(1) + "%";
        bar.appendChild(fill);
        body.appendChild(bar);
      }
    }
    if (c.has_error) body.appendChild(el("div", "errtag", L("err")));
    node.appendChild(body);
    return node;
  }

  var NARROW_PCT = 0.8;

  function headerNode(data) {
    var head = el("div", "head");
    var logo = data.channel && data.channel.logo_url;
    if (typeof logo === "string" && /^https:\\/\\//i.test(logo)) {
      var li = el("img");
      li.alt = "";
      li.referrerPolicy = "no-referrer";
      li.addEventListener("error", function () { li.remove(); });
      li.src = logo;
      head.appendChild(li);
    }
    head.appendChild(el("span", "ch", (data.channel && data.channel.name) || ""));
    head.appendChild(el("span", "when", fmt(data.at, data.timezone, { weekday: "long", day: "numeric", month: "long" }) + " · " + hm(data.at, data.timezone) + " (" + tzLabel(data.at, data.timezone) + ")"));
    return head;
  }

  function renderTimeline(data) {
    var t0 = Date.parse(data.window.start), t1 = Date.parse(data.window.end), span = t1 - t0;
    var frag = document.createDocumentFragment();
    frag.appendChild(headerNode(data));
    var tl = el("div", "tl");
    var ruler = el("div", "ruler");
    var HOUR = 3600000;
    for (var h = Math.ceil(t0 / HOUR) * HOUR; h < t1; h += HOUR) {
      var tick = el("div", "tick", hm(new Date(h).toISOString(), data.timezone));
      tick.style.left = (((h - t0) / span) * 100).toFixed(3) + "%";
      ruler.appendChild(tick);
    }
    tl.appendChild(ruler);
    var track = el("div", "track");
    var detail = el("div", "detail");
    var blocks = [];
    function select(i) {
      blocks.forEach(function (b, k) { b.classList.toggle("sel", k === i); b.setAttribute("aria-pressed", k === i ? "true" : "false"); });
      detail.replaceChildren(card(data.cards[i], data));
    }
    data.cards.forEach(function (c, i) {
      var s = Math.max(Date.parse(c.start), t0), e = Math.min(Date.parse(c.end), t1);
      var left = ((s - t0) / span) * 100;
      var width = Math.max(0.3, ((e - s) / span) * 100);
      var b = el("div", "blk" + (c.status === "past" ? " past" : "") + (c.has_error ? " err" : "") + (width < NARROW_PCT ? " narrow" : ""));
      b.style.left = left.toFixed(3) + "%";
      b.style.width = width.toFixed(3) + "%";
      b.setAttribute("role", "button");
      b.setAttribute("tabindex", "0");
      b.title = (c.title || L("unknown")) + " (" + hm(c.start, data.timezone) + "–" + hm(c.end, data.timezone) + ")";
      var thumb = el("span", "ph");
      if (typeof c.image_url === "string" && /^https:\\/\\//i.test(c.image_url)) {
        var ti = el("img");
        ti.alt = "";
        ti.loading = "lazy";
        ti.referrerPolicy = "no-referrer";
        ti.addEventListener("error", function () { ti.replaceWith(el("span", "ph")); });
        ti.src = c.image_url;
        thumb = ti;
      }
      b.appendChild(thumb);
      b.appendChild(el("span", "bt", c.title || L("unknown")));
      b.addEventListener("click", function () { select(i); });
      b.addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); select(i); } });
      track.appendChild(b);
      blocks.push(b);
    });
    var at = Date.parse(data.at);
    if (at >= t0 && at <= t1) {
      var now = el("div", "nowline");
      now.style.left = (((at - t0) / span) * 100).toFixed(3) + "%";
      track.appendChild(now);
    }
    tl.appendChild(track);
    if (Array.isArray(data.breaks) && data.breaks.length) {
      var adrow = el("div", "adrow");
      var adTotal = 0;
      data.breaks.forEach(function (br) {
        var bs = Date.parse(br.start);
        if (isNaN(bs)) return;
        var dur = Number(br.duration_s) || 0;
        adTotal += dur;
        var bl = ((Math.max(bs, t0) - t0) / span) * 100;
        var bw = Math.max(0.3, ((Math.min(bs + dur * 1000, t1) - Math.max(bs, t0)) / span) * 100);
        var m = el("div", "adbrk");
        m.style.left = bl.toFixed(3) + "%";
        m.style.width = bw.toFixed(3) + "%";
        m.title = L("ad") + " " + hm(br.start, data.timezone) + " · " + Math.round(dur) + " s";
        adrow.appendChild(m);
      });
      tl.appendChild(adrow);
      tl.appendChild(el("div", "adlegend", L("ad") + " : " + data.breaks.length + " · " + Math.round(adTotal / 60 * 10) / 10 + " min"));
    }
    frag.appendChild(tl);
    frag.appendChild(detail);
    root.replaceChildren(frag);
    select(Math.max(0, Math.min(data.cards.length - 1, data.selected | 0)));
  }


  function fmtH(h) {
    if (h == null) return "—";
    var whole = Math.floor(h), mins = Math.round((h - whole) * 60);
    if (mins === 60) { whole += 1; mins = 0; }
    return whole + "h" + (mins < 10 ? "0" : "") + mins;
  }
  function donut(pct, label) {
    var r = 46, c = 2 * Math.PI * r, v = Math.max(0, Math.min(100, pct || 0));
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 120 120"); svg.setAttribute("width", "112"); svg.setAttribute("height", "112");
    function circ(stroke, dash, off) {
      var k = document.createElementNS(ns, "circle");
      k.setAttribute("cx", "60"); k.setAttribute("cy", "60"); k.setAttribute("r", String(r)); k.setAttribute("fill", "none");
      k.setAttribute("stroke", stroke); k.setAttribute("stroke-width", "14");
      if (dash) { k.setAttribute("stroke-dasharray", dash); k.setAttribute("stroke-dashoffset", String(off)); k.setAttribute("stroke-linecap", "round"); k.setAttribute("transform", "rotate(-90 60 60)"); }
      return k;
    }
    svg.appendChild(circ("var(--line)"));
    svg.appendChild(circ("var(--accent)", c.toFixed(1), (c * (1 - v / 100)).toFixed(1)));
    function txt(y, size, weight, fill, text) {
      var t = document.createElementNS(ns, "text");
      t.setAttribute("x", "60"); t.setAttribute("y", String(y)); t.setAttribute("text-anchor", "middle");
      t.setAttribute("fill", fill); t.setAttribute("style", "font-size:" + size + "px;font-weight:" + weight + ";font-family:Fraunces,serif;");
      t.textContent = text; return t;
    }
    svg.appendChild(txt(62, 22, 600, "var(--text)", String(Math.round(v)) + "%"));
    svg.appendChild(txt(79, 9, 400, "var(--muted)", label));
    return svg;
  }
  function tiles(list, badgeFn) {
    var grid = el("div", "rot-grid");
    list.forEach(function (c) {
      var tile = el("div", "rot-tile");
      var img = el("div", "rot-img");
      if (typeof c.image_url === "string" && c.image_url.indexOf("https://") === 0) {
        var im = el("img");
        im.alt = ""; im.loading = "lazy"; im.referrerPolicy = "no-referrer";
        im.addEventListener("error", function () { im.remove(); });
        im.src = c.image_url;
        img.appendChild(im);
      }
      img.appendChild(el("span", "rot-badge", badgeFn(c)));
      tile.appendChild(img);
      tile.appendChild(el("div", "rot-t", c.title || L("unknown")));
      var meta = [];
      if (c.duration_min != null) meta.push(c.duration_min + " " + L("min"));
      if (c.categories && c.categories.length) meta.push(c.categories.slice(0, 2).join(", "));
      if (meta.length) tile.appendChild(el("div", "rot-m", meta.join(" · ")));
      grid.appendChild(tile);
    });
    return grid;
  }
  function renderRotation(data) {
    var frag = document.createDocumentFragment();
    var head = headerNode({ channel: data.channel, at: data.window.start, timezone: data.timezone });
    var when = head.querySelector(".when");
    if (when) when.textContent = fmt(data.window.start, data.timezone, { day: "numeric", month: "short" }) + " → " + fmt(data.window.end, data.timezone, { day: "numeric", month: "short" });
    frag.appendChild(head);
    var st = data.stats;
    if (!st) { frag.appendChild(el("p", "msg", L("r_none"))); root.replaceChildren(frag); return; }
    var top = el("div", "rot-top");
    top.appendChild(donut(st.repeat_airtime_pct, L("r_rediff")));
    var k = el("div", "rot-kpis");
    function row(label, value) { var d = el("div"); d.appendChild(el("span", null, label)); d.appendChild(el("b", null, value)); k.appendChild(d); }
    row(L("r_progs"), String(st.program_count));
    row(L("r_unique"), String(st.unique_title_count));
    row(L("r_interval"), fmtH(st.median_reair_interval_hours));
    row(L("r_24h"), st.reairs_within_24h_pct != null ? st.reairs_within_24h_pct + "%" : "—");
    top.appendChild(k);
    frag.appendChild(top);
    if (st.is_short_sample) frag.appendChild(el("div", "rot-note", L("r_short")));
    if (data.fastest && data.fastest.length) {
      frag.appendChild(el("div", "rot-h", L("r_fastest")));
      frag.appendChild(tiles(data.fastest, function (c) { return fmtH(c.median_interval_hours) + " · x" + c.count; }));
    }
    if (data.most_repeated && data.most_repeated.length) {
      frag.appendChild(el("div", "rot-h", L("r_most")));
      frag.appendChild(tiles(data.most_repeated, function (c) { return "x" + c.count + " " + L("r_airings"); }));
    }
    root.replaceChildren(frag);
  }


  function renderFormat(data) {
    var frag = document.createDocumentFragment();
    var head = headerNode({ channel: data.channel, at: data.window.start, timezone: data.timezone });
    var when = head.querySelector(".when");
    if (when) when.textContent = fmt(data.window.start, data.timezone, { day: "numeric", month: "short" }) + " → " + fmt(data.window.end, data.timezone, { day: "numeric", month: "short" });
    frag.appendChild(head);
    var st = data.stats;
    if (!st) { frag.appendChild(el("p", "msg", L("r_none"))); root.replaceChildren(frag); return; }
    var top = el("div", "rot-top");
    var k = el("div", "rot-kpis");
    function row(label, value) { var d = el("div"); d.appendChild(el("span", null, label)); d.appendChild(el("b", null, value)); k.appendChild(d); }
    row(L("f_median"), st.median_duration_minutes != null ? st.median_duration_minutes + " " + L("min") : "—");
    row(L("f_mean"), st.mean_duration_minutes != null ? st.mean_duration_minutes + " " + L("min") : "—");
    row(L("r_progs"), String(st.program_count));
    if (st.total_minutes != null) row(L("f_total"), fmtH(st.total_minutes / 60));
    top.appendChild(k);
    frag.appendChild(top);
    if (data.histogram && data.histogram.length) {
      frag.appendChild(el("div", "rot-h", L("f_dist")));
      var wrap = el("div"); wrap.style.padding = "6px 0 8px";
      data.histogram.forEach(function (b) {
        var r = el("div", "fmt-row");
        r.appendChild(el("span", null, b.label + (String(b.label).indexOf("min") === -1 ? " " + L("min") : "")));
        var tr = el("div", "fmt-track"); var fi = el("i"); fi.style.width = Math.min(100, b.pct || 0) + "%"; tr.appendChild(fi);
        r.appendChild(tr);
        r.appendChild(el("span", "fmt-val", (b.pct || 0) + "% · " + b.count + " " + L("f_progs")));
        wrap.appendChild(r);
      });
      frag.appendChild(wrap);
    }
    if (data.shortest && data.shortest.length) {
      frag.appendChild(el("div", "rot-h", L("f_short")));
      frag.appendChild(tiles(data.shortest, function (c) { return c.duration_min + " " + L("min"); }));
    }
    if (data.longest && data.longest.length) {
      frag.appendChild(el("div", "rot-h", L("f_long")));
      frag.appendChild(tiles(data.longest, function (c) { return c.duration_min + " " + L("min"); }));
    }
    root.replaceChildren(frag);
  }


  function renderDaypart(data) {
    var frag = document.createDocumentFragment();
    var head = headerNode({ channel: data.channel, at: data.window.start, timezone: data.timezone });
    var when = head.querySelector(".when");
    if (when) when.textContent = fmt(data.window.start, data.timezone, { day: "numeric", month: "short" }) + " → " + fmt(data.window.end, data.timezone, { day: "numeric", month: "short" });
    frag.appendChild(head);
    if (!data.dayparts || !data.dayparts.length) { frag.appendChild(el("p", "msg", L("r_none"))); root.replaceChildren(frag); return; }
    data.dayparts.forEach(function (d) {
      var blk = el("div", "dp-block");
      var h = el("div", "dp-head");
      h.appendChild(el("span", "dp-name", d.label));
      h.appendChild(el("span", "dp-pct", d.pct_of_total + "% " + L("d_airtime")));
      blk.appendChild(h);
      var bar = el("div", "dp-bar"); var fi = el("i"); fi.style.width = Math.min(100, d.pct_of_total || 0) + "%"; bar.appendChild(fi); blk.appendChild(bar);
      if (!d.program_count) { blk.appendChild(el("div", "dp-stats", L("d_empty"))); frag.appendChild(blk); return; }
      var stats = el("div", "dp-stats");
      function stat(label, value) { var sp = el("span"); sp.appendChild(document.createTextNode(label + " ")); sp.appendChild(el("b", null, value)); stats.appendChild(sp); }
      stat(L("d_median"), d.median_duration_minutes != null ? d.median_duration_minutes + " " + L("min") : "—");
      stat(L("d_titles"), String(d.unique_title_count));
      stat(L("d_conc"), d.top5_airtime_pct + "%");
      if (d.top_category) stat(L("d_cat"), d.top_category.name + " (" + d.top_category.pct + "%)");
      blk.appendChild(stats);
      if (d.top_titles && d.top_titles.length) blk.appendChild(tiles(d.top_titles, function (c) { return fmtH(c.minutes / 60); }));
      frag.appendChild(blk);
    });
    frag.appendChild(el("div", "rot-note", L("d_utc")));
    root.replaceChildren(frag);
  }

  function browserTz() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch (e) { return null; }
  }
  function tzLabel(iso, tz) {
    try {
      var parts = new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "fr-FR", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date(iso));
      for (var i = 0; i < parts.length; i++) if (parts[i].type === "timeZoneName") return parts[i].value;
    } catch (e) { /* ignore */ }
    return "";
  }

  function render(result) {
    if (result && result.isError) { message(L("fail")); return; }
    var data = result && result._meta && result._meta[META_KEY];
    if (!data || !Array.isArray(data.cards)) { message(L("none")); return; }
    lang = data.lang === "en" ? "en" : "fr";
    // Heure locale : celle de l'ordinateur de l'utilisateur, sauf si un fuseau a été demandé explicitement.
    if (data.timezone_source !== "explicit") { var local = browserTz(); if (local) data.timezone = local; }
    if (data.layout === "rotation" && data.window) { renderRotation(data); return; }
    if (data.layout === "format" && data.window) { renderFormat(data); return; }
    if (data.layout === "daypart" && data.window) { renderDaypart(data); return; }
    if (!data.cards.length) { message(L("none")); return; }
    if (data.layout === "timeline" && data.window) { renderTimeline(data); return; }
    var frag = document.createDocumentFragment();
    var head = el("div", "head");
    var logo = data.channel && data.channel.logo_url;
    if (typeof logo === "string" && /^https:\\/\\//i.test(logo)) {
      var li = el("img");
      li.alt = "";
      li.referrerPolicy = "no-referrer";
      li.addEventListener("error", function () { li.remove(); });
      li.src = logo;
      head.appendChild(li);
    }
    head.appendChild(el("span", "ch", (data.channel && data.channel.name) || ""));
    head.appendChild(el("span", "when", fmt(data.at, data.timezone, { weekday: "long", day: "numeric", month: "long" }) + " \\u00b7 " + hm(data.at, data.timezone) + " (" + tzLabel(data.at, data.timezone) + ")"));
    frag.appendChild(head);
    var list = el("div", "list");
    data.cards.forEach(function (c) { list.appendChild(card(c, data)); });
    frag.appendChild(list);
    root.replaceChildren(frag);
  }

  window.addEventListener("message", function (e) {
    if (e.source !== window.parent) return;
    var m = e.data;
    if (!m || typeof m !== "object") return;
    if (m.method === undefined && typeof m.id === "number") {
      var p = pending[m.id];
      if (!p) return;
      delete pending[m.id];
      if (m.error) p.reject(m.error); else p.resolve(m.result);
      return;
    }
    switch (m.method) {
      case "ui/notifications/tool-input": message(L("loading")); break;
      case "ui/notifications/tool-result": render(m.params || {}); break;
      case "ui/notifications/tool-cancelled": message(L("cancelled")); break;
      case "ui/resource-teardown":
      case "ping": if (m.id !== undefined) post({ id: m.id, result: {} }); break;
      default: if (m.id !== undefined && m.method) post({ id: m.id, error: { code: -32601, message: "Method not found" } });
    }
  });

  var lastHeight = 0;
  function reportSize() {
    var h = Math.ceil(document.documentElement.getBoundingClientRect().height);
    if (h !== lastHeight) { lastHeight = h; notify("ui/notifications/size-changed", { height: h }); }
  }
  new ResizeObserver(reportSize).observe(document.documentElement);

  request("ui/initialize", { protocolVersion: PROTOCOL, appInfo: { name: "es-epgdoctor-program-cards", version: "1.0.0" }, appCapabilities: {} })
    .then(function () { notify("ui/notifications/initialized"); reportSize(); })
    .catch(function () { message(L("fail")); });
})();
</script>
</body>
</html>`;
