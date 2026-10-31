-- 0019 — PRODUCTION GOUVERNÉE (feature 019 / P054) : livrables, temps passé, historique d'états.
--
-- Contexte mesuré au 29/10/2026 : le catalogue déclare le moteur #16 « Production Engine »
-- PLANNED / NOT_PROVEN avec `evidence: []` depuis la récitation de G1 — les preuves
-- d'inventaire du 28/10 (`production-vertical.ts`, `/api/production/summary`) étaient des
-- fantômes. Aucune route `/api/production/*`, aucune table `prd_*` (25 `pgTable(` mesurées,
-- zéro occurrence du domaine). Cette migration ne rebranche rien : elle CRÉE, sur le socle
-- Projets (#23, P049) et Artefacts (#25, P050) déjà prouvés en vif.
--
-- RÈGLES RESPECTÉES :
--   * ADDITIF : trois tables nouvelles, des index, deux grants additifs. Aucun objet
--     existant modifié ni supprimé ; `drizzle/meta/_journal.json` n'est pas touché ;
--   * IDEMPOTENT : rejouable sans effet de bord (`IF NOT EXISTS` partout) ;
--   * isolé par tenant sans exception : `tenant_id NOT NULL` sur les trois tables ;
--   * le temps est un ENTIER de minutes (`minutes_int`) : aucun flottant n'entre dans un
--     cumul, à la manière des centimes de l'ERP (0018) ;
--   * l'AVANCEMENT n'existe nulle part en colonne : il se déduit des états des livrables à
--     la lecture. Stocker un pourcentage, c'en écrire un qui ment dès le lendemain.
--
-- ISOLATION STRUCTURELLE, PAS SEULEMENT DÉFENSIVE : toute clé étrangère est COMPOSITE
-- `(tenant_id, …)`. Un livrable collé au projet d'un autre tenant, une entrée de temps
-- rattachée au livrable d'un autre projet, une preuve de livraison pointée sur l'artefact
-- d'un voisin sont inreprésentables EN BASE — même si le code de l'application se trompait.
--
-- DEUX INDEX UNIQUES COMPOSITES ADDITIFS, et c'est le point structurel de cette migration :
-- `kernel_projects` (0015) et `artifacts` (0016) n'exposaient AUCUNE cible `UNIQUE
-- (tenant_id, id)` — leur clé primaire est mono-colonne, et PostgreSQL refuse une FK
-- composite sur une cible non couverte par un index unique. Sans ces deux index, la clé
-- étrangère composite `(tenant_id, kernel_project_id)` serait IMPOSSIBLE : l'isolation ne
-- serait plus qu'une convention du code. Un index est un objet NOUVEAU : il ne modifie ni
-- colonne, ni contrainte, ni ligne existante — strictement additif donc, et sans effet sur
-- les deux domaines déjà `PROVEN-LIVE` qu'il rend plus sûrs.
--
-- INTÉGRITÉ DU RATTACHEMENT, DÉLIBÉRÉE :
--   * `prd_time_entries` → `prd_deliverables` sur TROIS colonnes `(tenant_id,
--     kernel_project_id, deliverable_id)` : l'entrée de temps ne peut pas pointer un
--     livrable d'un AUTRE projet, même du même tenant. `MATCH SIMPLE` (défaut) laisse la
--     contrainte inappliquée quand `deliverable_id` est NULL — l'entrée rattachée au seul
--     projet reste possible, et c'est voulu ;
--   * `kernel_project_id` → `ON DELETE CASCADE` : un espace emporte ses livrables et ses
--     entrées de temps, cohérent avec `kernel_projects` (P049) ;
--   * `artifact_id` → `ON DELETE SET NULL` : la preuve de livraison est une référence au
--     stockage #25, pas une dépendance. Nettoyer un artefact n'efface pas le travail livré.

-- Cibles des clés composites : posées AVANT les tables qui s'y référencent.
CREATE UNIQUE INDEX IF NOT EXISTS "kernel_projects_tenant_id_unique"
  ON "kernel_projects" ("tenant_id", "id");
--> statement-breakpoint
-- `artifacts.tenant_id` est nullable (lignée pré-tenant gelée) : les artefacts historiques
-- sans propriétaire ne peuvent donc PAS être attachés comme preuve de livraison — un NULL
-- ne satisfait aucune clé composite. C'est le comportement voulu, pas un effet de bord.
CREATE UNIQUE INDEX IF NOT EXISTS "artifacts_tenant_id_unique"
  ON "artifacts" ("tenant_id", "id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "prd_deliverables" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  -- NOT NULL : un livrable n'existe que rattaché à un espace gouverné (FR-001). La
  -- production est une vue du travail d'un espace, pas un registre flottant.
  "kernel_project_id" uuid NOT NULL,
  "title" varchar(200) NOT NULL,
  -- Le CYCLE est la seule vérité stockée d'un livrable. L'avancement se déduit de cette
  -- colonne agrégée, il n'est jamais écrit ici.
  "state" varchar(20) DEFAULT 'todo' NOT NULL,
  "due_on" date,
  -- Preuve de livraison optionnelle, contrainte au MÊME tenant par la FK composite.
  "artifact_id" uuid,
  "note" text,
  "created_by" uuid REFERENCES "kernel_principals"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "prd_deliverables_title_chk" CHECK (char_length("title") BETWEEN 1 AND 200),
  -- Liste fermée, et c'est le DUO de `states.ts` : la base refuse un état que le code ne
  -- connaît pas, le code refuse une transition que la base autoriserait. Un test compare
  -- les deux listes (`production-pure.test.ts`).
  CONSTRAINT "prd_deliverables_state_chk" CHECK ("state" IN ('todo', 'doing', 'done', 'blocked')),
  -- Cibles des clés composites filles : deux promesses distinctes, donc deux contraintes.
  CONSTRAINT "prd_deliverables_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  -- La promesse du trio : un livrable est identifié par (tenant, projet, id), ce qui rend
  -- le rattachement d'une entrée de temps à un livrable d'un autre projet impossible.
  CONSTRAINT "prd_deliverables_tenant_project_id_unique" UNIQUE ("tenant_id", "kernel_project_id", "id"),
  CONSTRAINT "prd_deliverables_project_fk" FOREIGN KEY ("tenant_id", "kernel_project_id")
    REFERENCES "kernel_projects"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "prd_deliverables_artifact_fk" FOREIGN KEY ("tenant_id", "artifact_id")
    REFERENCES "artifacts"("tenant_id", "id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "prd_time_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "kernel_project_id" uuid NOT NULL,
  -- Facultatif : une entrée se compte sur le projet sans nommer de livrable.
  "deliverable_id" uuid,
  -- ENTIER de minutes, strictement positif et borné à une journée. « 0 minute » n'est pas
  -- un temps relevé, et 100 000 minutes est une erreur de saisie, pas une donnée.
  "minutes_int" integer NOT NULL,
  -- Date de relevé et non horodatage d'écriture : une heure passée hier se relit à sa date.
  "logged_on" date NOT NULL,
  "note" varchar(500),
  "created_by" uuid REFERENCES "kernel_principals"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "prd_time_entries_minutes_chk" CHECK ("minutes_int" BETWEEN 1 AND 1440),
  CONSTRAINT "prd_time_entries_note_chk" CHECK ("note" IS NULL OR char_length("note") BETWEEN 1 AND 500),
  -- Le projet porte l'entrée ; la cohérence avec le livrable est jugée par la FK TRIO ci-
  -- dessous, pas par une colonne `project_id` redite que le livrable contredirait.
  CONSTRAINT "prd_time_entries_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "prd_time_entries_project_fk" FOREIGN KEY ("tenant_id", "kernel_project_id")
    REFERENCES "kernel_projects"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "prd_time_entries_deliverable_fk" FOREIGN KEY ("tenant_id", "kernel_project_id", "deliverable_id")
    REFERENCES "prd_deliverables"("tenant_id", "kernel_project_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "prd_deliverable_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
  "deliverable_id" uuid NOT NULL,
  -- NULL pour l'événement de création : un livrable qui naît ne vient de nulle part.
  "from_state" varchar(20),
  "to_state" varchar(20) NOT NULL,
  "at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "prd_deliverable_events_from_state_chk" CHECK (
    "from_state" IS NULL OR "from_state" IN ('todo', 'doing', 'done', 'blocked')
  ),
  CONSTRAINT "prd_deliverable_events_to_state_chk" CHECK (
    "to_state" IN ('todo', 'doing', 'done', 'blocked')
  ),
  -- Un événement n'a pas de sens sans son livrable : CASCADE, et le tenant est dans la clé.
  CONSTRAINT "prd_deliverable_events_deliverable_fk" FOREIGN KEY ("tenant_id", "deliverable_id")
    REFERENCES "prd_deliverables"("tenant_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint
-- Agrégation d'avancement : tout se lit par (tenant, projet) et se groupe par état.
CREATE INDEX IF NOT EXISTS "idx_prd_deliverables_tenant_project_state"
  ON "prd_deliverables" ("tenant_id", "kernel_project_id", "state");
--> statement-breakpoint
-- Index PARTIEL : une échéance n'existe que pour ceux qui en portent une. Compter les
-- livrables en retard sur un index qui inclut les sans-échéance serait compter du vide.
CREATE INDEX IF NOT EXISTS "idx_prd_deliverables_tenant_due"
  ON "prd_deliverables" ("tenant_id", "due_on")
  WHERE "due_on" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_prd_deliverables_tenant_artifact"
  ON "prd_deliverables" ("tenant_id", "artifact_id")
  WHERE "artifact_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_prd_time_entries_tenant_project"
  ON "prd_time_entries" ("tenant_id", "kernel_project_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_prd_time_entries_tenant_deliverable"
  ON "prd_time_entries" ("tenant_id", "deliverable_id")
  WHERE "deliverable_id" IS NOT NULL;
--> statement-breakpoint
-- Le cumul se date : une période se juge sur `logged_on`, pas sur l'heure d'enregistrement.
CREATE INDEX IF NOT EXISTS "idx_prd_time_entries_tenant_logged_on"
  ON "prd_time_entries" ("tenant_id", "logged_on");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_prd_deliverable_events_tenant_deliverable"
  ON "prd_deliverable_events" ("tenant_id", "deliverable_id", "at");
--> statement-breakpoint
-- Portées réelles `production:read` / `production:write`, accordées aux principaux qui
-- détiennent déjà `project:write` : le suivi de production vit DANS un espace de travail et
-- n'ouvre aucun droit nouveau au-delà du socle. Idempotent et strictement additif.
UPDATE "kernel_principals"
SET "scopes" = array_append("scopes", 'production:read')
WHERE "scopes" @> ARRAY['project:write']::text[]
  AND NOT ("scopes" @> ARRAY['production:read']::text[]);
--> statement-breakpoint
UPDATE "kernel_principals"
SET "scopes" = array_append("scopes", 'production:write')
WHERE "scopes" @> ARRAY['project:write']::text[]
  AND NOT ("scopes" @> ARRAY['production:write']::text[]);
