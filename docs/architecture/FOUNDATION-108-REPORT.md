# FOUNDATION-108 — EXÉCUTIONOUTCOME CLÔTURÉ (F85) → INVOCATION EXPLICITE F86 → PROJECTION DE RÉSULTAT → STOP

**Espace de travail :** `C:\Users\jerem\Desktop\OS2` · **Projet :** KelyOS vNext
**Frontière auditée :** `ExecutionOutcome clôturé par F85 → invocation explicite de F86 → résultat projeté ou refus contrôlé → STOP`
**Verdict :** COMPLETE (note A) · **Décision :** REUSE (CAS 1) · **Arrêt :** oui · **F87 engagée :** NON · **F88 engagée :** NON

---

## 1. Résumé exécutif

La frontière `F85 → F86` est **déjà mise en œuvre, gardée et amplement testée** : c'est le domaine propre de
FOUNDATION-97 (et de F86). L'autorité canonique de consommation/projection est **unique** —
`consumeVerifiedExecutionOutcome` (`services/api/src/outcome-consumption.ts`, L175) — et n'est **jamais** auto-invoquée
par F85 (garde `14bf` L2539). Elle consomme **exclusivement** un `ExecutionOutcome` F85 **réellement clôturé** (charge
la durable par `store.findRun`, exige `representation = "EXECUTION_OUTCOME"`), **re-valide** son intégrité avec
l'autorité F85 **existante** `validateExecutionOutcome`, puis **projette** une vue **dérivée, en lecture seule**
(`ExecutionOutcomeProjection`, `notASourceOfTruth`) dont **chaque champ sémantique est reflété VERBATIM** (un
`NOT_VERIFIED` n'est **jamais** promu en `VERIFIED_SUCCESS`). La projection **ne déclenche aucune** continuation F87
/ F88 / F89, **ne persiste RIEN** et **n'exécute RIEN**. Aucune non-conformité démontrée → **REUSE**, **aucun
changement de production**, **aucun nouveau garde**. La phase s'arrête **immédiatement après le résultat F86 ou son
refus contrôlé**.

## 2. Frontière auditée et strictes limites

- **Autorisé :** inspection des implémentations/contrats/consommateurs/tests/gardes F85 et F86 ; ajout des seuls
  tests réellement manquants ; preuve runtime bornée à `F85 → F86` ; documentation du résultat et des limites.
- **Interdit (non franchi) :** invoquer F87/F88/F89 ; créer une seconde autorité de projection ; transformer une
  projection en acceptation métier ; déclencher une continuation automatique ; nouvelle route HTTP ; changement de
  modèle/gateway ; élargir à F109 ; corriger les 5 échecs Ollama hérités.

## 3. État initial constaté (réinspecté, non présumé)

- `tsc -b` = **exit 0** ; **62** gardes architecturales (dernier id `14bj`, prochain libre `14bk`).
- Git = **0 commit / 0 fichier suivi / 44 entrées non suivies** → `BLOCKED`.
- Ollama injoignable sur `:11434` (`Test-NetConnection` = **False**).
- 5 échecs d'intégration **hérités** revérifiés (§10) : `boot.test.mjs:15` (ECONNREFUSED :11434) ×1 +
  `foundation-45-ai.test.mjs:66/100/122/136` (`OLLAMA_UNAVAILABLE`) ×4.
- Baseline frontière : F85+F96+F97+F107 unit + architecture = **108/108** ; F85+F96+F97+F107 intégration =
  **17 / 14 pass / 0 fail / 3 skip** (les 3 skips sont les suites R1 Ollama réelles).

## 4. Fichiers réellement inspectés

- `services/api/src/outcome-consumption.ts` (245 l.) — **couture F86** `consumeVerifiedExecutionOutcome` (L175),
  `OutcomeConsumptionDeps = Pick<AgentRuntimeDeps,"store">` (L47), `ConsumptionParams` (L52),
  `ExecutionOutcomeProjection` (L66), `OutcomeConsumptionResult` (L100), `halt()` (L131), `honestSummary()` (L150),
  échelle fail-closed (L179-202), projection dérivée (L205-228).
- `services/api/src/execution-outcome-boundary.ts` (F85, producteur amont du résultat clôturé) ;
  `packages/contracts/src/execution-outcome.ts` (contrat `ExecutionOutcome` f85.1, `validateExecutionOutcome`).
- `tests/unit/foundation-86-*` + `tests/unit/foundation-97-outcome-consumption-projection-boundary.test.mjs` (284 l.,
  A-P sur une **vraie** chaîne F82→F83-GATE→F84→F85→F86), `tests/integration/foundation-97-*.test.mjs` (234 l.,
  chaîne réelle + suite R1 Ollama qui se dédie proprement).
- Gardes `14au` (internals F86, L1751) et `14bf` (lien de frontière F85→F86, L2501) dans
  `tests/unit/architecture.test.mjs`.
- Vérification par recherche des **relations d'appel effectives** : `consumeVerifiedExecutionOutcome` n'est défini
  **que** dans `outcome-consumption.ts` (garde 14bf L2530) ; **aucune** route HTTP n'atteint le consumer (L2541) ;
  F85 ne consomme **jamais** à travers F86 (L2539) ; F86 n'importe **ni** la proposition F87 **ni** l'acceptation F88
  **ni** la ré-entrée F89 (L2521) ; le **seul** importateur de la proposition F87 est F88 (garde 14bg L2584), en
  **aval** de F86.

## 5. Autorité canonique identifiée

- **Couture de consommation F86 :** `consumeVerifiedExecutionOutcome(deps, {outcomeId, principal, traceId})` —
  **seule** autorité. Échelle fail-closed (tout avant projection) : `AUTH_REQUIRED` → `OUTCOME_ID_MISSING` →
  `OUTCOME_NOT_FOUND` → `NOT_AN_OUTCOME` → `TENANT_MISMATCH` → `OUTCOME_INTEGRITY_FAILED` (via
  `validateExecutionOutcome`) → puis **projection** dérivée.
- **Source de vérité unique :** l'`ExecutionOutcome` F85 durable, relu **par id** via `store.findRun` (déjà scopé
  tenant) ; **aucune** seconde autorité de validation/hash/preuve/clôture (le hash est **référencé**, jamais
  recomputé).
- **Résultat `OutcomeConsumptionResult` :** `{ok, admitted, consumed, state, verified, outcomeId, projection|null,
  executionCalls:0, newAgentRuns:0, toolExecutions:0, llmCalls:0, errors[]}` — DTO de service ; `projection` est
  **nulle** sur tout refus.
- **Sortie F86 ≠ continuation :** `ExecutionOutcomeProjection` est une vue **dérivée en lecture seule**,
  `notASourceOfTruth`, sans champ décision/but/plan/limite/appel d'outil ; le `summary` rend `NOT_VERIFIED`
  **honnêtement** (jamais un succès fabriqué).

## 6. Matrice des décisions (Phase B) — réponses réelles

| Identifiant | Statut | Symbole / preuve |
|---|---|---|
| `EXISTING_F85_CLOSED_OUTCOME_CONTRACT` | PROVEN | `ExecutionOutcome` f85.1 (`representation EXECUTION_OUTCOME`, états `VERIFIED_SUCCESS`/`NOT_VERIFIED`) |
| `EXISTING_SINGLE_F86_PROJECTION_AUTHORITY` | PROVEN | 14bf L2530 : `consumerExporters == [outcome-consumption.ts]` |
| `EXISTING_EXPLICIT_F86_INVOCATION` | PROVEN | 14bf L2539 (F85 ne consomme jamais) + L2541 (aucune route HTTP) |
| `EXISTING_CLOSED_OUTCOME_REQUIRED` | PROVEN | gate `representation EXECUTION_OUTCOME` (un run → `NOT_AN_OUTCOME`) ; F97-F, F108-2/I2 |
| `EXISTING_INVALID_OUTCOME_REFUSAL` | PROVEN | `OUTCOME_INTEGRITY_FAILED` via `validateExecutionOutcome` ; F97-G/H |
| `EXISTING_VERIFICATION_REQUIREMENT` | PROVEN | `NOT_VERIFIED` consommé honnêtement, jamais promu ; succès forgé refusé par le plancher |
| `EXISTING_PROVENANCE_PRESERVATION` | PROVEN | `proofRunId/authorizationId/candidateId/acceptedPlanId/objectiveHash/outcomeHash` portés VERBATIM ; F97-§6.3/L, F108-1 |
| `EXISTING_TENANT_BOUNDARY` | PROVEN | tenant/acteur depuis le principal uniquement ; `findRun` scopé tenant ; F97-I, F108-I2 |
| `EXISTING_PROJECTION_CONTRACT` | PROVEN | `ExecutionOutcomeProjection` local-dérivé, `notASourceOfTruth`, NEW_CONTRACT=0 |
| `EXISTING_PROJECTION_IDENTITY_STABILITY` | PROVEN | ids/hash référencés (non recomputés) ; déterministe byte-identique ; F97-L/M |
| `EXISTING_NO_AUTOMATIC_F86_INVOCATION_FROM_F85` | PROVEN | 14bf L2539 + F107 (le résultat F85 n'expose aucune surface de consommation) |
| `EXISTING_NO_IMPLICIT_F87_CONTINUATION` | PROVEN | 14bf L2521 ; aucun champ continuation/objectif/nextAction ; F97-N/O/P, F108-1/3 |
| `EXISTING_NO_IMPLICIT_F88_ACCEPTANCE` | PROVEN | F86 n'importe/invoque jamais `acceptContinuationProposal` ; F108-3 |
| `EXISTING_NO_IMPLICIT_NEW_EXECUTION` | PROVEN | `executionCalls/newAgentRuns/toolExecutions/llmCalls = 0` ; 14au ; F97-K, F108-1 |
| `EXISTING_NO_PARALLEL_PROJECTION_AUTHORITY` | PROVEN | 14bf L2530-L2534 (un seul consumer, NEW_*_ENGINE=0, NEW_CONTRACT=0) |
| `EXISTING_F85_TO_F86_COMPATIBILITY` | PROVEN | un outcome F85 `VERIFIED_SUCCESS` clôturé est consommé en projection `VERIFIED_SUCCESS`, provenance de couture préservée ; F108-1/I1 |
| `EXISTING_F86_TEST_COVERAGE` | PROVEN | unit F86 + unit F97 A-P (chaîne réelle) + intégration F97 |
| `EXISTING_ARCHITECTURE_GUARD` | PROVEN | 14au (internals) + 14bf (lien de frontière) ; 62/62 |
| `EXISTING_LIVE_PROOF_CAPABILITY` | TESTED | `logs/p108_live_proof.json` (génération modèle réelle NOT_INSTRUMENTED) |

## 7. Invariants vérifiés (§5.3, les 10 points)

Tous **PROVEN** (implémentation + tests + gardes) : (1) autorité canonique unique de projection ; (2) appel **explicite**
sans auto-invocation par F85 ; (3) F86 exige un résultat conforme au contrat de clôture F85 ; (4) entrée absente /
mal formée / incohérente / non vérifiée refusée de façon sûre ; (5) identité et provenance préservées VERBATIM ;
(6) frontières de tenant/identité appliquées ; (7) projection distincte d'une proposition de continuation ; (8) la
sortie ne déclenque **que** le résultat prévu, sans F87/F88 implicites ; (9) aucune autorité de projection concurrente
ni chemin non contrôlé ; (10) les propriétés sont **réellement testées** (F86, F97 A-P, intégration), non de simples
affirmations de rapport.

## 8. Décision d'ingénierie

**CAS 1 — REUSE.** F86 existe déjà comme **unique** autorité de consommation/projection, son appel est **explicite**,
elle consomme **exclusivement** un résultat F85 valablement clôturé, projette de façon **déterministe et conforme** à
son contrat local, et **ne déclenche implicitement ni continuation ni nouvelle exécution**. Toutes les protections
attendues sont présentes, testées et gardées (`14au` internals + `14bf` lien de frontière F85→F86). **Aucune
non-conformité démontrée** → **aucun changement de production**, **aucun garde redondant**, uniquement les incrémentaux
manquants réellement nécessaires, une preuve ciblée, arrêt à F108.

## 9. Changements réellement effectués

- **Fichiers de production créés : 0. Modifiés : 0.**
- Tests créés : `tests/unit/foundation-108-outcome-to-projection-consumption.test.mjs` et
  `tests/integration/foundation-108-outcome-to-projection-consumption.test.mjs`.
- Preuves/rapports : `logs/p108_live_proof.json`, le présent rapport, `docs/architecture/kelyos_vnext_foundation_108.json`.

## 10. Tests ciblés et résultats

**Incrémentaux F108 (lacunes réellement manquantes, sans redondance avec F86 / F97 A-P) :**
- `F108-1` — **handoff de couture F107→F108 + CLOSED ≠ CONSUMED** : une **vraie** autorisation F83 de **couture**
  (`authorizeCandidate`, non liée, `objectiveId` null) exécutée par F84 puis **clôturée explicitement par F85** en un
  `VERIFIED_SUCCESS` durable est consommée par un appel **explicite** F86 en une projection **dérivée** qui reflète
  l'état **VERBATIM** et porte la **chaîne d'identité complète** (`proofRunId` + `authorizationId` de **couture** +
  `outcomeHash` **référencé**, non re-dérivé) ; la consommation est un **acte distinct** qui déplace **ZERO**
  compteurs (runs/executions/approbations/gateway/LLM) et laisse la source **byte-identique** ; STOP (aucun champ
  continuation/objectif/nextAction).
- `F108-2` — **CLOSED ≠ EXECUTED à la porte F86** : un id de run **simplement exécuté** (jamais clôturé) est refusé
  `NOT_AN_OUTCOME`/`OUTCOME_NOT_FOUND`, un id inconnu `OUTCOME_NOT_FOUND`, un tenant étranger
  `OUTCOME_NOT_FOUND`/`TENANT_MISMATCH` — chacun **ne persiste RIEN** et déplace **ZERO** compteur.
- `F108-3` — **STOP structurel** : le fichier de frontière F108 **et** la source F86 auditée n'importent **ni**
  n'invoquent la proposition F87 / l'acceptation F88 / la ré-entrée F89, et F86 ne re-clôture/re-projette/re-hashe
  **jamais** l'outcome F85.

*Résultats :* unit F108 **3/3** ; intégration F108 **2/2** (I1 chaîne réelle complète ; I2 refus porte F86). Bande
frontière combinée (F85+F96+F97+F107+F108 unit + architecture) = **111 / 111 pass / 0 fail** ; bande intégration =
**19 / 16 pass / 0 fail / 3 skip** (les 3 skips sont les suites R1 Ollama réelles). Les vérifications échoueraient bien
si la propriété visée était violée (assertions `state`/`consumed`, liens `agentRunId`/`proofRunId`/`authorizationId`,
`outcomeHash` référencé, deltas de compteurs bilatéraux, scan de champs STOP, scan de source STOP).

## 11. Garde d'architecture

**NO NEW GUARD.** La frontière `F85 → F86` est déjà protégée par `14au` (internals F86) + `14bf` (lien de frontière
F85→F86, ajouté par F97 : autorité unique, passthrough d'intégrité VERBATIM, aucun auto-appel F87, aucune chaîne
F85→F86, aucune route HTTP, aucun second hash/contrat). F108 n'introduit **aucun** comportement de production nouveau ;
un garde supplémentaire serait redondant avec `14bf`. Registry : **62 gardes**, dernier `14bj`, prochain libre `14bk` ;
suite architecture **62/62**.

## 12. Régression et qualité

- `tsc -b` = **exit 0**.
- Unitaire complète : **1723 tests / 1720 pass / 0 fail / 3 skipped** (+3 vs F107 = F108 unit).
- Intégration complète : **687 tests / 623 pass / 5 fail / 0 cancelled / 59 skipped** (+2 pass vs F107 = F108 int).
- **5 échecs préexistants (hérités), identité et cause revérifiées** : `boot.test.mjs:15` (`ECONNREFUSED ::1:11434` /
  `127.0.0.1:11434`) ×1 + `foundation-45-ai.test.mjs:66/100/122/136` (`AI_UNAVAILABLE` / `OLLAMA_UNAVAILABLE`) ×4.
- **Nouveaux échecs : 0.** La suite n'est **pas** déclarée verte : les 5 échecs Ollama persistent (blocage
  environnemental, distinct du résultat de F108).

## 13. Preuve en direct et limites

`logs/p108_live_proof.json` (verdict **PASS**) déroule la frontière contre le **vrai** service : F83 couture non liée
→ F84 exécution vérifiée → **clôture explicite F85** (un run d'outcome persisté) → **consommation explicite F86** →
une projection `VERIFIED_SUCCESS` portant la **provenance de couture** (`authorizationId`) et l'`outcomeHash`
**référencé** → refus (run non clôturé `NOT_AN_OUTCOME` / tenant étranger) → STOP. **Deltas durs, de part et d'autre,
mesurés depuis la baseline post-clôture** : consommation = runs/executions/approbations/events/gateway/LLM
**OBSERVED_ZERO**, source **byte-identique** ; `preservesSeamAuthorization = true` ; `stopClean = true` ;
`noDownstream = true` (F87/F88/F89 jamais importés/invoqués). **Limites :** aucun compteur dédié à la consommation
F86 — compensé par la baseline bilatérale + l'identité octet + la référence persistée ; **génération par vrai LLM =
NOT_INSTRUMENTED** (Ollama injoignable ; seuls des outils en lecture seule déterministes sont exercés) ; une absence de
compteur n'est **jamais** présentée comme preuve d'absence d'appel. La preuve **ne traverse pas** F87 et se termine
après le résultat F86 avec `STOP = true`.

## 14. État Git et risques résiduels

- **GIT_AUDIT = BLOCKED** : 0 commit (`git rev-list --all --count` = 0), 0 fichier suivi, **45** entrées non suivies
  (44 à la baseline pré-F108, +1 net après les 5 fichiers F108 car `git status --porcelain` regroupe les répertoires
  non suivis) ; HEAD inconnu ; aucun historique exploitable pour prouver le diff. Conséquence : la **traçabilité** des changements n'est pas établie par Git ; cela
  n'invalide **ni** ne valide les tests (indépendants). Aucun commit fictif créé.
- **Risques résiduels :** la génération modèle réelle reste non instrumentée (Ollama indisponible) ; les compteurs de
  consommation ne sont pas instrumentés nativement (compensés comportementalement) ; F86 consomme en lecture seule un
  outcome **déjà validé** — la solidité de la frontière dépend du contrat F85 (`validateExecutionOutcome`), qui est
  réutilisé et non doublonné.

## 15. Frontière d'arrêt exacte

L'exécution s'arrête **immédiatement après la projection F86 ou son refus contrôlé**. F87/F88/F89 **non engagés**,
FOUNDATION-109 **non engagée**. J'attends une validation explicite avant toute phase suivante.
