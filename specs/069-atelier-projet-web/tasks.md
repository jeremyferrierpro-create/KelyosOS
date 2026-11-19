# Tasks: Atelier — usine à projet web

**Input**: plan.md, spec.md, data-model.md, contracts/, research.md, quickstart.md
**Feature**: specs/069-atelier-projet-web · **Registry**: P097

**Tests**: OBLIGATOIRES — preuves live `scripts/check-atelier-*.ts`
(serveur :3777 + Neon + Ollama) + vitest pour la logique pure, comme
pour 068. Chaque phase se termine par sa preuve live avant de passer à
la suivante (règle V de la constitution).

**Câblage exigé** : chaque phase touche les systèmes existants listés
(apps.ts, AppView, catalog-voice, approvalstore #09, kernel,
instrumentation, db/schema, REGISTRE). Rien d'isolé.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 [P] Migration `drizzle/0050_atelier_projects.sql` : tables `prd_projects`, `prd_project_steps` (index unique partiel une-seule-étape-running), `prd_project_docs`, `prd_project_files`, portées `atelier:read`/`atelier:write` (cf. data-model.md) + script `scripts/apply-0050.mjs` idempotent
- [X] T002 [P] Schéma Drizzle `src/lib/db/schema.ts` : tables `prdProject*` + types + entrées journal drizzle
- [X] T003 Renommer l'app visible : `src/lib/apps.ts` `production` → name « Atelier », description, icône ; vérifier `AppView.tsx` (id inchangé), `APP_MAP`, tests `navigation.test.ts` (15 apps, libellé)
- [X] T004 [P] Squelette `src/lib/atelier/` : `store.ts` (accès SQL isolé tenant+principal), `pipeline.ts` (transitions atomiques + reconcile démarrage `stale_step_at_restart`), `errors.ts`

**Checkpoint** : `tsc --noEmit` vert, migration appliquée sur Neon, app « Atelier » visible dans le dock.

---

## Phase 2: Foundational (bloquant)

- [X] T005 `src/lib/atelier/store.ts` : CRUD projets/étapes/docs/fichiers — TOUS les SELECT/INSERT/UPDATE avec `tenant_id`+`principal_id` en clause WHERE ; helper `transitionStep` = `UPDATE ... WHERE state IN (...) RETURNING` atomique
- [X] T006 `src/lib/atelier/pipeline.ts` : `PIPELINE_STEPS = [specify,plan,tasks,generate,verify,deliver]` (6 étapes ; le brief = création du projet, `stage=brief`), `runStep` (dispatch par clé), `reconcileOnBoot` branché dans `src/instrumentation.ts` (patron extract-worker : instance unique, borné)
- [X] T007 Garde zod `briefSchema` (`src/lib/atelier/brief.ts`) + `MAX_DOC_CHARS`, `MAX_PROJECT_FILES`, `MAX_FILE_CHARS` documentés
- [X] T008 Routes de base : `POST/GET /api/atelier/projects`, `GET /api/atelier/projects/[id]` via `runGuarded` + `resolveAuth` + scopes `atelier:*` (contrat contracts/api.md)
- [X] T009 Hook mémoire 068 : `rememberActionFact` sur création projet + chaque étape `done` (source `action`, patron `src/lib/voice/memory-store.ts` existant)
- [X] T010 [P] Client API `src/lib/atelier/client.ts` (fetch typé) + helpers d'erreur partagés

**Checkpoint** : projet créé/listé via API, isolation 404 vérifiée, transitions d'étapes atomiques testées en vitest.

---

## Phase 3: US1 — Brief → CDC (FR-001, P1) 🎯 MVP

**Goal** : mini-CDC → cahier des charges markdown complet versionné.
**Independent Test** : V1 quickstart — brief → étape `specify` → `docs/cdc.md` relisible.

- [X] T011 [US1] `src/lib/atelier/docs.ts` : `generateCdc(brief, deps)` — prompt converse + parse zod + insertion `prd_project_docs` (generated_by=`llm:converse`, provenance `{model,stage,at}`)
- [X] T012 [US1] `src/lib/atelier/pipeline.ts` : implémenter step `specify` → `generateCdc` + transition `done`/`failed` avec `blocked_reason`
- [X] T013 [US1] Route `POST /api/atelier/projects/[id]/steps/[key]/run` (transition atomique, step `specify` seul débloqué au départ)
- [X] T014 [US1] Routes docs : `GET/PUT /api/atelier/projects/[id]/docs/[path]`, `POST .../regen`
- [X] T015 [US1] Composant `src/components/apps/atelier/BriefPanel.tsx` : formulaire brief (idée, domaine, style, couleurs, objectif, contraintes) + création projet
- [X] T016 [US1] `src/components/apps/Atelier.tsx` : coquille 5 onglets (Brief/Pipeline/Docs/Code/Livraison), refonte de `Production.tsx` — briefing lecture seule conservé en sous-vue « Activité » ; en-tête projet affichant les **compteurs réels** (étapes done/total, docs générés/total) depuis `GET .../projects/[id]`
- [X] T017 [US1] Sous-vue `DocsPanel.tsx` : arborescence markdown + preview + édition + bouton régénérer
- [X] T018 [US1] Preuve live `scripts/check-atelier-cdc.ts` (SC-001) + enregistrement evidence AIDF

**Checkpoint MVP** : SC-001 prouvé — CDC généré < 5 min, versionné, éditable.

---

## Phase 4: US2 — Pipeline temps réel + reprise (FR-002, P2)

**Goal** : vue temps réel des 6 étapes + survie redémarrage + compteurs.
**Independent Test** : V2 — étape `running` au boot → `blocked`, jamais rejouée.

- [X] T019 [US2] Étapes `plan`,`tasks`,`verify` dans `pipeline.ts` : `plan`→`docs/planning.md`+`docs/architecture.md`, `tasks`→`docs/tasks.md` interne projet, `verify`→rapport `docs/verification.md` (checks réels : présence docs, taille, secrets scan)
- [X] T020 [US2] `reconcileOnBoot` dans `instrumentation.ts` : `UPDATE prd_project_steps SET state='blocked', blocked_reason='stale_step_at_restart' WHERE state='running'` au démarrage — idempotent, jamais de rejeu
- [X] T021 [US2] Route `GET /api/atelier/projects/[id]/steps` (polling léger) — pas de pattern SSE existant dans `/api/dev/ops` (vérifié : pas de `text/event-stream`), polling 3 s suffit
- [X] T022 [US2] Sous-vue `PipelinePanel.tsx` : stepper des **6 étapes** `specify→deliver` (le brief = étape initiale affichée comme « saisie » hors stepper), état courant, artefacts liés, blocages avec raison, **compteurs réels** `{done}/{total}` + docs générés/total, bouton « relancer » (→ step run) ; polling 3 s
- [X] T023 [US2] Reprise gouvernée : step `blocked` → `running` uniquement via runStep explicite (trace `principal_id`) — aucune reprise auto
- [X] T024 [US2] Preuve live `scripts/check-atelier-pipeline.ts` (SC-002 : restart réel, état `blocked` constaté, doc produced avant crash intacte, compteurs exacts)

**Checkpoint** : SC-002 prouvé — pipeline visible et reprise honnête.

---

## Phase 5: US3 — Documents complets (FR-003, P3)

**Goal** : arborescence `docs/` complète : planning, devis, mentions légales, MCD/MLD, schéma SQL, README.
**Independent Test** : tous les docs listés dans FR-003 présents et éditables.

- [X] T025 [P] [US3] `src/lib/atelier/docs.ts` : générateurs `planning`, `devis` (depuis `crm`/`erp` existants si deal lié, sinon standalone), `mentions-legales` (template KelyOS déterministe, pas LLM), `mcd-mld` (Mermaid), `schema-sql`
- [X] T026 [P] [US3] `architecture.md` + `spec.md` projet (miroir Spec Kit simplifié) générateurs
- [ ] T027 [US3] Intégration steps : `plan`→planning+architecture, `generate`→schema-sql+mcd-mld, `deliver`→README racine projet — **partiel** : `plan` fait (US2) ; `generate` produit désormais mcd-mld+schema-sql **et** le code (US4) ; reste `deliver`→README (US5 — marquer `deliver` `done` sans ZIP/GitHub mentirait sur FR-006)
- [X] T028 [US3] Garde anti-secret : scan regex au write (`prd_project_docs`/`prd_project_files`) — `sk-`, `AKIA`, `BEGIN.*PRIVATE KEY`, `DATABASE_URL` → rejet 422
- [X] T029 [US3] Preuve live `scripts/check-atelier-docs.ts` : arborescence complète + édition préservée après regen d'un autre doc

**Checkpoint** : SC-001/003-docs — tous les documents FR-003 générés, jamais perdus à l'édition.

---

## Phase 6: US4 — Code 100% + stack justifiée (FR-005, P3)

**Goal** : étape `generate` produit l'arborescence code complète.
**Independent Test** : `prd_project_files` contient app Next.js fonctionnelle (package.json, routes, schéma SQL, README install).

- [X] T030 [P] [US4] `src/lib/atelier/scaffold.ts` : templates déterministes — `package.json`, `next.config`, `tsconfig`, structure `src/app/` (page, layout, route API exemple), `.env.example` **sans secret**, `README.md` racine
- [X] T031 [P] [US4] Générateur métier LLM : pages/composants/routes selon `brief.domain` — chunks bornés (MAX_FILE_CHARS), un fichier = une écriture `prd_project_files`, reprise par fichier (jamais de transaction géante)
- [X] T032 [US4] Sélection stack : `stackFor(domain, style)` — défaut `nextjs-ts-tailwind` ; justification écrite dans `docs/plan-stack.md` ; alternative `astro` si domaine=site vitrine (décision research D-4)
- [X] T033 [US4] Schéma SQL : MCD/MLD (`docs/mcd-mld.md`) → `drizzle/0001_init.sql` + schéma Drizzle TS dans `prd_project_files`
- [X] T034 [US4] Sous-vue `CodePanel.tsx` : arbre fichiers, aperçu, download unitaire, badge stack
- [X] T035 [US4] Preuve live `scripts/check-atelier-code.ts` : fichiers générés, aucun secret, `npm install && npm run build` du projet extrait **réussi** (V-extra : build réel du scaffold)

**Checkpoint** : code 100% prouvé — build réel du projet généré vert.

---

## Phase 7: US5 — PDF + Livraison (FR-004, FR-006, P4)

**Goal** : markdown → PDF KelyOS ; ZIP + push GitHub sous #09.
**Independent Test** : SC-003 (PDF logo+mentions) et SC-004 (ZIP+push réel sous approbation).

- [x] T036 [P] [US5] `src/lib/atelier/pdf.ts` : markdown→HTML (sanitize, code highlight) → template KelyOS (CSS inline, logo SVG `public/` existant, en-tête projet, pied : mentions légales fixes) → Playwright `page.pdf()` ; cache par (doc.version)
- [x] T037 [P] [US5] Route `GET /api/atelier/projects/[id]/pdf?path=` → stream PDF ; bouton « PDF » dans DocsPanel
- [x] T038 [US5] `src/lib/atelier/deliver.ts` : `buildZip(projectId)` — arborescence `docs/` (+PDF à la demande), `code/`, `README.md` racine projet ; `archiver` ou équivalent déjà présent ? sinon dep min
- [x] T039 [US5] Route `GET .../deliver` (métadonnées ZIP) + `POST .../deliver` → **proposition #09** `atelier.deliver.push` `{repo}` ; route `.../deliver/apply` `{approvalId}` → push via connecteur github du catalogue (vérifier capacité d'écriture ; fallback `gh` CLI) — usage unique, jamais auto ; acter le choix dans research.md
- [x] T040 [US5] Sous-vue `DeliverPanel.tsx` : checklist livraison (docs ✓, code ✓, pdf ✓, readme ✓), bouton ZIP, formulaire repo GitHub → statut #09 visible
- [x] T041 [US5] Étape `deliver` dans pipeline = agrège checks + marque `delivered_at` SEULEMENT après apply #09 réussi
- [x] T042 [US5] Preuve live `scripts/check-atelier-pdf.ts` (SC-003) : PDF produit, logo KelyOS + mentions légales + couleurs du brief vérifiés sur le fichier
- [x] T043 [US5] Preuve live `scripts/check-atelier-deliver.ts` (SC-004) : ZIP contient tout, push refusé sans #09, accepté avec → dépôt réel jetable

**Checkpoint** : SC-003 + SC-004 prouvés.

---

## Phase 8: US6 — Voix + actions exécutables (FR-007, P5)

**Goal** : intentions `atelier.*` dans catalog-voice + dispatch #09.
**Independent Test** : SC-005 — « où en est le projet X » et « lance l'étape plan » à la voix.

- [x] T044 [P] [US6] `src/lib/atelier/voice.ts` : handlers `atelier.status|list|step.run|doc.gen|pdf|deliver` — status/list/pdf = lecture directe ; step.run/doc.gen/deliver = création proposition #09 (patron `voicestudio` proposals→decision→apply existant)
- [x] T045 [US6] `src/lib/voice/catalog-voice.ts` : bloc `ATELIER_ACTIONS` (descriptions FR, slots projet/étape/doc) + enregistrement route voix existante
- [x] T046 [US6] Apply route `/api/atelier/voice/apply` `{approvalId}` — consomme la proposition #09, exécute l'action, écrit fait mémoire `source=action`
- [x] T047 [US6] Honnêteté vocale : réponse briefing = étape courante + derniers artefacts + blocages réels ; jamais de statut inventé (FR-008)
- [x] T048 [US6] Preuve live `scripts/check-atelier-voice.ts` (SC-005) : intention list→status→step.run via #09 complet
- [x] T049 [P] [US6] `e2e/atelier.spec.ts` Playwright : dock→Atelier→brief→CDC visible→PDF bouton→pipeline stepper
- [x] T050 [P] [US6] Audit vocal du dock : `scripts/check-voice-coverage.ts` — liste les apps sans intention `atelier.*`/catalog-voice et produit le rapport d'écarts documenté (features dédiées ultérieures, hors périmètre 069)

**Checkpoint** : SC-005 prouvé.

---

## Phase 9: Polish & preuve globale

- [x] T051 Isolation croisée : `scripts/check-atelier-isolation.ts` (SC-006) — 2 tenants, 404 partout, pas de fuite docs/fichiers — **20 PASS / 0 FAIL**
- [x] T052 [P] `npx tsc --noEmit` + `npx vitest run` (src/lib/atelier + voice + apps) + eslint — tout vert — tsc 0, eslint 0 erreur, vitest **703 passés / 6 échecs pré-existants** (gardes surface `dev`, feature 062)
- [x] T053 [P] `npx playwright test e2e/atelier.spec.ts` vert — **3/3 passed**
- [x] T054 Evidence AIDF : un fichier par SC prouvé dans `.aidf/evidence/` + `aidf validate` si applicable — `069-sc-001..006-*.md` + gate `implementation/exit` → **PASS**
- [x] T055 `specs/REGISTRE.md` : P097 → statut par phase ; `tasks.md` checkboxes final ; commit proposals listées (PAS de push sans demande)

---

## Dependencies & Execution Order

- **Phase 1→2** séquentiel (fondation bloque tout).
- **US1 (P1)** d'abord — MVP livrable seul.
- **US2 (P2)** dépend de US1 (docs existent pour les étapes plan/tasks/verify).
- **US3** peut paralléliser avec US2 (fichiers docs.ts disjoints par fonction, même fichier → séquentiel recommandé sur docs.ts, parallèle sur routes/panels).
- **US4** dépend de US3 (schema-sql, mcd-mld) ; scaffold.ts parallèle possible.
- **US5** dépend de US4 (deliver a besoin du code) ; pdf.ts indépendant → peut précéder ; T042 (preuve PDF) peut tourner dès T036/T037 verts.
- **US6** dépend de US2+US5 (intentions sur steps/deliver).
- **Polish** en dernier.

## Parallel Opportunities

- T001∥T002∥T003∥T010 (setup)
- T025∥T026 (docs.ts — même fichier, faire séquentiel ou éclater en docs-planning.ts/docs-legal.ts)
- T030∥T031∥T032 (scaffold fichiers disjoints)
- T036∥T037∥T038∥T042 (pdf.ts, routes, deliver.ts, preuve pdf — fichiers distincts)
- T044∥T049∥T050 (voice.ts, e2e, audit couverture)
- T052∥T053 (vérifications finales)

## MVP Suggesté

**Phase 1 + 2 + US1 (T001–T018)** = brief → CDC → docs éditables →
app Atelier renommée. SC-001 seul prouvé = démo valide.
