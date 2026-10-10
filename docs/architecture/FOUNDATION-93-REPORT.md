# FOUNDATION-93 — ACCEPTED PLAN → EXECUTION CANDIDATE BOUNDARY

**RAPPORT D'ARCHITECTURE — KelyOS vNext**
Rôle : Lead Architect / Senior Full-Stack Engineer — architecture gouvernée, systèmes déterministes, intégrité contractuelle, preuves techniques.
Workspace exclusif : `C:\Users\jerem\Desktop\OS2`

---

## 0. VERDICT SYNTHÈSE

```text
FOUNDATION-93 / STATUS=COMPLETE / VERDICT=A
```

La frontière demandée — `AcceptedCognitivePlan` (sortie F81/F92) → `ExecutionCandidate`
(autorité F82) — **existe déjà entièrement dans le code réel**. F93 n'a créé **aucun code
de production**. La Foundation est donc une Foundation d'**inspection + garde de verrouillage
de périmètre + matrice de tests + preuve de chaîne réelle + rapports**, en réutilisation stricte.

```text
EXISTING_CANDIDATE_AUTHORITY = YES
EXISTING_ACCEPTED_PLAN_GATE  = YES
EXISTING_CANDIDATE_INTEGRITY = YES
EXISTING_TENANT_GATE         = YES

NEW_CONTRACT              = 0
NEW_AUTHORITY             = 0
NEW_MATERIALIZATION_ENGINE = 0
NEW_EXECUTION_DOOR        = 0
```

---

## 1. ÉTAT INITIAL

- F92 a établi la frontière F80/F91 `PlanProposal` → décision explicite → acceptance F81 →
  `AcceptedCognitivePlan`, VERDICT=A, zéro code de production.
- F92 a laissé ouverte la frontière **aval** : que devient un plan accepté, et qui est autorisé
  à le matérialiser en candidat d'exécution.
- Doctrine : une seule autorité canonique par responsabilité ; réutiliser avant de créer ;
  fail-closed ; aucune preuve simulée présentée comme réelle ; aucune acceptation implicite ;
  une Foundation à la fois.

## 2. INSPECTION (avant toute modification)

Fichiers réellement lus (implémentations + tests, jamais déduits du seul nom) :

| Artéfact | Rôle | Fichier |
|---|---|---|
| F81 gate d'acceptation | produit l'`AcceptedCognitivePlan` | `packages/contracts/src/plan-acceptance.ts` (`acceptPlanProposal`) |
| F81 seam d'acceptation | frontière runtime (F92) | `services/api/src/plan-acceptance-boundary.ts` (`acceptPlanFromReasoning`) |
| **F82 gate de matérialisation** | **autorité canonique F93** | `packages/contracts/src/plan-materialization.ts` (`materializeExecutionCandidate`, 365 l.) |
| **F82 seam de matérialisation** | **frontière runtime F93** | `services/api/src/plan-materialization-boundary.ts` (`materializePlanFromAccepted`, 69 l.) |
| F83 (frontière suivante, comprise seulement) | autorisation | `services/api/src/execution-authorization-boundary.ts` |
| Tests F82 | couvrent déjà A–O | `tests/unit/foundation-82-plan-materialization.test.mjs`, `tests/integration/foundation-82-plan-materialization.test.mjs` |
| Garde F82 existante | protège la frontière F82 | `tests/unit/architecture.test.mjs :: 14aq` |

Recherches menées : `AcceptedCognitivePlan`, `ExecutionCandidate`, `materialize`, `candidate`,
`acceptPlanProposal`, `acceptPlanFromReasoning`, `tenantId`, `principal`, `provenance`,
`hashContent`, `integrity`.

## 3. QUESTIONS ARCHITECTURALES — RÉPONSES

1. **Autorité canonique F82** : le couple `materializeExecutionCandidate` (gate contractuel) +
   `materializePlanFromAccepted` (seam runtime). Un seul exportateur chacun (scanné, cf. §11).
2. **Type exact accepté** : `plan: unknown`, mais **doit** être un `AcceptedCognitivePlan` avec
   `representation === "ACCEPTED_PLAN"` ; sinon refus (`NOT_AN_ACCEPTED_PLAN`).
3. **F82 exige-t-il un `AcceptedCognitivePlan` ?** **OUI** — pas une `PlanProposal`, pas un objet
   portant simplement le nom. La validation contractuelle réutilise le mécanisme existant.
4. **Acceptation F81 vérifiée comment ?** En récalculant `acceptedPlanHash` et `acceptedPlanId`
   via les autorités F81 (`computeAcceptedPlanHash` / `deriveAcceptedPlanId`) ; toute altération
   échoue en fail-closed (`ACCEPTED_PLAN_HASH_MISMATCH` / `ACCEPTED_PLAN_ID_MISMATCH`).
5. **Identité / provenance / tenant conservés** : le candidat copie `acceptedPlanId/Hash`,
   `proposalId/Hash`, `contextHash`, `objectiveId/Hash`, `reasoningInputId`, `requestId`,
   `objective` ; le tenant canonique vient **uniquement** du `principal.tenantId`.
6. **Conditions de refus** : `AUTH_REQUIRED`, `NO_ACCEPTED_PLAN`, `TENANT_INVALID`,
   `ACCEPTED_PLAN_ABSENT`, `NOT_AN_ACCEPTED_PLAN`, `ACCEPTED_PLAN_HASH_MISMATCH`,
   `ACCEPTED_PLAN_ID_MISMATCH`, `PLAN_TENANT_MISMATCH`, `EMPTY_PLAN`, `STEP_MALFORMED`,
   `OBJECTIVE_BINDING_MISMATCH`, `CONTEXT_HASH_MISMATCH`, `REQUEST_ID_MISMATCH`.
7. **F82 appelable directement avec le résultat contractuel existant ?** **OUI** — la seam prend
   le plan accepté tel quel, sans transformation.
8. **Une mince composition de service est-elle réellement nécessaire ?** **NON** — elle existe
   déjà (`materializePlanFromAccepted`). Aucun nouveau code requis.

## 4. DÉCISION DE RÉUTILISATION

La frontière est présente, saine, unique et déjà gardée (`14aq`). Créer un adaptateur F93 aurait
**dupliqué** l'autorité unique de matérialisation, en violation de la doctrine (§5/§11). Décision :
**RÉUTILISATION TOTALE, zéro code de production.** Les valeurs cibles `NEW_* = 0` sont atteintes et
vérifiées par scan (un seul exportateur par symbole, aucun fichier/symbole « F93 », seam pure).

## 5. CONTRAT D'ENTRÉE / SORTIE (réel)

Entrée (seam F93) : `PlanMaterializationParams { plan: AcceptedCognitivePlan | null; capabilities: readonly CapabilityReference[]; objective?; reasoningInput?; principal: Principal | null }`.

Sortie : `ExecutionCandidateResult { ok, candidate, errors }`, `candidate` portant
`representation: "EXECUTION_CANDIDATE"`, `version: "f82.1"`, `candidateId`/`candidateHash`
composés via l'**unique** `hashContent` (F18) à partir de **identités préexistantes**. Le candidat
ne porte **aucun** `goalId`, `limits`, `authorization`, `permission`, `executionToken`, `approval`,
`agentRunId`. Statut de préparation observationnel `READY | PARTIAL | NOT_READY` — jamais un
`AUTHORIZED`. `proposalToPlan` n'est **jamais** appelé.

Distinctions préservées : `PlanProposal ≠ AcceptedCognitivePlan ≠ ExecutionCandidate ≠
ExecutionAuthorization ≠ Execution`.

## 6. FICHIERS CRÉÉS / MODIFIÉS

| Fichier | Type | Lignes |
|---|---|---|
| `tests/unit/architecture.test.mjs` | modifié — garde **`14bb`** ajoutée après `14ba` | +76 |
| `tests/unit/foundation-93-plan-materialization-boundary.test.mjs` | créé — matrice A–P | 292 |
| `tests/integration/foundation-93-plan-materialization-boundary.test.mjs` | créé — chaîne réelle F82→F93 | 382 |
| `logs/p93_live_proof.json` | créé — preuve live (20/20) | — |
| `docs/_f93_full_int.txt` | créé — relevé de balayage intégration | — |
| `_scratch_f93_probe.mjs` | conservé — script de preuve reproductible | 323 |

**Aucun fichier de production créé ou modifié** (change surface confirmée : dernier fichier de
production touché `reasoning-input-reentry.ts @ 06:20`, **antérieur** au travail F93 `@ 08:25`).

## 7. INTÉGRITÉ ET PROVENANCE

- Le gate rejette tout objet qui n'est pas `ACCEPTED_PLAN` ; un `PlanProposal` brut → `NOT_AN_ACCEPTED_PLAN`.
- L'intégrité du plan accepté est **recalculée** avec les autorités F81 (pas de recompute silencieux,
  pas de seconde autorité de hash).
- La provenance fait partie du contenu haché du plan accepté : modifier `plan.provenance` casse
  le hash → refus. F93 **ne supprime aucune donnée de provenance** pour contourner une incompatibilité ;
  l'identité du candidat reste liée à l'instance de plan accepté (limite héritée de F92, déclarée §9).

## 8. TESTS

### 8.1 Unitaires — `tests/unit/foundation-93-plan-materialization-boundary.test.mjs` (A–P, 16/16)

Construits sur le **vrai handoff F92→F93** : le plan accepté est produit par la seam
`acceptPlanFromReasoning`, puis matérialisé **tel quel** par la seam `materializePlanFromAccepted`.

| Cas | Attendu | Résultat |
|---|---|---|
| A plan accepté valide → candidat | `ok:true`, `EXECUTION_CANDIDATE`, bound | PASS |
| B résultat F81 absent | `NO_ACCEPTED_PLAN` / `ACCEPTED_PLAN_ABSENT` | PASS |
| C `ok:false` (plan:null) | refus, jamais candidat forgé | PASS |
| D objet non-`ACCEPTED_PLAN` (proposal brute) | `NOT_AN_ACCEPTED_PLAN` | PASS |
| E plan altéré (hash) | `ACCEPTED_PLAN_HASH_MISMATCH` | PASS |
| F identité altérée (id) | `ACCEPTED_PLAN_ID_MISMATCH` | PASS |
| G tenant incorrect | `PLAN_TENANT_MISMATCH` / `TENANT_INVALID` | PASS |
| H principal absent | `AUTH_REQUIRED` | PASS |
| I provenance incohérente | casse le hash ; préservée sinon | PASS |
| J identité préservée | candidat bound au plan/objective/input | PASS |
| K déterminisme | `candidateId`/`Hash` identiques | PASS |
| L zéro planner/LLM | sync, pur, sans dépendance modèle | PASS |
| M zéro autorisation | aucun champ d'grant, jamais `AUTHORIZED` | PASS |
| N zéro exécution | résultat = `{ok,candidate,errors}` seulement | PASS |
| O aucune boucle | 5 matérialisations = identiques, 0 appel | PASS |
| P pas de 2ᵉ contrat/moteur | seam ≡ gate (même `candidateId`) | PASS |

### 8.2 Intégration — `tests/integration/foundation-93-plan-materialization-boundary.test.mjs`

Chaîne **réelle** : F82→F83→F84→F85→F86→F87→F88(ACCEPT)→F89→F90→F91→**F92(acceptation)**→
**F93(matérialisation)**→STOP. Suite 1 déterministe (autorités réelles + runtime mémoire réel +
fournisseur d'enregistrement étiqueté) : **6 tests / 5 PASS / 0 FAIL / 1 SKIP**. Suite 2 modèle réel :
**SKIP honnête** (`modelAvailable=false`), jamais présenté comme PASS.

## 9. EFFETS DE BORD (mesurés autour de la seule matérialisation)

```text
planner_calls_delta      = 0
llm_calls_delta          = 0
authorization_calls_delta = 0
runs_delta / agent_runs_delta = 0
tool_exec_delta / executions_delta = 0
events_delta             = 0
tenants_delta            = 0
```

F82 est **PURE** (aucun argument store, aucune écriture) : la chaîne `store.counts()` ne bouge pas,
ce qui **prouve l'absence d'écriture** (§13). Aucune table/migration/persistance créée.

**Limite héritée de F92** : l'identité du plan accepté (et donc du candidat) dépend de l'instance
de proposition et de sa provenance ; deux propositions sémantiquement identiques mais d'instances
différentes produisent des `acceptedPlanId`/`candidateId` différents. F93 **préserve** ce
comportement, n'invente pas de nouvelle autorité d'identité.

## 10. GARDE ARCHITECTURAL

Garde la plus élevée réellement présente avant F93 : **`14ba`** (F92). `14bb` était absent
(énuméré : 53 gardes, dernier `14ba`). Ajout de **`14bb`** → **54 gardes**, réellement chargée et
exécutée. Elle protège : une seule autorité de matérialisation ; aucun contrat/moteur concurrent ;
aucune matérialisation implicite (ni la seam ni le contrat F81 n'appellent F82 ; aucun consommateur
de production ; aucune route HTTP) ; exigence d'un plan `ACCEPTED_PLAN` valide avec intégrité F81
réutilisée ; seam zéro-LLM/zéro-planner ouvrant **aucune** porte F83/F84 ; aucune seconde autorité
de hash ; candidat inertes non-autorisant ; barrel unique sans artéfact F93.

## 11. RÉGRESSION (10 items, sans masque)

| # | Item | Résultat |
|---|---|---|
| 1 | `tsc -b` | **exit 0** |
| 2 | Tous les guards d'architecture | **54 / 54** (dont `14bb`) |
| 3 | Tests unitaires F93 | **16 / 16** |
| 4 | Tests F81 & F82 concernés | F81 int **6/0/2** ; F82 int **7/0/2** ; unit F81+F82 dans le balayage complet |
| 5 | Régression F74→F93 | bande 74→93 **0 fail** (skips model-only) |
| 6 | Régression F84→F93 | bande 84→93 **0 fail** |
| 7 | Intégration pertinente | F82/F92/F93 verts |
| 8 | Tests DB | **NOT APPLICABLE** — F82 est pure (prouvé : compteurs store inchangés, aucun accès fs/env/db) |
| 9 | Scans sécurité + duplication | un seul exportateur/symbole ; zéro fichier-symbole « F93 » ; seam pure ; **secret-scan : seul hit = fixture synthétique préexistant du guard `14d` (`architecture.test.mjs:128`)**, non introduit par F93 |
| 10 | Change surface | **aucun fichier de production touché** (dernier `06:20` < travail F93 `08:25`) |

Balayage intégration complet (séquentiel) : **629 tests / 573 pass / 5 fail / 51 skip**. Les 5 échecs
sont **cantonnés** à `boot.test.mjs` (1, `ECONNREFUSED ::1:11434`) et `foundation-45-ai.test.mjs`
(4, `AI_UNAVAILABLE` / `OLLAMA_UNAVAILABLE`) — problèmes **environnementaux préexistants** documentés
depuis F91/F92, non masqués, non convertis en PASS, sans lien avec F93.

Balayage unitaire complet : **1577 tests / 1574 pass / 0 fail / 3 skip**.

## 12. PREUVE LIVE

`logs/p93_live_proof.json` — **20 assertions / 20 PASS / verdict A**.

Chaîne réelle :
```text
f91_proposal_id      = prop_64915697b875b41ba827729c
f92_accepted_plan_id = accepted_plan_91b99d2aa943f45f65faa05f
f93_candidate_id     = execution_candidate_b3930b6889bcc41ac2b415b5  (readiness = READY)
stopped_at_execution_candidate = true
```
Cross-validations : `seam_equals_contract_gate = true`, `fresh_process_candidate_reconstruction = true`,
`no_production_auto_materialization = true`. Refus canoniques enregistrés (absent, proposal brute,
altéré, tenant étranger, principal absent), tous à coût zéro.

## 13. GIT ET VÉRACITÉ

Sondage réel : `git rev-parse --is-inside-work-tree` → **exit 128**, le workspace n'est pas un dépôt.

```text
GIT_AUDIT = BLOCKED
```

Jamais converti en PASS. Le **change surface** (filesystem/mtimes) sert de substitut **déclaré**,
présenté comme tel, non comme un audit Git équivalent.

## 14. LIMITES ET SKIPS (honnêtes)

- Modèle Ollama **non disponible** (`backendReachable=true`, `modelAvailable=false`) : la proposition
  réelle de bout en bout n'est **pas** prouvée ; la proposition de la chaîne provient d'un fournisseur
  d'enregistrement **étiqueté (mock)** ; le **décisionnel** de matérialisation est quant à lui
  indépendant du modèle et a été réellement exécuté (y compris dans un processus neuf).
- La Suite 2 d'intégration est un **SKIP** honnête, jamais un PASS fabulé.
- Identité du candidat liée à l'instance de plan accepté (provenance) — comportement préservé, déclaré.
- `GIT_AUDIT = BLOCKED` (non un dépôt).
- Tests DB **NOT APPLICABLE** (F82 pure).

## 15. CRITÈRES DU VERDICT A

| # | Critère | État |
|---|---|---|
| 1 | Autorité canonique F82 identifiée | OUI |
| 2 | F93 réutilise F82 sans duplication | OUI (NEW_* = 0, zéro production) |
| 3 | Un plan accepté valide est exigé | OUI (`representation` + intégrité F81) |
| 4 | Intégrité / provenance / tenant contrôlés | OUI |
| 5 | Identité préservée selon contrats | OUI |
| 6 | Aucune planification supplémentaire | OUI (deltas 0) |
| 7 | Aucune autorisation ni exécution | OUI (aucune porte F83/F84) |
| 8 | Tests et guards réellement exécutés | OUI (14bb chargé/vert) |
| 9 | Preuves et rapports concordants | OUI |
| 10 | Régressions satisfaisantes | OUI (échecs = environnement préexistant) |
| 11 | Limites honnêtement documentées | OUI |

**VERDICT = A — COMPLETE.**

---

```text
NEXT_FOUNDATION = FOUNDATION-94 (NON ENGAGÉE)
STOP
```
