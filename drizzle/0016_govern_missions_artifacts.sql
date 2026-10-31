-- Feature 015 — gouvernance de `missions` et `artifacts`.
--
-- ADDITIF STRICT : deux colonnes par table, quatre index. Aucune colonne d'origine
-- n'est supprimée, aucune contrainte existante n'est retirée ou réécrite.
-- `missions.project_id` et `artifacts.project_id` restent tels quels : ils pointent
-- vers la table legacy `projects` (pré-tenant) et ne sont plus JAMAIS écrits par les
-- routes gouvernées. Le lien gouverné vit dans `kernel_project_id`.
--
-- `tenant_id` est la clé d'isolation : toutes les lectures filtrent dessus, donc une
-- ligne sans propriétaire (NULL) devient invisible au lieu d'être exposée.
ALTER TABLE "missions" ADD COLUMN IF NOT EXISTS "tenant_id" uuid REFERENCES "kernel_tenants"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "missions" ADD COLUMN IF NOT EXISTS "kernel_project_id" uuid REFERENCES "kernel_projects"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_missions_tenant_created" ON "missions" ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_missions_tenant_project" ON "missions" ("tenant_id","kernel_project_id");--> statement-breakpoint
ALTER TABLE "artifacts" ADD COLUMN IF NOT EXISTS "tenant_id" uuid REFERENCES "kernel_tenants"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "artifacts" ADD COLUMN IF NOT EXISTS "kernel_project_id" uuid REFERENCES "kernel_projects"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_artifacts_tenant_created" ON "artifacts" ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_artifacts_tenant_mission" ON "artifacts" ("tenant_id","mission_id");--> statement-breakpoint
-- NOT NULL seulement s'il ne reste aucune ligne orpheline : sur une base vierge (cas
-- mesuré), la contrainte s'applique et « mission sans propriétaire » devient
-- inreprésentable. Sur une base portant d'anciennes lignes, la colonne reste nullable
-- et ces lignes restent invisibles (filtre tenant), sans réécrire le passé.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "missions" WHERE "tenant_id" IS NULL) THEN
    ALTER TABLE "missions" ALTER COLUMN "tenant_id" SET NOT NULL;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "artifacts" WHERE "tenant_id" IS NULL) THEN
    ALTER TABLE "artifacts" ALTER COLUMN "tenant_id" SET NOT NULL;
  END IF;
END $$;
