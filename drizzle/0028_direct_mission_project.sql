-- 0028 — ANCRE MISSION DIRECTE → PROJET (feature 039 / P063 / C-118, défaut D-FK-12).

-- Contexte MESURÉ le 31/10/2026. La 0027 a ancré les missions ORCHESTRÉES
-- (`kernel_orchestrated_missions`). Il restait un CHEMIN DIRECT non couvert, mesuré :
--   * table `kernel_missions` (migration 0002/Phase 2) — 13 colonnes, AUCUNE colonne projet ;
--   * interface `MissionRecord` (`src/lib/kernel/mission.ts`) — pas de `projectId` ;
--   * 2 sites `root: process.cwd()` en production NON confinés par la 0027 :
--       `src/app/api/cockpit/missions/[id]/execute/route.ts` L46
--       `src/app/api/runtime/missions/[id]/execute/route.ts` L43
--     tous deux appelant `executeMission` (moteur Phase 3), qui passe `root` aux outils
--     dont `file.write`. Spéc. §8 : « un troisième site découvert plus tard ROUVRE ce
--     chantier, pas une réserve » — D-FK-12 rouvre donc 039, et cette migration pose l'ancre
--     manquante pour que la route puisse CONFENER au projet comme T007 l'a fait pour
--     l'orchestré.
--
-- CE QUE CETTE MIGRATION FAIT :
--   * ADDITIF : une colonne NULLABLE + un index. Aucune colonne modifiée, aucune ligne
--     reprise, aucune donnée supprimée (même discipline que 0027) ;
--   * NULLABLE exprès et RÉTRO-COMPATIBLE : les `kernel_missions` déjà en base et les
--     tests existants continuent de s'insérer sans projet. Une mission SANS `kernel_project_id`
--     ne peut pas écrire (la route la refuse `project_root_missing`, décision propriétaire du
--     31/10) — le NULL est un état honnête, pas un blanc-seing pour écrire sur le dépôt ;
--   * ON DELETE SET NULL : supprimer un projet ne supprime PAS l'historique de ses missions,
--     qui garde valeur de preuve ; l'ancre devient NULL, l'écriture devient donc refusée ;
--   * REJOUIABLE : `ADD COLUMN IF NOT EXISTS` et `CREATE INDEX IF NOT EXISTS`.
--
-- CE QU'ELLE NE FAIT PAS, volontairement :
--   * aucun backfill : relier les missions existantes à un projet serait DEVINER une
--     appartenance (décision D4) ;
--   * pas de garde d'appartenance tenant en `CHECK` (une règle inter-lignes ne tient pas dans
--     un CHECK) : l'isolation est tenue par la garde fail-closed de la route de création
--     (`createMission` vérifie que le projet appartient au tenant) et par la lecture
--     `resolveRootForMission` qui joint `tenant_id`.

ALTER TABLE "kernel_missions"
  ADD COLUMN IF NOT EXISTS "kernel_project_id" uuid
  REFERENCES "kernel_projects"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_kernel_missions_tenant_project"
  ON "kernel_missions" ("tenant_id", "kernel_project_id");
