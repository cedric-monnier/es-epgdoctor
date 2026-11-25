-- 0010_content_iab_tags.sql — IAB Content Taxonomy tags at the
-- CONTENT level (channel_id + title), not per individual program
-- instance. Cédric's explicit decision: a recurring title always
-- keeps the same tags, so tagging happens once per title, not once
-- per airing. Existing programs data (this app's own editorial
-- "category" field, migrations/0001_init.sql) has always been purely
-- editorial — this table is the first place IAB Content Taxonomy
-- codes (the real industry standard for contextual ad targeting) get
-- attached, so that context can eventually be passed to the real Ad
-- Server's own decision process via the existing REST/MCP surface.
--
-- source distinguishes an automatically-derived mapping (from the
-- existing editorial category, see lib/iab-taxonomy.js) from a
-- manual adjustment — re-running the automatic mapping must never
-- silently clobber a manual correction someone already made.

CREATE TABLE IF NOT EXISTS content_iab_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT NOT NULL,
  title TEXT NOT NULL,          -- exact title, as stored on programs.title (not a franchise-prefix or fuzzy grouping)
  iab_tags TEXT NOT NULL,       -- JSON array of {taxonomy_version, code, label}
  source TEXT NOT NULL,         -- 'auto' | 'manual'
  updated_at TEXT NOT NULL,

  UNIQUE(channel_id, title)
);

CREATE INDEX IF NOT EXISTS idx_content_iab_tags_channel ON content_iab_tags(channel_id);
