-- KelyOS vNext FOUNDATION-05 — application idempotency ledger (additive only).
-- Adds a tenant/scoped-key durable idempotency store so the application
-- execution core can detect same-key/different-params conflicts and replay
-- same-key/same-params results ACROSS a process restart (mission §9/§14).
-- This is a NEW migration; it never edits the already-applied 0001/0002 chain
-- (their checksums are recorded and must not change). PostgreSQL 14+.
-- The runner wraps this body in its own transaction and records the checksum.

BEGIN;

CREATE TABLE IF NOT EXISTS application_idempotency (
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  run_id TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, scope, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_app_idempotency_tenant
  ON application_idempotency(tenant_id);

ALTER TABLE application_idempotency ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON application_idempotency;
CREATE POLICY tenant_isolation ON application_idempotency
  USING (tenant_id = current_setting('app.tenant_id', true));

INSERT INTO schema_migrations(version) VALUES ('0003_application_idempotency')
ON CONFLICT (version) DO NOTHING;

COMMIT;
