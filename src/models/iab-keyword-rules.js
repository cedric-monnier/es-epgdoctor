// models/iab-keyword-rules.js — CRUD for the admin-managed keyword ->
// IAB code fallback table (migrations/0013). See that migration's own
// header for why this exists and how it relates to
// EDITORIAL_CATEGORY_TO_IAB (lib/iab-taxonomy.js): a genuinely
// separate, secondary path, never layered on top of an already-
// successful category match.

/** Every stored rule, alphabetical by keyword for a predictable admin listing. */
export async function listKeywordRules(db) {
  const res = await db
    .prepare(`SELECT id, keyword, iab_code, iab_label, created_at FROM iab_keyword_rules ORDER BY keyword ASC`)
    .all();
  return res.results || [];
}

/**
 * Adds one rule. keyword is normalized (trimmed, lowercased) before
 * storage — matchKeywordRules itself also lowercases the text it
 * searches, so this isn't strictly required for correctness, but it
 * keeps the UNIQUE(keyword) constraint meaningful (without this,
 * "Pédiatrie" and "pédiatrie" could both be stored as if they were
 * different rules, silently fragmenting what should be one).
 * iabCode/iabLabel are the caller's responsibility to validate against
 * the real IAB_CATEGORIES catalogue BEFORE calling this — this
 * function stores what it's given, same posture as
 * setContentIabTags's own caller-validates-first convention.
 */
export async function addKeywordRule(db, { keyword, iabCode, iabLabel }) {
  const normalizedKeyword = String(keyword || '').trim().toLowerCase();
  const createdAt = new Date().toISOString();
  await db
    .prepare(`INSERT INTO iab_keyword_rules (keyword, iab_code, iab_label, created_at) VALUES (?, ?, ?, ?)`)
    .bind(normalizedKeyword, iabCode, iabLabel, createdAt)
    .run();
  return { keyword: normalizedKeyword, iab_code: iabCode, iab_label: iabLabel, created_at: createdAt };
}

export async function deleteKeywordRule(db, id) {
  await db.prepare(`DELETE FROM iab_keyword_rules WHERE id = ?`).bind(id).run();
}

/**
 * Pure matching function — given a title's own combined text (title +
 * subtitle, same fields extractWords already reads in lib/dna.js,
 * minus description which is confirmed empty for every real title
 * this fallback path exists for) and the full rule set, returns every
 * IAB tag whose keyword appears as a case-insensitive substring.
 * Deliberately simple substring matching, not word-boundary-aware or
 * regex-based — predictable and easy for a non-technical rule author
 * to reason about ("does this text contain this word"), matching the
 * same posture as EDITORIAL_CATEGORY_TO_IAB's own plain-object
 * simplicity. A title can match several different rules at once —
 * each contributes its own tag, never deduplicated to one.
 */
export function matchKeywordRules(text, rules) {
  if (!text || !rules || !rules.length) return [];
  const lower = text.toLowerCase();
  const matched = [];
  for (const rule of rules) {
    if (rule.keyword && lower.includes(rule.keyword)) {
      matched.push({ code: rule.iab_code, label: rule.iab_label });
    }
  }
  return matched;
}
