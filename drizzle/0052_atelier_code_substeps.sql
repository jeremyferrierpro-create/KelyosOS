-- specs/081 — sous-étapes du code multi-étapes.
--
-- La machine à états canonique garde ses 6 clés. Les sous-étapes du
-- générateur de code (`generate.<famille>`) vivent dans la MÊME table
-- pour hériter de l'atomicité des transitions, du scope (tenant,
-- principal), des tentatives et du motif de blocage — sans FSM
-- parallèle ni table nouvelle.
--
-- La contrainte CHECK est remplacée par une liste FERMÉE : les 6 clés
-- canoniques + les 6 familles déclarées dans code-budget.ts. Toute
-- autre clé reste rejetée — pas de wildcard.

ALTER TABLE prd_project_steps
  DROP CONSTRAINT prd_project_steps_key_chk;
--> statement-breakpoint
ALTER TABLE prd_project_steps
  ADD CONSTRAINT prd_project_steps_key_chk
  CHECK (
    key IN ('specify','plan','tasks','generate','verify','deliver')
    OR key IN ('generate.squelette','generate.donnees','generate.metier',
               'generate.interface','generate.tests','generate.readme')
  );
