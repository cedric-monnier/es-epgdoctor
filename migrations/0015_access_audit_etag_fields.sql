-- 0015_access_audit_etag_fields.sql — extends access_audit_log
-- (migration 0008) with the fields needed to actually diagnose an
-- ETag/304 report, rather than having to ask the partner to
-- reproduce it. Cédric, 2026-08-25, after being unable to answer
-- "l'adserver appelle et recois des 304, pourquoi?" with what the
-- audit trail had at the time: "je n'i pas ces infos. tu devrais
-- ameliorer notre section de log afin d'avoir acces a tout cela."
--
-- Four new columns, all nullable (existing rows before this
-- migration simply have them NULL — no backfill attempted, same
-- posture as every other additive column in this app, e.g.
-- programs.program_id from migration 0012):
--   query_string   — the real query string of the request (since,
--                    until, channel_id/channel_uuid...) — generic,
--                    not context-endpoint-specific, so any future
--                    endpoint's audit rows benefit too.
--   if_none_match  — what the CLIENT sent, verbatim. NULL when the
--                    endpoint doesn't support conditional GET, or the
--                    client didn't send one.
--   etag           — what WE computed/returned for this exact
--                    request, whether the response was 200 or 304.
--                    Comparing this against if_none_match directly
--                    answers "did the content really not change, or
--                    is our own ETag computation stale" without
--                    needing the partner to reproduce anything.
--   result_count   — generic result count (program_count for
--                    /channels/context today; any future endpoint can
--                    populate its own meaning here) — NULL on a 304,
--                    since there's no body to count from.

ALTER TABLE access_audit_log ADD COLUMN query_string TEXT;
ALTER TABLE access_audit_log ADD COLUMN if_none_match TEXT;
ALTER TABLE access_audit_log ADD COLUMN etag TEXT;
ALTER TABLE access_audit_log ADD COLUMN result_count INTEGER;
