-- specs/066 FR-001/FR-007 : routines planifiées + journal d'exécution.
-- Une routine = un intent du catalogue vocal + déclencheur borné.
-- Jamais de DELETE : les runs restent pour l'audit.

CREATE TABLE IF NOT EXISTS voice_routines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  principal_id uuid NOT NULL,
  label varchar(120) NOT NULL,
  action_id varchar(60) NOT NULL,
  params jsonb NOT NULL DEFAULT '{}'::jsonb,
  trigger_kind varchar(20) NOT NULL,
  trigger_time varchar(5),               -- 'HH:MM' quand trigger_kind='schedule'
  enabled boolean NOT NULL DEFAULT true,
  last_run_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT voice_routines_trigger_chk CHECK (trigger_kind IN ('schedule','at_launch')),
  CONSTRAINT voice_routines_time_chk CHECK (
    (trigger_kind = 'schedule' AND trigger_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
    OR (trigger_kind = 'at_launch' AND trigger_time IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS voice_routines_due
  ON voice_routines (enabled, trigger_kind, trigger_time);
CREATE INDEX IF NOT EXISTS voice_routines_owner
  ON voice_routines (tenant_id, principal_id);

CREATE TABLE IF NOT EXISTS voice_routine_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  routine_id uuid NOT NULL REFERENCES voice_routines(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL,
  principal_id uuid NOT NULL,
  run_date date NOT NULL,                -- dédup : 1 run planifié / routine / jour
  trigger_kind varchar(20) NOT NULL,
  status varchar(20) NOT NULL,           -- ok | approval_pending | refused | failed | skipped
  detail varchar(500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT voice_routine_runs_status_chk CHECK (status IN ('ok','approval_pending','refused','failed','skipped'))
);
-- Dédup idempotente : un seul run planifié par routine et par jour.
CREATE UNIQUE INDEX IF NOT EXISTS uq_voice_routine_runs_dedupe
  ON voice_routine_runs (routine_id, run_date)
  WHERE trigger_kind = 'schedule';
CREATE INDEX IF NOT EXISTS voice_routine_runs_owner
  ON voice_routine_runs (tenant_id, principal_id, created_at DESC);
