# FOUNDATION-95 — REPORT : ExecutionAuthorization → Authorized Execution BOUNDARY

**Statut : COMPLETE (périmètre réellement prouvé) — VERDICT = A**
**Workspace : `C:\Users\jerem\Desktop\OS2` — Date : 2026-10-09 — ZÉRO code de production créé ou modifié.**

---

## 0. Verdict en un coup d'œil

| Question | Réponse |
|---|---|
| La frontière `ExecutionAuthorization → exécution autorisée` existe-elle déjà ? | **OUI** — c'est le compositeur F84 `executeAuthorizedExecution` |
| F84 n'exécute-t-elle que sur autorisation valide, liée au candidat, suffisante ? | **OUI** — 11 contrôles fail-closed AVANT le seul appel `runAgent` |
| F95 a-t-elle créé autorité / contrat / moteur / seconde porte / chemin parallèle ? | **NON** — `NEW_* = 0`, `NEW_PRODUCTION_FILES = 0` (réutilisation intégrale) |
| Une exécution AUTHORIZED réelle a-t-elle été prouvée (environn. contrôlé) ? | **OUI** — preuve live `logs/p95_live_proof.json` 26/26, verdict A |
| DENIED / REQUIRES_APPROVAL / falsifié / absent / non-lié → exécution ? | **NON** — `executionCalls === 0`, compteurs `deepEqual` plats |
| Audit Git | **BLOCKED** (workspace non-déposatoire, sortie 128 — jamais présenté comme PASS) |

`EXISTING_AUTHORIZATION_AUTHORITY = YES` · `EXISTING_EXECUTION_AUTHORITY = YES` ·
`EXISTING_AUTHORIZATION_VALIDATION = YES` · `EXISTING_CANDIDATE_AUTHORIZATION_BINDING = YES` ·
`EXISTING_APPROVAL_ENFORCEMENT = YES` · `EXISTING_DENIAL_ENFORCEMENT = YES` ·
`EXISTING_TENANT_ENFORCEMENT = YES` · `EXISTING_SINGLE_EXECUTION_PATH = YES` ·
`EXISTING_RESULT_HANDOFF = YES` · `EXISTING_LIVE_PROOF = YES`

## 1. Mission

Inspecter et prouver la frontière entre une `ExecutionAuthorization` F83 réellement émise et
l'exécution autorisée F84, selon la chaîne cible :

`F92 → F82 ExecutionCandidate → F83 ExecutionAuthorization → F84 Authorized Execution → (F85) → STOP`

F85 n'est **pas** développé : il n'était pas nécessaire pour prouver F84 ; la frontière
d'exécution F95 s'arrête à F84. Méthode : INSPECTER → IDENTIFIER AUTORITÉS → INVARIANTS →
PROUVER → CORRIGER UNIQUEMENT SI NÉCESSAIRE → TESTER → AUDITER → RAPPORTER → VERDICT → STOP.

## 2. Contexte vérifié (pas supposé)

Tout provient du code **actuel**, relu en Phase 0, non des rapports antérieurs :
- F84 `services/api/src/authorized-execution-boundary.ts` (329 l.) — compositeur mince, un seul
  `export async function executeAuthorizedExecution`, **unchanged** (mtime 08/10 15:17).
- F83 `packages/contracts/src/execution-authorization.ts` + seam `execution-authorization-boundary.ts`.
- F82 `packages/contracts/src/plan-materialization.ts` (intégrité candidat).
- F85 `packages/contracts/src/execution-outcome.ts` + seam `execution-outcome-boundary.ts`.
- F58 `services/api/src/agent-runtime.ts` — le **seul** runtime gouverné `runAgent`.
- Gardes : `tests/unit/architecture.test.mjs`, registre réel vérifié (dernière garde = `14bc` avant F95).

## 3. Ce que F84 est réellement (autorité d'exécution existante)

F84 est un **adaptateur/compositeur**, PAS une autorité concurrente : il ne possède aucun store,
exécuteur, RunRegistry, ApprovalStore, governor ni gateway. Il enchaîne **11 vérifications
fail-closed dans un ordre strict**, toutes AVANT le seul appel `runAgent`, de sorte que tout refus
donne `executionCalls === 0` :

1. `AUTH_REQUIRED` (principal authentifié) ;
2. `NO_AUTHORIZATION` (absence jamais ignorable) ;
3. `NOT_AN_EXECUTION_AUTHORIZATION` (représentation `!== "EXECUTION_AUTHORIZATION"`) ;
4. `NOT_AUTHORIZED` — `decision !== "AUTHORIZED"` (DENIED / REQUIRES_APPROVAL **jamais** requalifiés) ;
5. intégrité autorisation via autorités F83 `computeExecutionAuthorizationHash` / `deriveExecutionAuthorizationId` (`AUTHORIZATION_HASH_MISMATCH` / `AUTHORIZATION_ID_MISMATCH`) ;
6. candidat présent + `EXECUTION_CANDIDATE` + intégrité F82 (`CANDIDATE_INTEGRITY_MISMATCH`) ;
7. **BINDING** `authorization.candidateId/Hash === candidate.candidateId/Hash` (`AUTHORIZATION_CANDIDATE_BINDING_MISMATCH` — garde anti-replay / anti-contournement F83) ;
8. `TENANT_MISMATCH` (principal = seule autorité de tenant) ;
9. plan accepté BINDING + INTEGRITY via autorités F81 ;
10. `READINESS_NOT_READY` / `CANDIDATE_EMPTY` / `STEP_NOT_READY` ;
11. profil Agent CEILING (allowedTools = outils des étapes, capabilities = union **jamais élargie**, riskPolicy du plafond, autonomy BOUNDED) → `runAgent` **EXACTEMENT UNE FOIS** (idempotencyKey = authorizationId) → ne restitue que la preuve + vérification **existantes**.

## 4. Déterminations EXISTING_* (preuves)

| Flag | Verdict | Preuve |
|---|---|---|
| EXISTING_AUTHORIZATION_AUTHORITY | YES | F83 `authorizeExecutionCandidate` + seam `authorizeCandidate` (garde `14bc` les déclare uniques) |
| EXISTING_EXECUTION_AUTHORITY | YES | F84 `executeAuthorizedExecution`, un seul export, un seul `runAgent` |
| EXISTING_AUTHORIZATION_VALIDATION | YES | F84 étapes 2–5 (représentation + décision + intégrité F83 recomputée) |
| EXISTING_CANDIDATE_AUTHORIZATION_BINDING | YES | F84 étape 7 `AUTHORIZATION_CANDIDATE_BINDING_MISMATCH` ; prouvé par refus non-lié (live §3) |
| EXISTING_APPROVAL_ENFORCEMENT | YES | `REQUIRES_APPROVAL` → `executionCalls 0` (matrice live) |
| EXISTING_DENIAL_ENFORCEMENT | YES | `DENIED` → `NOT_AUTHORIZED`, `executionCalls 0` (live §2) |
| EXISTING_TENANT_ENFORCEMENT | YES | `TENANT_MISMATCH` (principal/authorization/candidate) refusé, 0 exécution |
| EXISTING_SINGLE_EXECUTION_PATH | YES *(chaîne d'autorisation)* | séquence exacte = 1 `runAgent` ; `seam == gate` ; reconstruction nouveau-process identique. Les verticales héritées (`/api/agents/runs`) appellent `runAgent` **sans autorisation** — chemin gouverné distinct, **non** un contournement de F84 |
| EXISTING_RESULT_HANDOFF | YES *(non exercé)* | F85 `closeVerifiedExecutionOutcome` consomme run/proof/verification ; F95 s'arrête à F84 |
| EXISTING_LIVE_PROOF | YES | `logs/p95_live_proof.json` 26/26 verdict A |

## 5. NEW_* = 0 (réutilisation intégrale)

`NEW_CONTRACT = 0`, `NEW_AUTHORITY = 0`, `NEW_EXECUTION_ENGINE = 0`,
`NEW_PARALLEL_EXECUTION_PATH = 0`, `NEW_APPROVAL_BYPASS = 0`, `NEW_AUTHORIZATION_BYPASS = 0`,
`NEW_LLM_DEPENDENCY = 0`, `NEW_PRODUCTION_FILES = 0`.

Aucune fonction nommée F95, aucun second exécuteur à côté de F84, aucun déplacement de contrôle de
sécurité vers une couche contournable. Le code de production n'est **pas** modifié : la valeur de
F95 est **purement probante** (tests réels + garde + preuve live + rapport).

## 6. Invariants de sécurité (§6)

- **6.1** Une autorisation valide positive exécute : binding réel (candidateId/Hash) vérifié, la
  simple chaîne `"AUTHORIZED"` ne suffit jamais (intégrité F83 recomputée + binding candidat).
- **6.2** DENIED / absent / malformé → aucune exécution, jamais un positif par défaut (`NOT_AN_EXECUTION_AUTHORIZATION`, `NO_AUTHORIZATION`).
- **6.3** `REQUIRES_APPROVAL` ≠ `AUTHORIZED` ; READY ≠ approbation ; aucun mécanisme d'approbation inventé.
- **6.4** intégrité / provenance / tenant depuis le **seul** principal authentifié ; aucune seconde autorité de hash / identité / tenant.
- **6.5** aucune route / service / orchestrateur ne contourne F84 ; aucune nouvelle route HTTP ; aucune fonction interne exposée en porte publique (`server.ts` n'importe **pas** le boundary F84).

## 7. Matrice de tests A–P (réels, mocks identifiés)

**Unit** `tests/unit/foundation-95-authorization-execution-boundary.test.mjs` — 14 tests A–P, pilotés
par la **vraie** chaîne `buildAcceptedPlan → materializeExecutionCandidate → authorizeExecutionCandidate`
(incrément : autorisations F83 **réellement émises par la gate**, vs fixtures auto-signées du suite F84 existante).

**Intégration** `tests/integration/foundation-95-authorization-execution-boundary.test.mjs` — 6 tests
(5 pass / 1 skip). Suite 1 déterministe (vraies autorités + runtime gouverné en mémoire + provider
**enregistreur etiqueté** tenant uniquement de la proposition F91 amont ; la décision F83 et l'exécution F84
sont réelles et sans modèle). Suite 2 frontier Ollama réel → SKIP honnête (`modelAvailable=false`).
Mocks identifiés : provider enregistreur (amont F91 uniquement) ; backend en mémoire `startService(0,{env:{}})`.

| Cas | Attente | Résultat |
|---|---|---|
| A/B AUTHORIZED | 1 exécution, preuve vérifiée, STOP | PASS |
| C DENIED / REQUIRES_APPROVAL | `executionCalls 0`, compteurs plats | PASS |
| G/H/I falsification candidat / principal étranger / non-lié | refus + mouvement zéro | PASS |
| J rejouability | même autorisation → même AgentRun | PASS |
| K anomalie marqueur nu | échec fail-closed, 0 exécution | PASS |
| L/M/P seam == gate, octets identiques | une seule autorité | PASS |
| R1 chaîne modèle réel | frontière Ollama | SKIP (honête) |

## 8. Environnement de test contrôlé (§8)

- **Stockage** : `svc.agent.store` (DataStorePort **en mémoire**) — aucune base de production.
- **Tenant** : `f95-A-*` / `f95-B-*` isolés (jamais un tenant réel).
- **Outils appelables** : `clock.now`, `system.health` uniquement (L0 READ_ONLY, déterministes).
- **Services externes** : AUCUN — F84 fait 0 appel gateway/LLM.
- **Écritures attendues** : runs / executions / events (exécution autorisée légitime).
- **Protection production** : backend en mémoire + tenants isolés + outils en lecture seule ;
  aucune action destructive, réseau, fichier ou production. La preuve n'est **jamais fabriquée**.

## 9. Effets de côté mesurés (deux côtés, jamais supposés nuls)

Six choses distinguées : décision (F83 pure) / démarrage exécution / création AgentRun /
exécution outil / événement / résultat à F85 (**non** exercé, STOP à F84).

| Scénario | runs | executions | events | approvals | llm/planner |
|---|---|---|---|---|---|
| AUTHORIZED réel (live) | **+3** | **+1** | **+18** | 0 | **0** |
| DENIED / REQUIRES_APPROVAL | 0 | 0 | 0 | 0 | 0 |
| Falsifié / étranger / non-lié / absent | 0 | 0 | 0 | 0 | 0 |

Une exécution autorisée légitime **déplace** les compteurs (F84 persiste vraiment) ; les refus
restent `deepEqual` plats. Un `runAgent` gouverné crée plusieurs lignes internes (run agent +
parent orchestration + runs par étape) → delta `runs ≥ +1` (exact = détail du runtime réutilisé,
non un invariant F95). **Limites inobservables** : aucune — store en mémoire expose `counts()`.

## 10. Anomalie héritée F94 (marqueur nu)

Reproduite : `computeExecutionCandidateHash({representation:"EXECUTION_CANDIDATE"})` lève
`TypeError` (`c.steps.map` sur undefined, plan-materialization.ts ~150). Dans F84, le jet survient à
l'**étape 6**, strictement AVANT `runAgent` (étape 12) → **0 exécution, jamais un résultat positif**.
`still_reproducible=true`, `fail_closed=true`, `positive_authorization_produced=false`,
`execution_triggered=false`. Inatteignable depuis une chaîne légitime (F82 n'émet jamais de candidat
sans étape, F83 le refuse en amont). **F82 n'est PAS corrigé** dans F95 (§10) — une fondation
corrective distincte est proposée si besoin, la sécurité de la frontière F84 n'exigeant aucun fix minimal ici.

## 11. Garde d'architecture

Registre **réel** inspecté (dernière = `14bc`, pas supposée). Nouvelle garde **`14bd`** ajoutée
(55 → 56 ; chargée et exécutée). Couverture, sans duplication sans incrément :
(1) un seul export F84 + un seul `runAgent` ; (2) zéro fichier/symbole nommé F95, pas de V2, pas de
second contrat ; (3) la gate consomme une vraie autorisation F83 (représentation + décision +
intégrités F83/F82/F81 réutilisées, aucun `createHash`) ; (4) binding + tenant + readiness ;
(5) **EXACTEMENT UNE** invocation `runAgent` (`matchAll === 1`), `executionCalls` 0 et 1 présents ;
(6) zéro LLM/planner, ne crée jamais d'autorisation ; (7) aucun auto-appel runOrchestration/F85/F86/
continuation, aucune route F84 dans `server.ts`, le seam F83 n'exécute jamais, zéro consumer de
production. Résultat : **56/56 gardes** (`14bd` présente et dernière).

## 12. Régression (dans l'ordre)

| Étape | Résultat |
|---|---|
| `tsc -b` | exit **0** |
| Gardes + F95 + F94 + F83 + F84 unit | **122 / 122 / 0 fail / 0 skip** |
| F95 intégration | 6 / 5 pass / 0 fail / **1 skip** |
| Bandes F83→F95 & F84→F95 (int.) | 25 / 21 pass / 0 fail / 4 skip |
| **Unit complet** | **1609 / 1606 pass / 0 fail / 3 skip** (base F94 1594 → +14 unit +1 garde) |
| **Intégration complet** | **641 / 583 pass / 5 fail / 53 skip** |
| DB F84 durable | 2 tests → **2 skipped BLOCKED** (DATABASE_NOT_CONFIGURED — F84 persiste vraiment, APPLICABLE mais honnêtement BLOCKED) |
| Preuve live isolée | 26/26 verdict A |
| Audit surface de changement | 0 fichier de production créé/modifié |

Les **5 échecs d'intégration sont PRÉ-EXISTANTS / ENVIRONNEMENTAUX** et **identiques à la base F94** :
`boot.test.mjs` (ECONNREFUSED :11434) + 4× `foundation-45-ai.test.mjs` (OLLAMA_UNAVAILABLE,
503≠201). **Aucun** échec causé par F95 ; aucun fichier F95 dans la liste des échecs. Masquage de
pré-existant : NON — explicitement distingué.

## 13. Livrables

- `logs/p95_live_proof.json` — 26 assertions, verdict A, environnement §8, déterminations, provenance,
  deltas, matrice décisions, refus sécurité, anomalie §10, cross-validation, registre gardes, modèle, git.
- `docs/architecture/FOUNDATION-95-REPORT.md` — ce rapport.
- `docs/architecture/kelyos_vnext_foundation_95.json` — résumé machine (sans secret).

## 14. Honnêteté Git / production

`GIT_AUDIT = BLOCKED` (workspace non-déposatoire, sortie 128 — jamais PASS). Inventaire mtime utilisé
comme substitut limité : le fichier frontière F84 (08/10 15:17) et tout le src de production sont
antérieurs à cette session. `PRODUCTION_FILES_CREATED = 0`, `PRODUCTION_FILES_MODIFIED = 0`.

## 15. Verdict

**VERDICT = A.** La frontière `ExecutionAuthorization → exécution autorisée` **existe déjà** et est
**correcte** : F84 n'exécute une action **que** lorsque l'autorisation fournie est valide (représentation
+ décision AUTHORIZED + intégrité F83 recomputée), cohérente avec le candidat concerné (binding
candidateId/Hash + intégrité F82 + tenant + plan accepté F81), et suffisante au regard des contrats
existants. Toute autorisation DENIED / REQUIRES_APPROVAL / absente / malformée / falsifiée / non-liée /
étranger-tenant produit `executionCalls === 0` sans mouvement de compteur. F95 n'a créé **aucune**
autorité, contrat, moteur, chemin parallèle ou fichier de production — elle a **prouvé** et **verrouillé
par garde** l'autorité existante.

## 16. Rapport final (14 points)

1. **Frontière** : `ExecutionAuthorization → F84 Authorized Execution` — autorité existante F84 réutilisée.
2. **Question centrale** : OUI, F84 n'exécute que sur autorisation valide, liée et suffisante.
3. **EXISTING_*** : les 10 drapeaux = YES (preuves §4 ; caveats SINGLE_EXECUTION_PATH / RESULT_HANDOFF documentés).
4. **NEW_*** : tous = 0 ; `NEW_PRODUCTION_FILES = 0`.
5. **Tests unit** : 14/14 (A–P, vraies autorisations gate).
6. **Tests intégration** : 5 pass / 1 skip (R1 modèle réel, honnête).
7. **Garde** : `14bd` ajoutée, 56/56, chargée et exécutée.
8. **tsc** : exit 0.
9. **Régression** : unit 1609/1606/0/3 ; int 641/583/5/53 ; **5 échecs = pré-existants (Ollama)**, non-F95.
10. **Preuve live** : `logs/p95_live_proof.json` 26/26, verdict A, environnement contrôlé, jamais fabriquée.
11. **Effets de côté** : exécution AUTHORIZED déplace runs/exec/events ; refus à plat ; F84 0 LLM.
12. **Anomalie §10** : reproductible, fail-closed avant `runAgent`, jamais positive ; F82 non corrigé.
13. **Git** : BLOCKED ; production inchangée.
14. **Livres** : rapport + JSON + preuve live produits ; scripts `_scratch` nettoyés.

---

**FOUNDATION-95 = COMPLETE**
**VERDICT = A**
**NEXT_FOUNDATION = FOUNDATION-96 (NON ENGAGÉE)**
**STOP**
