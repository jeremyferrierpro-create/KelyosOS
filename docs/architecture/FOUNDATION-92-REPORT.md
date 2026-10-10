# FOUNDATION-92 — PLAN PROPOSAL → PLAN ACCEPTANCE BOUNDARY

```text
FOUNDATION-92 / STATUS=COMPLETE / VERDICT=A
```

## 1. Mission et résultat

Étudier et, si le code existant le permet, établir la frontière gouvernée entre une
`PlanProposal` produite par F80/F91 et l'acceptation explicite par l'autorité canonique
F81, puis STOP sur le résultat contractuel réel.

**Résultat : la frontière existe déjà.** F92 ne crée **aucun code de production**.
La chaîne cible est réellement exécutée et prouvée de bout en bout :

```text
F88 Accepted CognitiveObjective
  -> F89 ReasoningRequest (re-entry)
  -> F90 / F79 ReasoningInput (READY)
  -> F91 / F80 planFromReasoningInput -> proposeCognitivePlan -> PlanProposal
  -> F92 DECISION EXPLICITE -> F81 acceptPlanFromReasoning -> acceptPlanProposal
  -> AcceptedCognitivePlan (representation "ACCEPTED_PLAN")
  -> STOP
```

## 2. Question architecturale obligatoire (§4)

```text
EXISTING_PLAN_ACCEPTANCE_AUTHORITY = YES
EXISTING_ACCEPTANCE_CONTRACT       = YES
EXISTING_EXPLICIT_DECISION_GATE    = YES
```

| Élément | Autorité réelle découverte |
|---|---|
| Porte de contrat (acceptation) | `packages/contracts/src/plan-acceptance.ts :: acceptPlanProposal` (F81) |
| Couture runtime | `services/api/src/plan-acceptance-boundary.ts :: acceptPlanFromReasoning` (F81) |
| Contrat d'entrée | `PlanProposal` (F60) + `ReasoningInput` (F79) + `CognitiveObjective` (F74) + `Principal` + `availableToolIds` |
| Contrat de sortie | `AcceptedCognitivePlan` / `AcceptedCognitivePlanResult`, `representation: "ACCEPTED_PLAN"`, `version: "f81.1"` |
| Données de décision | l'invocation **explicite** de la porte avec un principal authentifié ; le tenant autoritaire vient **uniquement** du principal (`principal.tenantId`), jamais du LLM |
| Contrôles réutilisés | `validatePlanProposal` (F60), `validateReasoningInput` (F79), `validateCognitiveObjective` + `computeObjectiveHash` (F74), `reasoningRequestObjectiveStatement` (F78), `hashContent` (F18, empreinte unique) |

**Mécanisme de décision réel (et non supposé)** : le contrat F81 ne définit **aucun
enum `ACCEPT`/`REJECT`** ni objet « decision ». La décision explicite est matérialisée
par **l'appel à la porte fail-closed** ; l'absence de décision = absence d'appel =
aucun plan accepté ; un refus = `{ ok: false, plan: null, errors: [CODE: message] }`.
Aucun statut inventé n'est utilisé dans les tests (§9).

Conditions de refus canoniques observées : `AUTH_REQUIRED`, `PLAN_PROPOSAL_ABSENT`,
`TENANT_INVALID`, `PLAN_TENANT_MISMATCH`, `PLANNER_EMPTY_PLAN`, `PLANNER_INVALID_STEP`,
`PLANNER_UNKNOWN_TOOL`, `PLANNER_CYCLIC_DEPENDENCY`, `PLANNER_MISSING_PROVENANCE`,
`PLANNER_HASH_INCONSISTENT`, `PLAN_PROPOSAL_ID_MISMATCH`, `PLAN_CONTEXT_HASH_MISMATCH`,
`PLAN_OBJECTIVE_STATEMENT_MISMATCH`, `PLAN_OBJECTIVE_BINDING_MISMATCH`.

Contrôles d'approbation déjà présents : **aucun dans F81** — l'acceptation ne crée
volontairement aucune approbation (`approvals_delta = 0`). L'approbation/autorisation
relèvent de F83 (`authorizeExecutionCandidate`), hors périmètre F92.

## 3. Décision de réutilisation (§5)

```text
NEW_CONTRACT          = 0
NEW_AUTHORITY         = 0
NEW_ACCEPTANCE_ENGINE = 0
NEW_EXECUTION_DOOR    = 0
```

Créer un adaptateur F92 aurait dupliqué l'autorité d'acceptation (§4/§5/§111).
Le scan de duplication confirme l'unicité : `acceptPlanProposal` n'est exporté que par
`packages/contracts/src/plan-acceptance.ts`, `acceptPlanFromReasoning` que par
`services/api/src/plan-acceptance-boundary.ts`, `AcceptedCognitivePlan` que par le même
fichier de contrat ; aucun symbole `F92PlanAcceptance` / `PlanAcceptanceV2` /
`AcceptedPlanV2` n'existe.

## 4. Changements réellement effectués

| Fichier | Nature |
|---|---|
| `tests/unit/architecture.test.mjs` | **guard `14ba`** ajouté après `14az` (le plus haut réellement présent) |
| `tests/unit/foundation-92-plan-acceptance-boundary.test.mjs` | **nouveau** — matrice A–P, 16 tests |
| `tests/integration/foundation-92-plan-acceptance-boundary.test.mjs` | **nouveau** — chaîne réelle F88→F92 + sonde Ollama honnête |
| `logs/p92_live_proof.json` | **nouveau** — preuve live (19 assertions) |
| `docs/architecture/FOUNDATION-92-REPORT.md`, `docs/architecture/kelyos_vnext_foundation_92.json` | **nouveaux** — rapports |
| code de production (`services/api/src`, `packages/*`) | **AUCUN** changement |

Le garde `14ba` vérifie : une seule porte + une seule couture ; aucun nouveau module
d'acceptation ; **aucun consommateur de production** de l'autorité d'acceptation
(acceptation implicite impossible) ; aucune route HTTP ; F89/F90/F91 n'acceptent jamais
un plan ; la couture reste zéro-LLM, sans porte F82/F83/F84, sans second hash ni
mécanisme d'approbation ; `AcceptedCognitivePlan` reste inerte ; F82 n'accepte jamais.

## 5. Preuve d'acceptation et de refus (§10/§14)

`logs/p92_live_proof.json` — **19/19 assertions passantes**, verdict A.

- acceptation explicite d'une `PlanProposal` **réellement produite** par la chaîne
  F88→F91 : `accepted_plan_…`, bindings vérifiés vers `proposalId`, `proposalHash`,
  `contextHash` (F90/F79), `objectiveId` (F88), `reasoningInputId` (F90), `requestId` (F89),
  `objective === reasoningRequestObjectiveStatement(request)` ;
- `f92_seam_equals_contract_gate` : couture runtime et porte de contrat produisent le
  **même** `acceptedPlanId` (autorité unique) ;
- `f92_fresh_process_reconstruction` : un **processus neuf** qui rejoue la porte sur la
  proposition sérialisée retrouve le même `acceptedPlanId`/`acceptedPlanHash`
  (décision pure, sans horloge, sans persistance) ;
- refus enregistrés : `PLAN_PROPOSAL_ABSENT`, `PLANNER_HASH_INCONSISTENT` (proposition
  altérée), `PLAN_TENANT_MISMATCH` (tenant étranger), `AUTH_REQUIRED` (principal absent),
  `PLANNER_UNKNOWN_TOOL` (outil halluciné) — chaque fois `plan: null`, jamais de succès fabriqué.

## 6. Mesures des effets de bord (§11)

Périmètre mesuré = **l'opération d'acceptation seule**, après un instantané pris à la fin
de la chaîne amont :

```text
planner_calls_delta = 0
llm_calls_delta     = 0
runs_delta          = 0
executions_delta    = 0
events_delta        = 0
approvals_delta     = 0
```

Deltas amont (contexte, non imputables à F92) : `planner_calls_delta = 1`,
`llm_calls_delta = 1` pour la production de la proposition par F91/F80.
`store.counts() = {tenants, runs, events, approvals, executions}` ; les outcomes ne sont
pas un compteur du store et aucune autorité productrice d'outcome n'est invoquée.
Les 5 acceptations répétées du test O et les 5 refus du test C confirment zéro mouvement.

## 7. Garde et régression (§12/§13)

| Étape | Résultat |
|---|---|
| `tsc -b` (baseline puis post-change) | exit **0** |
| Guards d'architecture | baseline **52/52** → post-`14ba` **53/53**, 0 fail |
| Unitaires F92 | **16/16** (A,B,C,D,E,F,G,H,I,J,K,L,M,N,O,P) |
| Unitaires F80+F81+F90+F91 | baseline **61/61** → inclus dans la suite complète, 0 fail |
| Suite unitaire complète | **1560 tests / 1557 pass / 0 fail / 3 skip** (baseline 1543/1540/0/3, +17 = 16 tests F92 + 1 guard) |
| Intégrations F80→F92 (séquentiel) | **83 tests / 67 pass / 0 fail / 16 skips** (skips = portes réelles LLM indisponibles) |
| Intégration F92 | **7 tests / 6 pass / 0 fail / 1 skip honnête** |
| Intégration F81 (existing) | **8 tests / 6 pass / 0 fail / 2 skips** |
| Balayage complet `tests/integration` (séquentiel, capture `docs/_f92_full_int.txt`) | **623 tests / 568 pass / 5 fail / 50 skips** — les 5 échecs sont confinés à `boot.test.mjs` (ECONNREFUSED 11434) et `foundation-45-ai.test.mjs` (`OLLAMA_UNAVAILABLE`) : **pré-existants, dépendants de l'environnement, déjà documentés depuis F91**, sans lien avec F92 ; déclarés, jamais masqués ni convertis en PASS |
| Régression F74→F92 | couverte par la suite unitaire complète (F74/F75/F76/F77/F78/F79/F80/F81) + chaîne d'intégration, 0 fail |
| Régression F84→F92 | F84→F92 dans le tableau séquentiel ci-dessus, exit 0 partout |
| Scans duplication/sécurité | exportateurs uniques §3 ; aucun moteur dupliqué ; couture sans import gateway/runtime/fs/env |
| Scan secrets des fichiers F92 | propres ; un seul signal, **pré-existant** : fixture négative du guard `14d` (`tests/unit/architecture.test.mjs:128`, clé `sk-abcdef…` fictive servant à prouver le masquage) — non introduite par F92 |
| Change surface | liste des fichiers §4 ; **aucun fichier de production touché** |

Les 16 skips d'intégration de la chaîne F80→F92 (et les 50 du balayage complet) sont des
**gates d'indisponibilité modèle**, pas des échecs masqués : ils sont déclarés, jamais
comptés comme PASS.

## 8. Limites déclarées (§15, honnêteté)

1. **Inférence réelle non démontrée.** Ollama est joignable (`backendReachable=true`)
   mais `qwen3:1.7b` n'est pas installé (`modelAvailable=false`). La proposition sous
   acceptance a donc été produite par un **provider d'enregistrement labellisé (mock)**
   dans la chaîne déterministe ; le test d'intégration réel (Suite 2) est **SKIP**.
   L'acceptation elle-même, qui ne consomme aucun modèle, a été **réellement exécutée**.
2. **`GIT_AUDIT = BLOCKED`** — `git rev-parse --is-inside-work-tree` exit **128**, le
   workspace n'est pas un dépôt Git. Jamais converti en PASS ; le change surface
   filesystem est le substitut déclaré, pas un audit Git équivalent.
3. **Tests DB : NON APPLICABLE** — F92 n'ajoute aucune persistance (autorité pure,
   `NEW_TABLES/STORES/MIGRATIONS = 0`) ; les compteurs du store runtime en mémoire ont
   servi de source de deltas.
4. **Acceptation ≠ autorisation** : aucun `ExecutionCandidate`, aucune autorisation F83,
   aucun `AgentRun`, aucune exécution, aucun `ExecutionOutcome`, aucune nouvelle boucle
   de planification n'ont été déclenchés (vérifié par deltas + champs interdits + guard).
5. **Empreinte liée à l'instance de proposition** : `acceptedPlanHash` inclut la
   provenance de la proposition, que le planner date (`createdAt`) et corrèle
   (`correlationId`). Deux propositions produites séparément pour un même input donnent
   donc des `acceptedPlanId` différents alors que `proposalId` (empreinte de contenu) est
   identique. Constaté, documenté, testé (test N) — utilisé uniquement comme empreinte
   d'intégrité d'une proposition donnée, jamais comme clé trans-run.

## 9. Critères du verdict A (§16)

| # | Critère | État |
|---|---|---|
| 1 | Autorité canonique F81 identifiée et réutilisée | OK (§2, §3) |
| 2 | Décision d'acceptation explicite | OK (invocation explicite + principal authentifié) |
| 3 | Acceptation automatique impossible dans le périmètre testé | OK (zéro consommateur de production, tests B/K, guard) |
| 4 | Intégrité, provenance, tenant contrôlés | OK (tests F, G, H, I ; autorités F60/F79/F74/F18 réutilisées) |
| 5 | Résultats conformes aux contrats existants | OK (`AcceptedCognitivePlanResult`, aucun statut inventé) |
| 6 | Aucune autorisation ni exécution déclenchée | OK (deltas 0, champs interdits, guard) |
| 7 | Aucun nouveau contrat/moteur inutile | OK (`NEW_* = 0`, zéro fichier de production) |
| 8 | Tests et guards réellement exécutés | OK (53/53 guards, 16/16 unitaires, 6/7 intégrations + skip) |
| 9 | Preuves et rapports concordants | OK (§5–§8 = `logs/p92_live_proof.json` = JSON machine) |
| 10 | Régressions satisfaisantes | OK (0 fail sur toute la chaîne F80→F92 et la suite unitaire) |
| 11 | Limites déclarées sans ambiguïté | OK (§8) |

```text
VERDICT = A (COMPLETE)
NEXT_FOUNDATION = FOUNDATION-93 (NON ENGAGÉE)
STOP
```

Aucun candidat d'exécution n'a été matérialisé, aucune autorisation demandée, aucune
exécution déclenchée. Aucune action supplémentaire sans instruction explicite.
