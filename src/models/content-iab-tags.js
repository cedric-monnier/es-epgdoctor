// models/content-iab-tags.js — CRUD and auto-mapping orchestration
// for content-level IAB Content Taxonomy tags (migrations/0010).
// Keyed by (channel_id, title) per Cédric's explicit decision — a
// recurring title always keeps the same tags, tagging happens once
// per title, never once per individual airing.

import { mapEditorialCategoriesToIab, IAB_TAXONOMY_VERSION } from '../lib/iab-taxonomy.js';
import { listKeywordRules, matchKeywordRules } from './iab-keyword-rules.js';

const TITLE_SCAN_LIMIT = 5000; // same order-of-magnitude cap as DNA_QUERY_LIMIT elsewhere in this app — a channel's own distinct-title count is always far smaller than its program-row count, this just bounds the underlying scan

/**
 * Reads every distinct title for a channel from the existing programs
 * table, along with which editorial categories (programs.category, a
 * JSON array) appear most often alongside it — the dominant
 * category(ies) for that title, used as the input to automatic IAB
 * mapping. A title with genuinely tied top categories returns all of
 * them (rare in practice, but not silently dropped).
 */
/**
 * Reads every distinct title for a channel from the existing programs
 * table, along with which editorial categories (programs.category, a
 * JSON array) appear most often alongside it — the dominant
 * category(ies) for that title, used as the input to automatic IAB
 * mapping. A title with genuinely tied top categories returns all of
 * them (rare in practice, but not silently dropped).
 *
 * Also returns subtitle — the input to the keyword-rule fallback path
 * (runAutoMapForChannel, models/iab-keyword-rules.js) for titles with
 * no usable category at all. Unlike category, subtitle needs no
 * "dominant value" logic: a distinct title string here (e.g. "Le
 * Journal - 25/08/2026", the date baked into the title itself for
 * archive content like Ina 70) is already a single, stable airing —
 * every row sharing that exact title carries the exact same subtitle,
 * never a genuinely varying one to reconcile. Simply the most
 * recently seen value.
 */
export async function listDistinctTitlesWithCategories(db, channelId) {
  if (!channelId) return [];
  const res = await db
    .prepare(`SELECT title, category, subtitle, checked_at FROM programs WHERE channel_id = ? AND title IS NOT NULL AND title != '' ORDER BY checked_at DESC LIMIT ?`)
    .bind(channelId, TITLE_SCAN_LIMIT)
    .all();

  const byTitle = new Map();
  const subtitleByTitle = new Map(); // first row seen per title wins — rows are already ordered checked_at DESC, so that's the most recent
  for (const row of res.results || []) {
    const title = row.title;
    if (!byTitle.has(title)) byTitle.set(title, new Map());
    if (!subtitleByTitle.has(title)) subtitleByTitle.set(title, row.subtitle || null);
    const categoryCounts = byTitle.get(title);
    let categories = [];
    try {
      categories = JSON.parse(row.category || '[]');
    } catch {
      categories = [];
    }
    for (const c of categories) {
      categoryCounts.set(c, (categoryCounts.get(c) || 0) + 1);
    }
  }

  return [...byTitle.entries()].map(([title, categoryCounts]) => {
    let maxCount = 0;
    for (const c of categoryCounts.values()) if (c > maxCount) maxCount = c;
    const dominantCategories = maxCount > 0
      ? [...categoryCounts.entries()].filter(([, c]) => c === maxCount).map(([cat]) => cat)
      : [];
    return { title, categories: dominantCategories, subtitle: subtitleByTitle.get(title) };
  });
}

/** Reads the stored tags for one title, or null if it's never been tagged at all. */
export async function getContentIabTags(db, channelId, title) {
  if (!channelId || !title) return null;
  const res = await db
    .prepare(`SELECT channel_id, title, iab_tags, source, updated_at FROM content_iab_tags WHERE channel_id = ? AND title = ?`)
    .bind(channelId, title)
    .all();
  const row = (res.results || [])[0];
  if (!row) return null;
  return {
    channel_id: row.channel_id,
    title: row.title,
    iab_tags: JSON.parse(row.iab_tags || '[]'),
    source: row.source,
    updated_at: row.updated_at,
  };
}

/** Lists every tagged title for a channel — the admin view's own data source. */
export async function listContentIabTagsForChannel(db, channelId) {
  if (!channelId) return [];
  const res = await db
    .prepare(`SELECT channel_id, title, iab_tags, source, updated_at FROM content_iab_tags WHERE channel_id = ? ORDER BY title ASC`)
    .bind(channelId)
    .all();
  return (res.results || []).map((row) => ({
    channel_id: row.channel_id,
    title: row.title,
    iab_tags: JSON.parse(row.iab_tags || '[]'),
    source: row.source,
    updated_at: row.updated_at,
  }));
}

// Cloudflare D1's real bound-parameter ceiling is 100 per query — NOT
// SQLite's usual 999 (confirmed: https://developers.cloudflare.com/d1/platform/limits/,
// and D1's own runtime literally calls sqlite3_limit(db,
// SQLITE_LIMIT_VARIABLE_NUMBER, 100)). Ad Server, 2026-08-25: "D1_ERROR:
// too many SQL variables at offset 286: SQLITE_ERROR pour la chaine
// Konbini" — a real channel with enough distinct titles in its
// requested window to blow straight through it (1 bound param for
// channel_id + one per title, uncapped). 90 per chunk, not 99 —
// deliberate headroom, not the exact ceiling, so a future caller
// adding one more fixed param here never silently reintroduces this
// same failure at the boundary.
const TITLE_CHUNK_SIZE = 90;

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/**
 * Batch lookup for a set of titles at once — the API-facing read
 * path (routes/v1-api.js's own get_channel_programs enrichment,
 * lib/mcp-server.js's own tool) needs this, not one query per
 * program in a response that could carry dozens of them. Returns a
 * Map<title, tagsArray> — a title with no stored tags simply isn't a
 * key in the map, left for the caller to default to [] rather than
 * baked in here.
 */
export async function getContentIabTagsForTitles(db, channelId, titles) {
  const map = new Map();
  if (!channelId || !titles || !titles.length) return map;
  const uniqueTitles = [...new Set(titles)];
  const batches = await Promise.all(
    chunk(uniqueTitles, TITLE_CHUNK_SIZE).map((batch) => {
      const placeholders = batch.map(() => '?').join(',');
      return db
        .prepare(`SELECT title, iab_tags FROM content_iab_tags WHERE channel_id = ? AND title IN (${placeholders})`)
        .bind(channelId, ...batch)
        .all();
    })
  );
  for (const res of batches) {
    for (const row of res.results || []) {
      map.set(row.title, JSON.parse(row.iab_tags || '[]'));
    }
  }
  return map;
}

/**
 * Same batch lookup as getContentIabTagsForTitles, but also carries
 * `source` ('auto' | 'manual') per title — needed by the Ad Server V7
 * context endpoint (/v1/api/channels/context, routes/v1-api.js),
 * whose own iab.tags[].source field the existing function's plain
 * {code,label} shape doesn't carry. A separate function rather than
 * changing the existing one's return shape, which the already-shipped
 * /v1/api/channels/programs enrichment and the MCP tool both already
 * depend on exactly as it is.
 */
export async function getContentIabTagsWithSourceForTitles(db, channelId, titles) {
  const map = new Map(); // title -> { tags: [...], source: 'auto'|'manual' }
  if (!channelId || !titles || !titles.length) return map;
  const uniqueTitles = [...new Set(titles)];
  const batches = await Promise.all(
    chunk(uniqueTitles, TITLE_CHUNK_SIZE).map((batch) => {
      const placeholders = batch.map(() => '?').join(',');
      return db
        .prepare(`SELECT title, iab_tags, source FROM content_iab_tags WHERE channel_id = ? AND title IN (${placeholders})`)
        .bind(channelId, ...batch)
        .all();
    })
  );
  for (const res of batches) {
    for (const row of res.results || []) {
      map.set(row.title, { tags: JSON.parse(row.iab_tags || '[]'), source: row.source });
    }
  }
  return map;
}

/**
 * Upserts tags for one title. `source` must be 'auto' or 'manual' —
 * the caller decides which; this function never infers it.
 */
export async function setContentIabTags(db, { channelId, title, tags, source }) {
  if (!channelId || !title) throw new Error('channelId et title sont requis.');
  if (source !== 'auto' && source !== 'manual') throw new Error(`source invalide : "${source}" (attendu "auto" ou "manual").`);
  const updatedAt = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO content_iab_tags (channel_id, title, iab_tags, source, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(channel_id, title) DO UPDATE SET
         iab_tags = excluded.iab_tags,
         source = excluded.source,
         updated_at = excluded.updated_at`
    )
    .bind(channelId, title, JSON.stringify(tags || []), source, updatedAt)
    .run();
  return { channel_id: channelId, title, iab_tags: tags || [], source, updated_at: updatedAt };
}

/**
 * Applies the SAME tags to MANY titles at once — Cédric, 2026-08-25
 * (memocar, an EPG with no exploitable category data at all):
 * "il faudrait une option pour mapper tous sur une categorie à
 * choisir." Doing this one title at a time through setContentIabTags
 * (99 separate requests for memocar's own real untagged count) would
 * be slow, fragile (a mid-run failure leaves a genuinely unclear
 * partial state), and noisy in the audit trail. `db.batch()` here
 * runs every upsert as one real atomic D1 transaction — either every
 * title gets tagged, or none do, never half.
 */
export async function setContentIabTagsBulk(db, { channelId, titles, tags, source }) {
  if (!channelId || !titles || !titles.length) throw new Error('channelId et titles (tableau non vide) sont requis.');
  if (source !== 'auto' && source !== 'manual') throw new Error(`source invalide : "${source}" (attendu "auto" ou "manual").`);
  const updatedAt = new Date().toISOString();
  const tagsJson = JSON.stringify(tags || []);
  const uniqueTitles = [...new Set(titles)];
  const statements = uniqueTitles.map((title) =>
    db
      .prepare(
        `INSERT INTO content_iab_tags (channel_id, title, iab_tags, source, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(channel_id, title) DO UPDATE SET
           iab_tags = excluded.iab_tags,
           source = excluded.source,
           updated_at = excluded.updated_at`
      )
      .bind(channelId, title, tagsJson, source, updatedAt)
  );
  await db.batch(statements);
  return { channel_id: channelId, tagged_count: uniqueTitles.length, iab_tags: tags || [], source, updated_at: updatedAt };
}

/**
 * Runs automatic IAB mapping for every distinct title on a channel
 * that doesn't ALREADY have a 'manual' tag set — re-running this
 * (e.g. after new episodes air with a slightly different editorial
 * category mix) must never silently overwrite a manual correction
 * someone already made. A title with no recognized editorial
 * category at all is skipped (mapEditorialCategoriesToIab returns an
 * empty array), not written as an empty tag set — nothing useful to
 * record yet, and skipping keeps it eligible for a real mapping the
 * next time this runs, rather than looking "already handled".
 *
 * @returns {{ mapped: number, skipped_manual: number, skipped_no_match: number }}
 */
/**
 * Runs automatic mapping for every title on the channel that doesn't
 * already carry a manual tag. Two paths, in strict order — category
 * is always tried first, keyword rules only when it yields nothing:
 *   1. mapEditorialCategoriesToIab (lib/iab-taxonomy.js) against the
 *      title's own dominant editorial category — the PRIMARY path, a
 *      provider-controlled structured vocabulary, more reliable by
 *      construction than free text.
 *   2. matchKeywordRules (models/iab-keyword-rules.js) against
 *      title+subtitle combined — a FALLBACK, only consulted when the
 *      title has no usable category at all. Never layered on top of
 *      an already-successful category match, so a title that already
 *      resolved reliably never picks up extra keyword-matching noise.
 * Both paths write source:'auto' — from the outside, a keyword-
 * matched tag and a category-matched one are equally deterministic,
 * equally non-AI, and equally subject to the same manual-override
 * protection below. mapped_by_category/mapped_by_keyword are reported
 * separately in the result purely for visibility into which path did
 * the work, not because the stored tag itself is marked differently.
 */
export async function runAutoMapForChannel(db, channelId) {
  const titles = await listDistinctTitlesWithCategories(db, channelId);
  const existing = await listContentIabTagsForChannel(db, channelId);
  const manualTitles = new Set(existing.filter((e) => e.source === 'manual').map((e) => e.title));
  const keywordRules = await listKeywordRules(db);

  let mapped = 0;
  let mappedByCategory = 0;
  let mappedByKeyword = 0;
  let skippedManual = 0;
  let skippedNoMatch = 0;

  for (const { title, categories, subtitle } of titles) {
    if (manualTitles.has(title)) {
      skippedManual++;
      continue;
    }
    let tags = mapEditorialCategoriesToIab(categories);
    let viaKeyword = false;
    if (!tags.length && keywordRules.length) {
      const text = [title, subtitle].filter(Boolean).join(' ');
      const keywordMatches = matchKeywordRules(text, keywordRules);
      if (keywordMatches.length) {
        tags = keywordMatches.map((t) => ({ taxonomy_version: IAB_TAXONOMY_VERSION, code: t.code, label: t.label }));
        viaKeyword = true;
      }
    }
    if (!tags.length) {
      skippedNoMatch++;
      continue;
    }
    await setContentIabTags(db, { channelId, title, tags, source: 'auto' });
    mapped++;
    if (viaKeyword) mappedByKeyword++; else mappedByCategory++;
  }

  return {
    mapped,
    mapped_by_category: mappedByCategory,
    mapped_by_keyword: mappedByKeyword,
    skipped_manual: skippedManual,
    skipped_no_match: skippedNoMatch,
  };
}
