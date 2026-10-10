# FOUNDATION-107 — RÉSULTAT D'EXÉCUTION → CLÔTURE EXPLICITE DE F85 → EXÉCUTIONOUTCOME OU REFUS → STOP

**Espace de travail :** `C:\Users\jerem\Desktop\OS2` · **Projet :** KelyOS vNext
**Frontière auditée :** `Execution result (F84) → explicit F85 invocation → ExecutionOutcome or safe refusal → STOP`
**Verdict :** COMPLETE (note A) · **Décision :** REUSE (CAS 1) · **Arrêt :** oui · **F86 engagée :** NON · **Continuation engagée :** NON

---

## 1. Objectif exact

Vérifier qu'un résultat d'exécution produit par F84 (un `AgentRun` **terminal**, **vérifié**, porteur d'une
`ExecutionProof`) peut être soumis **explicitement** à l'autorité de clôture F85, que F85 vérifie correctement les
éléments nécessaires à la clôture, que son résultat reste **strictement distinct** d'une projection F86 et d'une
continuation F87–F89, et que **F86/continuation ne sont jamais engagés**. La phase s'arrête **immédiatement après le
résultat de clôture F85 ou son refus sûr**.

Les rapports FOUNDATION-85/96/106 sont traités comme **contexte de référence à revérifier**, non comme preuve de la
frontière F84→F85 : l'état réel du dépôt a été inspecté avant toute conclusion.

## 2. Frontière stricte

- **Autorisé :** inspection des contrats et implémentations F84/F85 ; des tests unitaires/intégration et gardes
  d'architecture existants ; des contrats de preuve/vérification utilisés par F85 ; des identifiants d'exécution et
  des relations tenant/run/provenance ; ajout des seuls tests réellement manquants ; correction minimale d'une
  non-conformité démontrée ; preuve runtime bornée à F84→F85 ; documentation du résultat et des limites.
- **Interdit :** implémenter ou invoquer F86 ; appeler `projectExecutionOutcome` (sauf inspection statique — ce n'est
  de toute façon **pas** F86, c'est le producteur interne de F85, que je n'ai **pas** appelé) ; appeler F87/F88/F89 ;
  proposer/accepter une continuation ; nouvelle autorité de clôture ; nouvelle route HTTP ; changement de modèle/
  fournisseur/gateway ; élargir vers F108 ; corriger les 5 échecs Ollama hérités.

**Aucune de ces interdictions n'a été franchie** (voir §9, §11, §13).

## 3. État initial constaté

- Dépôt vérifié **en réel** : `tsc -b` = exit 0 ; 62 gardes architecturales, dernier id `14bj`, prochain id libre
  `14bk` ; Git = 0 commit, 0 fichier suivi, 44 entrées non suivies → `BLOCKED`. Ollama injoignable sur `:11434`
  (`Test-NetConnection` = False).
- Cinq échecs d'intégration hérités liés à l'indisponibilité d'Ollama (`boot.test.mjs` ×1, `foundation-45-ai.test.mjs`
  ×4), vérifiés comme hérités (§10).
- Baseline frontière : F84 + F85 + F96 unit + architecture = **109/109** ; F84 + F85 + F96 intégration =
  **11 pass / 0 fail / 3 skip** (les 3 skips sont les suites R1 Ollama réelles).

## 4. Fichiers réellement inspectés

- `services/api/src/execution-outcome-boundary.ts` (267 l.) — **couture F85** `closeVerifiedExecutionOutcome` (L140),
  `ClosureParams` (L63), `ExecutionClosureResult` (L76), `halt()` (L102), échelle fail-closed (L146-212), composition
  `projectExecutionOutcome` (L221), validation (L235), persistance vertical-as-run (L241-247), `isTerminal` (L264).
- `packages/contracts/src/execution-outcome.ts` (241 l.) — contrat `ExecutionOutcome` (f85.1, L66),
  `EXECUTION_OUTCOME_STATES = [VERIFIED_SUCCESS, NOT_VERIFIED]` (L49), `validateExecutionOutcome` (L153, plancher
  sémantique L174), `projectExecutionOutcome` (L197, règle sémantique L213), identité `compute/deriveExecutionOutcomeId`
  (L138/143, réutilise `hashContent`).
- `services/api/src/authorized-execution-boundary.ts` (F84, 330 l.) — le résultat d'entrée consommé (run +
  `executionProof` + `verification`), relu pour confirmer le lien.
- `packages/contracts/src/agent.ts` (L307-332) `AgentRun` ; `packages/contracts/src/index.ts` (L235-259) `ExecutionProof`.
- `services/api/src/outcome-consumption.ts` — `consumeVerifiedExecutionOutcome` (**F86**, avale, garde 14bf) : module
  **séparé**, jamais importé ni appelé par F85 ni par cette phase.
- `tests/unit/foundation-85-execution-outcome.test.mjs` (341 l., F85-A..L + §13),
  `tests/unit/foundation-96-execution-outcome-closure-boundary.test.mjs` (259 l., A-P sur une **vraie** chaîne
  F82→F83-GATE→F84→F85), `tests/integration/foundation-85-*.test.mjs` (244 l.),
  `tests/integration/foundation-96-*.test.mjs` (263 l.), `tests/database/foundation-85-durable-execution-outcome.test.mjs` (174 l.).
- Gardes `14at` (internals F85, L1672) et `14be` (lien de frontière F84→F85, L2430) dans `tests/unit/architecture.test.mjs`.
- Vérification par recherche des **relations d'appel effectives** : `closeVerifiedExecutionOutcome` n'est défini **que**
  dans `execution-outcome-boundary.ts` (garde 14be L2471) ; **aucun** module de production ne l'auto-invoque (L2498) ;
  aucune route HTTP ne l'atteint (L2491) ; F84 ne l'appelle **jamais** (L2489) ; F85 n'importe **ni** le consumer F86
  **ni** la continuation F87-F89 (L2450).

## 5. Autorité canonique identifiée

- **Couture de clôture F85 :** `closeVerifiedExecutionOutcome(deps, {agentRunId, principal, traceId, authorization?,
  candidate?, acceptedPlan?, now?})` — **seule** autorité de clôture. Échelle fail-closed (tout avant composition) :
  `AUTH_REQUIRED` → `AGENT_RUN_ID_MISSING` → `AGENT_RUN_NOT_FOUND` → `NOT_AN_AGENT_RUN` → `TENANT_MISMATCH` →
  `ACTOR_MISMATCH` → (révisions de liant optionnel) `BINDING_NOT_AN_AUTHORIZATION` / `BINDING_AUTHORIZATION_TAMPERED` /
  `NOT_AUTHORIZED` / `BINDING_AUTHORIZATION_CANDIDATE_MISMATCH` / `BINDING_NOT_A_CANDIDATE` / `BINDING_CANDIDATE_TAMPERED` /
  `BINDING_CANDIDATE_TENANT_MISMATCH` / `BINDING_NOT_AN_ACCEPTED_PLAN` / `BINDING_PLAN_TAMPERED` / `BINDING_PLAN_MISMATCH`
  → `RUN_NOT_CLOSED` → `VERIFICATION_MISSING` → `PROOF_MISSING` → `PROOF_TENANT_MISMATCH` → `VERIFICATION_TENANT_FAILED`
  → puis **composition** (`projectExecutionOutcome`) + **validation** (`validateExecutionOutcome`) + persistance.
- **Lien exact run↔résultat :** le run F84 est consommé **par id** via `store.findRun(tenantId, agentRunId)` ;
  l'`ExecutionOutcome` porte `agentRunId = run.agentRunId` et `proofRunId = proof.runId` (garde 14be L2440/L2445) — une
  **référence**, jamais un doublon d'`AgentRun` (§5).
- **Réassurance tenant :** le tenant et l'acteur font foi **uniquement** depuis le principal authentifié ; le `tenantId`
  du run et celui de la preuve doivent correspondre ; défense en profondeur sur `findRun` déjà scopé tenant.
- **Admissibilité à la clôture :** run **terminal** (`SUCCEEDED`/`FAILED`/`BLOCKED`/`CANCELLED`) portant **et** une
  vérification **et** une preuve existantes.
- **Sémantique des refus (trois modes DISJOINTS) :** un résultat **non vérifié** ou un échec **établi** → **clôture**
  `NOT_VERIFIED` (`admitted=true`, `state=NOT_VERIFIED`) ; une **preuve/vérification absente** ou un run **non
  terminal** → **HALT** fail-closed (`admitted=false`, `outcome=null`) ; le succès sémantique exige
  `verified && finalized && statusCompleted && allStepsCompleted` (règle §151 confirmée en L213, **non modifiée**).
- **Résultat `ExecutionClosureResult` :** `{ok, admitted, outcomeId, state, verified, outcome|null, newAgentRuns:0,
  executionCalls:0, errors[]}` — DTO de service surfacing l'`ExecutionOutcome` **inerte**, jamais une projection F86.

## 6. Invariants F85 vérifiés (ÉTAPE C)

Tous les invariants §C sont **PROVEN** (implémentation + tests + gardes). Relevés clés :
- appel F85 **explicite**, jamais déclenchée par F84 (garde 14be L2489 ; F106 a confirmé que le résultat F84 n'expose
  aucun champ `outcome`) ;
- le résultat clôturé référence le run exact + sa preuve (F96-A, F107-1) ;
- tenant vérifié par le **contexte de confiance**, non accepté aveuglément (F85-D/E, F96-I) ;
- run inexistant / étranger / incohérent / non terminal → refus (F85-E3/E5, F96-I) ;
- **absence de preuve ≠ preuve non vérifiée** (PROOF_MISSING halt vs NOT_VERIFIED closure ; F96-E vs F96-C) ;
- **absence de vérification ≠ échec d'exécution** (VERIFICATION_MISSING halt vs NOT_VERIFIED ; F96-J vs F96-D) ;
- statut terminé seul **ne suffit pas** (`RUN_NOT_CLOSED` + les quatre drapeaux) ;
- résultat partiel/incomplet/contradictoire **jamais promu** succès vérifié (validateExecutionOutcome L174 ; F85-B, F96-C) ;
- la clôture **n'autorise aucune exécution** et **ne déclenche ni projection F86 ni continuation** (F96-P, F107-1, F107-3).

## 7. Décision d'ingénierie

**CAS 1 — REUSE.** F85 existe déjà comme **unique** autorité de clôture (`closeVerifiedExecutionOutcome`), son appel est
**explicite** (aucun module de production ne l'auto-invoque ; F84 ne clôture jamais), le résultat reste **distinct**
d'une projection F86/continuation (DTO inerte, aucune chaîne aval), et toutes les protections attendues (§6) sont
présentes, amplement testées (F85 A-L, F96 A-P, intégrations, database) et gardées (`14at` internals + `14be` lien de
frontière F84→F85). La frontière auditée **est** le domaine propre de F96, déjà mis en œuvre. **Aucune non-conformité
démontrée.** En conséquence : **aucun changement de production**, **aucun nouveau garde-fou redondant**, uniquement les
incrémentaux manquants réellement nécessaires, une preuve ciblée, arrêt à F107.

## 8. Changements réellement effectués

- **Fichiers de production créés : 0. Modifiés : 0.**
- Tests créés : `tests/unit/foundation-107-execution-to-outcome-closure.test.mjs` et
  `tests/integration/foundation-107-execution-to-outcome-closure.test.mjs`.
- Preuves/rapports : `logs/p107_live_proof.json`, le présent rapport, `docs/architecture/kelyos_vnext_foundation_107.json`.

## 9. Tests exécutés et résultats

**Incrémentaux F107 (les lacunes réellement manquantes, sans redondance avec F85 A-L / F96 A-P) :**
- `F107-1` — **handoff de couture F106→F107 + EXECUTED ≠ CLOSED** : une **vraie** autorisation F83 de **couture**
  (`authorizeCandidate`, sans `acceptedPlan`, `objectiveId` null) exécutée par F84 reste **non clôturée** (0 mouvement
  de runs sans appel explicite) ; l'appel **explicite** F85 produit `VERIFIED_SUCCESS` lié au run + à la preuve + à
  l'autorisation **exactes** (provenance préservée, non re-décidée), persiste **exactement un** run d'outcome, ajoute
  **ZERO** exécutions/approbations/gateway/LLM, et STOP (aucun champ projection/consommé/continuation).
- `F107-2` — **halt ≠ clôture ≠ promotion** : une preuve absente → refus `PROOF_MISSING` (`admitted=false`,
  `outcome=null`), ne persiste **RIEN**.
- `F107-3` — **STOP structurel** : le fichier de frontière F107 n'importe **ni** n'invoque le consumer F86 ni la
  continuation F87/F88/F89.

*Résultats :* unit F107 **3/3** ; intégration F107 **2/2** (I1 chaîne réelle complète ; I2 refus preuve-absente/tenant
étranger). Bande frontière combinée (F84+F85+F96+F107 unit + architecture) = **112 / 112 pass / 0 fail** ; bande
intégration (F84+F85+F96+F107) = **16 / 13 pass / 0 fail / 3 skip** (les 3 skips sont les suites R1 Ollama réelles). Les
vérifications échoueraient bien si la propriété visée était violée (assertions `state`/`verified`/liens
`agentRunId`/`proofRunId`/`authorizationId`, deltas de compteurs, scan de champs, scan de source STOP).

## 10. Preuve en direct et limites

`logs/p107_live_proof.json` (verdict **PASS**) déroule la frontière contre le **vrai** service : F83 couture non liée
→ F84 exécution vérifiée → **détention sans clôture (0 mouvement)** → **clôture explicite F85** → un `VERIFIED_SUCCESS`
lié au run/preuve/autorisation → refus (preuve absente / tenant étranger) → STOP. Jamais le consumer F86 ni la
continuation ne sont importés ou appelés. Catégories honnêtes :
- `EXECUTED ≠ CLOSED` = **OBSERVED_ZERO** (le run vérifié non invoqué n'ajoute aucun run d'outcome) ;
- clôture = **OBSERVED** (runs **+1**, exactement un outcome persisté) ; exécutions / approbations / gateway / LLM =
  **OBSERVED_ZERO** ;
- lien run + preuve + autorisation + plancher sémantique quadruple = **OBSERVED** ; identité reconstruite par l'unique
  autorité de hash = **OBSERVED** ;
- preuve absente = **OBSERVED** (`PROOF_MISSING`, `admitted=false`, persiste ZÉRO) ; tenant étranger = **OBSERVED** ;
- autorité de clôture unique = **STRUCTURALLY_PROVEN** (garde 14be) ; STOP sans surface F86/continuation =
  **BEHAVIORALLY_PROVEN + STRUCTURALLY_PROVEN** ;
- génération réelle par LLM = **NOT_INSTRUMENTED** (Ollama injoignable ; F83/F84/F85 indépendants du modèle à la
  clôture ; un fournisseur enregistreur tient lieu d'amont inutilisé) ;
- compteur runtime dédié à la clôture = **NOT_INSTRUMENTED** (compensé par le delta de runs d'outcome + les deltas
  nuls exécutions/approbations/gateway/LLM + la ligne d'outcome persistée + la forme du halt).

Aucune opération externe irréversible ; le run source utilise les outils **lecture seule** gouvernés existants. La
preuve **s'arrête à la clôture F85** et n'engage **pas** F86.

## 11. Non-régression

- **Unit complet :** 1720 / **1717 pass** / 0 fail / 0 cancelled / 3 skip  (F106 : 1714 pass → **+3**, les 3 tests unit F107).
- **Intégration complet :** 685 / **621 pass** / **5 fail** / 59 skip  (F106 : 619 pass → **+2**, les 2 tests intégration F107 ; les échecs restent exactement **5**, tous hérités).
- **Échecs hérités — identité ET cause revérifiées (§6 exigé) :** `boot.test.mjs:15` (`ECONNREFUSED ::1:11434` / `127.0.0.1:11434`) ; `foundation-45-ai.test.mjs` ×4 (l. 66/100/122/136, `OLLAMA_UNAVAILABLE` / « a real call was still attempted », attendu 201). **Aucune nouvelle défaillance ne s'y ajoute : 0 nouvelle régression.**
- **Gardes :** 62/62 (dont `14at` + `14be`). **Build :** `tsc -b` exit 0 avant et après.

## 12. Problèmes hérités et nouvelles régressions

Les 5 échecs hérités sont **explicitement identifiés sur la base des résultats observés** (`ECONNREFUSED :11434` +
JSON `OLLAMA_UNAVAILABLE`), et non classés automatiquement comme hérités : la cause (Ollama injoignable,
`Test-NetConnection :11434` = False) est re-vérifiée, et le compte reste exactement 5 — **0 nouvelle régression** due à
cette phase.

## 13. Verdict final et confirmation explicite

**Verdict : COMPLETE (A).** Le périmètre strict de FOUNDATION-107 satisfait ses critères : F85 est l'unique autorité de
clôture ; l'appel est explicite (F84 ne clôture jamais, aucun module ni route n'auto-invoque F85) ; le résultat consomme
le run exact **par id** avec lien run↔preuve↔autorisation préservé ; l'admissibilité exige un run terminal porteur **et**
d'une vérification **et** d'une preuve existantes ; le `VERIFIED_SUCCESS` est gated par le quadruple
`verified && finalized && statusCompleted && allStepsCompleted` ; les trois modes (clôture `NOT_VERIFIED` / halt
`PROOF_MISSING`·`VERIFICATION_MISSING` / `RUN_NOT_CLOSED`) restent disjoints ; les entrées invalides (absentes,
étrangères, altérées, DENIED/REQUIRES_APPROVAL) échouent de façon sûre sans outcome. Ce verdict ne valide **pas** toute
la chaîne — uniquement la frontière auditée.

- **F86 (consommation/projection) : NON ENGAGÉE.** Aucun `consumeVerifiedExecutionOutcome` importé ou appelé ; aucun
  champ `projection`/`consumed` ne s'échappe ; stop immédiat après l'outcome.
- **F87 / F88 / F89 (continuation) : NON ENGAGÉE.** Aucune `proposeContinuationFromOutcome` / `acceptContinuationProposal`
  / `reenterAcceptedObjectiveForReasoning` invoquée.
- **F84 / F83 / F82 / F81 : NON MODIFIÉS.** Leur responsabilité n'a pas été déplacée.
- **FOUNDATION-108 : NON ENGAGÉE.**

**STOP = YES.**
