# FOUNDATION-87 — OUTCOME → CONTINUATION PROPOSAL BOUNDARY

Workspace : `C:\Users\jerem\Desktop\OS2`
Statut : **COMPLETE** — Verdict **A** — STOP **TRUE** — FOUNDATION-88 **NOT STARTED**

---

## 1. Mission

Établir la plus petite frontière **gouvernée de PROPOSITION** permettant à une couche
supérieure de KelyOS d'obtenir une **proposition de continuation** dérivée d'un
`ExecutionOutcome` F85 déjà fermé et vérifié (consommé via F86), **sans** accepter
automatiquement un objectif, **sans** autoriser une exécution, **sans** planifier, **sans**
appeler un LLM, et **sans** déclencher une boucle autonome.

## 2. Question architecturale

> Under what conditions may a verified `ExecutionOutcome` yield a continuation / next-objective
> **PROPOSAL** without automatically accepting that objective, authorizing an execution, or
> triggering a new runtime?

Réponse : **seulement** lorsque (a) l'outcome existe, est authentifié, tenant-scopé et passe le
validateur existant ; (b) son statut est `VERIFIED_SUCCESS` (le niveau de preuve de la source
n'est **jamais** élevé) ; et (c) une **intention explicite fournie par l'appelant** existe. Alors
uniquement, F87 formalise cette intention comme une proposition `PROPOSED`, jamais acceptée,
jamais exécutoire, jamais autorisante. Sinon : `NO_CONTINUATION`.

## 3. État avant F87

Chaîne prouvée jusqu'à F86 : `… → ExecutionOutcome → consumption/projection → STOP`.
`ExecutionOutcome` était consommé en une projection dérivée (F86), mais **aucune** frontière ne
transformait un outcome en proposition de continuation. C'est le `???` après F86.

## 4. Inspection F85

`ExecutionOutcome`, `validateExecutionOutcome` (intégration + plancher sémantique + identité
hash/id), `closeVerifiedExecutionOutcome`, persistance verticale-as-run (`runs.create` +
`updateRun{result}`), `VERIFIED_SUCCESS` / `NOT_VERIFIED`, hashes/identités canoniques. **Réutilisés, non re-implementés.**

## 5. Inspection F86

`consumeVerifiedExecutionOutcome(deps, {outcomeId, principal, traceId})` → projection dérivée
`ExecutionOutcomeProjection` (`{outcomeId, agentRunId, state, verified, summary, integrity{outcomeHash, objectiveHash,…}, provenance{notASourceOfTruth,derived,…}}`), **read-only, ne persiste rien, ZERO exécution/LLM**. F87 **compose** cette frontière (ne la redécris pas).

## 6. Inspection objectif

`CognitiveObjective`, `CognitiveObjectiveProposal` (F76/F77), `acceptObjectiveProposal`,
`buildCognitiveObjective`, `proposeCognitiveObjective`. Découverte : `CognitiveObjectiveProposal`
est **explicitement un brouillon d'OBJECTIF** destiné à l'acceptation F76. Le réutiliser pour une
continuation **confondrait** proposition et objectif et risquerait de franchir F76 → **rejeté**.

## 7. Autorités existantes

Lecture tenant (`findRun`), intégrité (`validateExecutionOutcome`), consommation (`F86`).
Aucune autorité de continuation existante.

## 8. Décision `EXISTING_CONTINUATION_AUTHORITY`

**NO**. Aucune représentation n'exprime un seam outcome→continuation non-objectif et non-acceptant.
Classification §4 : consommation = EXISTS/REUSABLE ; intégrité = EXISTS/REUSABLE ;
`CognitiveObjectiveProposal` = **EXISTS/INSUFFICIENT** (objectif-shapé, lié à F76) ; seam de
continuation = **ABSENT**.

## 9. Décision `NEW_CONTRACT`

**0**. La source de vérité reste l'`ExecutionOutcome` F85. F87 est une frontière de **dérivation
locale au service**, non persistée, précédent : F84 `AuthorizedExecutionResult`, F85
`ExecutionClosureResult`, F86 `ExecutionOutcomeProjection`. Aucun fichier/export ajouté à
`packages/contracts` (assertion du guard).

## 10. Contrat retenu

`ContinuationProposal` (interface **locale au service**, non un contrat de domaine) :
`{representation:'CONTINUATION_PROPOSAL', proposalId (dérivé), tenantId, sourceOutcomeId, sourceAgentRunId, sourceState, proofLevel, proposalState:'PROPOSED', accepted:false, executable:false, authorizing:false, proposedSubject, proposedReason, policyReason, integrity{sourceOutcomeHash, objectiveHash}, provenance{notAccepted, notASourceOfTruth, noLlmUsed, noPlannerUsed, noNewObjective, …}}`.

## 11. Frontière

`proposeContinuationFromOutcome(deps: OutcomeConsumptionDeps, { outcomeId, principal, traceId, intent? })`.

## 12. Règles déterministes

1. Consommer via F86 (auth + lecture tenant + validation). Non-admis → `NO_CONTINUATION` fail-closed (erreurs propagées).
2. `state !== VERIFIED_SUCCESS` (ou non vérifié) → `NO_CONTINUATION` (`SOURCE_NOT_VERIFIED_SUCCESS`).
3. Aucune intention explicite → `NO_CONTINUATION` (`NO_CONTINUATION_INTENT`) — F87 **n'invente jamais** de continuation.
4. Sinon → `PROPOSED_CONTINUATION`, dérivée, non acceptée.
Mêmes entrées → proposition byte-identique (aucun champ horloge/trace dans la proposition).

## 13. Plancher sémantique

Une proposition **n'élève jamais** le niveau de preuve : `proofLevel` est porté à l'identique depuis
la source ; une proposition n'est envisagée **que** depuis `VERIFIED_SUCCESS` ; `NOT_VERIFIED` →
`NO_CONTINUATION` (jamais « exécuté avec succès »).

## 14. Isolation tenant

Same tenant + intention → `PROPOSED_CONTINUATION`. Foreign tenant → `OUTCOME_NOT_FOUND` (lecture
tenant-scopée via F86). Principal manquant → `AUTH_REQUIRED`. Prouvé en unit, intégration et Neon réel.

## 15. Intégrité

Fail-closed via `validateExecutionOutcome` (réutilisé par F86). Outcome falsifié (hash périmé) →
`OUTCOME_INTEGRITY_FAILED`, proposition `null`. L'outcome source reste valide après proposition.

## 16. Hash

**Aucune** nouvelle autorité de hash. `proposalId = continuation_<outcomeId-canonical>` — dérivation
déterministe de l'identité déjà addressée par contenu. Aucun `createHash`/`hashContent`.

## 17. Persistance

F87 **ne persiste rien**. La proposition est reconstruisible depuis l'outcome source (prouvé par
reconstruction fresh-process identique). NEW_TABLES/STORES/MIGRATIONS = 0.

## 18. Zero-LLM

Aucun appel gateway/Ollama/model. `llmCalls:0`. Logique purement déterministe.

## 19. Zero-planner

Aucun appel `planFromReasoningInput`/`proposeCognitivePlan`/`runCognitiveAgent`. `plannerCalls:0`.

## 20. Zero-exécution

Aucun `runAgent`/`ToolExecutor`/`executeAuthorizedExecution`. `executionCalls/agentRuns/toolExecutions:0`.

## 21. Tests

Unit `foundation-87-continuation-proposal.test.mjs` **10/10** (A happy PROPOSED ; B NO_CONTINUATION
sans intention ; C NOT_VERIFIED jamais élevé ; D falsification ; E foreign tenant ; F principal
manquant ; G rejeu déterministe ; H/I/J zéro exécution/planner/LLM ; K aucune acceptation ; §18 dérivation
d'identité).

## 22. Intégration

`tests/integration/...` **5/5** (Ollama réel, `modelAvailable=true`) : Suite 1 chaîne F81→F85→F86→F87
avec deltas runs/executions/events/gateway **0** + aucune objective acceptée ; Suite 2 chaîne LLM réelle.

## 23. Base / durabilité

`tests/database/foundation-87-durable-continuation-proposal.test.mjs` **2/2** (Neon réel) : process A
propose → redémarrage → reload SQL → process B produit une **proposition identique**, deltas 0 ;
D2 refus foreign tenant.

## 24. Live proof

`logs/p87_live_proof.json` (Neon réel) : `verdict_inputs_all_true=true` (18 entrées),
`measured_delta_across_propose = {runs:0, agentRuns:0, outcomes:0, toolExec:0, llm:0}`.

## 25. Invariants

Tous `NEW_*=0`. `PROOF/HASH/SOURCE_OF_TRUTH` avant/après = [1,1]. Deltas mesurés : exécution, AgentRun,
tool, LLM, planner, outcome = **0**.

## 26. Guards

Nouveau guard séquentiel **14av** (le dernier était 14au, confirmé). Architecture **48/48**. Interdit :
accept d'objectif / construction d'objectif / planner / LLM / gateway / runAgent / executor /
autorisation / re-validation / re-hash / re-fermeture / boucle autonome / 2ᵉ autorité de hash / 2ᵉ
source de vérité / persistance / nouveau contrat de domaine.

## 27. Limitations

Aucune route HTTP/surface réseau (délibéré). F87 ne génère jamais l'intention : il ne fait que
formaliser une considération **explicitement fournie** comme proposition non acceptée ; une frontière
d'acceptation future et explicite est requise pour agir dessus.

## 28. Audit git / surface de changement

`git rev-parse` → **exit 128**, le workspace n'est **pas** un dépôt. **GIT_AUDIT = BLOCKED** (non
converti en PASS, aucun dépôt créé). Substitut filesystem : fichiers NEW/BUILD/EDIT listés dans le
JSON. **Aucun fichier F85/F86 modifié.**

## 29. Verdict

**A** — F87 est déterministe, source F85 valide, consommation F86 réelle, proposition prouvée,
aucune auto-acceptation / planner / LLM / AgentRun / exécution / tool, isolation tenant et échec
failli-fermé prouvés, plancher sémantique préservé, tests verts, live proof réel, régression verte,
invariants conformes, aucune fausse preuve.

## 30. Prochaine foundation

`NEXT_FOUNDATION = FOUNDATION-88` — **NOT STARTED**.

## 31. STOP

```text
ExecutionOutcome → ContinuationProposal → STOP   (PROPOSED ≠ ACCEPTED)
```

La chaîne `Proposed → Accepted → Plan → Authorization → Execution` appartient aux foundations
futures. F87 établit **uniquement** la frontière de proposition. **STOP = TRUE.**
