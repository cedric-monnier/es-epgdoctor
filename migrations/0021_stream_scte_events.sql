-- 0021_stream_scte_events.sql — SCTE-35 ad-break markers seen in the
-- stream while someone played it in the Stream tab (1.9.105).
--
-- Compared with the SCTE calendar imported from OKAST (ad_load_breaks)
-- on the channel Frise: a break announced in the calendar but never
-- seen while a session was watching is a missing marker. Same 15-day
-- retention as stream_sessions. The unique index makes a re-sent or
-- overlapping session (two people watching the same break) store each
-- marker once.
CREATE TABLE IF NOT EXISTS stream_scte_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT NOT NULL,
  event_at TEXT NOT NULL,       -- ISO 8601, wall-clock time of the marker (UTC)
  kind TEXT NOT NULL,           -- 'out' (break start) | 'in' (return to programme)
  duration_s REAL,
  source TEXT NOT NULL,         -- 'ts' (decoded from segments) | 'playlist' (HLS tags)
  label TEXT,
  approx INTEGER NOT NULL DEFAULT 0,
  session_started_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_stream_scte_events_unique ON stream_scte_events (channel_id, event_at, kind);
CREATE INDEX IF NOT EXISTS idx_stream_scte_events_channel_time ON stream_scte_events (channel_id, event_at);
