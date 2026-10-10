# FOUNDATION-91 — REASONING INPUT → PLANNER BOUNDARY — REPORT

```text
FOUNDATION-91
STATUS = COMPLETE
VERDICT = A
```

STOP honoré (`NEXT_FOUNDATION = FOUNDATION-92` — NON ENGAGÉE).

Date : 2026-10-09 · Dépôt : `C:\Users\jerem\Desktop\OS2` · Rôle : Lead Architect / Senior Full-Stack Engineer (KelyOS vNext)

Doctrine de la session : inspect → plan → implement → test → verify → report → STOP · reuse before create · proof before claim · fail-closed · une seule autorité par concept · jamais un skip transformé en PASS.

---

## 1. Mission

Étudier, puis **si les conditions architecturales sont réunies** implémenter la plus petite frontière permettant de transmettre un `ReasoningInput` valide à l'autorité de planification existante de **F80**, puis **s'arrêter** au résultat contractuel (`PlanProposal`).

Chaîne cible (§2) : `Accepted CognitiveObjective → F89 ReasoningRequest → F90 / F79 ReasoningInput → F91 → F80 planner → PlanProposal → STOP`.

F91 **NE DOIT PAS** : créer un second planner / une seconde autorité de planification / un second client Ollama ; accepter automatiquement un plan (contourner F81) ; créer une `ExecutionCandidate` (F82) ; autoriser (F83) ; exécuter (F84) ; enregistrer un outcome (F85) ; enchaîner `F91 → F81 → F82 → F83 → F84 → F85` ; déclencher une continuation (F87–F90).

## 2. Inspection avant modification (réelle)

Autorités lues dans le code source, non supposées :

- **F79 / F90** : `packages/contracts/src/cognitive.ts` `buildReasoningInput` / `validateReasoningInput` ; `services/api/src/reasoning-input.ts :: assembleReasoningInput` ; `services/api/src/reasoning-input-reentry.ts :: materializeReentryReasoningInput` (sortie = `ReasoningInput` F79, marqué `neverCallsPlanner`).
- **F80 (LA frontière ciblée — déjà existante)** : `services/api/src/reasoning-input-planner.ts :: planFromReasoningInput(deps, params)` — **mince compositeur** qui (1) exige un principal authentifié (tenant), (2) valide l'intégrité via `validateReasoningInput` (F79), (3) applique la **gate READY-only** (BLOCKED_CONFLICT / INSUFFICIENT_EVIDENCE halt WITHOUT calling the planner, never upgraded), (4) vérifie la fidélité objectif↔input via `validateCognitiveObjective` + `computeObjectiveHash` (F74), (5) délègue à **l'unique cœur de planification** `proposeCognitivePlan` (F80), puis **STOP** au `PlanProposal` validé.
- **Cœur planner F80 / intégration LLM F61** : `services/api/src/cognitive-planner.ts :: proposeCognitivePlan` (prompt builder unique, `AIGateway` seule frontière, `validatePlanProposal` déterministe F60, fail-closed). `runCognitiveAgent` réutilise le MÊME cœur (aucun planner parallèle).
- **F60** : `packages/contracts/src/planner.ts` `PlanProposal`, `validatePlanProposal`, `planProposalIdFor`, `computeProposalHash` (contrat de sortie EXISTANT).
- **F81 (comprise seulement)** : `packages/contracts/src/plan-acceptance.ts :: acceptPlanProposal` — l'acceptation reste AVAL et n'est jamais appelée par F91.
- **Preuves/tests** : F80 unit/integration (`foundation-80-planner-boundary`), F81–F89 integration appellent **déjà** `planFromReasoningInput` comme chemin de planification réel.
- **Garde d'architecture** : dernier guard réellement présent après F90 = **14ay** (F90) ; guard du boundary F80 existant = **14ao** (`tests/unit/architecture.test.mjs:1374`).

## 3. Question architecturale obligatoire (§4)

```text
EXISTING_PLANNER_AUTHORITY        = YES   (proposeCognitivePlan — cœur de planification unique F80)
EXISTING_REASONING_INPUT_CONSUMER = YES   (planFromReasoningInput — frontière F79→F80 existante)
EXISTING_PLAN_PROPOSAL_CONTRACT   = YES   (PlanProposal F60, packages/contracts/src/planner.ts)
EXISTING_READINESS_GATE           = YES   (gate READY-only dans planFromReasoningInput, réutilise validateReasoningInput/F73)
```

L'autorité qui **consomme réellement** le `ReasoningInput` est `services/api/src/reasoning-input-planner.ts :: planFromReasoningInput`, qui délègue à `cognitive-planner.ts :: proposeCognitivePlan`. Le type exact de résultat est `ReasoningPlanResult` (DTO de service) portant le `PlanProposal` F60 existant.

## 4. Décision de réutilisation (§5 / §109 / §111)

**La frontière demandée par F91 EXISTE DÉJÀ** (créée à F80, gardée par 14ao, exercée par les suites F80 et F81–F89). `planFromReasoningInput` reçoit déjà un `ReasoningInput` READY : **aucun adaptateur inutile n'est créé** (§4/§109). Créer une seconde frontière aurait été une **violation de doctrine** (autorités de planification dupliquées).

```text
NEW_CONTRACT = 0 · NEW_AUTHORITY = 0 · NEW_PLANNER = 0 · NEW_EXECUTION_DOOR = 0
```

Aucun nouveau planner, second client Ollama, contrat de plan, ou système parallèle de validation. **Aucun fichier de production créé.**

## 5. Frontière exploitée (préexistante, vérifiée)

`planFromReasoningInput(deps, { reasoningInput, objective, principal, traceId, profile })` → `ReasoningPlanResult { ok, status, proposal, contextHash, errors }`. Ordre fail-closed : principal → intégrité F79 → gate READY → fidélité objectif↔input → `proposeCognitivePlan` (gateway gouverné unique, `validatePlanProposal` F60) → `PlanProposal` → **STOP**. `PLAN PROPOSAL ≠ ACCEPTED PLAN` : aucune acceptation F81, aucune exécution.

## 6. Change surface (filesystem — substitut à l'audit Git)

Créés :
- `tests/unit/foundation-91-planner-boundary.test.mjs` — 14 tests isolés (gateway d'enregistrement **explicitement identifié comme mock**, §11/§274) — cas A–O.
- `tests/integration/foundation-91-planner-boundary.test.mjs` — chaîne réelle F88→F89→F90→F91 (Suite 1 déterministe + Suite 2 Ollama réel, skip honnête).
- `logs/p91_live_proof.json` — preuve live (12 assertions, toutes vraies).
- `_scratch_f91_probe.mjs` — reproducteur de la preuve live.
- `docs/architecture/FOUNDATION-91-REPORT.md` · `docs/architecture/kelyos_vnext_foundation_91.json`.

Modifiés :
- `tests/unit/architecture.test.mjs` — ajout du guard **14az** (verrou de périmètre F91).

Production : **aucun fichier créé ni modifié** (réutilisation de la frontière F80 existante).

## 7. Garde d'architecture ajoutée (§14)

**14az** (après 14ay) vérifie : (1) **exactement une** frontière ReasoningInput→planner (`reasoning-input-planner.ts`) et **exactement un** cœur de planification (`cognitive-planner.ts`) ; (2) F91 n'a créé **aucun** nouveau fichier de frontière planner ; (3) le compositeur F90 **ne chaîne jamais** au planner (`planFromReasoningInput`/`proposeCognitivePlan` absents) — pas de boucle ; (4) la frontière planner **n'accepte/matérialise/autorise/exécute** jamais (F81–F84) et n'ouvre **aucun** gateway/LLM parallèle ; (5) **aucun** nouveau contrat `PlanProposal` ni export F91 dans le barrel. Guard réellement exécuté par la suite d'architecture (52/52).

## 8. Tests et résultats

Suite unit F91 (14/14, gateway mock étiqueté) : **A** input F90 → proposition validée ; **B** input absent/malformé refusé (0 appel) ; **C** readiness insuffisante refusée avant planification ; **D** tenant étranger refusé ; **E** principal absent refusé (AUTH_REQUIRED) ; **F** intégrité invalide refusée ; **G** provenance préservée (objectif = projection du request F90) ; **H** résultat validé par `validatePlanProposal` F60 ; **I** sortie invalide (outil halluciné) refusée, aucune proposition fabriquée ; **J/K** aucune acceptation/autorisation/exécution (DTO = proposition seule) ; **L** pas de boucle (1 appel gateway par entrée, reconstruction déterministe) ; **M** indisponibilité du modèle traitée explicitement (LLM_UNAVAILABLE, proposition nulle) ; **N** erreur transport sans contournement ; **O** deltas planner/LLM (admissible = 1, refus = 0).

Suite integration F91 (Suite 1 déterministe 4/4 + Suite 2 **skip honnête**) : **A** un vrai `ReasoningInput` F90 est admissible et pilote le planner existant → `PlanProposal` validé, bound au `contextHash` F90 ; **R** input F90 == `assembleReasoningInput` direct (même binding) ; **P** le contexte F90 atteint le prompt comme DATA non fiable ; **D/E/F** refus fail-closed avant le planner (0 appel LLM, 0 delta store).

## 9. Appels réels planner / LLM et deltas (§8/§9/§13)

Preuve live (`logs/p91_live_proof.json`, fournisseur d'enregistrement étiqueté pour la mesure déterministe) :

```text
planner_calls_delta = 1 · llm_calls_delta = 1   (une seule inférence gouvernée vers le cœur F80)
runs_delta = 0 · executions_delta = 0 · events_delta = 0 · approvals_delta = 0   (aucune porte d'exécution)
```

`delta_basis` : `store.counts() = {tenants,runs,events,approvals,executions}` ; les outcomes ne sont pas un compteur du store et F91 n'invoque aucune autorité productrice d'outcome → tous les deltas mesurables d'exécution métier sont 0.

**Disponibilité du modèle (honnête)** : `backendReachable = true`, `modelAvailable = false` (aucun modèle Ollama installé, `tags = []`). L'inférence modèle **réelle** N'A PAS été exécutée ; la Suite 2 Ollama réel est un **skip honnête** (jamais présenté comme un PASS runtime), et la mécanique de frontière est prouvée par le fournisseur d'enregistrement identifié comme mock.

## 10. Régression (§15)

- `tsc -b` : **exit 0**.
- Gardes d'architecture : **52/52** (dont nouveau 14az).
- Unit F91 : **14/14**.
- Suite unitaire complète : **1543 tests, 1540 pass, 0 fail, 3 skips préexistants**.
- Chaîne integration F80→F91 : **76 tests, 61 pass, 0 fail, 15 skips** (tous des suites réel-LLM légitimement bloquées faute de modèle installé).
- Échecs d'environnement PRÉEXISTANTS sans lien avec F91 : `boot.test.mjs` (`ECONNREFUSED :11434` — backend Ollama éteint) et `foundation-45-ai.test.mjs` (`503 OLLAMA_UNAVAILABLE` — aucun modèle installé). Ces suites exigent un backend/modèle réel actif et n'importent aucun artefact F91 ; déclarés, **non masqués**.
- **Tests Neon/DB : NOT APPLICABLE** — F91 n'ajoute aucune persistance. Substitué par la **reconstruction process-frais** du `ReasoningInput` F90 déterministe (§12/§17).

## 11. Invariants respectés

Réutilisation (0 nouveau planner/autorité/contrat/porte) · fail-closed · tenant depuis le principal authentifié uniquement · provenance préservée (F90 request/objectif/contexte liés au `PlanProposal` via `contextHash`) · proposition ≠ acceptation (F81 jamais appelé) · **zéro exécution** (compteurs à 0) · **absence de boucle** (F90 ne chaîne pas au planner ; une inférence par appel) · no-persistence (reconstruction process-frais) · `REASONING INPUT ≠ PLAN PROPOSAL ≠ ACCEPTED ≠ AUTHORIZED ≠ EXECUTED`.

## 12. Limites et skips déclarés

- `GIT_AUDIT = BLOCKED` — `git rev-parse --is-inside-work-tree` exit 128 (non-dépôt) ; **jamais** déclaré PASS ; change surface filesystem en substitut.
- Inférence modèle réelle **non exécutée** (aucun modèle installé) → Suite 2 Ollama = skip honnête ; la frontière est prouvée mécanistiquement par fournisseur d'enregistrement identifié mock (unitaires/isolés, §11) et par le chemin réel F88→F91 déterministe (intégration).

## 13. Critères du verdict A (§18)

Autorité réelle identifiée (`proposeCognitivePlan`) ✓ · frontière réutilisée sans duplication ✓ · préconditions appliquées (principal, intégrité, readiness READY-only, fidélité objectif) ✓ · résultat conforme au contrat réel (`PlanProposal` F60, `validatePlanProposal`) ✓ · aucune acceptation automatique (F81 jamais appelé) ✓ · aucune porte d'exécution (deltas 0) ✓ · aucun LLM parallèle (gateway unique via cœur F80) ✓ · tests et guards réellement exécutés (52/52, 14/14, intégrations) ✓ · preuve cohérente avec les rapports (12/12 assertions) ✓ · régressions satisfaisantes ✓ · limites/skips explicitement déclarés ✓.

## 14. Verdict

```text
FOUNDATION-91
STATUS = COMPLETE
VERDICT = A
```

`EXISTING_PLANNER_AUTHORITY = YES` : la frontière `ReasoningInput → F80 planner` est **déjà** l'autorité canonique unique `planFromReasoningInput` → `proposeCognitivePlan` → `PlanProposal`. F91 **n'a créé aucune production** (aucune duplication) et a prouvé, gardé (14az) et documenté le passage F90→F91→F80 en **STOP** à la `PlanProposal`.

---

`NEXT_FOUNDATION = FOUNDATION-92 (NON ENGAGÉE)`

**STOP** — Aucune action supplémentaire sans nouvelle instruction explicite. Ne pas accepter le plan. Ne pas autoriser ni exécuter.
