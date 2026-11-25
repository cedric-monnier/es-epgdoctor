-- 0008_access_audit_log.sql — unified audit trail for the partner
-- REST API (/v1/api/*, models/api-keys.js), designed to also cover
-- a future MCP layer built on top of the same key system (Cédric's
-- explicit "gestion de token d'accès REST et MCP dissociés"
-- requirement) — access_channel distinguishes which one a given row
-- came from, mirroring the same column es-adserving's own
-- mcp_audit_logs table already uses for exactly this purpose. Only
-- 'api' rows exist until the MCP layer is built; the schema doesn't
-- need to change when it is.
--
-- Never stores the raw Authorization header or the API key itself —
-- only key_id (already a random UUID, not the secret) and a label
-- snapshot (so a later-renamed or deleted key's audit trail still
-- reads sensibly). Retention: a cron job (see lib/access-audit.js)
-- deletes rows older than 48h, matching the same deliberate,
-- compliance-motivated retention window es-adserving's own audit
-- table uses — a choice to mirror consistently rather than pick an
-- arbitrary different number without a stated reason.

CREATE TABLE IF NOT EXISTS access_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key_id TEXT NOT NULL,
  key_label TEXT,
  access_channel TEXT NOT NULL,  -- 'api' | 'mcp'
  method TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  created_at TEXT NOT NULL       -- ISO timestamp
);

CREATE INDEX IF NOT EXISTS idx_access_audit_created_at ON access_audit_log(created_at);
CREATE INDEX IF NOT EXISTS idx_access_audit_key_id ON access_audit_log(key_id);
