// routes/stream.js — the Stream tab's HTTP surface: playback sessions
// measured in the browser (QoE indicators, SCTE-35 markers seen,
// loudness) and the marker/coverage feed used by the channel Frise.
// The former server-side static HLS analysis (playlist + sample
// segment parsing) was removed in 1.9.108: playback measurement
// replaced it.

import { json, requireD1, requireKv, channelForbidden } from '../lib/http.js';
import { listSources } from '../models/sources.js';
import { insertStreamSession, listStreamSessions, listStreamSessionCoverage, sanitizeSessionMetrics, STREAM_SESSION_MIN_DURATION_S } from '../models/stream-sessions.js';
import { sanitizeScteEvents, insertStreamScteEvents, listStreamScteEvents } from '../models/stream-scte-events.js';

async function findSourceByChannelId(env, channelId) {
  const sources = await listSources(env.EPGDOCTOR_USERS);
  return sources.find((s) => s.channelId === channelId) || null;
}

// ---- Playback sessions (1.9.103, phase 2) ---------------------------

/** POST /channel-stream-session — stores one measured playback
 * session. The player URL is taken from the server-side source, never
 * from the body, and only a fixed set of numeric indicators is kept. */
export async function handleChannelStreamSessionSave(request, env, auth) {
  // Onglet Stream réservé aux administrateurs (Cédric, 2026-10-21).
  if (!auth || !auth.isAdmin) return json({ error: 'Réservé aux administrateurs.' }, 403);
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;
  const kvError = requireKv(env);
  if (kvError) return kvError;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps de requête JSON invalide.' }, 400);
  }
  const channelId = body?.channel_id;
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);
  if (channelForbidden(auth, channelId)) return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);

  const durationS = Math.round(Number(body.duration_s));
  if (!Number.isFinite(durationS) || durationS < STREAM_SESSION_MIN_DURATION_S || durationS > 24 * 3600) {
    return json({ error: 'Session trop courte ou durée invalide.' }, 400);
  }
  const startedMs = Date.parse(body.started_at);
  if (Number.isNaN(startedMs) || Math.abs(Date.now() - startedMs) > 25 * 3600 * 1000) {
    return json({ error: 'started_at invalide.' }, 400);
  }

  const source = await findSourceByChannelId(env, channelId);
  if (!source || !source.playerUrl) return json({ error: 'Aucune URL de flux (playerUrl) enregistrée pour cette chaîne.' }, 400);

  await insertStreamSession(env.DB, {
    channelId,
    startedAt: new Date(startedMs).toISOString(),
    durationS,
    playerUrl: source.playerUrl,
    userAgent: (request.headers.get('user-agent') || '').slice(0, 200),
    metricsJson: sanitizeSessionMetrics(body.metrics),
  });
  const events = sanitizeScteEvents(body.scte_events);
  if (events.length) await insertStreamScteEvents(env.DB, channelId, new Date(startedMs).toISOString(), events);
  return json({ ok: true, scte_events_stored: events.length });
}

/** GET /channel-stream-sessions?channel_id= — recent sessions (15 days). */
export async function handleChannelStreamSessions(request, env, auth, url) {
  // Historique des sessions : onglet Stream, administrateurs uniquement.
  if (!auth || !auth.isAdmin) return json({ error: 'Réservé aux administrateurs.' }, 403);
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;
  const channelId = url.searchParams.get('channel_id');
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);
  if (channelForbidden(auth, channelId)) return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  const rows = await listStreamSessions(env.DB, channelId);
  const sessions = rows.map((r) => {
    let metrics = {};
    try { metrics = JSON.parse(r.metrics_json); } catch { /* corrupt row: shown with empty metrics */ }
    return { id: r.id, started_at: r.started_at, duration_s: r.duration_s, user_agent: r.user_agent, metrics };
  });
  return json({ sessions });
}

/** GET /channel-stream-scte?channel_id=&since=&until= — SCTE-35 markers
 * seen while the stream was played, plus the intervals during which a
 * session was watching (where a calendar break without marker is a real
 * absence rather than "nobody was looking"). Feeds the Frise. */
export async function handleChannelStreamScte(request, env, auth, url) {
  const d1Error = requireD1(env);
  if (d1Error) return d1Error;
  const channelId = url.searchParams.get('channel_id');
  if (!channelId) return json({ error: 'Paramètre requis : channel_id.' }, 400);
  if (channelForbidden(auth, channelId)) return json({ error: 'Accès non autorisé à cette chaîne.' }, 403);
  const sinceMs = Date.parse(url.searchParams.get('since'));
  const untilMs = Date.parse(url.searchParams.get('until'));
  if (Number.isNaN(sinceMs) || Number.isNaN(untilMs) || untilMs <= sinceMs || untilMs - sinceMs > 8 * 24 * 3600 * 1000) {
    return json({ error: 'Paramètres since/until invalides (fenêtre de 8 jours maximum).' }, 400);
  }
  const sinceIso = new Date(sinceMs).toISOString();
  const untilIso = new Date(untilMs).toISOString();
  const [events, coverage] = await Promise.all([
    listStreamScteEvents(env.DB, channelId, sinceIso, untilIso),
    listStreamSessionCoverage(env.DB, channelId, sinceIso, untilIso),
  ]);
  return json({
    events: events.map((e) => ({ at: e.event_at, kind: e.kind, duration_s: e.duration_s, source: e.source, label: e.label, approx: !!e.approx })),
    coverage,
  });
}
