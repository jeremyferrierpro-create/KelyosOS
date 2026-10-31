# Tasks : Feature 006 — Planificateur gouverné, cerveau local (PHASE MOTEUR 03 + 19)

**Organisation** : Foundational (brique) → US3 (fournisseur) → US1 (plan exécuté) → US2 (repli) → intégration cockpit → preuves d'intégration.
Tests écrits **avec/avant** l'implémentation (principe V). Cognition **hors noyau** (ADR-0001), ajout strict, aucune DDL, aucune dépendance npm.

## Phase 1 — Foundational / contrats de la brique (`src/lib/planner/`)

- [x] T001 `src/lib/planner/config.ts` : défauts D6 (`http://127.0.0.1:11434`, gen `qwen3:1.7b`, embed `nomic-embed-text`), surcharge `process.env` **typée et bornée** (`OLLAMA_URL`, `OLLAMA_GEN_MODEL`, `OLLAMA_EMBED_MODEL`, `KELYOS_PLAN_MAX_STEPS`), bornes (maxSteps 8, planTimeout 60 s). Aucune lecture/affichage de `.env`.
- [x] T002 [P] `src/lib/planner/types.ts` : `PlanStep`, `PlanLimits`, `PlanOrigin = "llm-local" | "deterministic-fallback"`, `AdmissibleTool`, `PlanResult`, `AdmissionIssue`.
- [x] T003 [P] `src/lib/planner/catalogue-snapshot.ts` : `buildAdmissibleTools()` dérivé d **u registre réel** `buildDefaultRegistry()` → `{ id, description, risk, readOnly }`. Ne devine aucun outil absent.

## Phase 2 — Fournisseur local #19 (US3, P3) ⚠️ tests d'abord

- [x] T010 [P] [US3] `src/lib/planner/providers/ollama.test.ts` (9 tests, **fetch injecté — aucun réseau**) : `extractJson` (direct / fence / noyé / non-JSON→`OllamaError(parse)`) ; `generateJson` lit `.message.content` ; `embed` renvoie le tableau attendu, incohérence de longueur → `bad_response` ; fetch qui lève → `unreachable` ; HTTP non-2xx → `bad_response`.
- [x] T011 [US3] `src/lib/planner/providers/ollama.ts` : `createOllamaProvider({fetchImpl?,config?})` — `generateJson(messages)` via `/api/chat` (`stream:false`,`think:false`,`format:"json"`) + `embed(texts)` via `/api/embed`. `OllamaError` typé (`unreachable|timeout|bad_response|parse`). `fetch` natif, `AbortSignal` borné. **Résout la référence fantôme #19.**

## Phase 3 — Admission fail-closed + repli (US1 garde + US2) ⚠️ tests d'abord

- [x] T020 [P] [US1] `src/lib/planner/admission.test.ts` (9 tests) : `extractCandidateSteps` (forme `{steps}` / tableau / vide) ; `admitPlan` **rejette tout outil ∉ instantané** (fail-closed `UNKNOWN_TOOL`, ex. `web_search`/`image_gen`) ; délègue la structure à `validateMission` (IDs uniques, dépendances connues, cycle, plafond→`TOO_MANY_STEPS`) ; plan admissible → `ok`.
- [x] T021 [US1] `src/lib/planner/admission.ts` : `admitPlan(steps, admissibleIds, maxSteps)` — rejet anticipé **avant dispatch** (FR-002), réutilisation `validateMission` (ne réécrit pas l'orchestrateur).
- [x] T022 [P] [US2] `src/lib/planner/deterministic.test.ts` (4 tests) : n'utilise **QUE** des outils `readOnly && risk==="low"` ; chaîne `dependsOn`, plafond ≤2 ; rien si aucun outil lecture seule ; `rationale` mentionne explicitement le repli (jamais une décision LLM).
- [x] T023 [US2] `src/lib/planner/deterministic.ts` : `buildDeterministicPlan(tools, limits, note?)` → `origin="deterministic-fallback"`, outillage réel lecture seule.

## Phase 4 — Cœur planificateur #3 (US1, P1) ⚠️ tests d'abord

- [x] T030 [P] [US1] `src/lib/planner/planner.test.ts` (7 tests, provider fake/throwing — **aucun réseau**) : `planMission` admet un plan d'outils enregistrés → `llm-local` ; accepte `file.write` si admissible ; **repli étiqueté** si outil fantôme ; repli si cerveau injoignable (`OllamaError unreachable`) ; repli si sortie sans étape ; plan vide honnête si aucun outil ; `buildMessages` borne l'inventaire aux outils admissibles et cite le contrat JSON (n'invente pas `web_search`).
- [x] T031 [US1] `src/lib/planner/planner.ts` : `buildMessages(goal, tools)` + `planMission(goal, {tools, provider?, config?})` → `generateJson` → `extractCandidateSteps` → `admitPlan` ; refus/exception → `buildDeterministicPlan` (conserve `rejectedTools`). **N'appelle pas l'exécution, ne touche pas le noyau.**

## Phase 5 — Route gouvernée + branchement cockpit (additif)

- [x] T040 [US1] `src/app/api/planner/mission/route.ts` : `POST {goal}` → `runGuarded` → `assertTrustedOrigin` → `resolveAuth` → `requireScope(missionWrite, toolExecute)` → `buildAdmissibleTools()` → `planMission` → renvoie `{ goal, origin, rationale, steps, limits, rejectedTools }`. **Ne crée pas** de mission. `force-dynamic`.
- [x] T041 `src/lib/cockpitClient.ts` : + `interface PlannedSteps` et `planGovernedMission(goal)` (appel `/api/planner/mission`). Voie `submitOrchestratedMission` **inchangée**.
- [x] T042 [US1][US2] `src/store/useKelyos.ts` : **décision d'arbitrage (principe VI)** — la commande gouvernée existante `runGovernedOrchestrated` **reste déterministe** (2×`system.info`, PROVEN LOT 19/20) pour ne pas régresser un lot prouvé ni rendre non-déterministe une voie e2ée. Le cerveau #3 est **servi par la route gouvernée** `/api/planner/mission` (client additif `planGovernedMission`) et **prouvé en vif** par `e2e/planner-ollama.spec.ts`. Branchement sur une commande UI explicite = **suivi additif** (hors cette feature).

## Phase 6 — Portes unitaires (exécutées)

- [x] T050 `tsc --noEmit` → **EXIT 0**.
- [x] T051 `vitest run src/lib/planner` → **29 tests / 4 fichiers verts**.
- [x] T052 `vitest run` (suite COMPLÈTE, non-régression) → **642 passed | 18 skipped | 0 failed**, EXIT 0. `useKelyos.orchestrated.test.ts` (« pilotage réel du noyau gouverné ») intact — le repli local renvoie le même plan 2×`system.info` que LOT 19/20.

## Phase 7 — Preuves d'intégration (EXÉCUTÉES 2026-10-28, serveur réel :3777 + Ollama + Neon)

- [x] T060 e2e `e2e/planner-ollama.spec.ts` — **4/4 PASS** (serveur réel + Ollama actif) : PL1 origine étiquetée + zéro fantôme ; **PL2 `origin="llm-local"` ≥2 étapes enchaînées** (#3 ≠ démo, cerveau réel) ; PL3 outils du plan ⊆ registre serveur (SC-002) + accepté/journalisé par la voie orchestrée PROVEN (verdicts réels — la gouvernance a bloqué un effet à haut risque, jamais de faux succès) ; PL4 gardes 401/403. **Suite Playwright COMPLÈTE revisitée : 52 PASS / 0 FAIL** (aucune régression — le scénario lot18 A, dépendant du plan déterministe, reste vert car `runGovernedOrchestrated` est resté déterministe).
- [x] T061 `scripts/race-atomicity.mjs` (Neon réel) — **9 PASS / 0 FAIL**. La voie planning n'introduit **aucune** écriture d'état (retourne un plan seulement) ; les transitions du noyau restent atomiques.
- [x] T062 `next build` — **EXIT 0** (route `/api/planner/mission` compilée), lancé hors `dev` actif.

## Phase 8 — Convergence honnête (registre + plan moteurs) — FAITE

- [x] T070 `docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` : `planner-goal` #3 → **PROVEN-LIVE** ; `local-llm` #19 → **PROVEN** (preuve exécutée `src/lib/planner/providers/ollama.ts`, référence fantôme levée) ; règle de sélection mise à jour (03/19 sortent de la liste bloquée).
- [x] T071 `specs/REGISTRE.md` P041 : statut aligné sur les portes réellement passées (échelle VII).


## Dépendances & exécution

T001–T003 (fondational) → T010/T011 (provider) → T020/T021/T022/T023 (admission+repli) → T030/T031 (cœur) → T040–T042 (intégration) → T050–T052 (portes unitaires, **faites**) → T060–T062 (preuves d'intégration, **restantes**) → T070/T071 (convergence). Tests posés avec leur module (verts). [P] = fichiers distincts, sans dépendance.

## MVP

T001–T052 = produit **fonctionnel et testé en unitaire** : objectif → plan gouverné admis fail-closed → exécution via l'orchestration PROVEN, repli étiqueté, fournisseur #19 présent dans le dépôt. Les stories US1/US2/US3 sont satisfaites au niveau contractuel + unitaire. T060–T071 sont la **preuve live et la déclaration honnête**, non du code supplémentaire.

## Notes

- **Aucun commit/push** sans demande explicite (principe VII).
- Additif strict : noyau, orchestrateur, journal, route orchestrée, `runMission`/simEngine **intacts** (ADR-0001).
- Outils fantômes `web_search`/`image_gen` **rejetés à l'admission** (FR-002) — répond directement au constat d'audit.
- **Statut de la feature** : **PORTÉE / PROVEN-LIVE**. Cinq portes passées (tsc 0 · vitest 642/0 · **playwright 52/0 dont planner 4/4** · race 9/9 · build 0). #3 `planner-goal` **PROVEN-LIVE** (cerveau réel ≠ démo, plan exécuté/journalisé) et #19 `local-llm` **PROVEN** (fournisseur réel, embedding 768 dims, référence fantôme levée). **Arbitrage principe VI** : la commande cockpit `runGovernedOrchestrated` reste déterministe (voie prouvée LOT 19/20 non régressée) ; le branchement UI du cerveau est un suivi additif. AUCUN commit (principe VII).
