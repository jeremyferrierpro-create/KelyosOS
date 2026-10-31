# Implementation Plan — Feature 010 (#02) : Decision Engine, explication + traçabilité fidèles

**Branch** : `speckit/010-decision-explicabilite-tracabilite` · **Spec** : [spec.md](./spec.md) · **Data model** : [data-model.md](./data-model.md)
**Moteur** : `decision-engine` (#2) · **Principe directeur** : une **couche d'explication FIDÈLE** qui **réappelle** les gardes réelles, **sans JAMAIS** en changer l'issue ni ré-exécuter.

## Summary

Le #02 n'existe pas (preuves catalogue fantômes `governor/admission.ts`/`classifier.ts`, déjà levées en P043). L'admission **réelle** est déjà en place et PROVEN :
`validateToolExecution` → `resolveForExecution` (existence/statut/scopes → `EngineResolutionError` typé), `gateForTool`/`riskRequiresApproval` (#09 pur), et l'état `kernel_mission_approvals` (#09).
Ce plan **ajoute** au-dessus, en **lecture seule** :
1. un module **pur** `src/lib/kernel/decision.ts` qui, à partir de **signaux déjà résolus**, produit une `DecisionTrace` (facteurs ordonnés, issue, motifs assainis, empreinte SHA-256 déterministe) ;
2. une fine couche **fidèle** `src/lib/kernel/decision-service.ts` qui **réappelle exactement** `validateToolExecution` + `gateForTool` + `#09` pour assembler les signaux (aucune réimplémentation de règle → **zéro dérive**, SC-002) ;
3. des routes **gouvernées lecture seule** `POST /api/{runtime,cockpit}/decision/explain` (scope `runtime:read`, `runGuarded`, **n'exécute/n'approuve/Ne mute rien**) ;
4. un rendu **additif** « dedans, pas autour » : panneau `DecisionExplainer` sous une action gouvernée (dans `Code.tsx`), alimenté par `decisionClient.ts`.

**Aucune migration** (lit `kernel_mission_approvals` existant), **aucune nouvelle dépendance npm**, **aucun LLM** (ADR-0001, `node:crypto` seul pour l'empreinte), **aucune modification** de `execution.ts`/`catalogue-bridge.ts`/`approval.ts`/`resolveForExecution`/`runGovernedOrchestrated`/`state-machine.ts` (FR-010).

## Technical Context

- Next.js 16 App Router (un `route.ts` par dossier imbriqué), React 19, TypeScript strict, Drizzle + Neon (déjà en place pour #09/#24), Vitest 4, Zod 4.
- Exécution kernel réelle = `executeMission` (`execution.ts`) ; elle appelle `validateToolExecution` (admission) puis la garde #09. **On ne la touche pas** — on l'**explique** à côté avec les mêmes briques.
- `SCOPE.runtimeRead = "runtime:read"` ; enveloppe `{ok:true,data,correlationId}` ; `resolveAuth(bearer|sessionBearer, defaultStore())` fail-closed ; `runGuarded`/`baseContext` (`http.ts`).

## Faithfulness contract (le cœur de #02)

L'explication n'est crédible que si elle **ne peut pas diverger** de la décision appliquée. Garantie structurelle :
- `decision-service.explainToolDecision` **délègue** l'admission à `validateToolExecution(toolId, auth)` (le **même** appel que `executeMission`), le palier à `gateForTool`/`riskRequiresApproval` (`approval.ts`), l'état d'approbation à `approvals.findValidApproved` + `approvals.listForMission` **tenant-scopés** (les **mêmes** appels que la garde #09 dans `execution.ts`).
- Le module **pur** `decision.ts` **n'infère aucune règle** : il ne fait que **mettre en forme** les signaux reçus (statuts + codes + motifs) en facteurs ordonnés, calculer l'issue par une **table de décision explicite** alignée sur celle de `execution.ts`, et sceller l'empreinte.
- **Test de fidélité (SC-002, non négociable)** : une batterie de scénarios (low admissible, medium, high sans approbation, high approuvé, high refusé, scope manquant, outil inconnu) est exécutée **deux fois** — (a) via `executeMission` (InMemory store + `buildDefaultRegistry`) pour observer l'`outcome` **réel**, (b) via `explainToolDecision` pour lire l'issue **expliquée** — et assert **coïncidence** (`allowed`↔dispatch poursuivi, `blocked_awaiting_approval`↔`awaiting_approval`, `denied`↔déni thrown/`failed`). Toute divergence = échec de build.

## Components

- **`src/lib/kernel/decision.ts`** (PUR, `node:crypto` seul) : types `DecisionFactor`/`DecisionSignals`/`DecisionTrace` ; `explainDecision(signals): DecisionTrace` (facteurs ordonnés `engine_resolution`→`scope`→`risk_tier`→`approval`, issue par table, motifs **assainis**) ; `decisionTraceHash(factors, outcome, tool, correlationId, missionId?): string` (SHA-256 canonique borné, déterministe).
- **`src/lib/kernel/decision-service.ts`** (fidèle, thin) : `explainToolDecision({ registry, auth, tool, missionId?, args?, approvals? }): Promise<DecisionTrace>` — appelle `validateToolExecution`, `findEnginesForTool` (scopes requis → `scopesMissing`), `gateForTool`, et (si high + `missionId` + `args` + `approvals`) `argsHash` + `findValidApproved` + `listForMission` tenant-scopés ; assemble les signaux ; délègue au pur. `argsHash` cyclique → fail-closed traité `none` (jamais un faux `allowed`).
- **Routes gouvernées** `src/app/api/runtime/decision/explain/route.ts` (bearer) + `src/app/api/cockpit/decision/explain/route.ts` (sessionBearer) : `force-dynamic` ; `runGuarded` → `resolveAuth` → `requireScope(SCOPE.runtimeRead)` → parse corps `{tool, missionId?, args?}` (borné) → `explainToolDecision(...)` → `return { decision: trace }`. **Aucune mutation, aucune exécution.**
- **`src/lib/decisionClient.ts`** (browser, parseur **pur** `parseDecisionResponse` exporté, testable node) + `fetchDecisionExplain(...)`.
- **`src/components/apps/DecisionExplainer.tsx`** (vue **lecture seule**, badges de facteurs + issue + empreinte) rendu **additivement** sous le résultat gouverné dans `Code.tsx`.

## Decision table (issue — alignée sur `execution.ts`, pas réinventée)

| admission | risk | approval | **issue** |
|-----------|------|----------|-----------|
| denied (not found / deprecated / blocked / scope) | * | * | `denied` |
| ok | low / medium | n/a | `allowed` |
| ok | high | `approved` | `allowed` (reprise) |
| ok | high | `pending` / `none` / `expired` | `blocked_awaiting_approval` |
| ok | high | `denied` (humain) | `denied` |

## Boundaries & non-regression

- Ne **jamais** écrire dans `kernel_mission_events` (chasse gardée #24) ; la trace #02 est **ancre de calcul**, pas un événement persisté (traçabilité = `correlationId` + empreinte, recoupable avec #24).
- Sanitisation FR-007 : la trace rendue ne contient **jamais** `args`, `args_hash`, `requestedBy`, `decidedBy`, ni scope élargi ; scopes rendus par **nom**. Test d'absence de fuite dans le JSON.
- Moindre privilège FR-009 : route en **lecture** (`runtime:read`), n'accorde rien, n'exécute rien, n'approuve rien, n'élargit aucun scope.
- Isolation FR-008 : approbation lue **uniquement** via `WHERE tenant_id` (`listForMission`/`findValidApproved`/`getForTenant` du tenant de l'appelant) ; mission d'autrui → facteur `approval` neutre, aucune existence révélée.

## Testing strategy

- **`decision.test.ts`** (pur) : table de décision complète ; ordre canonique des facteurs ; déterminisme + sensibilité de l'empreinte ; motifs assainis ; cas limites (outil inconnu, high sans mission → jamais `allowed`, expirée→absente, refus→`denied`, scopes `*`).
- **`decision-service.test.ts`** (offline, InMemory store + `InMemoryApprovalStore` + `buildDefaultRegistry`) : **fidélité SC-002** (coïncidence expliquée↔`executeMission` sur la batterie) ; déni de scope (`scopesMissing`) ; high approuvé→`allowed` ; isolation (mission hors tenant → approval neutre) ; `argsHash` cyclique fail-closed.
- **`explain.route.test.ts`** (handler) : `runtime:read` requis (403 sinon), corps borné, enveloppe corrélée, **aucune mutation** (route GET-only behavior — POST mais read-only), sortie assainie.
- **`decisionClient.test.ts`** (pur) : `parseDecisionResponse` projection sûre, issue hors enum normalisée, aucune valeur inventée.
- **`scripts/verify-decision-live.ts`** (Neon réel, tenants éphémères A/B) : prouve la fidélité **en vif** (détails T050).

## Gates (échelle VII)

`tsc --noEmit` EXIT 0 · suite `vitest` complète verte (non-régression #08/#09/#22/#24/LOT 17) · fidélité vs `executeMission` (unit) · **preuve Neon réelle** `verify-decision-live.ts`. Statut visé : **#02 → PROVEN-LIVE** (admission réelle étant déjà PROVEN, l'explication fidèle + scellée + la voie gouvernée + le recoupement live élèvent #02 ; limitation : empreinte ≠ signature à clé ; SOCguard temps réel hors V1).
