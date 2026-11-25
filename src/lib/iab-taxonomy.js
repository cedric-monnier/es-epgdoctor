// lib/iab-taxonomy.js — IAB Content Taxonomy reference data and the
// automatic mapping from this app's own existing editorial "category"
// field (programs.category, a JSON array of free-text genre strings
// from the source feed — see lib/normalizer.js) to IAB codes.
//
// MIGRATED 2.2 -> 3.1 (2026-08-25), Cédric's explicit decision, to
// comply with the OKAST Ad Server V7 context endpoint spec
// (V7_EPG_DOCTOR_CONTEXT_ENDPOINT_SPEC.md §5: "version | oui si iab
// présent | Version effectivement utilisée, cible initiale 3.1").
// The original 2.2 choice (see git history) was made for VAST/OpenRTB
// content.cat real-world adoption reasons — superseded now that the
// actual consuming system (the Ad Server itself) has specified 3.1
// as its own target directly.
//
// Real, official IAB Tech Lab data — fetched directly from
// https://github.com/InteractiveAdvertisingBureau/Taxonomies (Content
// Taxonomies/Content Taxonomy 3.1.tsv), not invented. IDs below are
// verified against that file, including alphanumeric ones (3.1 uses
// GUID-like ids for categories added/renamed since 2.x, e.g. 'VKIV56'
// for Nature) — never fabricated to look plausible. A practical
// SUBSET (47 categories, 2 added 2026-08-25 — Medical Health/Education,
// once a real Ina 70 archive channel showed subtitle topics with no
// existing home in the original 45) covering the editorial categories
// actually
// seen in this app's own real OKAST feeds across past sessions, not
// the full 700+-category 3.1 tree — extending it is adding a line,
// not a new code path. Confirmed near-identical to the 3.0 subset
// this replaces (only 'Musicals' -> 'Musical' renamed among the
// originally-selected ids), plus 5 additions: 'Talk Show' (a real,
// precise match now available — 2.2 could only use the generic
// 'Arts & Entertainment' for this), 'Thriller' (new in 3.1), and
// Science/Style & Fashion/Travel/Religion & Spirituality/Food & Drink
// (present in the 2.2 mapping below but missing from the original 3.0
// curated subset — added back here to preserve full semantic
// coverage).
//
// cattax: 9 is asserted by the Ad Server's own spec as the OpenRTB/
// AdCOM taxonomy-id for Content Taxonomy 3.1 in THEIR system — NOT
// independently verified here against a single universal IAB/AdCOM
// enum, because no such single universal value exists: different
// consuming systems number taxonomies differently (confirmed
// directly — e.g. Google Ad Manager's own TaxonomyType enum assigns
// TAXONOMY_IAB_CONTENT_3_0 = 5, a value with no necessary relationship
// to what a different ad server calls it). Trusted here as the real
// Ad Server's own convention, since they are the actual consumer of
// this value — flagged explicitly so this isn't silently presented as
// an independently-confirmed IAB standard constant.
export const IAB_TAXONOMY_VERSION = '3.1';
export const IAB_TAXONOMY_NAME = 'IAB_CONTENT'; // per the Ad Server spec's own `taxonomy` field — "Ne pas utiliser la taxonomie des produits annonceurs"
export const IAB_CATTAX = 9; // per the Ad Server's own spec — see the header comment above for why this isn't independently re-verified against a universal enum

export const IAB_CATEGORIES = [
  { code: '640', label: 'Television' },
  { code: '324', label: 'Movies' },
  { code: '338', label: 'Music' },
  { code: 'VKIV56', label: 'Nature' },
  { code: '325', label: 'Action/Adventure' },
  { code: '641', label: 'Animation & Anime' },
  { code: '44', label: 'Biographies' },
  { code: '646', label: 'Comedy' },
  { code: '332', label: 'Documentary' },
  { code: '647', label: 'Drama' },
  { code: '648', label: 'Factual' },
  { code: '645', label: 'Family/Children' },
  { code: '335', label: 'Fantasy' },
  { code: 'EZWB7V', label: 'History' },
  { code: '649', label: 'Holiday' },
  { code: '336', label: 'Horror' },
  { code: 'TIFQA5', label: 'Lifestyle' },
  { code: '650', label: 'Music Video' },
  { code: '156', label: 'Musical' },
  { code: '331', label: 'Mystery' },
  { code: '651', label: 'Reality TV' },
  { code: '326', label: 'Romance' },
  { code: '652', label: 'Science Fiction' },
  { code: '642', label: 'Soap Opera' },
  { code: '643', label: 'Special Interest (Indie/Art House)' },
  { code: 'A0AH3G', label: 'Talk Show' },
  { code: 'KHPC5A', label: 'True Crime' },
  { code: 'KHPC6A', label: 'Western' },
  { code: '51', label: 'Young Adult' },
  { code: '700', label: 'Thriller' },
  { code: '483', label: 'Sports' },
  { code: '386', label: 'Politics' },
  { code: '8YPBBL', label: 'Civic affairs' },
  { code: '387', label: 'Elections' },
  { code: '388', label: 'Political Issues & Policy' },
  { code: '389', label: 'War and Conflicts' },
  { code: '432', label: 'Pop Culture' },
  { code: '440', label: 'Humor and Satire' },
  { code: '8VZQHL', label: 'Events' },
  { code: '162', label: 'Awards Shows' },
  { code: '464', label: 'Science' },
  { code: '552', label: 'Style & Fashion' },
  { code: '653', label: 'Travel' },
  { code: '453', label: 'Religion & Spirituality' },
  { code: '210', label: 'Food & Drink' },
  { code: '286', label: 'Medical Health' },
  { code: '132', label: 'Education' },
];

const IAB_LOOKUP = new Map(IAB_CATEGORIES.map((c) => [c.code, c.label]));

export function iabLabelForCode(code) {
  return IAB_LOOKUP.get(code) || null;
}

// Editorial category (free text, lowercased+trimmed for the lookup
// key) -> IAB 3.1 code(s). A flat object, deliberately, not branching
// logic — the single place to extend when a new real category string
// shows up. This is a genuinely APPROXIMATE first pass, not a
// validated industry mapping: European TV genre labels don't map
// cleanly onto IAB's own (originally US web-content-focused)
// categories. The real safety net is manual override per title
// (models/content-iab-tags.js), not an attempt at a perfect
// automatic mapping here. Re-derived from the same real-category set
// the 2.2 mapping covered, now with 3.1's own ids — 'talk-show' gets
// a genuinely precise match for the first time (A0AH3G, "Talk Show"),
// which 2.2 could only approximate with the generic "Arts &
// Entertainment".
export const EDITORIAL_CATEGORY_TO_IAB = {
  'fiction': ['647'], // Drama
  'documentaire': ['332'], // Documentary
  'divertissement': ['640'], // Television
  'divertissement & magazine': ['640'],
  'magazine': ['640'],
  'spectacle vivant': ['338'], // Music
  'musique': ['338'],
  'talk-show': ['A0AH3G'], // Talk Show
  'talk show': ['A0AH3G'],
  'actualité': ['386'], // Politics
  'actualités': ['386'],
  'information': ['386'],
  'news magazine': ['386'], // real category seen on Ina 70 (INA archive metadata) — same bucket as actualité/information, closest available proxy since 3.1 has no dedicated News category (see the file header comment above)
  'sport': ['483'],
  'sports': ['483'],
  'sciences': ['464'], // Science
  'science': ['464'],
  'nature': ['VKIV56'], // Nature
  'politique': ['386'],
  'société': ['8YPBBL'], // Civic affairs
  'mode': ['552'], // Style & Fashion
  'voyage': ['653'], // Travel
  'cuisine': ['210'], // Food & Drink
  'religion': ['453'], // Religion & Spirituality
};

function normalizeEditorialCategory(raw) {
  return String(raw || '').trim().toLowerCase();
}

/**
 * Maps a list of raw editorial category strings (as already stored
 * on programs.category, a JSON array) to a deduplicated list of
 * {taxonomy_version, code, label} IAB tags. A category with no known
 * mapping is silently skipped, not an error — it simply contributes
 * nothing, rather than blocking the whole mapping for a title that
 * has at least one recognized category alongside it.
 *
 * @param {string[]} categories
 * @returns {Array<{taxonomy_version: string, code: string, label: string}>}
 */
export function mapEditorialCategoriesToIab(categories) {
  const codes = new Set();
  for (const raw of categories || []) {
    const key = normalizeEditorialCategory(raw);
    const mapped = EDITORIAL_CATEGORY_TO_IAB[key];
    if (mapped) for (const code of mapped) codes.add(code);
  }
  return [...codes].map((code) => ({
    taxonomy_version: IAB_TAXONOMY_VERSION,
    code,
    label: iabLabelForCode(code),
  }));
}
