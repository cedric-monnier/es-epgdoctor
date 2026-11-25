-- 0018_stream_checks.sql — HLS stream technical analysis results.
--
-- Cédric, 2026-09-15: "je voudrais ajouter un onglet 'stream', qui
-- permettent d'analyser le flux HLS associé à chaque chaine [...]
-- l'objectif est d'avoir une analyse technique de la qualité du flux,
-- un inspecteur et un outil de recommandation/optimisation." Analyzes
-- the channel's own existing `player_url` (sources table, already the
-- real HLS URL feeding the video.js player in the Analyse header) —
-- no new per-channel configuration needed.
--
-- One row per real analysis run, insert-only (same append-and-prune
-- shape as `programs`, not update-in-place) — lets the Stream tab show
-- a real trend across checks, not just the latest snapshot. Retention
-- is a SEPARATE, SHORTER window than programs' own 90-day one
-- (RETENTION_DAYS in models/programs.js) — Cédric's own explicit
-- instruction: "historisé en D1 mais avec une retention de 15 jours."
-- This is a technical diagnostic snapshot of stream health, not EPG
-- history anyone browses back through — 15 days is enough to spot a
-- real regression trend without this table growing unbounded from a
-- frequent recurring check.
--
-- `result_json` carries the full structured analysis (master playlist
-- summary, per-variant playlist + real segment findings, the
-- recommendation list) as one JSON blob rather than a wide set of
-- columns — mirrors `pivot_sample`/`rule_engine` already being stored
-- as JSON blobs elsewhere in this codebase (see programs table and
-- doctor.js) for output that's read back and rendered whole, never
-- queried column-by-column in SQL.
CREATE TABLE IF NOT EXISTS stream_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT NOT NULL,
  checked_at TEXT NOT NULL,       -- ISO 8601, when this analysis ran
  player_url TEXT NOT NULL,       -- the exact URL analyzed (sources.player_url at the time — kept even if later changed/cleared, so a historical row remains self-explanatory)
  overall_status TEXT NOT NULL,   -- 'ok' | 'warning' | 'error' — worst severity across every real finding, for the sidebar/trend dot without re-parsing result_json
  variant_count INTEGER,          -- number of real renditions in the master playlist (NULL if the master playlist itself failed to fetch/parse)
  issue_count INTEGER NOT NULL DEFAULT 0,
  result_json TEXT NOT NULL       -- full structured StreamAnalysis result (see lib/stream-analyzer.js)
);

CREATE INDEX IF NOT EXISTS idx_stream_checks_channel_time ON stream_checks (channel_id, checked_at);
