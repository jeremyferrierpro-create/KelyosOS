# FOUNDATION-101 — Rapport d'audit de frontière

**Frontière auditée :** `ReasoningRequest (F78) → ReasoningInput (F90) → STOP`
**Rôle :** Lead Software Architect / ingénieur QA — systèmes cognitifs gouvernés
**Workspace :** `C:\Users\jerem\Desktop\OS2`
**Date :** 2026-10-09

---

## 1. Statut et verdict

- **Statut :** `COMPLETE`
- **Verdict :** `A`
- **Décision :** `REUSE` (Cas 1 — F90 est déjà conforme)
- **Modification de production :** AUCUNE. Frontière validée en réutilisant l'autorité F79 existante.
- **Arrêt :** exactement à `ReasoningInput`. F91 (planner) n'est ni atteint, ni implémenté.

Question centrale (§3) : « Le système possède-t-il déjà une autorité F90 unique, correcte,
fail-closed et suffisamment testée pour transformer une `ReasoningRequest` valide en
`ReasoningInput` sans franchir la frontière du planner ? » → **OUI**, démontré.

## 2. Frontière exacte auditée

`F82 materialize → F83 authorize → F84 execute → F85 close outcome → F86 consume → F87 propose →
F88 accept → F76 accepted objective → F89 explicit re-entry → F78 ReasoningRequest → F90 boundary →
ReasoningInput → STOP`.

La phase 101 ne couvre QUE le segment `ReasoningRequest → ReasoningInput → STOP`. Le contexte
FOUNDATION-100 (F88/F76 → F89 → ReasoningRequest) a été **revérifié**, pas supposé.

## 3. Décision : `REUSE`

F90 (`materializeReentryReasoningInput`) est un **mince compositeur** de l'autorité F79 existante :
il délègue intégralement l'assemblage, la validation, l'intégrité (re-dérivation des hash), le lien
tenant, la fidélité request↔objectif et la gate READY-only à `assembleReasoningInput` →
`buildReasoningInput`. Aucune seconde autorité n'a été créée. Aucun correctif minimal n'est nécessaire :
aucune non-conformité démontrée. `NEW_* = 0`.

## 4. Tableau complet des déterminations `EXISTING_*`

| # | Propriété | Réponse | Preuve concrète | Fichiers |
|---|-----------|---------|-----------------|----------|
| 1 | `EXISTING_REASONING_REQUEST_CONTRACT` | YES | `toReasoningRequest` + type `ReasoningRequest` + `deriveReasoningRequestId`/`computeReasoningRequestHash` existent et sont canoniques | `packages/contracts/src/cognitive.ts` |
| 2 | `EXISTING_SINGLE_REASONING_INPUT_AUTHORITY` | YES | garde `14bj` : `buildReasoningInput` exporté par **un seul** fichier (`cognitive.ts`) ; `assembleReasoningInput` par **un seul** (`reasoning-input.ts`) ; aucun module `api` ne redéfinit `buildReasoningInput` | `cognitive.ts`, `reasoning-input.ts` |
| 3 | `EXISTING_CANONICAL_CONSTRUCTION` | YES | sortie F90 `deepEqual` à un `assembleReasoningInput` DIRECT (F90 == F79) | `foundation-101` int test 2 ; preuve live `singleAuthorityF90IsF79` |
| 4 | `EXISTING_INPUT_VALIDATION` | YES | `validateReasoningInput` (F79 companion) atteste l'input ADMIS (`ok=true`, `state=READY`) | `cognitive.ts` L3719 ; F101 unit A, int 1 |
| 5 | `EXISTING_FAIL_CLOSED_INVALID_INPUT` | YES | échelle AUTH_REQUIRED / REQUEST_ABSENT / OBJECTIVE_ABSENT / CONTEXT_ABSENT + refus intégrité/tenant F79 | F101 unit E/F/G ; F90 unit B/C |
| 6 | `EXISTING_OBJECTIVE_ID_PRESERVATION` | YES | `input.reasoningRequest.objectiveId === objective.objectiveId` (non re-dérivé) | F101 unit B ; int 1 |
| 7 | `EXISTING_PROVENANCE_PRESERVATION` | YES | provenance du request (dont `sourceRef`) conservée VERBATIM sur l'input | F101 unit C ; F90 int 1 (sourceRef=proposalId) |
| 8 | `EXISTING_TENANT_BOUNDARY` | YES | tenant issu du SEUL principal ; stack étranger refusé `REQUEST_TENANT_MISMATCH` | F101 unit H ; F90 unit D |
| 9 | `EXISTING_CONTEXT_AND_CONSTRAINT_PRESERVATION` | YES | `cognitiveContext` (constraints incluses) réutilisé VERBATIM ; readiness porté, jamais upgradé | F101 unit D/N |
| 10 | `EXISTING_NO_PARALLEL_CONVERTER` | YES | F90 n'appelle jamais `buildReasoningInput` directement ; mono-chemin via `assembleReasoningInput` | garde `14ay` + `14bj` |
| 11 | `EXISTING_NO_IMPLICIT_PLANNER` | YES | aucun symbole planner dans le module F90 compilé ; aucune chaîne implicite | gardes `14az`/`14bj-c` ; preuve live `noPlannerFromF90` |
| 12 | `EXISTING_NO_EXECUTION_SIDE_EFFECT` | YES | deltas runs/events/executions/approvals/llm = **0** sur la frontière | preuve live `OBSERVED_ZERO` |
| 13 | `EXISTING_F78_TO_F90_COMPATIBILITY` | YES | vraie `ReasoningRequest` F89 → F90 → `ReasoningInput` conforme via F79 | F101 int 1/2 |
| 14 | `EXISTING_F90_TEST_COVERAGE` | YES | F90 unit (16) + F90 int + F101 unit (13) + F101 int (3) + gardes 14ay/14az/14bj | `tests/{unit,integration}` |
| 15 | `EXISTING_ARCHITECTURE_GUARD` | YES | `14ay` (interne F90), `14az` (isolation planner), **+** `14bj` (registre frontalière) | `tests/unit/architecture.test.mjs` |
| 16 | `EXISTING_LIVE_PROOF_CAPABILITY` | YES | preuve live sur véritables autorités → `logs/p101_live_proof.json` verdict PASS | `_scratch_f101_probe.mjs` |

## 5. Fichiers, types, fonctions et autorités inspectés

- **F78 :** `toReasoningRequest`, `deriveReasoningRequestId`, `computeReasoningRequestHash`, type `ReasoningRequest`.
- **F74 :** `validateCognitiveObjective` (pré-réentrée).
- **F76/F88 :** acceptation canonique puis objectif accepté (chaîne réelle F82→F88).
- **F89 :** `reenterAcceptedObjectiveForReasoning` (`services/api/src/reasoning-reentry.ts`).
- **F90 :** `materializeReentryReasoningInput` (`services/api/src/reasoning-input-reentry.ts`, 355 l.) — échelle fail-closed L261→L275, délégation L283-289, DTO L295-322.
- **F79 :** `assembleReasoningInput` (`reasoning-input.ts` L46), `buildReasoningInput` (`cognitive.ts` L3560), `validateReasoningInput` (`cognitive.ts` L3719), `deriveReasoningInputId`/`computeReasoningInputHash`.
- **F91 (contrôle de non-franchissement) :** `planFromReasoningInput`/`proposeCognitivePlan` — **non atteints**.
- **Gardes :** `14ay` (interne F90), `14az` (F90↛planner + mono-frontière planner).
- **Tests :** suites unit/integration FOUNDATION-90 et -100.

## 6. Fichiers créés et modifiés (par catégorie)

- **Production créée :** 0.
- **Production modifiée :** 0.
- **Tests créés :** `tests/unit/foundation-101-reasoning-request-to-input.test.mjs` (13 tests), `tests/integration/foundation-101-reasoning-request-to-input.test.mjs` (3 tests).
- **Gardes modifiées :** `tests/unit/architecture.test.mjs` — ajout de la garde **`14bj`** (+1 garde registre, 61→62).
- **Preuves / rapports générés :** `logs/p101_live_proof.json`, `_scratch_f101_probe.mjs`, captures `docs/_f101_unit_full.txt` / `docs/_f101_int_full.txt`, le présent rapport et `docs/architecture/kelyos_vnext_foundation_101.json`.

## 7. Tests ciblés et résultats exacts

- **F101 unit :** 13 tests → **13 pass / 0 fail / 0 skipped**.
- **F101 integration :** 3 tests (chaîne réelle F84→F90 + attestation `validateReasoningInput`) → **3 pass / 0 fail / 0 skipped** (conversion indépendante du LLM).
- **Bande de référence F90+F100 (avant/après) :** unit 32/32 ; integration 11 tests / 9 pass / 2 skipped (Ollama).

## 8. Résultats des gardes et de la compilation

- **Garde d'architecture :** suite `architecture.test.mjs` → **62 tests / 62 pass / 0 fail** (inclut la nouvelle `14bj`).
- **`tsc -b` :** **exit 0** (aucune erreur), avant et après (les modifications sont en `.mjs`, hors graphe de compilation TS).

## 9. Régression globale

- **Suite unitaire complète :** **1701 tests / 1698 pass / 0 fail / 0 cancelled / 3 skipped**.
- **Suite d'intégration complète :** **670 tests / 607 pass / 5 fail / 58 skipped**.
- Les 5 échecs sont **exactement les échecs hérités** liés à l'environnement Ollama indisponible :
  `boot.test.mjs:15` (ECONNREFUSED `::1:11434`) ×1 et `foundation-45-ai.test.mjs:66/100/122/136`
  (`OLLAMA_UNAVAILABLE` / `AI_UNAVAILABLE`) ×4. **Aucun échec F101.**

## 10. Preuve live et ses limites

Chaîne réelle exécutée : F82→F83→F84→F85→F86→F87→F88→F76→F89 (explicite) → `ReasoningRequest`
→ F90 → `ReasoningInput` ADMIS, attesté par `validateReasoningInput` (`ok=true`, `state=READY`).
Verdict **PASS**. Limites : la conversion F78→F90 ne requiert aucun LLM (Ollama non nécessaire pour
cette frontière) ; les compteurs spécifiques F89/F90/F91/planner n'existent pas (voir §11).

## 11. Effets observés et mesures non instrumentées

- `OBSERVED_ZERO` : deltas store/gateway sur la frontière — runs 0, events 0, executions 0, approvals 0, llm 0.
- `OBSERVED` : requestId/objectiveId/provenance.sourceRef/tenant/reason = `REASONING_INPUT_ADMITTED_VIA_F79`.
- `BEHAVIORALLY_PROVEN` : F90 sortie == `assembleReasoningInput` direct (mono-autorité, NEW_AUTHORITY=0).
- `STRUCTURALLY_PROVEN` : absence de chemin planner/exécution/LLM dans le module F90 compilé.
- `NOT_INSTRUMENTED` : aucun compteur runtime dédié pour appels planner / F89 / F90 / F91. **Ces absences
  ne sont PAS présentées comme des compteurs runtime nuls** — elles sont prouvées structurellement et
  comportementalement uniquement.

## 12. Échecs hérités, nouveaux échecs et limitations environnementales

- **Nouveaux échecs :** 0.
- **Échecs hérités :** 5 (Ollama `:11434` indisponible) — cause confirmée, identiques à ceux documentés en FOUNDATION-100.
- **Limitations environnementales :** modèle LLM absent → les tests de SOURCE en chaîne réelle complète qui exigent un modèle sont `skipped` (skip ≠ PASS), jamais maquillés.

## 13. État réel de Git

`.git` présent ; `git rev-list --count HEAD` → `fatal: unknown revision` (**0 commit**) ; `git ls-files` →
**0 fichier suivi**. → **`GIT_AUDIT = BLOCKED`**. Aucun commit n'a été créé pour masquer cette limitation ;
les dates de modification ne tiennent pas lieu de diff Git.

## 14. Invariants garantis

- Une seule autorité canonique `ReasoningRequest → ReasoningInput` (F79) — garde `14bj`.
- Aucune acceptation implicite d'objectif ; aucune conversion parallèle concurrente.
- Provenance conservée sans suppression silencieuse ; tenant issu du seul principal authentifié.
- Aucun déclenchement implicite du planner ; aucune exécution automatique ; aucun appel LLM ajouté.
- Aucune écriture persistante sur la frontière ; aucun mock présenté comme preuve ; aucun skip présenté comme PASS.
- Aucune modification de production ; aucun élargissement au-delà de F90.

## 15. Risques et points restant à traiter

- Les compteurs d'appels planner/F89/F90/F91 ne sont pas instrumentés au runtime : la non-traversée reste
  prouvée structurellement + comportementalement, pas par compteur. Un compteur dédié serait un renforcement
  futur optionnel (HORS périmètre F101).
- L'environnement Ollama reste indisponible : les chaînes SOURCE réelles complètes sont `skipped`, non prouvées en live.

## 16. Verdict final et étape suivante

F90 est conforme, unique, fail-closed et suffisamment testé/gardé pour la frontière
`ReasoningRequest → ReasoningInput`. Verdict **A**, décision **REUSE**, production inchangée.

Étape suivante PROPOSÉE (non engagée) : **FOUNDATION-102** — `ReasoningInput → Planner (F91)`.

---

```
FOUNDATION-101 = COMPLETE
VERDICT = A
DECISION = REUSE
PRODUCTION_FILES_CREATED = 0
PRODUCTION_FILES_MODIFIED = 0
TARGETED_TESTS = unit 13/13 pass 0 fail ; integration 3/3 pass 0 fail ; architecture guard 14bj pass (62/62)
TSC_BUILD = exit 0 (no errors)
FULL_UNIT_REGRESSION = 1701 tests / 1698 pass / 0 fail / 0 cancelled / 3 skipped
FULL_INTEGRATION_REGRESSION = 670 tests / 607 pass / 5 fail (all inherited: Ollama :11434 unavailable) / 58 skipped
LIVE_PROOF = PASS -> logs/p101_live_proof.json (ReasoningRequest -> F90 -> ReasoningInput -> STOP ; deltas 0 ; validator attested)
GIT_AUDIT = BLOCKED (.git present, 0 commit, 0 tracked file)
NEXT_FOUNDATION = FOUNDATION-102 (NON ENGAGÉE)
STOP
```
