-- 0027 — ANCRE MISSION → PROJET (feature 039 / P063 / C-118, étape « ancre » du plan).
--
-- Contexte MESURÉ le 31/10/2026. La correction de D-FK-06 (« root: process.cwd() ») exige
-- qu'une mission sache À QUEL PROJET elle appartient pour pouvoir résoudre la racine de son
-- atelier. Or il n'existait AUCUN lien : `src/lib/kernel/orchestrator.ts` `MissionDef` (L51)
-- ne porte pas de `projectId` ; la table `kernel_orchestrated_missions` (migration 0004) n'a
-- aucune colonne projet (13 colonnes relevées : tenant, principal, correlation, goal, state,
-- declaration, report, error, idempotency, contract, executor, parent, conversation). Les 2
-- sites `process.cwd()` n'avaient donc RIEN À CONSULTER. Cette migration pose l'ancre.
--
-- CE QUE CETTE MIGRATION FAIT :
--   * ADDITIF : une colonne NULLABLE + un index. Aucune colonne modifiée, aucune ligne
--     reprise, aucune donnée supprimée (même discipline que 0016 pour `kernel_project_id`) ;
--   * NULLABLE exprès et RÉTRO-COMPATIBLE : les missions déjà en base et les tests existants
--     continuent de s'insérer sans projet. Une mission SANS `kernel_project_id` ne peut pas
--     écrire (la route de résolution la refuse `project_root_missing`, décision propriétaire
--     du 31/10) — le NULL est un état honnête, pas un blanc-seing pour écrire sur le dépôt ;
--   * ON DELETE SET NULL : supprimer un projet ne supprime PAS l'historique de ses missions,
--     qui garde valeur de preuve ; l'ancre devient NULL, l'écriture devient donc refusée ;
--   * REJOUIABLE : `ADD COLUMN IF NOT EXISTS` et `CREATE INDEX IF NOT EXISTS`.
--
-- CE QU'ELLE NE FAIT PAS, volontairement :
--   * aucun backfill : relier les missions existantes à un projet serait DEVINER une
--     appartenance (décision D4) ;
--   * pas de garde d'appartenance tenant en `CHECK` (une règle inter-lignes ne tient pas dans
--     un CHECK) : l'isolation est tenue par la lecture de la route, qui joint `tenant_id`.

ALTER TABLE "kernel_orchestrated_missions"
  ADD COLUMN IF NOT EXISTS "kernel_project_id" uuid
  REFERENCES "kernel_projects"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_orch_missions_tenant_project"
  ON "kernel_orchestrated_missions" ("tenant_id", "kernel_project_id");
