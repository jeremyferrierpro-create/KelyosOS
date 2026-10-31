-- 0015 — socle Projet/Workspace GOUVERNÉ (feature 014).
--
-- Contexte : `/api/projects` servait la table historique `projects` SANS session et
-- SANS tenant (lecture, création et suppression anonymes, slug globalement unique).
-- Cette migration introduit le contenant réellement gouverné, isolé par tenant.
--
-- ÉTAT DU JOURNAL AU 28/10/2026 (mesuré, hachage par fichier) : 8 migrations tracées
-- (0000→0004, 0011_workflow_continuity, 0013, 0014). Les fichiers 0009, 0010 et 0012
-- sont PRÉSENTS EN BASE mais SANS enregistrement de journal (application antérieure par
-- script ponctuel). Ils ne sont ni rejoués ni modifiés ici : ce hors-journal est
-- antérieur et documenté, pas réparé en silence.
--
-- RÈGLES RESPECTÉES :
--   * ADDITIF uniquement : aucune table existante n'est modifiée ni supprimée ;
--   * IDEMPOTENT : rejouable sans effet de bord (IF NOT EXISTS partout) ;
--   * la table historique `projects` reste INTACTE (0 ligne en base au 28/10/2026),
--     elle n'est simplement plus exposée par l'API ;
--   * unicité du slug désormais portée par (tenant_id, slug) et non globalement.
--
-- Le grant `project:read` / `project:write` est accordé aux principaux qui détiennent
-- déjà `mission:write` : ils pilotent déjà les missions, dont le projet est le
-- contenant. L'ajout est idempotent (`array_append` sous condition d'absence) et ne
-- retire jamais aucun droit.

CREATE TABLE IF NOT EXISTS "kernel_projects" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "slug" varchar(100) NOT NULL,
  "name" varchar(150) NOT NULL,
  "description" text,
  "status" varchar(30) DEFAULT 'active' NOT NULL,
  "created_by" uuid REFERENCES "kernel_principals"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "kernel_projects_tenant_slug_unique" UNIQUE ("tenant_id", "slug")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_kernel_projects_tenant" ON "kernel_projects" ("tenant_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_kernel_projects_tenant_created" ON "kernel_projects" ("tenant_id", "created_at");
--> statement-breakpoint
UPDATE "kernel_principals"
SET "scopes" = array_append("scopes", 'project:read')
WHERE "scopes" @> ARRAY['mission:write']::text[]
  AND NOT ("scopes" @> ARRAY['project:read']::text[]);
--> statement-breakpoint
UPDATE "kernel_principals"
SET "scopes" = array_append("scopes", 'project:write')
WHERE "scopes" @> ARRAY['mission:write']::text[]
  AND NOT ("scopes" @> ARRAY['project:write']::text[]);
