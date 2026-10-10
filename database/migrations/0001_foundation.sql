-- KelyOS vNext FOUNDATION-02 — single migration chain (vNext only).
-- Applies on PostgreSQL 14+. No OS2 schema (v1..v31) is imported here.
-- Recorded in schema_migrations as version 0001_foundation.
-- RLS: tenant isolation enforced per table; service role bypasses RLS only
-- for migrations. Application code must always set app.tenant_id and goes
-- through the @kelyos/data tenant gate as well (defense in depth).

BEGIN;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tenants (
  tenant_id TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  user_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_users_tenant ON users(tenant_id);

CREATE TABLE IF NOT EXISTS runs (
  run_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  trace_id TEXT NOT NULL,
  actor_id TEXT NULL,
  task_class TEXT NOT NULL,
  tool_name TEXT NULL,
  status TEXT NOT NULL CHECK (status IN (
    'CREATED','QUEUED','RUNNING','COMPLETED','FAILED','CANCEL_REQUESTED','CANCELLED'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ NULL,
  finished_at TIMESTAMPTZ NULL
);
CREATE INDEX IF NOT EXISTS idx_runs_tenant ON runs(tenant_id);
CREATE INDEX IF NOT EXISTS idx_runs_status ON runs(status);

CREATE TABLE IF NOT EXISTS run_events (
  seq BIGSERIAL PRIMARY KEY,
  event_id TEXT NOT NULL UNIQUE,
  run_id TEXT NOT NULL REFERENCES runs(run_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  trace_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN (
    'run.created','run.queued','run.started',
    'tool.requested','tool.started','tool.completed','tool.failed',
    'approval.requested','approval.resolved',
    'run.completed','run.failed','run.cancel_requested','run.cancelled'
  )),
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_run_events_run ON run_events(run_id, seq);
CREATE INDEX IF NOT EXISTS idx_run_events_tenant ON run_events(tenant_id);

CREATE TABLE IF NOT EXISTS approvals (
  approval_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  trace_id TEXT NOT NULL,
  run_id TEXT NULL REFERENCES runs(run_id) ON DELETE SET NULL,
  tool_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING','APPROVED','REJECTED','EXPIRED')),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ NULL,
  ttl_ms BIGINT NOT NULL DEFAULT 900000
);
CREATE INDEX IF NOT EXISTS idx_approvals_tenant ON approvals(tenant_id);
CREATE INDEX IF NOT EXISTS idx_approvals_status ON approvals(status);

-- A PRIMARY KEY constraint accepts only plain columns, never an expression.
-- The intended uniqueness is (tool_id, tenant-or-global): a NULL tenant means
-- a global tool. Model it faithfully as a UNIQUE EXPRESSION INDEX on
-- (tool_id, COALESCE(tenant_id, '')), which also satisfies the upsert target
-- `ON CONFLICT (tool_id, COALESCE(tenant_id, ''))` used by the data plane.
CREATE TABLE IF NOT EXISTS tools (
  tool_id TEXT NOT NULL,
  version TEXT NOT NULL,
  tenant_id TEXT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (version <> '')
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_tools_tool_tenant
  ON tools (tool_id, COALESCE(tenant_id, ''));

CREATE TABLE IF NOT EXISTS tool_executions (
  execution_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(run_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  trace_id TEXT NOT NULL,
  tool_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OK','DENIED','FAILED')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ NULL,
  error TEXT NULL
);
CREATE INDEX IF NOT EXISTS idx_tool_executions_run ON tool_executions(run_id);
CREATE INDEX IF NOT EXISTS idx_tool_executions_tenant ON tool_executions(tenant_id);

-- Row-level security: application rows are invisible across tenants.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE run_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE tools ENABLE ROW LEVEL SECURITY;
ALTER TABLE tool_executions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON users;
CREATE POLICY tenant_isolation ON users
  USING (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON runs;
CREATE POLICY tenant_isolation ON runs
  USING (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON run_events;
CREATE POLICY tenant_isolation ON run_events
  USING (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON approvals;
CREATE POLICY tenant_isolation ON approvals
  USING (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON tools;
CREATE POLICY tenant_isolation ON tools
  USING (tenant_id IS NULL OR tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON tool_executions;
CREATE POLICY tenant_isolation ON tool_executions
  USING (tenant_id = current_setting('app.tenant_id', true));

INSERT INTO schema_migrations(version) VALUES ('0001_foundation')
ON CONFLICT (version) DO NOTHING;

COMMIT;
