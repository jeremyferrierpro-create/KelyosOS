# Phase 0 — Research: mesures du terrain et décisions (045)

**Date**: 2026-11-01 · Toutes les mesures sont **re-vérifiées dans le dépôt le 01/11/2026**,
pas recopiées des summaries.

## R1 — La garde mono-outil existe, le chemin orchestré ne l'emprunte pas

- `src/lib/kernel/execution.ts` L149–208 : `if (riskRequiresApproval(tool.risk))` →
  `approvalScopeForTool(tool.id, deps.projectId)` → `argsHash(tool.id, args, scope)` →
  `approvals?.findValidApproved(...)` ; si absent : `ensurePendingRequest` + CAS
  `queued → awaiting_approval` + event `approval_required` + retour
  `{ outcome: "awaiting_approval", approvalRequired: true }` — **l'outil n'est jamais
  appelé**, la persistance manquante lève `KernelError.unavailable` (fail-closed).
- `git grep` (hors tests) de `argsHash|riskRequiresApproval|findValidApproved|awaiting_approval|approval`
  dans `src/lib/kernel/orchestrator.ts`, `orchestrated-store.ts` : **0 occurrence**
  (consigné dans `REGISTRE.md` D-FK-11 avec lignes précises L291/L315/L348).
- `executeStep` applique bien : registre (L291), `requireScope(TOOL_EXECUTE_SCOPE,
  ...tool.permissions)` (L315), racine (`root` passé au ctx, T007/T020). Le trou est
  exactement la **permission humaine de l'effet à risque**.

## R2 — `kernel_mission_approvals` est structurellement fermée à l'orchestré

- `src/lib/db/schema.ts` L594–596 : `missionId ... .references(() => kernelMissions.id,
  { onDelete: "cascade" })` → une insertion avec un id de `kernel_orchestrated_missions`
  échouerait `foreign_key_violation` (la FK est éprouvante, pas décorative — cf.
  méthodologie `apply-0027/0028`).
- `approvalstore.ts` (mono) requiert `missionId` + FK ; son interface
  `ApprovalStore` est un **patron** réutilisable : `ensurePendingRequest` idempotent par
  empreinte, `findValidApproved` fail-closed sur expiration, `decide` CAS
  `pending → approved|denied` (première décision fait foi), `listForMission` assainie,
  variante `InMemoryApprovalStore` pour les tests.

## R3 — L'état `awaiting_approval` est possible sans toucher la base

- `kernel_orchestrated_missions.state` = `varchar("state", { length: 20 })` **sans
  `CHECK`** (mesuré `schema.ts` L466–467 et `drizzle/0004_orchestrated_missions.sql`) ;
  `awaiting_approval` = 17 caractères < 20.
- Autorité unique des transitions : `state-machine.ts` (règle SM1). `awaiting_approval`
  n'étant pas dans `MISSION_TERMINAL_STATES`, la garde SM6 (`incomplete_report`) ne
  s'applique pas à cette écriture ; `reconcileStaleMissions` (L804–830) ne cible QUE
  `["running", "cancel_requested"]` → **l'attente survit aux redémarrages** (principe II)
  sans aucune modification de la réconciliation.
- `updateMissionState` (L310–401) est le seul chemin d'écriture d'état, CAS par
  `VALID_SOURCES` — la nouvelle source `running → awaiting_approval` passe par lui,
  ainsi que `awaiting_approval → running|failed|cancel_requested`.

## R4 — La reprise peut recharger l'état du monde sans réexécuter

- `kernel_orchestrated_missions.declaration` JSONB = le `MissionDef` complet (création
  L193+, relecture par la continuation LOT 20 — même mécanisme).
- `kernel_orchestrated_mission_steps` : colonne `result` JSONB ; `buildJournalHooks`
  (L48–63) y écrit `result: result.output ?? undefined` à chaque `onStepComplete` — donc
  la **sortie** des étapes `succeeded` est persistée.
- `resolveValue` (`orchestrator.ts` L224+) lit `$ref:stepId.path` dans
  `stepResult.output` (et `engineId`) → reconstruire `{ stepId, state:"SUCCEEDED", tool,
  output: row.result }` depuis le journal **suffit** à alimenter les `$ref` à la reprise.
- Les étapes non démarrées restent `pending` au journal (le journal ne connaît que
  `pending|running|succeeded|failed|blocked|cancelled|uncertain`, `STEP_VALID_TRANSITIONS`
  L105–109) → la pause **avant claim** laisse l'étape `pending`, rejouable telle quelle.

## R5 — L'empreinte peut porter le pas sans toucher aux octets du mono

- `approval.ts` : `ApprovalScope = { projectId?: string }` ; `canonical(scope)` ne lève
  un segment `NUL + canonical(scope)` que si une clé du scope est **définie** (propriété
  prouvée par les tests 008/055 : scope absent/`{}`/`{projectId:undefined}` → mêmes
  octets qu'avant T008). Ajouter `stepId?: string` au scope orchestré change l'empreinte
  **uniquement** pour le chemin orchestré (nouveau), jamais pour le mono.
- `riskRequiresApproval` = palier `high` seul ; `toolRequiresProjectScope` = `file.write`
  seul ; TTL `approvalTtlMs()` défaut 15 min, borné 1 min–24 h (réutilisé tel quel).
- Ordonnancement dans la boucle (`orchestrateMission` L414–527) : timeout global →
  dépendances bloquées → signal → `cancelCheck` → `resolveArgs` → `onStepStart` →
  `executeStep` → `onStepComplete`. La garde se place **entre `resolveArgs` et
  `onStepStart`** : elle a besoin des args **résolus** (l'empreinte porte l'invocation
  réelle, pas le gabarit `$ref`) et doit précéder le claim pour que l'étape reste
  `pending`.

## R6 — Non-régression mesurée des consommateurs

- `reportToState` (L138–146) et `decideFinalOnCancel` (L157–175) : switch exhaustif sur
  `overallState` — ajouter `"AWAITING_APPROVAL"` oblige le compilateur à traiter le cas
  (bénéfice du switch TS : aucun consommateur silencieux).
- `useKelyos`/`Agents.tsx` : l'UI lit `mission.state` des routes ; l'état nouveau s'ajoute
  aux mappings client (le contrat #055 avait déjà dû ajouter `awaiting_approval` aux
  types `GovernedState`/`GovernedEvent` pour le mono — même reprise côté orchestré).
- Les plans de test E2E existants (`e2e/cockpit-orchestrated.spec.ts`, LOT 20, etc.)
  n'utilisent que `system.info` (`low`) → **aucune pause introduite** (SC-004).

## R7 — Environnement de preuve

- Serveur dev déjà vif sur `:3777` avec `KELYOS_DEMO_ENABLED=1` (terminal 1, établi en
  C-106) ; voie démo `demo@kelyos.dev` (mot de passe démo) ; `?sync=1` pour l'exécution
  synchrone dans la requête (patron E2E LOT 10).
- Les E2E missions exigeaient l'atelier démo (17 rouges `project_root_missing` dits à
  la porte 0.5) → le **semis d'atelier de la démo** est requis AVANT la cérémonie
  E2E de cette unité (décision 31/10 + tâche dédiée `t1-atelier` ; `seedDemoAtelier` +
  `resolveDemoAtelier` existent depuis T020).

## Décisions actées (résumé — détail dans plan.md Phase 0)

D1 table additive `0029` (FK orchestrée, `step_id`, index unique partiel pending) ·
D2 `ApprovalScope.stepId` additif · D3 garde après `resolveArgs`, avant claim ·
D4 `deps.approvalGate` injecté (patron `cancelCheck`) · D5 `overallState
"AWAITING_APPROVAL"` additif + `report.awaiting`, pas d'écriture de rapport partiel ·
D6 états/transitions dans `state-machine.ts` (SM1) · D7 `resumeOrchestratedMission` =
CAS + `priorResults` depuis le journal · D8 fail-closed sans persistance ·
D9 3 routes dans le patron approvals mono, `resumed:false` contractuel ·
D10 panneau additif `Agents.tsx` sur le patron LOT 19/20.
