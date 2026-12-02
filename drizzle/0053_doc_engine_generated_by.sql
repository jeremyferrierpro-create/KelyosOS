-- specs/079/081 — `generated_by = 'llm:doc-engine'` sur prd_project_docs.
--
-- La spec 079 a introduit le moteur documentaire multi-passes et la
-- valeur `llm:doc-engine` dans le type TS d'`upsertDoc`, mais le CHECK
-- `prd_project_docs_generated_by_chk` n'a jamais été migré : tout
-- insert de section `docs/.engine/*` était rejeté en base (mesuré en
-- live le 29/11 — `specify` → failed `generation_failed`).
--
-- Correctif minimal : même liste + 'llm:doc-engine'. Aucune autre
-- valeur n'est admise.

ALTER TABLE prd_project_docs
  DROP CONSTRAINT prd_project_docs_generated_by_chk;
--> statement-breakpoint
ALTER TABLE prd_project_docs
  ADD CONSTRAINT prd_project_docs_generated_by_chk
  CHECK (generated_by IN ('llm:converse','llm:doc-engine','template','user'));
