# FOUNDATION-94 — REPORT : ExecutionCandidate → ExecutionAuthorization BOUNDARY

**Statut : COMPLETE (périmètre réellement prouvé) — VERDICT = A**
**Workspace : `C:\Users\jerem\Desktop\OS2` — Date : 2026-10-09 — ZÉRO code de production créé ou modifié.**

---

## 0. Verdict en un coup d'œil

| Question | Réponse |
|---|---|
| La frontière `ExecutionCandidate → ExecutionAuthorization` existe-elle déjà ? | **OUI** — c'est la paire F83 existante |
| F94 a-t-elle créé une autorité, un contrat, un moteur ou une porte ? | **NON** — `NEW_* = 0`, `NEW_PRODUCTION_FILES = 0` |
| La chaîne réelle F88→…→F92→F82→F83 a-t-elle été exécutée ? | **OUI** — preuve live `logs/p94_live_proof.json` 23/23, verdict A |
| Une exécution a-t-elle démarré après la décision ? | **NON** — tous les deltas = 0, même sur décision `AUTHORIZED` |
| Audit Git | **BLOCKED** (workspace non-déposatoire, sortie 128 — jamais présenté comme PASS) |

`EXISTING_CANDIDATE_AUTHORITY = YES` · `EXISTING_AUTHORIZATION_AUTHORITY = YES` ·
`EXISTING_CANDIDATE_INTEGRITY_GATE = YES` · `EXISTING_TENANT_BINDING = YES` ·
`EXISTING_APPROVAL_GATE = YES` · `EXISTING_EXECUTION_SEPARATION = YES` ·
`EXISTING_SINGLE_AUTHORIZATION_PATH = YES` · `EXISTING_LIVE_PROOF = YES`

## 1. Mission

Inspecter et prouver la frontière entre le `ExecutionCandidate` réellement matérialisé par
l'autorité F82 et la décision d'autorisation F83, selon la chaîne cible :

`AcceptedCognitivePlan → F82 ExecutionCandidate → F83 ExecutionAuthorization → STOP`

avec continuité F88 : `F88 → F89 → F90 → F91 → F92 → F82 → F83 → STOP`. Ne rien exécuter,
ne rien appeler après la décision, ne rien inventer.

## 2. Phase 0 — Inspection réelle (fichiers et symboles vérifiés, jamais les noms)

| Objet | Fichier | Symbole canonique | Vérification |
|---|---|---|---|
| Contrat F82 (entrée) | `packages/contracts/src/plan-materialization.ts` | `materializeExecutionCandidate` | exportateur unique (scan) |
| Seam F82 | `services/api/src/plan-materialization-boundary.ts` | `materializePlanFromAccepted` | zéro consommateur production |
| **Contrat F83 (autorité)** | `packages/contracts/src/execution-authorization.ts` | `authorizeExecutionCandidate` (v `f83.1`) | gate à 10 étapes ordonnées, fail-closed |
| **Seam F83 (point d'entrée canonique)** | `services/api/src/execution-authorization-boundary.ts` | `authorizeCandidate` | délègue intégralement au gate |
| Consommateur F84 | `services/api/src/authorized-execution-boundary.ts` | `executeAuthorizedExecution` | exige `decision === "AUTHORIZED"` + re-vérifie l'empreinte F83 (garde `14as`) |
| Taxonomie/risque | `packages/contracts/src/agent.ts` (F58) | `AGENT_RISK_BANDS`, `riskRank`, `isRiskWithin`, `validateAgentRiskPolicy` | réutilisés, pas dupliqués |
| Intégrité plan accepté | `packages/contracts/src/plan-acceptance.ts` (F81) | `computeAcceptedPlanHash`, `deriveAcceptedPlanId` | réutilisée au binding §9 |
| Gardes | `tests/unit/architecture.test.mjs` | `14aq` (F82), `14ar` (F83), `14as` (F84), `14ba`–`14bb` (F92/F93) | 53 → **55** réelles |
| Tests/rapports | `tests/unit|integration/foundation-83-*`, `foundation-93-*`, `logs/p83_live_proof.json`, rapports F82/F83/F84/F93 | — | lus intégralement |

Faits vérifiés dans le code (pas dans les noms) : le gate F83 (1) exige un tenant autoritaire
et un acteur, (2) n'accepte que `representation === "EXECUTION_CANDIDATE"`, (3) recalcule
l'intégrité du candidat avec les autorités F82, (4) compare au tenant du principal,
(5) valide la politique avec le validateur F58, (6) revalide le binding plan accepté avec les
autorités F81, puis **décide seulement** : `DENIED` (readiness/risk), `REQUIRES_APPROVAL`
(signal mutation existant / ligne d'approbation F58), `AUTHORIZED` — sans jamais exécuter.

## 3. Les 8 déterminations `EXISTING_*`

(Toutes YES — justifications fichier/symbole/test dans le tableau ci-dessus et dans
`logs/p94_live_proof.json` §determination.) Dont :
- `EXISTING_APPROVAL_GATE` : décision `REQUIRES_APPROVAL` distincte, signal `APPROVAL_REQUIRED`
  réutilisé depuis les blockers F82, **aucun second ApprovalStore** ;
- `EXISTING_SINGLE_AUTHORIZATION_PATH` : scan des exportateurs = 1 gate + 1 seam ; zéro
  consommateur production du seam ; `server.ts` n'expose aucune route d'autorisation ;
- `EXISTING_LIVE_PROOF` : `logs/p83_live_proof.json` existe ; F94 ajoute `logs/p94_live_proof.json`.

## 4. Décision architecturale — RÉUTILISER (zéro code de production)

La frontière existe, unique, cohérente, sécurisée et déjà testée (F83 matrices §21 A–R,
garde `14ar`). Créer une fonction « F94 » aurait dupliqué l'autorité d'autorisation unique.
`NEW_CONTRACT = NEW_AUTHORITY = NEW_AUTHORIZATION_ENGINE = NEW_EXECUTION_DOOR =
NEW_PARALLEL_AUTHORIZATION_PATH = NEW_IMPLICIT_APPROVAL_PATH = NEW_LLM_DEPENDENCY =
NEW_DUPLICATE_HASH_AUTHORITY = NEW_PRODUCTION_FILES = 0`.

Apport de F94 : garde `14bc` (scope-lock), matrice A–P sur le **vrai passage de témoin
F82→F83 via les seams** (les tests F83 existants construisaient le candidat via le gate
contractuel ; F94 part du plan accepté par la seam F92 et matérialisé par la seam F82 —
gain de couverture expliqué, non dupliqué, conformément §7), preuve d'intégration
F88→…→F83→STOP, preuve live, rapports.

## 5. Frontière prouvée — contrat réel

- **Entrée** : `ExecutionCandidate` f82.1 réellement produit par `materializePlanFromAccepted`
  (pas d'objet fabriqué comme preuve principale — fixtures unitaires admises pour les cas
  d'altération, conformément §7).
- **Sortie** : `ExecutionAuthorization` f83.1 (`representation "EXECUTION_AUTHORIZATION"`),
  liée à `candidateId/candidateHash`, `acceptedPlanId/Hash`, `objectiveId/Hash`, tenant
  autoritaire, snapshot de politique, empreinte recomposable par les autorités uniques.
- **Refus canoniques observés (aucun statut inventé)** : `AUTH_REQUIRED`,
  `NO_EXECUTION_CANDIDATE`, `TENANT_INVALID`, `ACTOR_INVALID`, `NOT_AN_EXECUTION_CANDIDATE`,
  `CANDIDATE_HASH_MISMATCH`, `CANDIDATE_ID_MISMATCH`, `CANDIDATE_TENANT_MISMATCH`,
  `POLICY_INVALID_PROFILE` (préfixé `POLICY_`), `BINDING_NOT_AN_ACCEPTED_PLAN`,
  `BINDING_PLAN_INTEGRITY_MISMATCH`, `BINDING_PLAN_MISMATCH`, `BINDING_OBJECTIVE_MISMATCH`,
  `CANDIDATE_EMPTY` ; motifs de décision : `READINESS_NOT_READY`, `STEP_NOT_READY`,
  `RISK_UNKNOWN`, `RISK_EXCEEDED`, `APPROVAL_REQUIRED`.
- **Décisions distinctes** : `AUTHORIZED ≠ REQUIRES_APPROVAL ≠ DENIED` ; `READY ≠ AUTHORIZED` ;
  erreur de validation ≠ autorisation par défaut.

## 6. Fichiers créés / modifiés (aucun fichier de production)

| Fichier | Opération |
|---|---|
| `tests/unit/architecture.test.mjs` | Modifié : garde `14bc` ajoutée après `14bb` (+87 lignes) |
| `tests/unit/foundation-94-candidate-authorization-boundary.test.mjs` | Créé (16 tests A–P) |
| `tests/integration/foundation-94-candidate-authorization-boundary.test.mjs` | Créé (6 tests : 5 suites déterministes F88→F83 + 1 skip honnête réel LLM) |
| `logs/p94_live_proof.json` | Créé (23 assertions, verdict A) |
| `_scratch_f94_probe.mjs` | Créé — conservé comme script de preuve reproductible (convention F92/F93) |
| `docs/_f94_full_int.txt` | Créé — balayage intégration complet conservé comme évidence |
| `docs/architecture/FOUNDATION-94-REPORT.md`, `docs/architecture/kelyos_vnext_foundation_94.json` | Créés |

## 7. Résultats de tests (exactes)

**Phase F94** : gardes `55/55 pass 0 fail` (dont `14bc` réellement chargée/exécutée) ;
unitaires F94 `16/16 pass 0 fail` ; intégration F94 `tests=6 pass=5 fail=0 skipped=1`
(skip = preuve LLM réel,voir §10). Baseline avant modification : `88/88`.

**Matrice unitaire A–P** : A témoin F82→seam F83 lié au candidat exact ; B `AUTHORIZED`
conforme contrat (v f83.1, reasons vides, provenance) ; C `REQUIRES_APPROVAL` distinct ;
D `DENIED` refus (RISK_EXCEEDED) ; E absent candidate/principal (`NO_EXECUTION_CANDIDATE`,
`AUTH_REQUIRED`) ; F proposition/plan accepté refusés (`NOT_AN_EXECUTION_CANDIDATE`) ;
G hash/id altérés (`CANDIDATE_HASH_MISMATCH`/`CANDIDATE_ID_MISMATCH`) ; H binding provenance
(`BINDING_PLAN_MISMATCH`, `BINDING_PLAN_INTEGRITY_MISMATCH`, `BINDING_OBJECTIVE_MISMATCH`) ;
I tenant (mismatch + tenant du candidat ne remplace jamais le principal) ; J READY ne
contourne pas l'approbation ( + ligne `requireApprovalAboveRisk` F58) ; K politique
malformée / candidat vide jamas positifs ; L identité recomposée par les autorités uniques ;
M déterminisme byte-identique + round-trip JSON ; N synchrone zéro LLM/planner ;
O zéro champ d'exécution ; P seam ≡ gate (délégation unique).

**Intégration** : A chaîne réelle F82→F83 avec deltas 0 (llm, planner, runs, tool_exec,
approvals, events, tenants) sur décision `AUTHORIZED` ; C/D trois décisions distinctes sur
candidats F82 réels du même plan accepté (re-matérialisations mutation / sans capacités) ;
refus fail-closed à coût zéro ; M/L/P déterminisme + autorités uniques + seam ≡ gate ;
H provenance croisée refusée.

## 8. Effets de bord de F83 — distinction exigée (§8)

**La pureté de F83 n'est pas supposée, elle est vérifiée** (prompt F94 §6.E : « Ne suppose
pas que F83 est pure : inspecte les écritures réelles et mesure leurs effets ») : inspection
des signatures réelles (aucun paramètre `store`/`agent`/`gateway` dans `authorizeExecutionCandidate`
ni `authorizeCandidate`), mesure opérationnelle des compteurs avant/après CHAQUE appel
d'autorisation, et reconstitution de la décision dans un processus frais à partir des seules
entrées. Le contrat F83 n'exige aucune persistance ; l'identité de la décision est content-bound
et recomposable, ce qui est précisément ce que consomment les re-vérifications F84/F85.

1. **Décision calculée en mémoire** : OUI (fonction pure, synchrone, sans horloge).
2. **Autorisation persistée** : **NÉANTE** — F83 ne prend aucun store/agent en paramètre,
   aucun compteur (`approvals`, `tenants`, `runs`, `events`, `executions`) ne bouge pendant
   aucune appel d'autorisation (prouvé opérationnellement) ; la décision est reconstituable
   dans un **processus frais** à partir des seules entrées (preuve `p94`).
   → La frontière est pure : F83 n'écrit rien ; ce sont F84/F85 qui consomment et persistent.
3. **Exécution effective** : **AUCUNE**, même sur `AUTHORIZED` (`agent_runs_delta = 0`,
   `tool_exec_delta = 0`, `events_delta = 0` après la décision).

## 9. Deltas pendant l'opération d'autorisation (preuve live)

`{llm: 0, planner: 0, agent_runs: 0, tool_exec: 0, approvals: 0, events: 0, tenants: 0}` —
base : snapshots pris **après** la chaîne amont légitime (F82..F93 incluant une exécution
d'entraînement), seuls les appels `authorizeCandidate`/`authorizeExecutionCandidate` mesurés.

## 10. Preuve live et continuité LLM réel

- Chaîne exécutée : `prop_cb2627605f47ab1ad668aa9f → accepted_plan_ec8123ebef35a1717d179787
  → execution_candidate_668c48155abbb6690958172d (READY) →
  execution_authorization_3664bb002c027a32a3913971 (AUTHORIZED) → STOP`.
- Provenance honnête : la proposition amont vient d'un **recording provider étiqueté** ;
  les autorités F92/F82/F83 sont réelles ; la décision F83 est **model-free et réellement
  exécutée**.
- Frontier réel : `backendReachable=true, modelAvailable=false` (`qwen3:1.7b` absent) →
  test R1 d'intégration LLM réel = **SKIP honnête**, jamais présenté comme PASS.
- Cross-validations : `seam_equals_contract_gate=true`,
  `fresh_process_decision_reconstruction=true`, `no_production_auto_authorization=true`,
  `single_authorization_path=true`.
- Distinctions de provenance tenues : vraie proposition LLM = NON prouvée ici (skip) ;
  provider étiqueté = OUI ; intégration autorités déterministes = OUI.

## 11. Garde d'architecture

Registre réel vérifié avant création : 54 gardes, dernière = `14bb`, `14bc` libre.
**Couverture existante documentée (au lieu de dupliquer, §9)** : `14ar` protège déjà la
pureté interne et les réutilisations d'autorités du duo F83 (gate + seam) ; `14as` protège
déjà les préconditions de consommation F84. La garde `14bc` n'ajoute que l'incrément non
couvert par ces deux-là : unicité des exportateurs (scans), zéro consommateur production du
seam et absence de route HTTP d'autorisation, impossibilité d'une chaîne implicite
F82→F83→F84, absence d'artéfacts nommés F94 et d'énumération de décisions dupliquée,
zéro persistance au seam (§6.E). Garde ajoutée : **`14bc`** (7 groupes) — unicité gate/seam
F83, aucun symbole dupliqué (`F94ExecutionAuthorization`, `ExecutionAuthorizationV2`,
`SecondAuthorizationEngine`…), consommation exclusive du candidat F82 (gate représentation +
intégration F82/F81 réutilisées, pas de seconde autorité de hash), tenant/acteur issus du
seul principal, trois décisions distinctes sans statut d'exécution. **55 gardes réellement
exécutées (55/55).**

## 12. Régression complète (sans dissimulation)

| # | Vérification | Résultat |
|---|---|---|
| 1 | `tsc -b` | sortie **0** |
| 2 | Gardes architecture | **55/55**, 0 fail |
| 3 | Unitaires F94 | **16/16**, 0 fail |
| 4 | Intégration F94 | **6 : 5 pass / 0 fail / 1 skip** (LLM réel indisponible) |
| 5 | Bandes F82→F94 / F83→F94 (unit+int) | **0 fail** partout (F82 int 9:7/0/2, F83 int 9:8/0/1, F84–F93 int 0 fail, F93 int 6:5/0/1) |
| 6 | Régression unitaire complète | **1594 : 1591 pass / 0 fail / 3 skip** |
| 7 | Régression intégration complète (balayage séquentiel, `docs/_f94_full_int.txt`) | **635 : 578 pass / 5 fail / 52 skip** — les 5 échecs = `boot.test.mjs` (1) + `foundation-45-ai.test.mjs` (4), **préexistants et liés à l'environnement**, causes véridiques capturées : `ECONNREFUSED ::1:11434` / `AI_UNAVAILABLE / OLLAMA_UNAVAILABLE` ; identiques à l'état de référence F93 ; jamais masqués ni convertis |
| 8 | Tests base de données | **NOT APPLICABLE** — F83 ne persiste rien (aucun store dans ses signatures ; compteurs plats ; décision reconstituable en processus frais) ; zéro fichier de production touché |
| 9 | Scans duplication/sécurité | exportateurs uniques ; zéro fichier nommé f94 ; zéro symbole dupliqué ; seam pur ; scan secrets : seul résidu **préexistant** `tests/unit/architecture.test.mjs:128` (fixture négative de la garde `14d`, `sk-abcdef…`), rien d'introduit par F94 |
| 10 | Surface de modification | `NEWEST_PRODUCTION_SRC = reasoning-input-reentry.ts @ 2026-10-09T06:20` (antérieur à tout le travail F94 08:54–09:03) → `PRODUCTION_FILES_CREATED = 0`, `PRODUCTION_FILES_MODIFIED = 0` |

## 13. Limites déclarées (honnêteté)

1. **Modèle réel indisponible** (`modelAvailable=false`) : la continuité LLM réel
   F91→…→F83 est une preuve **SKIP** ; la décision F83 elle-même est déterministe et a été
   réellement exécutée, mais la proposition amont provient d'un provider étiqueté.
2. **Identité liée à l'instance** (limite F92/F93 reportée et préservée) : l'autorisation est
   liée au `candidateId`/`acceptedPlanId` exacts de l'instance produite ; aucune autorité
   d'identité nouvelle n'a été créée, aucune provenance n'a été supprimée pour contourner un
   mismatch (les tests de binding le prouvent).
3. **Lacune documentée, non corrigée** (§3 : correction seulement si strictement
   nécessaire) : un objet **marqueur nu** `{representation:"EXECUTION_CANDIDATE"}` sans
   `steps`/`blockers` fait **lever un TypeError** dans le recalcul d'intégrité F82 réutilisé
   au lieu d'un refus structuré `CANDIDATE_HASH_MISMATCH` — fail-closed par terminaison
   anormale, **jamais d'autorisation positive** (aucune entrée de l'authoirité F82 réelle ne
   peut produire cet objet ; zero consommateur production).Candidate naturel d'une fondation
   de durcissement ultérieure ; **non engagé**.
4. **GIT_AUDIT = BLOCKED** : `git rev-parse --is-inside-work-tree` → sortie 128 (non-dépôt).
   Substitut limité déclaré : inventaire mtime + scans + preuves d'exécution. Jamais « PASS ».
5. La réussite de F94 ne signifie **pas** que l'exécution est opérationnelle de bout en bout.

## 14. Critères du verdict A (§13 du prompt)

- autorité F83 existante identifiée et utilisée : **OUI** ;
- candidat réellement issu de F82 dans la preuve d'intégration : **OUI** (via la seam F82) ;
- décisions conformes aux contrats existants : **OUI** (3 décisions, codes canoniques) ;
- intégrité, tenant, approbation non contournés : **OUI** (matrice + refus prouvés) ;
- aucune exécution démarrée : **OUI** (deltas 0, y compris sur `AUTHORIZED`) ;
- tests de phase réussis : **OUI** ;
- gardes réellement exécutées : **OUI** (55/55) ;
- régressions rapportées sans dissimulation : **OUI** ;
- limitations environnementales déclarées : **OUI**.

**VERDICT = A.**

## 15. Invariants restants garantis / points pour une fondation ultérieure

Invariants : MATERIALIZATION ≠ AUTHORIZATION ≠ EXECUTION ; `AUTHORIZED != EXECUTED` ;
`READY != AUTHORIZED` ; unicité des autorités F18/F58/F81/F82/F83 ; aucune porte implicite
F82→F83 ni F83→F84 en production.

Points non engagés à vérifier plus tard : durcissement du cas « marqueur nu » §13.3 ;
persistance éventuelle d'autorisations (design actuel : reconstitution déterministe) ;
épreuve LLM réel complète quand le modèle est installé ; `NEXT_FOUNDATION` non analysée.

---

`FOUNDATION-94 = COMPLETE`

`VERDICT = A`

`NEXT_FOUNDATION = FOUNDATION-95 (NON ENGAGÉE)`

`STOP`
