-- KelyOS vNext FOUNDATION-10 — deterministic multi-step orchestration event vocabulary (additive).
-- FOUNDATION-10 journals every structured Observation of the decision loop on
-- the EXISTING run_events stream (mission F10 §observation: NO parallel log /
-- event system). 0005 had widened the run_events.type CHECK to the F01..F08
-- superset; this migration widens it again to a SUPERSET by adding the
-- orchestration.observation type used by the multi-step runtime. It is a NEW
-- migration: 0001/0002/0003/0004/0005 are untouched (their recorded checksums
-- stay valid). Widening a CHECK never loses existing rows.
-- PostgreSQL 14+. The runner wraps this body in its own transaction.

BEGIN;

ALTER TABLE run_events DROP CONSTRAINT IF EXISTS run_events_type_check;

ALTER TABLE run_events ADD CONSTRAINT run_events_type_check CHECK (type IN (
  'run.created','run.queued','run.started',
  'tool.requested','tool.started','tool.completed','tool.failed',
  'approval.requested','approval.resolved',
  'run.completed','run.failed','run.cancel_requested','run.cancelled',
  'ai.demand.created','ai.demand.decided','ai.demand.denied','ai.demand.deferred',
  'ai.resource.reserved','ai.model.loading','ai.model.ready','ai.model.busy','ai.model.released',
  'ai.inference.requested','ai.inference.started','ai.inference.completed','ai.inference.failed',
  'ai.model.loaded','ai.model.releasing',
  'orchestration.observation'
));

INSERT INTO schema_migrations(version) VALUES ('0006_orchestration_events')
ON CONFLICT (version) DO NOTHING;

COMMIT;
