// routes/content-iab-tags.js — /admin/content-iab-tags/* for the
// content-level IAB Content Taxonomy tagging feature (migrations/0010,
// models/content-iab-tags.js). Master-only, gated in index.js — same
// convention as every other /admin/* route in this app, none of these
// handlers re-check isMaster themselves.

import {
  listDistinctTitlesWithCategories,
  listContentIabTagsForChannel,
  setContentIabTags,
  setContentIabTagsBulk,
  runAutoMapForChannel,
} from '../models/content-iab-tags.js';
import { resolveChannelId } from '../models/sources.js';
import { IAB_CATEGORIES, IAB_TAXONOMY_VERSION, mapEditorialCategoriesToIab } from '../lib/iab-taxonomy.js';
import { json, requireD1 } from '../lib/http.js';

/**
 * Wraps the shared resolveChannelId (models/sources.js) with this
 * route file's own env — kept as a thin local helper so the three
 * handlers below don't each have to spell out env.EPGDOCTOR_USERS
 * themselves.
 */
async function resolveChannelIdParam(env, { channelId, channelUuid }) {
  return resolveChannelId(env.EPGDOCTOR_USERS, { channelId, channelUuid });
}

/**
 * GET /admin/content-iab-tags?channel_id=X (ou ?channel_uuid=X) — the
 * admin view's own data source: every already-tagged title (with its
 * tags/source/date) AND every distinct title that exists in the
 * programs table but has no tag yet, so the person can see both
 * what's already handled and what's genuinely left to map, in one
 * call.
 */
export async function handleListContentIabTags(request, env, url) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const { channelId, error } = await resolveChannelIdParam(env, {
    channelId: url.searchParams.get('channel_id'),
    channelUuid: url.searchParams.get('channel_uuid'),
  });
  if (error) return json({ error }, 400);

  const [tagged, allTitles] = await Promise.all([
    listContentIabTagsForChannel(env.DB, channelId),
    listDistinctTitlesWithCategories(env.DB, channelId),
  ]);

  const taggedTitleSet = new Set(tagged.map((t) => t.title));
  const untaggedTitles = allTitles
    .filter((t) => !taggedTitleSet.has(t.title))
    .map((t) => ({ title: t.title, categories: t.categories }));

  // "où puis je gerer les mappings globeaux? [...] il faut ici lister
  // au moins les catégories non mappées pour faciliter le travail. là
  // il faut devner, pointless!" — Cédric, 2026-08-25. For every
  // untagged title, a category is "unmapped" when
  // mapEditorialCategoriesToIab([category]) alone resolves to
  // nothing — checked individually, not as the title's full category
  // list together, so a title with two categories where only one is
  // mapped still correctly shows the OTHER one as the actual gap
  // (though such a title wouldn't be untagged in the first place,
  // since one mapped category already tags it — this only ever
  // surfaces categories that contribute NOTHING today). Titles with
  // a genuinely empty category list (confirmed on Ina 70 — most of
  // them, not a rare edge case) are counted separately: no category
  // mapping can ever fix those, only a keyword rule (on subtitle) or
  // manual tagging can.
  const unmappedCategoryCounts = new Map();
  let untaggedNoCategoryCount = 0;
  for (const t of untaggedTitles) {
    if (!t.categories || !t.categories.length) {
      untaggedNoCategoryCount++;
      continue;
    }
    for (const cat of t.categories) {
      if (!cat) continue;
      if (mapEditorialCategoriesToIab([cat]).length) continue; // this specific category IS already mapped — not a gap
      unmappedCategoryCounts.set(cat, (unmappedCategoryCounts.get(cat) || 0) + 1);
    }
  }
  const unmappedCategories = [...unmappedCategoryCounts.entries()]
    .map(([category, titleCount]) => ({ category, title_count: titleCount }))
    .sort((a, b) => b.title_count - a.title_count);

  return json({
    tagged,
    untagged_titles: untaggedTitles,
    known_iab_categories: IAB_CATEGORIES,
    iab_taxonomy_version: IAB_TAXONOMY_VERSION,
    unmapped_categories: unmappedCategories,
    untagged_no_category_count: untaggedNoCategoryCount,
  });
}

/**
 * POST /admin/content-iab-tags/auto-map  { "channel_id": "..." }  (ou "channel_uuid")
 * Runs automatic mapping for every title on the channel that doesn't
 * already carry a manual tag — see runAutoMapForChannel's own doc for
 * why a manual override is never clobbered by this.
 */
export async function handleAutoMapContentIabTags(request, env) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps JSON invalide.' }, 400);
  }
  const { channelId, error } = await resolveChannelIdParam(env, {
    channelId: (body?.channel_id || '').trim(),
    channelUuid: (body?.channel_uuid || '').trim(),
  });
  if (error) return json({ error }, 400);

  const result = await runAutoMapForChannel(env.DB, channelId);
  return json(result);
}

/**
 * POST /admin/content-iab-tags/set  { "channel_id" (ou "channel_uuid"), "title", "tags": [{code, ...}] }
 * Manual tag assignment for one title — always stored with
 * source:'manual', so a later auto-map run leaves it alone. `tags`
 * are expected as {code} objects at minimum; taxonomy_version/label
 * are filled in server-side from the known catalogue rather than
 * trusted from the client, so a stale or hand-typed label can never
 * drift from the real IAB_CATEGORIES reference data.
 */
export async function handleSetContentIabTags(request, env) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps JSON invalide.' }, 400);
  }
  const { channelId, error: channelError } = await resolveChannelIdParam(env, {
    channelId: (body?.channel_id || '').trim(),
    channelUuid: (body?.channel_uuid || '').trim(),
  });
  if (channelError) return json({ error: channelError }, 400);

  const title = (body?.title || '').trim();
  const rawTags = Array.isArray(body?.tags) ? body.tags : null;
  if (!title || !rawTags) {
    return json({ error: 'Paramètres requis : title, tags (tableau).' }, 400);
  }

  const knownByCode = new Map(IAB_CATEGORIES.map((c) => [c.code, c.label]));
  const tags = [];
  for (const t of rawTags) {
    const code = String(t?.code || '').trim();
    const label = knownByCode.get(code);
    if (!label) {
      return json({ error: `Code IAB inconnu : "${code}".` }, 400);
    }
    tags.push({ taxonomy_version: IAB_TAXONOMY_VERSION, code, label });
  }

  const result = await setContentIabTags(env.DB, { channelId, title, tags, source: 'manual' });
  return json(result);
}

/**
 * Cédric, 2026-08-25 (memocar, an EPG with no exploitable category
 * data at all): "il faudrait une option pour mapper tous sur une
 * categorie à choisir." Applies the SAME tags to a whole batch of
 * titles at once, in a single atomic D1 transaction (setContentIabTagsBulk).
 * A genuine bulk write, never a client-side loop hitting the
 * single-title route dozens of times over.
 */
export async function handleSetContentIabTagsBulk(request, env) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps JSON invalide.' }, 400);
  }
  const { channelId, error: channelError } = await resolveChannelIdParam(env, {
    channelId: (body?.channel_id || '').trim(),
    channelUuid: (body?.channel_uuid || '').trim(),
  });
  if (channelError) return json({ error: channelError }, 400);

  const titles = Array.isArray(body?.titles) ? body.titles.map((t) => String(t || '').trim()).filter(Boolean) : null;
  const rawTags = Array.isArray(body?.tags) ? body.tags : null;
  if (!titles || !titles.length || !rawTags) {
    return json({ error: 'Paramètres requis : titles (tableau non vide), tags (tableau).' }, 400);
  }
  // Cloudflare D1's real bound-parameter ceiling is 100 per query
  // (see models/content-iab-tags.js's own TITLE_CHUNK_SIZE comment,
  // 1.8.28) — db.batch() runs one statement per title, each with its
  // own small, fixed parameter count, so that specific ceiling isn't
  // at risk here the same way an IN(...) query would be. A separate,
  // deliberately generous cap still exists — protects against a
  // client sending an absurd batch by mistake, not a real D1 limit.
  if (titles.length > 2000) {
    return json({ error: 'Trop de titres en une seule fois (max 2000).' }, 400);
  }

  const knownByCode = new Map(IAB_CATEGORIES.map((c) => [c.code, c.label]));
  const tags = [];
  for (const t of rawTags) {
    const code = String(t?.code || '').trim();
    const label = knownByCode.get(code);
    if (!label) {
      return json({ error: `Code IAB inconnu : "${code}".` }, 400);
    }
    tags.push({ taxonomy_version: IAB_TAXONOMY_VERSION, code, label });
  }

  const result = await setContentIabTagsBulk(env.DB, { channelId, titles, tags, source: 'manual' });
  return json(result);
}
