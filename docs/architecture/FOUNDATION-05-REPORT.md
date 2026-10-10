# FOUNDATION-05-REPORT — APPLICATION EXECUTION CORE (moteur d'exécution métier déterministe persistant, NO LLM)

> Mission : KELYOS-VNEXT-FOUNDATION-05. Date : 2026-10-02.
> Langue : français. Workspace réel : `c:\Users\jerem\Desktop\OS2`.
> Échelle d'affirmation (§30) : PROUVÉ = PASS / NON PROUVÉ = UNKNOWN /
> INFRASTRUCTURE ABSENTE = BLOCKED / ÉCHEC REPRODUCTIBLE = FAIL.
> Règle absolue : aucun mock présenté comme preuve d'intégration, aucune
> fabrication de PASS, aucune modification de test pour masquer un échec.
> `DATABASE_URL` est un SECRET : il n'apparaît nulle part dans ce rapport,
> dans aucun log, dans aucun fichier du vNext.

---

## 1. Résumé exécutif

FOUNDATION-05 construit la couche d'exécution métier déterministe et persistante
demandée :

`REQUEST → INTENT → APPLICATION ACTION → TOOL → POLICY → APPROVAL → VALIDATION
→ EXECUTION → RUN → EVENT → PROOF → RESPONSE`

Le moteur est **NO-LLM-first par construction** : une requête déterministe n'est
jamais escaladée vers un modèle ; une requête qui *exigerait* un modèle est
**refusée** (elle n'est jamais servie silencieusement par un LLM).

Choix architectural central : **réutiliser la chaîne d'autorité unique déjà
prouvée par F01→F04B**, sans système parallèle. Le nouveau module
`services/api/src/application-engine.ts` **orchestre** l'existant — router
déterministe, `planVerticalSlice`, `ToolExecutor` (SEULE autorité d'exécution
d'un outil), `ApprovalStore`, `EventStore`, `RunRegistry`, `DataStorePort` — et
n'ajoute que les briques explicitement manquantes :

1. un contrat applicatif clair (`ApplicationCommand` / `ApplicationContext` /
   `ApplicationResult` / `ExecutionProof`) dans `@kelyos/contracts` ;
2. une **taxonomie d'erreurs** §13 (12 codes) et son mapping ;
3. une **preuve d'exécution** §14 assemblée depuis les seules données
   **persistées** (run + événements), jamais depuis un log mémoire éphémère ;
4. une **idempotence de niveau application, durable et sûre en concurrence**
   (§9/§17), ajoutée par une migration additive `0003` et la méthode de port
   `reserveIdempotency` (implémentée sur les DEUX backends) ;
5. un **tenant contrôlé côté serveur** (§16) : le `tenantId` fourni par le
   client est toujours ignoré ; le tenant dérive de l'identité d'acteur.

**Statut : FOUNDATION-05 = COMPLETE.** `tsc -b` = 0 erreur ; `npm test` =
**0 échec** ; G7 = PASS et G8 = PASS **maintenus** ; NO-LLM = **PROUVÉ** ;
legacy `OS2/OS2` **intact** ; **aucun secret copié**. **STOP** à FOUNDATION-05.

## 2. État initial (§2)

Avant toute écriture, l'état des lieux a été fait **sur le code réel** (pas sur
les rapports — « ne jamais considérer un rapport comme preuve suffisante ») :

- `tsc -b` baseline : **PROPRE**.
- `npm test` sans `DATABASE_URL` (baseline hérité de F04B) : **126 tests /
  25 suites / 114 PASS / 0 FAIL / 12 SKIPPED**.
- `npm run probe:db` + suite `tests/database` avec `DATABASE_URL` transitoire :
  **DATABASE-REAL-01..12 PASS** (G7/G8 réels).
- Witness NO-LLM : `runtime.gateway.calls === 0` + Ollama `/api/ps` joignable
  (0 modèle chargé).
- Legacy `.env` : SHA256 `C7EEAF90…85CF5C` (intègre).

Matrice de la chaîne Request→…→Response avant implémentation :

| Maillon | État | Note |
|---|---|---|
| Request / réception | **EXISTE** | `runtime.KelyosRuntime.handleText`, endpoints HTTP |
| Intent (routage déterministe) | **EXISTE** | `routeIntent` L0–L4, jamais un modèle |
| Application Action (→ outil) | **PARTIEL** | `planVerticalSlice` goal→tool, sans contrat applicatif unifié |
| Tool / autorité d'exécution | **EXISTE** | `ToolExecutor.execute` = seule autorité |
| Policy | **EXISTE** | gates fs/net dans l'exécuteur |
| Approval | **EXISTE** | `ApprovalStore` (TTL, mono-usage, double-résolution) |
| Validation | **EXISTE** | `validateToolInput`, `validateApplicationCommand` |
| Execution / Run / Event | **EXISTE** | `RunRegistry` (7 états), `EventStore` (13 types) |
| **Preuve d'exécution persistante** (§14) | **MANQUANT** | aucune structure réunissant run+events |
| Response applicative unifiée | **MANQUANT** | pas d'`ApplicationResult` |
| **Idempotence même-clé/params-différents** (§9) | **MANQUANT** | `idempotency_keys` existant = PK mono-colonne non tenant-sûre |
| **Tenant contrôlé côté serveur** (§16) | **MANQUANT** | aucune dérivation autoritative acteur→tenant |
| **Taxonomie d'erreurs §13** | **PARTIEL** | codes éparpillés, non unifiés |
| PostgreSQL G7/G8 | **EXISTE (PASS)** | à ne pas faire régresser |

## 3. Objectif (§3)

Fournir une véritable couche d'exécution déterministe persistante ci-dessus,
fonctionnant sans LLM, en réutilisant les conventions et l'autorité existantes
(§5 : « ne pas créer d'abstractions inutiles »).

## 4. Architecture implémentée

- **Contrats** (`packages/contracts/src/index.ts`) : `ApplicationCommand`,
  `ApplicationContext` (traceId + actorId serveur uniquement, **jamais** de
  tenant client), `ApplicationResult`, `ExecutionProof`,
  `APPLICATION_ERROR_CODES` (12), `APPLICATION_EXECUTIONS`
  (`deterministic` / `approval_required` / `refused` / `clarify`),
  `newCommandId()`, `validateApplicationCommand()`.
- **Plan de données** (`packages/data`) : ajout d'une méthode de port
  `reserveIdempotency(row)` (+ type `IdempotencyRow`) implémentée **à
  l'identique** sur `DataStore` (mémoire) et `PgDataStore` (PostgreSQL, via
  `repositories.reserveIdempotency` en `INSERT … ON CONFLICT DO NOTHING`
  tenant-scopé). **Aucun second backend, aucun système parallèle.**
- **Migration additive** `database/migrations/0003_application_idempotency.sql`
  : table `application_idempotency` (PK composée `(tenant_id, scope,
  idempotency_key)`, RLS `tenant_isolation`). `0001`/`0002` **inchangés** (leurs
  checksums sont déjà appliqués en base réelle).
- **Moteur** (`services/api/src/application-engine.ts`) :
  `executeApplication(deps, command)` — pipeline §6, `mapErrorCode` (§13),
  `buildProof` (§14). Aucune expression régulière réseau, aucun `fetch`, aucun
  `eval`/`new Function`, aucune import du governor/runtime.
- **API** (`services/api/src/server.ts`) : nouveau point d'entrée
  `POST /api/application/execute` ; `makeTenantResolver` (§16) ;
  `appErrorStatus` (code HTTP). Les endpoints existants sont **inchangés**.

## 5. Pipeline d'exécution (§6)

Les 14 étapes, toutes fail-closed et NO-LLM :

1. réception (`POST /api/application/execute`) ;
2. normalisation / validation d'entrée (`validateApplicationCommand`) ;
3. vérification tenant **serveur** (`resolveTenant(actorId)` ; sinon
   `UNAUTHORIZED`) ;
4. identification de l'intention (`routeIntent`, déterministe) ;
5. `CLARIFY` → réponse valide non-error ; `REFUSE` → `NOT_FOUND` ;
6. NO-LLM-first : `aiRequired` → `POLICY_DENIED` (aucun modèle appelé) ;
7. sélection de l'action déterministe (`planVerticalSlice` ; sinon `NOT_FOUND`) ;
8. résolution outil + besoin d'approbation (`registry.resolve`) ;
9. idempotence §9 (`reserveIdempotency` : created → exécution ; sinon hash
   différent → `IDEMPOTENCY_CONFLICT`, run antérieur non terminal → conflit,
   sinon replay) ;
10. approval gate §10 (aucune exécution implicite) ;
11. exécution via `ToolExecutor` (politique + validation + cycle de run +
    événements) ;
12. lecture du statut **depuis le run persisté** ;
13. preuve §14 (`buildProof` depuis run + events persistés) ;
14. réponse `ApplicationResult` (`aiGateway:"NOT_CALLED"`).

Aucune étape n'appelle implicitement une couche interdite ; la présentation
(HTTP/UI) n'est jamais autorité (§7).

## 6. Application Commands (§5)

Contrat introduit **uniquement parce qu'absent**, en respectant les conventions
existantes (`Intent`, `RouteKind`, `TaskClass`, `ExecutionContext` réutilisés).
`ApplicationContext` porte : `traceId`, `actorId` (identité serveur),
`channel?`, `idempotencyKey?`, `approvalId?`. Le niveau de risque / besoin
d'approbation provient de la **definition d'outil** résolue (`requiresApproval`)
et du router (`aiRequired`), pas d'une déclaration du client. Le client ne
peut jamais imposer un tenant, un runId ou une autorisation (§7/§16).

## 7. ToolRegistry (§11)

`ToolRegistry` **reste l'autorité** pour les outils. Le moteur n'exécute jamais
un outil lui-même : il délègue à `ToolExecutor.execute`, qui enforce la chaîne
`ToolRegistry → Policy → Approval Gate → Validation → Executor → Run → Event`.
Aucun outil n'appelle un LLM, n'accède à l'UI, n'écrit en PostgreSQL hors
`DataStore`, ne crée de logs parallèles, ne contourne les approvals.

## 8. Validation (§12)

Fail-closed à deux niveaux : validation de la commande (`INVALID_INPUT`) puis
validation des paramètres d'outil (`validateToolInput` dans l'exécuteur). Une
entrée invalide échoue explicitement ; aucune donnée utilisateur n'est « corrigée
silencieusement » pour la rendre exécutable (prouvé par F05-10 : entrée vide →
`400 INVALID_INPUT`).

## 9. Policy (§11)

Les politiques fs/net de l'exécuteur s'appliquent tel quel ; `mapErrorCode`
les projette en `POLICY_DENIED`. Une requête nécessitant un modèle est traitée
comme hors politique du socle déterministe (`POLICY_DENIED`, F05-09).

## 10. Approvals (§10)

Aucune approbation implicite. Pour une action sensible sans `approvalId`,
le moteur **émet** une approval PENDING et renvoie `APPROVAL_REQUIRED`
**sans créer de run métier** (`runId:null`). Selon l'état de l'approval :
`EXPIRED` → `APPROVAL_EXPIRED`, `REJECTED` → `FORBIDDEN`, `PENDING` →
`APPROVAL_REQUIRED`, `APPROVED` → exécution. TTL, mono-usage et protection
contre la double résolution sont **ceux de l'`ApprovalStore` existant** (non
contournés). Prouvé par F05-03 et par `DATABASE-REAL-09`.

## 11. Run lifecycle (§8)

Les **7 états existants** du `RunRegistry` sont **conservés** (aucun état
inventé). Les transitions et événements sont produits par l'exécuteur.
**STOP ≠ CANCEL** : la distinction arrêt technique / annulation métier du
contrat existant est préservée. Le `status` renvoyé provient de la relecture du
run **persisté**, non d'un calcul en mémoire.

## 12. Idempotence (§9)

Nouvelle capability de niveau application, **durable** et **sûre en
concurrence**, via `reserveIdempotency` (claim atomique `INSERT … ON CONFLICT
DO NOTHING`) + le runId déterministe `idempotentRunId(tenant,key)`.

Cas couvert et prouvé :
1. première exécution → run créé ;
2. répétition immédée, même clé + mêmes paramètres → **replay** (même runId,
   `replay:true`, 1 seul run) — F05-04 ;
3. même clé + **paramètres différents** → `409 IDEMPOTENCY_CONFLICT`, aucun
   run supplémentaire, résultat d'origine intact — F05-05 ;
4. **clés différentes** + mêmes paramètres → deux runs distincts — F05-06 ;
5. concurrence (deux appels simultanés, même clé) → **un seul run** — F05-12 ;
6. durabilité après redémarrage, **sur PostgreSQL réel** — `DATABASE-REAL-13`
   (réservation atomique re-lue en SQL).

## 13. EventStore (§15)

`EventStore` reste la source structurée unique ; chaque transition importante
de l'exécuteur produit le bon événement. Aucun audit/log/run-history parallèle
n'a été ajouté. La preuve §14 est **lue depuis** cet EventStore (F05-02 compare
la preuve aux événements persistés relus indépendamment par `/api/runs/:id/events`).

## 14. Preuve d'exécution (§14)

`ExecutionProof` = `{ runId, tenantId, traceId, eventSeq[], eventTypes[],
executionId, finalized }`, **assemblé depuis `store.getRun` + `store.listEvents`**
(données persistées). `finalized` dérive de l'état terminal réel du run.
`buildProof` renvoie `null` en cas d'ill lisibilité (fail-closed, **jamais
fabriquée**). Répond à QUOI/QUI/QUAND/QUEL TENANT/QUEL OUTIL/QUEL RUN/QUEL
STATUT/QUELS ÉVÉNEMENTS sans phrase de LLM, sans affichage UI, sans log mémoire.

## 15. Tenant isolation (§16)

Le tenant est **contrôlé côté serveur** : `resolveTenant(actorId)` associe
l'identité d'acteur à son tenant ; tout `tenantId` fourni par le client est
ignoré. Sans identité → `UNAUTHORIZED` (`401`). `ApplicationContext` ne contient
volontairement **aucun** champ tenant client. Isolation prouvée : F05-07 (tenant
imposé ignoré), F05-11 (un acteur ne lit pas le run d'un autre, `403`), et, sur
PostgreSQL réel, `DATABASE-REAL-12`.

## 16. Gestion des erreurs (§13)

Taxonomie à 12 codes : `INVALID_INPUT`, `UNAUTHORIZED`, `FORBIDDEN`,
`APPROVAL_REQUIRED`, `APPROVAL_EXPIRED`, `NOT_FOUND`, `CONFLICT`,
`IDEMPOTENCY_CONFLICT`, `TOOL_FAILURE`, `DATA_FAILURE`, `POLICY_DENIED`,
`INTERNAL_ERROR`. `mapErrorCode` projette les codes internes (exécuteur/data/
tool) et passe à l'identique un code **déjà canonique** (idempotence de la
fonction). Aucune erreur interne PostgreSQL n'est exposée au client : la
réponse est sanitisée (`sanitizeForLog`) ; seul un code + un message sûrs
remontent ; le mapping HTTP est dans `appErrorStatus`.

## 17. Tests (§20)

Nouveaux tests positifs ET négatifs :
- `tests/e2e/foundation-05.test.mjs` — **13 tests** sur HTTP réel
  (F05-01..12 + witness NO-LLM), backend mémoire : tous **PASS**.
- `tests/unit/architecture.test.mjs` — garde **14i** : le moteur ne importe
  aucun accès modèle, n'utilise ni `fetch`/`eval`/`new Function`, et fixe
  `aiGateway:"NOT_CALLED"` (jamais `"CALLED"`) : **PASS**.
- `tests/database/contract.test.mjs` — **R7/R8/R9** : `reserveIdempotency`
  SQL est **paramétrée** (tenant jamais concaténé), claim atomique
  `ON CONFLICT DO NOTHING`, collision → `created:false` + hash préservé,
  fail-closed sans tenant : **PASS**.
- `tests/database/real.test.mjs` — **DATABASE-REAL-13** (sur serveur vivant) :
  table `application_idempotency` physiquement créée par `0003`, réservation
  durable re-lue en SQL : **PASS** (avec `DATABASE_URL`).

Les mocks/fake drivers sont cantonnés au **rôle unitaire** (contrat de
paramétrisation SQL) ; la preuve d'intégration/persistance vient des **vrais**
tests PostgreSQL (§21).

## 18. Tests PostgreSQL réels (§18/§21)

Avec `DATABASE_URL` **transitoire** (jamais persisté) :
- `npm run probe:db` → **PASS** : `migrations_already_applied:
  ["0001_foundation","0002_runtime_persistence"]` préservées ;
  `migrations_applied: ["0003_application_idempotency"]` appliquée en direct ;
  FK `tenants` valide (table créée, comptes cohérents).
- Suite `tests/database` (contract + real + hardening) : **52/52 PASS / 0 FAIL
  / 0 SKIPPED** — dont **DATABASE-REAL-01..13** et **R7/R8/R9**.

G7 = **PASS**, G8 = **PASS** (aucune régression).

## 19. NO-LLM witness (§4)

**PROUVÉ** : `runtime.gateway.calls === 0` sur toute la chaîne (preuve
primaire, in-process) ; witness externe Ollama `GET /api/ps` **joignable avec
0 modèle chargé**. Une requête nécessitant un modèle est **refusée**
(`POLICY_DENIED`, F05-09), jamais servie par un LLM. Le moteur ne contient
aucune référence à `@kelyos/governor`/`@kelyos/runtime`, `AIGateway`, `11434`,
`ollama`, `/api/chat` ni `/api/generate` (garde `14i`).

## 20. Régressions (§25)

Comparaison avec FOUNDATION-04B — **AUCUNE RÉGRESSION** :

| Mesure | F04B | F05 (sans env) | Verdict |
|---|---|---|---|
| `tsc -b` | propre | **propre, 0 erreur** | OK |
| `npm test` total / suites | 126 / 25 | **144 / 26** | +18 tests, +1 suite |
| PASS / FAIL / SKIPPED | 114 / 0 / 12 | **131 / 0 / 13** | 0 échec |
| G7 / G8 (avec env) | PASS / PASS | **PASS / PASS** | maintenu |
| NO-LLM | PROVEN | **PROVEN** | maintenu |
| Legacy `.env` SHA256 | `C7EEAF90…` | `C7EEAF90…` | intact |

Le delta (+18 tests, +17 PASS, +1 SKIPPED) correspond exactement aux ajouts
F05 (13) + 14i (1) + R7-R9 (3) + DATABASE-REAL-13 (1, auto-skip sans env).
**F01 / F02 / F03 / F04 / F04B : PASS, sans régression.**

## 21. Sécurité (§16/§23)

- Aucun `new Function`, aucune exécution Python non contrôlée, aucun outil
  arbitraire côté navigateur (§23) ; ARIA reste **conceptuel** (référence
  `KELYOS-ARIA-FORENSIC`).
- Aucun secret dans le code, les logs ou les réponses (`sanitizeForLog` ;
  `DATABASE_URL` lu **uniquement** en variable transitoire puis purgé).
- Entrée bornée (≤ 8000 caractères), validation fail-closed, aucune escalade
  silencieuse.

## 22. Fichiers modifiés

| Fichier | Op | Motif |
|---|---|---|
| `packages/contracts/src/index.ts` | MOD | contrats applicatifs + taxonomie + validator |
| `packages/data/src/port.ts` | MOD | `IdempotencyRow` + `reserveIdempotency` (port) |
| `packages/data/src/store.ts` | MOD | `reserveIdempotency` (mémoire) |
| `packages/data/src/postgres/repositories.ts` | MOD | `reserveIdempotency` (SQL paramétré) + `rowToIdempotency` |
| `packages/data/src/postgres/pg-store.ts` | MOD | `reserveIdempotency` (tenant-tunneled) |
| `packages/data/src/index.ts` | MOD | export `IdempotencyRow` |
| `database/migrations/0003_application_idempotency.sql` | NEW | table additive `application_idempotency` (PK composée, RLS) |
| `services/api/src/application-engine.ts` | NEW | moteur déterministe §6, `mapErrorCode` §13, `buildProof` §14 |
| `services/api/src/server.ts` | MOD | endpoint `POST /api/application/execute`, `makeTenantResolver`, `appErrorStatus` |
| `tests/unit/architecture.test.mjs` | MOD | garde `14i` |
| `tests/e2e/foundation-05.test.mjs` | NEW | F05-01..13 E2E |
| `tests/database/contract.test.mjs` | MOD | M1..M6 portés à 3 migrations ; R7/R8/R9 |
| `tests/database/real.test.mjs` | MOD | DATABASE-REAL-13 |
| `FOUNDATION-05-REPORT.md` | NEW | ce rapport |
| `docs/architecture/kelyos_vnext_foundation_05.json` | NEW | livrable machine-readable |

## 23. Legacy vérifié intact (§26)

Aucune écriture dans `OS2/OS2/` (écrits limités aux chemins vNext du tableau
§22). `.env` legacy : SHA256 avant = après
(`C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C`).
Aucun `.env` vNext, `.env.local`, `secrets.json`, `database.credentials` ou
`database.config` créé ; `DATABASE_URL` **jamais** copié dans le vNext. Git :
dépôt ABSENT dans le workspace → intégrité prouvée par empreinte SHA256.

## 24. Limites connues (honnêteté)

- **Isolation RLS au niveau moteur** : comme en F04B, le rôle de connexion est
  **propriétaire des tables** ; le filtrage RLS *moteur* est contourné pour ce
  rôle (comportement PostgreSQL standard). L'isolation est prouvée
  **fonctionnellement** (tenant-gate paramétré + `WHERE tenant_id`,
  `DATABASE-REAL-12/13`). Caveat §19 **conservé** : ne pas écrire « RLS
  pleinement prouvée au niveau moteur ».
- **Backend applicatif par défaut** : `application_idempotency` est exercée sur
  PostgreSQL réel via `DATABASE-REAL-13` ; le moteur applicatif F05
  (`/api/application/execute`) est testé sur le backend **mémoire** (identique
  contractuellement). Parité de backend confirmée par le port unique.
- **Portée** : aucun LLM, Voice, Vision, RAG, agent, CRM/ERP, UI (hors
  périmètre §24).

## 25. Gates (§28)

Conformément à la convention de l'`IMPLEMENTATION-PLAN` (G1..G12), FOUNDATION-05
relève de **G6 — opérateur** : « LLM→IR→Validator→Executor ; aucune exécution
directe ». Ici le socle est **déterministe** (aucun LLM) ; G6 est donc **PARTIEL
(côté déterministe)** — la partie « LLM→IR » restant à valider en phase
ultérieure. **Aucun nouvel identifiant de gate inventé.**

Rappel de la collision de nommage documentée : F03/F04/F04B ont réutilisé
« G7/G8 » comme **alias local FOUNDATION** pour désigner le **plan de données
PostgreSQL réel** (migrations/RLS/persistance). Dans l'`IMPLEMENTATION-PLAN`
§21, G7 = governor et G8 = providers. Cette mission **ne revendique ni G7
governor ni G8 providers** ; elle maintient uniquement l'alias « G7/G8 » tel
qu'établi par F04B (= PostgreSQL réel = PASS).

## 26. Conclusion

**FOUNDATION-05 : COMPLETE.** Le moteur d'exécution applicatif déterministe et
persistant est opérationnel, réutilisant l'unique chaîne d'autorité sans système
parallèle : pipeline §6, contrats §5, validation fail-closed §12, policy §11,
approvals §10, cycle de run §8 conservé, EventStore §15, **preuve persistante
§14**, **idempotence durable §9 (preuve PostgreSQL réelle)**, **tenant serveur
§16**, **taxonomie d'erreurs §13**, **NO-LLM §4 PROUVÉ**. G7 = PASS, G8 = PASS
maintenus ; `tsc -b` = 0 erreur ; `npm test` = 0 échec ; legacy intact ; aucun
secret exposé ; aucun code ARIA copié.

**STOP à FOUNDATION-05 (§31).** FOUNDATION-06 n'est pas commencé. Aucune
implémentation Voice / Vision / RAG / CRM / ERP / Production / agents / UI.
FIN DE FOUNDATION-05. STOP.
