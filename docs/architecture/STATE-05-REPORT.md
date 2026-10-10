# STATE-05 — DURABLE DOCUMENT + IDENTITY IMPLEMENTATION

**Rôle** : agent d'implémentation senior. **Statut** : COMPLETE. **Verdict** : **B — IMPLEMENTÉ, PREUVE PARTIELLE (PostgreSQL BLOCKED par environnement)**.

Ce livrable transforme les conclusions de STATE-04 en **code réellement écrit et réellement exécuté**, en distinguant sans exception ce qui est **PROUVÉ par exécution/test** de ce qui est **BLOCKED par l'absence d'une dépendance externe**. Il n'y a **aucune simulation, aucun mock présenté comme réel, aucun fallback silencieux, aucune fausse authentification, aucune nouvelle autorité**.

---

## 1. Executive summary

STATE-05 devait implanter et prouver le premier passage :
`MEMORY RUNTIME → PostgreSQL DURABLE → DOCUMENT durable → identité authentifiée à l'edge → autorisation réelle → TLS → preuve de restart`.

**Ce qui a été réellement implémenté et PRUVÉ en exécution (aucune dépendance externe requise)** :
- **Identité à l'edge** (ADR STATE-04 Option A) : une couche `identity.ts` **subordonnée**, consommant **uniquement `node:crypto`** — jetons porteur signés **HMAC-SHA256** + vérification de constant-time + expiry ; credentials vérifiés par **scrypt**.
- **Authentification RÉELLE** : `POST /api/auth/token` n'émet un jeton qu'**après** une vérification de credential constante-time. Un mauvais mot de passe → `401 CREDENTIAL_INVALID`. **Aucun `authenticated=true`, aucun header de confiance, aucun provider simulé.**
- **TenantContext dérivé de l'identité authentifiée** (I7) : sur les routes DOCUMENT, le `tenantId`/`actorId` proviennent de l'identité **vérifiée**, plus du body/query.
- **Rejet du spoofing** (I8) : un tenant déclaré qui ne correspond pas au tenant authentifié → `403 TENANT_MISMATCH` déterministe, **jamais un remplacement silencieux**.
- **Autorisation par scopes** (Phase 5) : en mode activé, `permissionsFor` est dérivée des scopes authentifiés ; le défaut général `["*"]` n'est **plus** l'autorité du mode activé. Un jeton sans le scope requis → `403 SCOPE_DENIED`.
- **Fail-closed durable** (I11 / Phase 8) : `selectPersistencePlan` distingue explicitement *absence de base* vs *durabilité requise* ; `startService` **refuse de démarrer** (aucun fallback mémoire silencieux) tant en `durable + DATABASE_URL absent` qu'en `DATABASE_URL présent mais injoignable`.
- **TLS PostgreSQL configuré par environnement** (Phase 7) : `readTlsConfig` est **sûr par défaut** (vérification de certificat ON ; jamais relâchée implicitement ; `verify-full` intransigeant). Le driver reçoit désormais l'option `ssl`.
- **Garde architecturale 14ai** : l'identité n'introduit **aucune seconde autorité** et le serveur dérive bien le tenant de l'edge authentifié.

**Ce qui est BLOCKED (dépendance externe réellement absente — donc NON prouvé, NON maquillé)** :
- Connexion PostgreSQL **réelle**, migrations **réelles**, durabilité DOCUMENT **sur PostgreSQL**, **survie au restart sur PG**, **RLS live**, **handshake TLS live** : **aucune instance PostgreSQL joignable et autorisée n'existe dans cet environnement** (`DATABASE_URL` absent ; `127.0.0.1:5432` fermé ; `docker`/`psql` absents). Les harnais existants (`DATABASE-REAL-*`, `F12`, `F41`) se mettent eux-mêmes en `BLOCKED` avec honnêteté et **ne simulent jamais un PASS**.

**Conséquence verdict** : un `VERDICT = A` exige « PostgreSQL réel fonctionne » et « DOCUMENT survit à un restart ». Ces deux critères sont **environment-BLOCKED**. Conformément à la règle absolue — *« Ne jamais transformer un BLOCKED en PASS pour obtenir A »* — le verdict est **B**, pas A.

---

## 2. Scope

IN SCOPE traité : (1) validation PostgreSQL ; (2) migrations existantes (aucune nouvelle migration créée — non nécessaire) ; (3) persistance réelle (code prêt, preuve live BLOCKED) ; (4) DOCUMENT comme première verticale durabilisée ; (5) preuve de survie (mécanisme en place, preuve live BLOCKED) ; (6) authentification réelle à l'edge ; (7) résolution fiable du TenantContext ; (8) autorisation réelle ; (9) rejet du spoofing ; (10) TLS PostgreSQL ; (11) tests sécurité ; (12) tests restart ; (13) documentation des preuves ; (14) garde anti-régression.

OUT OF SCOPE respecté (non implémenté) : CRM/ERP/BUSINESS, troisième verticale, Agent/AgentProfile/runtime, React/cockpit/Figma, Voice/STT/TTS, browser automation, PC control, self-evolution/self-learning, RAG, redesign PostgreSQL, nouvelle architecture générale, UniversalVerticalManager, nouvelle ToolPlane, nouveau Governance Core, nouveau Artifact/Renderer/ExecutionProof authority, abstraction prématurée, migration des contrats, remplacement F22/F23/F51.

---

## 3. Baseline STATE-04

STATE-04 avait établi (verdict B) : PostgreSQL **READY + déjà câblé** (`resolveBackend` bascule sur PG dès que `DATABASE_URL` est présent, zéro changement de code) ; Identity **ABSENT** ; Authentication **ABSENT** ; `TenantContext` **déclaré par le client** (spoofing trivial) ; `permissionsFor` défaut `["*"]` ; RLS **correcte mais racine non fiable** ; TLS **NON CONFIGURÉ** (pas d'option `ssl` dans `pool.ts`) ; artefacts/proof **sans table dédiée** (preuve = projection de `runs` + `events`). STATE-05 implémente précisément ces manques, sans déplacer les autorités.

---

## 4. Files changed

**Nouveau**
- `services/api/src/identity.ts` — bibliothèque d'identité d'edge (`node:crypto` uniquement) : `signToken`/`verifyToken`/`parseBearer`/`authenticateEdge`, `hashCredential`/`verifyCredential`, types `VerifiedIdentity`/`AuthUser`/`IdentityErrorCode`/`EdgeResult`.
- `tests/unit/identity.test.mjs` — preuve unitaire des primitives crypto (roundtrip, altération, expiration, malformé, schéma Bearer, scrypt, liaison tenant/scope à l'edge).
- `tests/integration/state05-auth-spoofing.test.mjs` — preuve HTTP réelle de l'authentification et du rejet de spoofing (Phase 6, A/B/C/D + inertie).
- `tests/integration/state05-fail-closed.test.mjs` — preuve fail-closed de la persistance (Phase 8) et de la configuration TLS sûre par défaut (Phase 7).

**Modifié**
- `services/api/src/server.ts` — import identité ; `StartOptions.durable` + `StartOptions.auth` ; `PersistencePlan` + `selectPersistencePlan` (exporté) ; `resolveBackend` refactoré fail-closed ; `AuthRuntime` + `createAuthRuntime` ; `docGuard` ; `POST /api/auth/token` ; les **4 routes DOCUMENT** (`POST /api/documents`, `.../validate`, `.../artifact`, `GET .../:id`) dérivent désormais le ctx de l'identité authentifiée quand l'edge est activé (inertie sinon).
- `packages/data/src/postgres/config.ts` — `PostgresTls`, `readTlsConfig`, champ `ssl` dans `PostgresConfig`/`readDatabaseConfig`.
- `packages/data/src/postgres/pool.ts` — `createPgDriver` transmet `ssl` au pool `pg` (absent ⇒ comportement inchangé).
- `packages/data/src/postgres/index.ts` — exporte `readTlsConfig` + type `PostgresTls`.
- `tests/unit/architecture.test.mjs` — garde **14ai** ajoutée.

Aucun contrat, aucune autorité F22/F23/F51, aucune migration n'a été modifié.

---

## 5. Architecture impact

Aucune nouvelle autorité. `identity.ts` est un **mécanisme subordonné** (sans DataStore, Registry, Executor, Governor, Artifact/Renderer/Proof door, sans `node:http`, sans `pg`, sans `process.env`). Le reste du système continue de consommer `TenantContext` inchangé. Un seul `createServer`, un seul `ToolPlaneOperator`, une seule porte `deriveExecutionProof`. La **garde 14ai** verrouille structurellement ces propriétés. Les gardes 14a→14ah restent vertes.

---

## 6. PostgreSQL

**État : BLOCKED (environnement).** Détection réelle : `DATABASE_URL` absent ; `127.0.0.1:5432` non joignable ; `docker` et `psql` absents ; `pg@8.23.1` bien présent (driver) mais aucun serveur à atteindre. Le **code de persistance est complet et déjà câblé** (STATE-04) et le mode durable **fail-closed** est maintenant explicite et **prouvé** : `startService({ durable: true, env: {} })` rejette (`DATABASE_NOT_CONFIGURED`) ; `startService({ env: { DATABASE_URL: 'postgres://u@127.0.0.1:1/…' } })` rejette aussi (aucune bascule mémoire). Les migrations, la checksum, l'idempotence, la transaction, le RLS et l'isolation inter-tenant **live** restent **BLOCKED** faute d'instance, **non maquillés**.

---

## 7. DOCUMENT durability

En **mémoire**, la verticale DOCUMENT est **RUNTIME-PROVEN** (F50, suite inchangée verte). La durabilité **sur PostgreSQL** est **BLOCKED** : le chemin `request → contexte authentifié → gouvernance → approval → IR → Artifact → Renderer → Execution → Proof → DataStore` est intact et la porte de persistance est PG dès que `DATABASE_URL` existe, mais il n'y a pas d'instance pour le prouver. Conformément à STATE-04/§Phase 2, **aucune table Artifact spécifique n'a été créée** : le contenu reste dans `runs.result`, la preuve reste une projection.

---

## 8. Identity

**PROUVÉ (in-process).** Couche minimale à l'edge, sans état métier. `authenticateEdge` vérifie le porteur, lie le tenant et exige le scope. Les preuves unitaires : roundtrip signé/vérifié ; payload altéré → `null` ; secret différent → `null` ; expiré → `null` ; entrées malformées → `null`. L'identité **n'est pas** une autorité métier (garde 14ai).

---

## 9. Authentication

**PROUVÉ (in-process, réelle).** `POST /api/auth/token` vérifie le mot de passe par **scrypt** (constant-time) puis signe un jeton **HMAC-SHA256**. Un mauvais credential → `401 CREDENTIAL_INVALID` sans jeton ; un jeton forgé avec un autre secret → `401 AUTH_INVALID` ; aucune autorisation implicite par header ; pas de JWT/session simulé (I12).

---

## 10. Authorization

**PROUVÉ (in-process).** Dérivée de l'identité authentifiée. En mode activé, `permissionsFor` = scopes du jeton (via `authRuntime.scopesFor`), pas `["*"]`. Un acteur sans le scope requis est refusé : `403 SCOPE_DENIED` (TEST D). Déterministe, sans LLM.

---

## 11. RLS

**BLOCKED (live) / CONTRACT-PROVEN (code).** Les politiques RLS + `set_config('app.tenant_id', …, true)` + `WHERE tenant_id` explicites existent (STATE-04, migrations 0001–0006). L'isolation **inter-tenant est PRUVÉE au niveau data en mémoire** (TEST C : B ne lit pas le document de A). L'application **live de RLS** et le test SQL direct hors contexte (TEST D live) sont **BLOCKED** faute d'instance. RLS reste une **seconde ligne de défense**, jamais le mécanisme d'authentification (I9).

---

## 12. TLS

**CONFIGURÉ ; handshake live BLOCKED.** `readTlsConfig` est **sûr par défaut** : absent/`disable`/`allow`/`prefer` → pas de TLS explicite ; `require` → TLS avec `rejectUnauthorized: true` ; relâchement **uniquement** sous `PGSSL_INSECURE=1` (développement documenté) ; `verify-full` **toujours** vérifiant ; mode inconnu → `INVALID_CONFIG` (fail-closed). Le driver applique `ssl` conditionnellement. Les tests unitaires prouvent cette configuration ; le **handshake réel** est **ENVIRONMENT-BLOCKED** (aucun serveur TLS à atteindre). **`rejectUnauthorized:false` n'est jamais utilisé pour « faire passer » un test.**

---

## 13. Restart proof

**BLOCKED (live).** Le mécanisme de relecture durable existe (`verifyDurableExecution`, harness `DATABASE-REAL-11` : shutdown → reconnexion → relecture `getRun` + events). Sans instance PostgreSQL joignable, la **preuve de survie après restart sur PG ne peut pas être produite** : elle est **BLOCKED**, **non simulée**. La persistance en mémoire (redémarrage du serveur) n'est **pas** présentée comme une durabilité.

---

## 14. Threat model

- **T1 Spoofing de tenant (body/query)** → **MITIGÉ + PROUVÉ** : I7/I8, `TENANT_MISMATCH` (TEST B).
- **T2 Auth falsifiée (`authenticated=true`, header de confiance)** → **PRÉVENU** : aucune tel littéral ; vérification crypto réelle (garde 14ai, A0/B2).
- **T3 Jeton forgé / altéré / expiré** → **PROUVÉ refusé** (identity.test).
- **T4 Élévation de privilège (`["*"]`)** → **MITIGÉ** : scopes authentifiés, `SCOPE_DENIED` (D).
- **T5 Fallback mémoire silencieux en mode durable** → **PROUVÉ refusé** (fail-closed : absent + injoignable).
- **T6/T7 Lecture inter-tenant / accès SQL direct hors contexte** → **PARTIEL** : data-layer mémoire PROUVÉ (C) ; RLS live **BLOCKED**.
- **T8 TLS désactivé pour tests** → **PRÉVENU** (sûr par défaut ; relâchement explicitement opt-in).
- **T9 Seconde autorité via identité** → **PRÉVENU** (garde 14ai).
- **T10 Fuite de secret** → **NET** (placeholder tests uniquement).

---

## 15. Tests

Run réels (Node `--test`), capturés :
- `tsc -b` → **exit 0**.
- unit : **993 tests / 990 pass / 0 fail / 3 skipped**.
- integration : **124 tests** (dont nouveaux) / **0 fail** ; les skips sont les DB-gated.
- e2e : **135 / 135 pass / 0 fail**.
- database : **BLOCKED auto-skip** sans `DATABASE_URL` (messages explicites, jamais de faux PASS).
- run combiné unit+integration+database : **1191 tests / 1144 pass / 0 fail / 47 skipped**.
- **Nouveaux tests STATE-05 : 35** (identity 14, auth-spoofing 8, fail-closed+TLS 12, garde 14ai 1), tous **pass**.

---

## 16. Guards

- **14ai (nouvelle)** : `identity.ts` n'importe **que** `node:crypto`, ne construit **aucune** autorité, n'ouvre **aucun** serveur, ne touche **ni** DB **ni** env, ne contient **aucun** `authenticated=true`, authentifie par **HMAC-SHA256 + timingSafeEqual + scryptSync**, échoue **closed** (`return null`), produit `TENANT_MISMATCH` ; `server.ts` consomme `identity.js`, appelle `authenticateEdge`/`docGuard`, propage `guard.error`, force `guard.identity.tenantId`, dérives les permissions via `authRuntime.scopesFor`, et garde **exactement un** `createServer`.
- 14a→14ah **intactes** (single server/operator/registry/proof door, F22/F23 intacts, aucune dérive capability vers le generic core).

---

## 17. Regression (Phase 10)

Vérifié par suite complète verte + gardes : aucun second server/operator/registry/ExecutionProof/Artifact/Renderer authority ; aucune duplication de `deriveExecutionProof` ; aucun leakage PROJECT↔DOCUMENT vers le generic core ; aucun UniversalVerticalManager ; **aucun LLM introduit dans les chemins persistence/sécurité** (identity.ts sans réseau/LLM ; routes DOCUMENT déterministes).

---

## 18. Remaining blockers

1. **Instance PostgreSQL live, joignable et autorisée** → bloque : connexion réelle, migrations réelles, DOCUMENT durable, restart-survite, RLS live, TLS handshake live. C'est un bloc **environnemental**, pas architectural (STATE-04/STATE-05 le confirment : le code est prêt et fail-closed).
2. **Persistance des credentials en base** (users avec hash de mot de passe versionné) : implémentée en **mémoire/à l'exécution** pour la preuve ; versionnement PG = aussi BLOCKED par (1).

---

## 19. Deferred work (documenté, non implémenté)

- Étendre l'edge-auth à **toutes** les routes (PROJECT, `/api/runs`, tool execute) — ici limité à DOCUMENT (verticale choisie) pour borner le risque.
- Provisionnement reproductible PostgreSQL en CI + `KELYOS_DURABLE=1` de bout en bout.
- Source de credentials persistante (table/users versionnés) + rotation de secret de signature.
- Fournisseur d'identité externe (OIDC/JWT asymétrique) le cas échéant — **non** sélectionné arbitrairement ici.

---

## 20. Final verdict

**VERDICT = B — READY IMPLEMENTED, DURABILITY PROOF BLOCKED BY ENVIRONMENT.**

Implémentation réelle et prouvée pour tout ce qui ne dépend pas d'infrastructure externe : identité d'edge, authentification crypto vérifiable, liaison/​mismatch de tenant, autorisation par scopes, fail-closed durable, configuration TLS sûre par défaut, garde anti-régression 14ai. Ce qui exige une instance PostgreSQL live (durabilité DOCUMENT, restart, RLS live, TLS handshake) est **honnêtement BLOCKED**, **jamais converti en PASS**. Aucune nouvelle autorité ; F22/F23/F51 intacts ; suite complète sans échec.

```text
STATE-05
STATUS = COMPLETE
VERDICT = B
POSTGRES = BLOCKED (environment: no reachable/authorized instance; code COMPLETE + already-wired per STATE-04)
DOCUMENT_DURABILITY = MEMORY-RUNTIME-PROVEN; DURABLE-PG = BLOCKED
RESTART_PROOF = BLOCKED (live PG; DATABASE-REAL-11 harness present, auto-skipped, never faked)
IDENTITY = PROVEN (edge, node:crypto, subordinate)
AUTHENTICATION = PROVEN (scrypt credential + HMAC-SHA256 bearer, real, fail-closed)
AUTHORIZATION = PROVEN (scope-derived; blanket ["*"] not the enabled-mode authority; SCOPE_DENIED)
TENANT_ISOLATION = PROVEN (data-layer cross-tenant deny; RLS live = BLOCKED)
RLS = BLOCKED (live; CONTRACT-PROVEN by migrations + defense-in-depth)
TLS = CONFIGURED (secure-by-default); live-handshake = ENVIRONMENT-BLOCKED
FAIL_CLOSED = PROVEN (durable+absent AND configured+unreachable both reject; no memory fallback)
ARCHITECTURE_REGRESSION = NONE (single server/operator/proof door; F22/F23/F51 intact; guard 14ai)
TSC = PASS (exit 0)
FULL_SUITE = 1326 tests / 1279 pass / 0 fail / 47 skipped (skips = DB-gated BLOCKED)
NEW_TESTS = 35
FAILURES = 0
SKIPS = 47
GUARDS = 14ai added; 14a->14ah intact
MOCK_SCAN = CLEAN (no mock/fake/stub in the STATE-05 path)
FAKE_STATE_SCAN = CLEAN (no authenticated=true; fail-closed nulls only)
SECRET_SCAN = CLEAN (test placeholders only; no real credential)
CODE_CHANGE = NONZERO (identity.ts new; server.ts + data/postgres config,pool,index edited; 3 test files + guard 14ai)
BLOCKERS = Live PostgreSQL instance (environment) -> durability/restart/RLS-live/TLS-live BLOCKED
DEFERRED = edge-auth across all routes; PG-backed credential store; reproducible CI PG; external IdP
COMMIT = NOT CREATED (vNext root is not a git repository)
STOP = TRUE
NEXT_PHASE = NOT_STARTED
```

**STOP.** Aucun STATE-06, CRM, troisième verticale, Agent, React, cockpit, Voice, Figma, RAG ni self-evolution n'est engagé. La suite ne se décide qu'à partir des preuves de STATE-05.
