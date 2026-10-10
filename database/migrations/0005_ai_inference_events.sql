-- KelyOS vNext FOUNDATION-08 — controlled local inference event vocabulary (additive).
-- FOUNDATION-08 drives a strictly governed local inference on the EXISTING
-- run_events stream (mission §13: no parallel log/event system). 0004 had
-- widened the run_events.type CHECK to the F01..F07 + ai.* demand types; this
-- migration widens it again to a SUPERSET by adding the ai.inference.* and the
-- canonical ai.model.loaded/releasing events used by the controlled inference
-- plane. It is a NEW migration: 0001/0002/0003/0004 are untouched (their
-- recorded checksums stay valid). Widening a CHECK never loses existing rows.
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
  'ai.model.loaded','ai.model.releasing'
));

INSERT INTO schema_migrations(version) VALUES ('0005_ai_inference_events')
ON CONFLICT (version) DO NOTHING;

COMMIT;
