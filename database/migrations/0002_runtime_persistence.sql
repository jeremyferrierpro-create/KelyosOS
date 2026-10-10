-- KelyOS vNext FOUNDATION-03 — runtime persistence (second migration only).
-- Adds the columns the real data plane needs for durable runs, per-run event
-- ordering, and idempotent replay. Applied AFTER 0001_foundation via the
-- checksummed migration runner (packages/data/src/postgres/migrate.ts).
-- PostgreSQL 14+. No OS2 schema is referenced. Transactional (the runner wraps
-- this body in a single transaction and records version + checksum atomically).

BEGIN;

-- Migration bookkeeping: checksum column used by the runner's integrity check.
ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum TEXT;

-- Runs: persist the deterministic result payload and an optional idempotency
-- key so a replayed vertical slice returns the same run instead of re-executing.
ALTER TABLE runs ADD COLUMN IF NOT EXISTS result JSONB NULL;
ALTER TABLE runs ADD COLUMN IF NOT EXISTS idempotency_key TEXT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_runs_tenant_idempotency
  ON runs(tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Run events: monotone per-run sequence (independent of the global BIGSERIAL),
-- unique per run so a duplicate append on the same (run, seq) is impossible.
ALTER TABLE run_events ADD COLUMN IF NOT EXISTS run_seq BIGINT NULL;
UPDATE run_events SET run_seq = seq WHERE run_seq IS NULL;
ALTER TABLE run_events ALTER COLUMN run_seq SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_run_events_run_seq
  ON run_events(run_id, run_seq);

-- Idempotency ledger for sensitive, non-run-scoped operations (double approval,
-- double cancellation). Tenant-scoped under RLS like the rest of the plane.
CREATE TABLE IF NOT EXISTS idempotency_keys (
  idempotency_key TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  result_ref TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_idempotency_tenant ON idempotency_keys(tenant_id);

ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON idempotency_keys;
CREATE POLICY tenant_isolation ON idempotency_keys
  USING (tenant_id = current_setting('app.tenant_id', true));

INSERT INTO schema_migrations(version) VALUES ('0002_runtime_persistence')
ON CONFLICT (version) DO NOTHING;

COMMIT;
