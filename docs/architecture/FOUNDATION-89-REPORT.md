# FOUNDATION-89 — ACCEPTED OBJECTIVE → REASONING RE-ENTRY BOUNDARY — REPORT

Statut : **COMPLETE** · Verdict : **A** · STOP honoré (FOUNDATION-90 NON ENGAGÉE)

Date : 2026-10-08 · Dépôt : `C:\Users\jerem\Desktop\OS2` · Rôle : Architecte Senior / Tech Lead

---

## 1. Mission

Établir la plus petite frontière permettant à un `CognitiveObjective` **ACCEPTÉ** provenant de
F88 de ré-entrer proprement dans le pipeline de raisonnement **EXISTANT** via F78, **sans** lancer
le planner, le LLM, l'autorisation ou l'exécution.

Chaîne F89 (§2) : `F88 Accepted CognitiveObjective → F89 Re-entry Boundary → existing F78
ReasoningRequest → STOP`. F89 n'effectue : aucune planification, aucune assemblage de ReasoningInput
(F79), aucun appel planner (F80), aucune autorisation, aucune exécution, aucun appel LLM, aucune
création d'AgentRun, aucun outil, **aucune boucle**.

## 2. Question architecturale

> Un `CognitiveObjective` accepté produit par F88 peut-il être réintroduit dans l'autorité F78
> **existante** sans créer une nouvelle autorité, un nouveau contrat, une nouvelle persistence ou
> une nouvelle voie de raisonnement ?

**Réponse** : **OUI**. `toReasoningRequest` (F78) est déjà **générique** : il accepte TOUT
`CognitiveObjective` post-F76 porteur d'un `objectiveId`, le valide via F74, lie le tenant,
préserve provenance/readness VERBATIM, et produit le `ReasoningRequest` par le `hashContent` UNIQUE.
F89 est donc un **mince compositeur** de F78. Aucune nouvelle autorité/contrat/persistence n'est
nécessaire.

## 3. État F88 (inspection)

`services/api/src/continuation-acceptance.ts` · `acceptContinuationProposal(deps, params)` renvoie, dans
le seul cas ACCEPTED, l'`CognitiveObjective` canonique F74 (`objective`) **et** l'enregistrement
d'acceptation F76 (`acquisition`, `status:'ACCEPTED'`, `origin:'PROPOSED'`, `provenance.source:'PROPOSAL'`,
`provenance.sourceRef = proposalId`). C'est cet objectif accepté + cette provenance que F89 consomme.

## 4. Inspection F78 (autorité de raisonnement)

- `ReasoningRequest` (`packages/contracts/src/cognitive.ts:3300`) — projection INERTE : AUCUN champ
  outil/permission/autorisation/exécution/agent/autonomie/risque. `tenantId` strictement l'objectif
  accepté ; `objectiveHash` = empreinte F74 UNIQUE ; `requestHash` via `hashContent`.
- `toReasoningRequest(objective, {tenantId, readiness?, provenance?})` (l.3388) — **LA** frontière
  Objective → ReasoningRequest. Elle refuse une forme **non-acceptée** (`OBJECTIVE_NOT_ACCEPTED`),
  un `tenantId` absent (`TENANT_INVALID`), un readiness inconnu (`READINESS_INVALID`), et réutilise
  `validateCognitiveObjective` (F74) — donc refuse un objectif **falsifié** (`OBJECTIVE_ID_MISMATCH`)
  ou **étranger** (`OBJECTIVE_TENANT_MISMATCH`), en **re-dérivant** l'identité par le hashContent UNIQUE.
- `services/api/src/reasoning-request.ts` — wrapper `buildReasoningRequest` (le contrat reste LA seule autorité).

## 5. Inspection F74 / F76

- F74 : `CognitiveObjective{tenantId,taskType,subject,slots[],scopeIsExhaustive,objectiveId}` ;
  `validateCognitiveObjective` (l.2326) fail-closed ; `objectiveId = objective_<computeObjectiveHash(core)>`.
- F76 : `acceptObjectiveProposal` (l.2765) produit l'acquisition ACCEPTED ; `CognitiveObjectiveAcquisition`
  porte `.provenance` (F75) que F89 transmet à F78.

## 6. F79 / F80 (frontière aval — NON appelée)

F79 `buildReasoningInput` / `assembleReasoningInput` et F80 planner sont inspectés **uniquement** pour
comprendre la frontière aval. F89 ne les appelle **jamais** (guard 14ax + preuve : reasoningInputCreated=false).

## 7. Existing authority discovery

`EXISTING_REASONING_REENTRY_AUTHORITY = YES` — F78 `toReasoningRequest` est réutilisable tel quel.
`NEW_AUTHORITY = 0`. Interdits respectés : aucun `ContinuationReasoningRequest` / `ReentryObjective` /
`ContinuationReasoningAuthority` / `ObjectiveReentryStore` créé.

## 8. Décision de réutilisation

F89 = **mince compositeur** : `reenterAcceptedObjectiveForReasoning(params)` —
(1) exige un principal authentifié (`AUTH_REQUIRED`) ; (2) exige un objectif présent (`OBJECTIVE_ABSENT`) ;
(3) transmet le tenant **depuis le principal** à F78 ; (4) préserve la provenance de continuation et le
readness **sans réinterprétation** ; (5) délègue **intégralement** à l'autorité F78 `toReasoningRequest`
pour la validation, l'intégrité, le lien tenant, l'identité et le hash ; (6) restitue le `ReasoningRequest`
ou un REJECTED fail-closed. `NEW_CONTRACT = 0` (le `ReasoningRequest` est un contrat F78 EXISTANT).

## 9. Nouvelle contract éventuelle

Aucune. Aucun fichier de domaine ajouté à `packages/contracts` ; le barrel n'exporte aucune autorité F89
(guard 14ax : `readdirSync` vide + barrel sans `reasoning-reentry`). Surface = `services/api/src/reasoning-reentry.ts` uniquement.

## 10. Boundary

`services/api/src/reasoning-reentry.ts :: reenterAcceptedObjectiveForReasoning(params) → ReasoningReentryResult`.
Fonction PURE (aucune deps, aucun IO, aucune horloge, aucun aléa). Dénouement : `REENTERED` | `REJECTED`.

## 11. Validation objective (§12)

L'objectif accepté est validé par l'autorité **existante** (F78 → `validateCognitiveObjective`). Preuves :
objectif valide ⇒ `ReasoningRequest` ; objectif falsifié (subject modifié, `objectiveId` périmé) ⇒ `REJECTED`
(`OBJECTIVE_ID_MISMATCH`) ; forme non-acceptée (proposition brute F87) ⇒ `REJECTED` (`OBJECTIVE_NOT_ACCEPTED`).
F89 ne reconstruit **jamais** une identité objective (aucun `computeObjectiveHash`/`deriveObjectiveId`/
`buildCognitiveObjective`/`normalizeCognitiveObjective`).

## 12. Identity / hash (§15)

Aucune nouvelle autorité de hash. `objectiveHash` vient de F74, `requestId`/`requestHash` de F78, tous via
`hashContent` UNIQUE. Le module n'appelle **ni** `createHash` **ni** `hashContent` (scan + guard 14ax).
Le test d'identité re-dérive `deriveReasoningRequestId`/`computeReasoningRequestHash` : le `requestId` s'auto-vérifie.

## 13. Tenant isolation (§13)

`principal.tenantId` = seule source. Matrice prouvée (unit + intégration + DB) : même tenant ⇒ `REENTERED` ;
autre tenant ⇒ `REJECTED` (`OBJECTIVE_TENANT_MISMATCH`, aucun request) ; principal absent ⇒ `REJECTED`
(`AUTH_REQUIRED`). Le lien tenant est contrôlé par F78 (aucun second validateur de tenant).

## 14. Provenance (§14)

Réutilisation du champ F75/F76 EXISTANT : la provenance de l'acquisition F88 (`source:'PROPOSAL'`,
`sourceRef = proposalId`, traçable vers l'outcome F85) est TRANSMISE à F78 et conservée sur le
`ReasoningRequest.provenance`. Elle n'est **jamais** détruite silencieusement. Aucun nouveau système.

## 15. Persistence (§17)

F89 ne crée AUCUNE persistance : `NEW_TABLES = NEW_STORES = NEW_MIGRATIONS = 0`. Le `ReasoningRequest` est
déterministe et reconstructible depuis l'objectif accepté + le principal (identité liée au contenu, aucune
horloge, aucun aléa). Durabilité prouvée par **reconstruction** en process frais (§21).

## 16. Zero-LLM (§8)

`LLM_CALL_DELTA = 0` mesuré sur Neon réel (`gateway.calls` plat avant/après réentrée, process frais inclus).
Aucun Ollama/gateway/planner/agent LLM dans le module. `llmCalls:0` dans le résultat.

## 17. Zero-Planner (§9)

`PLANNER_CALL_DELTA = 0`. F89 produit uniquement un `ReasoningRequest` ; jamais `ReasoningInput` (F79) /
`PlanProposal` / `AcceptedCognitivePlan` / `ExecutionCandidate` / `ExecutionAuthorization`. Aucun appel
`proposeCognitivePlan`/`planFromReasoningInput`/`runCognitiveAgent`.

## 18. Zero-Execution (§10)

`EXECUTION_DELTA = 0`, `AGENT_RUN_DELTA = 0`, `TOOL_EXECUTION_DELTA = 0`, `OUTCOME_DELTA = 0` mesurés.
Aucun `runAgent`/`runOrchestration`/ToolExecutor/ExecutionAuthorization/AgentRun.

## 19. No loop (§11 — invariant critique)

La chaîne s'ARRÊTE au `ReasoningRequest`. Aucun re-routage F78→F79→F80→…→F84→F85→F87→F88→F89 ; aucun rappel
de F87/F88 ; aucune récursion/retry/replan/self-heal. Guard 14ax + preuve : runs/outcomes/gateway deltas 0
après réentrée, `neverCallsF79F80:true`, `noAutomaticLoop:true`.

## 20. Tests (§18 A–J) — `tests/unit/foundation-89-reasoning-reentry.test.mjs` : **9/9**

A objectif accepté→ReasoningRequest (F78 reused, identité reconstructible, compteurs 0, rien persisté) ·
B objectif falsifié→`OBJECTIVE_ID_MISMATCH` · C autre tenant→`OBJECTIVE_TENANT_MISMATCH` · D principal absent→
`AUTH_REQUIRED` · E provenance de continuation préservée (`sourceRef=proposalId`) · F replay déterministe→request
identique, aucun écrit · G/H/I compteurs planner/LLM/exécution à 0 (agrégat, gateway plat) · J aucune continuation
automatique (runs/gateway plats) · extra : forme non-acceptée (proposition F87)→`OBJECTIVE_NOT_ACCEPTED`.

## 21. Intégration (§19) — `tests/integration/foundation-89-reasoning-reentry.test.mjs`

Suite 1 (réelles autorités + runtime réel, déterministe) **6/6** : chaîne réelle F81→F83→F84→F85→F86→F87→F88→
**F89 RE-ENTRY→ReasoningRequest**, avec `f89.request deepEqual toReasoningRequest(direct)` (F89 = F78, NEW_AUTHORITY=0),
deltas runs/executions/events/approvals/gateway = 0 ; identité request re-dérivée ; refus tenant/absent ; objectif
falsifié refusé ; double-réentrée idempotente ; objective inchangé + provenance préservée + notASourceOfTruth.
Suite 2 (Ollama réel qwen3:1.7b) : `modelAvailable=true` ; skip **honnête** si le planner ne produit pas une
proposition admissible ce run — jamais forcé en PASS.

## 22. Base de données (§20) — `tests/database/foundation-89-durable-reasoning-reentry.test.mjs` : **2/2** (Neon réel)

D1 : process A chaîne réelle→F88 ACCEPT→F89 réentrée→ReasoningRequest ; redémarrage ; relecture SQL-only de l'outcome ;
re-propose→re-accept→re-réentrée en process FRAIS → **ReasoningRequest canonique identique** (`requestId` + `deepEqual`) ;
deltas runs/executions/approvals/gateway = 0 ; l'outcome physique reste `EXECUTION_OUTCOME`. D2 : principal étranger/absent
refusés, aucun request, zéro delta.

## 23. Live proof (§24) — `logs/p89_live_proof.json` (backend Neon réel)

`verdict_inputs_all_true = true` (21 entrées) ; delta mesuré à travers la réentrée :
`{runs:0, agentRuns:0, outcomes:0, toolExec:0, approvals:0, llm:0}` ; `F78_CANONICAL_REUSED` (le request F89 est
byte-identique au `toReasoningRequest` direct) ; `TENANT_ISOLATED` ; `INTEGRITY_VERIFIED` (objectif falsifié refusé) ;
`PROVENANCE_PRESERVED` ; `REENTRY_NOT_PLANNING` ; `NO_AUTOMATIC_LOOP` ; `IDEMPOTENT_REENTRY` ; `DURABILITY_RECONSTRUCTION` ;
`NOT_SECOND_SOURCE_OF_TRUTH`. EXIT=0.

## 24. Guards (§21) — `tests/unit/architecture.test.mjs` : **50/50**

Dernier guard réellement présent identifié = **14aw** (F88). Nouveau **14ax** (F89), séquentiel après 14aw. Il
interdit/atteste : aucun planner/runAgent/executor/gateway ; réutilisation `toReasoningRequest` depuis `@kelyos/contracts` ;
aucune 2ᵉ autorité (classes interdites) ; aucune 2ᵉ autorité d'identité/hash (`computeObjectiveHash`/`deriveObjectiveId`/
`buildCognitiveObjective`/`normalizeCognitiveObjective`/`createHash`/`hashContent` absents) ; absence d'appels F79/F80
(`buildReasoningInput`/`assembleReasoningInput`/`proposeCognitivePlan`/`planFromReasoningInput`) ; aucun rappel F86/F87/F88
(`consumeVerifiedExecutionOutcome`/`proposeContinuationFromOutcome`/`acceptContinuationProposal`/`executeAuthorizedExecution`/
`closeVerifiedExecutionOutcome`) ; tenant depuis le principal (`principal.tenantId`, `AUTH_REQUIRED`, `OBJECTIVE_ABSENT`) ;
aucune boucle ; aucune persistance ; compteurs du résultat à 0 ; `reasoningInputCreated/planProposalCreated/
executionCandidateCreated/executionAuthorizationCreated:false` ; `notASourceOfTruth`/`f78Canonical`/`reentryNotPlanning`/
`neverCallsF79F80` ; `NEW_CONTRACTS=0` (aucun fichier F89 dans `packages/contracts`, aucun export barrel F89).
Tous les guards antérieurs restent verts (14at F85, 14au F86, 14av F87, 14aw F88).

## 25. Invariants (§22) — tous `0`

`NEW_CONTRACTS / NEW_TABLES / NEW_STORES / NEW_MIGRATIONS / NEW_AUTHORITIES / NEW_PROOF_AUTHORITIES /
NEW_HASH_AUTHORITIES / NEW_GOVERNORS / NEW_PLANNERS / NEW_LLM_PATHS / NEW_EXECUTION_DOORS / NEW_AGENT_RUNTIMES /
NEW_AGENT_RUNS / NEW_TOOL_EXECUTORS / NEW_AUTONOMOUS_LOOPS / NEW_BUSINESS_CAPABILITIES = 0`.
Compteurs d'autorité existante inchangés : reasoning-request authority = 1 (F78), objective-hash authority = 1 (F74).

## 26. Régression (§23)

`tsc -b` exit 0. Architecture guards 50/50. F89 unit 9/9. F89 intégration Suite1 6/6 (+ Suite2 skip honnête).
F89 DB 2/2 (Neon réel). Suite unitaire complète **1511 / 1508 pass / 0 fail / 3 skip (préexistants)**.
Intégration groupée **F84→F89 : 32 / 31 pass / 0 fail / 1 skip** (Ollama réel, `modelAvailable=true`).
DB groupée **F84→F89 : 12 / 12 pass** (Neon réel). Scans secret/raw-hash/LLM/exécution/boucle sur le module :
**6 hits, tous en lignes de commentaire JSDoc/`//`** (neutralisés par le strip du guard). Aucun SKIP/BLOCKED transformé en PASS.

## 27. Limitations

- F89 **ne persiste pas** le `ReasoningRequest` (F78 ne le persiste pas non plus) : la durabilité est une
  **reconstruction déterministe** de l'identité liée-au-contenu, prouvée en process frais (D1/§23).
- Le readiness est un **passthrough** optionnel (F89 n'assemble jamais le contexte = pas de F79) ; en l'absence
  d'appel F79, `readiness` peut rester `null`. C'est conforme : F89 s'arrête à la requête, pas à l'input prêt.
- La provenance vue côté request porte `source:'PROPOSAL'` (normalisation F76) ; le lien de continuation est porté
  par `sourceRef = proposalId`.
- La suite intégration réel-LLM est intermittente : elle skip honnêtement si le planner ne produit pas une
  proposition admissible, et n'est jamais comptée comme PASS.

## 28. Git audit (§26)

`git rev-parse` exit **128** — le workspace **n'est pas** un dépôt git → **GIT_AUDIT = BLOCKED**. Aucun dépôt créé ;
jamais converti en PASS. Substitut filesystem (change-surface) :
- **créés** : `services/api/src/reasoning-reentry.ts`, `tests/unit/foundation-89-reasoning-reentry.test.mjs`,
  `tests/integration/foundation-89-reasoning-reentry.test.mjs`, `tests/database/foundation-89-durable-reasoning-reentry.test.mjs`,
  `_scratch_f89_probe.mjs`, `logs/p89_live_proof.json`, `docs/architecture/FOUNDATION-89-REPORT.md`,
  `docs/architecture/kelyos_vnext_foundation_89.json`.
- **modifiés** : `tests/unit/architecture.test.mjs` (guard 14ax ajouté).
- **inchangés (autorités)** : `packages/contracts/src/cognitive.ts` (F74/F75/F76/F78), `services/api/src/reasoning-request.ts`
  (F78), `services/api/src/continuation-acceptance.ts` (F88), `services/api/src/continuation-proposal.ts` (F87),
  `services/api/src/outcome-consumption.ts` (F86), `services/api/src/execution-outcome-boundary.ts` (F85),
  `services/api/src/authorized-execution-boundary.ts` (F84).

## 29. Verdict

**A** — toutes les conditions §27 vérifiées : objectif accepté F88 réel · F78 réutilisée · `ReasoningRequest`
réellement produit (byte-identique à l'appel direct F78) · intégrité objective prouvée (falsifié refusé) ·
isolation tenant prouvée · provenance conservée · autorité de hash unique · zéro LLM · zéro planner · zéro exécution ·
zéro AgentRun · zéro tool execution · zéro boucle récursive · tests verts · live proof réel (21/21, deltas 0) ·
régression verte · invariants conformes.

Doctrine : **PROPOSED ≠ ACCEPTED · ACCEPTED ≠ REASONED · REASONED ≠ AUTHORIZED · AUTHORIZED ≠ EXECUTED ·
EXECUTED ≠ VERIFIED · VERIFIED ≠ AUTONOMOUS**.

## 30. Next foundation · STOP

`NEXT_FOUNDATION = FOUNDATION-90` — **NON ENGAGÉE**. La chaîne s'arrête exactement ici :
`F87 ContinuationProposal → F88 Accepted CognitiveObjective → F89 ReasoningRequest → STOP`.
Aucun appel planner, aucun appel LLM, aucune exécution, aucune boucle, aucun retry/replan/self-healing, aucun multi-agent.
