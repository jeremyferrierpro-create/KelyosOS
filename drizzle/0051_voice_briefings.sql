-- specs/070 : Briefing & débriefing vocaux — artefact persisté par jour.
-- Table `voice_briefings` : un briefing/débriefing = faits collectés +
-- sections synthétisées + texte parlé, historisé par (tenant, principal,
-- kind, local_date). Dédup automatique garantie par index partiel :
-- UN SEUL trigger='auto' par kind et par jour, même en course.
-- Additive + idempotente : IF NOT EXISTS / gardes pg_constraint partout.
-- Aligné sur specs/070-briefing-debriefing-vocal/data-model.md.

CREATE TABLE IF NOT EXISTS voice_briefings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES kernel_tenants(id) ON DELETE CASCADE,
  principal_id  uuid NOT NULL,
  kind          varchar(20) NOT NULL,
  local_date    date NOT NULL,
  trigger_kind  varchar(20) NOT NULL,
  version       integer NOT NULL DEFAULT 1,
  status        varchar(20) NOT NULL DEFAULT 'generating',
  facts         jsonb NOT NULL DEFAULT '{}'::jsonb,
  sections      jsonb NOT NULL DEFAULT '[]'::jsonb,
  spoken        text NOT NULL DEFAULT '',
  model         varchar(120) NOT NULL DEFAULT '',
  sources       jsonb NOT NULL DEFAULT '[]'::jsonb,
  error         varchar(500),
  created_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  CONSTRAINT voice_briefings_principal_fk FOREIGN KEY (tenant_id, principal_id)
    REFERENCES kernel_principals(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT voice_briefings_kind_chk CHECK (kind IN ('briefing','debriefing')),
  CONSTRAINT voice_briefings_trigger_chk CHECK (trigger_kind IN ('auto','manual','routine')),
  CONSTRAINT voice_briefings_status_chk CHECK (status IN ('generating','ready','failed')),
  CONSTRAINT voice_briefings_version_chk CHECK (version >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS voice_briefings_auto_dedup
  ON voice_briefings (tenant_id, principal_id, kind, local_date)
  WHERE trigger_kind = 'auto';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS voice_briefings_owner_day
  ON voice_briefings (tenant_id, principal_id, kind, local_date DESC);
