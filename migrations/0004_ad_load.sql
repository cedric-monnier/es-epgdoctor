-- 0004_ad_load.sql — daily SCTE ad-avail counts, one row per
-- (channel_id, date). Unlike `programs` (insert-only, deliberately —
-- see 0001_init.sql), this table is UPSERT-only: a day's avail count
-- either exists or doesn't, there's no "snapshot history" concept to
-- preserve for it (the source report itself is already a daily
-- aggregate, not a point-in-time check), and re-importing an
-- overlapping CSV (e.g. a fresh export that includes days already
-- imported) should correct that day's numbers in place, not pile up
-- duplicate/conflicting rows for the same date.

CREATE TABLE IF NOT EXISTS ad_load_daily (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT NOT NULL,
  date TEXT NOT NULL,              -- YYYY-MM-DD
  avails_number INTEGER NOT NULL,
  avails_duration_s REAL NOT NULL, -- always the recomputed real figure — see lib/adload.js's header for why the source CSV's own "minutes_per_hour" column is never trusted
  imported_at TEXT NOT NULL,
  UNIQUE(channel_id, date)
);

CREATE INDEX IF NOT EXISTS idx_ad_load_channel_date ON ad_load_daily(channel_id, date);
