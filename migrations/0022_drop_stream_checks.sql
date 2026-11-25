-- 0022_drop_stream_checks.sql — the server-side static HLS analysis
-- ("Analyse statique", migrations/0018) was removed in 1.9.108: the
-- Stream tab now measures real playback instead (stream_sessions,
-- stream_scte_events). Its table is dropped; nothing reads it anymore.
DROP INDEX IF EXISTS idx_stream_checks_channel_time;
DROP TABLE IF EXISTS stream_checks;
