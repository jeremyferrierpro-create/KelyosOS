# FOUNDATION-104 — PLAN ACCEPTÉ → MATÉRIALISATION DU CANDIDAT D'EXÉCUTION → STOP

**Espace de travail :** `C:\Users\jerem\Desktop\OS2` · **Projet :** KelyOS vNext
**Frontière auditée :** `AcceptedCognitivePlan (F92) → invocation explicite → ExecutionCandidate (F82) → STOP`
**Verdict :** COMPLETE (note A) · **Décision :** REUSE (CAS 1) · **Arrêt :** oui

---

## 1. Objectif exact

Vérifier qu'un plan cognitif accepté peut donner lieu à un candidat d'exécution selon un mécanisme
**explicite, déterministe dans ses contrôles, traçable et fail-closed**, et que la matérialisation d'un
candidat n'est **jamais** assimilée à une autorisation d'exécution. Le résultat s'arrête immédiatement
après la production ou le refus de l'`ExecutionCandidate`.

Le rapport FOUNDATION-103 est traité comme **contexte de référence à revérifier**, non comme preuve de
F92/F82 : l'état réel du dépôt a été inspecté avant toute action.

## 2. Frontière stricte

- **Autorisé :** inspection des contrats F82/F92, des identités/provenance, du lien plan↔candidat, des
  décisions/refus/cas invalides, des frontières de tenant ; ajout de tests strictement nécessaires ; correction
  minimale uniquement si une non-conformité prouvée appartient à F104 ; garde architecturale uniquement si
  aucune garde existante ne couvre la propriété.
- **Interdit :** déclencher F83 (autorisation) ou F84 (exécution) ; lancer un agent/outil réel ; mutation
  externe ; moteur parallèle de matérialisation ; dupliquer F82/F92 ; nouvelle autorité d'acceptation ; route
  HTTP/automatisation ; production modifiée pour produire un changement visible ; masquer un échec ; mock
  présenté comme exécution réelle ; démarrer FOUNDATION-105.

**Aucune de ces interdictions n'a été franchie** (voir §10, §12, §14).

## 3. État initial constaté

- Le dépôt a été vérifié **en réel**, pas supposé : `tsc -b` = exit 0 ; 62 gardes architecturales, dernier id
  `14bj`, prochain id libre `14bk` ; Git = 0 commit, 0 fichier suivi, 41 entrées non suivies → `BLOCKED`.
- Cinq échecs d'intégration hérités liés à l'indisponibilité d'Ollama sur `:11434` (`boot.test.mjs` ×1,
  `foundation-45-ai.test.mjs` ×4). Aucun n'a été masqué ni présenté comme résolu.

## 4. Fichiers réellement inspectés

- `packages/contracts/src/plan-materialization.ts` (365 l.) — porte de contrat `materializeExecutionCandidate` (L211) et `ExecutionCandidate` (L85).
- `services/api/src/plan-materialization-boundary.ts` (69 l.) — couture d'exécution `materializePlanFromAccepted` (L52).
- `packages/contracts/src/plan-acceptance.ts` — `AcceptedCognitivePlan` (L46) et autorité d'acceptation F81 (amont).
- `tests/unit/foundation-82-plan-materialization.test.mjs` (268 l., A-O) et son intégration (354 l.).
- `tests/unit/foundation-93-plan-materialization-boundary.test.mjs` (293 l., A-P) et son intégration (383 l.).
- Gardes `14aq` (L1481, internals F82) et `14bb` (L2188, frontière F93) dans `tests/unit/architecture.test.mjs`.
- Rapport/JSON/preuve F103 pour situer la chaîne amont réellement acceptée.
- Vérification par recherche : **seul** le seam `plan-materialization-boundary.ts` importe la porte ; aucun module
  de production ne l'invoque automatiquement ; aucune route HTTP ne la consomme.

## 5. Contrats canoniques identifiés

- **Porte de contrat F82 :** `materializeExecutionCandidate` — unique autorité de matérialisation. Échelle
  fail-closed (ordre exact) : `TENANT_INVALID` → `ACCEPTED_PLAN_ABSENT` → `NOT_AN_ACCEPTED_PLAN` (porte de
  représentation, rejette une proposition brute) → `ACCEPTED_PLAN_HASH_MISMATCH` / `ACCEPTED_PLAN_ID_MISMATCH`
  (réutilise le hash/identité F81) → `PLAN_TENANT_MISMATCH` → `EMPTY_PLAN` → `STEP_MALFORMED` (F60) → puis
  `OBJECTIVE_BINDING_MISMATCH` / `CONTEXT_HASH_MISMATCH` / `REQUEST_ID_MISMATCH` selon liants fournis.
- **Pli de préparation (§8) :** par étape — dépendance non résolue → `NOT_READY` + `STEP_DEPENDENCY_UNRESOLVED` ;
  capacité indisponible → `NOT_READY` + `STEP_CAPABILITY_UNAVAILABLE` ; risque/capacité irrésoluble → `UNKNOWN`
  (**jamais promu en permission**) + `STEP_CAPABILITY_UNKNOWN` ; sinon `READY`. Étape à approbation → bloqueur
  **informationnel** `MUTATION_AUTHORIZATION_REQUIRED` (jamais un octroi). Global : `NOT_READY` > `PARTIAL` > `READY`.
- **Couture d'exécution F82 :** `materializePlanFromAccepted` — pré-portes `AUTH_REQUIRED` puis `NO_ACCEPTED_PLAN`,
  délègue tout le reste à la porte (aucune logique propre, zéro LLM/planner).
- **Contrat `ExecutionCandidate` :** version `f82.1`, représentation `EXECUTION_CANDIDATE`, **inerte** ; conserve
  `acceptedPlanId/Hash`, `proposalId/Hash`, `contextHash`, et copie les liants amont avec `p.x ?? null` ; ne porte
  **aucun** champ `goalId/limits/authorization/permission/scopeGrant/executionToken/approval/agentRunId`.

## 6. Statuts de preuve par propriété (ÉTAPE 2)

Statuts : `PROVEN` / `CONTRACT-PROVEN` / `TESTED` / `BLOCKED` / `UNKNOWN` / `NOT IN SCOPE`. Aucune propriété
n'a été marquée `PROVEN` sur la seule base d'un nom ou d'un commentaire.

### A. Existence et unicité
| Propriété | Statut | Justification |
| --- | --- | --- |
| `EXISTING_ACCEPTED_PLAN_CONTRACT` | CONTRACT-PROVEN | `AcceptedCognitivePlan` L46, version f81.1 |
| `EXISTING_EXECUTION_CANDIDATE_CONTRACT` | CONTRACT-PROVEN | `ExecutionCandidate` L85, version f82.1 |
| `EXISTING_SINGLE_F82_MATERIALIZATION_AUTHORITY` | PROVEN | garde `14bb` : un seul export de porte + un seul export de couture ; égalité couture==porte (F93-P / F104-2) |
| `EXISTING_EXPLICIT_MATERIALIZATION_ENTRY` | PROVEN | appel uniquement explicite ; grep : seul le seam importe la porte ; `14bb` : aucun consommateur de production, aucune route HTTP |
| `EXISTING_NO_PARALLEL_MATERIALIZATION_AUTHORITY` | PROVEN | `14bb` : `newSeams=[]`, `newContracts=[]`, `dupSymbols=[]` |

### B. Validité et cohérence
| Propriété | Statut | Justification |
| --- | --- | --- |
| `EXISTING_ACCEPTED_PLAN_VALIDATION` | PROVEN | étapes 2-5 : porte de représentation + intégrité hash/id F81 réutilisée + validation structurelle F60 par étape |
| `EXISTING_PLAN_IDENTITY_PRESERVATION` | PROVEN | le candidat copie `acceptedPlanId/Hash` + `proposalId/Hash` + `contextHash` (F82-A / F93-J / F104-1) |
| `EXISTING_OBJECTIVE_CONSISTENCY` | TESTED | F82-C `OBJECTIVE_BINDING_MISMATCH` ; F104-1 (liant null quand non fourni) |
| `EXISTING_PROVENANCE_PRESERVATION` | PROVEN | F93-I : la provenance est liée au hash accepté (altération → `ACCEPTED_PLAN_HASH_MISMATCH`) |
| `EXISTING_TENANT_BOUNDARY` | PROVEN | `PLAN_TENANT_MISMATCH` + `TENANT_INVALID` (F82-F / F93-G) |
| `EXISTING_FAIL_CLOSED_INVALID_PLAN` | PROVEN | hash/id altérés (E/F), étape malformée (G) ; intégration F104 B3 tamper → `candidate=null` |
| `EXISTING_FAIL_CLOSED_MISSING_PLAN` | PROVEN | `ACCEPTED_PLAN_ABSENT` (porte) / `NO_ACCEPTED_PLAN` (couture) (F93-B / F82-N) |
| `EXISTING_FAIL_CLOSED_MISSING_REQUIRED_IDENTITY` | PROVEN | `AUTH_REQUIRED` (couture, principal authentifié requis) ; porte de représentation rejette une proposition brute (F93-H / F82-N) |
| `EXISTING_FAIL_CLOSED_FOREIGN_OR_INCONSISTENT_CONTEXT` | PROVEN | F82-D `CONTEXT_HASH_MISMATCH`, F82-C objectif, F93-G tenant étranger |

### C. Séparation des frontières
| Propriété | Statut | Justification |
| --- | --- | --- |
| `EXISTING_NO_AUTOMATIC_CANDIDATE_MATERIALIZATION` | PROVEN | `14bb` : l'acceptation F81/F92 n'appelle jamais la matérialisation ; porte de représentation |
| `EXISTING_NO_IMPLICIT_AUTHORIZATION` | PROVEN | le candidat ne porte aucun champ d'autorisation/octroi (F82-M / F93-M ; `14aq`+`14bb`) |
| `EXISTING_NO_IMPLICIT_EXECUTION` | PROVEN | résultat = `{ok,candidate,errors}` uniquement ; aucun AgentRun/ToolExecution ; deltas store executions/runs = 0 (F93-N) |
| `EXISTING_F82_TO_F83_BOUNDARY` | NOT IN SCOPE | auditer F83 franchirait la frontière ; F104 confirme qu'aucune porte F83 ne s'ouvre (voir §10) |
| `EXISTING_F83_TO_F84_BOUNDARY` | NOT IN SCOPE | au-delà de la frontière F104 ; jamais engagée |
| `EXISTING_F92_TO_F82_COMPATIBILITY` | PROVEN | le `AcceptedCognitivePlan` de la couture F92 alimente **sans modification** la porte/couture F82 (F93-A chaîne réelle + intégration F104 B1) |
| `EXISTING_F82_TEST_COVERAGE` | PROVEN | F82 unit A-O + intégration ; F93 unit A-P + intégration ; + incrément F104 |
| `EXISTING_ARCHITECTURE_GUARD` | PROVEN | `14aq` (internals F82) + `14bb` (lien de frontière F93) ; 62/62 |
| `EXISTING_LIVE_PROOF_CAPABILITY` | TESTED | `logs/p104_live_proof.json` généré contre le service réel ; génération modèle réel `NOT_INSTRUMENTED` |

### D. Interprétation des résultats (confirmations)
- Un plan accepté **n'est pas** automatiquement un candidat : la matérialisation exige un appel explicite à la
  porte/couture F82 (`14bb`, aucun appel implicite en production).
- Un candidat d'exécution **n'est pas** une autorisation : aucun champ `authorization/permission/scopeGrant/
  executionToken/approval/goalId/limits` ; `readiness != décision` ; bloquer `MUTATION_AUTHORIZATION_REQUIRED`
  **nomme** l'autorité future sans jamais l'octroyer.
- La matérialisation ne franchit **ni F83 ni F84** : zéro AgentRun, zéro ToolExecution, deltas = 0 (§10).
- Refus / absence / incohérence ne produisent **aucun candidat exploitable** (`candidate=null`).
- Aucun appel indirect, callback, événement ou continuation ne contourne ces règles (aucune route/automatisation).

## 7. Décision d'ingénierie

**CAS 1 — REUSE.** F82 existe déjà comme **unique** autorité de matérialisation, son contrat est cohérent avec
F92, et toutes les protections attendues sont présentes et amplement testées (F82 A-O, F93 A-P, gardes `14aq`+`14bb`).
Aucune non-conformité bloquant la frontière n'a été démontrée. En conséquence : **aucun changement de production**,
**aucun nouveau garde-fou redondant**, uniquement les tests manquants réellement nécessaires, une preuve ciblée,
arrêt à F104.

## 8. Changements réellement effectués

- **Fichiers de production créés : 0. Modifiés : 0.**
- Tests créés : `tests/unit/foundation-104-accepted-plan-to-candidate.test.mjs` et
  `tests/integration/foundation-104-accepted-plan-to-candidate.test.mjs`.
- Preuves/rapports : `logs/p104_live_proof.json`, le présent rapport, `docs/architecture/kelyos_vnext_foundation_104.json`.

## 9. Tests exécutés et résultats

**Référence avant changement (baseline) :** F82+F93+F81+F92 unit = 63/63 ; F82+F93 intégration = 12 pass / 3 skip ;
architecture = 62/62 ; `tsc -b` = exit 0.

**Incréments F104 (les deux lacunes réellement manquantes) :**
- `F104-1` — plan accepté **non lié** (branche F103) → appel **explicite** de la couture F82 → candidat dont les
  identités de liant amont (`objectiveId/objectiveHash/reasoningInputId/requestId`) valent **null**, l'identité
  `acceptedPlan`/`proposal`/`context` étant préservée, `readiness=READY`, objet **inerte/non autorisant**.
- `F104-2` — égalité couture == porte de contrat pour le plan non lié (une seule autorité, `candidateId` identique).
- `F104-3` — **pli de préparation à dépendance non résolue** : une étape au `dependsOn` pendant échoue de façon
  fail-closed en `NOT_READY` + `STEP_DEPENDENCY_UNRESOLVED:<stepId>` même si l'intégrité du hash et la validation
  par étape passent, l'étape bien formée restant `READY` et le candidat restant inerte.

*Résultats :* unit F104 **3/3** ; intégration F104 **3/3** ; bande frontière combinée **146 / 143 pass / 0 fail /
3 skip**. Aucune redondance : le cas **lié** ordinaire, les portes tamper/tenant/liant, les capacités
`UNKNOWN`/`NOT_READY`, le bloquer de mutation, le déterminisme et les garanties no-auth/no-exec sont **déjà** couverts
par F82 (A-O) et F93 (A-P).

## 10. Limite de la preuve en direct

`logs/p104_live_proof.json` (verdict **PASS**) déroule la frontière contre le **vrai** service d'exécution, en
**s'arrêtant immédiatement** après le candidat/le refus. Jamais `authorizeExecutionCandidate` (F83) ni
`executeAuthorizedExecution` (F84) ne sont appelés. Catégories honnêtes :
- deltas runs/executions/approvals/tenants/events/llm/gateway = **OBSERVED_ZERO** ;
- autorité unique explicite, absence de matérialisation automatique, candidat ≠ autorisation/exécution =
  **STRUCTURALLY_PROVEN** (garde `14bb`) + **BEHAVIORALLY_PROVEN** ;
- refus fail-closed sans candidat exploitable, plan non lié → identités null = **OBSERVED** ;
- génération réelle par LLM = **NOT_INSTRUMENTED** (Ollama injoignable ; la matérialisation est indépendante du
  modèle et ne reçoit aucun argument gateway/fournisseur) ;
- compteur runtime dédié F82/F93 = **NOT_INSTRUMENTED** (compensé par les deltas nuls + inspection structurelle).

Aucune preuve n'a exigé de franchir F83/F84 ; la capacité de preuve complète en aval est donc marquée indisponible
dans ce périmètre.

## 11. Non-régression

- **Unit complet :** 1712 / **1709 pass** / 0 fail / 0 cancelled / 3 skip  (F103 : 1706 pass → **+3**, exactement les 3 tests unit F104).
- **Intégration complet :** 678 / **614 pass** / **5 fail** / 59 skip  (F103 : 611 pass → **+3**, les 3 tests intégration F104 ; les échecs restent exactement **5**, tous hérités).
- **Échecs hérités — identité ET cause vérifiées :** `boot.test.mjs` (`ECONNREFUSED ::1:11434` / `127.0.0.1:11434`) ; `foundation-45-ai.test.mjs` ×4 (`OLLAMA_UNAVAILABLE` / « a real call was still attempted », attendu 201). **0 nouvelle régression.**
- **Gardes :** 62/62. **Build :** `tsc -b` exit 0 avant et après.

## 12. État Git

`GIT_AUDIT = BLOCKED`. Le répertoire `.git` existe, mais la branche `master` ne contient **aucun commit**, **0
fichier suivi**, **41 entrées non suivies**. Aucun commit fictif n'a été créé et les dates de modification ne sont
pas présentées comme un historique.

## 13. Risques résiduels

- La génération réelle par LLM d'un plan (amont) n'est pas instrumentée ici (Ollama injoignable) ; la frontière
  aval F92→F82 est **indépendante du modèle** et n'est pas affectée.
- Les contrôles de préparation (`STEP_*`, readiness) reposent sur des références de capacité **fournies par
  l'appelant** : F82 ne découvre jamais de capacité pour l'exécution. La qualité de la découverte amont est hors
  périmètre F104.
- L'absence de compteur runtime dédié à la matérialisation limite une preuve « par compteur » ; compensée par les
  deltas nuls observés et la structure inerte du résultat.

## 14. Verdict final et confirmation explicite

**Verdict : COMPLETE (A).** Le périmètre strict de FOUNDATION-104 satisfait ses critères : F82 est l'unique
autorité de matérialisation ; le lien plan accepté → candidat est conforme au contrat canonique ; l'appel est
explicite ; les entrées invalides échouent de façon sûre ; identité/provenance préservées ; aucun candidat depuis
une `PlanProposal` non acceptée. Ce verdict ne valide **pas** toute la chaîne d'exécution de KelyOS — uniquement
la frontière auditée.

- **F83 (autorisation) : NON ENGAGÉE.** Aucun appel à `authorizeExecutionCandidate` ; le candidat ne porte aucune
  surface d'autorisation ; delta approvals = 0.
- **F84 (exécution) : NON ENGAGÉE.** Aucun AgentRun/ToolExecution lancé ; deltas runs = executions = 0 ; stop
  immédiat après le candidat/le refus.
- **FOUNDATION-105 : NON ENGAGÉE.**

**STOP.**
