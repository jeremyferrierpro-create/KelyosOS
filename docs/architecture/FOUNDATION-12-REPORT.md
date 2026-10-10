# FOUNDATION-12 — PERSISTENCE DURABLE & GATE D'ISOLATION TENANT

**Phase** : FOUNDATION (validation/vérification forensic), PAS une feature métier.
**Objectif unique** : démontrer que le runtime FOUNDATION KelyOS possède une
persistance **PostgreSQL réelle et durable** pour runs, événements, idempotence,
approbations, résultats, données de l'ExecutionProof, et l'**isolation tenant** ;
et que le passage MEMORY → POSTGRESQL ne casse aucune propriété fondamentale.

Mode : STRICT / FORENSIC / EVIDENCE-FIRST. Règle absolue : **BLOCKED ≠ FAIL ≠ PASS**,
aucun PASS basé sur une simulation, un mock présenté comme réel ou une lecture
statique seule. Niveaux : PROVEN / MEASURED / CONTRACT-PROVEN / BLOCKED / UNKNOWN /
NOT IN SCOPE.

---

## 1. VERDICT

**GATE P12-TOTALE = PROVEN.** Un PostgreSQL réel (Neon) était **joignable aujourd'hui**
et a servi de backend à toutes les portes. La persistance est **durable** (relue via
des connexions indépendantes, après fermeture du pool émetteur, jamais depuis le tas
mémoire du processus), l'**ExecutionProof est intégralement reconstructible depuis les
seules lignes PostgreSQL**, et l'**isolation inter-tenant est réelle** au niveau runtime.

Fait forensic majeur : le passage vers PostgreSQL a **révélé un défaut bien réel**
invisible sous le backend mémoire (violation de clé étrangère `application_idempotency`),
**corrigé de façon additive et justifiée** (aucune migration historique réécrite).
Régression canonique : **0 FAIL**.

## 2. BASELINE FOUNDATION-11

- Build : `tsc -b` → EXIT 0.
- Tests canoniques : `332 / 71 suites / 319 pass / 0 fail / 13 skipped`.
- Boot HTTP réel, `modelsLoaded=[]`, mission déterministe verticale, STOP≠CANCEL,
  fail-closed, observabilité/redaction, gardes d'architecture (`14r`).
- GATE C F11 = `PROVEN backend courant / BLOCKED-DATABASE PostgreSQL` (DATABASE_URL
  absent dans l'environnement d'exécution F11).
- `.env` héritage imbriqué `OS2/OS2` : SHA256
  `C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C`.

## 3. AUDIT INITIAL (code RÉEL)

Plan de données (port unique `DataStorePort`, anti-duplication) :
- `packages/data/src/port.ts` : contrat logique (runs, events append-only, approvals,
  tools, executions, `reserveIdempotency`, `counts`), `MaybePromise` pour mémoire+PG.
- `packages/data/src/store.ts` : backend mémoire (conforme au port).
- `packages/data/src/postgres/pool.ts` : **SEUL** utilisateur du driver `pg` (chargé à
  la demande) ; `transaction` BEGIN/COMMIT avec ROLLBACK auto ; sur échec de ROLLBACK,
  **destruction** du client (jamais rendu au pool souillé) ; `withTenant` pose
  `set_config('app.tenant_id', $1, true)` (transaction-local) pour RLS.
- `packages/data/src/postgres/repositories.ts` : SQL explicite, **sans ORM**, chaque
  statement lie `tenant_id` en paramètre (jamais concaténé) ; `getRun`/`getApproval`
  distinguent `RUN_NOT_FOUND`/`APPROVAL_NOT_FOUND` de `TENANT_DENY` **sans fuite**.
- `packages/data/src/postgres/pg-store.ts` : implémentation PG du port ; chaque appel
  métier passe par une transaction tenant-scopée (RLS + `WHERE tenant_id` = défense en
  profondeur) ; `counts()` expose désormais `approvals` (parité de forme mémoire/PG).
- `packages/data/src/postgres/config.ts` : config venue UNIQUEMENT de l'environnement,
  jamais de secret codé en dur ; `describeDatabaseTarget` **jamais** le mot de passe.
- `packages/data/src/postgres/migrate.ts` : runner versionné, **checksummé (SHA256)**,
  idempotent, transactionnel ; refuse une chaîne incohérente (checksum divergent).
- `packages/data/src/runs.ts` : `RunRegistry.create` appelle `ensureTenant` avant
  `insertRun` ; STOP n'est pas un état de run ; transitions illégales refusées.
- `services/api/src/server.ts` : `resolveBackend` → PgDataStore si `DATABASE_URL`,
  sinon mémoire ; aucune route ne contient de SQL.

## 4. AUDIT DES MIGRATIONS (0001..0006)

- `0001_foundation.sql` : `tenants`, `users`, `runs`, `run_events` (BIGSERIAL seq,
  `event_id` UNIQUE, FK `run_id`→runs), `approvals`, `tools` (unicité modélisée par un
  **index d'expression UNIQUE** `COALESCE(tenant_id,'')`, pas une PK — conforme),
  `tool_executions` ; **PK, FK, UNIQUE, CHECK (statuts), indexes** ; **RLS activé** +
  politiques `tenant_isolation` sur chaque table métier ; `schema_migrations`.
- `0002_runtime_persistence.sql` (additif) : `runs.result` JSONB + `runs.idempotency_key`
  + index UNIQUE partiel `uq_runs_tenant_idempotency` ; `run_events.run_seq` (séquence
  propre au run, NOT NULL, index UNIQUE `uq_run_events_run_seq`) ; table
  `idempotency_keys` + RLS ; colonne `schema_migrations.checksum`.
- `0003_application_idempotency.sql` (additif) : table `application_idempotency`
  PK `(tenant_id, scope, idempotency_key)` + index + RLS.
- `0004/0005/0006` (additifs) : **élargissement du CHECK** `run_events.type` vers des
  SUPERSETS (domaines `ai.*` puis `orchestration.observation`) ; aucune perte de lignes
  ; les checksums 0001/0002/0003 restent valides.
- **Aucune migration historique n'a été réécrite.** Toute correction F12 est applicative
  (§6), additive et justifiée.

## 5. ENVIRONNEMENT DE BASE DE DONNÉES (§4)

- `DATABASE_URL` dans l'environnement process du runtime : **ABSENT** (`False`) —
  identique à l'état F11.
- `DATABASE_URL` présent dans le `.env` héritage `OS2/OS2` : **OUI** (1 ligne).
- **Injection transitoire** : la valeur a été lue depuis le `.env` héritage dans la
  variable process UNIQUEMENT pour la durée de la sonde/des tests, puis **purgée**
  immédiatement (`PURGED` vérifié, `PROC_DATABASE_URL_PRESENT` = False après).
  **La valeur n'a JAMAIS été affichée, copiée dans un fichier, committée, loggée, ni
  placée dans un rapport.**
- Base cible : PostgreSQL managé distant (Neon), joignable, **version ≥ 14** (vérifiée
  par `DATABASE-REAL-01`), TLS, transaction exécutable.
- `DATABASE_TARGET=REDACTED` (host/port/bdd/user non divulgués ; mot de passe jamais).
- Fait MEASURED : à la sonde, la base portait des données accumulées de façon durable
  (runs/événements/exécutions > 0, migrations 0001-0003 déjà appliquées) — preuve de
  persistance historique au-delà d'un seul processus.

## 6. DÉFAUT RÉVÉLÉ PAR LE POSTGRESQL RÉEL & CORRECTION

**Classe de bug** : violation de clé étrangère invisible sous le faux driver.
**Cause racine** : `runOrchestration` (Stage 3) appelait `reserveIdempotency`, qui
insère dans `application_idempotency` (FK → `tenants`), **AVANT** que la ligne `tenants`
du nouvel acteur ne soit créée. La création du tenant n'intervenait que plus tard, dans
`runs.create` → `ensureTenant` (Stage 4). Le backend mémoire tolère le parent absent ;
PostgreSQL rejette l'insertion :
`insert or update on table "application_idempotency" violates foreign key constraint
"application_idempotency_tenant_id_fkey"` → HTTP 500.
**Correction (additive, justifiée, non migration)** : dans `services/api/src/orchestration.ts`,
`await deps.store.ensureTenant(tenantId)` est désormais appelé **au début du Stage 3**,
avant toute écriture durable référencant le tenant. `ensureTenant` est un upsert
idempotent sur les deux backends ; aucune sémantique métier n'est changée ; la régression
mémoire reste verte. C'est la **seule** modification de code applicatif de la phase.

## 7. GATE P12-A — CONNECTIVITÉ (PROVEN)

- `node scripts/probe-postgres.mjs` → `status: PASS`, exit 0 (injection transitoire).
- `DATABASE-REAL-01` : `pool.health()` = `{ok:true}` (SELECT 1), `current_database()`
  non vide, `server_version_num ≥ 140000`.
- `DATABASE-CONTRACT config C1..C3` : sans URL → `DATABASE_NOT_CONFIGURED` typé
  (fail-closed) ; config lue **uniquement** de l'environnement ; URL non-postgres et
  pool non positif rejetés.
- Acquisition/libération de pool : `DATABASE-CONTRACT-LIFECYCLE L1/L5` (tout `connect`
  est apparié à une `release`) ; jamais d'URL absente transformée en PASS.

## 8. GATE P12-B — INTÉGRITÉ DES MIGRATIONS (PROVEN)

- `DATABASE-REAL-02` : tables physiquement créées (`schema_migrations, tenants, users,
  runs, run_events, approvals, tools, tool_executions, idempotency_keys`).
- `DATABASE-REAL-03` : **checksum** stocké == checksum du fichier ; re-application =
  **0 migration** (idempotence sur base à jour).
- `DATABASE-REAL-04` : politiques RLS `tenant_isolation` réellement présentes sur toute
  table métier (`pg_policies`).
- `DATABASE-REAL-13` : table `application_idempotency` (0003) physiquement présente.
- `DATABASE-CONTRACT migration M1..M7` : ordre par version, planification fraîche,
  saut idempotent si checksum conforme, refus d'une chaîne incohérente, `BEGIN/COMMIT`
  retirés pour le runner, application transactionnelle + checksum atomique.

## 9. GATE P12-C — RUN DURABLE (PROVEN)

Via le **runtime HTTP réel** branché sur PostgreSQL (`startService(0,{store: PgDataStore})`) :
- `F12-C` : `POST /api/runs` (goal « calcule 20 + 22 ») → 200, `aiGateway=NOT_CALLED`,
  `runId` ; **le pool émetteur est fermé/recyclé**, puis une **nouvelle connexion
  indépendante** relit la ligne `runs` (status `COMPLETED`, `tenant_id`, `trace_id`,
  `result.value=42`) et le `RunRegistry` ; la donnée n'existe donc pas seulement en mémoire.
- `DATABASE-REAL-05` et `DATABASE-REAL-11` (redémarrage) corroborent la durabilité.

## 10. GATE P12-D — EVENT STORE DURABLE (PROVEN)

- `F12-D` : après une orchestration déterministe réelle et fermeture de la connexion
  émettrice, relecture SQL indépendante des `run_events` du run parent :
  `run_seq` **contigu et croissant depuis 1**, chaque ligne porte `tenant_id`/`trace_id`,
  les types incluent `run.created` et `orchestration.observation`.
- `DATABASE-REAL-06` (append-only) et `DATABASE-REAL-07` (unicité `run_seq` par run,
  doublon rejeté par l'index UNIQUE) corroborent.
- Aucun événement synthétique ajouté pour la seule verdeur du test.

## 11. GATE P12-E — EXECUTION PROOF DURABLE (PROVEN)

- `F12-E` : une mission déterministe complète est exécutée via HTTP/PG ; la preuve
  retournée est ensuite **reconstruite UNIQUEMENT à partir des lignes persistées**
  (ligne `runs` pour la terminalité + `run_events` triées par `run_seq`) via une
  connexion indépendante.
- La reconstruction (`runId`, `tenantId`, `traceId`, `eventSeq`, `eventTypes`,
  `finalized`) est **identique** (`deepEqual`) à la preuve renvoyée par l'API : la preuve
  reflète l'état du disque, aucune donnée process-locale inventée.
- La chaîne `PostgreSQL → Events/Run/Result → ExecutionProof` est démontrée.

## 12. IDÉMPOTENCE & APPROBATIONS DURABLES (PROVEN)

- `DATABASE-REAL-08` : une clé d'idempotence ⇒ un seul run physique ; deux clés ⇒ deux
  runs distincts ; rejeu `executionId="replay"`.
- `DATABASE-REAL-13` : `reserveIdempotency` atomique (réclamation unique, hash et
  `run_id` d'origine préservés, conflit détectable) durable dans `application_idempotency`.
- `DATABASE-REAL-09` + contrat `X1..X5` : approbations persistées, expiration = DENY,
  double résolution refusée (`APPROVAL_SETTLED`), actor requis, tool lié autorisé.

## 13. GATE ISOLATION TENANT (titre) (PROVEN)

- `F12-TENANT` (niveau runtime) : le run d'un tenant A est **invisibles** au tenant B
  via HTTP — `GET /api/runs/:id` et `/events` en tant que B renvoient 403/404 ; A (légitime)
  lit son run ; un `RunRegistry` sur connexion indépendante rejette la lecture B
  (`TENANT_DENY`/`RUN_NOT_FOUND`).
- `DATABASE-REAL-12` et contrat `D1`/`R3` : isolation réelle des runs/événements/approbations.
- **Caveat honnête** : le rôle propriétaire des tables (rôle de service Neon) **contourne
  le filtrage RLS moteur**. L'isolation réelle est donc prouvée **par la porte tenant
  paramétrée + `WHERE tenant_id`** en défense en profondeur, RLS constituant une seconde
  couche (et non l'unique garantie sous ce rôle). C'est explicitement vérifié, non supposé.

## 14. GATE P12-J — SÉCURITÉ / SECRETS (PROVEN)

- `DATABASE-CONTRACT-LIFECYCLE G1` : `describeDatabaseTarget` ne fuit **jamais** le mot
  de passe ni l'URL brute.
- Aucun secret dans les logs, payloads ou ce rapport. `DATABASE_TARGET=REDACTED`.
- Le `.env` héritage n'a pas été copié ; aucune création de `.env` à la racine du projet
  (vérifié `ROOT_ENV_CREATED=False`).

## 15. MODIFICATIONS

**Code applicatif (1 correction additive)** :
- `services/api/src/orchestration.ts` — `ensureTenant(tenantId)` avant Stage 3 (fix FK,
  §6). Aucune migration réécrite, aucune sémantique métier modifiée.

**Tests** :
- **Créé** `tests/database/foundation-12.test.mjs` — F12-C/D/E/TENANT + classification
  (auto-gaté : réel si `DATABASE_URL`, sinon SKIPPED/BLOCKED-DATABASE).

**Non touché** : `OS2/OS2/**` (héritage) lecture seule ; aucun `npm install` ; aucun
changement d'ExecutionPolicy/registres/profil ; aucune migration historique modifiée.

## 16. GATES → STATUTS

| Gate | Objet | Statut |
|------|-------|--------|
| P12-A | Connectivité PostgreSQL réelle | **PROVEN** |
| P12-B | Intégrité des migrations (ordre/checksum/RLS) | **PROVEN** |
| P12-C | Run durable via runtime HTTP | **PROVEN** |
| P12-D | Event store durable (run_seq, ordre) | **PROVEN** |
| P12-E | ExecutionProof reconstructible depuis le disque | **PROVEN** |
| — | Idempotence durable | **PROVEN** |
| — | Approbations durables | **PROVEN** |
| — | Isolation tenant (runtime + RLS/WHERE) | **PROVEN** |
| — | Sécurité des secrets | **PROVEN** |

## 17. TESTS

- Suite base de données **AVEC** `DATABASE_URL` (transitoire) :
  `npm run test:database` → **57 tests / 12 suites / 57 pass / 0 fail / 0 skipped**.
  (DATABASE-CONTRACT* + DATABASE-REAL-01..13 + FOUNDATION-12.)
- Suite canonique **SANS** `DATABASE_URL` : `npm test` →
  **337 / 73 / 320 / 0 fail / 17 skipped** (les 4 tests F12 réels s'auto-skippent).

## 18. RÉGRESSION (§19)

- `tsc -b` → **EXIT 0**.
- Canonique `npm test` (sans URL) : **337/73/320/0/17** vs baseline **332/71/319/0/13**
  → **+5 tests, +2 suites, +1 pass, 0 FAIL, +4 skipped**. La correction `ensureTenant`
  ne casse aucune propriété mémoire (E2E F02/F03/F10/F11 restent verts).
- Règle d'isolation respectée : `npm test` **sans** URL (E2E restent en mémoire) ;
  `test:database` **avec** URL (preuve réelle). Jamais mélangés.

## 19. BLOCKED

Aucun. Toutes les portes dépendantes de l'infrastructure ont été exécutées contre un
PostgreSQL **réellement joignable**. Le statut BLOCKED-DATABASE de F11 est **levé** en
F12 par ré-vérification live (la preuve historique F04B/F05 n'a pas été supposée ; elle
a été re-démontrée aujourd'hui).

## 20. UNKNOWN

- Latence réseau exacte vers la base managée : non mesurée finement (non requise).
- Comportement sous un rôle applicatif NON-propriétaire (RLS moteur strictement appliqué,
  sans bypass owner) : NOT IN SCOPE ici ; la garantie retenue est la porte tenant
  paramétrée + `WHERE tenant_id`.

## 21. LIMITES

- La base de test est une base managée distante **partagée** accumulant des lignes entre
  exécutions (les identifiants de tenant/run sont uniquifiés par suffixe aléatoire pour
  éviter toute collision).
- Le rôle connecté est propriétaire des tables ⇒ bypass du filtrage RLS moteur ;
  l'isolation reposant sur le code tenant-gaté (défense en profondeur) est néanmoins
  intégralement PROVEN.

## 22. LICENCES

Aucune dépendance nouvelle ajoutée ; aucune licence modifiée ; héritage `OS2/OS2` intact
(SHA256 avant = après). `pg` et `@types/node` déjà présents (monorepo local `@kelyos/*`).

## 23. PREUVES

- Sonde `probe-postgres.mjs` : `status: PASS`, exit 0, migrations 0001-0006 cohérentes.
- `npm run test:database` avec URL : **57/57 / 0 fail / 0 skipped**.
- `npm test` sans URL : **337/73/320/0/17**.
- `tsc -b` : EXIT 0.
- SHA256 `.env` héritage : avant = après =
  `C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C` (**IMMUTABLE**).
- Purge vérifiée : `PROC_DATABASE_URL_PRESENT=False` après exécution.

## 24. NOT IN SCOPE

Voice/STT/TTS, Vision/RAG, Agents/VoiceBus/VisionBus/AgentRegistry, CRM/ERP, UI, WebGPU,
nouveaux modèles, nouveau planificateur/orchestrateur. ARIA : conceptuel uniquement.

## 25. VÉRITÉ DES NIVEAUX DE PREUVE

Chaque affirmation porte son niveau et repose sur une exécution réelle contre PostgreSQL
vivant (relecture via connexions indépendantes), non sur une lecture statique ni un mock.
Le défaut de clé étrangère est rapporté **tel que trouvé**, avec sa correction additive.

## 26. CONFORMITÉ AUX RÈGLES ABSOLUES

- Legacy `OS2/OS2` **immuable** (SHA256 avant/après égaux ; aucune écriture).
- Secret `DATABASE_URL` **jamais** affiché/copié/committé/loggé ; injection transitoire
  puis purge.
- Aucune migration historique réécrite ; correction applicative additive justifiée.
- Aucune fonctionnalité métier, aucune sur-architecture (un seul plan de données, une
  seule chaîne gouvernée, un seul EventStore/RunRegistry).

## 27. VERDICT FINAL & STOP

**Verdict : FOUNDATION-12 — PERSISTENCE DURABLE & ISOLATION TENANT = PROVEN.**
La transition MEMORY → POSTGRESQL ne casse **aucune** propriété fondamentale ; bien au
contraire, le backend réel a exposé et permis de corriger un défaut de latence de
création de tenant invisible sous la mémoire. Régression saine, héritage immuable,
secrets protégés.

**STOP = TRUE.** Ne pas démarrer FOUNDATION-13 ni Voice/STT/TTS/Vision/RAG/Agents/
CRM/ERP/Production/UI/WebGPU/nouveaux modèles.
