-- 0003_error_flag.sql — has_error column, computed once at insert
-- time from the SAME Doctor validation flags already run for the
-- check (see lib/doctor.js's ERROR_SEVERITY_FLAGS — missingTitle,
-- missingTime, invalidRange, zeroDuration; NOT warnings like overlap).
--
-- NULL for rows inserted before this migration — genuinely unknown,
-- not "no error". Aggregations (lib/heatmap.js's quality metric) must
-- exclude NULL rows from the denominator rather than treating them as
-- a clean bill of health.
--
-- This also lets the timeline's error marker (1.5.15) eventually work
-- on D1-sourced historical blocks, not just the current check's own
-- window — report.programs' flags only ever existed for one check;
-- has_error survives in the row itself.

ALTER TABLE programs ADD COLUMN has_error INTEGER;
