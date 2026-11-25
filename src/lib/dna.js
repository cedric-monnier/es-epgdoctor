// dna.js — builds a content "DNA" profile from a single EPG snapshot.
// Deliberately server-side and aggregate-only: the client never needs
// every program's full description to show "this channel is 40%
// automotive, evening-heavy, English" — just the computed summary.
//
// v1 scope: one snapshot in, one profile out. Tracking DNA drift across
// multiple snapshots over time is a natural v2 once the "surveillance
// de changements" roadmap item lands (needs periodic snapshot storage,
// which doesn't exist yet) — not bolted on here prematurely.

const STOPWORDS = new Set([
  // French
  'le', 'la', 'les', 'un', 'une', 'des', 'de', 'du', 'et', 'à', 'a', 'au', 'aux',
  'en', 'dans', 'pour', 'avec', 'sur', 'par', 'se', 'sa', 'son', 'ses', 'ce',
  'cette', 'cet', 'ces', 'qui', 'que', 'quoi', 'dont', 'où', 'est', 'sont',
  'être', 'avoir', 'il', 'elle', 'ils', 'elles', 'nous', 'vous', 'on', 'ne',
  'pas', 'plus', 'très', 'tout', 'tous', 'toute', 'toutes', 'comme', 'mais',
  'ou', 'si', 'leur', 'leurs', 'entre', 'sans', 'sous', 'vers', 'chez',
  'depuis', 'pendant', 'après', 'avant', 'deux', 'trois', 'fait', 'faire',
  'notre', 'votre', 'leur', 'lui', 'elle', 'cela', 'ainsi', 'alors', 'autre',
  'autres', 'aussi', 'encore', 'bien', 'peu', 'ici', 'là',
  // English
  'the', 'a', 'an', 'and', 'of', 'to', 'in', 'for', 'with', 'on', 'by', 'is',
  'are', 'was', 'were', 'be', 'been', 'being', 'this', 'that', 'these',
  'those', 'it', 'its', 'he', 'she', 'they', 'we', 'you', 'i', 'his', 'her',
  'their', 'our', 'your', 'not', 'but', 'or', 'if', 'as', 'at', 'from',
  'into', 'than', 'then', 'so', 'out', 'up', 'down', 'about', 'over',
  'after', 'before', 'between', 'when', 'what', 'who', 'whom', 'which',
  'how', 'why', 'will', 'would', 'can', 'could', 'should', 'may', 'might',
  'one', 'two', 'three', 'their', 'them', 'each', 'more', 'most', 'some',
  'all', 'also', 'just', 'only', 'even', 'now', 'here', 'there',
  // Spanish — added after a real Spanish-titled feed's keyword cloud
  // came back with "los" as the #1 "keyword" ahead of genuinely
  // meaningful words, confirmed empirically before this list existed.
  'los', 'las', 'un', 'una', 'unos', 'unas', 'del', 'al', 'lo', 'le', 'les',
  'y', 'o', 'u', 'que', 'con', 'por', 'para', 'es', 'son', 'su', 'sus',
  'este', 'esta', 'estos', 'estas', 'ese', 'esa', 'esos', 'esas', 'se',
  'no', 'más', 'pero', 'como', 'cuando', 'donde', 'entre', 'sin', 'sobre',
  'todo', 'toda', 'todos', 'todas', 'muy', 'ya', 'también', 'así', 'otro',
  'otra', 'otros', 'otras', 'cada', 'hay', 'fue', 'ser', 'estar', 'ha', 'han',
  // German
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einer', 'eines',
  'einem', 'einen', 'und', 'oder', 'aber', 'ist', 'sind', 'war', 'waren',
  'sein', 'seine', 'haben', 'hat', 'hatte', 'hatten', 'wird', 'werden',
  'wurde', 'wurden', 'nicht', 'kein', 'keine', 'mit', 'von', 'zu', 'auf',
  'für', 'im', 'in', 'an', 'am', 'bei', 'nach', 'aus', 'um', 'durch',
  'über', 'unter', 'vor', 'zwischen', 'als', 'wie', 'wenn', 'weil', 'dass',
  'wer', 'was', 'wo', 'wann', 'warum', 'sich', 'sie', 'er', 'es', 'wir',
  'ihr', 'ich', 'du', 'mein', 'dein', 'ihr', 'unser', 'euer', 'dieser',
  'diese', 'dieses', 'jener', 'jene', 'jenes', 'alle', 'alles', 'jeder',
  'jede', 'jedes', 'kann', 'können', 'muss', 'müssen', 'soll', 'sollte',
  'mehr', 'sehr', 'auch', 'noch', 'nur', 'schon', 'so', 'dann', 'hier',
  'da', 'dort', 'nicht',
  // Italian
  'il', 'lo', 'la', 'i', 'gli', 'le', 'un', 'uno', 'una', 'di', 'da', 'in',
  'con', 'su', 'per', 'tra', 'fra', 'e', 'o', 'ma', 'che', 'chi', 'cui',
  'questo', 'questa', 'questi', 'queste', 'quello', 'quella', 'quelli',
  'quelle', 'sono', 'è', 'era', 'erano', 'essere', 'avere', 'ha', 'hanno',
  'aveva', 'avevano', 'non', 'si', 'ci', 'vi', 'mi', 'ti', 'lui', 'lei',
  'noi', 'voi', 'loro', 'mio', 'tuo', 'suo', 'nostro', 'vostro', 'come',
  'quando', 'dove', 'perché', 'se', 'anche', 'più', 'molto', 'tutto',
  'tutti', 'tutta', 'tutte', 'ogni', 'alcuni', 'alcune', 'sul', 'sulla',
  'nel', 'nella', 'del', 'della', 'al', 'alla', 'dal', 'dalla',
  // scheduling / EPG noise
  'episode', 'episodes', 'saison', 'season', 'part', 'partie', 'special',
  's1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 'ep',
]);

/**
 * Franchise/series grouping — deliberately CAUTIOUS: false positives
 * (grouping two unrelated shows) are worse than false negatives
 * (missing a real recurring series), so this only groups titles that
 * clear a structural bar AND an independent corroboration bar
 * together, never just one:
 *   1. Structural: a "franchise candidate" (the prefix) is derived
 *      either via a recognized separator (" - ", ": ", " – "), prefix
 *      at least 4 chars — or via an EXACT subtitle-suffix match (the
 *      title ends with its own declared subtitle, quoted or not).
 *   2. Corroboration — EITHER an explicit season marker in the title
 *      ("S1", "Season 2", "Saison 3"), OR structured
 *      episode.season/episode.episode data from the normalizer (see
 *      normalizer.js's xmltv_ns parsing), OR the candidate was itself
 *      derived via the subtitle-suffix match (an exact match there is
 *      already strong independent evidence on its own).
 * On top of both, requires at least 2 DISTINCT titles under the same
 * prefix — a single episode isn't a "recurring" franchise yet, and a
 * repeated identical title is just a rerun (already covered by
 * most_repeated/repeat_airtime_pct), not evidence of a series.
 *
 * Known residual risk, accepted deliberately rather than engineered
 * away: two genuinely different shows COULD coincidentally share an
 * identical prefix + season marker (e.g. "The Journey - Part 1" and
 * an unrelated "The Journey - Chapter 5"). Full semantic
 * disambiguation is out of scope for a cautious heuristic; this
 * residual risk is judged acceptable given the corroboration + 2+
 * distinct-title bar already in place.
 */
const TITLE_SEPARATOR_PATTERNS = [/^(.+?)\s+-\s+.+$/, /^(.+?):\s+.+$/, /^(.+?)\s+–\s+.+$/];
const SEASON_MARKER_RE = /\bS\d+\b|\bSeason\s+\d+\b|\bSaison\s+\d+\b/i;
const TRAILING_SEASON_MARKER_RE = /\s+(?:S\d+|Season\s+\d+|Saison\s+\d+)$/i;
const MIN_FRANCHISE_PREFIX_LENGTH = 4;
const MIN_DISTINCT_EPISODES_FOR_FRANCHISE = 2;

// A separator- or subtitle-derived prefix can still carry a trailing
// season marker ("Mon Émission S1" from "Mon Émission S1 - Ep 1") —
// strip it so the displayed franchise name reads as the actual show
// name, not the show name plus its season tag. Applied to the
// candidate BEFORE the length check, so a marker-only prefix like
// "X S1" (4 chars, would otherwise slip past the length bar by
// coincidence) correctly reduces to "X" and gets rejected.
function stripTrailingSeasonMarker(prefix) {
  return prefix.replace(TRAILING_SEASON_MARKER_RE, '').trim();
}

// Returns { candidate, viaSubtitle } or null. viaSubtitle marks the
// exact-subtitle-suffix case, which counts as its own corroboration
// (see buildFranchiseGroups) since an exact match is already strong
// independent evidence, distinct from the weaker "just a separator"
// structural signal alone.
function extractFranchiseCandidate(title, subtitle) {
  if (subtitle && subtitle.trim()) {
    const sub = subtitle.trim();
    for (const suffix of [`"${sub}"`, `\u201c${sub}\u201d`, sub]) {
      if (title.length > suffix.length && title.endsWith(suffix)) {
        const prefix = stripTrailingSeasonMarker(title.slice(0, title.length - suffix.length).replace(/[-–:]\s*$/, '').trim());
        if (prefix.length >= MIN_FRANCHISE_PREFIX_LENGTH) return { candidate: prefix, viaSubtitle: true };
      }
    }
  }
  for (const re of TITLE_SEPARATOR_PATTERNS) {
    const m = title.match(re);
    if (m) {
      const prefix = stripTrailingSeasonMarker(m[1].trim());
      if (prefix.length >= MIN_FRANCHISE_PREFIX_LENGTH) return { candidate: prefix, viaSubtitle: false };
    }
  }
  return null;
}

function buildFranchiseGroups(programs, totalMinutesAll) {
  const groups = new Map(); // key: lowercased candidate -> { displayName, distinctTitles: Set, count, minutes, corroborated }

  for (const p of programs) {
    const title = (p.title || '').trim();
    if (!title) continue;
    const found = extractFranchiseCandidate(title, p.subtitle);
    if (!found) continue;

    const startMs = p.start ? Date.parse(p.start) : NaN;
    const endMs = p.end ? Date.parse(p.end) : NaN;
    const hasRange = !Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs;
    const minutes = hasRange ? (endMs - startMs) / 60000 : p.duration_seconds ? p.duration_seconds / 60 : 0;

    const key = found.candidate.toLowerCase();
    const hasSeasonMarker = SEASON_MARKER_RE.test(title);
    const hasStructuredEpisode = Boolean(p.episode && (p.episode.season != null || p.episode.episode != null));

    const entry = groups.get(key) || { displayName: found.candidate, distinctTitles: new Set(), count: 0, minutes: 0, corroborated: false };
    entry.distinctTitles.add(title.toLowerCase());
    entry.count++;
    entry.minutes += minutes;
    if (hasSeasonMarker || hasStructuredEpisode || found.viaSubtitle) entry.corroborated = true;
    groups.set(key, entry);
  }

  return [...groups.values()]
    .filter((g) => g.corroborated && g.distinctTitles.size >= MIN_DISTINCT_EPISODES_FOR_FRANCHISE)
    .map((g) => ({
      name: g.displayName,
      episode_count: g.count,
      distinct_episode_count: g.distinctTitles.size,
      minutes: Math.round(g.minutes),
      pct: pct(g.minutes, totalMinutesAll),
    }))
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, 10);
}

// Ad Server request (relayed by Cédric, 2026-09-08): "on affiche les
// mots cles dominants donc on a bien cela, et c'est ca que'on veut
// transmettre" — exported so routes/v1-api.js's own
// handleV1ChannelContext can reuse this exact same word-extraction
// logic per program (not the aggregate top_keywords further down
// this file, which is a channel-wide statistic across many
// programs — a genuinely different scope from one program's own
// keywords field).
export function extractWords(text) {
  if (!text) return [];
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
}

function pct(n, total) {
  if (!total) return 0;
  return Math.round((n / total) * 1000) / 10;
}

function median(sortedNums) {
  const n = sortedNums.length;
  if (n === 0) return null;
  const mid = Math.floor(n / 2);
  return n % 2 === 0 ? Math.round(((sortedNums[mid - 1] + sortedNums[mid]) / 2) * 10) / 10 : Math.round(sortedNums[mid] * 10) / 10;
}

// Duration bucket boundaries shared with the fixed duration_profile
// computed in the main loop below — same 4 buckets, so "alternation"
// here means the same thing a person reading duration_profile would
// expect, not a parallel/different set of thresholds.
function durationBucketOf(minutes) {
  return minutes < 15 ? 'court' : minutes < 45 ? 'standard' : minutes < 90 ? 'long' : 'tres_long';
}

/**
 * Schedule Architecture — "blocs, alternance court/long" from the
 * strategy document, deliberately scoped to what's computable WITHOUT
 * depending on franchise/recurring-appointment detection (that part
 * of the document's vision needs buildFranchiseGroups, which has
 * never been validated on real multi-episode data — kept out on
 * purpose rather than building a second feature on an unverified one).
 *
 * Two independent signals, both requiring the schedule in actual
 * chronological order (re-sorted here — buildDna's main loop doesn't
 * assume/guarantee input order, see titleTimestamps' own re-sort for
 * the same reason):
 *   - Blocks: maximal runs of CONSECUTIVE programs sharing the same
 *     (first) category — "a stretch of sport back-to-back" reads as
 *     one block, a category switch starts a new one. Uncategorized
 *     programs form their own valid block-key (a genuine "no category
 *     declared" stretch is still a real pattern, not something to
 *     silently exclude).
 *   - Alternation: % of consecutive TRANSITIONS where the duration
 *     bucket (court/standard/long/tres_long, same boundaries as
 *     duration_profile) changes from one program to the next — high
 *     means the schedule constantly switches rhythm, low means long
 *     stretches of similar-length programming. Zero/invalid-duration
 *     programs are skipped for this specific measure (their bucket
 *     would trivially always read "court", which would distort the
 *     rate without reflecting a real rhythm choice) — but they're
 *     still counted for blocks, where duration doesn't matter.
 *
 * Needs at least 5 chronologically-timed programs to say anything —
 * below that, "block" and "alternation" stats are just noise dressed
 * up as a pattern (a 2-program sample only ever produces a single
 * trivial "block").
 */
const MIN_PROGRAMS_FOR_SCHEDULE_ARCHITECTURE = 5;
function buildScheduleArchitecture(programs) {
  const timed = programs
    .map((p) => {
      const startMs = p.start ? Date.parse(p.start) : NaN;
      const endMs = p.end ? Date.parse(p.end) : NaN;
      const hasRange = !Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs;
      const minutes = hasRange ? (endMs - startMs) / 60000 : (p.duration_seconds ? p.duration_seconds / 60 : 0);
      return { startMs, minutes, category: (p.category && p.category[0]) ? p.category[0].trim() || null : null };
    })
    .filter((p) => !Number.isNaN(p.startMs))
    .sort((a, b) => a.startMs - b.startMs);

  if (timed.length < MIN_PROGRAMS_FOR_SCHEDULE_ARCHITECTURE) return null;

  // --- Blocks: consecutive runs sharing the same category ---
  const blocks = [{ category: timed[0].category, count: 1, minutes: timed[0].minutes }];
  for (let i = 1; i < timed.length; i++) {
    const last = blocks[blocks.length - 1];
    if (timed[i].category === last.category) {
      last.count++;
      last.minutes += timed[i].minutes;
    } else {
      blocks.push({ category: timed[i].category, count: 1, minutes: timed[i].minutes });
    }
  }
  const avgBlockLengthPrograms = Math.round((timed.length / blocks.length) * 10) / 10;
  const longestBlock = blocks.reduce((max, b) => (b.minutes > max.minutes ? b : max), blocks[0]);

  // --- Alternation: % of consecutive transitions where the duration bucket changes ---
  let transitions = 0;
  let changes = 0;
  for (let i = 1; i < timed.length; i++) {
    if (timed[i].minutes <= 0 || timed[i - 1].minutes <= 0) continue;
    transitions++;
    if (durationBucketOf(timed[i].minutes) !== durationBucketOf(timed[i - 1].minutes)) changes++;
  }
  const alternationPct = transitions > 0 ? pct(changes, transitions) : null;

  return {
    block_count: blocks.length,
    avg_block_length_programs: avgBlockLengthPrograms,
    longest_block: {
      category: longestBlock.category,
      program_count: longestBlock.count,
      minutes: Math.round(longestBlock.minutes),
    },
    alternation_pct: alternationPct,
  };
}

// Franchise/series grouping lives in buildFranchiseGroups() above,
// called once after the main loop below — not per-program here.

/**
 * Coverage status for a structured dimension (category, image,
 * language, resolvable identity...) — mirrors the "yes / partial /
 * unavailable / uniform" chip pattern from the OKAST Channel
 * Intelligence mockup: knowing a dimension is present isn't enough on
 * its own — a field that's 100% populated but always the SAME value
 * carries no discriminating signal for DNA purposes, so it's flagged
 * "uniform" rather than misleadingly "yes".
 */
function coverageStatus(presentCount, total, distinctCount) {
  if (!total || presentCount === 0) return 'no';
  const presentPct = presentCount / total;
  if (distinctCount <= 1 && presentPct > 0.5) return 'uniform';
  if (presentPct >= 0.9) return 'yes';
  if (presentPct >= 0.1) return 'partial';
  return 'no';
}

// Exported (not just module-local) since lib/content-intelligence.js
// needs the EXACT same bucket boundaries for its own per-title daypart
// breakdown — the "vs channel" comparison in Content Intelligence's
// Dayparts axis is meaningless if the two sides used different hour
// cutoffs. daypartKeyOf is the single place that decision lives.
export const DAYPART_KEYS = ['nuit', 'matin', 'apres_midi', 'soiree'];
export const DAYPART_LABELS = { nuit: 'Nuit (0h-6h)', matin: 'Matin (6h-12h)', apres_midi: 'Après-midi (12h-18h)', soiree: 'Soirée (18h-24h)' };
export function daypartKeyOf(hour) {
  return hour < 6 ? 'nuit' : hour < 12 ? 'matin' : hour < 18 ? 'apres_midi' : 'soiree';
}
const DURATION_KEYS = ['court', 'standard', 'long', 'tres_long'];
const DURATION_LABELS = { court: '< 15 min', standard: '15-45 min', long: '45-90 min', tres_long: '> 90 min' };

/**
 * @param {object} pivot - output of normalizer.normalize().pivot
 * @returns {object|null} DNA profile, or null if there are no programs to analyze
 */
export function buildDna(pivot) {
  if (!pivot || !Array.isArray(pivot.programs) || pivot.programs.length === 0) return null;

  const programs = pivot.programs;
  const total = programs.length;

  const categoryStats = new Map();
  const daypartMinutes = { nuit: 0, matin: 0, apres_midi: 0, soiree: 0 };
  const daypartCount = { nuit: 0, matin: 0, apres_midi: 0, soiree: 0 };
  // Daypart DNA — same 4 buckets as daypartMinutes/daypartCount above,
  // but tracking enough per-bucket detail to answer "what's actually
  // airing at night vs prime?", not just "how much airtime does each
  // slice get". Mirrors the equivalent GLOBAL structures (durations,
  // titleMinutes, categoryStats) one level down, scoped per daypart —
  // deliberately kept in the SAME main loop below rather than a
  // second pass over programs.
  const daypartDurations = { nuit: [], matin: [], apres_midi: [], soiree: [] };
  const daypartTitleMinutes = { nuit: new Map(), matin: new Map(), apres_midi: new Map(), soiree: new Map() };
  const daypartTitleSet = { nuit: new Set(), matin: new Set(), apres_midi: new Set(), soiree: new Set() };
  const daypartCategoryStats = { nuit: new Map(), matin: new Map(), apres_midi: new Map(), soiree: new Map() };
  const durationBuckets = { court: 0, standard: 0, long: 0, tres_long: 0 };
  const titleCounts = new Map();
  const titleMinutes = new Map(); // airtime concentration needs minutes per title, not just occurrence count
  const wordCounts = new Map();
  const languageCounts = new Map();
  const durations = []; // minutes, one entry per program with a usable slot length — feeds median/mean and the adaptive histogram
  let totalMinutes = 0;
  let timedCount = 0;
  let imagePresentCount = 0;
  let categoryPresentCount = 0;
  const distinctCategories = new Set();
  const seenTitles = new Set(); // for repeat-airtime: has this title's first occurrence already passed?
  let repeatMinutes = 0;
  const titleTimestamps = new Map(); // title -> [startMs, ...], feeds the re-air interval / rotation stats below
  const ratingCounts = new Map();
  const ratingSystemCounts = new Map(); // tracks which rating.system value(s) appear, so the client can show "no declared scale" when absent — a bare rating like "3" is uninterpretable without knowing the provider's own scale
  let earliestStartMs = null;
  let latestEndMs = null;
  // Enough per-title detail to render a "most repeated" entry the same
  // way the timeline's own detail panel does (image, subtitle, genre,
  // language, description) — filled in from whichever occurrence
  // happens to carry each field first, since reruns of the same title
  // don't always repeat every field identically. Original casing
  // preserved separately from titleCounts' lowercased grouping key.
  const titleDetails = new Map();

  for (const p of programs) {
    const startMs = p.start ? Date.parse(p.start) : NaN;
    const endMs = p.end ? Date.parse(p.end) : NaN;
    const hasRange = !Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs;
    const minutes = hasRange
      ? (endMs - startMs) / 60000
      : (p.duration_seconds ? p.duration_seconds / 60 : 0);

    for (const cat of p.category || []) {
      const key = (cat || '').trim();
      if (!key) continue;
      const entry = categoryStats.get(key) || { count: 0, minutes: 0 };
      entry.count++;
      entry.minutes += minutes;
      categoryStats.set(key, entry);
      distinctCategories.add(key);
    }
    if (p.category && p.category.length > 0) categoryPresentCount++;
    if (p.image_url) imagePresentCount++;

    let part = null;
    if (!Number.isNaN(startMs)) {
      const hour = new Date(startMs).getUTCHours();
      part = daypartKeyOf(hour);
      daypartMinutes[part] += minutes;
      daypartCount[part]++;
      totalMinutes += minutes;
      timedCount++;
      if (earliestStartMs == null || startMs < earliestStartMs) earliestStartMs = startMs;
      if (minutes > 0) daypartDurations[part].push(minutes);
      for (const cat of p.category || []) {
        const key = (cat || '').trim();
        if (!key) continue;
        const entry = daypartCategoryStats[part].get(key) || { count: 0, minutes: 0 };
        entry.count++;
        entry.minutes += minutes;
        daypartCategoryStats[part].set(key, entry);
      }
    }
    if (!Number.isNaN(endMs) && (latestEndMs == null || endMs > latestEndMs)) latestEndMs = endMs;

    if (minutes > 0) {
      const bucket = durationBucketOf(minutes);
      durationBuckets[bucket]++;
      durations.push(minutes);
    }

    const titleKey = (p.title || '').trim().toLowerCase();
    if (titleKey) {
      titleCounts.set(titleKey, (titleCounts.get(titleKey) || 0) + 1);
      titleMinutes.set(titleKey, (titleMinutes.get(titleKey) || 0) + minutes);
      // Repeat airtime: minutes belonging to any occurrence AFTER a
      // title's first (schedule-order, since programs arrive in that
      // order upstream) — distinct from repetition_rate_pct below,
      // which counts by PROGRAM OCCURRENCE rather than by MINUTE.
      if (minutes > 0) {
        if (seenTitles.has(titleKey)) repeatMinutes += minutes;
        else seenTitles.add(titleKey);
      }
      if (!Number.isNaN(startMs)) {
        const arr = titleTimestamps.get(titleKey) || [];
        arr.push(startMs);
        titleTimestamps.set(titleKey, arr);
      }

      const detail = titleDetails.get(titleKey) || {
        displayTitle: (p.title || '').trim(),
        image_url: null,
        subtitle: null,
        description: null,
        category: [],
        language: null,
        duration_minutes: null,
        airings: [],
      };
      if (!detail.image_url && p.image_url) detail.image_url = p.image_url;
      if (!detail.subtitle && p.subtitle) detail.subtitle = p.subtitle;
      if (!detail.description && p.description) detail.description = p.description;
      if (!detail.category.length && p.category && p.category.length) detail.category = p.category;
      if (!detail.language && p.language) detail.language = p.language;
      if (detail.duration_minutes == null && minutes > 0) detail.duration_minutes = Math.round(minutes);
      if (p.start && p.end) detail.airings.push({ start: p.start, end: p.end });
      titleDetails.set(titleKey, detail);

      if (part) {
        daypartTitleMinutes[part].set(titleKey, (daypartTitleMinutes[part].get(titleKey) || 0) + minutes);
        daypartTitleSet[part].add(titleKey);
      }
    }

    if (p.rating && p.rating.value) {
      ratingCounts.set(p.rating.value, (ratingCounts.get(p.rating.value) || 0) + 1);
      const sysKey = p.rating.system || '__none__';
      ratingSystemCounts.set(sysKey, (ratingSystemCounts.get(sysKey) || 0) + 1);
    }

    if (p.language) {
      const lang = p.language.trim();
      if (lang) languageCounts.set(lang, (languageCounts.get(lang) || 0) + 1);
    }

    const text = [p.title, p.subtitle, p.description].filter(Boolean).join(' ');
    for (const word of extractWords(text)) {
      wordCounts.set(word, (wordCounts.get(word) || 0) + 1);
    }
  }

  const topCategories = [...categoryStats.entries()]
    .map(([name, v]) => ({
      name,
      count: v.count,
      minutes: Math.round(v.minutes),
      pct: pct(v.minutes, totalMinutes),
    }))
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, 8);

  const daypartProfile = DAYPART_KEYS.map((k) => ({
    key: k,
    label: DAYPART_LABELS[k],
    count: daypartCount[k],
    minutes: Math.round(daypartMinutes[k]),
    pct: pct(daypartMinutes[k], totalMinutes),
  }));

  // Daypart DNA — "what's actually airing in this slice", not just
  // "how much airtime it gets" (daypartProfile above). Same 4 buckets,
  // richer per-bucket detail: median slot length, catalogue breadth,
  // concentration, and dominant category — all scoped to programs
  // WITHIN that daypart only, computed the same way as their global
  // equivalents (median(), pct(), minutes-weighted ranking) so the
  // numbers stay directly comparable across scopes. An empty daypart
  // (e.g. a short sample spanning under 6h) degrades gracefully to
  // zeros/nulls rather than throwing — median([]) and pct(x, 0) both
  // already handle this by design.
  const daypartDna = DAYPART_KEYS.map((k) => {
    const dpMinutesTotal = daypartMinutes[k];
    const dpSortedDurations = daypartDurations[k].slice().sort((a, b) => a - b);
    const dpTitlesByMinutes = [...daypartTitleMinutes[k].entries()].sort((a, b) => b[1] - a[1]);
    const dpTop5Minutes = dpTitlesByMinutes.slice(0, 5).reduce((s, [, m]) => s + m, 0);
    const dpCategoriesByMinutes = [...daypartCategoryStats[k].entries()].sort((a, b) => b[1].minutes - a[1].minutes);
    const dpTopCategory = dpCategoriesByMinutes.length
      ? { name: dpCategoriesByMinutes[0][0], pct: pct(dpCategoriesByMinutes[0][1].minutes, dpMinutesTotal) }
      : null;

    return {
      key: k,
      label: DAYPART_LABELS[k],
      program_count: daypartCount[k],
      minutes: Math.round(dpMinutesTotal),
      pct_of_total: pct(dpMinutesTotal, totalMinutes),
      median_duration_minutes: median(dpSortedDurations),
      unique_title_count: daypartTitleSet[k].size,
      top5_airtime_pct: pct(dpTop5Minutes, dpMinutesTotal),
      top_category: dpTopCategory,
    };
  });

  const durationProfile = DURATION_KEYS.map((k) => ({
    key: k,
    label: DURATION_LABELS[k],
    count: durationBuckets[k],
    pct: pct(durationBuckets[k], total),
  }));

  const uniqueTitles = titleCounts.size;
  const mostRepeated = [...titleCounts.entries()]
    .filter(([, count]) => count > 1)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([titleKey, count]) => {
      const detail = titleDetails.get(titleKey) || {};
      return {
        title: detail.displayTitle || titleKey,
        count,
        image_url: detail.image_url || null,
        subtitle: detail.subtitle || null,
        description: detail.description || null,
        category: detail.category || [],
        language: detail.language || null,
        duration_minutes: detail.duration_minutes ?? null,
        airings: (detail.airings || []).slice().sort((a, b) => Date.parse(a.start) - Date.parse(b.start)),
      };
    });

  // 1.10.70 — cartes visuelles : titres qui reviennent le plus vite (rotation) et formats extrêmes (plus courts / plus longs).
  const cardOf = (titleKey, extra) => {
    const d = titleDetails.get(titleKey) || {};
    return { title: d.displayTitle || titleKey, image_url: d.image_url || null, subtitle: d.subtitle || null, category: d.category || [], duration_minutes: d.duration_minutes ?? null, count: titleCounts.get(titleKey) || 0, ...extra };
  };
  // 1.10.73 : les 2 titres qui occupent le plus d'antenne dans chaque tranche (carte Daypart DNA du chat).
  for (const d of daypartDna) {
    d.top_titles = [...daypartTitleMinutes[d.key].entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, m]) => cardOf(k, { minutes: Math.round(m) }));
  }
  const rotationLeaders = [...titleTimestamps.entries()]
    .filter(([, ts]) => ts.length >= 2)
    .map(([titleKey, ts]) => {
      const sorted = ts.slice().sort((a, b) => a - b);
      const gaps = [];
      for (let i = 1; i < sorted.length; i++) gaps.push((sorted[i] - sorted[i - 1]) / 3600000);
      gaps.sort((a, b) => a - b);
      const mid = Math.floor(gaps.length / 2);
      const median = gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
      return { titleKey, median };
    })
    .filter((x) => x.median > 0)
    .sort((a, b) => a.median - b.median)
    .slice(0, 4)
    .map((x) => cardOf(x.titleKey, { median_interval_hours: Math.round(x.median * 10) / 10 }));
  const withDuration = [...titleDetails.entries()].filter(([, d]) => d.duration_minutes != null && d.duration_minutes > 0);
  const formatExtremes = withDuration.length >= 2 ? {
    shortest: withDuration.slice().sort((a, b) => a[1].duration_minutes - b[1].duration_minutes).slice(0, 3).map(([k]) => cardOf(k, {})),
    longest: withDuration.slice().sort((a, b) => b[1].duration_minutes - a[1].duration_minutes).slice(0, 3).map(([k]) => cardOf(k, {})),
  } : null;

  const topKeywords = [...wordCounts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 24)
    .map(([word, count]) => ({ word, count }));

  const languages = [...languageCounts.entries()]
    .map(([name, count]) => ({ name, count, pct: pct(count, total) }))
    .sort((a, b) => b.count - a.count);

  // Median/mean slot duration — same `durations` array that feeds the
  // fixed duration_profile buckets above, so the two stay consistent
  // with each other (same population, different summarization).
  const sortedDurations = durations.slice().sort((a, b) => a - b);
  const medianDuration = median(sortedDurations);
  const meanDuration = durations.length ? Math.round((durations.reduce((s, m) => s + m, 0) / durations.length) * 10) / 10 : null;

  // Concentration: what share of AIRTIME (not occurrence count) the
  // top 5 / top 10 / top 20 titles carry — a channel repeating one
  // title constantly reads very differently on airtime than on raw
  // count. top20 added on the same pattern as top5/top10 — useful on
  // larger catalogues where "top 10" alone can still look artificially
  // concentrated just because 10 is a small slice of, say, 200 titles.
  const titlesByMinutes = [...titleMinutes.entries()].sort((a, b) => b[1] - a[1]);
  const top5Minutes = titlesByMinutes.slice(0, 5).reduce((s, [, m]) => s + m, 0);
  const top10Minutes = titlesByMinutes.slice(0, 10).reduce((s, [, m]) => s + m, 0);
  const top20Minutes = titlesByMinutes.slice(0, 20).reduce((s, [, m]) => s + m, 0);
  const top5AirtimePct = pct(top5Minutes, totalMinutes);
  const top10AirtimePct = pct(top10Minutes, totalMinutes);
  const top20AirtimePct = pct(top20Minutes, totalMinutes);
  const airingsPerAsset = uniqueTitles > 0 ? Math.round((total / uniqueTitles) * 100) / 100 : null;

  // Repeat airtime: % of total minutes belonging to a re-air rather
  // than a title's first occurrence — computed incrementally above,
  // in the same pass as everything else (see seenTitles/repeatMinutes).
  const repeatAirtimePct = pct(repeatMinutes, totalMinutes);

  // Adaptive duration histogram — 5 equal-population buckets (roughly
  // quintiles of the actual distribution) instead of the fixed court/
  // standard/long/très long boundaries above. A 5-minute-slot news
  // channel and a 90-minute documentary channel both get boundaries
  // that actually discriminate WITHIN their own catalogue, rather
  // than every slot landing in the same fixed bucket. Rounded to the
  // nearest 5 minutes for readable labels; duration_profile (fixed
  // buckets) is kept as-is alongside this — different, complementary
  // framings, not a replacement.
  const durationHistogram = buildAdaptiveHistogram(sortedDurations);

  const coverage = {
    category: coverageStatus(categoryPresentCount, total, distinctCategories.size),
    image: coverageStatus(imagePresentCount, total, imagePresentCount > 0 ? 2 : 0), // images are near-always distinct URLs; "uniform" isn't a meaningful state here, only present/partial/absent
    language: coverageStatus([...languageCounts.values()].reduce((s, c) => s + c, 0), total, languageCounts.size),
  };

  const franchiseGroups = buildFranchiseGroups(programs, totalMinutes);
  const scheduleArchitecture = buildScheduleArchitecture(programs);

  // Actual time span covered by the data (not just program count) —
  // rotation/repeat metrics fundamentally need enough SPAN to catch a
  // rerun happening; a busy 3-hour window with 40 programs still can't
  // show meaningful rotation, while a sparse 10-program week can. 48h
  // is a deliberately simple, round threshold: below it, the client
  // shows an explicit "sample too short" caveat next to
  // Rotation/Rediffusion rather than presenting a number with the same
  // visual confidence regardless of how much data backs it.
  const sampleSpanHours = earliestStartMs != null && latestEndMs != null ? Math.round(((latestEndMs - earliestStartMs) / 3600000) * 10) / 10 : null;
  const SHORT_SAMPLE_THRESHOLD_HOURS = 48;
  const isShortSample = sampleSpanHours == null ? null : sampleSpanHours < SHORT_SAMPLE_THRESHOLD_HOURS;

  // Rotation: how quickly the SAME title comes back around, computed
  // from the gaps between successive airings of each repeated title
  // (schedule order, per title) — pooled into one distribution across
  // every repeated title, not reported per-title.
  const reAirIntervalsHours = [];
  for (const timestamps of titleTimestamps.values()) {
    if (timestamps.length < 2) continue;
    const sorted = timestamps.slice().sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) {
      reAirIntervalsHours.push((sorted[i] - sorted[i - 1]) / 3600000);
    }
  }
  const medianReairIntervalHours = reAirIntervalsHours.length ? median(reAirIntervalsHours.slice().sort((a, b) => a - b)) : null;
  const reairsWithin24hPct = reAirIntervalsHours.length ? pct(reAirIntervalsHours.filter((h) => h <= 24).length, reAirIntervalsHours.length) : null;

  // Rating mix — only meaningful with real variance (2+ distinct
  // values); a single uniform rating across the whole feed carries no
  // discriminating signal, same reasoning as coverageStatus's
  // "uniform" state above, just applied to a top-N list instead of a
  // single chip.
  const ratingMixRaw = [...ratingCounts.entries()]
    .map(([value, count]) => ({ value, count, pct: pct(count, total) }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
  const ratingMix = ratingMixRaw.length >= 2 ? ratingMixRaw : [];

  // Dominant declared system across all rated programs — '__none__' is
  // its own bucket (see the tracking above), so if MORE programs
  // declared no system than any single real one, ratingSystem comes
  // back null and the client can show an explicit "no declared scale"
  // caveat rather than silently implying the values are self-explanatory.
  let ratingSystem = null;
  if (ratingSystemCounts.size) {
    const [topSystem] = [...ratingSystemCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    ratingSystem = topSystem === '__none__' ? null : topSystem;
  }

  return {
    program_count: total,
    timed_program_count: timedCount,
    total_minutes: Math.round(totalMinutes),
    unique_title_count: uniqueTitles,
    repetition_rate_pct: pct(total - uniqueTitles, total),
    top_categories: topCategories,
    daypart_profile: daypartProfile,
    daypart_dna: daypartDna,
    duration_profile: durationProfile,
    duration_histogram: durationHistogram,
    most_repeated: mostRepeated,
    rotation_leaders: rotationLeaders,
    format_extremes: formatExtremes,
    top_keywords: topKeywords,
    languages,
    median_duration_minutes: medianDuration,
    mean_duration_minutes: meanDuration,
    top5_airtime_pct: top5AirtimePct,
    top10_airtime_pct: top10AirtimePct,
    top20_airtime_pct: top20AirtimePct,
    repeat_airtime_pct: repeatAirtimePct,
    airings_per_asset: airingsPerAsset,
    median_reair_interval_hours: medianReairIntervalHours,
    reairs_within_24h_pct: reairsWithin24hPct,
    rating_mix: ratingMix,
    rating_system: ratingSystem,
    sample_span_hours: sampleSpanHours,
    is_short_sample: isShortSample,
    coverage,
    franchise_groups: franchiseGroups,
    schedule_architecture: scheduleArchitecture,
  };
}

/**
 * 5 equal-population buckets from a sorted array of durations —
 * boundaries at the 20th/40th/60th/80th percentiles, rounded to the
 * nearest 5 minutes. Falls back to a single bucket spanning the whole
 * range when there isn't enough spread to make quintiles meaningful
 * (e.g. every slot is exactly the same length).
 */
function buildAdaptiveHistogram(sortedDurations) {
  const n = sortedDurations.length;
  if (n === 0) return [];

  const roundTo5 = (m) => Math.round(m / 5) * 5;
  const at = (fraction) => sortedDurations[Math.min(n - 1, Math.floor(fraction * n))];
  const min = sortedDurations[0];

  const rawBoundaries = [at(0.2), at(0.4), at(0.6), at(0.8)].map(roundTo5);
  // Dedupe, and drop any boundary at or below the minimum — such a
  // boundary can never usefully split anything (nothing is strictly
  // less than the minimum), so it would only ever produce a
  // permanently empty leading bucket. This is what makes an
  // all-identical-duration feed correctly collapse to one bucket
  // instead of an empty "< X" bucket next to a "X+" bucket holding
  // everything.
  const boundaries = [...new Set(rawBoundaries)].filter((b) => b > min).sort((a, b) => a - b);

  const edges = [0, ...boundaries, Infinity];
  const buckets = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const lo = edges[i];
    const hi = edges[i + 1];
    const count = sortedDurations.filter((m) => m >= lo && (hi === Infinity ? true : m < hi)).length;
    const label = hi === Infinity ? (lo === 0 ? 'Toutes durées' : `${lo}+`) : lo === 0 ? `< ${hi}` : `${lo}–${hi}`;
    if (count > 0) buckets.push({ label, count, pct: pct(count, n) }); // an empty bucket adds no information — common with very small samples where quintile math can't help it
  }
  return buckets;
}
