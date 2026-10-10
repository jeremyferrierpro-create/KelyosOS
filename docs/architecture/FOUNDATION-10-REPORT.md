# FOUNDATION-10-REPORT — DETERMINISTIC MULTI-STEP RUNTIME (orchestration GOAL→PLAN→STEPS→DÉCISION→EXÉCUTION→OBSERVATION, NO LLM)

> Mission : KELYOS-VNEXT-FOUNDATION-10. Date : 2026-10-02.
> Langue : français. Workspace réel : `c:\Users\jerem\Desktop\OS2`.
> Échelle d'affirmation : PROVEN = PASS réel / MEASURED = valeur mesurée /
> CONTRACT-PROVEN = prouvé sur contrat (fake driver / in-memory, parité de port)
> / BLOCKED = infrastructure absente / UNKNOWN = non prouvé /
> NOT IN SCOPE = hors périmètre. Aucun mock présenté comme preuve d'intégration,
> aucune fabrication de PASS, aucune modification de test pour masquer un échec.
> `DATABASE_URL` est un SECRET : il n'apparaît nulle part dans ce rapport, dans
> aucun log, dans aucun fichier du vNext.

---

## 1. Résumé exécutif

FOUNDATION-10 fait évoluer le runtime vNext d'une exécution déterministe
**mono-requête** (F05) vers un **cycle multi-étapes gouverné** :

`GOAL → TASK → PLAN → STEPS → DÉPENDANCES → DÉCISION → EXÉCUTION → OBSERVATION
→ RÉÉVALUATION → … → COMPLETE | FAIL | BLOCKED | WAIT`

Le socle d'orchestration est **NO-LLM-first par construction** : la boucle de
décision est purement déterministe, ne reçoit **aucune** référence de gateway,
et marque `aiGateway:"NOT_CALLED"`. Il pose le substrat déterministe requis
pour les futurs Agents / CRM / ERP / Production, **sans** en implémenter la
moindre partie apprenante.

Choix central, conformément aux règles absolues : **réutiliser la chaîne
d'autorité unique déjà prouvée F01→F09, sans créer de second gateway,
d'executor, d'EventStore, de RunRegistry, de ToolRegistry ni de journal
parallèle.** Le nouveau moteur `services/api/src/orchestration.ts` **orchestre**
l'existant — `RunRegistry` (machine d'états du RUN, conservée), `EventStore`
(source structurée unique), `ApprovalStore`, `ToolRegistry` → `ToolPlaneOperator`
→ `ToolExecutor` (seule autorité d'exécution d'un outil), `DataStorePort` — et
n'ajoute que ce qui était explicitement absent :

1. les **contrats d'orchestration** (`Goal`, `Plan`, `PlanStep`,
   `StepDataReference`, `OrchestrationLimits`, machine d'états d'**ÉTAPE**,
   `Observation`, `Decision`, taxonomie d'erreurs §13 étendue) ;
2. un **résolveur de références de données** fail-closed
   (`services/api/src/data-reference.ts`) pour
   `$steps.<stepId>.output.<field>` ;
3. une **boucle de décision bornée** (`maxSteps`/`maxCycles` → décision
   **structurée**, jamais une boucle silencieuse) ;
4. la notion de **STOP ≠ CANCEL** au niveau étape/cycle (halt contrôlé du cycle
   courant, **sans** conversion en `CANCELLED`, run parent laissé reprenable) ;
5. des **Observations structurées** et une **ExecutionProof multi-étapes**
   reconstruites **uniquement depuis les données persistées** (run parent +
   événements `orchestration.observation`), jamais depuis une console.

L'idempotence d'**étape** est obtenue **gratuitement** et **durablement** en
réutilisant `reserveIdempotency` + `idempotentRunId` : la clé
`${goalId}:${stepId}` est passée à l'exécuteur, qui rejoue tout run déjà réglé
sans double exécution. L'observation est journalisée sur un **run PARENT** dédié
sous un nouveau type d'événement `orchestration.observation` (migration additive
`0006`, même patrons d'élargissement de CHECK que `0004`/`0005`).

**Statut : FOUNDATION-10 = COMPLETE.** `tsc -b` = 0 erreur ; `node --test`
(global) = **0 échec** ; régression **F01→F09 VERTE** (aucun échec) ; **NO-LLM =
PROVEN** ; PostgreSQL réel = **BLOCKED** (aucun `DATABASE_URL`), parité de
migration `0006` = **CONTRACT-PROVEN** ; legacy `OS2/OS2` **intact** ; **aucun
secret copié**. **STOP** à FOUNDATION-10.

## 2. État initial (§2)

Avant toute écriture, l'état des lieux a été fait **sur le code réel** (lecture
seule, aucun fichier modifié pendant la découverte) :

- `tsc -b` baseline : **PROPRE**.
- Régression héritée de F09 : **267 tests agrégés / 0 FAIL / 13 SKIPPED**
  (skips = base PostgreSQL non configurée). Gardes d'architecture **16/16**
  (dernière en date : `14p` frontière Ollama unique).
- `RunRegistry` : machine d'états du **run** à 7 états
  (`CREATED/QUEUED/RUNNING/COMPLETED/FAILED/CANCEL_REQUESTED/CANCELLED`), dont
  la distinction **STOP/annulation technique ≠ annulation métier** est commentée
  dans `runs.ts` — à **conserver**.
- `EventStore` : gate `isKnownEventType` + append **obligatoirement rattaché à
  un runId** + portail tenant via `getRun`. Un nouveau type d'observation exige
  d'élargir le CHECK `run_events_type_check` (d'où `0006`).
- `ToolExecutor.execute` : **seule** autorité d'exécution ; crée un run enfant +
  événements ; **rejoue** un run déjà réglé quand une `idempotencyKey` est
  fournie ; `finishDenied` crée un run `FAILED`.
- `ToolPlaneOperator` : **seule porte** ; n'exécute **jamais** un handler, de
  SQL, d'un modèle, d'un run ni d'un événement.
- `DataStorePort` : `reserveIdempotency` (clé = `tenant:scope:key` → `{created,
  existing}`) + `RunRow.result` (blob JSON arbitraire, rendu **auditable**).
- Moteur F05 `application-engine.ts` : chaîne **mono-étape** déterministe — à
  **généraliser** en boucle, sans second moteur.
- Aucune outil `crm.*`/`erp.*` n'existe en production (`builtin.ts` :
  `math.evaluate`/`safeEvaluate`, `billing.void_draft` gated approval).

## 3. Objectif (§3)

Fournir un substrat d'orchestration **multi-étapes**, gouverné, déterministe,
persistant et NO-LLM, réutilisant l'unique chaîne d'autorité (§5 : aucune
abstraction inutile, aucun système parallèle), capable d'exprimer des
**dépendances d'exécution** (B attend que A soit `COMPLETED`) distinctes des
**dépendances de données** (B consomme la sortie de A via une référence
`$steps.*`), et de produire une **preuve d'exécution** reconstructible.

## 4. Architecture implémentée

- **Contrats** (`packages/contracts/src/index.ts`, +274) :
  - machine d'états d'**ÉTAPE** : `STEP_STATES` =
    `PENDING, READY, RUNNING, WAITING_APPROVAL, WAITING_EVENT, COMPLETED,
    FAILED, SKIPPED, CANCELLED` ; `STEP_TERMINAL_STATES` =
    `COMPLETED, FAILED, SKIPPED, CANCELLED` ; `ALLOWED_STEP_TRANSITIONS`
    (défense contre la reprise silencieuse : un état terminal ne transitionne
    **jamais**, `FAILED` = terminal) ; `isTerminalStepState`,
    `allowedStepTransitions`. **La machine du RUN F05 est conservée inchangée** ;
    `STOP`/`STOPPED` ne sont **pas** des états d'étape (STOP = contrôle du
    cycle, voir §9).
  - plan : `StepDataReference {param, ref}` ; `PlanStep {stepId, toolId, input,
    dependsOn[], dataRefs[]}` ; `Plan {planId, goalId, steps[]}` ;
    `Goal {goalId, objective, limits}` ; `OrchestrationLimits {maxSteps,
    maxCycles}` (entiers 1..100).
  - observabilité : `OBSERVATION_TYPES` (12), `OBSERVATION_OUTCOMES`
    (`OK/FAIL/WAIT/BLOCKED/SKIP`), `Observation`
    (traceId/goalId/taskId/planId/stepId/executionId/type/outcome/data/
    timestamp) ; `DECISION_ACTIONS` (`EXECUTE/REPLAN/WAIT/COMPLETE/FAIL/
    BLOCKED/STOP`), `Decision {action, reason, stepId, cycle, limit?}`.
  - erreurs : `ORCHESTRATION_ERROR_CODES` (15) — `INVALID_GOAL`, `INVALID_PLAN`,
    `DATA_REF_SYNTAX`, `DATA_REF_SOURCE_NOT_FOUND`,
    `DATA_REF_SOURCE_NOT_COMPLETED`, `DATA_REF_UNRESOLVED`,
    `ILLEGAL_STEP_TRANSITION`, `STEP_NOT_READY`, `MAX_STEPS_EXCEEDED`,
    `MAX_CYCLES_EXCEEDED`, `APPROVAL_REQUIRED`, `TENANT_DENY`, `TOOL_FAILURE`,
    `STOPPED`, `NO_PROGRESS` — qui **étend** la taxonomie §13 de F05 sans la
    redéfinir.
  - validateurs : `validateOrchestrationLimits`, `validateGoal`, `validatePlan`
    (unicité des `stepId`, dépendances connues et non auto-référentes, `ref`
    devant commencer par `$steps.` sinon `DATA_REF_SYNTAX`) ;
    `parseStepDataReference` (syntaxe stricte `$steps.<stepId>.output.<chemin…>`) ;
    `newGoalId`/`newPlanId`/`newTaskId`.
- **Résolveur de références** (`services/api/src/data-reference.ts`, +99, pur) :
  `StepOutputs = ReadonlyMap<stepId, {completed, output}>` ;
  `resolveReference(ref, outputs)` renvoie
  `DATA_REF_SYNTAX | DATA_REF_SOURCE_NOT_FOUND | DATA_REF_SOURCE_NOT_COMPLETED |
  DATA_REF_UNRESOLVED | valeur` ; `walkPath` gère les tableaux par segments
  numériques, échoue sur segment absent / incompatibilité de type / `undefined` ;
  `resolveStepInput(step, outputs)` substitue **toutes** les `dataRefs` avant
  l'appel d'outil et **avorte l'étape entière** à la première référence en échec
  (**fail-closed**, aucune valeur codée en dur).
- **Événements** (`packages/data/src/events.ts`) : ajout de
  `"orchestration.observation"` à `RUN_EVENT_TYPES` (gate `isKnownEventType`).
- **Migration additive** (`database/migrations/0006_orchestration_events.sql`,
  +30) : `BEGIN`… `DROP CONSTRAINT` + re-`ADD` du `run_events_type_check`
  (superset F01..F08 + `orchestration.observation`) … `INSERT` checksum
  `ON CONFLICT DO NOTHING` … `COMMIT`. **Additive, à somme de contrôle
  cohérente, idempotente, transactionnelle, non destructive ; `0001`..`0005`
  inchangés.**
- **Moteur** (`services/api/src/orchestration.ts`, +577) :
  `runOrchestration(deps, req, control)`. Voir pipeline §5.
- **API** (`services/api/src/server.ts`, +46) : nouveau point d'entrée **mince**
  `POST /api/orchestration/run` ; `resolveTenant` hissé ; mapping de statut HTTP
  (§10). Logique lourde **déplacée dans le moteur**, pas dans le serveur.

## 5. Pipeline d'orchestration (boucle de décision)

Toutes les étapes sont fail-closed et NO-LLM :

1. validation `validateGoal` + `validatePlan` (sinon `REFUSED`
   `INVALID_GOAL`/`INVALID_PLAN`) ;
2. tenant **serveur** `resolveTenant(actorId)` (sinon refus `TENANT_DENY`) ;
3. `goalKey = idempotencyKey ?? goalId` ; `parentRunId = idempotentRunId(tenant,
   \`orchestration:${goalKey}\`)` ; `reserveIdempotency` scope `orchestration`
   (conflit de hash → refus `INVALID_PLAN` ; parent déjà terminal → **replay**
   de la vue persistée) ;
4. création du **run parent** (`taskClass L0_DIRECT`, `toolName
   \`orchestration:${n}\``) + `queue` + `start` ;
5. instanciation des runtime d'étapes depuis le plan (toutes `PENDING`) +
   `outputMap` ; l'émiseur `emit()` écrit un événement
   `orchestration.observation` **sur le run parent** ;
6. **boucle** : incrément de cycle ; **STOP** `control.shouldStop?.()` (halt →
   §9) ; **MAX_CYCLES** (`cycle > limits.maxCycles` → décision bornée) ;
   sélection de la **première** étape non terminale dont toutes les `dependsOn`
   sont `COMPLETED` (**single-slot, aucun parallélisme**) ; si aucune →
   décision `COMPLETE`/`FAIL`/`NO_PROGRESS` ;
7. **garde MAX_STEPS** *avant* mise `READY` (une étape bloquée par la borne
   reste `PENDING`) ; `applyTransition(ready,"READY")` ;
8. **approbation** : si `registry.resolve(toolId).def.requiresApproval` →
   sans `approvalId` : `approvals.request` + étape `WAITING_APPROVAL` + décision
   `WAIT` (break, **aucune exécution**) ; `EXPIRED`/`REJECTED` → `FAILED` ;
   non-`APPROVED` → `WAIT` ; `APPROVED` → poursuite avec `approvalId` ;
9. **résolution des données** `resolveStepInput` (échec → étape `FAILED`,
   erreur `DATA_REF_*`, **break avant tout appel d'outil**) ;
10. transition `RUNNING` ; **exécution via `operator.execute` uniquement**,
    `idempotencyKey = \`${goalId}:${stepId}\`` (+ `approvalId` si gated) ;
11. `outcome.ok` → `COMPLETED` + `outputMap.set` + `emit(STEP_COMPLETED)` ;
    sinon `FAILED` (break) ;
12. post-boucle : émission de la décision finale (`GOAL_COMPLETE`/`GOAL_FAIL`/
    `GOAL_BLOCKED`/`GOAL_WAIT`/`STOPPED`) ;
13. `COMPLETE` → `runs.complete` ; `FAILED`/`BLOCKED` → `runs.fail` +
    `updateRun({result})` ; `STOP`/`WAITING` → `updateRun({result})` **seul**,
    run parent **laissé `RUNNING`** (reprenable, **jamais** annulé) ;
14. `buildProof` relit le run parent + ses événements persistés ;
    réponse `OrchestrationResult` (`aiGateway:"NOT_CALLED"`).

Aucune étape n'appelle un outil depuis la boucle de décision, aucun outil n'est
importé dans le plan, l'`Operator` n'est jamais contourné, et aucune référence
`@kelyos/governor`/`@kelyos/runtime`/`AIGateway`/`11434`/`ollama`/`fetch`/`eval`
n'apparaît dans le moteur (garde `14q`).

## 6. Dépendances d'exécution vs dépendances de données

- **Dépendance d'exécution** : `PlanStep.dependsOn[]` — le sélecteur n'offre une
  étape que lorsque **toutes** ses dépendances sont `COMPLETED`. Une étape en
  aval d'une `FAILED` n'est **jamais** lancée (prouvé F10 échec de dépendance).
- **Dépendance de données** : `PlanStep.dataRefs[]` — le `param` consommateur
  est rempli depuis `$steps.<producteur>.output.<champ>`, résolu **avant**
  l'appel d'outil contre la sortie **persistée** du producteur. La substitution
  a lieu en amont, donc l'outil consommateur (ex. `math.evaluate`) reçoit une
  chaîne déjà résolue et **demeure inchangé**.

## 7. Machine d'états d'étape et transitions illégales

`ALLOWED_STEP_TRANSITIONS` encode un graphe fail-closed : les états terminaux
(`COMPLETED`, `FAILED`, `SKIPPED`, `CANCELLED`) ne transitionnent **jamais** ;
toute transition hors graphe est refusée par `applyTransition` avec
`ILLEGAL_STEP_TRANSITION`. `WAITING_APPROVAL`/`WAITING_EVENT` sont réintégrables
vers `RUNNING`/`READY` mais **pas** directement vers un terminal sans passage
explícite. La machine du **RUN** (F05, 7 états) est **préservée** ; la machine
d'**étape** est un niveau distinct et plus fin.

## 8. Observations et preuve multi-étapes

Chaque événement marquant produit une `Observation` structurée (traceId/goalId/
taskId/planId/stepId/executionId/type/outcome/data/timestamp) **journalisée sur
le run parent** sous `orchestration.observation` — via l'`EventStore` canonique,
**sans journal parallèle**. L'`ExecutionProof`
(`{ runId, eventTypes[], eventSeq[], finalized, … }`) est **reconstruite depuis
`store.getRun` + `store.listEvents`** (persistance), jamais depuis la mémoire :
F10-12 vérifie que la preuve correspond, événement par événement, à la relecture
indépendante de `/api/runs/:id/events` (séquence monotone, comptes cohérents).

## 9. STOP ≠ CANCEL

`STOP` est un **halt contrôlé du cycle courant**, piloté par
`control.shouldStop?()` (chemin non déclenchable par HTTP, donc prouvé en
**intégration**) : la boucle s'arrête, la décision `STOP` est émise, le statut
remonté est `STOPPED`, **aucune étape n'est convertie en `CANCELLED`**, et le
run parent reste `RUNNING` (reprenable). L'annulation métier (`CANCELLED`)
demeure celle du contrat F05 et **n'est jamais** produite par STOP. Preuve
intégration : après STOP, `s1 = COMPLETED`, `s2 = PENDING`, aucun `CANCELLED`,
run parent `RUNNING`.

## 10. Bornes structurées et approbation

- `maxSteps` : dépassé → décision `{action:"BLOCKED", limit:"MAX_STEPS"}` ;
  l'étape excédentaire reste `PENDING` (**jamais** de boucle silencieuse).
- `maxCycles` : dépassé → décision `{limit:"MAX_CYCLES"}`.
- **Approbation** (réutilise l'`ApprovalStore` existant, non contourné) : sans
  `approvalId` → demande PENDING émise + étape `WAITING_APPROVAL` + `WAIT`
  (**aucun run enfant**, HTTP `202`) ; `REJECTED` → `FAILED` (exécution
  interdite) ; `APPROVED` → exécution. Mapping HTTP : `COMPLETE→200`,
  `WAITING→202`, `BLOCKED→409`, `REFUSED→400`, `FAILED→422`.

## 11. Idempotence durable d'étape

Aucun second mécanisme : la clé d'`exécuteur` `${goalId}:${stepId}` (plus la clé
de réservation de niveau goal `orchestration:${goalKey}`) s'appuie sur
`reserveIdempotency` + `idempotentRunId` de F05. Une étape `COMPLETED` n'est
**jamais** relancée : un run enfant déjà réglé est **rejoué** par l'exécuteur.
Preuves : re-exécution du même goal → `replay:true`, même `parentRunId`,
**exactement +3 runs** (1 parent + 2 enfants) puis **0 run supplémentaire** au
rejeu ; même clé + plan différent → `REFUSED` (conflit d'idempotence).

## 12. Tenant isolation (§16)

Toute l'orchestration est **rattachée au tenant** : `resolveTenant(actorId)`
dérive le tenant côté serveur ; **le `tenantId` client n'est jamais admis**. Les
runs (parent + enfants) et les événements sont portails-tenant via `getRun`.
Preuves : intégration — `store.getRun` par un autre tenant lève `TENANT_DENY` ;
E2E — `GET /api/runs/:id?tenantId=tenant-B` sur un run d'un autre tenant →
`403 TENANT_DENY`.

## 13. Autorité des outils préservée

Le moteur n'exécute **jamais** un outil lui-même et **n'importe** aucun outil
dans le plan : il passe **uniquement** par `ToolPlaneOperator.execute` →
`ToolExecutor` (chaîne `Decision→Operator→ToolRegistry→Policy→Approval→Executor
→Tool→Result→Observation→EventStore`). La sauvegarde statique `14q` interdit
`new RunRegistry/EventStore/ApprovalStore/ToolRegistry/ToolExecutor/
ToolPlaneOperator` dans le moteur, proscrit `.executor.execute(`, **exige**
`operator.execute(` et `aiGateway:"NOT_CALLED"`.

## 14. Périmètre CRM/ERP (doubles de test)

`crm.client.read` / `erp.invoice.read` / `demo.*` sont des **DOUBLES DE TEST
déterministes explicitement étiquetés**, enregistrés **uniquement dans les
tests** (via `registry.register` après `startService`, ou sur un plan
d'intégration direct). Ils ne sont **pas** ajoutés à `builtin.ts` (production).
`math.evaluate` est le **vrai** builtin. **CRM/ERP = NOT IN SCOPE** ; leur rôle
est de prouver le **mécanisme** de propagation et de bornes, pas une intégration
métier.

## 15. Scénario d'exécution de preuve (exigence)

Goal « Vérifier les factures du client Acme » :

- `s1 = crm.client.read` → `{id:"CLIENT_123", name:"Acme Corp"}` ;
- `s2 = erp.invoice.read` avec `clientId` **résolu** depuis
  `$steps.s1.output.id` → `{clientId:"CLIENT_123", total:4200,
  expression:"42 * 100"}` ;
- `s3 = math.evaluate` avec `expression` résolu depuis
  `$steps.s2.output.expression` → `value:4200`.

Prouvé en **intégration** (F10-INTEGRATION preuve) et **E2E** (F10-01) :
`s2.output.clientId === "CLIENT_123"` (propagation dynamique),
`s3.output.value === 4200` (calcul depuis la sortie de s2), statut `COMPLETE`,
`orchestration.observation` présent sur le run parent, preuve finalisée.

## 16. Échecs obligatoires couverts (les 10)

| # | Cas | Statut | Preuve |
|---|---|---|---|
| 1 | s1 `FAILED` → s2 jamais exécutée | PROVEN | intégration + F10-02 (`s2=PENDING`, `runId:null`) |
| 2 | référence de données invalide → FAIL-CLOSED | PROVEN | intégration + F10-03 (`DATA_REF_UNRESOLVED`, `runId:null`) |
| 3 | étape déjà `COMPLETED` → pas de double exécution | PROVEN | intégration + F10-04 (`replay`, +0 run) |
| 4 | deux étapes indépendantes → single-slot | PROVEN | intégration + F10-05 (ordre, 3 runs) |
| 5 | approbation requise → `WAITING_APPROVAL`, no-exec | PROVEN | intégration + F10-06 (`202`, `runId:null`) |
| 6 | approbation refusée → exécution interdite | PROVEN | intégration + F10-07 (`FAILED`) |
| 7 | tenant différent → déni | PROVEN | intégration (`TENANT_DENY`) + F10-08 (`403`) |
| 8 | `maxSteps` → décision structurée | PROVEN | intégration + F10-09 (`BLOCKED`/`MAX_STEPS`, `s2=PENDING`) |
| 9 | `maxCycles` → décision structurée | PROVEN | intégration + F10-10 (`BLOCKED`/`MAX_CYCLES`) |
| 10 | STOP → halt sans `CANCELLED` | PROVEN | intégration (run parent `RUNNING`, aucun `CANCELLED`) |

## 17. Tests (§20)

- `tests/unit/foundation-10.test.mjs` — **21 tests / 6 suites** : validateurs de
  contrat, `parseStepDataReference`, `resolveReference` (indices, absent →
  `DATA_REF_UNRESOLVED`, hors-index, codes syntaxe/source-inconnu/
  source-non-terminal), `resolveStepInput`, machine d'états (9 états, terminal,
  STOP/STOPPED absents de `STEP_STATES`). **PASS**.
- `tests/integration/foundation-10.test.mjs` — **13 tests / 8 suites** : boucle
  de décision directe sur un plan d'autorités réel (preuve crm→erp→math,
  propagation, fail-closed, bornes, single-slot, approbation, idempotence, STOP,
  isolation). **PASS**.
- `tests/e2e/foundation-10.test.mjs` — **14 tests** F10-01..F10-14 sur HTTP réel
  (`startService(0)`) : les 10 cas d'échec + observations persistées (F10-11) +
  preuve reconstructible (F10-12) + **NO-LLM `gateway.calls === 0`** (F10-13) +
  témoin externe Ollama `/api/ps` (F10-14, PROVEN si joignable/0 modèle sinon
  UNKNOWN). **PASS**.
- `tests/unit/architecture.test.mjs` — garde **`14q`** ajoutée (moteur NO-LLM +
  aucune autorité parallèle + `operator.execute` exigé + `aiGateway:
  "NOT_CALLED"` ; pureté de `data-reference.ts` ; présence de
  `"orchestration.observation"` dans `events.ts`). `orchestration.ts` retiré de
  la liste `14g` (le motif case-insensible `/gateway/` heurterait `aiGateway`)
  et couvert par `14q` case-sensitive, **comme `application-engine.ts` l'est par
  `14i`**. Architecture = **17/17 PASS**.
- `tests/database/contract.test.mjs` — listes M1/M2/M6 portées aux **6
  migrations** (incl. `0006`) ; `alreadyApplied.length = 6` ; `begins >= 7` ;
  `checksumInserts.length = 6`. **24/24 PASS** (parité de contrat sur le fake
  driver).

Les doubles/fake drivers sont cantonnés au **rôle unitaire/contrat** ; la preuve
d'orchestration vient des suites d'**intégration** et **E2E** sur les **vraies**
autorités en mémoire.

## 18. PostgreSQL réel (§18/§21)

**BLOCKED** : aucun `DATABASE_URL` dans l'environnement.
`node scripts/probe-postgres.mjs` → `{"status":"BLOCKED",
"reason":"DATABASE_NOT_CONFIGURED"}`. Les **13 tests auto-gated** de
`tests/database` (réel + hardening) restent **SKIPPED** (ce n'est **ni** un FAIL
**ni** un PASS). La **parité de la migration `0006`** (CHECK élargi, checksum
`ON CONFLICT DO NOTHING`, transactionnalité, caractère non destructif) est
**CONTRACT-PROVEN** via `tests/database/contract.test.mjs`. **Aucune SQL runtime**
n'a été introduite hors `DataStorePort` ; **aucun second pool** ; l'écriture
PostgreSQL passe **uniquement** par le port existant.

## 19. NO-LLM witness (§4)

**PROVEN** : témoin primaire interne `runtime.gateway.calls === 0` sur **tous**
les chemins déterministes (F10-13) ; chaque résultat porte
`aiGateway:"NOT_CALLED"`. Témoin externe : Ollama `GET /api/ps` **joignable avec
0 modèle chargé** (F10-14 = PROVEN), ou UNKNOWN si hors ligne (la preuve interne
tient dans les deux cas). Le moteur ne référence aucune frontière modèle
(garde `14q`). La boucle de décision ne **peut structurellement pas** escalader
vers un LLM : elle ne reçoit aucune référence de gateway.

## 20. Régressions (§25)

Comparaison avec FOUNDATION-09 — **AUCUNE RÉGRESSION** :

| Mesure | F09 | F10 | Verdict |
|---|---|---|---|
| `tsc -b` | EXIT=0 | **EXIT=0** | OK |
| total tests agrégés | 267 | **316** | **+49** |
| suites | — | **63** | OK |
| PASS | 254 | **303** | **+49** |
| FAIL | 0 | **0** | OK |
| SKIPPED | 13 | **13** | inchangé |
| gardes architecture | 16/16 | **17/17** | +1 (`14q`) |
| NO-LLM | PROVEN | **PROVEN** | maintenu |
| Legacy `.env` SHA256 | `C7EEAF90…` | `C7EEAF90…` | intact |

Le delta **+49** correspond exactement aux ajouts F10 : **21** (unit) + **13**
(intégration) + **14** (E2E) + **1** (garde `14q`). Les modifications de
`contract.test.mjs` portent les assertions internes (6 migrations) **sans**
ajouter de test. **F01 / F02 / F03 / F04 / F04B / F05 / F06 / F07 / F08 / F09 :
PASS, sans régression.**

## 21. Sécurité (§16/§23)

- Aucun `eval`/`new Function`/`child_process`/`execSync` ; aucun `fetch` dans le
  moteur ni le résolveur ; ARIA reste **conceptuel**
  (`KELYOS-ARIA-FORENSIC`), **aucun code copié**.
- Aucun secret dans le code, les logs ou les réponses ; `sanitizeForLog` appliqué
  à la réponse d'orchestration ; `DATABASE_URL` **jamais** lu/copié/persisté.
- Entrées bornées (`maxSteps`/`maxCycles` ≤ 100), validation fail-closed,
  références de données fail-closed, aucune escalade silencieuse, STOP ≠ annulation.

## 22. Fichiers modifiés

| Fichier | Op | Motif |
|---|---|---|
| `packages/contracts/src/index.ts` | MOD | contrats F10 (+274) : machine d'étape, plan, observation, décision, erreurs, validateurs |
| `services/api/src/data-reference.ts` | NEW | résolveur `$steps.*` fail-closed, pur (+99) |
| `packages/data/src/events.ts` | MOD | type `"orchestration.observation"` |
| `database/migrations/0006_orchestration_events.sql` | NEW | élargissement additive du CHECK `run_events_type_check` (+30) |
| `services/api/src/orchestration.ts` | NEW | moteur multi-étapes §5 (+577) |
| `services/api/src/server.ts` | MOD | endpoint mince `POST /api/orchestration/run` + `resolveTenant` hissé (+46) |
| `tests/unit/foundation-10.test.mjs` | NEW | 21 tests unitaires F10 |
| `tests/integration/foundation-10.test.mjs` | NEW | 13 tests d'intégration (boucle de décision) |
| `tests/e2e/foundation-10.test.mjs` | NEW | F10-01..F10-14 E2E |
| `tests/unit/architecture.test.mjs` | MOD | garde `14q` ; `orchestration.ts` hors `14g` |
| `tests/database/contract.test.mjs` | MOD | parité `0006` (6 migrations) |
| `docs/architecture/FOUNDATION-10-REPORT.md` | NEW | ce rapport |
| `docs/architecture/kelyos_vnext_foundation_10.json` | NEW | livrable machine-readable |

## 23. Legacy vérifié intact (§26)

Aucune écriture dans `OS2/OS2/` (écrits limités aux chemins vNext du §22).
`.env` legacy : SHA256 avant = après
(`C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C`). Aucun
`.env` vNext, `secrets.json`, `database.credentials` ou `database.config` créé ;
`DATABASE_URL` **jamais** copié dans le vNext. Dépôt Git absent dans le
workspace → intégrité prouvée par empreinte SHA256. **Aucune dépendance ajoutée.**

## 24. Limites connues (honnêteté)

- **PostgreSQL réel = BLOCKED** : la migration `0006` et la persistance
  d'orchestration ne sont **pas** exercées sur une base réelle (aucun
  `DATABASE_URL`) ; seules la **parité de contrat** (`contract.test.mjs`) et
  l'**in-memory** (parité de port `DataStorePort`) sont prouvées.
- **orchestration backend = mémoire** dans les suites : le moteur écrit via le
  port unique ; le comportement PostgreSQL suivrait le même contrat (à confirmer
  quand une base réelle sera fournie).
- **Portée** : aucun LLM, Voice, Vision, RAG, agent apprenant, CRM/ERP métier,
  UI. CRM/ERP = doubles de test. Le **REPLAN** est un `DECISION_ACTION` du
  contrat mais n'installe **pas** de nouvelle révision de plan dans cette
  itération (la boucle s'arrête sur terminal/borne/WAIT/STOP).
- **Isolation RLS au niveau moteur** : caveat hérité conservé (rôle propriétaire
  des tables) ; isolation prouvée **fonctionnellement** (tenant-gate).

## 25. Gates (§28)

Conformément à l'`IMPLEMENTATION-PLAN`, FOUNDATION-10 relève de **G6 —
opérateur** (exécution gouvernée, aucune exécution directe). La face
**déterministe** du cycle multi-étapes est **prouvée** ; la face « LLM→IR »
demeure **hors périmètre** (NO-LLM-first). **Aucun nouvel identifiant de gate
inventé.** Alias local « G7/G8 » (= PostgreSQL réel) **conservé** ; ici
**BLOCKED** faute de `DATABASE_URL`, parité de contrat `0006` **CONTRACT-PROVEN**.

## 26. Conclusion

**FOUNDATION-10 : COMPLETE.** Le runtime multi-étapes déterministe est
opérationnel, réutilisant l'unique chaîne d'autorité **sans système parallèle** :
machine d'états d'**étape** (9 états, transitions illégales refusées, machine du
RUN F05 conservée), **STOP ≠ CANCEL**, dépendances d'exécution vs de données,
résolution `$steps.*` **fail-closed**, boucle de décision **bornée**
(`maxSteps`/`maxCycles` → décisions structurées, jamais de boucle silencieuse),
**approbation** réutilisant l'`ApprovalStore` existant, **idempotence durable
d'étape** (clé `${goalId}:${stepId}`), **Observations** et **ExecutionProof**
multi-étapes **reconstruites depuis la persistance** via l'`EventStore` canonique
(+ migration additive `0006`), **tenant serveur** (§16), **API mince**, **NO-LLM
PROUVÉ** (`gateway.calls === 0`). Régression F01→F09 **verte** (316 tests / 0
FAIL) ; `tsc -b` = 0 erreur ; legacy intact ; PostgreSQL réel **BLOCKED**
(parité `0006` CONTRACT-PROVEN) ; aucun secret exposé ; aucun code ARIA copié.

**STOP à FOUNDATION-10.** FOUNDATION-11 n'est **pas** commencé. Aucune
implémentation Voice / STT / TTS / Vision / RAG / CRM / ERP / Production /
agents / UI / intégration de modèle Ollama. FIN DE FOUNDATION-10. STOP.
