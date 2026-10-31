# Tasks — Feature 010 (#02) : Decision Engine, explication + traçabilité fidèles

**Prérequis** : spec + plan + data-model validés ; #09 (P043) et #24 (P044) PROVEN-LIVE (consommés en lecture).
**Garde-fous** : ne **jamais** modifier `execution.ts`/`catalogue-bridge.ts`/`approval.ts`/`resolveForExecution`/`runGovernedOrchestrated`/`state-machine.ts` ; **aucune** migration ; **aucune** nouvelle dep npm ; lecture seule ; assainissement ; **AUCUN commit/push**.

## Phase 0 — Fondations pures

- **T001** — `src/lib/kernel/decision.ts` (PUR, `node:crypto` seul) : types (`DecisionOutcome`/`FactorCode`/`FactorStatus`/`AdmissionCode`/`ApprovalState`/`DecisionFactor`/`DecisionSignals`/`DecisionTrace`) ; `explainDecision(signals)` = facteurs ordonnés `engine_resolution→scope→risk_tier→approval` (un facteur non évalué → `n/a`, jamais omis) + **table de décision** (data-model) + motifs **assainis** (messages publics noyau, `clip`) ; `decisionTraceHash(...)` = SHA-256 canonique borné déterministe. **Aucune règle réinventée, aucun I/O, aucun LLM.**
- **T002** — `decision.test.ts` : table complète (admission denied→denied ; ok+low/med→allowed ; ok+high+approved→allowed ; +pending/none/expired→blocked ; +denied→denied) ; ordre canonique + `n/a` des facteurs non évalués ; **déterminisme** (mêmes signaux→même empreinte) + **sensibilité** (un status/code/reason altéré→empreinte différente) ; **assainissement** (le JSON rendu ne contient jamais `args`/`argsHash`/`requestedBy`/`decidedBy`/`tokenHash`) ; cas limites (risk absent→denied ; scopes `*`→`scope.pass` sans élargissement).

## Phase 1 — Couche fidèle (service)

- **T010** — `src/lib/kernel/decision-service.ts` : `explainToolDecision({ registry, auth, tool, missionId?, args?, approvals? }): Promise<DecisionTrace>`. **Délègue** l'admission à `validateToolExecution(tool, auth)` (capture `{engine}` vs `{error}`→`admissionCode`) ; scopes requis via `findEnginesForTool`/`resolveForExecution` → `scopesRequired`/`scopesMissing = required \ held` ; palier via `gateForTool` ; état approbation **uniquement** si `high` + `missionId` + `args` + `approvals` : `argsHash(tool,args)` (catch cycle → `none` fail-closed) puis `findValidApproved`→`approved`, sinon `listForMission` (tool+hash) → `pending`/`denied`/`expired`/`none`. Assemble `DecisionSignals` → délègue au **pur**. **Ne réécrit aucune règle, n'exécute aucun outil.**
- **T011** — `decision-service.test.ts` (offline : `InMemoryMissionStore` + `InMemoryApprovalStore` + `buildDefaultRegistry`) : `system.info`→`allowed` (low) ; `code.execute`→`allowed` (medium) ; `file.write` sans approbation→`blocked_awaiting_approval` ; `file.write` après `ensurePendingRequest`+`decide approve`→`allowed` ; principal **sans** `tool:execute` sur un outil catalogue→`denied` + `scopesMissing` ; outil inconnu→`denied`.
- **T012** — **test de fidélité SC-002** (même fichier) : pour chaque scénario, exécuter **aussi** `executeMission` (InMemory, root = cwd) et assert **coïncidence** issue-expliquée ↔ outcome-réel (`allowed`↔dispatch/`completed`, `blocked_awaiting_approval`↔`awaiting_approval`, `denied`↔throw/déni). **Aucune divergence tolérée.**

## Phase 2 — Voie gouvernée (API)

- **T020** — `src/app/api/runtime/decision/explain/route.ts` (bearer) + **T021** `src/app/api/cockpit/decision/explain/route.ts` (sessionBearer) : `force-dynamic` ; `baseContext`/`runGuarded` → `resolveAuth` → `requireScope(SCOPE.runtimeRead)` → parse corps `await req.json()` **borné** (`tool` string ≤ 80 ; `missionId?` ≤ 64 ; `args?` objet, **jamais** loggé/rendu) → `explainToolDecision(registry=buildDefaultRegistry(), auth, ..., approvals=defaultApprovalStore())` → `return { decision: trace }`. **POST mais STRICTEMENT read-only** (aucune mutation, aucune exécution, aucun élargissement).
- **T022** — `explain.route.test.ts` (handler, InMemory via injection si besoin, else mocks auth) : `runtime:read` requis → 403/401 sinon ; corps absent/invalide → `invalid_input` ; enveloppe `{ok:true,data.decision,correlationId}` ; **sortie assainie** (aucune `args`/`argsHash`/identifiants) ; démo : une réponse n'approuve/exécute rien.

## Phase 3 — Frontend sobre

- **T030** — `src/lib/decisionClient.ts` : types vue + `parseDecisionResponse` (**PURE**, exportée) — rejette toute forme inattendue (`AuditError`-like `DecisionError`), normalise issue/outcome/factor-code hors enum, **ne réinvente** jamais `args`/empreinte interne ; `fetchDecisionExplain(input)` = `POST /api/cockpit/decision/explain` `credentials:"same-origin"` (sans header Authorization, cookie HttpOnly).
- **T031** — `src/components/apps/DecisionExplainer.tsx` (client, **lecture seule**) : badges de facteurs (pass vert / fail rouge / n/a gris), issue, motif, `SHA-256` court ; `data-testid` decision-explainer/decision-outcome/decision-factor/decision-hash. `decisionClient.test.ts` (T030 tests pur, ≥ 4).
- **T032** — Intégration **additive** « dedans, pas autour » dans `src/components/apps/Code.tsx` : panneau `DecisionExplainer` **sous** le résultat gouverné (même place que `MissionAudit` #24), alimenté par l'outil de l'action gouvernée (lire `Code.tsx`/`useKelyos` au pas T032 pour brancher le `tool`/`missionId` **sans** modifier le store ni les types existants).

## Phase 4 — Portes

- **T040** — `node node_modules/typescript/bin/tsc --noEmit` → EXIT 0.
- **T041** — `vitest run` ciblé decision* → tout vert.
- **T042** — `vitest run` **suite COMPLÈTE** → 0 failed (non-régression #08/#09/#22/#24/LOT 17/orchestrated/operator) ; consigner le compte exact.

## Phase 5 — Preuve Neon réelle

- **T050** — `scripts/verify-decision-live.ts` (Neon réel, tenants éphémères A/B, cleanup cascade) : (a) `system.info` → `explainToolDecision` = `allowed`, empreinte déterministe (re-calcul identique) ; (b) `file.write` → créer mission + `executeMission` réel → `awaiting_approval` + `pending` en base → **expliquer = `blocked_awaiting_approval`** (facteur `approval=pending`) → `decide approve` → **expliquer = `allowed`** (facteur `approved`) — **recoupement fidélité** avec l'`outcome` réellement observé de `executeMission` ; (c) principal B **sans** le scope requis → `denied` + `scopesMissing` ; (d) **isolation** : expliquer la mission de A avec le contexte B → facteur `approval` **neutre** (aucune lecture inter-tenant, aucune existence révélée).
- **T051** — Lancer `node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-decision-live.ts` → **N PASS / 0 FAIL** ; consigner le compte.

## Phase 6 — Convergence

- **T060** — `src/lib/catalogue/engines.ts` #02 `decision-engine` : **lever** les fantômes `governor/{admission,classifier}.ts` ; `evidence` = code réel (`decision.ts`/`decision-service.ts`/routes/view/tests/live) ; `implementationStatus` `PROVEN` ; `validationStatus` → **`PROVEN-LIVE`** (si T050 vert) ; `limitations` = empreinte ≠ signature à clé, SOCguard temps réel hors V1, Feature 010 non committée.
- **T061** — `specs/REGISTRE.md` P045 (index + bloc détail) → `Spécifié → Planifié → PROVEN-LIVE` avec **comptes réels** (tsc 0 · vitest N/0 · fidélité exécutée · live N/N) ; règle d'admission FR-004 respectée (P045 inscrit **avant** plan).
