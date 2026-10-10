# FOUNDATION-90 — REASONING REQUEST → REASONING INPUT BOUNDARY — REPORT

```text
FOUNDATION-90
STATUS = COMPLETE
VERDICT = A
```

STOP honoré (`NEXT_FOUNDATION = FOUNDATION-91` — NON ENGAGÉE).

Date : 2026-10-09 · Dépôt : `C:\Users\jerem\Desktop\OS2` · Rôle : Lead Architect / Senior Full-Stack Engineer (KelyOS vNext)

Doctrine de la session : inspect → plan → implement → test → verify → report → STOP · reuse before create · proof before claim · fail-closed · une seule autorité par concept · jamais un skip transformé en PASS.

---

## 1. Mission

Déterminer, puis si nécessaire implémenter **la plus petite frontière gouvernée permettant à un `ReasoningRequest` valide (issu de la réentrée F89) de devenir un `ReasoningInput` valide**, en réutilisant **exclusivement** l'autorité existante de F79, et **s'arrêter immédiatement** après production/validation du `ReasoningInput`.

Chaîne attendue (§2) : `Accepted CognitiveObjective → F89 ReasoningRequest → F90 → F79 ReasoningInput → STOP`.

F90 **NE DOIT PAS** : appeler le planner / Ollama / un LLM ; créer/accepter un plan ; créer une `ExecutionCandidate` ; demander une autorisation ; exécuter ; créer un `AgentRun` / `ToolExecutor` ; créer une boucle de continuation ; rappeler F87/F88 ; transformer automatiquement `ReasoningInput` en `PlanProposal`.

## 2. Inspection avant modification (réelle)

Autorités lues dans le code source, non supposées :

- **F74 / F76 / F77** : `CognitiveObjective`, `validateCognitiveObjective`, `computeObjectiveHash` ; acquisition `ACCEPTED` (F76) portant `.provenance` (F75).
- **F78** : `packages/contracts/src/cognitive.ts:3300` `ReasoningRequest` ; `toReasoningRequest` (l.3388) — frontière Objective → Request, **générique** sur tout objectif post-F76.
- **F79 (LA frontière ciblée)** : `packages/contracts/src/cognitive.ts:3475` `ReasoningInput` ; `buildReasoningInput` (l.3560) ; `validateReasoningInput` (l.3719) ; compositeur de service `services/api/src/reasoning-input.ts :: assembleReasoningInput` (l.46) qui dérive le readiness via `evaluateCognitiveContextReadiness` puis délègue à `buildReasoningInput`.
- **F80** : planner (`reasoning-input-planner.ts`) — inspecté **uniquement** pour comprendre l'aval ; **jamais appelé** par F90.
- **F88 / F89** : `services/api/src/continuation-acceptance.ts` (objectif accepté + provenance) ; `services/api/src/reasoning-reentry.ts :: reenterAcceptedObjectiveForReasoning` (mince compositeur F78 produisant le `ReasoningRequest` d'entrée).
- **Garde d'architecture** : dernier guard réellement présent = **14ax** (F89) (`tests/unit/architecture.test.mjs:1958`).
- **Preuves/tests F74→F89**, F79 unit/integration, fixtures `buildCognitiveContext` / `evaluateCognitiveContextReadiness` : lus.

## 3. Question architecturale obligatoire (§4)

```text
EXISTING_REASONING_INPUT_AUTHORITY = YES
```

1. **Autorité canonique F79** = `buildReasoningInput` (contrat) + `validateReasoningInput` (contrat) + `assembleReasoningInput` (compositeur de service mince, ré-export du contrat).
2. **Fonction Request → Input déjà existante ?** OUI : `buildReasoningInput` / `assembleReasoningInput`. Elle consomme `reasoningRequest` **+** `objective` (F74) **+** `cognitiveContext` (F56) **+** `readiness` (F73) — car un `ReasoningRequest` est une projection **INERTE** qui ne porte pas le contexte.
3. **Générique ?** OUI — sur tout `ReasoningRequest` structurellement valide.
4. **Validation `ReasoningRequest` existante ?** OUI — `buildReasoningInput` re-dérive `requestId`/`requestHash` (preuve de falsification) et vérifie le lien tenant.
5. **Validation `ReasoningInput` existante ?** OUI — `validateReasoningInput`.
6. **Protection intégrité / hash ?** OUI — `hashContent` UNIQUE (F18) ; sous-hash request/context/readiness reconstruits ; gate READY-only déterministe.
7. **Protection tenant / provenance ?** OUI — contrôles cross-tenant + sous-vues (graph/resolution/conflicts) ; provenance transportée VERBATIM sur le request réutilisé.
8. **F90 peut-il composer l'autorité existante ?** OUI — F90 délègue **intégralement** à `assembleReasoningInput`.

## 4. Décision de réutilisation (§5)

`NEW_CONTRACT = 0`, `NEW_AUTHORITY = 0`. Aucune classe dupliquée créée (aucun `ContinuationReasoningInput` / `ReentryReasoningInput` / `F90ReasoningInput` / `AcceptedReasoningInput` / `ReasoningInputV2`). F90 = **mince compositeur** de service (précédent exact : F78 `buildReasoningRequest`, F79 `assembleReasoningInput`, F89 `reenterAcceptedObjectiveForReasoning`).

## 5. Frontière exacte F90 (§6)

`services/api/src/reasoning-input-reentry.ts :: materializeReentryReasoningInput(params) → ReasoningInputReentryResult`. **Fonction PURE** (aucune deps, aucun IO, aucune horloge, aucun aléa). Entrée : `ReasoningRequest` (F89) ; sortie : `ReasoningInput` (F79). Dénouements : `PRODUCED` | `BLOCKED_CONFLICT` | `INSUFFICIENT_EVIDENCE` | `REJECTED` — **alignés sur le `ReasoningInputStatus` F79**, aucun état parallèle inventé.

Ordre fail-closed **avant** délégation : principal authentifié (`AUTH_REQUIRED`) → `ReasoningRequest` présent (`REQUEST_ABSENT`) → objectif accepté présent (`OBJECTIVE_ABSENT`) → contexte présent (`CONTEXT_ABSENT`). Ces garde-fous de **présence** ne réimplémentent **aucune** règle métier : validation structurelle, intégrité (re-dérivation des hash), lien/cross-tenant, provenance, fidélité request↔objectif et **gate READY-only** sont **intégralement délégués** à `assembleReasoningInput` (→ `buildReasoningInput`). F90 n'appelle **jamais** `buildReasoningInput` directement (un seul compositeur).

## 6. ZERO-LLM / ZERO-PLANNER / ZERO-EXECUTION / NO-LOOP (§7/§14)

Le résultat DTO force structurellement à `0`/`false` : `llmCalls`, `plannerCalls`, `executionCalls`, `agentRuns`, `toolExecutions`, `outcomeDelta` ; `planProposalCreated` / `executionCandidateCreated` / `executionAuthorizationCreated`. Le module n'importe aucun gateway/provider/planner/executor ; ne rappelle ni F87/F88/F89 ; ne compose jamais l'entrée planner (`plannerInputFromReasoningInput`) ni F80. La chaîne s'arrête net : `ReasoningRequest → ReasoningInput → STOP`.

## 7. Intégrité / Tenant / Provenance / Déterminisme (§8/§10/§11/§12)

- **Intégrité** : un request falsifié ⇒ F79 re-dérive les empreintes et refuse (`REQUEST_ID_MISMATCH`/`REQUEST_HASH_MISMATCH`/`REQUEST_FIELDS_MISMATCH`).
- **Tenant** : `tenantId` = seule source le principal ; F79 confronte request/context/objectif (matrice §10 prouvée). Aucun second validateur de tenant.
- **Provenance** : F79 réutilise le request VERBATIM ⇒ `ReasoningInput.reasoningRequest.provenance` reste identique (continuation `sourceRef = proposalId` préservée). Aucune provenance F90 inventée.
- **Hash** : aucune nouvelle autorité ; le module n'appelle ni `createHash`/`hashContent` ni `computeReasoningInputHash`/`deriveReasoningInputId` (l'identité vient de F79).
- **Déterminisme** : même entrée valide ⇒ `ReasoningInput` `deepEqual`, `inputId`/`reasoningInputHash` stables.

## 8. Persistance (§13/§17)

`NEW_PERSISTENCE = 0` : F90 est une frontière de transformation/validation, pas une couche de stockage. Aucun test Neon d'écriture n'est **applicable** (F90 n'écrit rien) ; la durabilité est prouvée par **reconstruction en process frais** (§17) : le `ReasoningInput` est reconstruit dans un **processus node séparé** à partir des seules données contractuelles sérialisées (request + objectif + contexte) → `reasoningInputHash` identique. `runs/agentRuns/outcomes/toolExec/approvals/events deltas = 0`.

## 9. Tests (§15 A–J)

`tests/unit/foundation-90-reasoning-input-reentry.test.mjs` : **16/16**.
A request valide → ReasoningInput (deepEqual à un appel direct F79) · A2 aucune autorité de champ / ≠ plan · B request/objectif/contexte absents → REJECTED · C objectif non-accepté → `OBJECTIVE_NOT_ACCEPTED` · D même tenant ACCEPT / tenant étranger DENY / principal absent `AUTH_REQUIRED` · E provenance conservée VERBATIM · F request falsifié → REJECTED · G replay déterministe `deepEqual` · H/I tous compteurs à 0 · J aucun étage aval / subordonné à F79 · extra BLOCKED_CONFLICT & INSUFFICIENT_EVIDENCE jamais upgradés.

## 10. Intégration (§16)

`tests/integration/foundation-90-reasoning-input-reentry.test.mjs` :
- **Suite 1 (réelles autorités + runtime réel, déterministe, ZERO-LLM) : 5/5.** Chaîne réelle F81→F83→F84→F85→F86→F87→F88 ACCEPT→F89 ReasoningRequest→**F90 ReasoningInput**, avec `f90.input deepEqual assembleReasoningInput(direct)` (F90 = F79, `NEW_AUTHORITY=0`), identité re-dérivée par F79, refus tenant étranger/request absent/objectif falsifié avec deltas 0, double-transformation idempotente. Aucun usage d'un faux `ReasoningRequest` ni d'un mock à la place de F79.
- **Suite 2 (Ollama réel qwen3:1.7b)** : `modelAvailable=false` dans cet environnement → **skip honnête**, jamais compté comme PASS.

## 11. Live proof (§21/§22)

`logs/p90_live_proof.json` (capturé par `_scratch_f90_probe.mjs`, backend = réelles autorités + runtime réel, ZERO-LLM). `verdict_inputs_all_true = true` (12 assertions) : `request_valid`, `objective_accepted`, `tenant_valid`, `provenance_valid`, `integrity_valid`, `reasoning_input_valid`, `f90_equals_direct_f79`, `deterministic_replay`, `fresh_process_reconstruction`, `foreign_tenant_denied`, `no_loop`, `reasoning_input_not_plan`. Deltas mesurés à travers F90 : `{llm:0, planner:0, runs:0, agentRuns:0, toolExec:0, outcomes:0, approvals:0, events:0}` (`outcomes_delta` = 0 **dérivé**, justifié en `delta_basis` : le `counts()` n'expose pas de collection outcomes et F90 n'appelle aucune autorité productrice d'outcome). EXIT=0. Le JSON, le rapport Markdown et la preuve live sont cohérents.

## 12. Guards (§18)

Nouveau guard ajouté **après le plus haut réellement présent** (14ax) → **14ay** (`FOUNDATION-90`). Il est **réellement exécuté** par la suite. Il interdit/atteste sur le module (commentaires retirés) : aucun planner/LLM/gateway/executor/runAgent/ToolExecutor/authorization ; réutilisation `assembleReasoningInput` depuis `./reasoning-input.js` et **interdiction** d'appeler `buildReasoningInput` directement ; aucune 2ᵉ autorité (classes dupliquées absentes) ; aucune 2ᵉ autorité de hash/identité/validateurs (`createHash`/`hashContent`/`computeReasoningInputHash`/`deriveReasoningInputId`/`validateReasoningInput` absents) ; absence de rappel F86/F87/F88/F89 ; tenant depuis le principal (`principal.tenantId`, `AUTH_REQUIRED`, `REQUEST_ABSENT`) ; aucune boucle ; aucune persistance ; compteurs du résultat à 0 ; marqueurs `notASourceOfTruth`/`f79Canonical`/`reasoningInputNotPlan`/`neverCallsPlanner` ; `NEW_CONTRACTS=0` (aucun fichier F90 dans `packages/contracts`, barrel sans export F90). **Guards : 51/51.**

## 13. Régression (§20)

`tsc -b` exit **0** (avec le nouveau module émis dans `dist`). Architecture guards **51/51**. F90 unit **16/16**. F90 intégration Suite1 **5/5** (+ Suite2 skip honnête). Suite unitaire complète **1528 / 1525 pass / 0 fail / 3 skip (préexistants)** (+17 vs base F89 = 16 unit F90 + guard 14ay). Intégration groupée **F84→F90 : 38 / 31 pass / 0 fail / 7 skip** (les 7 skips = suites réel-Ollama, `modelAvailable=false` ; toutes les suites déterministes passent, dont F90). Scans (secret / raw-hash / réseau-LLM / porte d'exécution / boucle) sur le module : aucun hit en code réel ; seuls 3 hits sont des lignes de commentaire JSDoc, neutralisés par le strip du guard. **Aucun skip transformé en PASS.**

## 14. Invariants (§19) — tous `0`

`NEW_CONTRACT / NEW_AUTHORITY / NEW_EXECUTION_DOOR / NEW_LLM_PATH / NEW_PLANNER_PATH / NEW_LOOP / NEW_PERSISTENCE / NEW_HASH_AUTHORITY = 0` (+ `NEW_TABLES/STORES/MIGRATIONS/PROOF_AUTHORITIES/GOVERNORS/AGENT_RUNTIMES/AGENT_RUNS/TOOL_EXECUTORS/AUTONOMOUS_LOOPS/BUSINESS_CAPABILITIES = 0`). Compteurs d'autorité existante inchangés : reasoning-input authority = 1 (F79).

## 15. Limites

- F90 **ne persiste pas** le `ReasoningInput` (F79 ne le persiste pas) : durabilité = reconstruction déterministe liée-au-contenu, prouvée en process frais. Aucun test Neon d'écriture applicable.
- La signature exige objectif (F74) + contexte (F56) en plus du request : c'est la **signature réelle de F79** (le request est inertes et ne porte pas le contexte), pas un nouveau concept F90.
- La suite intégration réel-LLM **skip** honnêtement (modèle indisponible ici) ; la preuve F90 repose sur les autorités réelles déterministes.

## 16. GIT (§24)

`git rev-parse` exit **128** — le workspace **n'est pas** un dépôt → **GIT_AUDIT = BLOCKED**. Aucun dépôt créé, jamais converti en PASS. Substitut filesystem (change-surface) :
- **créés** : `services/api/src/reasoning-input-reentry.ts`, `tests/unit/foundation-90-reasoning-input-reentry.test.mjs`, `tests/integration/foundation-90-reasoning-input-reentry.test.mjs`, `_scratch_f90_probe.mjs`, `logs/p90_live_proof.json`, `docs/architecture/FOUNDATION-90-REPORT.md`, `docs/architecture/kelyos_vnext_foundation_90.json`.
- **modifiés** : `tests/unit/architecture.test.mjs` (guard 14ay ajouté).
- **inchangés (autorités)** : `packages/contracts/src/cognitive.ts` (F74/F78/F79), `services/api/src/reasoning-input.ts` (F79), `services/api/src/reasoning-request.ts` (F78), `services/api/src/reasoning-reentry.ts` (F89), `services/api/src/continuation-acceptance.ts` (F88).

## 17. Critères de verdict A (§25)

1. autorité F79 réelle identifiée ✔ · 2. aucune autorité inutile créée ✔ · 3. `ReasoningRequest → ReasoningInput` réellement prouvé (deepEqual à l'appel direct F79, chaîne réelle F88→F89→F90) ✔ · 4. isolation tenant prouvée ✔ · 5. provenance conservée ✔ · 6. intégrité vérifiée (request falsifié refusé) ✔ · 7. déterminisme prouvé (replay + process frais) ✔ · 8. ZERO-LLM ✔ · 9. ZERO-PLANNER ✔ · 10. ZERO-EXECUTION ✔ · 11. aucune boucle ✔ · 12. tests verts (unit 16/16 ; intégration déterministe 5/5) ✔ · 13. guards réellement exécutés (51/51) ✔ · 14. preuve live cohérente (12/12, deltas 0) ✔ · 15. régressions vertes ✔ · 16. aucune fonctionnalité hors périmètre ✔.

## 18. Doctrine résultante (§26)

```text
ACCEPTED → RE-ENTER → ReasoningRequest → REASONING INPUT → STOP
ReasoningInput ≠ Plan ≠ Authorization ≠ Execution ≠ Outcome ≠ Autonomy
```

## 19. Verdict

**A — COMPLETE.** Frontière F90 = mince compositeur **INERT** de l'autorité F79 **existante** (`assembleReasoningInput` → `buildReasoningInput`). `ReasoningRequest (F89) → ReasoningInput` réellement prouvé avec les vraies autorités ; réutilisation totale (`NEW_CONTRACT=0`, `NEW_AUTHORITY=0`, `NEW_HASH_AUTHORITY=0`, `NEW_PERSISTENCE=0`) ; isolation tenant, provenance, intégrité, déterminisme démontrés ; ZERO-LLM / ZERO-PLANNER / ZERO-EXECUTION / NO-LOOP garantis structurellement et par le guard 14ay ; tests et régression verts ; preuve live cohérente. `GIT_AUDIT=BLOCKED` (honnête) et le réel-LLM/Neon sont **skip/non-applicable** et **jamais** convertis en PASS.

## 20. Next foundation · STOP

```text
NEXT_FOUNDATION = FOUNDATION-91 (NON ENGAGÉE)
```

Aucun appel planner, aucun appel LLM, aucune exécution, aucune boucle, aucun retry/replan/self-healing, aucun multi-agent. Fondée exactement ici :
`Accepted CognitiveObjective → F89 ReasoningRequest → F90 ReasoningInput → STOP`.

```text
STOP
```
