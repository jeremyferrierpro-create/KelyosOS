-- KelyOS vNext FOUNDATION-07 — AI demand & resource event vocabulary (additive).
-- The AI DEMAND / RESOURCE GOVERNOR plane records its decisions on the EXISTING
-- run_events stream (mission §12: no parallel AIEventStore). 0001 pinned a CHECK
-- on run_events.type to the F01..F06 run/tool/approval types; this migration
-- widens that CHECK to a SUPERSET by adding the ai.* domain events. It is a NEW
-- migration: 0001/0002/0003 are untouched (their recorded checksums stay valid).
-- Widening a CHECK never loses existing rows (all old types remain allowed).
-- PostgreSQL 14+. The runner wraps this body in its own transaction.

BEGIN;

-- Drop the original (implicitly named) run_events.type CHECK and re-add the
-- superset. IF EXISTS keeps the migration idempotent on a fresh or replayed run.
ALTER TABLE run_events DROP CONSTRAINT IF EXISTS run_events_type_check;

ALTER TABLE run_events ADD CONSTRAINT run_events_type_check CHECK (type IN (
  'run.created','run.queued','run.started',
  'tool.requested','tool.started','tool.completed','tool.failed',
  'approval.requested','approval.resolved',
  'run.completed','run.failed','run.cancel_requested','run.cancelled',
  'ai.demand.created','ai.demand.decided','ai.demand.denied','ai.demand.deferred',
  'ai.resource.reserved','ai.model.loading','ai.model.ready','ai.model.busy','ai.model.released'
));

INSERT INTO schema_migrations(version) VALUES ('0004_ai_demand_events')
ON CONFLICT (version) DO NOTHING;

COMMIT;
