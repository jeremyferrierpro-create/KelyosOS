# FOUNDATION-88 — CONTINUATION PROPOSAL ACCEPTANCE BOUNDARY — REPORT

Statut : **COMPLETE** · Verdict : **A** · STOP honoré (FOUNDATION-89 NON ENGAGÉE)

Date : 2026-10-08 · Dépôt : `C:\Users\jerem\Desktop\OS2` · Rôle : Architecte Senior / Tech Lead

---

## 1. Mission

Établir la plus petite frontière gouvernée permettant à une `ContinuationProposal` F87
explicitement produite d'être `REJECTED` ou `ACCEPTED` et, dans le seul cas `ACCEPTED`, de
produire un `CognitiveObjective` accepté **réutilisant les autorités F74/F76 existantes**.

Chaîne F88 (§2) : `F87 ContinuationProposal → F88 Acceptance Boundary → REJECTED | ACCEPTED
CognitiveObjective → STOP`. F88 n'effectue : aucune planification, aucune autorisation
d'exécution, aucune exécution, aucun appel LLM, aucune création d'AgentRun, aucun outil,
aucune boucle.

## 2. Question architecturale

> Quelles conditions sont nécessaires et suffisantes pour qu'une `ContinuationProposal` F87
> puisse être acceptée comme un nouveau `CognitiveObjective` **sans créer une seconde autorité
> d'acceptation d'objectif** ?

**Réponse** : il faut (a) une décision d'acceptation **explicite** de l'appelant (validité ≠
acceptation), (b) la ré-vérification de l'intégrité de l'outcome source via la seam F86
existante, (c) un **brouillon d'objectif structuré** fourni au moment de l'acceptation (la
proposition seule ne porte pas d'objectif gouverné complet), et (d) le routage de ce brouillon
par l'**autorité canonique F76** (`proposeCognitiveObjective` + `acceptObjectiveProposal`) qui
produit l'`CognitiveObjective` F74. Aucune seconde autorité n'est nécessaire.

## 3. État F87 (inspection)

`services/api/src/continuation-proposal.ts` émet une `ContinuationProposal` DERIVÉE, NON
persistée, marquée `proposalState:'PROPOSED'`, `accepted:false`, `executable:false`,
`authorizing:false`, `provenance.notAccepted/notASourceOfTruth:true`, `integrity.sourceOutcomeHash`
réutilisant le hash de l'outcome F85. Elle ne porte qu'un `proposedSubject` (libellé d'intention),
**pas** taskType/slots/scopeIsExhaustive.

## 4. Inspection F76 (autorité d'acceptation)

- `proposeCognitiveObjective(draft, provenance)` (`packages/contracts/src/cognitive.ts:2742`) :
  enveloppe un brouillon en `CognitiveObjectiveProposal` (source forcée `PROPOSAL`), tenant-bound,
  hashé via `hashContent`.
- `acceptObjectiveProposal(proposal, expectedTenantId)` (l.2765) : **LA** frontière d'acceptation
  d'une proposition → `CognitiveObjectiveAcquisition` `status:'ACCEPTED'|'INVALID'`, `origin:'PROPOSED'`,
  objectif canonique F74 validé par `normalizeCognitiveObjective`→`buildCognitiveObjective`+`validateCognitiveObjective`.
- `validateCognitiveObjectiveAcquisition` (l.2799) : validator fail-closed de l'acceptation.

## 5. Inspection F74 / F75

- F74 : `CognitiveObjective{tenantId,taskType,subject,slots[],scopeIsExhaustive,objectiveId}` ;
  `buildCognitiveObjective` normalise (trim, slots triés/uniq) et lie `objectiveId =
  objective_<computeObjectiveHash(core)>` (un seul `hashContent`). `validateCognitiveObjective` fail-closed.
- F75 : `CognitiveObjectiveProvenance{actorId,tenantId,contextTraceId,source,sourceRef,conversationId,turnId}` ;
  `acquireCognitiveObjective` (l.2576) produit un objectif ACCEPTED depuis une source structurée
  explicite/derivée ; **le texte libre ne devient jamais un objectif**.

## 6. Existing authority discovery

`EXISTING_OBJECTIVE_ACCEPTANCE_AUTHORITY = YES` — F76 (`acceptObjectiveProposal`) est l'autorité
canonique d'acceptation d'une PROPOSITION. `NEW_AUTHORITY = 0`. Interdits respectés : aucun
`ContinuationAcceptanceAuthority` / `ContinuationGovernor` / `ObjectiveAcceptanceGovernor` /
`SecondObjectiveAcceptance` créé.

## 7. Décision de réutilisation

F88 est un **mince compositeur** : `acceptContinuationProposal(deps, params)` —
(1) exige `decision === 'ACCEPT'` ; (2) auth/tenant depuis le principal ; (3) validation de forme
de la `ContinuationProposal` ; (4) **ré-vérification de l'outcome source via F86**
(`consumeVerifiedExecutionOutcome`) + cohérence de hash ; (5) plancher sémantique
(`sourceState==='VERIFIED_SUCCESS'` & `proofLevel==='VERIFIED'`) ; (6) adaptation du brouillon
fourni en `CognitiveObjectiveProposal` via **`proposeCognitiveObjective`** ; (7) acceptation via
**`acceptObjectiveProposal`** (F76) ; (8) revérification F74. `NEW_CONTRACT = 0` (DTO de service,
la `CognitiveObjectiveProposal`/`CognitiveObjective` sont des contrats F76/F74 EXISTANTS).

## 8. Nouvelle contract éventuelle

Aucune. Aucun fichier de domaine ajouté à `packages/contracts` ; le barrel n'exporte aucune
autorité F88 (guard 14aw). La surface est `services/api/src/continuation-acceptance.ts` uniquement.

## 9. Acceptance decision (PROPOSAL VALIDITY ≠ ACCEPTANCE DECISION)

La validité d'une proposition ne l'accepte pas : `decision !== 'ACCEPT'` ⇒ `REJECTED`
(`NO_EXPLICIT_ACCEPTANCE`). Aucune auto-acceptation. Une décision `REJECT` explicite ⇒ `REJECTED`.
Le dénouement observable est `ACCEPTED` | `REJECTED`.

## 10. Validation (12 conditions §8, fail-closed)

Existence de la proposition · principal authentifié · tenant depuis le principal · proposition au
tenant · forme F87 valide · outcome source intègre (F86) · hash source cohérent avec la proposition ·
proposition réellement `PROPOSED` · intention de continuation présente (`proposedSubject`) · aucune
donnée falsifiée (tamper ⇒ refus) · objectif conforme aux invariants F74 · acceptation par F76.
Toute condition manquante ⇒ `REJECTED` + `errors`.

## 11. Provenance

Réutilisation du champ F76 `CognitiveObjectiveProvenance` EXISTANT : `source` normalisé en
`PROPOSAL` par F76, `sourceRef = proposal.proposalId` (traçable vers l'outcome F85 via
l'identité dérivée), `conversationId/turnId = null`, `actorId/tenantId` depuis le principal,
`contextTraceId = traceId`. Aucun nouveau système de provenance (§11 respecté).

## 12. Identity / hash

Aucune nouvelle autorité de hash. `objectiveId` produit par F74 via F76 ; `outcomeHash` réutilisé
via F86. Le module n'appelle **ni** `createHash` **ni** `hashContent` (scan + guard 14aw).

## 13. Tenant isolation

`principal.tenantId` = seule source. Matrice prouvée (unit + intégration + DB) : même tenant ⇒
admissible ; autre tenant ⇒ `TENANT_MISMATCH` (REJECTED, aucun objectif) ; principal absent ⇒
`AUTH_REQUIRED` ; mismatch outcome/proposition ⇒ refus via F86 (`OUTCOME_NOT_FOUND`).

## 14. Source outcome integrity

F88 réutilise `consumeVerifiedExecutionOutcome` (donc `validateExecutionOutcome` + lecture
tenant-scopée). Un outcome falsifié (contenu changé, hash périmé) ⇒ `SOURCE_INTEGRITY_FAILED` ⇒
`REJECTED`, **jamais** un objectif accepté. Cohérence hash proposition/source ⇒ `SOURCE_HASH_MISMATCH`.

## 15. Persistence

F76 n'offre AUCUNE persistance d'objectif (F74/F75/F76 purs ; tables : runs/approvals/tool_executions/
knowledge…, aucune table d'objectif). F88 persiste RIEN : `NEW_TABLES = NEW_STORES = NEW_MIGRATIONS = 0`.
La durabilité est prouvée par **reconstruction déterministe** (§24).

## 16. Zero-LLM

`LLM_CALL_DELTA = 0` mesuré sur Neon réel (gateway.calls plat avant/après acceptation, process
frais inclus). Aucun Ollama/gateway/planner/agent LLM dans le module.

## 17. Zero-Planner

`PLANNER_CALL_DELTA = 0`. F88 produit uniquement un `CognitiveObjective` ; jamais
`ReasoningRequest`/`PlanProposal`/`ExecutionCandidate`/`ExecutionAuthorization`.

## 18. Zero-Execution

`EXECUTION_DELTA = 0`, `AGENT_RUN_DELTA = 0`, `TOOL_EXECUTION_DELTA = 0`, `APPROVAL_DELTA = 0`
mesurés. Aucun `runAgent`/`runOrchestration`/ToolExecutor/ExecutionAuthorization/AgentRun.

## 19. No loop

La chaîne s'ARRÊTE à l'objectif accepté. Aucun re-routage automatique vers F78→F84, aucune
récursion/retry/replan/self-heal, aucune boucle. Guard 14aw + preuve : runs delta 0 après acceptation.

## 20. Tests (§22 A–L) — `tests/unit/foundation-88-continuation-acceptance.test.mjs` : **11/11**

A ACCEPT→objectif gouverné (F76 origin PROPOSED, provenance sourceRef=proposalId, F74 valide) ·
B sans acceptation→REJECTED · C forme invalide→REJECTED · D outcome tamper→`SOURCE_INTEGRITY_FAILED` ·
E autre tenant→`TENANT_MISMATCH` · F principal absent→`AUTH_REQUIRED` · G `NOT_VERIFIED`→
`SOURCE_NOT_VERIFIED_SUCCESS` (jamais élevé) · H replay déterministe→objectif identique, aucun écrit ·
I/J/K compteurs planner/exécution/LLM à 0 (agrégat) · brouillon manquant→`OBJECTIVE_DRAFT_REQUIRED` ·
L aucune boucle (runs/gateway plats).

## 21. Intégration (§23) — `tests/integration/foundation-88-continuation-acceptance.test.mjs`

Suite 1 (réelles autorités + runtime réel, déterministe) **6/6** : chaîne F81→F83→F84→F85→F86→F87→
**F88 ACCEPT→CognitiveObjective**, deltas runs/executions/events/approvals/gateway = 0 ; REJECT, autre
tenant/absent, tamper, double-accept idempotent, source-of-truth intact. Suite 2 (Ollama réel
qwen3:1.7b) : `modelAvailable=true` ; la chaîne réelle complète vers l'acceptation a passé **25/25**
lors de la régression groupée F84→F88 (la Suite 2 est intermittente : si le planner ne produit pas une
proposition admissible, le test **skip honnêtement** — jamais forcé en PASS).

## 22. Base de données (§24) — `tests/database/foundation-88-durable-continuation-acceptance.test.mjs` : **2/2** (Neon réel)

D1 : process A chaîne réelle→F88 ACCEPT→objectif ; redémarrage ; relecture SQL-only de l'outcome ;
re-propose→re-accept en process FRAIS → **objectif canonique identique** (`objectiveId` + `deepEqual`) ;
deltas runs/executions/approvals/gateway = 0 ; l'outcome physique reste `EXECUTION_OUTCOME` dans `runs`.
D2 : principal étranger refusé, aucun objectif, zéro delta.

## 23. Live proof (§28) — `logs/p88_live_proof.json` (backend Neon réel)

`verdict_inputs_all_true = true` (18 entrées) ; delta mesuré à travers l'acceptation :
`{runs:0, agentRuns:0, outcomes:0, toolExec:0, approvals:0, llm:0}` ; `F76_CANONICAL`
(acquisition status ACCEPTED, origin PROPOSED, f76Canonical, noNewObjectiveAuthority) ;
`NO_OBJECTIVE_ON_REJECT` ; `INTEGRITY_VERIFIED` (tamper refusé) ; `TENANT_ISOLATED` ;
`DURABILITY_RECONSTRUCTION` (objectif frais identique) ; `NOT_SECOND_SOURCE_OF_TRUTH`. EXIT=0.

## 24. Guards (§25) — `tests/unit/architecture.test.mjs` : **49/49**

Nouveau **14aw** (F88), séquentiel après 14av (le plus élevé identifié). Il interdit/atteste :
aucun planner/runAgent/executor/gateway ; réutilisation `proposeCognitiveObjective`+`acceptObjectiveProposal`
+ `consumeVerifiedExecutionOutcome` ; aucune 2ᵉ autorité (classes interdites) ; aucune 2ᵉ autorité de
hash/validation/preuve (`createHash`/`hashContent`/`validateExecutionOutcome` absents) ; acceptation
explicite obligatoire (`params.decision !== 'ACCEPT'`) ; plancher sémantique ; tenant depuis le principal ;
`SOURCE_INTEGRITY_FAILED`/`SOURCE_HASH_MISMATCH` ; validators F74/F76 réutilisés ; aucune boucle ;
aucune persistance ; deps réduits à `OutcomeConsumptionDeps` ; compteurs du résultat à 0 ;
`notASourceOfTruth`/`noNewObjectiveAuthority`/`f76Canonical` ; `NEW_CONTRACTS=0` (aucun fichier F88 dans
`packages/contracts`, aucun export barrel F88). Tous les guards antérieurs restent verts.

## 25. Invariants (§26)

`NEW_CONTRACTS=0 · NEW_TABLES=0 · NEW_STORES=0 · NEW_MIGRATIONS=0 · NEW_AUTHORITIES=0 ·
NEW_PROOF_AUTHORITIES=0 · NEW_HASH_AUTHORITIES=0 · NEW_GOVERNORS=0 · NEW_PLANNERS=0 ·
NEW_LLM_PATHS=0 · NEW_EXECUTION_DOORS=0 · NEW_AGENT_RUNTIMES=0 · NEW_AGENT_RUNS=0 ·
NEW_TOOL_EXECUTORS=0 · NEW_AUTONOMOUS_LOOPS=0 · NEW_BUSINESS_CAPABILITIES=0`. Autorités
existantes inchangées : F76 (acceptation) = 1, F74 (objectif/hash) = 1, F85 (outcome/preuve) = 1, F86
(consommation) = 1.

## 26. Régression (§27)

`tsc -b` **EXIT=0** · architecture **49/49** · F88 unit **11/11** · F88 intégration (Suite 1 6/6 +
Suite 2 réel) · F88 DB **2/2** (Neon) · intégration F84→F88 **25/25** (Ollama réel dispo) · DB F84→F88
**10/10** (Neon) · suite unitaire complète **1501 tests / 1498 pass / 0 fail / 3 skipped** (les 3 skips
sont préexistants) · scans secret/raw-hash/network-LLM/execution-door sur le module : **aucun** (les 3
correspondances sont des lignes de commentaire JSDoc, neutralisées par le `strip` du guard). Aucun
SKIP/BLOCKED/UNAVAILABLE converti en PASS.

## 27. Limitations (documentées, §6)

- **Limitation structurelle** : une `ContinuationProposal` F87 ne porte qu'un `proposedSubject`, non un
  objectif gouverné complet. F88 ne **force** pas le type F87 dans F76 : l'acceptation EXIGE que
  l'appelant fournisse un **brouillon d'objectif structuré** (`taskType/subject/slots/scopeIsExhaustive`).
  Sans lui ⇒ `OBJECTIVE_DRAFT_REQUIRED` (fail-closed), conformément à la doctrine F75 (le texte libre
  ne devient jamais un objectif).
- F76 n'offrant aucune persistance d'objectif, F88 n'en introduit pas ; la « durabilité » est la
  **reconstruction déterministe** (identité `objectiveId` adressée par contenu).
- `CognitiveObjectiveProposal` est l'objet intermédiaire F76 naturel ; sa provenance est normalisée en
  `source:'PROPOSAL'` par F76 (le lien de continuation est porté par `sourceRef = proposalId`).
- La Suite 2 d'intégration (LLM réel) est **intermittente** : elle skip honnêtement si le planner ne
  produit pas une proposition admissible (jamais comptée comme PASS).

## 28. Git / change-surface audit (§30)

`git rev-parse` **ÉCHEC (exit 128 — le workspace n'est PAS un dépôt)** ⇒ **GIT_AUDIT = BLOCKED**
(jamais converti en PASS ; aucun dépôt créé). Substitut honnête (filesystem) — fichiers créés :
`services/api/src/continuation-acceptance.ts`, `tests/unit/foundation-88-continuation-acceptance.test.mjs`,
`tests/integration/foundation-88-continuation-acceptance.test.mjs`,
`tests/database/foundation-88-durable-continuation-acceptance.test.mjs`, `_scratch_f88_probe.mjs`,
`logs/p88_live_proof.json`, ce rapport + JSON. Fichier modifié : `tests/unit/architecture.test.mjs`
(+ guard 14aw). **Aucun fichier F74/F76/F85/F86/F87 modifié.**

## 29. Verdict

**A** — proposition F87 réelle ; acceptation explicite ; F76 reste l'autorité canonique ;
`CognitiveObjective` valide (F74) ; isolation tenant prouvée ; intégrité prouvée ; provenance conservée ;
autorité de hash unique ; ZÉRO LLM / planner / exécution / AgentRun / tool / boucle ; persistance
inexistante documentée + reconstruction déterministe prouvée ; tests verts ; live proof réel (18/18) ;
régression verte ; aucun faux proof.

## 30. Next foundation

`NEXT_FOUNDATION = FOUNDATION-89 (NOT STARTED)`.

## 31. Doctrine finale

```
F85 ExecutionOutcome → F86 Consumption → F87 ContinuationProposal → F88 Acceptance
  → Accepted CognitiveObjective → STOP
```
Jamais : Accepted CognitiveObjective → planner automatique → autorisation automatique →
exécution automatique.

`PROPOSED ≠ ACCEPTED · ACCEPTED ≠ AUTHORIZED · AUTHORIZED ≠ EXECUTED · EXECUTED ≠ VERIFIED ·
VERIFIED ≠ AUTONOMOUS`

**STOP.** FOUNDATION-89 n'est PAS engagée. Aucune boucle autonome, aucun planner automatique, aucun
runtime automatique, aucun retry/replan/self-healing, aucun multi-agent.
