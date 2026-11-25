// models/stream-scte-events.js — D1 storage for SCTE-35 markers seen
// while playing a stream (migrations/0021). 15-day retention, same
// bounded-batch delete shape as the other stream tables.

export const STREAM_SCTE_RETENTION_DAYS = 15;
const MAX_EVENTS_PER_SESSION = 100;
const MAX_EVENT_AGE_MS = 48 * 3600 * 1000;

/** Keeps only well-formed markers from the client payload: valid ISO
 * time within the last 48 h (and not in the future by more than a
 * minute), kind out/in, bounded numbers and strings. */
export function sanitizeScteEvents(events, nowMs = Date.now()) {
  if (!Array.isArray(events)) return [];
  const out = [];
  for (const e of events.slice(0, MAX_EVENTS_PER_SESSION)) {
    if (!e || typeof e !== 'object') continue;
    const ms = Date.parse(e.at);
    if (Number.isNaN(ms) || ms < nowMs - MAX_EVENT_AGE_MS || ms > nowMs + 60000) continue;
    if (e.kind !== 'out' && e.kind !== 'in') continue;
    const dur = typeof e.duration_s === 'number' && Number.isFinite(e.duration_s) && e.duration_s >= 0 && e.duration_s < 7200 ? Math.round(e.duration_s * 10) / 10 : null;
    out.push({
      at: new Date(ms).toISOString(),
      kind: e.kind,
      duration_s: dur,
      source: e.source === 'playlist' ? 'playlist' : 'ts',
      label: typeof e.label === 'string' ? e.label.slice(0, 40) : null,
      approx: e.approx ? 1 : 0,
    });
  }
  return out;
}

export async function insertStreamScteEvents(db, channelId, sessionStartedAt, events) {
  for (const e of events) {
    await db
      .prepare('INSERT OR IGNORE INTO stream_scte_events (channel_id, event_at, kind, duration_s, source, label, approx, session_started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(channelId, e.at, e.kind, e.duration_s, e.source, e.label, e.approx, sessionStartedAt)
      .run();
  }
}

export async function listStreamScteEvents(db, channelId, sinceIso, untilIso) {
  const res = await db
    .prepare('SELECT event_at, kind, duration_s, source, label, approx FROM stream_scte_events WHERE channel_id = ? AND event_at >= ? AND event_at <= ? ORDER BY event_at ASC LIMIT 500')
    .bind(channelId, sinceIso, untilIso)
    .all();
  return res.results || [];
}

export async function deleteOldStreamScteEvents(db, cutoffIso, batchSize = 2000) {
  let totalDeleted = 0;
  for (let i = 0; i < 500; i++) {
    const res = await db
      .prepare('DELETE FROM stream_scte_events WHERE id IN (SELECT id FROM stream_scte_events WHERE event_at < ? LIMIT ?)')
      .bind(cutoffIso, batchSize)
      .run();
    const changed = res.meta?.changes ?? 0;
    totalDeleted += changed;
    if (changed < batchSize) break;
  }
  return { deleted: totalDeleted };
}

export async function pruneOldStreamScteEvents(db) {
  const cutoff = new Date(Date.now() - STREAM_SCTE_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  return deleteOldStreamScteEvents(db, cutoff);
}
