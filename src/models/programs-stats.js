// programs-stats.js — statistiques et dates : stats de la base, dernière date d'EPG, dernière vérification, libellés de chaîne, repères as-run.
// (Extrait de models/programs.js en 1.10.86 — aucun changement de comportement.)

import { RETENTION_DAYS } from './programs-cleanup.js';
import { queryProgramsInRange, queryProgramsForContext } from './programs-read.js';

/** Lightweight diagnostic — confirms persistence is actually working
 * and shows growth trends, without needing a full history/query UI.
 *
 * approx_content_bytes is a LOWER BOUND on real disk usage: it sums
 * the text columns' byte lengths but excludes row/page overhead,
 * indexes, and WAL — useful as a growth-trend signal, not a substitute
 * for the real number. D1 blocks PRAGMA page_count/page_size queries
 * (SQLITE_AUTH) even though page_size alone is allowed, so there's no
 * way to compute the real figure from inside the Worker. For the
 * authoritative size, run outside the Worker:
 *   wrangler d1 info es-epgdoctor-programs --config wrangler.toml
 */
export async function getDbStats(db) {
  const row = await db
    .prepare(
      `SELECT
         COUNT(*) as total_rows,
         COUNT(DISTINCT channel_id) as distinct_channels,
         MIN(checked_at) as oldest_checked_at,
         MAX(checked_at) as newest_checked_at,
         SUM(
           COALESCE(LENGTH(title), 0) + COALESCE(LENGTH(subtitle), 0) +
           COALESCE(LENGTH(description), 0) + COALESCE(LENGTH(category), 0) +
           COALESCE(LENGTH(image_url), 0)
         ) as approx_content_bytes,
         SUM(CASE WHEN program_id IS NOT NULL THEN 1 ELSE 0 END) as rows_with_program_id,
         SUM(CASE WHEN program_id IS NULL THEN 1 ELSE 0 END) as rows_without_program_id
       FROM programs`
    )
    .first();
  const totalRows = row?.total_rows ?? 0;
  const rowsWithProgramId = row?.rows_with_program_id ?? 0;
  return {
    total_rows: totalRows,
    distinct_channels: row?.distinct_channels ?? 0,
    oldest_checked_at: row?.oldest_checked_at ?? null,
    newest_checked_at: row?.newest_checked_at ?? null,
    approx_content_bytes: row?.approx_content_bytes ?? 0,
    retention_days: RETENTION_DAYS,
    // Cédric, 2026-08-25: "peut etre doit on vider la base des
    // programmes et laisser faire le refresh par chaine?" — this is
    // the real number needed to answer that without guessing. Only
    // rows WITHOUT a resolved program_id still use the old
    // exact-(start_at,end_at) fallback dedup in queryProgramsInRange
    // (1.8.24) — they're the only ones a wipe-and-refresh could still
    // meaningfully help; rows that already have one are already
    // correctly deduped by the 1.8.24 fix, wipe or not.
    rows_with_program_id: rowsWithProgramId,
    rows_without_program_id: row?.rows_without_program_id ?? 0,
    program_id_coverage_pct: totalRows > 0 ? Math.round((rowsWithProgramId / totalRows) * 1000) / 10 : null,
  };
}

// Cédric, 2026-09-08: real production evidence — the Ad Server calls
// GET /v1/api/channels/context for a real channel and genuinely gets
// 0 results, while that same channel's own Frise/Analyse tab shows
// real programs fine. The real, likely explanation:
// queryProgramsForContext requires program_id IS NOT NULL (the Ad
// Server needs a real stable identifier per program), while the
// Frise's own read path (queryProgramsInRange) doesn't — a channel
// whose most recent check's own resolveProgramIdentities call
// genuinely failed (routes/doctor.js wraps it in a real silent
// try/catch, deliberately best-effort so a resolution failure never
// fails an otherwise-successful check) would show real data in the
// UI while still returning 0 here. This read-only diagnostic
// confirms or refutes that directly, scoped to ONE real channel,
// rather than guessing from the global rows_with_program_id already
// in getDbStats above (which can't tell you about a single channel's
// own most recent check).
export async function diagnoseChannelIdentityCoverage(db, channelId) {
  const row = await db
    .prepare(
      `SELECT
         MAX(checked_at) as latest_checked_at,
         COUNT(*) as total_programs,
         SUM(CASE WHEN program_id IS NOT NULL THEN 1 ELSE 0 END) as with_program_id,
         SUM(CASE WHEN program_id IS NULL THEN 1 ELSE 0 END) as without_program_id
       FROM programs
       WHERE channel_id = ? AND checked_at = (SELECT MAX(checked_at) FROM programs WHERE channel_id = ?)`
    )
    .bind(channelId, channelId)
    .first();
  return {
    channel_id: channelId,
    latest_checked_at: row?.latest_checked_at ?? null,
    total_programs: row?.total_programs ?? 0,
    with_program_id: row?.with_program_id ?? 0,
    without_program_id: row?.without_program_id ?? 0,
  };
}

// The furthest-in-the-future point this app currently has EPG
// coverage for on a channel — Cédric's own observation: a real XMLTV
// feed typically publishes 7-14 days ahead, and while nothing in this
// app's own read path (queryProgramsInRange, /channel-history,
// /channel-heatmap) ever capped navigation to "today", that
// possibility wasn't visible anywhere. Surfaced in the channel
// cartouche after a live check or a refresh (routes/doctor.js,
// handleChannelRefresh) so the actual extent of what's stored is
// always in view rather than something the person has to go looking
// for by navigating the Timeline forward.
//
// MAX(end_at) rather than MAX(start_at) — the true extent of
// coverage is where the LAST known program actually ENDS, not where
// it starts (a program starting late in the day but running for
// hours would understate coverage if measured by its own start).
export async function getLatestEpgDate(db, channelId) {
  if (!channelId) return null;
  try {
    const res = await db.prepare(`SELECT MAX(end_at) as latest FROM programs WHERE channel_id = ?`).bind(channelId).all();
    const latest = res.results && res.results[0] && res.results[0].latest;
    return latest || null;
  } catch {
    return null;
  }
}

/**
 * Cédric, 2026-08-25 — the new fixed channel sidebar (>3 memorized
 * channels): "en dessous de last update la date max d'EPG" for EVERY
 * row, not just the one being viewed. A real N-query loop here (one
 * getLatestEpgDate per channel) is exactly what handleGetLatestEpgDate's
 * own comment above already warned against — "that would multiply
 * this query across however many channels are memorized on every
 * single grid load, working directly against the CPU-budget
 * reduction just applied to the cron." One real GROUP BY query for
 * the whole batch instead — same total D1 read cost regardless of
 * how many channels are in the list, not linear in channel count.
 * IN (...) with bound placeholders, never string-interpolated
 * channel_ids — SQL injection prevention, not just style.
 *
 * Chunked at 90 ids per query — Cloudflare D1's real ceiling is 100
 * bound parameters per query (see content-iab-tags.js's own
 * TITLE_CHUNK_SIZE, 1.8.28 — same real limit, same deliberate
 * margin), not a real risk today with how many channels this app
 * realistically has memorized, but cheap to guard against up front
 * rather than waiting for it to actually happen.
 */
const EPG_DATE_BATCH_CHUNK_SIZE = 90;

export async function getLatestEpgDatesBatch(db, channelIds) {
  const ids = [...new Set((channelIds || []).filter(Boolean))];
  if (!ids.length) return {};
  const out = {};
  const chunks = [];
  for (let i = 0; i < ids.length; i += EPG_DATE_BATCH_CHUNK_SIZE) chunks.push(ids.slice(i, i + EPG_DATE_BATCH_CHUNK_SIZE));

  await Promise.all(chunks.map(async (chunk) => {
    const placeholders = chunk.map(() => '?').join(',');
    try {
      const res = await db
        .prepare(`SELECT channel_id, MAX(end_at) as latest FROM programs WHERE channel_id IN (${placeholders}) GROUP BY channel_id`)
        .bind(...chunk)
        .all();
      for (const row of res.results || []) out[row.channel_id] = row.latest || null;
    } catch {
      // best-effort, per chunk — a failure on one chunk shouldn't blank out dates already resolved for the others
    }
  }));
  return out;
}

/**
 * The freshest checked_at across the WHOLE channel — never limited to
 * any requested window. Ad Server, 2026-08-25: "meta.source_updated_at
 * must be a non-empty string pour memocar" — queryProgramsForContext's
 * own program.updated_at (= checked_at) already reflects the
 * channel-wide freshest check when the requested window DOES have
 * programs/breaks in it (it filters on exactly that MAX already — see
 * queryProgramsForContext above); the gap is a channel with genuinely
 * NO programs and NO breaks in the requested window, where
 * source_updated_at had nothing to derive itself from at all. This is
 * that same channel-wide freshest-check value, decoupled from any
 * specific window, for exactly that fallback case.
 */
export async function getLastCheckedAt(db, channelId) {
  if (!channelId) return null;
  try {
    const res = await db.prepare(`SELECT MAX(checked_at) as latest FROM programs WHERE channel_id = ?`).bind(channelId).all();
    const latest = res.results && res.results[0] && res.results[0].latest;
    return latest || null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------
// As run (diffusé réel) — passé de l'EPG reconstitué depuis le playout
// (lib/asrun.js). Stocké dans `programs` avec format = 'asrun' et
// program_id NULL : toutes les vues existantes (frise, analyse, charge
// pub × EPG) le lisent sans changement, mais il reste hors de la
// résolution d'identités (le custom_id se répète à chaque rediffusion)
// et hors du contexte Ad Server (qui ne lit que les lignes avec
// program_id). Aucun nettoyage existant n'y touche : les collapses ne
// visent que program_id non nul ou des (start_at, end_at) identiques,
// et on ne réinsère jamais un créneau déjà présent.
// ---------------------------------------------------------------------
export const ASRUN_FORMAT = 'asrun';

/** Premier début d'une VRAIE EPG (hors as run) pour la chaîne, ou null. */
export async function getEarliestRealEpgStart(db, channelId) {
  if (!channelId) return null;
  const r = await db
    .prepare(`SELECT MIN(start_at) AS earliest FROM programs WHERE channel_id = ? AND (format IS NULL OR format != ?)`)
    .bind(channelId, ASRUN_FORMAT)
    .all();
  return (r.results && r.results[0] && r.results[0].earliest) || null;
}

/** Débuts (ISO) déjà importés en as run sur [minIso, maxIso], pour ne jamais dupliquer. */
export async function getAsRunStarts(db, channelId, minIso, maxIso) {
  const r = await db
    .prepare(`SELECT start_at FROM programs WHERE channel_id = ? AND format = ? AND start_at >= ? AND start_at <= ?`)
    .bind(channelId, ASRUN_FORMAT, minIso, maxIso)
    .all();
  return new Set((r.results || []).map((x) => x.start_at));
}

/** channel_name/provider déjà connus pour la chaîne (dernière ligne), best effort. */
export async function getChannelLabels(db, channelId) {
  try {
    const r = await db
      .prepare(`SELECT channel_name, provider FROM programs WHERE channel_id = ? AND (format IS NULL OR format != ?) ORDER BY id DESC LIMIT 1`)
      .bind(channelId, ASRUN_FORMAT)
      .all();
    const row = r.results && r.results[0];
    return { channelName: (row && row.channel_name) || null, provider: (row && row.provider) || null };
  } catch {
    return { channelName: null, provider: null };
  }
}
