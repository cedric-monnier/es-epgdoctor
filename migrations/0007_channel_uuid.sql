-- 0007_channel_uuid.sql — adds channel_uuid to every table currently
-- keyed by the provider's own raw channel_id, on Cédric's explicit
-- request: "les channel id ont des valeurs pas homogènes [...] la
-- base de données doit ajouter à chaque objet channel, programme,
-- users, des colonnes uuid et s'en servir comme clés principales".
--
-- Two of the three object types already had a real UUID as their
-- primary key before this migration existed: users.id and sources.id
-- (both models/users.js and models/sources.js already use
-- crypto.randomUUID() — see their own headers). What was actually
-- missing was using sources.id (the channel's own canonical UUID) as
-- the join/filter key across programs and the three ad_load tables,
-- instead of the provider's own raw channel_id — whose FORMAT varies
-- by provider (whatever the source feed happens to declare), with no
-- consistency or uniqueness guarantee across different providers.
--
-- channel_id is NOT removed from these tables — kept as-is, exactly
-- as Cédric asked ("on peut garder ce channel_id pour information"),
-- just no longer the column anything queries or joins on going
-- forward. channel_uuid is nullable: a check run from pasted content
-- (no URL, see routes/doctor.js's own `content` vs `url` branch) never
-- creates a source record, so there's no stable UUID to resolve for
-- that ad-hoc case — NULL there is a real, honest state, not a bug.
--
-- Backfilling existing rows (already-stored programs/ad_load data,
-- and existing users' channelIds allow-lists) is NOT done in this SQL
-- file — it needs the KV `sources` catalog (mapping provider
-- channel_id -> UUID) that only the Worker itself can read, not a
-- pure D1 migration. See POST /admin/migrate-channel-uuid
-- (routes/admin.js) instead, run once after this migration is applied.

ALTER TABLE programs ADD COLUMN channel_uuid TEXT;
CREATE INDEX IF NOT EXISTS idx_programs_channel_uuid_start ON programs(channel_uuid, start_at);

ALTER TABLE ad_load_daily ADD COLUMN channel_uuid TEXT;
CREATE INDEX IF NOT EXISTS idx_ad_load_daily_channel_uuid ON ad_load_daily(channel_uuid);

ALTER TABLE ad_load_hourly ADD COLUMN channel_uuid TEXT;
CREATE INDEX IF NOT EXISTS idx_ad_load_hourly_channel_uuid ON ad_load_hourly(channel_uuid, date);

ALTER TABLE ad_load_breaks ADD COLUMN channel_uuid TEXT;
CREATE INDEX IF NOT EXISTS idx_ad_load_breaks_channel_uuid ON ad_load_breaks(channel_uuid, break_start);
