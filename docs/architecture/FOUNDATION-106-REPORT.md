# FOUNDATION-106 — AUTORISATION D'EXÉCUTION → INVOCATION EXPLICITE DE F84 → RÉSULTAT D'EXÉCUTION → STOP

**Espace de travail :** `C:\Users\jerem\Desktop\OS2` · **Projet :** KelyOS vNext
**Frontière auditée :** `ExecutionAuthorization (F83) → invocation explicite de F84 → résultat d'exécution → STOP`
**Verdict :** COMPLETE (note A) · **Décision :** REUSE (CAS 1) · **Arrêt :** oui · **F85 engagée :** NON

---

## 1. Objectif exact

Vérifier qu'une autorisation d'exécution `ExecutionAuthorization` (F83, décision `AUTHORIZED`) peut donner lieu à
une **exécution effective** selon un mécanisme **explicite, unique, déterministe, traçable et fail-closed**, que le
résultat reste **strictement distinct d'une clôture/vérification aval (F85)** et **d'une continuation cognitive**, et
que **F85/F86/continuation ne sont jamais engagés**. La phase s'arrête **immédiatement après la production ou le refus
du résultat d'exécution relevant de F84**.

Les rapports FOUNDATION-84/95/105 sont traités comme **contexte de référence à revérifier**, non comme preuve de F84 :
l'état réel du dépôt a été inspecté avant toute conclusion.

## 2. Frontière stricte

- **Autorisé :** inspection complète de F84 (implémentation + exports + contrat consommé F83), des fonctions
  consommant/validant l'autorisation, de la relation autorisation ↔ identité du candidat ↔ `candidateHash`, de
  l'identité tenant/acteur et de sa provenance, de la représentation du résultat produit par F84, des erreurs/refus
  existants, des appels/imports/coutures de F84, des tests unitaires/intégration/gardes existants, de tout compteur/
  journal/outil de preuve, de tout appel F85 (pour prouver qu'il n'est **pas** déclenché) ; ajout de tests strictement
  nécessaires ; correction minimale uniquement si une non-conformité **prouvée** appartient à F106 ; garde
  architecturale uniquement si aucune garde existante ne couvre la propriété.
- **Interdit :** engager F85 ; clôturer l'exécution via F85 ; déclencher une continuation cognitive ; engager F86 ou
  toute phase ultérieure ; exécuter une opération externe irréversible pour fabriquer une preuve ; deuxième autorité
  d'exécution ; route HTTP d'exécution ; inventer preuve/permission/concept d'identité ; modifier des tests non liés
  pour obtenir du vert ; corriger les 5 échecs Ollama hérités ; démarrer FOUNDATION-107.

**Aucune de ces interdictions n'a été franchie** (voir §10, §12, §14).

## 3. État initial constaté

- Dépôt vérifié **en réel** : `tsc -b` = exit 0 ; 62 gardes architecturales, dernier id `14bj`, prochain id libre
  `14bk` ; Git = 0 commit, 0 fichier suivi, 43 entrées non suivies → `BLOCKED`.
- Cinq échecs d'intégration hérités liés à l'indisponibilité d'Ollama sur `:11434` (`boot.test.mjs` ×1,
  `foundation-45-ai.test.mjs` ×4). Aucun n'a été masqué ni présenté comme résolu.
- Baseline frontière : F84 + F95 unit + architecture = **93/93** ; F84 + F95 intégration = **8 pass / 0 fail / 2 skip**
  (les 2 skips sont les suites R1 Ollama réelles).

## 4. Fichiers réellement inspectés

- `services/api/src/authorized-execution-boundary.ts` (330 l.) — **couture F84** `executeAuthorizedExecution` (L174),
  paramétrage `AuthorizedExecutionParams` (L72), résultat `AuthorizedExecutionResult` (L84), échelle fail-closed
  `halt()` (L114), mapping des étapes `candidateStepsToTemplate()` (L136), appel **unique** `runAgent` (L305,
  `idempotencyKey = authorization.authorizationId`), retour surfaced (L316-328).
- `packages/contracts/src/execution-authorization.ts` — contrat consommé `ExecutionAuthorization` (f83.1,
  représentation `EXECUTION_AUTHORIZATION`, `objectiveId` copié `c.objectiveId ?? null`).
- `packages/contracts/src/agent.ts` (L307-332) — `AgentProfile` (un **plafond**, jamais une concession) et `AgentRun`
  (pas de champ `objectiveId` : l'identité d'exécution vient du profil lié à l'autorisation).
- `packages/contracts/src/index.ts` (L235-259) — `ExecutionProof` (runId/tenantId/traceId/eventSeq/finalized/status…).
- `services/api/src/execution-outcome-boundary.ts` (L140) — `closeVerifiedExecutionOutcome` (**F85**, avale) : module
  **séparé**, jamais importé ni appelé par F84.
- `tests/unit/foundation-84-authorized-execution.test.mjs` (340 l., §15 A-L + C2 idempotence + §22),
  `tests/unit/foundation-95-authorization-execution-boundary.test.mjs` (274 l., A-P sur de **vraies** autorisations F83),
  `tests/integration/foundation-84-*.test.mjs` (255 l.), `tests/integration/foundation-95-*.test.mjs` (362 l.),
  `tests/database/foundation-84-*.test.mjs` (193 l.).
- Gardes `14as` (internals F84, L1608) et `14bd` (lien de frontière F95 F83→F84, L2351) dans
  `tests/unit/architecture.test.mjs` — notamment L2416 : F84 n'auto-invoque **aucune** clôture/consommation/
  continuation ; L2427 : `f84Consumers` `deepEqual []` ; L2418 : aucune route HTTP vers F84 ; L2420 : F83 n'exécute jamais.
- Vérification par recherche des **relations d'appel effectives** : `executeAuthorizedExecution` n'est défini **que**
  dans `authorized-execution-boundary.ts` ; F84 n'importe **aucun** module F85/F86/continuation ; **aucun** module de
  production n'auto-invoque F84 ; F84 n'importe que `runAgent` (runtime gouverné existant) + les autorités
  d'intégrité réutilisées.

## 5. Contrats canoniques identifiés

- **Couture d'exécution F84 :** `executeAuthorizedExecution(deps, {authorization, candidate, acceptedPlan?, principal, traceId, now?})` —
  **seule** autorité d'exécution. Échelle fail-closed (**tout** avant `runAgent`, donc refus ⇒ `executionCalls = 0`) :
  `AUTH_REQUIRED` → `NO_AUTHORIZATION` → `NOT_AN_EXECUTION_AUTHORIZATION` (porte de représentation) → `NOT_AUTHORIZED`
  (la décision doit être `AUTHORIZED` ; jamais d'upgrade de `DENIED`/`REQUIRES_APPROVAL`) → `AUTHORIZATION_HASH_MISMATCH` /
  `AUTHORIZATION_ID_MISMATCH` (intégrité de l'autorisation, réutilisation F83) → `NO_CANDIDATE` /
  `NOT_AN_EXECUTION_CANDIDATE` / `CANDIDATE_INTEGRITY_MISMATCH` (réutilisation F82) → `AUTHORIZATION_CANDIDATE_BINDING_MISMATCH`
  (garde anti-rejeu/anti-échange) → `TENANT_MISMATCH` (principal/autorisation/candidat) → branche `BINDING_*` (si plan
  fourni) → `READINESS_NOT_READY` / `CANDIDATE_EMPTY` / `STEP_NOT_READY` → puis construction du profil **plafond** et
  **un seul** `runAgent`.
- **Profil plafond :** `profileId = f83-authorized-<authorizationId>` ; `allowedTools` = outils uniques des étapes ;
  `capabilities` = union **jamais élargie** ; `riskPolicy` issu du plafond d'autorisation / ligne d'approbation ;
  `autonomy = BOUNDED`.
- **Résultat `AuthorizedExecutionResult` :** `{admitted, executionCalls:0|1, authorizationId|null, agentRunId, status,
  run|null, executionProof|null, verification|null, ok, error, errors[]}` — DTO de service surfacing la **preuve
  existante** `ExecutionProof` et la **vérification existante**, **jamais fabriquées**. **Nouveau contrat = 0.**
- **Réutilisation, pas de double autorité :** F84 n'utilise que `compute/derive ExecutionAuthorization /
  ExecutionCandidate / AcceptedPlan` (contrats) + `runAgent` + le type `Principal`. Aucun `createHash`/`crypto`, aucun
  second runtime/executeur/preuve/hash, aucun `ApprovalStore`/governor, aucun LLM/gateway, aucune route/env/fs.

## 6. Statuts de preuve par propriété (ÉTAPE B — 20 déterminations)

Statuts : `PROVEN` / `CONTRACT-PROVEN` / `TESTED` / `NOT_INSTRUMENTED` / `UNKNOWN`. Aucune propriété n'a été marquée
`PROVEN` sur la seule base d'un nom ou d'un commentaire ; `NOT_INSTRUMENTED` n'a **pas** été classé `PROVEN`.

| Propriété | Statut | Justification |
| --- | --- | --- |
| `EXISTING_SINGLE_EXECUTION_AUTHORITY` | PROVEN | `executeAuthorizedExecution` = seul export F84 ; garde `14bd` `f84Consumers == []` ; seul `runAgent` (existant) est appelé |
| `EXISTING_EXPLICIT_F84_INVOCATION` | PROVEN | entrée = appel direct ; garde `14bd` : aucune route HTTP, aucun auto-appel de production |
| `EXISTING_AUTHORIZATION_REQUIRED` | PROVEN | `AUTH_REQUIRED`/`NO_AUTHORIZATION`/`NOT_AN_EXECUTION_AUTHORIZATION` (F84-A/E, F95-E) |
| `EXISTING_AUTHORIZATION_INTEGRITY_VALIDATION` | PROVEN | `AUTHORIZATION_HASH_MISMATCH`/`AUTHORIZATION_ID_MISMATCH` sur décision altérée (F84-F, F95-G) |
| `EXISTING_CANDIDATE_IDENTITY_BINDING` | PROVEN | `AUTHORIZATION_CANDIDATE_BINDING_MISMATCH` sur échange/rejeu vers un autre candidat (F84-H, F95-H, F106-2) |
| `EXISTING_CANDIDATE_HASH_BINDING` | PROVEN | intégrité du candidat revérifiée via `computeExecutionCandidateHash` (F82) → `CANDIDATE_INTEGRITY_MISMATCH` ; `candidateHash` de l'autorisation doit égaler celui du candidat (F84-G) |
| `EXISTING_TENANT_BOUNDARY` | PROVEN | `TENANT_MISMATCH` sauf si principal == autorisation == candidat ; principal étranger refusé (F84-I, F95-I, F106-B2) |
| `EXISTING_ACTOR_PROVENANCE` | PROVEN | acteur provient du principal authentifié via la provenance F83 réutilisée ; run lié à l'identité d'autorisation, jamais un acteur frais |
| `EXISTING_EXPLICIT_REFUSAL_HANDLING` | PROVEN | `halt()` renvoie `executionCalls 0` + `errors` structurés pour chaque barre de l'échelle ; jamais de défaut positif |
| `EXISTING_FAIL_CLOSED_INVALID_AUTHORIZATION` | PROVEN | hash/id altéré, décision non-`AUTHORIZED`, mauvaise représentation → `executionCalls 0` (F84-D/F, F95-F/L) |
| `EXISTING_FAIL_CLOSED_MISSING_AUTHORIZATION` | PROVEN | `NO_AUTHORIZATION` / autorisation null → `executionCalls 0` (F84-E, F106-B2) |
| `EXISTING_FAIL_CLOSED_FOREIGN_OR_MISMATCHED_AUTHORIZATION` | PROVEN | tenant étranger + candidat échangé → `executionCalls 0` + **zéro** mouvement de store (F84-H/I, F95-H/I, F106-B2) |
| `EXISTING_NO_IMPLICIT_EXECUTION` | PROVEN | **incrément F106-2** : détenir une autorisation `AUTHORIZED` valide meut **ZERO** compteur jusqu'à l'appel explicite ; `runAgent` invoqué **uniquement** dans F84 |
| `EXISTING_NO_DUPLICATE_EXECUTION_AUTHORITY` | PROVEN | garde `14as` : aucun second runtime/executeur/preuve/hash ; F84 n'importe que `runAgent` + intégrité |
| `EXISTING_RESULT_CONTRACT` | PROVEN | `AuthorizedExecutionResult` = DTO surfacing preuve/vérification **existantes** ; nouveau contrat = 0 |
| `EXISTING_NO_IMPLICIT_F85_CLOSURE` | PROVEN | garde `14bd` L2416 : F84 n'auto-invoque **ni** `closeVerifiedExecutionOutcome` **ni** `consumeVerifiedExecutionOutcome` ; aucun champ `outcome` ; F84 n'importe pas la frontière d'issue ; scan STOP F106 |
| `EXISTING_NO_IMPLICIT_CONTINUATION` | PROVEN | garde `14bd` L2416 : F84 n'auto-invoque **ni** `proposeContinuationFromOutcome` **ni** `acceptContinuationProposal` ; aucun champ `continuation`/`nextAuthorization` ; aucune seconde exécution chaînée |
| `EXISTING_F84_TEST_COVERAGE` | PROVEN | unit F84 A-L + C2 + §22 ; unit F95 A-P (vraies autorisations F83) ; intégrations F84 + F95 ; database F84 ; F106 ajoute le handoff non lié + le contre-facte |
| `EXISTING_ARCHITECTURE_GUARD` | PROVEN | `14as` internals F84 + `14bd` lien de frontière F83→F84 ; 62/62 pass |
| `EXISTING_LIVE_PROOF_CAPABILITY` | TESTED | `logs/p106_live_proof.json` (verdict PASS) généré contre le vrai service ; génération modèle réel `NOT_INSTRUMENTED` (Ollama injoignable) |

## 7. Décision d'ingénierie

**CAS 1 — REUSE.** F84 existe déjà comme **unique** autorité d'exécution (couture `executeAuthorizedExecution`, appel
**exactement une fois** du runtime gouverné existant `runAgent`), son appel est **explicite** (aucun module de
production ne l'auto-invoque), le résultat reste **distinct** d'une clôture/continuation (aucun champ `outcome`,
séparation structurelle de `execution-outcome-boundary.ts`), et toutes les protections attendues (§6) sont présentes,
amplesment testées (F84 A-L, F95 A-P, intégrations, database) et gardées (`14as` internals + `14bd` lien de frontière
F83→F84). La frontière auditée **est** le domaine propre de F95, déjà mis en œuvre. **Aucune non-conformité bloquant
la frontière n'a été démontrée.** En conséquence : **aucun changement de production**, **aucun nouveau garde-fou
redondant**, uniquement les deux incrémentaux manquants réellement nécessaires, une preuve ciblée, arrêt à F106.

## 8. Changements réellement effectués

- **Fichiers de production créés : 0. Modifiés : 0.**
- Tests créés : `tests/unit/foundation-106-authorization-to-execution.test.mjs` et
  `tests/integration/foundation-106-authorization-to-execution.test.mjs`.
- Preuves/rapports : `logs/p106_live_proof.json`, le présent rapport, `docs/architecture/kelyos_vnext_foundation_106.json`.

## 9. Tests exécutés et résultats

**Incrémentaux F106 (les deux lacunes réellement manquantes, sans redondance avec F84 A-L / F95 A-P) :**
- `F106-1` — **handoff non lié F105→F106** : une **vraie** autorisation F83 produite **sans** `acceptedPlan`
  (`objectiveId` null) s'exécute **exactement une fois** via le vrai runtime F84 (`executionCalls 1`, `SUCCEEDED`) ;
  le run reste lié à l'identité d'autorisation réutilisée (`profileId = f83-authorized-<authId>`), tenant cohérent,
  `ExecutionProof` **COMPLETED** + vérification **réutilisée** (jamais fabriquée), **aucun objectif fabriqué**,
  zéro gateway, STOP (aucun champ `outcome`/`continuation`).
- `F106-2` — **AUTHORIZED ≠ EXECUTÉ comme contre-facte de compteurs** : détenir une autorisation `AUTHORIZED` valide
  meut **ZERO** compteur de store (`deepEqual`) ; seul l'appel explicite F84 persiste le run ; un échange vers un autre
  candidat est refusé (`AUTHORIZATION_CANDIDATE_BINDING_MISMATCH`) sans **aucun** mouvement supplémentaire.

*Résultats :* unit F106 **2/2** ; intégration F106 **2/2** (B1 handoff non lié exécuté une fois avec deltas honnêtes ;
B2 refus échange/étranger/absent → `executionCalls 0` + zéro mouvement). Bande frontière combinée (F84+F95+F106 unit +
architecture) = **95 / 95 pass / 0 fail** ; bande intégration (F84+F95+F106) = **12 / 10 pass / 0 fail / 2 skip** (les
2 skips sont les suites R1 Ollama réelles). Les vérifications échoueraient bien si la propriété visée était violée
(assertions `executionCalls`/`status`/`profileId`/`deepEqual`/scan de champs).

## 10. Limite de la preuve en direct

`logs/p106_live_proof.json` (verdict **PASS**) déroule la frontière contre le **vrai** service d'exécution :
authentification non liée F83 (sans `acceptedPlan`, `objectiveId` null) → **unique appel explicite** de F84 → **une**
exécution `SUCCEEDED` + `ExecutionProof` COMPLETED + vérification réutilisée → refus (échange/tenant étranger/absent)
→ STOP. Jamais `closeVerifiedExecutionOutcome` (F85) n'est importé ou appelé. Catégories honnêtes :
- `AUTHORIZED` détenu → deltas runs/executions = **OBSERVED_ZERO** (AUTHORIZED ≠ EXECUTÉ) ;
- exécution F84 explicite → runs **+, executions +2, events +26** = **OBSERVED** (une exécution autorisée n'est pas à
  effet nul) ; gateway/LLM/approbations = **OBSERVED_ZERO** ;
- run lié à l'identité d'autorisation (`profileId == f83-authorized-<id>`), preuve/vérification **existantes**
  surfaced, **OBSERVED** ;
- refus fail-closed → `executionCalls 0` + **zéro** mouvement de store = **OBSERVED** ;
- absence de clôture F85 / continuation = **BEHAVIORALLY_PROVEN + STRUCTURALLY_PROVEN** (aucun import/appel ; aucun
  champ `outcome`/`continuation` ; garde `14bd`) ;
- génération réelle par LLM = **NOT_INSTRUMENTED** (Ollama injoignable ; F84 ne reçoit aucun argument
  gateway/fournisseur ; un fournisseur enregistreur tient lieu d'amont inutilisé) ;
- compteur runtime dédié F84 = **NOT_INSTRUMENTED** (compensé par les deltas store run/execution/event + deltas nuls
  gateway/LLM/approbation + forme fail-closed du résultat).

Aucune opération externe irréversible n'a été exécutée pour fabriquer la preuve ; le run utilise les outils
**lecture seule** gouvernés existants (`clock.now`, `system.health`). La preuve live **s'arrête à F84** et ne clôture
pas via F85.

## 11. Non-régression

- **Unit complet :** 1717 / **1714 pass** / 0 fail / 0 cancelled / 3 skip  (F105 : 1712 pass → **+2**, exactement les 2 tests unit F106).
- **Intégration complet :** 683 / **619 pass** / **5 fail** / 59 skip  (F105 : 617 pass → **+2**, les 2 tests intégration F106 ; les échecs restent exactement **5**, tous hérités).
- **Échecs hérités — identité ET cause vérifiées :** `boot.test.mjs:15` (`ECONNREFUSED ::1:11434` / `127.0.0.1:11434`) ; `foundation-45-ai.test.mjs` ×4 (`OLLAMA_UNAVAILABLE` / « a real call was still attempted », attendu 201). **0 nouvelle régression.**
- **Gardes :** 62/62. **Build :** `tsc -b` exit 0 avant et après.

## 12. État Git

`GIT_AUDIT = BLOCKED`. Le répertoire `.git` existe, mais la branche ne contient **aucun commit** (`HEAD` = unknown
revision), **0 fichier suivi**, **43 entrées non suivies**. Aucun commit fictif n'a été créé et les dates de
modification ne sont pas présentées comme un historique.

## 13. Risques résiduels

- La génération réelle par LLM n'est pas instrumentée ici (Ollama injoignable) ; la frontière F83→F84 est
  **indépendante du modèle** (F84 ne reçoit aucun argument gateway/fournisseur) et n'est pas affectée.
- L'absence de compteur runtime dédié à l'exécution autorisée limite une preuve « par compteur » ; compensée par les
  deltas observés (runs/executions/events en hausse, gateway/LLM/approbations nuls) et la forme du résultat.
- Un objet marqué du seul nom `authorization` sans représentation `EXECUTION_AUTHORIZATION` valide s'écrase à
  l'intérieur de l'intégrité réutilisée ; la couture rejette bien (`NOT_AN_EXECUTION_AUTHORIZATION`), par une porte de
  représentation dédiée. La réutilisabilité unique / anti-rejeu est jugée depuis le **contrat réel** : l'autorisation
  est **contextuelle** (liée à son candidat via `AUTHORIZATION_CANDIDATE_BINDING_MISMATCH`), mais le contrat f83.1
  n'impose **pas** de consommation unique à usage strict ni d'expiration — la rejouer **sur le même candidat** reste
  déterministe et idempotent (`idempotencyKey = authorizationId`) ; ce n'est **pas** une non-conformité, c'est une
  **limite ouverte** d'architecture (question : faut-il une consommation one-shot ?), hors périmètre de correction.

## 14. Verdict final et confirmation explicite

**Verdict : COMPLETE (A).** Le périmètre strict de FOUNDATION-106 satisfait ses critères : F84 est l'unique autorité
d'exécution ; l'appel est explicite (jamais auto-déclenché) ; l'exigence d'autorisation `AUTHORIZED` est re-vérifiée
(intégrité + liant candidat + tenant/acteur depuis le principal) ; les entrées invalides (absente/altérée/étrangère/
échangée) échouent de façon sûre avec `executionCalls 0` et **zéro** effet ; le résultat garde provenance/identité
cohérentes avec l'exécution (run lié à l'autorisation réutilisée, objectif jamais fabriqué) ; le succès de F84 **ne
déclenche implicitement ni F85 ni aucune continuation**. Ce verdict ne valide **pas** toute la chaîne d'exécution de
KelyOS — uniquement la frontière auditée.

- **F85 (clôture/vérification) : NON ENGAGÉE.** Aucun `closeVerifiedExecutionOutcome`/`consumeVerifiedExecutionOutcome`
  importé ou appelé ; aucun champ `outcome` ne s'échappe ; stop immédiat après le résultat/le refus.
- **F86 / continuation cognitive : NON ENGAGÉE.** Aucune `proposeContinuationFromOutcome`/`acceptContinuationProposal`
  invoquée ; aucune seconde exécution chaînée.
- **F83 / F82 / F81 : NON MODIFIÉS.** Leur responsabilité n'a pas été déplacée.
- **FOUNDATION-107 : NON ENGAGÉE.**

**STOP = YES.**
