// models/adload.js — D1 persistence for the Ad Load Profile's daily
// avail counts (see migrations/0004_ad_load.sql and lib/adload.js for
// the parsing/stats side of this feature).

/**
 * Upserts one channel's parsed daily rows. Batched as a single D1
 * `.batch()` call, same reasoning as insertPrograms (models/programs.js)
 * — far cheaper than one round trip per row for a multi-week CSV.
 * ON CONFLICT(channel_id, date) overwrites that day's numbers — see
 * the migration's header for why this table is upsert-only rather
 * than insert-only like `programs`. The UNIQUE constraint stays keyed
 * on channel_id (the provider's own raw id), NOT channel_uuid —
 * SQLite/D1 has no ALTER TABLE path to change an existing UNIQUE
 * constraint without recreating the table and copying every row,
 * too risky to do casually against real production data. channel_uuid
 * (see migrations/0007_channel_uuid.sql) is written alongside for
 * every row, ready for read-path queries to filter on, without
 * touching the dedup guarantee that already works correctly today.
 */
export async function upsertAdLoadDaily(db, { channelId, channelUuid, rows }) {
  if (!rows || !rows.length) return { upserted: 0 };

  const importedAt = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO ad_load_daily (channel_id, channel_uuid, date, avails_number, avails_duration_s, imported_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(channel_id, date) DO UPDATE SET
       channel_uuid = excluded.channel_uuid,
       avails_number = excluded.avails_number,
       avails_duration_s = excluded.avails_duration_s,
       imported_at = excluded.imported_at`
  );

  const batch = rows.map((r) => stmt.bind(channelId, channelUuid || null, r.date, r.avails_number, r.avails_duration_s, importedAt));
  await db.batch(batch);
  return { upserted: batch.length };
}

/**
 * All stored daily rows for one channel, oldest first. No date-range
 * filtering in v1 — one row per day makes even a multi-year history
 * trivially small (a few hundred rows at most), so there's no
 * performance case yet for the range-query machinery `programs`
 * needs at per-program granularity. Revisit if/when this actually
 * accumulates years of data.
 */
export async function getAdLoadDaily(db, channelId) {
  if (!channelId) return [];
  const res = await db
    .prepare(`SELECT date, avails_number, avails_duration_s FROM ad_load_daily WHERE channel_id = ? ORDER BY date ASC`)
    .bind(channelId)
    .all();
  return res.results || [];
}

// ---------------------------------------------------------------------
// Hourly ad load — scaffolding for the day×hour "avail pressure"
// heatmap (see lib/adload.js's own header comment on this section for
// why the import format is still provisional).
// ---------------------------------------------------------------------

/** Upserts one channel's parsed hourly rows — same batching/upsert
 * reasoning as upsertAdLoadDaily, keyed on (channel_id, date, hour).
 * Same channel_uuid posture as upsertAdLoadDaily above: written
 * alongside every row, UNIQUE constraint left on channel_id. */
export async function upsertAdLoadHourly(db, { channelId, channelUuid, rows }) {
  if (!rows || !rows.length) return { upserted: 0 };

  const importedAt = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO ad_load_hourly (channel_id, channel_uuid, date, hour, avails_number, avails_duration_s, imported_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(channel_id, date, hour) DO UPDATE SET
       channel_uuid = excluded.channel_uuid,
       avails_number = excluded.avails_number,
       avails_duration_s = excluded.avails_duration_s,
       imported_at = excluded.imported_at`
  );

  const batch = rows.map((r) => stmt.bind(channelId, channelUuid || null, r.date, r.hour, r.avails_number, r.avails_duration_s, importedAt));
  await db.batch(batch);
  return { upserted: batch.length };
}

/**
 * Hourly rows for one channel within [sinceDate, untilDate) — plain
 * YYYY-MM-DD string comparison (ISO date strings compare correctly as
 * strings), mirroring the date-range pattern used elsewhere in this
 * app rather than needing a timestamp column just for this filter.
 */
export async function getAdLoadHourlyRange(db, channelId, sinceDate, untilDate) {
  if (!channelId || !sinceDate || !untilDate) return [];
  const res = await db
    .prepare(`SELECT date, hour, avails_number, avails_duration_s FROM ad_load_hourly WHERE channel_id = ? AND date >= ? AND date < ? ORDER BY date ASC, hour ASC`)
    .bind(channelId, sinceDate, untilDate)
    .all();
  return res.results || [];
}

// ---------------------------------------------------------------------
// Break-level ad load — the next granularity up from hourly, and the
// piece that actually unlocks a real per-content ad exposure
// cross-reference (join break_start against a program's start/end
// window) instead of the hourly-bucket approximation
// buildContentAdEnvironment (lib/content-intelligence.js) currently
// has to settle for. See lib/adload.js's own header comment on
// parseAdLoadBreaksCsv/migrations/0006_ad_load_breaks.sql for why the
// import format is still provisional, and
// scripts/gen-ad-load-breaks-fixture.mjs for the self-generated
// synthetic fixture this was built and tested against ahead of a real
// OKAST export existing.
// ---------------------------------------------------------------------

/**
 * Upserts one channel's parsed break rows — same batching/upsert
 * reasoning as upsertAdLoadHourly, keyed on (channel_id, break_start)
 * rather than a coarser date/hour bucket, since break_start is itself
 * already the natural per-row identity at this granularity.
 * avails_number is nullable (see parseAdLoadBreaksCsv's own doc on why
 * it's optional) — passed straight through as-is, D1 stores NULL for
 * a JS null/undefined without needing a separate branch here. Same
 * channel_uuid posture as the other two upserts above.
 *
 * stable_id (migrations/0011) is generated fresh for every row here,
 * but only ever WRITES on a real INSERT — the ON CONFLICT clause uses
 * COALESCE(ad_load_breaks.stable_id, excluded.stable_id) so an
 * existing row's own stable_id always wins over the freshly-generated
 * one this call happened to produce, keeping the same break's
 * identity stable across every re-import that doesn't change its own
 * break_start (see the migration's own header for the real,
 * documented limitation when break_start itself IS corrected).
 * okast_break_id is the opposite: always updatable (plain
 * excluded-wins-if-present), reserved for OKAST's own future
 * persistent ID — not yet parsed from any real file as of this
 * writing (Cédric confirmed 2026-08-25: announced, not yet shipped).
 */
export async function upsertAdLoadBreaks(db, { channelId, channelUuid, rows, preserveAvails = false }) {
  if (!rows || !rows.length) return { upserted: 0 };

  const importedAt = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO ad_load_breaks (channel_id, channel_uuid, date, break_start, break_duration_s, avails_number, break_name, stable_id, okast_break_id, imported_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(channel_id, break_start) DO UPDATE SET
       channel_uuid = excluded.channel_uuid,
       date = excluded.date,
       break_duration_s = excluded.break_duration_s,
       avails_number = ${preserveAvails ? 'COALESCE(excluded.avails_number, ad_load_breaks.avails_number)' : 'excluded.avails_number'},
       break_name = excluded.break_name,
       stable_id = COALESCE(ad_load_breaks.stable_id, excluded.stable_id),
       okast_break_id = COALESCE(excluded.okast_break_id, ad_load_breaks.okast_break_id),
       imported_at = excluded.imported_at`
  );

  const batch = rows.map((r) => stmt.bind(
    channelId, channelUuid || null, r.date, r.break_start, r.break_duration_s, r.avails_number ?? null, r.break_name ?? null,
    crypto.randomUUID(), r.okast_break_id ?? null, importedAt
  ));
  await db.batch(batch);
  return { upserted: batch.length };

}

/**
 * Break rows for one channel within [sinceIso, untilIso) — compared
 * directly against break_start (a full timestamp, not just a date
 * bucket like getAdLoadHourlyRange's own sinceDate/untilDate), since
 * this is the granularity where "which program was airing when this
 * break started" actually needs the precise instant, not just the day.
 */
export async function getAdLoadBreaksRange(db, channelId, sinceIso, untilIso) {
  if (!channelId || !sinceIso || !untilIso) return [];
  const res = await db
    .prepare(`SELECT date, break_start, break_duration_s, avails_number, break_name, stable_id, okast_break_id FROM ad_load_breaks WHERE channel_id = ? AND break_start >= ? AND break_start < ? ORDER BY break_start ASC`)
    .bind(channelId, sinceIso, untilIso)
    .all();
  return res.results || [];
}

// Real overlap on both ends, not just break_start >= since — a break
// that STARTS before `since` but genuinely runs into the requested
// window (its own break_start + break_duration_s extends past
// `since`) must still be returned, per the Ad Server V7 context
// endpoint spec's own explicit rule ("tout programme ou break connu
// qui chevauche la fenêtre doit être retourné"), same overlap
// discipline queryProgramsForContext already applies to programs.
//
// SQLite can't add a REAL seconds duration to a TEXT ISO timestamp in
// a WHERE clause without a real datetime() conversion on every row —
// rather than pay that cost, the SQL side only applies a generous
// safety margin (a break starting more than 24h before `since` could
// never realistically still be running by `since` — no real ad break
// runs anywhere near that long), and the PRECISE overlap check runs
// in JS afterward on that already-small candidate set.
const CONTEXT_BREAK_LOOKBACK_MS = 24 * 60 * 60 * 1000;

export async function getAdLoadBreaksForContext(db, channelId, sinceIso, untilIso) {
  if (!channelId || !sinceIso || !untilIso) return [];
  const lookbackIso = new Date(Date.parse(sinceIso) - CONTEXT_BREAK_LOOKBACK_MS).toISOString();
  const res = await db
    .prepare(`SELECT break_start, break_duration_s, stable_id, okast_break_id, imported_at FROM ad_load_breaks WHERE channel_id = ? AND break_start >= ? AND break_start < ? ORDER BY break_start ASC`)
    .bind(channelId, lookbackIso, untilIso)
    .all();
  const sinceMs = Date.parse(sinceIso);
  return (res.results || []).filter((r) => {
    const startMs = Date.parse(r.break_start);
    const endMs = startMs + (r.break_duration_s || 0) * 1000;
    return endMs > sinceMs;
  });
}

/**
 * Every stored break row for one channel, no date-range filtering —
 * mirrors getAdLoadDaily's own "no range filtering in v1" stance
 * above (a channel's break history is bounded by the same forces that
 * keep ad_load_daily small: 90-day retention, one channel's own
 * volume). Feeds the daily Ad Load Profile's own merge-with-breaks
 * logic (buildAdLoadResponsePayload, routes/adload.js) — that card
 * covers the channel's ENTIRE stored history, not a single week like
 * the hourly heatmap, so there's no natural [since, until) window to
 * pass here the way getAdLoadBreaksRange needs one.
 */
export async function getAllAdLoadBreaks(db, channelId) {
  if (!channelId) return [];
  const res = await db
    .prepare(`SELECT date, break_start, break_duration_s, avails_number, break_name, stable_id, okast_break_id FROM ad_load_breaks WHERE channel_id = ? ORDER BY break_start ASC`)
    .bind(channelId)
    .all();
  return res.results || [];
}

/**
 * Deletes EVERY imported Ad Load row for one channel across all three
 * tables (daily, hourly, breaks) — the "start over" button Cédric
 * asked for. Deletes by channel_id (the provider's own raw id, still
 * always populated even on rows imported before migrations/0007's
 * channel_uuid existed) rather than channel_uuid, so nothing already
 * in production is missed just because it predates the uuid backfill.
 * Irreversible — the caller (routes/adload.js) requires the master
 * key and the client requires an explicit confirmation before ever
 * reaching this function.
 * @returns per-table row counts actually deleted, for an honest
 *   confirmation message rather than a bare "done".
 */
export async function deleteAllAdLoadForChannel(db, channelId) {
  if (!channelId) return { daily: 0, hourly: 0, breaks: 0 };
  const [daily, hourly, breaks] = await Promise.all([
    db.prepare(`DELETE FROM ad_load_daily WHERE channel_id = ?`).bind(channelId).run(),
    db.prepare(`DELETE FROM ad_load_hourly WHERE channel_id = ?`).bind(channelId).run(),
    db.prepare(`DELETE FROM ad_load_breaks WHERE channel_id = ?`).bind(channelId).run(),
  ]);
  return {
    daily: (daily.meta && daily.meta.changes) || 0,
    hourly: (hourly.meta && hourly.meta.changes) || 0,
    breaks: (breaks.meta && breaks.meta.changes) || 0,
  };
}

/**
 * The channel's own earliest known EPG program start, or null if it
 * has no program history in D1 at all yet. Feeds the import routes'
 * own filter against ad-load data older than any EPG this app has
 * ever seen for the channel — Cédric's own observation: importing ad
 * data for a period with zero EPG to cross-reference it against is
 * useless, every cross-reference feature in this app (buildDailyEpgProfile,
 * buildContentAdExposure, buildContentAdEnvironment, checkEpgCoverageWarning)
 * needs EPG on the same dates to mean anything. Best-effort — a query
 * failure returns null (no filtering applied) rather than blocking
 * the import over a supplementary safeguard.
 */
export async function getEarliestEpgDate(db, channelId) {
  if (!channelId) return null;
  try {
    const res = await db.prepare(`SELECT MIN(start_at) as earliest FROM programs WHERE channel_id = ?`).bind(channelId).all();
    const earliest = res.results && res.results[0] && res.results[0].earliest;
    return earliest || null;
  } catch {
    return null;
  }
}

/**
 * Supprime les coupures d'une chaîne dont break_start ∈ [minIso, maxIso].
 * Sert au remplacement d'une plage lors d'un réimport corrigé du fuseau
 * (1.9.91) : les anciennes lignes, stockées avec 2 h de décalage, n'ont pas
 * la même clé (channel_id, break_start) que les nouvelles et resteraient en
 * doublon sans ce nettoyage.
 */
export async function deleteAdLoadBreaksInRange(db, channelId, minIso, maxIso) {
  if (!channelId || !minIso || !maxIso) return { deleted: 0 };
  const r = await db
    .prepare(`DELETE FROM ad_load_breaks WHERE channel_id = ? AND break_start >= ? AND break_start <= ?`)
    .bind(channelId, minIso, maxIso)
    .run();
  return { deleted: (r.meta && r.meta.changes) || 0 };
}

/**
 * Supprime des coupures précises (clé channel_id + break_start). Sert à la synchro OKAST
 * (lib/okast-adbreaks.js) : une coupure future qui a disparu de la grille ne doit pas rester en base.
 * Par lots, pour ne jamais dépasser la limite d'une requête D1.
 */
export async function deleteAdLoadBreaksByStarts(db, channelId, starts) {
  if (!channelId || !starts || !starts.length) return { deleted: 0 };
  const stmt = db.prepare(`DELETE FROM ad_load_breaks WHERE channel_id = ? AND break_start = ?`);
  let deleted = 0;
  for (let i = 0; i < starts.length; i += 200) {
    const res = await db.batch(starts.slice(i, i + 200).map((st) => stmt.bind(channelId, st)));
    for (const r of res || []) deleted += (r && r.meta && r.meta.changes) || 0;
  }
  return { deleted };
}
