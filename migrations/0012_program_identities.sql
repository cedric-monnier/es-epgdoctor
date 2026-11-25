-- 0012_program_identities.sql — persistent identity for EPG programs,
-- the second half of the OKAST Ad Server V7 context endpoint spec's
-- own blocking question (section 10). Cédric's explicit decision
-- (2026-08-25): build an internal identifier now (UUID + fuzzy
-- title/schedule matching) rather than wait on providers — separate
-- from the ad-break identity work (migrations/0011), since the
-- underlying data sources (EPG feed vs OKAST SCTE export) are
-- entirely different systems with no shared identity concept between
-- them.
--
-- programs itself stays insert-only, unchanged — that design is
-- deliberate (migrations/0001_init.sql's own header: it's what makes
-- change-detection possible, diffing snapshots of the same channel
-- over time needs both the old and new rows side by side). This
-- migration does NOT touch that property. Instead:
--
-- program_id (new column on programs, nullable): populated AFTER each
-- insert, by a separate resolution pass (resolveProgramIdentities,
-- models/program-identities.js) that runs once per check/refresh,
-- right after insertPrograms itself. Nullable because older rows
-- (already in D1 before this migration) never get backfilled
-- retroactively — they simply have no program_id and won't appear in
-- /v1/api/channels/context (which only ever reads rows that carry
-- one) until the channel is next checked.
--
-- program_identities: the actual identity registry, ONE row per
-- distinct real-world scheduled program instance (not per programs
-- row — a program checked 5 times over its own lifetime resolves to
-- the SAME identity row, updated in place each time it's re-seen).
--   - match_key: the program's own source-provided uid
--     (programs.uid), when the feed's id_scheme is genuinely
--     exploitable (not 'none'/'unknown') — the strong, exact match
--     path. NULL when no usable source id exists for this program.
--   - title/last_seen_start_at: the fuzzy-match path when match_key
--     is NULL — matched against a NEW program row with the same
--     title and a start_at within a bounded tolerance of
--     last_seen_start_at (see resolveProgramIdentities's own
--     MATCH_TOLERANCE_MS for the exact window, a first-pass
--     approximation, not a calibrated value). Both fields are kept
--     current on every re-sighting — this is what lets a program
--     whose start_at was corrected in check N+1 still resolve to the
--     SAME identity in check N+2, not just against its original,
--     now-stale sighting.
--   - Real, documented limitation (same posture as migrations/0011's
--     own honesty about ad breaks): if BOTH title and start_at change
--     meaningfully at once for a program with no usable source uid,
--     this scheme cannot tell that apart from a genuinely new
--     program replacing the old one — it will create a new identity.
--     Only a real source-provided id (match_key) is immune to this.

ALTER TABLE programs ADD COLUMN program_id TEXT;
CREATE INDEX IF NOT EXISTS idx_programs_program_id ON programs(program_id);

CREATE TABLE IF NOT EXISTS program_identities (
  id TEXT PRIMARY KEY,              -- crypto.randomUUID() — this IS the public program_id exposed by /v1/api/channels/context
  channel_id TEXT NOT NULL,
  match_key TEXT,                   -- programs.uid, when id_scheme is exploitable; NULL otherwise
  title TEXT NOT NULL,               -- most recent known title, for fuzzy matching and diagnostics
  last_seen_start_at TEXT NOT NULL,  -- most recent known start_at, for fuzzy matching and diagnostics
  first_seen_at TEXT NOT NULL,       -- checked_at of the check that first created this identity
  last_seen_at TEXT NOT NULL,        -- checked_at of the check that most recently re-confirmed this identity
  UNIQUE(channel_id, match_key)
);

CREATE INDEX IF NOT EXISTS idx_program_identities_channel_title ON program_identities(channel_id, title, last_seen_start_at);
