-- 0026 — RACINE D'ATELIER par projet (feature 039 / P063 / C-118, étape 1 du plan).
--
-- Contexte MESURÉ le 31/10/2026 (défaut D-FK-06) : `src/lib/kernel/orchestrated-store.ts`
-- fabriquait son contexte d'exécution avec `root: process.cwd()` (2 sites de production,
-- L586 et L684). Une écriture approuvée par un humain atteignait donc le dépôt de Kelyos
-- lui-même. Et `kernel_projects` (migration 0015) ne portait AUCUNE colonne de racine : il
-- n'y avait rien à transmettre, d'où le repli sur le répertoire courant.
--
-- CE QUE CETTE MIGRATION FAIT :
--   * ADDITIF : une colonne nullable et deux `CHECK`. Aucune colonne existante n'est modifiée,
--     aucune ligne n'est reprise, aucune donnée n'est supprimée ;
--   * NULLABLE exprès : un projet sans racine est un projet dont l'atelier n'est pas
--     provisionné (décision D4). `NULL` est un état honnête, pas une anomalie à masquer par
--     une valeur par défaut ;
--   * `workspace_root` non vide : `btrim() <> ''` refuse la chaîne vide et le blanc, qui
--     ne désignent aucun dossier ;
--   * `workspace_root` ABSOLU : un chemin relatif dépend du répertoire courant — exactement
--     ce que cette unité supprime. La borne accepte un lecteur Windows (`C:\` ou `C:/`) et un
--     chemin POSIX (`/…`), et refuse tout le reste ;
--   * REJOUIABLE : `ADD COLUMN IF NOT EXISTS`, contraintes dans des blocs
--     `DO $$ … EXCEPTION WHEN duplicate_object THEN NULL END $$`.
--
-- CE QU'ELLE NE FAIT PAS, volontairement :
--   * aucun trigger d'immutabilité : « une racine ne se réécrit pas » est tenu par la
--     réclamation atomique `UPDATE … WHERE workspace_root IS NULL RETURNING *` (route POST),
--     pas par de la magie en base ;
--   * aucun backfill, aucune valeur par défaut : deviner une racine pour les 3 projets
--     existants serait inventer une valeur ;
--   * `drizzle/meta/_journal.json` n'est pas touché : le journal est alimenté par
--     `scripts/apply-0026.mjs`, qui vérifie l'EFFET RÉEL en base et non le texte du fichier.

ALTER TABLE "kernel_projects"
  ADD COLUMN IF NOT EXISTS "workspace_root" text;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "kernel_projects"
    ADD CONSTRAINT "kernel_projects_workspace_root_not_empty"
    CHECK ("workspace_root" IS NULL OR btrim("workspace_root") <> '');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "kernel_projects"
    ADD CONSTRAINT "kernel_projects_workspace_root_absolute"
    CHECK ("workspace_root" IS NULL OR "workspace_root" ~ '^([A-Za-z]:[\\/]|/)');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
