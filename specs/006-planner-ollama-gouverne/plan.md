# Plan : Feature 006 — Planificateur gouverné, cerveau local (PHASE MOTEUR 03 + 19)

## Approche

Le chemin d'exécution gouvernée multi-étapes est **déjà PROVEN-LIVE** (#1 Operator Core, #4 Observation Loop, #7 Workflow Persistent, #21 Tool Registry). La route `/api/cockpit/missions/orchestrated` consomme un corps `{ goal, steps[], limits, idempotencyKey }` (schéma Zod, `route.ts`), construit la `MissionDef`, valide la structure (`validateMission` : IDs uniques, dépendances connues, absence de cycle, plafond d'étapes), puis dispatche **chaque** `step.tool` via `validateToolExecution` (catalogue) + le registre (`buildDefaultRegistry()`) — un outil inconnu échoue fail-closed à l'exécution.

Le **manquant** n'est pas l'exécution : c'est la **production du plan**. Aujourd'hui le cockpit envoie un plan codé en dur (`system.info` → `system.info`, `useKelyos.runGovernedOrchestrated`). On introduit une **brique de service `src/lib/planner/`** (hors noyau, ADR-0001) qui, à partir d'un objectif, produit des `steps` conformes au contrat existant, **admises fail-closed contre le registre réel**, avec **repli déterministe étiqueté** quand le cerveau local est indisponible.

On procède **additivement** : la route orchestrée, l'orchestrateur, le journal, `runMission`/simEngine restent **intacts**. La brique planning s'insère **en amont** de la soumission.

## Architecture de la brique (`src/lib/planner/`)

| Fichier | Rôle | Contrat |
|---|---|---|
| `config.ts` | Hôte/modèles/bornées Ollama. Défauts D6 (`http://127.0.0.1:11434`, gen `qwen3:1.7b`, embed `nomic-embed-text`), surcharge optionnelle par env (`OLLAMA_URL`, `OLLAMA_GEN_MODEL`, `OLLAMA_EMBED_MODEL`, `KELYOS_PLAN_MAX_STEPS`). | Aucune lecture/affichage de `.env` ; `process.env` lu typé, borné. |
| `providers/ollama.ts` | Fournisseur local **#19** : `generateJson(messages, schema)` via `/api/chat` (`think=false`, `format=json`) + `embed(texts)` via `/api/embed`. `fetch` natif, timeout `AbortSignal`, injectable pour tests. | Résout la référence fantôme #19 (`.../providers/ollama.ts`). Retourne données brutes, ne gouverne rien. |
| `catalogue-snapshot.ts` | Construit l'**instantané admissible** : liste des outils **réellement enregistrés** (`buildDefaultRegistry()`) avec `{ id, description, risk, readOnly }`. | Source d'admission ; ne devine aucun outil absent. |
| `admission.ts` | **Fail-closed** : rejette tout `step.tool` ∉ instantané ; dérive la validation structurelle de `validateMission` (IDs uniques, dépendances connues, pas de cycle, plafond) ; bornes d'étapes/timeout. | Ne réécrit pas l'orchestrateur ; validation **anticipée** avant dispatch. |
| `deterministic.ts` | **Repli gouverné** : plan minimal en **outils read-only réels** (`project.analyze`, `system.info`), chaîne `dependsOn`, étiqueté `origin="deterministic-fallback"`. | Atteignable uniquement quand le cerveau local échoue/hors délai ; jamais présenté comme LLM. |
| `planner.ts` | Orchestration de la planification : prompt (objectif + instantané) → `generateJson` → parse → `admission` → si refus/indisponible → `deterministic`. Retourne `{ steps, limits, origin, rationale }`. | Cœur #3. N'appelle **pas** l'exécution ; ne touche **pas** le noyau. |

## Intégration (additive)

1. **Route** `POST /api/planner/mission` (gated `runGuarded` → `resolveAuth` → `requireScope(missionWrite, toolExecute)`, Node runtime, `force-dynamic`) : corps `{ goal }` → `planMission(goal, registry)` → renvoie `{ steps, limits, origin }` conformes à `CreateOrchestratedInput`. La route **ne crée pas** de mission : elle fournit le plan.
2. **Store** `useKelyos.runGovernedOrchestrated` : remplace le literal codé en dur par `planGovernedMission(goal)` (appel de la route) ; soumission via `submitOrchestratedMission` **inchangée** ; rendu de l'**origine** du plan (`llm-local` / `deterministic-fallback`) dans le rapport (honnêteté VII). Si la route planning est injoignable → repli sur le plan déterministe **local** équivalent (lecture seule), étiqueté, pour ne jamais régresser la voie gouvernée prouvée (LOT 19/20).

## Décisions

- **Cognition hors noyau** (ADR-0001) : le LLM vit dans `src/lib/planner/` ; `src/lib/kernel/*` reste sans dépendance fournisseur. Le planificateur ne fait **que** produire une `MissionDef` que le noyau gouverné valide et exécute.
- **Admission en amont** : le rejet des outils fantômes (`web_search`, `image_gen`) se fait **au planning** (FR-002), pas seulement à l'exécution — double garde cohérente avec le fail-closed du registre.
- **Repli étiqueté** : pas de nouveau simulateur ; le repli est un **plan gouverné déterministe read-only**, origine explicite. Le simulateur `simEngine` n'est pas branché sur cette voie.
- **Première verticale = production de site** : le prompt oriente le LLM vers les outils aptes (ex. `file.write`, `code.execute`, `project.analyze`), **sous réserve** de l'admission/risque existante ; la file d'approbation humaine (#9) reste hors périmètre.
- **Pas de dépendance npm ni de DDL** : `fetch` natif vers Ollama ; réutilisation du contrat orchestré et du journal existants.

## Risques & gardes

- Latence Ollama à froid (~tens of s) → timeout de planification borné → repli déterministe (non-blocage, SC-004).
- Régression de la voie gouvernée prouvée → **additif strict** ; `submitOrchestratedMission`/orchestrateur/journal intacts ; suite vitest existante (613) doit rester verte ; `runGovernedOrchestrated` garde ses verdicts LOT 17.
- Fuite d'existence / données d'un autre tenant → la route planning est `resolveAuth` + scope, isolation tenant (III) ; aucune sortie brute ni secret renvoyé (IV).
- Déclaration mensongère `PROVEN` → `local-llm` #19 déclaré PROVEN **seulement** sur preuve exécutée (provider testé contre Ollama réel + unit parsing) ; `planner-goal` #3 `PROVEN` **seulement** après e2e réel (serveur + Ollama) montrant un plan ≠ démo exécuté et journalisé.

## Portes de sortie (principe V)

`tsc --noEmit` · `vitest run` · `playwright test` · `race-atomicity.mjs` · `next build` (hors `dev` actif). Unitaires planning sans réseau (provider injectable/fake fetch) ; e2e réel contre `:3777` + Ollama actif pour la déclaration PROVEN-LIVE.
