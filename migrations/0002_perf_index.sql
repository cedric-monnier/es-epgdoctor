-- 0002_perf_index.sql — covering index for the dedup-by-slot query
-- pattern used by queryProgramsInRange() (channel-history +
-- channel-dna): GROUP BY (channel_id, start_at, end_at) then a
-- self-join back on (channel_id, start_at, end_at, checked_at).
--
-- Why this matters as data grows: insert-only writes mean an actively-
-- monitored channel accumulates repeat snapshots of the same time
-- slot over time. The GROUP BY has to scan every one of those
-- snapshots to find the freshest per slot, even though the deduped
-- RESULT size stays roughly constant — so this query gets slower as
-- retention fills up, not as "real" content grows. The old
-- (channel_id, start_at) index only partially covered this: end_at
-- and checked_at still required separate row lookups. This composite
-- index covers the whole access pattern, avoiding those lookups.
--
-- The old 2-column index is now redundant (a query on just
-- channel_id+start_at can still use this index's leading columns),
-- so it's dropped rather than left to pay its write cost for no
-- remaining read benefit.

DROP INDEX IF EXISTS idx_programs_channel_start;

CREATE INDEX IF NOT EXISTS idx_programs_dedup_cover
  ON programs(channel_id, start_at, end_at, checked_at);
