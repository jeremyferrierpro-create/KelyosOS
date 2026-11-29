# Tasks — 079 Moteur documentaire multi-moteurs

> Format Spec Kit. [P] = parallélisable. MVP = T001-T014 (CDC multi-pass + verify 11).

## Phase 1 — Fondations pures

- [x] T001 [P] `src/lib/atelier/doc-sections.ts` : `DocSectionSpec`, `DocPlan`, `CDC_PLAN` (~15 sections), `MAX_SECTIONS=24`, `planForDoc` (null hors CDC pour l'instant)
- [x] T002 [P] `src/lib/atelier/doc-sections.test.ts` : plan valide, sections ordonnées, bornes min≤max, `planForDoc` null pour autres docs
- [x] T003 [P] `src/lib/atelier/doc-budget.ts` : `DocBudget`, `DOC_BUDGETS` (cdc-skeleton/cdc-section/cdc-assemble/doc-standard/coherence), `budgetFor`
- [x] T004 [P] `src/lib/atelier/doc-budget.test.ts` : budgets bornés (≤60k chars, timeout ≤240s), `budgetFor` inconnu → erreur nommée
- [x] T005 [P] `src/lib/atelier/skills-catalog.ts` : `DocSkill` zod, `DOC_SKILLS` initial (≥4 skills rédaction), `skillsForDoc`, `skillsPromptBlock` borné ≤4000 car.
- [x] T006 [P] `src/lib/atelier/skills-catalog.test.ts` : zod valide au load, filtrage appliesTo, bloc borné, body ≤2000

## Phase 2 — Moteur (US1 : CDC multi-passes)

- [x] T007 `src/lib/atelier/doc-engine.ts` : `EngineRunReport`, `DocEngineDeps`, `generateDocEngine` (journal run.json, sections persistées `docs/.engine/`, assemblage, provenance)
- [x] T008 `src/lib/atelier/doc-engine.test.ts` : provider factice → sections→artefacts→run.json→assembled→provenance ; échec section → KernelError nommé ; dépassement budget → blocked avant appel
- [x] T009 `coherenceReview` : checks déclaratifs → écarts persistés `docs/.engine/cdc/coherence.json`
- [x] T010 assemblage déterministe `assembleDoc` (titre+sections triées+TOC) + test

## Phase 3 — Intégration docs.ts

- [x] T011 `generateCdc` délègue à `generateDocEngine` quand `planForDoc` non-null ; fallback mono-passe conservé
- [x] T012 `CANONICAL_DOCS` exporté (Object.keys REGENERABLE_DOCS) + `generateVerificationReport` : expected 4→11, section écarts moteur lue
- [x] T013 `llmDocPrompt` : + `skillsPromptBlock` injecté `<skills>` ; `persistLlmDoc` provenance enrichie (engine/sections/calls/skills/coherence)
- [x] T014 `docs.test.ts` étendu : verify 11 docs, provenance moteur, mono-passe inchangé

## Phase 4 — Rôle modèle + filtrage interne

- [x] T015 `src/lib/planner/config.ts` : `ModelRole` + `"doc"` (défaut converse), `modelForRole("doc")` testé
- [x] T016 Filtre `.engine/` : listing docs UI/route + ZIP deliver exclut `docs/.engine/*`

## Phase 5 — Portes

- [x] T017 `scripts/check-atelier-doc-engine.ts` : sonde live (plan, budgets, skills, run specify jetable, verify 11)
- [ ] T018 SC-001 : mesure pagination PDF CDC produit ≥50 p. (quickstart niveau 4)
- [x] T019 `tsc --noEmit` + eslint + vitest atelier verts
- [x] T020 Evidence + commit + REGISTRE P103 → EN COURS
