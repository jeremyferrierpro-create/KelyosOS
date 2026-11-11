-- 0030 — CLÉS ÉTRANGÈRES `ON DELETE SET NULL` QUALIFIÉES PAR COLONNE (feature 047 / P071 / C-101, défaut D-FK-01).

-- Contexte MESURÉ le 02/11/2026, en LECTURE SEULE (`scripts/probe-fk-setnull.mjs`, sortie
-- `log/v2-probe-fk-setnull.log`, `PROBE_EXIT=0`) : **93** clés étrangères du schéma `public`
-- relues dans `pg_constraint` (+ `pg_attribute` pour la nullabilité RÉELLE, +
-- `pg_get_constraintdef` pour la forme RÉELLEMENT stockée), **21** en `SET NULL`/`SET DEFAULT`,
-- dont **3** en défaut. Le défaut d'écriture : une action `ON DELETE SET NULL` **non qualifiée**
-- sur une FK **composite** nullie **toutes** les colonnes de la contrainte — y compris `tenant_id`,
-- qui est `NOT NULL` — donc le `DELETE` de la cible échoue en `23502 null value in column
-- "tenant_id" violates not-null constraint` au lieu de détacher la référence. Le **DDL est
-- accepté** : seule une suppression révèle le défaut. C'est précisément pourquoi les vérifications
-- structurelles de `apply-0018` et `apply-0019` n'ont rien vu et pourquoi les promesses
-- « une référence, pas une dépendance » (`018`, `019`) et « les pièces jointes sont des références »
-- (`027`) ne sont pas tenues pour les lignes réellement liées.
--
-- LES TROIS CONTRAINTES EN DÉFAUT, avec leur déclaration d'origine (le registre `D-FK-01` du 29/10
-- n'en nommait QUE DEUX — la troisième a été trouvée en rejouant la prescription du défaut
-- lui-même : « la liste complète doit être relue dans `pg_constraint`, pas supposée ») :
--   * `prd_deliverables_artifact_fk`        — `0019_production_governed.sql` L84–85
--   * `erp_documents_source_quote_fk`       — `0018_erp_governed.sql`        L83–84
--   * `erp_document_attachments_artifact_fk`— `0025_en16931_full.sql`        L393–394  ← NOUVELLE
--
-- LE PRÉCÉDENT EST DANS CE DÉPÔT ET DÉJA PROUVÉ : `0020_notifications.sql` L115–121 EXPLIQUE le
-- mécanisme avant de l'employer (`ON DELETE SET NULL ("project_id")`) et `scripts/apply-0020.mjs`
-- étape (e) l'a JOUÉ en base (notifications liées 2, liens nullifiés 2, `tenant_id` intact 2) ;
-- `0021_mail_outbox.sql` a retenu la même forme (`(document_id)`). Cette migration reproduit un
-- fait établi, elle n'invente pas une forme.
--
-- CE QUE CETTE MIGRATION FAIT :
--   * pour CHACUNE des trois contraintes : `DROP CONSTRAINT IF EXISTS` puis `ADD CONSTRAINT` avec
--     l'action `ON DELETE SET NULL (<colonne facultative>)` — la qualification porte UNIQUEMENT sur
--     la colonne de lien (`artifact_id`, `source_quote_id`), JAMAIS sur `tenant_id` ;
--   * les mêmes NOMS de contrainte sont réutilisés : le fossé se ferme sans renommer quoi que ce
--     soit, et la sonde reste comparabile à elle-même ;
--   * RIEN D'AUTRE : aucune colonne ajoutée/retirée/retypée, aucune ligne lue ou réécrite (un
--     `DROP`/`ADD` de contrainte ne touche pas les données), aucune autre contrainte touchée —
--     les 18 FK `SET NULL` correctes (mono-colonnes nullables) et les 72 autres FK du schéma
--     restent telles quelles (principe VI : additif, et périmètre = mesure).
--
-- CE QU'ELLE NE PRÉTEND PAS : elle rend la suppression POSSIBLE, elle ne prouve pas qu'un écran
-- la déclenche correctement — les voies `/api/artifacts` et ERP ne changent ni de contrat, ni de
-- portée, ni de garde. La preuve est la SUPPRESSION JOUÉE (T011 avant / T014 après de
-- `specs/047-fk-set-null-par-colonne/tasks.md`, plus `scripts/verify-fk-set-null-live.ts`).

--> statement-breakpoint

-- 1) `prd_deliverables_artifact_fk` — un LIVRABLE se réclame d'un ARTEFACT de stockage (#25).
--    Promesse `specs/019` (FR-006 / US4.3) : « nettoyer un artefact n'efface pas le travail livré ».
--    Forme actuelle (lue en base) : FK (tenant_id, artifact_id) … ON DELETE SET NULL  →  23502.
ALTER TABLE "prd_deliverables" DROP CONSTRAINT IF EXISTS "prd_deliverables_artifact_fk";
--> statement-breakpoint
ALTER TABLE "prd_deliverables"
  ADD CONSTRAINT "prd_deliverables_artifact_fk" FOREIGN KEY ("tenant_id", "artifact_id")
    REFERENCES "artifacts"("tenant_id", "id") ON DELETE SET NULL ("artifact_id");
--> statement-breakpoint

-- 2) `erp_documents_source_quote_fk` — une FACTURE porte la TRACE du DEVIS dont elle dérive.
--    Promesse `specs/018` : « le devis d'origine est une trace, pas une dépendance ».
--    Le lien se détache, le document dérivé survit dans SON tenant — le gel à l'émission (invariant
--    6) n'est pas touché : nullifier une référence sortante ne réécrit aucun document émis.
ALTER TABLE "erp_documents" DROP CONSTRAINT IF EXISTS "erp_documents_source_quote_fk";
--> statement-breakpoint
ALTER TABLE "erp_documents"
  ADD CONSTRAINT "erp_documents_source_quote_fk" FOREIGN KEY ("tenant_id", "source_quote_id")
    REFERENCES "erp_documents"("tenant_id", "id") ON DELETE SET NULL ("source_quote_id");
--> statement-breakpoint

-- 3) `erp_document_attachments_artifact_fk` — une PIÈCE JOINTE d'un document est une RÉFÉRENCE à
--    l'artefact (`specs/027`, `0025`). Trouvée par la relecture intégrale, pas par la mémoire.
ALTER TABLE "erp_document_attachments" DROP CONSTRAINT IF EXISTS "erp_document_attachments_artifact_fk";
--> statement-breakpoint
ALTER TABLE "erp_document_attachments"
  ADD CONSTRAINT "erp_document_attachments_artifact_fk" FOREIGN KEY ("tenant_id", "artifact_id")
    REFERENCES "artifacts"("tenant_id", "id") ON DELETE SET NULL ("artifact_id");
