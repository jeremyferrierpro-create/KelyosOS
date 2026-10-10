# FOUNDATION-98 — Execution Outcome Projection → Continuation Proposal Boundary

**Frontière auditée :** `ExecutionOutcomeProjection (F86) → ContinuationProposal (F87) → STOP`
**Chaîne de référence :** `F82 → F83 → F84 → F85 → F86 → F87 → STOP`
**Workspace :** `C:\Users\jerem\Desktop\OS2`
**Date :** 2026-10-09
**Statut :** COMPLETE · **Verdict :** A

---

## 1. RÔLE & MÉTHODE

Audit d'architecte lead de systèmes IA gouvernés, méthode `INSPECTION → DÉTERMINATION DES AUTORITÉS → ANALYSE DES CONTRATS → PREUVES → MODIFICATION MINIMALE → TESTS → AUDIT → RAPPORT → VERDICT → STOP`. Doctrine respectée : **réutiliser avant de créer** ; une frontière déjà existante, correctement prouvée et protégée, n'est pas réimplémentée. **Aucun code de production n'a été créé ni modifié.**

## 2. CONTEXTE & ÉTAT CONNU (revalidé sur code réel)

F97 établit F86 comme autorité unique de consommation/projection, sans enclencher F87. L'inspection du code réel confirme que **F87 existe déjà** (`services/api/src/continuation-proposal.ts`, 287 lignes) et compose exactement la frontière cible :

- `proposeContinuationFromOutcome` **admet sa source UNIQUEMENT** via `consumeVerifiedExecutionOutcome` (F86, importée de `./outcome-consumption.js`) ;
- politique déterministe : proposition émise **seulement** depuis un `VERIFIED_SUCCESS` **avec une intention explicite fournie par l'appelant** ; sinon `NO_CONTINUATION` ;
- la `ContinuationProposal` est un objet local **dérivé, non persisté**, marqué `notASourceOfTruth / notAccepted / notExecutable / notAuthorizing` ;
- **F88** (`continuation-acceptance.ts`) est une autorité **distincte** exigeant une décision explicite `decision==='ACCEPT'` + un brouillon d'objectif structuré. Le seul importateur du type `ContinuationProposal` est F88 (direction aval `F87 → F88`, jamais `F87` auto-appele `F88`).

Les données du contexte initial sont donc **confirmées exactes** sur le code réel.

## 3. OBJECTIF DE FOUNDATION-98

Prouver la frontière `F86 → F87` sans réimplémenter F87 ni déclencher une continuation complète : (1) F87 reçoit une entrée de l'autorité F86 ; (2) le résultat reste vérifié et sa provenance cohérente ; (3) une proposition ne peut naître d'un résultat non vérifié/projection invalide ; (4) l'absence d'intention ⇒ absence de continuation selon le contrat réel ; (5) proposition ≠ objectif accepté ; (6) aucune acceptation F88, objectif, replanification ou exécution déclenchés.

## 4. PHASE 0 — INSPECTION EFFECTUÉE

| Zone | Chemins / symboles vérifiés | Constat |
|---|---|---|
| F85 source | `execution-outcome-boundary.ts` `closeVerifiedExecutionOutcome`, halts `PROOF_MISSING` (L206) / `VERIFICATION_MISSING` (L205) | halts `admitted:false, outcomeId:""` ; émettent **aucun outcome** |
| F86 projection | `outcome-consumption.ts` `consumeVerifiedExecutionOutcome`, `ExecutionOutcomeProjection{outcomeId,agentRunId,state,verified,integrity,outcome…}` | lecture seule, intégrité via `validateExecutionOutcome` |
| F87 proposition | `continuation-proposal.ts` `proposeContinuationFromOutcome`, `CONTINUATION_PROPOSAL_STATES`, `NO_CONTINUATION`, `deriveProposalId`, `buildProposal` | intention explicite obligatoire, plancher sémantique, zéro effet |
| F88 acceptation | `continuation-acceptance.ts` `acceptContinuationProposal`, `decision!=='ACCEPT' ⇒ NO_EXPLICIT_ACCEPTANCE` | autorité distincte, jamais auto-invoquée |
| Transversal | registre gardes (`…14bf` dernier, 58 gardes), tests F87/F88 (unit/int/db), `server.ts` | **aucune** référence continuation dans `server.ts` (pas de chaînage HTTP implicite) |

## 5. DÉTERMINATIONS `EXISTING_*`

| Détermination | Valeur | Justification (chemin/symbole/preuve) |
|---|---|---|
| `EXISTING_OUTCOME_AUTHORITY` | **YES** | F85 `ExecutionOutcome` + `validateExecutionOutcome` (amont réutilisé) |
| `EXISTING_PROJECTION_AUTHORITY` | **YES** | F86 `consumeVerifiedExecutionOutcome` / `ExecutionOutcomeProjection` ; F87 la réutilise verbatim |
| `EXISTING_CONTINUATION_PROPOSAL_AUTHORITY` | **YES** | `proposeContinuationFromOutcome` (export unique), gardes 14av/14bg + live proof |
| `EXISTING_PROJECTION_TO_PROPOSAL_PATH` | **YES** | F87 admet via F86 uniquement ; `integrity.sourceOutcomeHash`/`sourceOutcomeId`/`sourceAgentRunId`/`sourceState` portés **VERBATIM** (unit A, int 1, 14bg, live) |
| `EXISTING_VERIFIED_OUTCOME_REQUIREMENT` | **YES** | proposition **seulement** depuis `VERIFIED_SUCCESS`+`verified` ; sinon `SOURCE_NOT_VERIFIED_SUCCESS` (unit C/D/E/F) |
| `EXISTING_EXPLICIT_INTENT_GATE` | **YES** | intention absente/vide/malformée ⇒ `NO_CONTINUATION_INTENT` ; sujet lu **uniquement** de l'intention (unit C/H, int 3, live) |
| `EXISTING_NO_CONTINUATION_BEHAVIOR` | **YES** | `NO_CONTINUATION` réel (`proposal=null, ok:true, admitted:true`) effectivement exercé |
| `EXISTING_PROVENANCE_AND_TENANT_VALIDATION` | **YES** | validations provenance/intégrité/tenant **uniquement** via la seam F86 ; étranger ⇒ `OUTCOME_NOT_FOUND` (unit I/J, int 4) |
| `EXISTING_NO_IMPLICIT_ACCEPTANCE` | **YES** | proposition toujours `PROPOSED` (`accepted/executable/authorizing=false`) ; F87 n'importe/passe ni F88 ni F76 `accept*` (unit K/O/P, int 2, 14av/14aw/14bg) |
| `EXISTING_NO_IMPLICIT_EXECUTION` | **YES** | aucune porte d'exécution/planner/LLM/agentRun ; DTO à zéros durs ; compteurs plats ; aucune route HTTP vers F87 (unit N/O, int 1/2, live deltas 0) |
| `EXISTING_LIVE_PROOF` | **YES** | `logs/p98_live_proof.json` (25/25, verdict A) |

Aucun `UNKNOWN` ; chaque `YES` est fondé sur fichiers, symboles, tests ou preuves.

## 6. DÉCISION ARCHITECTURALE — RÉUTILISATION

Frontière déjà implémentée et conforme ⇒ **aucune modification de production**. `NEW_CONTRACT=0`, `NEW_AUTHORITY=0`, `NEW_PROJECTION_ENGINE=0`, `NEW_CONTINUATION_ENGINE=0`, `NEW_ACCEPTANCE_ENGINE=0`, `NEW_EXECUTION_DOOR=0`, `NEW_PARALLEL_CONTINUATION_PATH=0`, `NEW_IMPLICIT_CONTINUATION=0`, `NEW_IMPLICIT_ACCEPTANCE=0`, `NEW_LLM_DEPENDENCY=0`, `NEW_PRODUCTION_FILES=0`. Aucun adaptateur F98, aucun second moteur de proposition, aucun nouvel état de continuation, aucune duplication des validations provenance/intégrité/tenant n'a été ajouté.

## 7. INVARIANTS DÉMONTRÉS

- **7.1 Résultat source vérifié** — la proposition repose sur un vrai `ExecutionOutcome` F85 consommé via la seam F86 (chaîne réelle `F82→F83→F84→F85→F86→F87`) ; un halts F85 (`PROOF_MISSING`/`VERIFICATION_MISSING`) n'émet **aucun** outcome ⇒ F87 ne peut que **refuser**, jamais fabriquer une positive.
- **7.2 Intention explicite** — absente/vide/`'   '`/non-string/`null`/`{}` ⇒ tous `NO_CONTINUATION` ; aucune intention inférée du texte du résultat, du modèle ou d'un état global ; F87 ne construit pas d'objectif complet depuis le seul `proposedSubject`.
- **7.3 Proposition ≠ acceptation** — `proposalState='PROPOSED'`, `accepted/executable/authorizing=false`, aucun champ `objectiveId`/`authorizationId`/`acquisition` ; F87 n'enchaîne pas F88/F76.
- **7.4 Aucune exécution** — STOP après le résultat de F87 ; F88/F89/F90+/F82/F83/F84/F85 jamais invoqués automatiquement ; aucune boucle autonome ; les étapes amont ne servent qu'à établir la provenance.
- **7.5 LLM & planner** — inspection confirme F87 **ZERO-LLM / ZERO-planner** ; DTO `plannerCalls/llmCalls` à zéro dur ; aucun nouvel appel ajouté.
- **7.6 Effets de bord** — pureté **démontrée** (non supposée) : `store.counts()` {tenants,runs,events,approvals,executions} + `gateway.calls` tous plats de part et d'autre de la proposition ; source byte-identique ; F87 ne persiste rien.

## 8. MATRICE DE TESTS UNITAIRES A–P

Fichier `tests/unit/foundation-98-projection-to-proposal-boundary.test.mjs` — **15 tests, 15 pass / 0 fail / 0 skip**.

| Cas §8 | Test | Propriété |
|---|---|---|
| A projection valide → F87 | A/B | lien frontière, intégrité portée depuis la projection F86 |
| B intention valide → proposition | A/B | `PROPOSED_CONTINUATION` |
| C intention absente → `NO_CONTINUATION` | C | `NO_CONTINUATION_INTENT` |
| D non vérifié ≠ faux succès | D | `SOURCE_NOT_VERIFIED_SUCCESS` |
| E `PROOF_MISSING` (halt distinct) | E | halts → `CONSUMPTION_REFUSED`, aucune proposition |
| F `VERIFICATION_MISSING` (distinct) | F | halts distinct ≠ `PROOF_MISSING` |
| G projection absente/malformée | G | run non-outcome ⇒ `NOT_AN_OUTCOME` refusé |
| H intention vide/invalide | H | matrice `''`/`'   '`/123/null/`{}` |
| I incohérence provenance | I | hash périmé ⇒ `OUTCOME_INTEGRITY_FAILED` |
| J incohérence tenant | J | principal étranger ⇒ refus |
| K proposition ≠ objectif accepté | K | `accepted=false`, aucun identifiant objectif |
| L aucun second hash/identité | L | hash réutilisé + `proposalId` dérivé + pas de `createHash` |
| M déterminisme | M | proposition identique, zéro écriture |
| N aucun planner/LLM | N | zéros DTO + analyse dist |
| O aucune acceptation/réentrée/exécution | O/P | dist sans `continuation-acceptance`/`accept*` ; compteurs plats |
| P aucun second moteur / auto-accept | P | entrée canonique F87 unique |

Les tests exercent les **vraies fonctions de production** (`materializeExecutionCandidate → authorizeExecutionCandidate → executeAuthorizedExecution → closeVerifiedExecutionOutcome → consumeVerifiedExecutionOutcome → proposeContinuationFromOutcome`). Aucun provider de simulation n'est utilisé pour la frontière ; les fixtures isolées ne servent qu'aux halts refusés.

## 9. TESTS D'INTÉGRATION & PREUVE LIVE

- **Intégration** `tests/integration/foundation-98-…test.mjs` — **5 tests : 4 pass / 0 fail / 1 skip**. Chaîne complète réelle `F82→F83→F84→F85→F86→F87→STOP` : (1) proposition + pas de compteur (runs/executions/events/approvals/tenants/llm) plat + intégrité du lien ; (2) terminaison NO-F88/NO-EXECUTION (analyse d'import + `accepted=false` + compteurs plats) ; (3) intention explicite requise ; (4) étranger/absent refusés + source immuable.
- **Suite 2 réel-LLM** : `SKIP` honnête (`modelAvailable=false`, Ollama injoignable) — **jamais déguisé en PASS**.
- **Preuve live** `logs/p98_live_proof.json` — **25/25 assertions, verdict A**. Tous les deltas `runs/executions/events/approvals/tenants/llm_calls = 0`. Lien frontière vérifié (`sourceOutcomeId`/`sourceAgentRunId`/`sourceOutcomeHash`/`sourceState`). `NO_CONTINUATION` sans intention. Étranger refusé. Source immuable. Preuve structurelle no-F88/no-execution.
- **Compteurs** : `planner_calls` et `f88_calls` sont **NOT INSTRUMENTED** — aucun compteur runtime dédié ; la propriété est prouvée **structurellement** (imports dist) **et comportementalement** (DTO à zéros, compteurs plats). `executions` = proxy observable plat.

## 10. GARDE D'ARCHITECTURE

Registre réel inspecté : dernière étiquette **14bf** (F97), **58 gardes** préexistantes. Nouvelle étiquette : **14bg**.

- **Réutilisées** : 14av (internalité F87 : reuse seam F86, no-execution/LLM/planner, plancher sémantique, `PROPOSED≠ACCEPTED`, no-loop, no-persistence, DTO zéros, `NEW_CONTRACT=0`), 14aw (autorité d'acceptation F88 + no-auto-accept + reuse F76), 14bf (lien F85→F86).
- **14bg ajoute** (absent de 14av/14aw) : le **lien frontière F86→F87** (la proposition référence le hash/state/outcomeId de la projection consommée, sans re-dérivation), le **NO-F87→F88-AUTO-CALL**, l'**entrée canonique F87 unique**, la **direction du lien** (seul importateur = F88 aval), l'**absence de route HTTP** vers F87, et `NEW_*=0`.
- **Chargée & réellement exécutée** : `node --test --test-name-pattern "14(av|aw|bf|bg)"` → **4/4 pass** ; incluse dans la suite unitaire complète (0 fail). **59 gardes au total, toutes vertes.**

## 11. RÉGRESSION

| Contrôle | Résultat |
|---|---|
| Tests unitaires F98 | 15 pass / 0 fail / 0 skip |
| Tests d'intégration F98 | 4 pass / 0 fail / 1 skip (LLM) |
| Gardes d'architecture | 14av/14aw/14bf/14bg 4/4 · total 59/59 |
| `tsc -b` | exit 0 |
| Bande F85→F98 (unit) | 55 pass / 0 fail |
| Bande F85→F98 (int) | 80 tests / 66 pass / 0 fail / 14 skip |
| Bande F87→F98 (unit, baseline) | 21 pass / 0 fail |
| Bande F87→F98 (int, baseline) | 10 pass / 0 fail / 2 skip |
| Suite unitaire complète | **1653 / 1650 pass / 0 fail / 3 skip** (base F97 1637 + 16) |
| Suite intégration complète | **657 / 596 pass / 5 fail / 56 skip** (base F97 652 + 5 : 4 pass + 1 skip) |
| Base de données | Non requis à cette frontière (F87 ne persiste rien) ; suites durables F87/F88 `DATABASE_NOT_CONFIGURED` skip |

**5 échecs = hérités, identiques à la baseline** : `boot.test.mjs:15` (`ECONNREFUSED :11434`) + `foundation-45-ai.test.mjs:66/100/122/136` (`OLLAMA_UNAVAILABLE`/`AI_UNAVAILABLE`). Environnement (aucun modèle Ollama joignable), **non causés par F98**, rapportés sans dissimulation. Aucun test modifié pour obtenir du vert.

## 12. LIVRABLES

- `logs/p98_live_proof.json`
- `docs/architecture/FOUNDATION-98-REPORT.md` (ce document)
- `docs/architecture/kelyos_vnext_foundation_98.json`
- Captures : `docs/_f98_unit.txt`, `docs/_f98_int.txt`, `docs/_f98_guards.txt`, `docs/_f98_unit_full.txt`, `docs/_f98_int_full.txt`, `docs/_f98_baseline_unit.txt`, `docs/_f98_baseline_int.txt`

Aucun secret ni donnée sensible dans les preuves.

## 13. AUDIT GIT & SURFACE DE MODIFICATION

**Correction de l'hypothèse héritée** : un dépôt `.git` **existe** à `C:/Users/jerem/Desktop/OS2` (branche `master`), mais il a **0 commit et 0 fichier suivi** (`git ls-files` vide). Il n'existe donc **aucune baseline committée** contre laquelle diffader ⇒ `GIT_AUDIT = BLOCKED` pour le diff-de-record (jamais transformé en réussite). Contrôle complémentaire limité par mtime/inventaire :

- **PRODUCTION_FILES_CREATED = 0**, **PRODUCTION_FILES_MODIFIED = 0**. Tous les fichiers de production de la frontière conservent une mtime du **08/10** : `continuation-proposal.ts` 18:57, `continuation-acceptance.ts` 19:39, `outcome-consumption.ts` 18:32, `execution-outcome-boundary.ts` 16:29, `authorized-execution-boundary.ts` 15:17, `server.ts` 15:17, `packages/contracts/src/execution-outcome.ts` 16:29.
- Fichiers **F98 (10/09)** : uniquement tests (`tests/unit`, `tests/integration`), la **garde 14bg** ajoutée à `tests/unit/architecture.test.mjs`, la sonde `_scratch_f98_probe.mjs`, et les livrables.

## 14. CRITÈRES DE VERDICT

**VERDICT = A.** La frontière F86 → F87 est prouvée : l'intention explicite est exigée, la séparation proposition/acceptation est garantie, l'absence d'exécution/acceptation implicite est démontrée (structurellement + comportementalement), et les tests ciblés passent (15 unit + 4 int pass + 1 skip honnête ; garde 14bg + 59 gardes vertes). Les échecs globaux préexistants (5) sont rapportés sans entamer le verdict de phase. Ce verdict ne constitue **pas** une certification globale de KelyOS.

## 15. STOP OBLIGATOIRE

La phase s'arrête après la **proposition de continuation F87** (ou le constat valide d'absence de continuation). F88 n'est **pas** lancé, aucun objectif accepté n'est créé, le raisonnement n'est pas relancé, aucune tâche n'est replanifiée, aucune exécution n'est déclenchée.

```
FOUNDATION-98 = COMPLETE
VERDICT       = A
NEXT_FOUNDATION = FOUNDATION-99 (NON ENGAGÉE)
STOP
```

Aucune fondation ultérieure ne sera engagée avant validation explicite.
