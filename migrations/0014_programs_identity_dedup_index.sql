-- 0014_programs_identity_dedup_index.sql — covering index for the
-- NEW identity-based dedup path in queryProgramsInRange()
-- (models/programs.js, 2026-08-25 — Cédric's real bug report: a
-- program's schedule correction between two checks left an earlier,
-- incomplete/erroring row visible forever in Timeline/Analyse, since
-- the old dedup grouped by exact (start_at, end_at) rather than by
-- the program's own persistent identity).
--
-- The fix's own query joins back on (program_id, checked_at) after
-- resolving each candidate's freshest known version — idx_programs_
-- program_id (migration 0012) only covers program_id alone, so that
-- join still required a separate row lookup for checked_at. This
-- composite index covers it directly.
--
-- Partial (WHERE program_id IS NOT NULL): a meaningful share of rows
-- still have no program_id (everything predating migration 0012, or
-- a resolution failure) — indexing those NULLs would grow the index
-- for zero read benefit, since the identity-based query itself never
-- looks at them.
--
-- program_id alone (not channel_id, program_id) as the leading
-- column: program_id is already channel-scoped by construction
-- (resolveProgramIdentities keys identities by channel_id + match
-- signal — models/program-identities.js), so a given program_id
-- value only ever belongs to one channel. No need to carry channel_id
-- in this index too.

CREATE INDEX IF NOT EXISTS idx_programs_identity_dedup
  ON programs(program_id, checked_at)
  WHERE program_id IS NOT NULL;
