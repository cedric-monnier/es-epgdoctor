-- 0013_iab_keyword_rules.sql — a persisted, human-curated keyword ->
-- IAB code mapping. Cédric's explicit decision (2026-08-25), after
-- confirming programs.subtitle carries real informative text
-- ("L'insémination artificielle", "50 ans de pédiatrie") for titles
-- whose own programs.category is entirely empty: "pas de LLM à ce
-- stade. mais un outil pour compléter les tables de mapping" — a
-- deterministic, admin-managed rule table, not a hardcoded JS object
-- (EDITORIAL_CATEGORY_TO_IAB, lib/iab-taxonomy.js) requiring a new
-- code deploy every time a new keyword needs adding, and not an LLM
-- classification either.
--
-- Deliberately separate from EDITORIAL_CATEGORY_TO_IAB, never a
-- replacement for it: category-based mapping stays the PRIMARY path
-- (a provider-controlled, structured vocabulary — more reliable than
-- free text by construction). Keyword rules are a FALLBACK, only
-- consulted when a title has no usable category at all (see
-- runAutoMapForChannel, models/content-iab-tags.js, for the exact
-- precedence) — never layered on top of an already-successful
-- category match, to avoid adding keyword-matching noise to titles
-- that already have a reliable, structured signal.
--
-- One target IAB code per keyword (UNIQUE(keyword)) — a title's
-- subtitle can still match SEVERAL different keyword rules at once
-- (e.g. both "pédiatrie" and "médecin" appearing in the same
-- subtitle), each contributing its own tag; what's disallowed is two
-- different rules disagreeing about what ONE keyword itself means.

CREATE TABLE IF NOT EXISTS iab_keyword_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  keyword TEXT NOT NULL,        -- matched case-insensitively as a substring against title+subtitle combined
  iab_code TEXT NOT NULL,       -- must be a real code from IAB_CATEGORIES (lib/iab-taxonomy.js) — validated at write time, never trusted as-is from the client
  iab_label TEXT NOT NULL,      -- snapshot of the label at creation time, for display without a join back to the in-code catalogue
  created_at TEXT NOT NULL,
  UNIQUE(keyword)
);
