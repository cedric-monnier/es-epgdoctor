// routes/iab-keyword-rules.js — /admin/iab-keyword-rules/* — the
// admin management surface Cédric asked for (2026-08-25): "pas de LLM
// à ce stade. mais un outil pour compléter les tables de mapping."
// Master-only, gated in index.js — same convention as every other
// /admin/* route in this app.

import { listKeywordRules, addKeywordRule, deleteKeywordRule } from '../models/iab-keyword-rules.js';
import { IAB_CATEGORIES } from '../lib/iab-taxonomy.js';
import { json, requireD1 } from '../lib/http.js';

/**
 * GET /admin/iab-keyword-rules — every stored rule, plus the known
 * IAB catalogue (same shape as /admin/content-iab-tags's own
 * known_iab_categories) so the admin UI can render a dropdown without
 * a second round trip.
 */
export async function handleListKeywordRules(request, env) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const rules = await listKeywordRules(env.DB);
  return json({ rules, known_iab_categories: IAB_CATEGORIES });
}

/**
 * POST /admin/iab-keyword-rules  { "keyword": "...", "iab_code": "..." }
 * The IAB code is validated against the real known catalogue
 * server-side, exactly like handleSetContentIabTags already does for
 * manual tags — never trusted as-is from the client, so a stale or
 * hand-typed code can't silently drift from IAB_CATEGORIES. A
 * duplicate keyword (the table's own UNIQUE constraint) is reported
 * as a clear 409, not a generic 500.
 */
export async function handleAddKeywordRule(request, env) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps JSON invalide.' }, 400);
  }
  const keyword = (body?.keyword || '').trim();
  const iabCode = (body?.iab_code || '').trim();
  if (!keyword || !iabCode) {
    return json({ error: 'Paramètres requis : keyword, iab_code.' }, 400);
  }

  const known = IAB_CATEGORIES.find((c) => c.code === iabCode);
  if (!known) {
    return json({ error: `Code IAB inconnu : "${iabCode}".` }, 400);
  }

  try {
    const created = await addKeywordRule(env.DB, { keyword, iabCode, iabLabel: known.label });
    return json(created, 201);
  } catch (e) {
    if (/UNIQUE/i.test(e.message)) {
      return json({ error: `Une règle existe déjà pour le mot-clé "${keyword.toLowerCase()}".` }, 409);
    }
    throw e;
  }
}

/**
 * DELETE /admin/iab-keyword-rules/:id
 */
export async function handleDeleteKeywordRule(request, env, pathname) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;

  const idRaw = pathname.slice('/admin/iab-keyword-rules/'.length);
  const id = Number(idRaw);
  if (!Number.isInteger(id) || id <= 0) {
    return json({ error: `Identifiant de règle invalide : "${idRaw}".` }, 400);
  }

  await deleteKeywordRule(env.DB, id);
  return json({ deleted: true });
}
