-- 0009_ad_load_breaks_name.sql — adds an optional break_name column
-- to ad_load_breaks, now that a real OKAST break-level export has
-- actually been seen (ad_break_scte_report-2026-08-01-2026-08-23.csv,
-- uploaded by Cédric 2026-08-24). The real scheduling tool names each
-- break by its fixed-duration template ("Ad break 1min", "Ad break -
-- interprogrammes") rather than reporting a spot/avail count — Cédric
-- confirmed directly: "on n'a pas cette information dans l'outil de
-- scheduling, il crée des adbreaks d'une durée fixe, qui seront
-- ensuite remplis par l'adserver". avails_number (already nullable
-- since 0006) simply stays null for every row from this real export;
-- break_name is the genuinely new piece of information this format
-- carries instead.

ALTER TABLE ad_load_breaks ADD COLUMN break_name TEXT;
