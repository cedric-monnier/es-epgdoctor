-- 0006_ad_load_breaks.sql — break-level SCTE avail data, one row per
-- individual ad break (not per spot within it — see lib/adload.js's
-- header comment on parseAdLoadBreaksCsv for why break-level, not
-- spot-level, matches what break_start/break_duration have meant
-- throughout this app since the daily format's own v1 comment: "a
-- real regulatory-headroom check [...] can't [be answered from]
-- day-granularity data").
--
-- Scaffolding built ahead of having a real per-avail export to
-- import — same posture the hourly format (0005) was already built
-- with: a working assumption on the column format, not a confirmed
-- contract, adjustable once a real OKAST break-level file is seen.
-- Working against a self-generated synthetic fixture in the meantime
-- (fixtures/ad-load-breaks-sample.csv, scripts/gen-ad-load-breaks-fixture.mjs)
-- rather than blocking on the real export existing first.
--
-- Insert-*ish*, not strictly insert-only like `programs`: a re-import
-- of an overlapping period should correct those breaks in place, same
-- upsert reasoning as 0004/0005 — but break_start (not a coarser
-- date/hour bucket) is the natural per-row identity here, so the
-- unique key is (channel_id, break_start) rather than needing a
-- separate synthetic id per row.

CREATE TABLE IF NOT EXISTS ad_load_breaks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT NOT NULL,
  date TEXT NOT NULL,              -- YYYY-MM-DD, UTC — redundant with break_start's own date but kept as its own column for cheap range queries without a datetime() call on every row
  break_start TEXT NOT NULL,       -- ISO 8601 UTC timestamp, e.g. 2026-08-20T10:15:00.000Z
  break_duration_s REAL NOT NULL,  -- total seconds of ad time in this break (sum across every spot within it, not one spot's own duration)
  avails_number INTEGER,           -- how many individual spots made up this break, when known — nullable, not every export will carry this
  imported_at TEXT NOT NULL,
  UNIQUE(channel_id, break_start)
);

CREATE INDEX IF NOT EXISTS idx_ad_load_breaks_channel_date ON ad_load_breaks(channel_id, date);
