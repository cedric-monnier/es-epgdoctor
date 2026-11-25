-- 0020_stream_sessions.sql — playback sessions measured from the
-- Stream tab's "Lecteur & QoE" sub-tab (1.9.103, phase 2).
--
-- One row per real playback session of a channel's player_url in
-- someone's browser (QoE indicators measured by the player, see
-- client/stream-player.js). Same 15-day retention as stream_checks
-- (Cédric's instruction for stream diagnostics): a technical trend
-- window, not history anyone browses. `metrics_json` holds the final
-- indicators and the error list as one blob — read back whole, never
-- queried column by column.
CREATE TABLE IF NOT EXISTS stream_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT NOT NULL,
  started_at TEXT NOT NULL,        -- ISO 8601
  duration_s INTEGER NOT NULL,
  player_url TEXT NOT NULL,
  user_agent TEXT,
  metrics_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_stream_sessions_channel_time ON stream_sessions (channel_id, started_at);
