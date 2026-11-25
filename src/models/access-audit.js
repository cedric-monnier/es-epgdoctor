// models/access-audit.js — unified audit trail for programmatic
// access to this service, mirroring es-adserving's own mcp_audit_logs
// mechanism: an access_channel column distinguishing 'api' (used
// today) from 'mcp' (reserved for the future MCP layer built on the
// same key system), a strict 48h retention window matching the
// reference system's own deliberate, compliance-motivated choice,
// and — critically — never persisting the raw Authorization header
// or the API key itself, only its id and a label snapshot.

const RETENTION_HOURS = 48;

/**
 * Records one access. Best-effort — a logging failure must never
 * break the actual request it's trying to observe, so this is always
 * called via a non-blocking write (see routes/v1-api.js's own
 * ctx.waitUntil usage), not awaited inline in the request's own
 * critical path.
 *
 * queryString/ifNoneMatch/etag/resultCount (migration 0015) are all
 * optional — every existing call site keeps working unchanged with
 * them omitted (undefined -> null, same as key_id/key_label already
 * did before this). Cédric, 2026-08-25: "l'adserver appelle et
 * recois des 304, pourquoi?" / "je n'i pas ces infos. tu devrais
 * ameliorer notre section de log afin d'avoir acces a tout cela." —
 * these four fields are exactly what's needed to answer that kind of
 * question directly from the audit trail next time, instead of
 * asking the partner to reproduce it.
 */
export async function recordAccess(db, { keyId, keyLabel, accessChannel, method, endpoint, statusCode, queryString, ifNoneMatch, etag, resultCount }) {
  if (!db) return;
  try {
    await db
      .prepare(
        `INSERT INTO access_audit_log (key_id, key_label, access_channel, method, endpoint, status_code, created_at, query_string, if_none_match, etag, result_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(keyId || null, keyLabel || null, accessChannel, method, endpoint, statusCode, new Date().toISOString(), queryString || null, ifNoneMatch || null, etag || null, resultCount ?? null)
      .run();
  } catch {
    // best-effort — audit logging must never take down the request it's observing
  }
}

/**
 * Lists recent audit entries, most-recent-first, optionally filtered
 * by access_channel ('api' | 'mcp'), status ('success' | 'error'),
 * a free-text endpoint search, and paginated by cursor.
 *
 * Cédric, 2026-08-25 : "il faudrait ajouter les outils de pagination
 * et filtre dans l'onglet api & mcp, pour les logs." Cursor-based
 * (`before`, an ISO created_at), not a raw SQL OFFSET — the table is
 * insert-heavy and unbounded within its 48h window, so an OFFSET page
 * can silently skip or repeat rows if new entries land between two
 * page loads; a cursor on the sort key itself can't. Returns one more
 * row than requested (capped limit + 1) to answer "is there a real
 * next page" without a second COUNT query — the caller drops that
 * extra row before rendering.
 */
export async function listAccessAudit(db, { accessChannel, status, endpointSearch, before, limit = 200 } = {}) {
  if (!db) return { entries: [], hasMore: false };
  const cappedLimit = Math.min(Math.max(1, limit), 500);
  let query = 'SELECT key_id, key_label, access_channel, method, endpoint, status_code, created_at, query_string, if_none_match, etag, result_count FROM access_audit_log';
  const conditions = [];
  const params = [];
  if (accessChannel) {
    conditions.push('access_channel = ?');
    params.push(accessChannel);
  }
  if (status === 'success') {
    conditions.push('status_code < 400');
  } else if (status === 'error') {
    conditions.push('status_code >= 400');
  }
  if (endpointSearch) {
    conditions.push('endpoint LIKE ?');
    params.push('%' + endpointSearch + '%');
  }
  if (before) {
    conditions.push('created_at < ?');
    params.push(before);
  }
  if (conditions.length) query += ' WHERE ' + conditions.join(' AND ');
  query += ' ORDER BY created_at DESC LIMIT ?';
  params.push(cappedLimit + 1);

  const res = await db.prepare(query).bind(...params).all();
  const rows = res.results || [];
  const hasMore = rows.length > cappedLimit;
  return { entries: hasMore ? rows.slice(0, cappedLimit) : rows, hasMore };
}

/**
 * 1.10.74 — nombre d'appels par heure (UTC) et par canal sur la fenêtre de rétention, mêmes filtres que la liste
 * (canal, statut, endpoint) — alimente le graphique « appels API / MCP » de l'onglet Accès.
 * Cédric, 2026-11-23 : « je voudrais aussi un graphique qui montre le nb d'appels API ou MCP ».
 */
export async function getAccessAuditStats(db, { accessChannel, status, endpointSearch } = {}) {
  if (!db) return { buckets: [], totals: { api: 0, mcp: 0, errors: 0, total: 0 } };
  const conditions = [];
  const params = [];
  if (accessChannel) { conditions.push('access_channel = ?'); params.push(accessChannel); }
  if (status === 'success') conditions.push('status_code < 400');
  else if (status === 'error') conditions.push('status_code >= 400');
  if (endpointSearch) { conditions.push('endpoint LIKE ?'); params.push('%' + endpointSearch + '%'); }
  let query = "SELECT substr(created_at, 1, 13) AS hour, access_channel AS channel, COUNT(*) AS calls, SUM(CASE WHEN status_code >= 400 THEN 1 ELSE 0 END) AS errors FROM access_audit_log";
  if (conditions.length) query += ' WHERE ' + conditions.join(' AND ');
  query += ' GROUP BY hour, access_channel ORDER BY hour ASC';
  const res = await db.prepare(query).bind(...params).all();
  const buckets = (res.results || []).map((r) => ({ hour: r.hour + ':00:00.000Z', channel: r.channel, calls: Number(r.calls) || 0, errors: Number(r.errors) || 0 }));
  const totals = { api: 0, mcp: 0, errors: 0, total: 0 };
  for (const b of buckets) {
    if (b.channel === 'api') totals.api += b.calls;
    else if (b.channel === 'mcp') totals.mcp += b.calls;
    totals.errors += b.errors;
    totals.total += b.calls;
  }
  return { buckets, totals };
}

/**
 * Deletes audit rows older than the retention window — same batched
 * delete-loop shape as models/programs.js's own deleteOlderThan, a
 * much shorter window (48h vs 90 days) matching es-adserving's own
 * deliberate retention choice for this specific kind of data.
 */
export async function cleanupOldAccessAudit(db, batchSize = 2000) {
  if (!db) return { deleted: 0 };
  const cutoffIso = new Date(Date.now() - RETENTION_HOURS * 60 * 60 * 1000).toISOString();
  let totalDeleted = 0;
  const MAX_BATCHES = 100; // audit rows are far lower-volume than programs; this cap is generous headroom, not an expected ceiling
  for (let i = 0; i < MAX_BATCHES; i++) {
    const res = await db
      .prepare('DELETE FROM access_audit_log WHERE id IN (SELECT id FROM access_audit_log WHERE created_at < ? LIMIT ?)')
      .bind(cutoffIso, batchSize)
      .run();
    const changed = res.meta?.changes ?? 0;
    totalDeleted += changed;
    if (changed < batchSize) break;
  }
  return { deleted: totalDeleted };
}

export { RETENTION_HOURS };
