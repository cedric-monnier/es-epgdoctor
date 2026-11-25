-- 0011_ad_load_breaks_stable_id.sql — persistent identity for ad
-- breaks, the concrete answer to the OKAST Ad Server V7 context
-- endpoint spec's own blocking question (section 10):
-- "Il ne faut pas fabriquer un ID à partir de start + title, car une
-- simple correction d'horaire changerait artificiellement l'identité
-- de l'objet."
--
-- Two columns, two different lifetimes:
--
-- stable_id: a real crypto.randomUUID(), assigned ONCE per
-- (channel_id, break_start) — see upsertAdLoadBreaks (models/adload.js),
-- which only ever sets it on first INSERT (COALESCE against the
-- existing row's own value on conflict), never overwritten by a
-- later re-import of the same break_start. This is what
-- /v1/api/channels/context exposes as break_id whenever OKAST's own
-- persistent ID (below) isn't yet known for that row. Its real
-- limitation, documented rather than hidden: if a break's own
-- break_start is genuinely CORRECTED (not just re-imported
-- unchanged), the existing UNIQUE(channel_id, break_start) key no
-- longer matches, so the corrected break lands as a brand-new row
-- with a brand-new stable_id — this internal scheme cannot yet
-- survive a real start-time correction. Only OKAST's own persistent
-- ID (once it ships) can, since it travels with the break rather
-- than being derived from its own schedule position.
--
-- okast_break_id: reserved for OKAST's own future persistent break
-- identifier — confirmed by Cédric (2026-08-25) as announced/planned
-- but not yet present in real exports. Always NULL today; parsed and
-- stored once a real file carries it (parseAdLoadBreaksCsv/
-- detectAdLoadCsvFormat will need a further update at that point,
-- not yet made since no real column name exists to detect against
-- yet). Once populated for a row, takes priority over stable_id as
-- the exposed break_id — a real external identity is strictly better
-- than our own internally-fabricated one. Kept updatable on re-import
-- (unlike stable_id) so a row imported before OKAST shipped this
-- feature can still pick it up on a later re-import once available.

ALTER TABLE ad_load_breaks ADD COLUMN stable_id TEXT;
ALTER TABLE ad_load_breaks ADD COLUMN okast_break_id TEXT;

CREATE INDEX IF NOT EXISTS idx_ad_load_breaks_stable_id ON ad_load_breaks(stable_id);
