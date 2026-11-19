-- specs/069 : Atelier — usine à projet web. Quatre tables `prd_project_*` :
-- le projet client (brief validé, jamais une intention), la machine à états
-- des 6 étapes du pipeline (pending|running|done|blocked|failed), les
-- documents Markdown versionnés et les fichiers générés bornés.
-- Types et règles alignés sur specs/069-atelier-projet-web/data-model.md.
-- Toutes les lignes portent tenant_id + principal_id ; les FK composites
-- (vers prd_projects(tenant_id,id) et kernel_principals(tenant_id,id))
-- interdisent les références cross-tenant. `prd_projects` est une table
-- DISTINCTE de kernel_projects (socle Projet/Workspace 014, tenant-scoped
-- sans principal_id) : le projet Atelier est possédé par un principal, comme
-- crm_*/erp_*/prd_deliverables de 0019.
-- Additive + idempotente : IF NOT EXISTS / gardes pg_constraint partout.
-- Portées atelier:read / atelier:write accordées aux détenteurs de
-- project:write (le porteur du socle Projet porte l'Atelier), même patron
-- que production:read/write en 0019.

CREATE TABLE IF NOT EXISTS prd_projects (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES kernel_tenants(id) ON DELETE CASCADE,
  principal_id uuid NOT NULL,
  name         varchar(120) NOT NULL,
  slug         varchar(140) NOT NULL,
  brief        jsonb NOT NULL,
  stack        varchar(60) NOT NULL DEFAULT 'nextjs-ts-tailwind',
  stage        varchar(30) NOT NULL DEFAULT 'brief',
  delivered_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  -- Cible des clés composites filles : (tenant_id, id) explicitement unique.
  CONSTRAINT prd_projects_tenant_id_unique UNIQUE (tenant_id, id),
  CONSTRAINT prd_projects_principal_fk FOREIGN KEY (tenant_id, principal_id)
    REFERENCES kernel_principals(tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
-- Garde pour une base où prd_projects existerait déjà sans la contrainte.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'prd_projects_tenant_id_unique'
  ) THEN
    ALTER TABLE prd_projects
      ADD CONSTRAINT prd_projects_tenant_id_unique UNIQUE (tenant_id, id);
  END IF;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS prd_project_steps (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id     uuid NOT NULL,
  tenant_id      uuid NOT NULL,
  principal_id   uuid NOT NULL,
  key            varchar(30) NOT NULL,
  state          varchar(20) NOT NULL DEFAULT 'pending',
  artifact_ref   varchar(200),
  attempts       integer NOT NULL DEFAULT 0,
  blocked_reason varchar(300),
  started_at     timestamptz,
  finished_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT prd_project_steps_key_chk
    CHECK (key IN ('specify','plan','tasks','generate','verify','deliver')),
  CONSTRAINT prd_project_steps_state_chk
    CHECK (state IN ('pending','running','done','blocked','failed')),
  CONSTRAINT prd_project_steps_attempts_chk CHECK (attempts >= 0),
  CONSTRAINT prd_project_steps_tenant_id_unique UNIQUE (tenant_id, id),
  -- La clé composite (tenant_id, project_id) rend impossible le rattachement
  -- d'une étape au projet d'un autre tenant, même si l'id fuitait.
  CONSTRAINT prd_project_steps_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES prd_projects(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT prd_project_steps_principal_fk FOREIGN KEY (tenant_id, principal_id)
    REFERENCES kernel_principals(tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS prd_project_docs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid NOT NULL,
  tenant_id    uuid NOT NULL,
  principal_id uuid NOT NULL,
  path         varchar(200) NOT NULL,
  title        varchar(160) NOT NULL,
  body         text NOT NULL,
  generated_by varchar(40) NOT NULL,
  provenance   jsonb NOT NULL DEFAULT '{}',
  version      integer NOT NULL DEFAULT 1,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT prd_project_docs_generated_by_chk
    CHECK (generated_by IN ('llm:converse','template','user')),
  CONSTRAINT prd_project_docs_version_chk CHECK (version >= 1),
  CONSTRAINT prd_project_docs_path_chk
    CHECK (path ~ '^[A-Za-z0-9_./-]+\.md$' AND path NOT LIKE '%..%'),
  CONSTRAINT prd_project_docs_tenant_project_unique UNIQUE (tenant_id, project_id, id),
  CONSTRAINT prd_project_docs_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES prd_projects(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT prd_project_docs_principal_fk FOREIGN KEY (tenant_id, principal_id)
    REFERENCES kernel_principals(tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS prd_project_files (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid NOT NULL,
  tenant_id    uuid NOT NULL,
  principal_id uuid NOT NULL,
  path         varchar(300) NOT NULL,
  lang         varchar(20),
  content      text NOT NULL,
  generated_by varchar(40) NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT prd_project_files_generated_by_chk
    CHECK (generated_by IN ('scaffold','llm:converse','template','user')),
  CONSTRAINT prd_project_files_path_chk
    CHECK (path !~ '(^|/)\.\.(/|$)' AND path ~ '^[A-Za-z0-9_./-]+$'),
  CONSTRAINT prd_project_files_tenant_project_unique UNIQUE (tenant_id, project_id, id),
  CONSTRAINT prd_project_files_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES prd_projects(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT prd_project_files_principal_fk FOREIGN KEY (tenant_id, principal_id)
    REFERENCES kernel_principals(tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS prd_projects_slug_uq
  ON prd_projects(tenant_id, principal_id, slug);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS prd_projects_owner_idx
  ON prd_projects(tenant_id, principal_id, created_at DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS prd_project_steps_project_key_uq
  ON prd_project_steps(project_id, key);
--> statement-breakpoint
-- UN SEUL `running` par projet : la base refuse le double-départ, le code
-- ne peut pas le contourner par une condition de course.
CREATE UNIQUE INDEX IF NOT EXISTS prd_project_steps_running_uq
  ON prd_project_steps(project_id) WHERE state = 'running';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS prd_project_steps_owner_idx
  ON prd_project_steps(tenant_id, principal_id, project_id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS prd_project_docs_path_uq
  ON prd_project_docs(project_id, path);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS prd_project_docs_owner_idx
  ON prd_project_docs(tenant_id, principal_id, project_id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS prd_project_files_path_uq
  ON prd_project_files(project_id, path);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS prd_project_files_owner_idx
  ON prd_project_files(tenant_id, principal_id, project_id);
--> statement-breakpoint
-- Portées réelles `atelier:read` / `atelier:write`, accordées aux principaux
-- qui détiennent déjà `project:write` : l'Atelier vit DANS un espace de
-- travail et n'ouvre aucun droit nouveau au-delà du socle. Idempotent et
-- strictement additif — même patron que production:read/write en 0019.
UPDATE kernel_principals
SET scopes = array_append(scopes, 'atelier:read')
WHERE scopes @> ARRAY['project:write']::text[]
  AND NOT (scopes @> ARRAY['atelier:read']::text[]);
--> statement-breakpoint
UPDATE kernel_principals
SET scopes = array_append(scopes, 'atelier:write')
WHERE scopes @> ARRAY['project:write']::text[]
  AND NOT (scopes @> ARRAY['atelier:write']::text[]);
