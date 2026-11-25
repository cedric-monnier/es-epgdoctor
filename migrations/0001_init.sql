-- 0001_init.sql — programs table.
--
-- Insert-only by design: every /doctor check writes a fresh snapshot
-- of every program it saw, even if the same program was already stored
-- from a previous check on the same channel. This is deliberate — it's
-- what makes future change-detection possible (diffing snapshots of
-- the same channel over time needs both the old and new rows to exist
-- side by side). Storage growth is bounded by retention (see the
-- `scheduled` handler in src/index.js), not by deduping on write.

CREATE TABLE IF NOT EXISTS programs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,

  -- Where this program came from
  channel_id TEXT,
  channel_name TEXT,
  provider TEXT,
  format TEXT,           -- okast_json | xmltv_generic | xmltv_canal32
  source_url TEXT,        -- the checked URL, if this was a URL-based check

  -- The program itself (pivot schema — see lib/normalizer.js)
  uid TEXT,
  id_scheme TEXT,
  title TEXT,
  subtitle TEXT,
  description TEXT,
  category TEXT,          -- JSON array, e.g. '["Sport","Sciences"]'
  start_at TEXT,           -- ISO 8601 UTC
  end_at TEXT,
  duration_seconds INTEGER,
  image_url TEXT,
  language TEXT,

  -- When this snapshot was taken (retention + change-detection pivot on this)
  checked_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_programs_channel_start ON programs(channel_id, start_at);
CREATE INDEX IF NOT EXISTS idx_programs_checked_at ON programs(checked_at);
CREATE INDEX IF NOT EXISTS idx_programs_source_url ON programs(source_url);
