// programs-write.js — écriture d'une analyse dans D1 (insertPrograms). Voir models/programs.js (façade) pour l'ensemble.
// (Extrait de models/programs.js en 1.10.86 — aucun changement de comportement.)


/**
 * Batch-inserts every program from one check as a single D1 batch —
 * far cheaper than one INSERT per program for a feed with hundreds of
 * entries. Never throws on partial failure of the surrounding request:
 * callers should wrap this in ctx.waitUntil(...).catch(() => {}), same
 * as every other best-effort side write in this codebase (sources
 * upsert, KV touches).
 *
 * channelUuid is the app's own canonical channel identifier — a
 * memorized source record's own `id` (already a real
 * crypto.randomUUID(), see models/sources.js), resolved by the caller
 * BEFORE calling this (runCheckAndPersist resolves it via upsertSource's
 * own return value; see migrations/0007_channel_uuid.sql for why this
 * exists at all — Cédric's explicit request that channel_id, whose
 * format varies by provider with no uniqueness guarantee, stop being
 * the join/filter key). Nullable: a check run from pasted content (no
 * URL) never creates a source record, so there's no stable UUID to
 * resolve for that ad-hoc case — a real, honest NULL, not a bug.
 * channelId itself is UNCHANGED here — still written, still exactly
 * what it always was, just no longer what any query joins/filters on.
 */
export async function insertPrograms(db, { programs, channelId, channelUuid, channelName, provider, format, sourceUrl, checkedAt }) {
  if (!programs || !programs.length) return { inserted: 0 };

  // Cédric, 2026-09-07: "base la déduplication sur les horaires
  // seuls" — real production evidence (Canal 32) showed the exact
  // same real broadcast slot reported with a genuinely different
  // title between checks (title/subtitle literally swapped), so a
  // title-inclusive key here missed those as "different programs"
  // even though they share the identical real start/end. Two
  // genuinely different real programs sharing the identical exact
  // start AND end on one real channel is realistically never true for
  // a linear EPG (a channel airs one program at a time) — a far safer
  // signal than title, which the real feed evidence shows can
  // genuinely vary between checks for the same real broadcast.
  const seen = new Set();
  const deduped = [];
  let duplicatesSkipped = 0;
  for (const p of programs) {
    // \u0000 as a separator, not a plain string concat — a real start
    // value ending right where an end value begins could otherwise
    // produce a genuine false-positive collision with a naive '+'
    // join; a null byte can never appear in a real ISO timestamp, so
    // this is a genuinely safe, unambiguous composite key.
    const key = (p.start || '') + '\u0000' + (p.end || '');
    if (seen.has(key)) {
      duplicatesSkipped++;
      continue;
    }
    seen.add(key);
    deduped.push(p);
  }

  const stmt = db.prepare(
    `INSERT INTO programs
      (channel_id, channel_uuid, channel_name, provider, format, source_url, uid, id_scheme, title, subtitle, description, category, start_at, end_at, duration_seconds, image_url, language, checked_at, has_error, series_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  );

  const batch = deduped.map((p) =>
    stmt.bind(
      channelId || null,
      channelUuid || null,
      channelName || null,
      provider || null,
      format || null,
      sourceUrl || null,
      p.uid || null,
      p.id_scheme || null,
      p.title || null,
      p.subtitle || null,
      p.description || null,
      p.category && p.category.length ? JSON.stringify(p.category) : null,
      p.start || null,
      p.end || null,
      p.duration_seconds ?? null,
      p.image_url || null,
      p.language || null,
      checkedAt,
      // has_error: caller (routes/doctor.js) computes this from Doctor's
      // ERROR_SEVERITY_FLAGS before calling insertPrograms — null here
      // means "not computed", not "no error" (see migrations/0003).
      p.has_error != null ? (p.has_error ? 1 : 0) : null,
      // Ad Server request (2026-09-08), migrations/0017.
      p.series_id || null
    )
  );

  await db.batch(batch);
  return { inserted: batch.length, duplicatesSkipped };
}
