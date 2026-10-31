-- 0017 — CRM GOUVERNÉ (feature 016) : contacts/prospects et pipeline.
--
-- Contexte mesuré au 29/10/2026 : le catalogue déclare un moteur #14 « CRM Engine »
-- en SCAFFOLDED / CONTRACT-PROVEN, avec pour preuves `crm-vertical.ts`,
-- `/api/crm/{clients,leads,pipeline}` et `legacy /api/clients/*` — AUCUN n'existe dans
-- le dépôt, et la base ne portait aucune table de type CRM. Le moteur n'est donc pas
-- rebranché ici : il est créé, sous le même edge gouverné que 014/015.
--
-- RÈGLES RESPECTÉES :
--   * ADDITIF uniquement : deux tables nouvelles, aucun objet existant modifié ;
--   * IDEMPOTENT : rejouable sans effet de bord (IF NOT EXISTS partout) ;
--   * isolé par tenant, sans exception : `tenant_id NOT NULL` sur les deux tables ;
--   * le lien gouverné vers l'espace passe par `kernel_project_id` (jamais la table
--     legacy `projects`, dont les identifiants ne sont pas des espaces).
--
-- ISOLATION STRUCTURELLE, PAS SEULEMENT DÉFENSIVE : la clé étrangère de `crm_deals`
-- vers `crm_contacts` est COMPOSITE `(tenant_id, contact_id)`. Une affaire pointant le
-- contact d'un autre tenant est donc inreprésentable en base — le dépôt la refuse
-- aussi, mais la base ne pourrait pas la contenir même si le code se trompait.

CREATE TABLE IF NOT EXISTS "crm_contacts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "kernel_project_id" uuid REFERENCES "kernel_projects"("id") ON DELETE SET NULL,
  "name" varchar(150) NOT NULL,
  "company" varchar(150),
  "email" varchar(200),
  "phone" varchar(40),
  "status" varchar(30) DEFAULT 'lead' NOT NULL,
  "notes" text,
  "created_by" uuid REFERENCES "kernel_principals"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "crm_contacts_status_chk" CHECK ("status" IN ('lead', 'prospect', 'client', 'archived')),
  -- Cible de la clé composite de `crm_deals` : (tenant_id, id) est unique puisque `id`
  -- est déjà clé primaire — cette contrainte existe pour rendre la FK composite légale.
  CONSTRAINT "crm_contacts_tenant_id_unique" UNIQUE ("tenant_id", "id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_crm_contacts_tenant_created" ON "crm_contacts" ("tenant_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_crm_contacts_tenant_status" ON "crm_contacts" ("tenant_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_crm_contacts_tenant_project" ON "crm_contacts" ("tenant_id", "kernel_project_id");
--> statement-breakpoint
-- Un e-mail identique dans DEUX tenants est légitime (deux entreprises distinctes) ;
-- dans UN MÊME tenant c'est un doublon. L'index est PARTIEL : un contact sans e-mail
-- (prospect rencontré en salon) n'entre jamais dans la contrainte, donc plusieurs
-- contacts sans e-mail coexistent sans se gêner.
CREATE UNIQUE INDEX IF NOT EXISTS "crm_contacts_tenant_email_unique"
  ON "crm_contacts" ("tenant_id", lower("email"))
  WHERE "email" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "crm_deals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "kernel_project_id" uuid REFERENCES "kernel_projects"("id") ON DELETE SET NULL,
  "contact_id" uuid NOT NULL,
  "title" varchar(200) NOT NULL,
  -- Entier de centimes : de l'argent ne se stocke pas en flottant.
  "amount_cents" integer DEFAULT 0 NOT NULL,
  "currency" varchar(3) DEFAULT 'EUR' NOT NULL,
  "stage" varchar(30) DEFAULT 'new' NOT NULL,
  "expected_close_date" date,
  "notes" text,
  "created_by" uuid REFERENCES "kernel_principals"("id") ON DELETE SET NULL,
  "won_at" timestamp with time zone,
  "lost_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "crm_deals_contact_fk" FOREIGN KEY ("tenant_id", "contact_id")
    REFERENCES "crm_contacts"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "crm_deals_stage_chk" CHECK ("stage" IN ('new', 'qualified', 'proposal', 'negotiation', 'won', 'lost')),
  CONSTRAINT "crm_deals_amount_chk" CHECK ("amount_cents" >= 0),
  CONSTRAINT "crm_deals_currency_chk" CHECK ("currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_crm_deals_tenant_created" ON "crm_deals" ("tenant_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_crm_deals_tenant_stage" ON "crm_deals" ("tenant_id", "stage");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_crm_deals_tenant_contact" ON "crm_deals" ("tenant_id", "contact_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_crm_deals_tenant_project" ON "crm_deals" ("tenant_id", "kernel_project_id");
--> statement-breakpoint
-- Portées réelles `crm:read` / `crm:write`, accordées aux principaux qui détiennent
-- déjà `project:write` : le CRM vit DANS un espace de travail, il n'ouvre aucun droit
-- nouveau au-delà de ceux du socle. Idempotent et strictement additif (jamais de retrait).
UPDATE "kernel_principals"
SET "scopes" = array_append("scopes", 'crm:read')
WHERE "scopes" @> ARRAY['project:write']::text[]
  AND NOT ("scopes" @> ARRAY['crm:read']::text[]);
--> statement-breakpoint
UPDATE "kernel_principals"
SET "scopes" = array_append("scopes", 'crm:write')
WHERE "scopes" @> ARRAY['project:write']::text[]
  AND NOT ("scopes" @> ARRAY['crm:write']::text[]);
