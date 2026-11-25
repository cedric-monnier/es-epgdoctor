-- 0019_monetization.sql — daily monetization figures reported by
-- external distribution partners (e.g. Patrick Spica Productions,
-- reporting on behalf of the Rakuten platform), one row per (channel,
-- platform, date, market, device_type). See lib/monetization.js for
-- the parsing/normalization side and models/monetization.js for
-- persistence. UPSERT-only, same reasoning as ad_load_daily
-- (0004_ad_load.sql): a partner's report IS the authoritative daily
-- aggregate for that dimension combination — a corrected re-send
-- should overwrite in place, not pile up duplicate/conflicting rows.
--
-- `platform` is the actual monetizing storefront/app (rakuten,
-- pluto_tv, samsung_tv_plus, ...) — deliberately NOT the same thing as
-- `provider_name` (the partner who manages/syndicates the channel on
-- that platform and forwards the numbers, e.g.
-- "FR-Patrick Spica Productions"). Cédric, 2026-09-25: "il faut
-- referencer cela comme la monetisation sur Rakuten [...] on aura
-- d'autres plateformes potentiellement, donc il faudra a un moment que
-- cela soit un selecteur de plateforme" — kept as its own column,
-- chosen explicitly at import time (see routes/monetization.js), since
-- a single partner can report for multiple platforms (Adrenaline is
-- also being onboarded onto Pluto TV / Samsung TV Plus separately) and
-- different partners could in principle report for the same platform.
--
-- market and device_type default to '' rather than allowing NULL —
-- SQLite treats NULL as distinct-from-everything in a UNIQUE
-- constraint (multiple NULL rows would NOT collide and NOT dedupe),
-- which would silently break the whole point of this being upsert-only.
-- The model layer (models/monetization.js) always coalesces missing
-- values to '' before binding, so this constraint actually holds in
-- practice.
CREATE TABLE IF NOT EXISTS monetization_daily (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT NOT NULL,
  channel_uuid TEXT,
  platform TEXT NOT NULL,
  provider_name TEXT,
  report_date TEXT NOT NULL,              -- YYYY-MM-DD
  market TEXT NOT NULL DEFAULT '',
  device_type TEXT NOT NULL DEFAULT '',
  currency TEXT,
  plays INTEGER,
  impressions INTEGER,
  gross_revenue REAL,
  operating_cost REAL,
  net_revenue REAL,
  revenue_share REAL,
  -- Raw partner-side content id (e.g. Spica's own "LC_CONTENT") and
  -- title, kept purely for traceability/debugging — NEVER used as a
  -- join key. On the real Spica/Rakuten file this diagnosed the
  -- integration against, LC_CONTENT was NULL on 45% of rows and
  -- inconsistent on the rest, so channel_id (chosen explicitly by the
  -- person at import time, exactly like the Ad Load Profile import) is
  -- the only trustworthy identity here.
  source_content_id TEXT,
  source_content_title TEXT,
  imported_at TEXT NOT NULL,
  source_file TEXT,
  UNIQUE(channel_id, platform, report_date, device_type, market)
);

CREATE INDEX IF NOT EXISTS idx_monetization_channel_platform_date ON monetization_daily(channel_id, platform, report_date);
