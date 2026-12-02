# Implementation Plan: 081 — Atelier : moteur de code multi-étapes

**Branch**: `081-atelier-code-multi-etapes` | **Date**: 2026-12-02 | **Spec**: [spec.md](./spec.md) · **Parent**: specs/073 (décomposé) · **Dépend de** : 079+080 (livrés)

**Input**: Feature specification from `specs/081-atelier-code-multi-etapes/spec.md`

## Summary

Transformer l'étape `generate` (aujourd'hui une passe séquentielle de templates) en **moteur de code multi-étapes** : 6 familles ordonnées — squelette → données → métier → interface → tests → README — chacune avec artefact propre, état **reprenable** dans `prd_project_steps` (lignes `generate.<famille>`), modèle déclaré par sous-étape, budgets bornés, et vérification structurelle déterministe (imports résolus, routes déclarées, pas d'orphelin) rapportée dans `verification.md`. La FSM des 6 étapes canoniques est **intouchée** : les sous-étapes vivent dans la même table, visibles, sans régression des transitions PROVEN.

## Technical Context

**Language/Version**: TypeScript 5 / Next.js 16.4.6

**Primary Dependencies** : `upsertFile`/`getFile`/`listFilesMeta` (`./store`) ; `scaffoldFiles`/`businessFiles` (`./scaffold.ts`) ; `deriveDrizzleSchema`/`extractSqlBlock` (`./generate.ts`) ; `designSystemFiles` (080) ; `modelForRole`/`plannerConfig` (`src/lib/planner`) ; `prd_project_steps` (store `transitionStep`/`getStep`).

**Storage** : Neon Postgres — `prd_project_steps` existante ; sous-étapes = lignes `key="generate.<famille>"` (varchar 30, tient) insérées à la demande. **Aucune migration.**

**Testing** : vitest (modules purs + store mocké), `generate.test.ts`/`pipeline.test.ts` à préserver, sonde live `scripts/check-atelier-code-pipeline.ts`.

**Target Platform** : Node.js serveur.

**Constraints** : transitions canoniques PROVEN intactes ; sous-étapes `pending|running|done|blocked|failed` avec `blocked_reason` borné ; jamais de code tronqué (budget → `blocked`) ; isolation tenant = `prd_project_files` déjà scopée (tenant, principal) ; imports `@/` résolus vers `src/`.

**Scale/Scope** : 6 familles, ~20-30 fichiers produits, ≤200 fichiers/20k car. par fichier (bornes existantes).

## Constitution Check

*GATE: Must pass before Phase 0 research.*

- **FSM canonique intacte** : `PIPELINE_STEPS`, `runStep`, `transitionStep` sur les 6 clés inchangés ; les sous-étapes sont des lignes additionnelles, jamais des transitions canoniques. ✅
- **Reprise sans rejeu** : sous-étape `done` = ignorée au re-run ; `blocked`/`failed` = reprise humaine via re-run de `generate` (même sémantique que les étapes canoniques). ✅
- **Déterminisme d'abord** : les émetteurs sont des templates paramétrés ; le LLM n'écrit du code que via JSON validé zod (patron `generateSiteContent`). ✅
- **Honnêteté** : vérification structurelle = checks nommés dans `verification.md`, jamais de « cohérent » inventé ; sous-étape sans modèle → `model: null` déclaré, pas de rôle fictif. ✅
- **Budgets** : par famille (fichiers, caractères, appels LLM, timeout) — dépassement → `blocked` avec raison. ✅

**Écarts identifiés** :

| Écart | Justification |
|---|---|
| Lignes `generate.*` dans `prd_project_steps` visibles dans `listSteps`/détail projet | C'est voulu : l'état des sous-étapes DOIT être visible (SC-003). L'UI PipelinePanel liste les étapes canoniques ; les sous-étapes apparaissent dans le détail brut — acceptable, documenté. `key` varchar(30) : `generate.interface` = 18 car. OK. |

## Project Structure

### Documentation (this feature)

```text
specs/081-atelier-code-multi-etapes/
├── spec.md  plan.md  research.md  data-model.md  quickstart.md
├── contracts/code-pipeline.md
└── tasks.md             # /speckit.tasks
```

### Source Code (repository root)

```text
src/lib/atelier/
├── code-pipeline.ts         # NOUVEAU — orchestrateur : 6 familles, états, reprise, budgets
├── code-pipeline.test.ts    # NOUVEAU
├── code-stages.ts           # NOUVEAU — définitions des 6 familles (ordre, modèle, budget, émetteur)
├── code-budget.ts           # NOUVEAU — budgets par famille (fichiers, chars, appels, timeout)
├── code-check.ts            # NOUVEAU — vérification structurelle pure (imports, routes, orphelins)
├── code-check.test.ts       # NOUVEAU
├── generate.ts              # MODIFIÉ — generateProjectFiles délègue à code-pipeline
├── scaffold.ts              # MODIFIÉ — templates rangés par famille (squelette/données/métier/interface/tests)
└── docs.ts                  # MODIFIÉ — verification.md + section « cohérence code »
src/lib/atelier/store.ts     # MODIFIÉ minimal — ensureSubStep/transitionSubStep (key string)
scripts/check-atelier-code-pipeline.ts  # NOUVEAU — sonde live
```

**Structure Decision** : un seul projet ; le pipeline vit dans `src/lib/atelier` ; les sous-étapes sont des lignes `prd_project_steps` gérées par de nouvelles fonctions store (`ensureSubStep` insert-on-conflict-ignore, `transitionSubStep` = `transitionStep` généralisé à `key: string`).

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Lignes `generate.*` dans prd_project_steps | FR-002 exige des états reprenables DANS la machine à états | Fichier de progression `.engine/` : pas d'états `blocked`/`failed` visibles ni tentatives — moins honnête |
| Parseur d'imports maison (~60 lignes) | FR-005 exige imports résolus/orphelins mesurés | Grep regex naïf : faux positifs sur commentaires/strings — le parseur borne aux imports statiques |
