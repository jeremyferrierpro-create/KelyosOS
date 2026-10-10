# FOUNDATION-102 — ReasoningInput → Frontière du Planner

## 1. RÔLE ET PÉRIMÈTRE

Lead Software Architect / Senior TypeScript Engineer / ingénieur QA pour systèmes
cognitifs gouvernés. Workspace : `C:\Users\jerem\Desktop\OS2`. Phase :
`FOUNDATION-102`. Frontière auditée :

`ReasoningInput (F90) → Invocation explicite du planner (F91) → Résultat de planification → STOP`

F101 (COMPLETE, verdict A, REUSE) est traité comme baseline à REVÉRIFIER, non comme
preuve de F91.

## 2. QUESTION CENTRALE

Le système possède-t-il déjà une autorité F91 unique, correcte, contrôlée, fail-closed
et suffisamment testée pour transmettre un `ReasoningInput` valide au planner et
récupérer son résultat de planification sans franchir la frontière d'acceptation du
plan ni celle de l'exécution ?

## 3. VERDICT

`COMPLETE / VERDICT A`. Décision : `REUSE`. Aucune non-conformité démontrée ; la
frontière est conforme et déjà couverte.

## 4. AUTORITÉS RÉELLES IDENTIFIÉES

- Frontière F91 : `planFromReasoningInput` — `services/api/src/reasoning-input-planner.ts` L94 (module F80 ; l'unique entrée ReasoningInput→planner).
- Cœur de planification (unique) : `proposeCognitivePlan` — `services/api/src/cognitive-planner.ts` L752 (extrait verbatim du cœur de `runCognitiveAgent` ; une seule implémentation de planification).
- Validateur d'entrée réutilisé : `validateReasoningInput` — `packages/contracts/src/cognitive.ts` L3719 (autorité F90).
- Contrat de sortie : `PlanProposal` (F60, existant) — aucun nouveau contrat.
- Consommateur en amont : `materializeReentryReasoningInput` (F90, `reasoning-input-reentry.ts`) produit le `ReasoningInput` admissible.
- Nature : le pré-gate (auth → intégrité input → readiness → fidélité objectif) est **déterministe** ; la **génération** du plan est **probabiliste** (LLM via l'AIGateway gouvernée existante, frontier F60/F61).

Échelle fail-closed de la frontière (ordre exact) : `AUTH_REQUIRED` → `validateReasoningInput` (REJECTED si absent/tampon/étranger) → gate READINESS (`BLOCKED_CONFLICT`/`INSUFFICIENT_EVIDENCE`/`REJECTED`, jamais promus) → fidélité objectif (`OBJECTIVE_MISMATCH`/`OBJECTIVE_HASH_MISMATCH`) → `proposeCognitivePlan` (LLM). Sur succès : `LLM_PROPOSAL_ACCEPTED` puis **STOP** (jamais `acceptPlanProposal`, `materializeExecutionCandidate`, `authorizeExecutionCandidate`, `executeAuthorizedExecution`, `runAgent`).

## 5. DÉTERMINATIONS EXISTING_* (toutes YES, avec preuve)

| # | Propriété | Valeur | Preuve |
|---|-----------|--------|--------|
| 1 | REASONING_INPUT_CONTRACT | YES | `buildReasoningInput`/`validateReasoningInput` `cognitive.ts` L3560/L3719 |
| 2 | SINGLE_PLANNER_AUTHORITY | YES | garde `14az`(1) : exactement un exportateur `proposeCognitivePlan` = `cognitive-planner.ts` |
| 3 | CANONICAL_PLANNER_ENTRYPOINT | YES | garde `14az`(1) : exactement une frontière `planFromReasoningInput` = `reasoning-input-planner.ts` |
| 4 | EXPLICIT_PLANNER_INVOCATION | YES | garde `14az`(3) : F90 ne chaîne jamais au planner ; appels réels = tests + chaînons explicites ; la route HTTP `agent:run` utilise `runCognitiveAgent` (chemin exécutif gouverné), pas la frontière ReasoningInput |
| 5 | INPUT_VALIDATION | YES | `planFromReasoningInput` L111 réutilise `validateReasoningInput` (F90) |
| 6 | FAIL_CLOSED_INVALID_INPUT | YES | F91 unit B/D/E/F + F102 : absent/tampon/étranger/sans-principal → REJECTED, 0 appel LLM |
| 7 | OBJECTIVE_ID_PRESERVATION | YES | gate L129 `req.objectiveId === objective.objectiveId` ; F102-D prouve le refus `OBJECTIVE_MISMATCH` ; F91-G la cohérence happy |
| 8 | PROVENANCE_PRESERVATION | YES | F91-G (provenance objectif) ; L141-150 port du contexte/readiness VERBATIM |
| 9 | TENANT_BOUNDARY | YES | tenant depuis le principal (L108) ; `validateReasoningInput(input, tenant)` ; F91-D |
| 10 | CONTEXT_AND_CONSTRAINT_PRESERVATION | YES | `assembled` porte contexte+readiness à l'identique ; `contextHash` lié (F91-A/F102-A) ; int-F91 « P » contexte rendu comme DATA non fiable |
| 11 | PLANNER_RESULT_CONTRACT | YES | sortie = `PlanProposal` (F60) ; gardes `14ao`(9)/`14az`(5) : aucun nouveau contrat |
| 12 | PLANNER_ERROR_CONTRACT | YES | `ReasoningPlanResult` {ok,status,proposal,errors} ; F91-I/M/N |
| 13 | NO_PARALLEL_PLANNER | YES | garde `14az`(1)/(2) + `14ao`(2) : pas de passerelle LLM parallèle, pas de nouveau module F91 |
| 14 | NO_IMPLICIT_PLAN_ACCEPTANCE | YES | garde `14az`(4) : la frontière n'appelle jamais `acceptPlanProposal` ; F91-J/K aucun champ `acceptedPlan` ; F102 delta approvals 0 |
| 15 | NO_EXECUTION_SIDE_EFFECT | YES | gardes `14ao`(1)/`14az`(4) : aucun `runAgent`/`ToolExecutor` ; F102 deltas runs/executions 0 |
| 16 | NO_UNAUTHORIZED_LLM_CALL | YES | exactement 1 inférence gouvernée sur input admissible, 0 sur refus (F91-O/L, F102) ; la GÉNÉRATION réelle sur modèle n'est pas instrumentée (Ollama indisponible) |
| 17 | F90_TO_F91_COMPATIBILITY | YES | input F90 admissible à la frontière (F91-A, int-F91 A/R, F102-A) |
| 18 | F91_TEST_COVERAGE | YES | suites dédiées unit (14) + intégration (déterministe + réel gated) ; F102 ajoute 4 unit + 3 int |
| 19 | ARCHITECTURE_GUARD | YES | `14ao` (internes F80) + `14az` (lien frontière F91) protègent déjà la propriété ; arch 62/62 |
| 20 | LIVE_PROOF_CAPABILITY | YES (partiel) | preuve live déterministe OK (`logs/p102_live_proof.json`) ; branche modèle réel `BLOCKED` (Ollama indisponible), classée `NOT_INSTRUMENTED`, jamais simulée |

## 6. DÉCISION DE CONCEPTION

Cas 1 — `REUSE`. L'autorité existante est conforme : **aucun fichier de production
créé ni modifié**. Aucune nouvelle autorité de planification, aucun contrat parallèle,
aucune abstraction spéculative.

## 7. TESTS CIBLÉS AJOUTÉS (incréments réellement manquants uniquement)

Suite existante exécutée **avant** tout ajout (F91 unit 14/14, F91 int 4 pass/1 skip).
F102 n'ajoute que les cas non couverts par F91 :

- `tests/unit/foundation-102-input-to-planner.test.mjs` (**4/4 pass**) :
  - A positive control — le même input avec SON objectif admet exactement 1 inférence ;
  - D — `OBJECTIVE_MISMATCH` : objectif valide différent refusé AVANT le planner (0 appel LLM) ;
  - C — variante `INSUFFICIENT_EVIDENCE` (F91 ne testait que `BLOCKED_CONFLICT`) : jamais promue, 0 appel ;
  - H — les deux états bloquants restent DISTINCTS (Set de taille 2), 0 appel chacun.
- `tests/integration/foundation-102-input-to-planner.test.mjs` (**2 pass / 1 skipped**) :
  - D — autorité réelle : objectif étranger valide → REJECTED `OBJECTIVE_MISMATCH`, 0 inférence, deltas runs/executions/approvals 0 ;
  - A/O — contrôle positif : input + son objectif → `LLM_PROPOSAL_ACCEPTED`, 1 inférence, STOP (aucun champ d'exécution, deltas 0) ;
  - R1 — frontière Ollama réelle, `skipped` car modèle indisponible (skip ≠ PASS).

## 8. GARDE D'ARCHITECTURE

Aucune nouvelle garde. La propriété F91 est **déjà** couverte par `14ao` (frontière F80 :
cœur unique, STOP à la proposition, aucune exécution/LLM parallèle) et `14az` (lien
frontière F90→F91 : frontière unique, F90 n'auto-chaîne pas, STOP à la proposition, aucun
contrat nouveau, disponibilité réelle gated). Ajouter `14bk` eût été redondant (§5
Étape E). Gardes : **62/62 pass**.

## 9. COMPILATION ET RÉGRESSION

- `tsc -b` : **exit 0** (aucune erreur).
- Unitaires ciblés F102 : **4/4 pass**.
- Intégration ciblée F102 : **3 tests / 2 pass / 0 fail / 1 skipped** (gated).
- Garde d'architecture : **62/62 pass**.
- Suite unitaire complète : **1705 tests / 1702 pass / 0 fail / 0 cancelled / 3 skipped**.
- Suite d'intégration complète : **673 tests / 609 pass / 5 fail / 58→59 skipped**.
- Les **5 échecs sont hérités et confirmés** à ligne près : `boot.test.mjs:15` (ECONNREFUSED) et `foundation-45-ai.test.mjs:66/100/122/136` (OLLAMA_UNAVAILABLE). **Zéro nouvel échec** ; les fichiers F102 n'apparaissent pas parmi les échecs.

## 10. PREUVE LIVE ET EFFETS

`logs/p102_live_proof.json` — verdict **PASS**, `realModelAvailable=false`.

- Input admissible : runs/executions/approvals/tenants/events delta = **0**, inférence = **1** → `OBSERVED_ZERO` (compteurs runtime) + `BEHAVIORALLY_PROVEN`.
- Refus objectif tampon / foreign : inférences = **0**, deltas = **0** → `BEHAVIORALLY_PROVEN`.
- Absence d'acceptation implicite (F81) et d'exécution (F84) : `STRUCTURALLY_PROVEN` (14ao/14az) + `BEHAVIORALLY_PROVEN` (DTO sans champ d'évasion, deltas 0).
- Génération réelle sur modèle : `NOT_INSTRUMENTED` — Ollama injoignable ; le résultat du provider-enregistreur n'est **jamais** présenté comme une génération modèle réelle.

## 11. LIMITES ENVIRONNEMENTALES

Le planner est probabiliste et dépend d'un LLM local (`qwen3:1.7b` via Ollama sur
`localhost:11434`), **indisponible** durant cette phase. Les gardes déterministes
(auth/intégrité/readiness/fidélité objectif) et le **compte** d'inférences sont pleinement
prouvés ; la **qualité de génération** réelle du plan ne peut pas être observée ici —
documentée comme `NOT_INSTRUMENTED`, non masquée ni convertie en échec du contrat
déterministe (les deux dimensions sont séparées).

## 12. GIT

`.git` présent ; **0 commit**, **0 fichier suivi** → `GIT_AUDIT = BLOCKED`. Aucun commit
artificiel créé. Les dates de modification ne remplacent pas un diff Git.

## 13. INVARIANTS VÉRIFIÉS

Autorité de planification unique ✓ ; entrée validée ✓ ; provenance/identité préservées ✓ ;
tenant validé ✓ ; aucun déclenchement implicite du planner ✓ ; aucune acceptation
automatique ✓ ; aucune exécution automatique ✓ ; aucun appel LLM non prévu ✓ ; aucun mock
présenté comme preuve live ✓ ; aucun échec de régression masqué ✓ ; aucune modification de
production sans non-conformité ✓ ; aucun élargissement au-delà de F91 ✓.

## 14. FICHIERS CRÉÉS/MODIFIÉS

- Production créés : **0**. Production modifiés : **0**.
- Tests créés : `tests/unit/foundation-102-input-to-planner.test.mjs`, `tests/integration/foundation-102-input-to-planner.test.mjs`.
- Gardes créées/modifiées : **0** (couverture existante `14ao`/`14az`).
- Preuves/rapports : `logs/p102_live_proof.json`, ce rapport, `docs/architecture/kelyos_vnext_foundation_102.json`, harnais `_scratch_f102_probe.mjs`.

## 15. FRONTIÈRE D'ARRÊT

La phase s'arrête exactement au résultat de planification (`PlanProposal`). F92
(acceptation du plan) n'est **pas** engagée ; aucun candidat d'exécution matérialisé ;
aucune autorisation ni exécution déclenchée ; aucune FOUNDATION-103 engagée.

## 16. CONCLUSION

La frontière `ReasoningInput → invocation explicite du planner → résultat de
planification → STOP` est **CONFORME**. Une seule autorité de planification
(`proposeCognitivePlan`), une seule entrée de frontière (`planFromReasoningInput`),
fail-closed, testée (suites F91 dédiées + incréments F102), gardée (`14ao`/`14az`), sans
régression nouvelle. Décision `REUSE`, verdict `A`, `COMPLETE`.

---

```
FOUNDATION-102 = COMPLETE
VERDICT = A
DECISION = REUSE
PRODUCTION_FILES_CREATED = 0
PRODUCTION_FILES_MODIFIED = 0
TARGETED_TESTS = unit 4/4 pass 0 fail ; integration 3 tests / 2 pass / 0 fail / 1 skipped (real-LLM gated)
ARCHITECTURE_GUARD = aucune nouvelle garde ; 14ao + 14az couvrent déjà F91 — 62/62 pass
TSC_BUILD = exit 0 (no errors)
FULL_UNIT_REGRESSION = 1705 tests / 1702 pass / 0 fail / 0 cancelled / 3 skipped
FULL_INTEGRATION_REGRESSION = 673 tests / 609 pass / 5 fail (all inherited: Ollama :11434 unavailable) / 59 skipped
LIVE_PROOF = PASS -> logs/p102_live_proof.json (ReasoningInput -> F91 -> PlanProposal -> STOP ; execution deltas 0 ; real-model generation NOT_INSTRUMENTED)
GIT_AUDIT = BLOCKED (.git present, 0 commit, 0 tracked file)
NEXT_FOUNDATION = FOUNDATION-103 (NON ENGAGÉE)
STOP
```
