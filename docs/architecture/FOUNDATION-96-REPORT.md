# FOUNDATION-96 — F84 Authorized Execution → F85 Execution Outcome & Closure Boundary

**Rapport d'audit et de preuve de frontière**
Workspace : `C:\Users\jerem\Desktop\OS2`
Date : 2026-10-09
Méthode : INSPECTER → IDENTIFIER LES AUTORITÉS → ÉTABLIR LES INVARIANTS → PROUVER → MODIFIER UNIQUEMENT SI NÉCESSAIRE → TESTER → AUDITER → RAPPORTER → VERDICT → STOP

---

## 1. Statut et verdict

- **Statut** : COMPLETE
- **Verdict** : A
- **Décision architecturale** : RÉUTILISATION. La frontière existe déjà sous la forme de la fermeture F85 (`closeVerifiedExecutionOutcome`) consommant le run durable F84. Aucun fichier de production créé ou modifié.

## 2. Question centrale et réponse

**Question** : F85 reçoit-il un résultat réellement issu d'une exécution F84 ? L'exécution et le résultat sont-ils correctement reliés ? L'intégrité et la provenance sont-elles revérifiées ? Une exécution échouée / incomplète / ambiguë / insuffisamment vérifiée peut-elle être présentée comme une réussite ? La fermeture respecte-t-elle l'autorité F85 ? F86 reste-t-elle hors périmètre ?

**Réponse** : OUI sur tous les points. F85 charge exclusivement un run F84 durable identifié par `agentRunId` via le magasin existant filtré par tenant (`deps.store.findRun`). L'`ExecutionOutcome` émis référence CE run exact (`agentRunId`) et le `runId` de SA propre `ExecutionProof` (`proofRunId`). `VERIFIED_SUCCESS` exige que les quatre drapeaux sémantiques (`verified && finalized && statusCompleted && allStepsCompleted`) soient réellement vrais. Une exécution échouée/incomplète se ferme honnêtement en `NOT_VERIFIED` ; une preuve ou une vérification absente est un arrêt technique fail-closed (`PROOF_MISSING` / `VERIFICATION_MISSING`), distingué de la fermeture `NOT_VERIFIED`. L'intégrité est revérifiée avec les autorités existantes F83/F82/F81. La frontière S'ARRÊTE au résultat : F86 `consumeVerifiedExecutionOutcome` n'est jamais auto-invoquée.

## 3. Déterminations EXISTING_* (avec preuve)

| Détermination | Valeur | Preuve |
|---|---|---|
| EXISTING_EXECUTION_AUTHORITY | YES | `executeAuthorizedExecution` (export unique, `runAgent` unique), `services/api/src/authorized-execution-boundary.ts` |
| EXISTING_OUTCOME_AUTHORITY | YES | contrat `ExecutionOutcome` + `projectExecutionOutcome`, `packages/contracts/src/execution-outcome.ts` |
| EXISTING_EXECUTION_OUTCOME_LINK | YES | `agentRunId` consommé via `deps.store.findRun` ; `outcome.agentRunId === run.agentRunId`, `outcome.proofRunId === run.executionProof.runId` |
| EXISTING_OUTCOME_INTEGRITY_GATE | YES | réutilisation `computeExecutionAuthorizationHash` / `deriveExecutionAuthorizationId` / `computeExecutionCandidateHash` / `deriveExecutionCandidateId` / `computeAcceptedPlanHash` + `validateExecutionOutcome` |
| EXISTING_SUCCESS_VERIFICATION | YES | plancher sémantique `verified && finalized && statusCompleted && allStepsCompleted` (jamais une simple présence) |
| EXISTING_FAILURE_OR_INCOMPLETE_HANDLING | YES | `NOT_VERIFIED` (fermeture) vs `PROOF_MISSING` / `VERIFICATION_MISSING` / `RUN_NOT_CLOSED` (arrêts) — trois voies distinctes |
| EXISTING_CLOSURE_AUTHORITY | YES | `closeVerifiedExecutionOutcome` = seam de fermeture unique (export unique) |
| EXISTING_SINGLE_OUTCOME_PATH | YES | aucun module de production (route / boucle / service) n'invoque le seam ; aucune route HTTP ne l'atteint |
| EXISTING_LIVE_PROOF | YES | `logs/p85_live_proof.json` (F85) + `logs/p96_live_proof.json` (lien frontière F96, 28/28 verdict A) |

## 4. Fichiers et symboles inspectés

- `packages/contracts/src/execution-outcome.ts` (241 lignes) — contrat pur/without-horloge ; `EXECUTION_OUTCOME_STATES` ; `projectExecutionOutcome` (règle `okClosure`) ; `validateExecutionOutcome` (plancher sémantique + recomputation d'intégrité).
- `services/api/src/execution-outcome-boundary.ts` (267 lignes) — seam de fermeture `closeVerifiedExecutionOutcome`, 9 étapes fail-closed ; persistance vertical-as-run (`deps.runs.create` + `deps.store.updateRun`) ; DTO dur-zero `newAgentRuns:0` / `executionCalls:0`.
- `services/api/src/authorized-execution-boundary.ts` (résultat, lignes 240-329) — retour F84 incluant `agentRunId`, `executionProof`, `verification` ; le lien F84→F85 EST le `agentRunId` durable.
- `services/api/src/outcome-consumption.ts` (F86) — consommateur en lecture seule, ne persiste rien ; JAMAIS invoqué depuis le périmètre F96.
- `tests/unit/architecture.test.mjs` — garde `14at` (internes F85) + `14au` (F86) ; registre réel vérifié : 56 gardes avant F96, dernier label `14bd`.

## 5. Décision de réutilisation (NEW_* = 0)

`NEW_CONTRACT=0`, `NEW_AUTHORITY=0`, `NEW_OUTCOME_ENGINE=0`, `NEW_CLOSURE_ENGINE=0`, `NEW_EXECUTION_DOOR=0`, `NEW_LLM_DEPENDENCY=0`, `NEW_PARALLEL_OUTCOME_PATH=0`, `NEW_PRODUCTION_FILES=0`. Aucune correction de production nécessaire : la frontière est conforme.

## 6. Invariants prouvés

- **6.1 Provenance** : la graine d'exécution passe par les VÉRITABLES fonctions de production (materialize → authorize gate → executeAuthorizedExecution) ; aucune preuve ne repose sur un `ExecutionOutcome` fabriqué manuellement.
- **6.2 Vérification de réussite** : non basée sur la simple présence ; le plancher sémantique à quatre drapeaux est appliqué et revalidé.
- **6.3 Distinction à trois voies** : échec établi (`NOT_VERIFIED`, admitted=true) vs réussite non vérifiable (`PROOF_MISSING`, admitted=false, pas d'outcome) vs vérification indisponible (`VERIFICATION_MISSING`) — prouvées distinctes en unitaire, intégration et preuve live.
- **6.4 Intégrité et persistance (deux côtés)** : F85 N'EST PAS pure — elle LIT un run durable et PERSISTE une ligne outcome (runs +1) tout en ajoutant ZÉRO exécution d'outil, ZÉRO appel LLM/gateway et ZÉRO approbation. Un arrêt fail-closed ne déplace AUCUN compteur.
- **6.5 Aucune continuation automatique** : le DTO de fermeture ne contient aucun champ `continuation` / `projection` / `nextOutcome` / `requiresApproval` ; F86 n'est jamais invoqué.

## 7. Matrice de tests unitaires A–P

`tests/unit/foundation-96-execution-outcome-closure-boundary.test.mjs` — 13 tests couvrant A, B, C, D, E, F, G, H, I, J, K/N/O/P, L, M, P-halt. **Résultat : 13 pass / 0 fail.** La graine utilise une VRAIE autorisation de gate F83 (non auto-signée) pour asseoir la provenance (§6.1).

## 8. Intégration et preuve live

- **Intégration** `tests/integration/foundation-96-execution-outcome-closure-boundary.test.mjs` : chaîne réelle F82→F83(gate)→F84→F85→STOP. **5 pass / 0 fail / 1 skip** (Suite 2 Ollama réel, modèle indisponible, honnêtement skip, jamais présenté comme PASS).
- **Preuve live** `logs/p96_live_proof.json` : **28/28 assertions, verdict A** ; deltas de fermeture `runs:+1, executions:0, llm_calls:0, approvals:0` ; matrice de refus (tenant / acteur / intégrité autorisation / intégrité candidat / non-contrat / malformé / manquant) tous `admitted=false` sans outcome ; reconstruction d'identité de run frais-processus = `VERIFIED_SUCCESS`.

## 9. Garde d'architecture

- Registre réel inspecté (pas de présomption) : `14bd` était le dernier label avant F96.
- Nouvelle garde **`14be`** : couvre le LIEN frontière F84→F85 (seam lisant le run durable par `agentRunId` ; `outcome.agentRunId` + `proofRunId`), le NON-appel automatique à F86, la NON-chaîne implicite F84→F85, et NEW_*=0.
- **Couverture vs incrément** : la garde `14at` couvre DÉJÀ la surface interne F85 (aucune porte d'exécution, aucun LLM, non-autorisante, réutilisation d'intégrité, tenant depuis le principal, halts à plancher sémantique, persistance vertical-as-run, DTO dur-zero). `14be` documente cette couverture et n'ajoute QUE les incréments de frontière absents de `14at`.
- Chargée et exécutée : `node --test architecture.test.mjs` → **57/57 gardes passent** ; sous-ensemble 14at/14au/14bd/14be → 4/4.

## 10. Régression (ordre §10)

| Étape | Résultat |
|---|---|
| 1. Unitaire F96 | 13/13 |
| 2. Intégration F96 | 5 pass / 0 fail / 1 skip |
| 3. Gardes d'architecture | 57 pass / 0 fail |
| 4. `tsc -b` | exit 0 |
| 5. Bandes F84→F96 & F85→F96 | 14 tests / 11 pass / 0 fail / 3 skip (branches LLM réel) |
| 6. Suite unitaire complète | 1623 / 1620 pass / 0 fail / 3 skip (base F95 1609 → +14) |
| 7. Suite intégration complète | 647 / 588 pass / 5 fail / 54 skip (base F95 641 → +6) |
| 8. Tests base de données | 4 skip (BLOCKED — DATABASE_NOT_CONFIGURED) |
| 9. Preuve live | 28/28 verdict A |
| 10. Audit de surface | production inchangée (mtimes 2026-10-08) |

**5 échecs d'intégration = exactement l'ensemble hérité de F95** : `boot.test.mjs:15` (ECONNREFUSED :11434) + 4× `foundation-45-ai.test.mjs` (OLLAMA_UNAVAILABLE). Vérifiés et documentés comme bloqués par l'environnement, non causés par F96, non supposés inchangés.

## 11. Compteurs avant/après et effets de bord réels

- Fermeture VERIFIED_SUCCESS : runs +1 (persistance), executions 0, gateway/LLM 0, approvals 0.
- Arrêt fail-closed : AUCUN mouvement de compteur (deepEqual flat).
- DTO de fermeture : `executionCalls:0`, `newAgentRuns:0` (invariant observable).

## 12. Limites de la preuve

- La continuité amont complète F92→F82 (assemblage d'entrée de raisonnement F79) n'est pas ré-exercée ici : elle dépend de la machinerie de préparation de preuves/lecture de connaissances hors du périmètre de frontière F84→F85, et appartient à ses propres suites. La frontière est néanmoins prouvée par les VRAIES fonctions de production F82/F83/F84/F85.
- La relecture durable de l'outcome après redémarrage (F85-SQL) reste BLOCKED (PostgreSQL indisponible) — prouvée en mémoire seulement pour F96.

## 13. Audit Git et surface de modification

- Espace de travail non-déposé : `git rev-parse --is-inside-work-tree` échoue → **GIT_AUDIT = BLOCKED** (jamais PASS).
- Inventaire mtime utilisé comme complément limité (non substitut à Git).
- Créés (tests/garde/preuve/rapports) : unitaire F96, intégration F96, `_scratch_f96_probe.mjs`, `logs/p96_live_proof.json`, `docs/architecture/FOUNDATION-96-REPORT.md`, `docs/architecture/kelyos_vnext_foundation_96.json`, captures `docs/_f96_*.txt`.
- Modifiés : `tests/unit/architecture.test.mjs` (ajout garde `14be`).
- Production inchangée : `execution-outcome-boundary.ts`, `authorized-execution-boundary.ts`, `execution-outcome.ts`, `outcome-consumption.ts`.

## 14. Frontière finale — STOP

F96 s'arrête immédiatement après la production et la vérification du `ExecutionOutcome` F85. F86 n'est pas démarrée. Aucune projection utilisateur, aucun nouveau planner/LLM/agent/outil, aucune continuation, aucune fondation ultérieure n'est engagée.

```
FOUNDATION-96 = COMPLETE
VERDICT = A
NEXT_FOUNDATION = FOUNDATION-97 (NON ENGAGÉE)
STOP
```
