# FOUNDATION-105 — CANDIDAT D'EXÉCUTION → INVOCATION EXPLICITE DE L'AUTORITÉ D'AUTORISATION → DÉCISION → STOP

**Espace de travail :** `C:\Users\jerem\Desktop\OS2` · **Projet :** KelyOS vNext
**Frontière auditée :** `ExecutionCandidate (F82) → invocation explicite de l'autorité d'autorisation (F83) → décision d'autorisation conforme → STOP`
**Verdict :** COMPLETE (note A) · **Décision :** REUSE (CAS 1) · **Arrêt :** oui

---

## 1. Objectif exact

Vérifier qu'un candidat d'exécution `ExecutionCandidate` (F82) peut donner lieu à une **décision d'autorisation**
selon un mécanisme **explicite, déterministe, traçable et fail-closed**, que cette décision reste **strictement
distincte d'une exécution effective**, et que **F84 n'est jamais engagé**. Le résultat s'arrête immédiatement après
la production ou le refus de la décision d'autorisation ; aucun agent, outil, commande métier ou exécution n'est
lancé depuis le candidat.

Le rapport FOUNDATION-104 est traité comme **contexte de référence à revérifier**, non comme preuve de F82/F83 :
l'état réel du dépôt a été inspecté avant toute conclusion.

## 2. Frontière stricte

- **Autorisé :** inspection complète de F83 (implémentation + contrats publics), du type de décision, des autorités
  d'identité/tenant, des contrôles d'intégrité du candidat, des chemins de refus, des relations d'appel entrantes
  et sortantes ; ajout de tests strictement nécessaires ; correction minimale uniquement si une non-conformité
  prouvée appartient à F105 ; garde architecturale uniquement si aucune garde existante ne couvre la propriété.
- **Interdit :** engager F84 ; exécuter le candidat ; agent/outil externe ; route HTTP d'autorisation ou
  d'exécution ; deuxième autorité d'autorisation ; confondre plan accepté / candidat matérialisé / autorisation /
  exécution ; inventer permission, contexte d'identité ou preuve runtime ; supprimer/modifier des tests pour
  obtenir du vert ; corriger les 5 échecs Ollama hérités ; démarrer FOUNDATION-106.

**Aucune de ces interdictions n'a été franchie** (voir §10, §12, §14).

## 3. État initial constaté

- Le dépôt a été vérifié **en réel**, pas supposé : `tsc -b` = exit 0 ; 62 gardes architecturales, dernier id
  `14bj`, prochain id libre `14bk` ; Git = 0 commit, 0 fichier suivi, 41 entrées non suivies → `BLOCKED`.
- Cinq échecs d'intégration hérités liés à l'indisponibilité d'Ollama sur `:11434` (`boot.test.mjs` ×1,
  `foundation-45-ai.test.mjs` ×4). Aucun n'a été masqué ni présenté comme résolu.

## 4. Fichiers réellement inspectés

- `packages/contracts/src/execution-authorization.ts` (289 l.) — porte de contrat `authorizeExecutionCandidate` (L163) et `ExecutionAuthorization` (L58).
- `services/api/src/execution-authorization-boundary.ts` (64 l.) — couture d'exécution `authorizeCandidate` (L48).
- `packages/contracts/src/plan-materialization.ts` — `ExecutionCandidate` (F82, amont) réutilisé pour l'intégrité.
- `tests/unit/foundation-83-execution-authorization.test.mjs` (305 l., A-R) et son intégration (311 l.).
- `tests/unit/foundation-94-candidate-authorization-boundary.test.mjs` (332 l., A-P) et son intégration (411 l.).
- `tests/unit/foundation-95-authorization-execution-boundary.test.mjs` (273 l.) — frontière F83→F84 (aval), lue pour confirmer que F83 ne déclenche pas F84.
- Gardes `14ar` (internals F83) et `14bc` (L2264, lien de frontière F94 F82→F83) dans `tests/unit/architecture.test.mjs`.
- Vérification par recherche des **relations d'appel effectives** : **seul** le seam `execution-authorization-boundary.ts`
  importe la porte `authorizeExecutionCandidate` ; `authorizeCandidate` n'a **aucun appelant de production** (hors
  définition) ; F83 n'importe **aucun** module F84 (0 occurrence de `executeAuthorizedExecution`/`runAgent`/`ToolExecutor`) ;
  aucune route HTTP du serveur ne consomme la couture.

## 5. Contrats canoniques identifiés

- **Porte de contrat F83 :** `authorizeExecutionCandidate(candidate, {expectedTenantId, actorId, policy, acceptedPlan?})` —
  unique autorité d'autorisation. Échelle fail-closed (ordre exact) : `TENANT_INVALID` → `ACTOR_INVALID` →
  `CANDIDATE_ABSENT` → `NOT_AN_EXECUTION_CANDIDATE` (porte de représentation, rejette plan/proposition bruts) →
  `CANDIDATE_HASH_MISMATCH` / `CANDIDATE_ID_MISMATCH` / `CANDIDATE_TENANT_MISMATCH` (réutilise l'intégrité F82) →
  `POLICY_*` (`validateAgentRiskPolicy` F58) → `BINDING_NOT_AN_ACCEPTED_PLAN` / `BINDING_PLAN_INTEGRITY_MISMATCH` /
  `BINDING_PLAN_MISMATCH` / `BINDING_OBJECTIVE_MISMATCH` (seulement si `acceptedPlan` fourni) → `CANDIDATE_EMPTY` → puis **DÉCISION**.
- **Pli de décision :** intégrité de préparation (`READINESS_NOT_READY` / `STEP_NOT_READY`) ou de risque
  (`RISK_EXCEEDED` / `RISK_UNKNOWN`) non conforme → `DENIED` ; sinon signal d'approbation (`APPROVAL_REQUIRED`) →
  `REQUIRES_APPROVAL` ; sinon `AUTHORIZED`. Trois décisions mutuellement exclusives (`AUTHORIZATION_DECISIONS`).
- **Couture d'exécution F83 :** `authorizeCandidate({candidate, policy, acceptedPlan?, principal})` — pré-portes
  `AUTH_REQUIRED` (principal absent) puis `NO_EXECUTION_CANDIDATE` (candidat absent), délègue tout le reste à la
  porte. Le **tenant et l'acteur font foi** uniquement depuis le principal authentifié, jamais depuis le candidat.
- **Contrat `ExecutionAuthorization` :** version `f83.1`, représentation **`EXECUTION_AUTHORIZATION`** (distincte de
  l'exécution), **inerte** ; porte `decision/reasons`, `candidateId/Hash`, `acceptedPlanId/Hash`,
  `objectiveId/Hash` (copiés `c.objectiveId ?? null` → null pour un candidat non lié), `riskCeiling/approvalAboveRisk`,
  `provenance {actorId, decidedBy:"F83.AuthorizationPolicyGate", basis}`, `authorizationId/Hash`. Ne porte **aucun**
  champ `goalId/limits/agentRunId/executionResult/toolResult/mutation métier`.
- **Réutilisation, pas de double autorité :** l'intégrité réutilise `computeExecutionCandidateHash`/`deriveExecutionCandidateId`
  (F82), `computeAcceptedPlanHash`/`deriveAcceptedPlanId` (F81), `validateAgentRiskPolicy`/`riskRank`/`isRiskWithin`/
  `AGENT_RISK_BANDS` (F58) et `hashContent` (F18). Aucun `createHash`/`crypto`/`ApprovalStore`/store/governor déclaré.

## 6. Statuts de preuve par propriété (ÉTAPE 2)

Statuts : `PROVEN` / `CONTRACT-PROVEN` / `TESTED` / `BLOCKED` / `UNKNOWN` / `NOT IN SCOPE`. Aucune propriété
n'a été marquée `PROVEN` sur la seule base d'un nom ou d'un commentaire.

### A. Autorité canonique
| Propriété | Statut | Justification |
| --- | --- | --- |
| `EXISTING_F83_AUTHORITY` | CONTRACT-PROVEN | `ExecutionAuthorization` L58 (f83.1) + porte `authorizeExecutionCandidate` L163 |
| `EXISTING_SINGLE_F83_AUTHORITY` | PROVEN | garde `14bc` : un seul export de porte + un seul export de couture ; égalité couture==porte (F94-P) |
| `EXISTING_EXPLICIT_ENTRY_DISTINCT_FROM_CONTRACT` | PROVEN | entrée = appel explicite du seam/gate ; grep : seul le seam importe la porte ; `authorizeCandidate` sans appelant de production |
| `EXISTING_NO_CONCURRENT_OR_DUPLICATE_AUTHORITY` | PROVEN | `14bc` : `newSeams=[]`, `newContracts=[]`, `dupSymbols=[]`, énum `AUTHORIZATION_DECISIONS` unique |
| `EXISTING_F83_NOT_AUTO_ENGAGED` | PROVEN | `14bc` : aucun module ne chaîne automatiquement la matérialisation F82 vers l'autorisation F83 ; `14bb` : F82 n'appelle jamais F83 |

### B. Identité et tenant
| Propriété | Statut | Justification |
| --- | --- | --- |
| `EXISTING_CANDIDATE_TO_PLAN_LINK` | PROVEN | liant `acceptedPlanId/Hash` + objectif vérifiés par la branche `BINDING_*` (F83-G/H) ; `acceptedPlan` optionnel |
| `EXISTING_TENANT_FROM_IDENTITY_NOT_CANDIDATE` | PROVEN | seam : `expectedTenantId`/`actorId` viennent **uniquement** du principal ; `CANDIDATE_TENANT_MISMATCH` si divergence (F83-F/Q ; integration B3) |
| `EXISTING_FOREIGN_CANDIDATE_REFUSED` | PROVEN | F83-Q principal étranger → refus ; `CANDIDATE_TENANT_MISMATCH` |
| `EXISTING_FAIL_CLOSED_ABSENT_OR_INVALID_IDENTITY` | PROVEN | `AUTH_REQUIRED` (principal null) ; `ACTOR_INVALID`/`TENANT_INVALID` (porte) ; `NOT_AN_EXECUTION_CANDIDATE` si objet nommé seul (F94-F) |
| `EXISTING_CONTROLS_BY_CANONICAL_AUTHORITY` | PROVEN | intégrité/tenant/liant re-vérifiés **par la porte F83** (F82/F81 réutilisés), non supposés d'une étape antérieure |

### C. Décision explicite
| Propriété | Statut | Justification |
| --- | --- | --- |
| `EXISTING_DECISION_REQUIRED_AND_VALID` | PROVEN | `decision` ∈ {DENIED, REQUIRES_APPROVAL, AUTHORIZED} ; plié par la porte ; aucune décision par défaut positive |
| `EXISTING_ABSENCE_OR_INVALID_REFUSED` | PROVEN | `CANDIDATE_ABSENT`/`NOT_AN_EXECUTION_CANDIDATE`/`POLICY_*` → `ok=false`, `authorization=null` |
| `EXISTING_ACCEPT_VS_REFUSE_DISTINCT` | PROVEN | `ok` + décision explicite + `errors` structurés ; trois décisions exclusives |
| `EXISTING_NOT_MISINTERPRETABLE_AS_AUTHORIZATION` | PROVEN | `readiness=READY` (F82) n'est **pas** une autorisation ; proposition/plan rejetés en entrée (F83-K, F94-F) |
| `EXISTING_DECISIONS_KEEP_IDENTITY_PROVENANCE` | PROVEN | `candidateId/Hash`, `acceptedPlanId/Hash`, `provenance.decidedBy` portés par la décision (F105-1) |

### D. Limites de l'autorisation
| Propriété | Statut | Justification |
| --- | --- | --- |
| `EXISTING_RESULT_IS_DECISION_ONLY` | PROVEN | résultat = `{ok, authorization, errors}` uniquement ; aucun champ d'exécution (F105-1, integration B1) |
| `EXISTING_PERMISSIONS_BOUNDED_COHERENT` | PROVEN | plafond de risque borné par `policy` (F58) ; `approvalAboveRisk` ; `RISK_EXCEEDED`/`RISK_UNKNOWN` → DENIED (F83-L2) |
| `EXISTING_NON_REUSABLE_ACROSS_CONTEXT` | PROVEN | **incrément F105-3** : deux candidats distincts → `authorizationId`/`authorizationHash` distincts, chacun lié à son propre `candidateHash` ; pas de réutilisation croisée |
| `EXISTING_NON_FORGEABLE_FROM_UNTRUSTED_DATA` | PROVEN | tamper de `candidateHash` → `CANDIDATE_HASH_MISMATCH` (F83-I, integration B3) ; tenant du candidat ne prime jamais le principal (F83-F) |
| `EXISTING_NO_INVENTED_FIELDS` | PROVEN | aucun nouveau champ/tokens/permission inventé ; le contrat existant f83.1 suffit |

### E. Aucun passage implicite à F84
| Propriété | Statut | Justification |
| --- | --- | --- |
| `EXISTING_F83_NO_F84_IMPORT` | PROVEN | grep : F83 n'importe aucun module F84 ; 0 occurrence de `executeAuthorizedExecution`/`runAgent`/`ToolExecutor` |
| `EXISTING_ACCEPTANCE_NO_AUTO_F83` | PROVEN | `14bb`/`14bc` : l'acceptation F81/F92 et la matérialisation F82 n'appellent jamais F83 |
| `EXISTING_POSITIVE_DECISION_NO_AUTO_F84` | PROVEN | `AUTHORIZED` ne crée rien ; deltas runs/executions = 0 (integration B1, preuve live) |
| `EXISTING_NO_BYPASS_ROUTE_CALLBACK_EVENT` | PROVEN | aucune route HTTP vers la couture ; aucun appelant de production ; aucun callback/événement |
| `EXISTING_NO_BUSINESS_EFFECT_DURING_PROOF` | PROVEN | preuve live : llm/gateway/runs/executions/approvals deltas = **OBSERVED_ZERO** |

## 7. Décision d'ingénierie

**CAS 1 — REUSE.** F83 existe déjà comme **unique** autorité d'autorisation (porte de contrat + couture
d'exécution), son résultat est une décision **distincte** de l'exécution, toutes les protections attendues (§5 A-E)
sont présentes et amplement testées (F83 A-R, F94 A-P, intégrations) et gardées (`14ar` internals + `14bc` lien de
frontière F82→F83). La frontière auditée **est** le domaine propre de F94, déjà mis en œuvre. Aucune non-conformité
bloquant la frontière n'a été démontrée. En conséquence : **aucun changement de production**, **aucun nouveau
garde-fou redondant**, uniquement les deux tests manquants réellement nécessaires, une preuve ciblée, arrêt à F105.

## 8. Changements réellement effectués

- **Fichiers de production créés : 0. Modifiés : 0.**
- Tests créés : `tests/unit/foundation-105-candidate-to-authorization.test.mjs` et
  `tests/integration/foundation-105-candidate-to-authorization.test.mjs`.
- Preuves/rapports : `logs/p105_live_proof.json`, le présent rapport, `docs/architecture/kelyos_vnext_foundation_105.json`.

## 9. Tests exécutés et résultats

**Référence avant changement (baseline F105) :** F83+F94+F95 unit + architecture = 111/111 ; F83+F94 intégration =
13 pass / 2 skip ; `tsc -b` = exit 0 ; 62 gardes.

**Incréments F105 (les deux lacunes réellement manquantes, sans redondance avec F83-C/E/L/L2) :**
- `F105-1` — candidat **non lié** `READY` (branche F104) autorisé **sans** `acceptedPlan` → décision `AUTHORIZED`
  portant l'identité d'objectif **null** (`objectiveId`/`objectiveHash` = null, jamais fabriquée), liants
  `candidateId/Hash`/`acceptedPlanId` préservés, résultat = `{ok, authorization, errors}` uniquement, objet inerte,
  aucun champ d'exécution, aucune mention `EXECUTED/COMPLETED/SUCCESS`.
- `F105-2` — candidat non lié autorisé **avec** son plan accepté non lié correspondant → le liant `null==null` passe
  → `AUTHORIZED`.
- `F105-3` — **liaison de contexte / non-réutilisabilité** (§5.D) : deux candidats distincts → `authorizationId`/
  `authorizationHash` distincts, chacun lié à son propre `candidateHash` ; ré-autoriser B reproduit l'identité de B
  (et non celle de A) — une autorisation n'est pas un jeton réutilisable pour un autre candidat.

*Résultats :* unit F105 **3/3** ; intégration F105 **3/3** (B1 explicite→AUTHORIZED deltas nuls ; B2 non lié→
identité null ; B3 refus tenant étranger / hash altéré / candidat null). Bande frontière combinée (F83+F94+F95+F105
unit + architecture) = **114 / 114 pass / 0 fail** ; bande intégration (F83+F94+F95+F105) = **24 / 21 pass / 0 fail /
3 skip** (les 3 skips sont les suites R1 Ollama réelles). Aucune redondance : le cas **lié** ordinaire, les portes
tamper/tenant/liant, la préparation/risque→DENIED, `REQUIRES_APPROVAL`, le déterminisme, le zéro-LLM et la garantie
AUTHORIZED≠EXECUTED sont **déjà** couverts par F83 (A-R) et F94 (A-P).

## 10. Limite de la preuve en direct

`logs/p105_live_proof.json` (verdict **PASS**) déroule la frontière contre le **vrai** service d'exécution :
`ExecutionCandidate` (F82, via F92→F82) → **unique appel explicite** de l'autorité F83 → `AUTHORIZED` inerte → STOP.
Jamais `executeAuthorizedExecution` (F84) n'est importé ou appelé. Catégories honnêtes :
- `AUTHORIZED` créé, lié au `candidateHash`/`acceptedPlanId`, `reasons=[]` = **OBSERVED** ;
- deltas llm/gateway/runs/events/approvals/executions/tenants = **OBSERVED_ZERO** ;
- autorité unique, F83 jamais auto-déclenché par F82, absence de porte F84, décision distincte de l'exécution =
  **STRUCTURALLY_PROVEN** (gardes `14ar`+`14bc`) + **BEHAVIORALLY_PROVEN** ;
- refus fail-closed sans autorisation (tenant étranger `CANDIDATE_TENANT_MISMATCH`, hash altéré
  `CANDIDATE_HASH_MISMATCH`), candidat non lié → identité objectif null = **OBSERVED** ;
- génération réelle par LLM = **NOT_INSTRUMENTED** (Ollama injoignable ; F83 ne reçoit aucun argument
  gateway/fournisseur/agent) ;
- compteur runtime dédié F83 = **NOT_INSTRUMENTED** (compensé par les deltas nuls + inspection structurelle +
  forme inerte de la décision).

Aucune preuve n'a exigé de franchir F84 ; la capacité de preuve d'exécution effective en aval est donc marquée
indisponible dans ce périmètre (et volontairement non sollicitée).

## 11. Non-régression

- **Unit complet :** 1715 / **1712 pass** / 0 fail / 0 cancelled / 3 skip  (F104 : 1709 pass → **+3**, exactement les 3 tests unit F105).
- **Intégration complet :** 681 / **617 pass** / **5 fail** / 59 skip  (F104 : 614 pass → **+3**, les 3 tests intégration F105 ; les échecs restent exactement **5**, tous hérités).
- **Échecs hérités — identité ET cause vérifiées :** `boot.test.mjs:15` (`ECONNREFUSED ::1:11434` / `127.0.0.1:11434`) ; `foundation-45-ai.test.mjs` ×4 (l. 66/100/122/136, `OLLAMA_UNAVAILABLE` / « a real call was still attempted »). **0 nouvelle régression.**
- **Gardes :** 62/62. **Build :** `tsc -b` exit 0 avant et après.

## 12. État Git

`GIT_AUDIT = BLOCKED`. Le répertoire `.git` existe, mais la branche ne contient **aucun commit** (`HEAD` = unknown
revision), **0 fichier suivi**, **41 entrées non suivies**. Aucun commit fictif n'a été créé et les dates de
modification ne sont pas présentées comme un historique.

## 13. Risques résiduels

- La génération réelle par LLM (amont, F80) n'est pas instrumentée ici (Ollama injoignable) ; la frontière
  F82→F83 est **indépendante du modèle** (aucun argument gateway/fournisseur) et n'est pas affectée.
- L'absence de compteur runtime dédié à l'autorisation limite une preuve « par compteur » ; compensée par les
  deltas nuls observés et la forme inerte de la décision.
- Un objet marqué du seul nom `candidate` sans représentation `EXECUTION_CANDIDATE` valide s'écrase à l'intérieur de
  l'intégrité F82 réutilisée (GAP documenté F94-F, hors périmètre F105, non corrigé) ; la porte rejette bien, mais
  par une erreur d'intégrité plutôt qu'un code `NOT_AN_EXECUTION_CANDIDATE` dédié.

## 14. Verdict final et confirmation explicite

**Verdict : COMPLETE (A).** Le périmètre strict de FOUNDATION-105 satisfait ses critères : F83 est l'unique autorité
d'autorisation ; l'appel est explicite ; la décision est conforme, bornée, contextuelle et non réutilisable ;
identité/provenance préservées ; le résultat reste **strictement distinct** d'une exécution ; les entrées invalides
(foreign/tamper/absence/non-candidat) échouent de façon sûre sans autorisation. Ce verdict ne valide **pas** toute
la chaîne d'exécution de KelyOS — uniquement la frontière auditée.

- **F84 (exécution) : NON ENGAGÉE.** Aucun `executeAuthorizedExecution`/AgentRun/ToolExecution importé ou appelé ;
  deltas runs = executions = 0 ; stop immédiat après la décision/le refus.
- **F82 / F92 : NON MODIFIÉS.** Leur responsabilité (candidat inerte / acceptation) n'a pas été déplacée.
- **FOUNDATION-106 : NON ENGAGÉE.**

**STOP.**
