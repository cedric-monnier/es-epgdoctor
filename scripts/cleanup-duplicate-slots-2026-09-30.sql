-- One-off production cleanup (1.9.83): keeps ONE row per exact
-- (channel_id, start_at, end_at) slot — freshest checked_at, then a row
-- that has a program_id, then lowest id. Expected: ~9 202 rows deleted
-- (count was 103 178 rows before, 8 188 duplicated slots).
--   wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./scripts/cleanup-duplicate-slots-2026-09-30.sql
DELETE FROM programs WHERE id IN (
  SELECT id FROM (
    SELECT id, ROW_NUMBER() OVER (
      PARTITION BY channel_id, start_at, end_at
      ORDER BY checked_at DESC, (program_id IS NULL) ASC, id ASC
    ) AS rn
    FROM programs
    WHERE channel_id IS NOT NULL AND start_at IS NOT NULL AND end_at IS NOT NULL
  ) WHERE rn > 1
);
