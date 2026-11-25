// normalizer.js
// Converts any supported EPG source (OKAST native JSON, generic XMLTV,
// "Playout"-flavoured XMLTV) into one pivot schema so Doctor / Visualizer /
// downstream shoppable tooling never need to know the source format.
//
// Pivot schema:
// {
//   source: { format, channel_id, channel_name },
//   programs: [{
//     uid, id_scheme, title, subtitle, description,
//     category: string[], start (ISO), end (ISO),
//     duration_seconds, image_url, image_width, image_height,
//     language, rating: {system, value}|null, production_date (ISO-ish,
//     granularity matches source: "YYYY"|"YYYY-MM"|"YYYY-MM-DD")|null,
//     episode: {season, episode, part: {index, total}|null}|null,
//     raw_index
//   }]
// }

import { XMLParser } from 'fast-xml-parser';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AIRTABLE_REC_RE = /^rec[A-Za-z0-9]{14,}$/;
const EPG_HASH_RE = /^epg_[a-f0-9]+$/i;

/** Best-effort format sniff from raw text (before any parsing). */
export function sniffFormat(raw) {
  const trimmed = raw.trim();
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) return 'json';
  if (trimmed.startsWith('<')) return 'xml';
  return 'unknown';
}

function asArray(v) {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

// The XMLTV DTD spells this attribute `source-info-name` (hyphen), and
// that's what every fixture we'd seen before used — but a real OKAST
// export (confirmed directly by Cédric on a live "ADRENALINE SPICA
// LIFE" channel) instead writes `source_info_name` (underscore) on
// the SAME `<tv>` root tag. Whichever is present wins; if somehow
// both are (shouldn't happen), the hyphenated/DTD-standard one takes
// priority since it's the one every other fixture already relies on.
// Getting this wrong doesn't just cosmetically blank out a "Fournisseur"
// label — provider is one of the two signals isOkastChannel() checks
// to decide whether the Ad Load Profile import button shows at all, so
// a missed variant here silently hides that entire feature for real
// OKAST channels using this spelling (exactly the bug Cédric reported).
function sourceInfoName(root) {
  return root?.['@_source-info-name'] ?? root?.['@_source_info_name'] ?? null;
}

function classifyId(id) {
  if (!id) return 'none';
  if (UUID_RE.test(id)) return 'okast_uuid';
  if (AIRTABLE_REC_RE.test(id)) return 'airtable_rec';
  if (EPG_HASH_RE.test(id)) return 'epg_hash';
  return 'unknown';
}

function toIso(dateLike) {
  if (dateLike == null) return null;
  const d = new Date(dateLike);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// XMLTV's own DTD-defined timestamp format is YYYYMMDDHHMMSS ±ZZZZ
// (no separators at all, e.g. "20260821065936 +0200") — a format the
// native Date constructor cannot parse. Every real fixture we'd
// tested against so far happened to already use an ISO-8601-ish style
// instead ("2026-08-19T00:35:28.000+0000"), which masked this: a
// genuinely spec-compliant XMLTV feed silently produced start/end:
// null for every single program (confirmed empirically), which then
// surfaced as blanket MISSING_TIME errors rather than a clear "this
// timestamp format isn't supported" message. Tries the native parser
// first (covers the ISO-ish style already in use), and only falls
// back to manually decoding the raw numeric form if that fails.
const XMLTV_TIMESTAMP_RE = /^(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?\s*([+-]\d{4})?$/;
function parseXmltvTimestamp(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;

  const direct = new Date(s);
  if (!Number.isNaN(direct.getTime())) return direct.toISOString();

  const m = s.match(XMLTV_TIMESTAMP_RE);
  if (!m) return null;
  const [, year, month = '01', day = '01', hour = '00', minute = '00', second = '00', tz] = m;
  // XMLTV's DTD doesn't mandate what an OMITTED timezone means; UTC is
  // the most common real-world convention when a feed leaves it off.
  const offset = tz || '+0000';
  const isoLike = `${year}-${month}-${day}T${hour}:${minute}:${second}${offset.slice(0, 3)}:${offset.slice(3)}`;
  const d = new Date(isoLike);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// ---------------------------------------------------------------------
// OKAST native JSON — array of flat program objects, unix timestamps.
// ---------------------------------------------------------------------
function looksLikeOkastJson(parsed) {
  if (!Array.isArray(parsed) || parsed.length === 0) return false;
  const sample = parsed[0];
  return (
    sample &&
    typeof sample === 'object' &&
    'start_time' in sample &&
    'end_time' in sample &&
    'channel_id' in sample
  );
}

function normalizeOkastJson(parsed) {
  const channelId = parsed.find((p) => p.channel_id)?.channel_id ?? null;
  const programs = parsed.map((p, i) => ({
    uid: p.id ?? null,
    id_scheme: classifyId(p.id),
    title: p.title ?? '',
    subtitle: null,
    description: p.des ?? null,
    category: [],
    start: toIso(p.start_time * 1000),
    end: toIso(p.end_time * 1000),
    duration_seconds: typeof p.duration === 'number' ? p.duration : null,
    image_url: p.hr_poster_url || null,
    image_width: null, // OKAST native JSON carries no image dimensions in any field seen so far
    image_height: null,
    language: null, // OKAST native JSON has no per-programme language field
    rating: null, // no rating field observed in OKAST native JSON payloads so far
    production_date: null,
    episode: null,
    raw_index: i,
  }));
  return {
    source: { format: 'okast_json', channel_id: channelId, channel_name: null, provider: 'OKAST' },
    programs,
  };
}

// ---------------------------------------------------------------------
// XMLTV (both flavours) — shared parse, flavour-specific field mapping.
// ---------------------------------------------------------------------
const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  isArray: (name) => ['programme', 'channel', 'category', 'episode-num'].includes(name),
});

function parseXml(raw) {
  return xmlParser.parse(raw);
}

// 1.10.67 : un <length> vide ou blanc n'est PAS une durée de 0 (Number('') === 0) — c'est « durée non déclarée ».
function lengthNumber(node) {
  const raw = textOf(node);
  if (raw == null || String(raw).trim() === '') return null;
  const n = Number(String(raw).trim().replace(',', '.'));
  return Number.isNaN(n) ? null : n;
}

// 1.10.67 : certains flux (CGTN/KHLTV) écrivent la durée en deux balises « mm » + « ss » :
// <length units="minutes">67</length><length units="seconds">00</length> = 67 min 00 s, et NON « 0 s » (le champ « seconds » est le reste).
// Règle : minutes ET secondes présentes avec secondes < 60 → minutes×60 + secondes ; secondes ≥ 60 ou seul champ → total de ce champ.
function combineLengths(minNode, secNode) {
  const m = minNode ? lengthNumber(minNode) : null;
  const sc = secNode ? lengthNumber(secNode) : null;
  if (m != null && sc != null) return sc < 60 ? m * 60 + sc : sc;
  if (sc != null) return sc;
  if (m != null) return m * 60;
  return null;
}

function textOf(node) {
  if (node == null) return null;
  // Same array-vs-object ambiguity as <icon> (see pickBestIcon below):
  // XMLTV's DTD permits multiple <title>/<desc>/<sub-title> per
  // programme (e.g. one per language) — fast-xml-parser then hands back
  // an array instead of a single node. Blindly taking node[0] is wrong
  // when an EARLIER tag is empty and a LATER one carries the real
  // content — confirmed in production (a real feed's <title lang="en">
  // is an empty self-closing tag, <title lang="es"> right after it has
  // the actual title), which silently produced title: '' even though
  // a usable title existed one sibling over. Prefer the first entry
  // that actually has non-empty text; only fall back to node[0]
  // (preserving the old behavior) when every entry is genuinely empty.
  if (Array.isArray(node)) {
    for (const n of node) {
      const t = textOf(n);
      if (t != null && t.trim() !== '') return t;
    }
    return textOf(node[0]);
  }
  if (typeof node === 'string') return node;
  // fast-xml-parser coerces purely-numeric tag text to a real number
  // (confirmed empirically: <date>20110101</date> parses to the JS
  // number 20110101, not a string) — without this branch, any
  // numeric-looking text content (dates, bare rating values like the
  // "Playout" flavor's <rating>3</rating>) was silently dropped as null.
  if (typeof node === 'number' || typeof node === 'boolean') return String(node);
  if (typeof node === 'object' && '#text' in node) return String(node['#text']);
  return null;
}

// <icon> is the classic fast-xml-parser trap: a programme with exactly
// one <icon> parses to a single object, but two-or-more parse to an
// array — same tag, different shape depending on the source feed.
// Some real feeds (e.g. multi-artwork EPG deliveries) carry a dozen+
// <icon> variants per programme. Picks the first one that actually
// carries a src (same "prefer non-empty" reasoning as textOf() above —
// an earlier <icon/> with no src shouldn't hide a later one that has
// one), and src+dimensions are always read from that SAME element so
// they can never end up mismatched between two different icons.
function pickBestIcon(p) {
  const icons = asArray(p.icon);
  for (const icon of icons) {
    if (icon?.['@_src']) return icon;
  }
  return icons[0] || null;
}
function firstIconSrc(p) {
  return pickBestIcon(p)?.['@_src'] ?? null;
}

// Same <icon> selection as above — width/height are read from
// whichever icon pickBestIcon() picked, not independently.
function firstIconDims(p) {
  const icon = pickBestIcon(p);
  if (!icon) return { width: null, height: null };
  const w = Number(icon['@_width']);
  const h = Number(icon['@_height']);
  return { width: Number.isNaN(w) ? null : w, height: Number.isNaN(h) ? null : h };
}

// <rating> has two real shapes seen in production feeds, confirmed
// empirically (not assumed from the DTD alone):
//   - DTD-compliant: <rating system="TVPG"><value>TV-G</value></rating>
//     -> { '@_system': 'TVPG', value: 'TV-G' }
//   - The "Playout" flavor's simplified form: <rating>3</rating> (no
//     system, no <value> child, bare numeric text) -> the JS number 3
//     directly.
// Both must resolve to the same { system, value } shape downstream.
function parseRating(node) {
  if (node == null) return null;
  const r = Array.isArray(node) ? node[0] : node;
  if (r == null) return null;
  if (typeof r === 'object') {
    const value = textOf(r.value) ?? textOf(r);
    return value ? { system: r['@_system'] || null, value } : null;
  }
  const value = textOf(r);
  return value ? { system: null, value } : null;
}

// <date> (production/copyright date) — confirmed empirically that
// fast-xml-parser coerces this to a plain number when purely numeric
// (e.g. <date>20110101</date> -> 20110101), handled via textOf's
// number branch above. XMLTV allows YYYY, YYYYMM, or YYYYMMDD;
// normalized to ISO-ish granularity-appropriate strings rather than
// forcing a full date out of a year-only value.
function parseXmltvDate(node) {
  const text = textOf(node);
  if (!text) return null;
  const digits = text.replace(/[^\d]/g, '');
  if (digits.length >= 8) return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  if (digits.length >= 6) return `${digits.slice(0, 4)}-${digits.slice(4, 6)}`;
  if (digits.length >= 4) return digits.slice(0, 4);
  return null;
}

// Ad Server request: a stable series/recurring-programme identifier,
// "sans nous baser uniquement sur son titre" — deliberately never
// derived from title/category by this parser itself (a fabricated id
// would defeat that stated purpose). No XMLTV DTD element is
// universally used for this across real-world feeds; the closest
// real-world convention is <episode-num system="dd_progid">
// (Tribune Media's own format, "EP01234567.0001" — series id before
// the dot, specific-episode id after) — read where present, null
// otherwise. Genuinely expected to be null for most feeds today; see
// migrations/0017_programs_keywords_series.sql's own header for the
// full real reasoning.
function extractSeriesId(p) {
  const ddProgIdNode = asArray(p['episode-num']).find((e) => e?.['@_system'] === 'dd_progid');
  const raw = ddProgIdNode ? textOf(ddProgIdNode) : null;
  if (!raw) return null;
  const seriesPart = raw.split('.')[0].trim();
  return seriesPart || null;
}


// component zero-indexed and optionally a "N/M" range (item N of M).
// Verified against real fixture data by cross-checking against the
// sibling system="onscreen" tag: "0.4.0" alongside onscreen "5"
// confirms episode index 4 -> onscreen 5 (zero-indexed, +1 for humans).
function parseEpisodeNs(node) {
  const text = textOf(node);
  if (!text) return null;
  const fields = text.split('.');
  if (fields.length < 2) return null;

  const parseIndex = (field) => {
    if (field == null || field.trim() === '') return null;
    const idx = Number(field.split('/')[0]);
    return Number.isNaN(idx) ? null : idx;
  };
  const season = parseIndex(fields[0]);
  const episode = parseIndex(fields[1]);

  let part = null;
  if (fields[2] != null && fields[2].trim() !== '') {
    const [idxStr, totalStr] = fields[2].split('/');
    const idx = Number(idxStr);
    if (!Number.isNaN(idx)) part = { index: idx + 1, total: totalStr ? Number(totalStr) : null };
  }

  if (season == null && episode == null) return null;
  return {
    season: season != null ? season + 1 : null,
    episode: episode != null ? episode + 1 : null,
    part,
  };
}

// Detects the "Playout" XMLTV flavor by structure, not by provider
// name — <id> + <subtitle> (no hyphen), rather than <sub-title> +
// <episode-num>. Named after what we've actually seen in production:
// two real, differently-branded sources (a "Canal 32 Playout" export
// and an "Okast Channels Playout" export for TV Monaco) both produce
// this exact shape, which points to a shared underlying playout
// automation convention rather than anything specific to either
// brand — hence "playout", not the name of either channel.
// Provider category/genre strings sometimes carry encoding artifacts
// — confirmed in production: TV Monaco's <genre> field is literally
// "nature_" (trailing underscore). Surfacing this verbatim in the
// Répartition thématique widget looks unpolished even though the
// underlying grouping logic is correct — a presentation/hygiene fix,
// not a computation fix. Deliberately narrow (only strips a TRAILING
// underscore/hyphen and collapses whitespace) so it never mangles a
// legitimate category name that happens to contain one internally.
function cleanCategoryLabel(raw) {
  if (!raw) return raw;
  return raw.trim().replace(/[_-]+$/, '').replace(/\s+/g, ' ').trim();
}

function isPlayoutFlavour(tv) {
  const programmes = asArray(tv?.tv?.programme ?? tv?.programme);
  const first = programmes[0];
  if (!first) return false;
  return 'id' in first && 'subtitle' in first;
}

function normalizeXmltvGeneric(tv) {
  const root = tv.tv ?? tv;
  const channel = asArray(root.channel)[0];
  const channelId = channel?.['@_id'] ?? null;
  const channelName = textOf(channel?.['display-name']) ?? null;

  const programmes = asArray(root.programme);
  const programs = programmes.map((p, i) => {
    const assetIdNode = asArray(p['episode-num']).find(
      (e) => e?.['@_system'] === 'assetID'
    );
    const assetId = assetIdNode ? textOf(assetIdNode) : null;
    const xmltvNsNode = asArray(p['episode-num']).find((e) => e?.['@_system'] === 'xmltv_ns');
    const categories = asArray(p.category).map(textOf).map(cleanCategoryLabel).filter(Boolean);
    const lengthSeconds = p.length ? asArray(p.length).find((l) => l?.['@_units'] === 'seconds') : null;
    const lengthMinutes = p.length ? asArray(p.length).find((l) => l?.['@_units'] === 'minutes') : null;
    // Cédric, 2026-09-07, real feed evidence (Ardivision, pasted in
    // full): "j'ai des cas où le mteur dit qu'il n'y a aucne durée sur
    // des evenemenst programmes, alors que le xml en a bien" — see this
    // same real fix's own comment in the second real xmltv parser below
    // for the complete real story (duplicated here since both parsers
    // shared the exact same real gap: units="minutes" only, never
    // units="seconds").
    const rawDurationValue = combineLengths(lengthMinutes, lengthSeconds);
    const durationSeconds = rawDurationValue != null && !Number.isNaN(rawDurationValue) ? rawDurationValue : null;
    const { width: imageWidth, height: imageHeight } = firstIconDims(p);

    return {
      uid: assetId,
      id_scheme: classifyId(assetId) === 'unknown' && assetId ? 'assetid' : classifyId(assetId),
      // Cédric, 2026-08-25 (his own real Ina 70 feed, pasted in full):
      // "apres À bout portant : Alain Barrière [...] la frise affiche 11
      // minutes de contenu sans titre, sans infos..." Confirmed on the
      // real feed — the culprit programme (a house ident/promo, not
      // real editorial content) carries a genuinely empty
      // <title lang="fr"></title>, an empty <subtitle>, an empty
      // <desc>, and no usable <episode-num system="assetID"> either —
      // every field this app would normally read is blank. But the
      // programme's own <id> element — never read anywhere in this
      // parser until now — carries a real, human-readable label
      // ("INA 70 - BA - Madelen 30fps (2026)"), confirmed across every
      // occurrence of this exact pattern in the real feed (never a
      // technical/opaque value like <eventid> is). Falling back to it
      // only when <title> is genuinely empty — never overrides a real
      // title, however short.
      title: textOf(p.title) || textOf(p.id) || '',
      subtitle: textOf(p['sub-title']),
      description: textOf(p.desc),
      category: categories,
      start: parseXmltvTimestamp(p['@_start']),
      end: parseXmltvTimestamp(p['@_stop']),
      duration_seconds: durationSeconds,
      image_url: firstIconSrc(p),
      image_width: imageWidth,
      image_height: imageHeight,
      language: textOf(p.language),
      rating: parseRating(p.rating),
      production_date: parseXmltvDate(p.date),
      episode: parseEpisodeNs(xmltvNsNode),
      series_id: extractSeriesId(p),
      raw_index: i,
    };
  });
  return {
    source: { format: 'xmltv_generic', channel_id: channelId, channel_name: channelName, provider: sourceInfoName(root) },
    programs,
  };
}

function normalizeXmltvPlayout(tv) {
  const root = tv.tv ?? tv;
  const channel = asArray(root.channel)[0];
  const channelId = channel?.['@_id'] ?? null;
  const channelName = textOf(channel?.['display-name']) ?? null;

  const programmes = asArray(root.programme);
  const programs = programmes.map((p, i) => {
    const id = textOf(p.id);
    const lengthSeconds = p.length ? asArray(p.length).find((l) => l?.['@_units'] === 'seconds') : null;
    const lengthMinutes = p.length ? asArray(p.length).find((l) => l?.['@_units'] === 'minutes') : null;
    // Cédric, 2026-09-07, real feed evidence (Ardivision, pasted in
    // full): "j'ai des cas où le mteur dit qu'il n'y a aucne durée sur
    // des evenemenst programmes, alors que le xml en a bien" —
    // <length units="seconds">4750</length> in that real feed. This
    // code only ever recognized units="minutes" — units="seconds" was
    // silently never matched, durationSeconds stayed null, and every
    // program in a feed like this one counted as having declared NO
    // duration field at all (doctor.js's own duration_field_present_count,
    // the real denominator behind the "Cohérence des durées" KPI — "—"
    // / "Aucun champ durée déclaré" is exactly what that produces when
    // the count is genuinely 0, not a display bug, a real upstream
    // parsing gap). Number.isNaN guard: a genuinely non-numeric raw
    // value (a real, if rare, malformed feed) must produce null here,
    // never NaN — NaN != null is true in JS, so an unguarded NaN would
    // have been silently treated as "a real duration WAS declared" by
    // every check downstream that only tests `!= null`.
    const rawDurationValue = combineLengths(lengthMinutes, lengthSeconds);
    const durationSeconds = rawDurationValue != null && !Number.isNaN(rawDurationValue) ? rawDurationValue : null;
    const genre = cleanCategoryLabel(textOf(p.genre));
    const category = cleanCategoryLabel(textOf(p.category));
    const { width: imageWidth, height: imageHeight } = firstIconDims(p);

    return {
      uid: id,
      id_scheme: classifyId(id),
      // Cédric, 2026-08-25 (his own real Ina 70 feed, pasted in full):
      // "apres À bout portant : Alain Barrière [...] la frise affiche
      // 11 minutes de contenu sans titre, sans infos..." Confirmed on
      // the real feed — <subtitle> (no hyphen) is what actually marks
      // this "Playout" flavor (see isPlayoutFlavour above), not some
      // OTHER provider entirely — Ina 70's own feed IS this flavor.
      // The culprit programme (a house ident/promo, not real
      // editorial content) carries a genuinely empty
      // <title lang="fr"></title>, an empty <subtitle>, an empty
      // <desc>. But <id> — already read above as this format's own
      // `id` (its uid) — is ALSO a real, human-readable label in
      // every occurrence of this exact pattern in the real feed
      // ("INA 70 - BA - Madelen 30fps (2026)"), confirmed never a
      // technical/opaque value (classifyId(id) itself already
      // returns 'unknown' for it, not a recognized structured id
      // scheme). Falling back to it only when <title> is genuinely
      // empty — never overrides a real title, however short.
      title: textOf(p.title) || id || '',
      subtitle: textOf(p.subtitle),
      description: textOf(p.desc),
      category: [category, genre && genre !== 'NA' ? genre : null].filter(Boolean),
      start: parseXmltvTimestamp(p['@_start']),
      end: parseXmltvTimestamp(p['@_stop']),
      duration_seconds: durationSeconds,
      image_url: firstIconSrc(p),
      image_width: imageWidth,
      image_height: imageHeight,
      language: textOf(p.language),
      rating: parseRating(p.rating),
      production_date: parseXmltvDate(p.date),
      // Every "Playout"-flavor feed seen so far carries no
      // <episode-num> at all (no xmltv_ns system to parse) — always
      // null here, not a bug.
      episode: null,
      // Same real gap noted just above for `episode` — no feed of
      // this flavor seen so far carries a dd_progid-system
      // <episode-num> either, so this returns null just as
      // consistently. Still called for real (not hardcoded null)
      // in case a future Playout-flavor feed ever does carry one.
      series_id: extractSeriesId(p),
      raw_index: i,
    };
  });
  return {
    source: { format: 'xmltv_playout', channel_id: channelId, channel_name: channelName, provider: sourceInfoName(root) },
    programs,
  };
}

// A person pasting "the page" instead of "the raw feed" (e.g. copying
// a browser tab's rendered HTML, or an auth/paywall page returned in
// place of the actual XML) is a real, recurring mistake — worth its
// own message rather than making them puzzle out "XML valide mais
// racine <tv> absente". Checked on the RAW TEXT rather than the
// parsed structure so it fires the same way whether fast-xml-parser
// happens to tolerate the markup or throws on it.
function looksLikeHtmlPage(raw) {
  const trimmed = raw.trim().toLowerCase();
  return trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html');
}

// ---------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------
/**
 * @param {string} raw - raw response body from the EPG source.
 * @returns {{ pivot: object|null, format: string, parseError: string|null }}
 */
export function normalize(raw) {
  const kind = sniffFormat(raw);

  if (kind === 'json') {
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      return { pivot: null, format: 'unknown', parseError: `JSON invalide : ${e.message}` };
    }
    if (looksLikeOkastJson(parsed)) {
      return { pivot: normalizeOkastJson(parsed), format: 'okast_json', parseError: null };
    }
    return { pivot: null, format: 'unknown_json', parseError: 'JSON valide mais structure non reconnue (ni OKAST natif, ni autre format supporté).' };
  }

  if (kind === 'xml') {
    if (looksLikeHtmlPage(raw)) {
      return {
        pivot: null,
        format: 'unknown_xml',
        parseError:
          "Ceci ressemble à une page HTML, pas à un flux XMLTV brut. Vérifie que l'URL renvoie directement le XML (pas une page de connexion, d'erreur, ou de protection), ou que tu as bien copié la réponse brute plutôt que le rendu affiché dans un navigateur.",
      };
    }
    let parsed;
    try {
      parsed = parseXml(raw);
    } catch (e) {
      return { pivot: null, format: 'unknown', parseError: `XML invalide : ${e.message}` };
    }
    if (!parsed.tv) {
      return { pivot: null, format: 'unknown_xml', parseError: 'XML valide mais racine <tv> absente (pas un flux XMLTV).' };
    }
    if (isPlayoutFlavour(parsed)) {
      return { pivot: normalizeXmltvPlayout(parsed), format: 'xmltv_playout', parseError: null };
    }
    return { pivot: normalizeXmltvGeneric(parsed), format: 'xmltv_generic', parseError: null };
  }

  return { pivot: null, format: 'unknown', parseError: 'Contenu ne ressemble ni à du JSON ni à du XML.' };
}
