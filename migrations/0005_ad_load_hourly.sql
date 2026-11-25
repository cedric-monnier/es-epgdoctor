-- 0005_ad_load_hourly.sql — hourly SCTE avail counts, one row per
-- (channel_id, date, hour). Scaffolding built ahead of having a real
-- hourly export to import — see lib/adload.js's header comment on
-- parseAdLoadHourlyCsv for the exact column format assumed for now,
-- and why it's explicitly provisional pending confirmation against a
-- real OKAST file (the same process the daily format itself went
-- through: adjusted once actual column names were seen).
--
-- Same upsert-only reasoning as 0004_ad_load_daily.sql: a re-import of
-- an overlapping period corrects those hours in place rather than
-- duplicating them.

CREATE TABLE IF NOT EXISTS ad_load_hourly (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT NOT NULL,
  date TEXT NOT NULL,              -- YYYY-MM-DD
  hour INTEGER NOT NULL,           -- 0-23, UTC
  avails_number INTEGER NOT NULL,
  avails_duration_s REAL NOT NULL,
  imported_at TEXT NOT NULL,
  UNIQUE(channel_id, date, hour)
);

CREATE INDEX IF NOT EXISTS idx_ad_load_hourly_channel_date ON ad_load_hourly(channel_id, date);
