// models/stream-sessions.js — D1 storage for playback sessions
// measured in the Stream tab (migrations/0020). 15-day retention,
// bounded-batch delete.

export const STREAM_SESSION_RETENTION_DAYS = 15;
export const STREAM_SESSION_MIN_DURATION_S = 10;
const MAX_METRICS_JSON_CHARS = 8000;

/** Keeps only the numeric indicators the client is allowed to send
 * (anything else is dropped), so a caller cannot store arbitrary
 * blobs. Returns the JSON string to store. */
export function sanitizeSessionMetrics(m) {
  const src = m && typeof m === 'object' ? m : {};
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);
  const out = {
    startupSec: num(src.startupSec),
    bufferingCount: num(src.bufferingCount),
    bufferingSec: num(src.bufferingSec),
    playedBps: num(src.playedBps),
    estimatedBps: num(src.estimatedBps),
    switches: num(src.switches),
    dropped: num(src.dropped),
    decoded: num(src.decoded),
    liveLatencySec: num(src.liveLatencySec),
    lufsIntegrated: num(src.lufsIntegrated),
    lufsMomentaryMax: num(src.lufsMomentaryMax),
    peakDb: num(src.peakDb),
    lraLu: num(src.lraLu),
    bufferMinSec: num(src.bufferMinSec),
    avgSegmentBps: num(src.avgSegmentBps),
    scteSeen: num(src.scteSeen),
    switchPath: typeof src.switchPath === 'string' ? src.switchPath.slice(0, 160) : null,
    resolution: typeof src.resolution === 'string' ? src.resolution.slice(0, 16) : null,
    errors: Array.isArray(src.errors) ? src.errors.slice(0, 5).map((e) => String(e).slice(0, 200)) : [],
    requests: num(src.requests),
    failedRequests: num(src.failedRequests),
  };
  return JSON.stringify(out).slice(0, MAX_METRICS_JSON_CHARS);
}

export async function insertStreamSession(db, { channelId, startedAt, durationS, playerUrl, userAgent, metricsJson }) {
  await db
    .prepare('INSERT INTO stream_sessions (channel_id, started_at, duration_s, player_url, user_agent, metrics_json) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(channelId, startedAt, durationS, playerUrl, userAgent, metricsJson)
    .run();
}

export async function listStreamSessions(db, channelId, limit = 50) {
  const res = await db
    .prepare('SELECT id, started_at, duration_s, user_agent, metrics_json FROM stream_sessions WHERE channel_id = ? ORDER BY started_at DESC LIMIT ?')
    .bind(channelId, limit)
    .all();
  return res.results || [];
}

export async function deleteOldStreamSessions(db, cutoffIso, batchSize = 2000) {
  let totalDeleted = 0;
  for (let i = 0; i < 500; i++) {
    const res = await db
      .prepare('DELETE FROM stream_sessions WHERE id IN (SELECT id FROM stream_sessions WHERE started_at < ? LIMIT ?)')
      .bind(cutoffIso, batchSize)
      .run();
    const changed = res.meta?.changes ?? 0;
    totalDeleted += changed;
    if (changed < batchSize) break;
  }
  return { deleted: totalDeleted };
}

export async function pruneOldStreamSessions(db) {
  const cutoff = new Date(Date.now() - STREAM_SESSION_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  return deleteOldStreamSessions(db, cutoff);
}

/** Sessions overlapping [sinceIso, untilIso] — the intervals during
 * which someone was actually watching, i.e. where an absent marker is
 * meaningful. A session can start before the window, hence the
 * lookback on started_at. */
export async function listStreamSessionCoverage(db, channelId, sinceIso, untilIso) {
  const lookbackIso = new Date(Date.parse(sinceIso) - 24 * 3600 * 1000).toISOString();
  const res = await db
    .prepare('SELECT started_at, duration_s FROM stream_sessions WHERE channel_id = ? AND started_at >= ? AND started_at <= ? ORDER BY started_at ASC LIMIT 500')
    .bind(channelId, lookbackIso, untilIso)
    .all();
  const sinceMs = Date.parse(sinceIso);
  const out = [];
  for (const r of res.results || []) {
    const start = Date.parse(r.started_at);
    const end = start + r.duration_s * 1000;
    if (end >= sinceMs) out.push({ start: new Date(start).toISOString(), end: new Date(end).toISOString() });
  }
  return out;
}
