# KelyOS OS2 vNext — STATE-04 · DURABILITY & IDENTITY IMPLEMENTATION READINESS AUDIT

**Phase :** STATE-04 — audit de préparation à l’exécution de la décision STATE-03 (verticale existante durable + authentifiée).
**Rôle :** Lead Architect / Principal Engineer / Security & Persistence Auditor.
**Niveau :** audit + préparation, **lecture seule stricte**, **AUCUN code de production modifié**.
**CODE_CHANGE = 0** · **Livrables :** `docs/architecture/STATE-04-REPORT.md`, `docs/architecture/kelyos_vnext_state_04.json`

> **Question centrale :** le projet possède-t-il tous les prérequis techniques, contractuels et de sécurité pour implémenter **ensuite** la durabilité PostgreSQL + une véritable identité/authentification + isolation multi-tenant + TLS, **sans créer de nouvelle autorité et sans casser le spine gouverné** ?
>
> **Réponse (synthèse) :** **OUI sur l’architecture — NON encore sur l’exécution, pour deux raisons bornées et non architecturales.** La durabilité PostgreSQL est **déjà entièrement câblée** (`resolveBackend` sélectionne `PgDataStore` dès que `DATABASE_URL` existe ; migrations + harness `DATABASE-REAL` + vérificateur `execution-persistence.ts` déjà écrits) : le seul manque est un **approvisionnement d’environnement**. L’identité en revanche est **ABSENTE** (tenant/acteur entièrement déclarés par le client ; RLS branché sur un contexte fourni par l’application ; TLS non configuré). L’architecture **accueille** l’authentification **à la frontière HTTP (edge)** sans contaminer `contracts`, `execution-spine`, F22, F23 ni les verticales. **Verdict : B — READY WITH BLOCKERS** (blockers = environnement PG + construction authN/TLS, **pas** une refonte).

---

## 1. Executive Summary

- **PostgreSQL = READY + déjà branché.** `server.ts:357` → `postgres.isDatabaseConfigured(env) ? connectDataPlane : DataStore(memory)`. `pg@^8.23.1` est une dépendance déclarée de `@kelyos/data`. Migrations `0001→0006` complètes, versionnées, checksummées, idempotentes, transactionnelles, avec policies RLS. Harness `DATABASE-REAL-01..13` dont **REAL-11 restart** et **REAL-12 cross-tenant DENY**. Vérificateur de relecture durable `execution-persistence.ts` (F29) déjà présent, fail-closed.
- **Identité = ABSENT.** `TenantContext { tenantId, traceId, actorId? }` est construit **entièrement depuis le corps/query de la requête**. `resolveTenant` par défaut = `actorId` ; `permissionsFor` par défaut = `["*"]`. Aucun login/session/JWT/mot de passe. La présence est vérifiée (403 sur `TENANT_MISSING`), pas la **véracité**.
- **RLS = PRÉSENT mais non adossé à une identité authentifiée.** Policies `tenant_id = current_setting('app.tenant_id', true)` ; or `app.tenant_id` est fixé par `withTenant(ctx.tenantId)` où `tenantId` vient du client → **spoofing trivial**. Distinction clé (§8) : *RLS correct + identité non authentifiée ≠ multi-tenancy sécurisée.*
- **TLS = NON CONFIGURÉ.** `createPgDriver` passe `connectionString/max/timeouts/statement_timeout` mais **aucune option `ssl`** ; aucune validation de certificat ni channel binding.
- **Artifacts/Proof durables :** aucune table dédiée n’est nécessaire — le contenu rendu (markdown/html + `renderedArtifactId`) vit dans `runs.result` (jsonb) et la preuve est un **read-model** de `runs`+`run_events` (`deriveExecutionProof`, `verifyDurableExecution`). Sous PG, cela survit au redémarrage.
- **Aucun risque pour le spine :** l’identité entre **à l’edge** et produit le **même** `TenantContext` consommé par les autorités existantes ; zéro seconde autorité (vérifié par l’absence de parallèle et les gardes 14a→14ah).
- **Verdict : B — READY WITH BLOCKERS.** Architecture suffisante ; blockers = **ENV** (instance PG autorisée) + **construction** (authN réelle, TLS, membership). **Pas** de changement architectural requis.

## 2. Central Question

Voir en-tête. Décomposée en 14 critères de succès (§21 du brief), répondus en §20 (Gap Matrix), §19 (ADR) et §21 (Plan).

## 3. Evidence Policy

Classification appliquée à chaque conclusion : PROVEN / IMPLEMENTED / CONTRACT-PROVEN / TESTED / CONFIGURED / ENVIRONMENT-BLOCKED / UNKNOWN / MISSING. Règles : `PROVEN` réservé à l’exécuté, jamais à la présence de code ; `présent sur disque ≠ actif` ; `route déclarée ≠ servie` ; `rapport ≠ preuve actuelle`. Le **code réel est la source de vérité** ; les rapports STATE-01/02/03 et F40/F49/F50 sont des indices.

## 4. Current Runtime (état d’exécution réel)

- Serveur unique `node:http` `createServer` sur **4101** ; une seule porte `resolveBackend` (L351-361) ; backend effectif aujourd’hui = **memory** (aucune `DATABASE_URL` provisionnée ; `.env` absent à la racine vNext — les `.env` réels sont sous `OS2/` legacy, hors périmètre).
- Les deux verticales **PROJECT** et **DOCUMENT** tournent bout en bout sur le backend actif via les autorités uniques.
- `getRun`/`listEvents` sont la source de la preuve et du contenu servi ; sous memory, rien ne survit au redémarrage (**runtime ≠ durable**), ce que la phase doit faire basculer vers PG.

## 5. PostgreSQL Audit (Axe A — A1/A2/A3/A4/A5)

### A1 — DataStorePort (`packages/data/src/port.ts`)
Interface unique, 19 méthodes, couvre : tenants/users (`ensureTenant`, `createUser`), runs (`insertRun`/`findRun`/`getRun`/`updateRun`/`listRuns`), events append-only (`appendEvent`/`listEvents`), approvals (`insert`/`get`/`update`), tools registry (`registerToolRow`), executions (`insert`/`update`), **idempotence durable** (`reserveIdempotency` + `IdempotencyRow`), `counts()`. Invariants : chaque opération reçoit un `TenantContext` explicite ; **fail-closed** sur tenant manquant/incohérent (jamais de fuite null silencieuse). Capacité transactionnelle : portée par le pool (`withTenant`/`transaction`), pas par l’interface (choix correct : le port reste métier). **Statut : IMPLEMENTED / PROVEN (harness).**

### A2 — PgDataStore (`postgres/pg-store.ts` + `repositories.ts`)
Implémentation **complète** du port sur PG. Chaque appel métier ouvre une **transaction tenant-scopée** (`pool.withTenant`) qui (i) pose `set_config('app.tenant_id', $1, true)` (transaction-local, jamais fuyant entre clients du pool) et (ii) **bine `tenant_id` explicitement en paramètre SQL** (defense in depth). `getRun`/`getApproval` distinguent `RUN_NOT_FOUND`/`APPROVAL_NOT_FOUND` de `TENANT_DENY` **sans contenu fuité**. `appendEvent` calcule `run_seq` monotone dans la transaction. `reserveIdempotency` atomique (`ON CONFLICT DO NOTHING` + relai). `registerToolRow`/`counts` sur transaction non-tunnelée (rôle owner bypass RLS). **Divergence vs memory :** aucune sémantique divergente détectée — mêmes invariants, un seul plan de données, deux backends. **Jamais appelé en prod aujourd’hui** car `DATABASE_URL` absent. **Statut : IMPLEMENTED · CONTRACT-PROVEN · PROVEN-on-harness · RUNTIME ENVIRONMENT-BLOCKED.**

### A3 — Pool (`postgres/pool.ts`)
`createPgDriver` : lazy `import("pg")`, `Pool({ connectionString, max, idleTimeoutMillis, connectionTimeoutMillis, statement_timeout })`. **Aucune option `ssl`/`sslmode`/CA/`rejectUnauthorized`** → **TLS NOT CONFIGURED** (au mieux via paramètre de la chaîne de connexion, non validé, non testé). `transaction()` : BEGIN/COMMIT, ROLLBACK au échec, et **destruction du client empoisonné** si ROLLBACK échoue (empêche une connexion souillée de refuir). `withTenant` vide → rejet `TENANT_MISSING`. `health()` = `SELECT 1`. `shutdown()` idempotent. Pool sizing par env (`PGPOOL_MAX`=5 etc.). **Statut : IMPLEMENTED (hors TLS) · MISSING (TLS/cert validation/channel binding).**

### A4 — Migrations (`database/migrations/`)
| Fichier | Contenu | Classification |
|---|---|---|
| `0001_foundation.sql` | schema_migrations, tenants, users, runs, run_events, approvals, tools, tool_executions ; `ENABLE RLS` + policy `tenant_isolation` sur chaque table métier | **EXISTANTE** (non APPLIQUÉE faute d’instance) |
| `0002_runtime_persistence.sql` | `idempotency_keys` + RLS | EXISTANTE |
| `0003_application_idempotency.sql` | `application_idempotency` + RLS | EXISTANTE |
| `0004_ai_demand_events.sql` | événements IA (demande) | EXISTANTE |
| `0005_ai_inference_events.sql` | événements IA (inférence) | EXISTANTE |
| `0006_orchestration_events.sql` | événements orchestration | EXISTANTE |

Runner `migrate.ts` : versionné (nom de fichier), **checksummé sha256**, idempotent (ne rejoue pas), **refuse une chaîne incohérente** (MIGRATION_INCOHERENT), chaque fichier dans sa propre transaction. **Aucune migration "dangereuse"** (DDL transactionnel + garde-fous). **ABSENTES :** aucune table artifact/rendered/proof — **volontaire et correct** (voir A5). **Statut : EXISTANTES · NON APPLIQUÉES (ENVIRONMENT-BLOCKED).**

### A5 — Persistance de la chaîne (trace)
```
Requirement → IR (validateIr) → Approval (approvals table) → Run (runs table)
  → Artifact (buildArtifact) → contenu rendu + renderedArtifactId → runs.result (jsonb)
  → RenderedArtifact (renderArtifact/validate) → inclus dans runs.result
  → Events (run_events, append-only, run_seq monotone)
  → ExecutionProof = read-model dérivé de getRun + listEvents (AUCUNE table dédiée, à dessein)
```
**Ce qui survit** à process restart / server restart / connection loss : **tout ce qui est dans `runs` + `run_events` + `approvals` + `application_idempotency`** sous PG — donc le run, son résultat rendu (artifact/serve), les événements (lineage), et par dérivation la **preuve**. La relecture durable est **déjà outillée** (`verifyDurableExecution` + `DATABASE-REAL-11`). **Ce qui ne survit PAS aujourd’hui :** RIEN de plus, dès lors que le backend est PG — le gap n’est pas un manque de table mais **l’absence d’instance** (le backend actif est memory). Concurrence/replay : couverts par `run_seq` unique + `reserveIdempotency` (REAL-07/08/13). **Statut : design PROVEN-on-harness ; RUNTIME PROVEN = ENVIRONMENT-BLOCKED (attend PG).**

## 6. DataStore Audit

Synthèse A1/A2 : un **seul plan de données**, port unique, deux backends interchangeables. Capacité transactionnelle et idempotence **correctement contractualisées**. Le port **ne contient aucune notion d’authentification** (conforme : l’identité ne doit pas y entrer — voir §19/ADR Option C rejetée). **Statut : IMPLEMENTED / PROVEN (harness).**

## 7. Migration Audit

Voir A4. Prêtes ; l’action requise est de les **appliquer contre une instance autorisée** (`npm run probe:db` → `test:database`), pas de les écrire. **Aucune nouvelle migration de schéma métier n’est nécessaire pour la durabilité.** Une migration pourra être nécessaire **uniquement** pour la table d’identité/membership (voir §21 STEP 4), additive et conforme au pattern 0001.

## 8. Authentication Audit (Axe B)

| Composant | Présent ? | Preuve | Statut |
|---|---|---|---|
| Identity | Non | `actorId` = champ libre du corps/query | **MISSING** |
| Authentication | Non | grep serveur : aucun login/session/JWT/password/bearer | **ABSENT** |
| Session | Non | aucune création/validation/révocation | **MISSING** |
| Authorization | Injecté mais neutre | `permissionsFor` défaut `["*"]` (L199) | **MISSING** (en pratique) |
| Tenant membership | Non | `resolveTenant` défaut `actorId` (L198/329) | **MISSING** |
| Tenant context | Oui (conteneur) | `TenantContext` asserté (`assertTenantContext`) | **IMPLEMENTED (container only)** |

Réponses explicites : *qui affirme l’identité ?* le client. *qui la vérifie ?* **personne**. *qui signe les credentials ?* aucun mécanisme. *session créée/expire/révoquée ?* néant. *tenant déterminé ?* champ HTTP. *autorisation calculée ?* défaut super-admin. → **AUTH = ABSENT** (et non PARTIAL, conformément à §6 du brief).

## 9. Identity Audit

`UserRow { userId, tenantId, createdAt }` + `createUser()` + table `users` **existent** au niveau données — mais **aucun lien authentifié** entre un appelant et une ligne `users`. Un utilisateur authentifié n’est jamais établi. **MISSING** (identity verified).

## 10. Authorization Audit

Le `permissionResolver`/`resolveTenant` sont des **points d’injection** prévus (StartOptions) — bonne nouvelle architecturale : l’autorisation peut être branchée **sans refonte**. Mais par défaut ils retournent `["*"]`/`actorId` → aucune restriction réelle. **MISSING** en pratique ; **INTEGRATION-POINT READY**.

## 11. Multi-Tenant Audit (Axe C)

Chemin complet : `Identity(absent) → Tenant resolution(body/query client-declared) → Authorization(défaut *) → DataStorePort(ctx.tenantId) → PostgreSQL → RLS(app.tenant_id)`.

> **Question §7 :** un utilisateur authentifié pourrait-il lire/écrire les données d’un autre tenant en manipulant une entrée HTTP ? **OUI, trivialement** — il suffit de poser `tenantId=<victime>` dans le corps ou `?tenantId=`. RLS ne protège que contre le dépassement du tenant **déclaré**, et la déclaration est sous contrôle de l’attaquant. Preuve : `server.ts` L534-1193 construit `ctx` depuis `body.tenantId`/`url.searchParams` ; `pool.withTenant(ctx.tenantId)` applique ce même tenant. Les tests `DATABASE-REAL-12` prouvent l’isolation **pour des contextes de confiance** ; ils ne prouvent **pas** l’isolation contre un **tenant spoofé** (aucune authN). **Statut : isolation DATA = PROVEN (harness) ; isolation SÉCURISÉE = MISSING.**

## 12. RLS Audit (Axe D)

Policies réelles (`0001`/`0002`/`0003`), par table :
| TABLE | COMMAND | USING | WITH CHECK | CONTEXT |
|---|---|---|---|---|
| users / runs / run_events / approvals / tool_executions / idempotency_keys / application_idempotency | ALL (défaut) | `tenant_id = current_setting('app.tenant_id', true)` | (= USING, défaut permissive) | app-supplied tenant |
| tools | ALL | `tenant_id IS NULL OR tenant_id = current_setting('app.tenant_id', true)` | idem | global OR tenant |

La protection dépend **uniquement** de `current_setting('app.tenant_id')`, posé par l’**application** depuis un champ **client-declared**, **pas** d’une identité authentifiée. **Distinction documentée :** *RLS correctement écrit + identité non authentifiée ≠ multi-tenancy sécurisée.* Le mécanisme RLS est **bon** ; son **amorçage** est la faille. **Statut : IMPLEMENTED (correct) · SECURITY-ROOT = MISSING.**

## 13. TLS / Channel Security Audit (Axe E)

```
APP → PG   : TLS NOT CONFIGURED (pool sans ssl ; possible via sslmode de la chaîne, non posé/non validé/non testé)
CLIENT → KELYOS : non audité ici hors scope ; aucune config TLS server-side observée dans resolveBackend/serveur
```
Pas de validation de certificat, pas de channel binding, pas de distinction dev/prod sur le canal. Un `DATABASE_URL` distant sans `sslmode=require` transiterait en clair (mot de passe inclus). **Statut : NOT CONFIGURED** (devrait devenir CONFIGURED + validé en implémentation).

## 14. Threat Model (Axe F)

| # | Threat | Existing control | Control status | Gap | Required remediation | Proof required |
|---|---|---|---|---|---|---|
| T1 | Tenant spoofing | `assertTenantContext` + RLS + explicit WHERE | PRESENT but insufficient | identity client-declared | authenticate → derive tenant from credential, reject body/query mismatch | spoof test: valid A token + `tenantId=B` → 403 TENANT_MISMATCH |
| T2 | Credential theft | none | MISSING | no credential model at all | TLS + short-lived tokens + revocation | secret never persisted (already `noSecretLeak` read-back) |
| T3 | Session theft | none | MISSING | no session | signed/expiring session + revocation | expired/revoked session rejected |
| T4 | Cross-tenant read | RLS + `getRun` TENANT_DENY | PROVEN (trusted ctx) | untrusted root | authenticated ctx only | REAL-12 + forged-token denied |
| T5 | Cross-tenant write | RLS WITH CHECK + `updateRun WHERE tenant_id` | IMPLEMENTED | untrusted root | authenticated ctx | write with A token to B run → denied |
| T6 | Replay | `reserveIdempotency` + `run_seq` unique | PROVEN (harness) | env not live | live PG | REAL-07/08/13 green on PG |
| T7 | Run/result substitution | `hashContent` lineage + append-only events | PROVEN (lineage) | — | keep single proof door | `verifyDurableExecution` integrity OK |
| T8 | Artifact access | serve gated on `rendered_` id | IMPLEMENTED | no authz gate | authz before serve | unauthenticated/unauthorized serve → 401/403 |
| T9 | Proof tampering | proof is derived, not stored | PROVEN (design) | — | never store mutable proof | read-back mismatch detection |
| T10 | PG connection compromise | pool timeouts + `statement_timeout` | PARTIAL | no TLS | `ssl` + CA + `rejectUnauthorized` + channel binding | connection fails without TLS to TLS-only server |

## 15. Transaction Audit (Axe H)

Invariants à rendre transactionnels (le `pool.transaction`/`withTenant` existe ; il faut s’assurer que chaque écriture de verticale les utilise) :
- **approval + run** (create draft run + pending approval cohérents) → transaction / FK `approvals.run_id → runs.run_id`.
- **run + events** (created/started/completed) → même transaction ou append atomique avec `run_seq` unique (déjà `uq_run_events_run_seq`).
- **artifact + run / render + run** → le rendu est écrit dans `runs.result` (jsonb) en `updateRun` → nécessite lecture-modification-écriture atomique (ou version optimiste) pour éviter une écriture partielle.
- **proof + run** → dérivé en lecture (pas d’écriture) → pas de transaction requise, mais **contrôle d’intégrité** à la relecture (`verifyDurableExecution`).

Mécanismes à introduire **plus tard** (non ajoutés ici) : `optimistic concurrency` sur `updateRun` (colonne version), `idempotency key` déjà présent, `foreign key` approvals/runs à confirmer dans `0001`. **Statut : besoin identifié ; mécanismes = MISSING (volontairement hors scope STATE-04).**

## 16. Restart / Reconstruction Design (Axe I)

La preuve **DURABLE PROVEN** ne sera déclarable que si ce scénario passe sur PG réel (il est **déjà partiellement couvert** par `DATABASE-REAL-11`, à **étendre à une verticale** avec servant artifact) :
```
1 create requirement → 2 governed proposal → 3 approve (ApprovalStore)
4 execute (ToolPlaneOperator) → 5 artifact (buildArtifact → runs.result)
6 render (renderArtifact → runs.result.rendered_*) → 7 proof (deriveExecutionProof)
8 STOP server (pool.shutdown) → 9 RESTART (fresh connectDataPlane)
10 reconstruct proof from PostgreSQL (verifyDurableExecution → OK, tenantMatches, eventSeqContiguous)
11 serve artifact (GET /api/…/artifact relit runs.result sous PG)
12 verify lineage (IR→Artifact→Rendered→Proof conserved)
```
**Gap :** le scénario courant valide runs/events génériques, pas encore **le rendu d’artifact de verticale resservi après redémarrage** → un test d’intégration dédié (verticale + restart + serve) est la **preuve obligatoire** de la phase suivante.

## 17. Vertical Selection (Axe J)

| Critère | PROJECT | DOCUMENT |
|---|---|---|
| Complexité | élevée (proposal IA, operator spec step, F44/F45) | **faible** (PDF→IR→render→serve, déterministe, no-LLM) |
| Volume de données | plus gros | plus petit |
| Dépendances | gateway/LLM + approvals | **extraction seule** |
| Valeur démonstrative de persistence | forte mais bruitée | **nettes** (lineage simple) |
| Risque | moyen (plus de composantes) | **faible** |
| Prouver tenant isolation | oui | **oui, plus simple** |
| Prouver auth | oui | oui |
| Preuve existante réutilisable | F41-F47 | **F50 S1-S7 (dont S5 reload/reconstruction)** |

**Recommandation : DOCUMENT** comme verticale à durabiliser **en premier** (déterministe, no-LLM, dépendances minimales, S5 prouve déjà la reconstruction sur memory → transposition directe vers PG = preuve de durabilité la plus propre). **PROJECT en deuxième** (teste un plus gros volume + le chemin LLM/approval durable). **Pas de 3ᵉ verticale.**

## 18. Architecture Boundary (Axe G)

La future implémentation **ne doit pas** créer : second DataStore / seconde exécution / second ApprovalStore / second ToolExecutor / seconde autorité de preuve / seconde autorité de tenant / seconde autorité d’authentification.

**Vérifié :** `execution-spine.ts` ne prend que `(store, ctx, …)` ; `resolveBackend` fournit **un** store ; `withTenant` est **la seule** pose de `app.tenant_id`. L’identité doit **injecter** un `TenantContext` **vérifié** dans le **même** flux — elle ne doit **pas** redéclarer de port/stockage. Frontière minimale : entre « lecture de la requête HTTP » et « appel d’autorité avec `ctx` ». Aucune modification requise à `contracts`, `execution-spine`, F22, F23, ni aux verticales.

## 19. ADR — Identity Entry Point

> **Où l’identité/authentification doit-elle entrer dans KelyOS ?**

| Option | Description | Autorité | Sécurité | Testabilité | Couplage | Multi-tenant | Avenir CRM/ERP/Agent/UI |
|---|---|---|---|---|---|---|---|
| **A — edge/server authentication** | authN dans le handler `server.ts`, produit un `TenantContext` vérifié | ✅ pas de seconde autorité (simple porte d’entrée) | ✅ centralise | ✅ testable au bord | ✅ faible (ne touche pas le cœur) | ✅ résout le spoofing à la source | ✅ surface unique pour UI/Agent |
| B — module d’identité dédié | lib `identity/*` utilisée **par** l’edge | ✅ si non-exécutoire | ✅ | ✅ | ⚠️ moyen | ✅ | ✅ réutilisable |
| C — identité au niveau DataStore | le store authentifie | ❌ contamine le port unique | ⚠️ | ⚠️ | ❌ fort | RLS déjà là | ❌ |
| D — authN par capacité | chaque verticale s’authentifie | ❌ duplication/secondes autorités | ❌ inégal | ❌ | ❌ | ❌ | ❌ |

**Décision : Option A (edge/server authentication), appuyée par une lib d’identité interne (Option B comme implémentation, jamais comme seconde autorité de données).** Un middleware de bord vérifie le credential (session/JWT signé), résout le tenant **de façon autoritative**, et construit le `TenantContext` consommé par les autorités **inchangées**. Si un `tenantId` est fourni dans le corps/query, il doit **égaler** le tenant authentifié, sinon **403 TENANT_MISMATCH**.

Justification : autorité (une seule porte, aucune duplication), sécurité (corrige la racine du spoofing), testabilité (tests d’edge + reuse des tests d’autorités), isolation tenant (identité → ctx → RLS cohérents), couplage (le cœur/spine/verticales intacts),avenir (CRM/ERP/Agent/UI branchent la même identité d’edge).

## 20. Gap Matrix (§15)

| Domaine | État actuel | Preuve | Gap | Action future | Phase |
|---|---|---|---|---|---|
| DataStore | IMPLEMENTED/PROVEN(harness) | port.ts + pg-store.ts | — | — | — |
| PostgreSQL | ENVIRONMENT-BLOCKED | `resolveBackend` L357 | instance autorisée | provisionner + `probe:db` | NEXT-ENV |
| migrations | EXISTANTES, NON APPLIQUÉES | 0001-0006 | appliquer | run migrations sur PG réel | NEXT-DB |
| transactions | PARTIEL (withTenant ok) | pool.ts | atomicité updateRun(result) | version optimiste / atomic update | NEXT-CODE |
| identity | MISSING | actorId client | identité vérifiée | module identité + middleware | NEXT-SEC |
| authentication | ABSENT | aucun login/jwt | tout | authN edge (ADR A) | NEXT-SEC |
| authorization | MISSING (défaut `*`) | L199 | permissions réelles | brancher permissionResolver | NEXT-SEC |
| tenant | IMPLEMENTED (conteneur) | context.ts | dériver du credential | tenant depuis token | NEXT-SEC |
| RLS | IMPLEMENTED correct | 0001 policies | amorçage de confiance | alimenter via ctx authentifié | (avec SEC) |
| TLS | NOT CONFIGURED | pool.ts sans ssl | ssl/CA/rejectUnauthorized | config ssl par env | NEXT-SEC |
| restart | PROVEN(harness générique) | REAL-11 | restart verticale+serve | étendre test verticale durable | NEXT-TEST |
| idempotency | IMPLEMENTED/PROVEN(harness) | reserveIdempotency | env live | vérifier sur PG réel | NEXT-TEST |
| proof reconstruction | PROVEN(design) | execution-persistence.ts | — | brancher sur verticale durable | NEXT-TEST |

## 21. Future Implementation Plan (exécutable, ne rien implémenter ici)

Buckets : **CODE / DATABASE / ENVIRONMENT / SECURITY / TEST**.

- **STEP 1 — ENVIRONMENT · Provisionner PostgreSQL.** Objectif : instance autorisée + `DATABASE_URL`. Fichiers : (externe) + `.env` runtime vNext. Process : `npm run probe:db` → PASS. Output : pool joignable. Invariants : ne **jamais** installer/simuler/fabriquer. Tests : probe exit 0. Risk : faible. Rollback : retirer `DATABASE_URL` → re-bascule memory (automatique). *(PostgreSQL = ENVIRONMENT-BLOCKED → PROVISION.)*
- **STEP 2 — DATABASE · Appliquer les migrations.** `runMigrations` (via `connectDataPlane`) sur `0001→0006`. Output : tables + RLS créés. Tests : `DATABASE-REAL-02/03/04`. Invariants : idempotent + checksum. Risk : faible (transactionnel). Rollback : non destructif (ne drop pas).
- **STEP 3 — CODE/RUNTIME · Basculer la verticale DOCUMENT sur PG + preuve de restart.** `resolveBackend` choisit déjà PG (aucune modif). Ajouter un **test d’intégration** : cycle DOCUMENT complet → `pool.shutdown` → re-`connectDataPlane` → `getRun`/`listEvents` → `verifyDurableExecution` **OK** → **servir l’artifact depuis `runs.result`** → lineage conservé. Fichiers : `tests/integration/*` (+ réutiliser `document-vertical.ts`, `execution-spine.ts`). Tests : `DATABASE-REAL-11` étendu à la verticale. Risk : faible. Rollback : n/a.
- **STEP 4 — SECURITY · Identité & authN à l’edge (ADR Option A).** Nouveau module `services/api/src/identity/` (vérification de credential signé + résolution tenant/acteur **autoritative**) **non-exécutoire / non-autorité de données**. Modifier le **handler serveur** pour construire `ctx` depuis le credential vérifié ; si `body/query.tenantId` ≠ tenant authentifié → **403 TENANT_MISMATCH**. Migration additive `0007_identity_membership.sql` (users/tenants/membership + RLS) si nécessaire. Garde : **aucune seconde autorité** (étendre un guard 14ai pour interdire un 2ᵉ datastore/executor/proof door). Risk : moyen (le plus gros morceau). Rollback : feature-flag (authN off en dev memory).
- **STEP 5 — SECURITY · TLS/channel security APP→PG.** Ajouter `ssl` au `createPgDriver` piloté par env (`PGSSL`/`sslmode` + CA + `rejectUnauthorized=true` en prod). Tests : connexion échoue vers serveur TLS-only sans `sslmode=require`. Risk : faible. Rollback : désactiver par env (dev local).
- **STEP 6 — SECURITY · Autorisation réelle.** Brancher `permissionResolver` (défaut `["*"]` → rôles/scopes par tenant). Authorization approval/serve gated. Tests : actor sans permission → 403. Risk : moyen.
- **STEP 7 — TEST · Durcissement.** spoofing T1/T4/T5 ; replay T6 ; substitution T7 ; `noSecretLeak` T2 ; full suite sans régression (0 skip fabriqué). 

## 22. Required Tests

`DATABASE-REAL-01..13` verts sur PG réel ; **nouveaux** : restart-verticale-serve (STEP 3), tenant-spoof-denied (T1/T4/T5), TLS-required (T10), permission-denied (authorization), durable `verifyDurableExecution` sur verticale. Aucun test converti en skip ; aucun mock déguisé en runtime.

## 23. Required Proofs

`DURABLE PROVEN` = uniquement si STEP 3 (restart + serve depuis PG) + `verifyDurableExecution` **OK** + REAL-12 (isolation) + REAL-08/13 (idempotence) passent **sur instance réelle**. `AUTHENTICATED MULTI-TENANT PROVEN` = uniquement si T1/T4/T5 échouent contre un acteur authentifié d’un autre tenant.

## 24. Risks

- **R1 infra-sans-produit** : faire PG seul reste de l’infra → mitigé en couplant STEP 3 (preuve **visible** via verticale). 
- **R2 authN = nouvelle surface** : risque de dérive/seconde autorité → mitigé par ADR A (edge, injection d’un ctx existant) + guard.
- **R3 `updateRun` sur `result` jsonb non atomique** : risque d’écriture partielle du rendu → mitigé par version optimiste/atomic update (STEP 3/§15).
- **R4 TLS vs Neon/local** : `sslmode` diffère par env → config par env explicite, `rejectUnauthorized` forcé en prod.
- **R5 fuite de secret dans events** : déjà contrôlé (`noSecretLeak`), à garder.

## 25. Non-Goals (interdictions §18)

Ne sont **pas** faits ici : modifier du code de production ; créer une verticale/CRM/ERP/Agent ; installer React ; modifier F22/F23/`execution-spine` ; créer un executor/une autorité ; affaiblir un guard ; supprimer/skipper un test ; inventer credentials/PG ; déclarer PG opérationnel ou auth présente sans preuve. **Deux fichiers de documentation, rien d’autre.**

## 26. Decision

L’architecture est **suffisante** : aucun changement de structure requis. L’identité entre **à l’edge** (ADR Option A). PostgreSQL s’active par **approvisionnement d’environnement** (déjà câblé). La verticale à durabiliser d’abord est **DOCUMENT**. Les manques (authN, TLS, membership, transaction d’écriture du rendu) sont des **constructions connues à points d’injection déjà prévus**, pas des inconnues.

## 27. Verdict

**B — READY WITH BLOCKERS.**
- Architecture **suffisante** (pas C). Evidence **suffisante** (pas D). 
- **Blockers (non architecturaux)** : (1) **ENVIRONMENT-BLOCKED** PostgreSQL (instance + `DATABASE_URL` à provisionner — le code est prêt) ; (2) **construction authN/tenant authentifié** (MISSING) ; (3) **TLS** (NOT CONFIGURED) ; (4) **transaction d’écriture atomique du rendu** (§15). 
- Aucune **UNKNOWN critique** subsistante (les points sont décidés, pas inconnus). `A` eût été possible si PG n’exigeait **que** du provisioning **et** que authN fût déjà en place ; l’authN étant à construire, `B` est le verdict honnête.

## 28. STOP

**STOP = TRUE.** Aucun code modifié. STATE-05 (implémentation) **n’est pas** lancée. La phase suivante exécute le §21 dans l’ordre STEP 1→7, en commençant par **provisionner PG (STEP 1-3, DOCUMENT durable + preuve de restart)** puis **identité à l’edge (STEP 4)**.

---

```text
STATE-04
STATUS = COMPLETE
VERDICT = B — READY WITH BLOCKERS
CODE_CHANGE = 0

POSTGRES = READY + ALREADY WIRED · ENVIRONMENT-BLOCKED (provisionner DATABASE_URL + instance autorisée)
IDENTITY = MISSING (conteneur TenantContext présent, non authentifié)
AUTHENTICATION = ABSENT
AUTHORIZATION = MISSING (permissionResolver défaut ["*"], intégration-point ready)
MULTI_TENANT = DATA-ISOLATION PROVEN(harness) · SECURE-ISOLATION MISSING (tenant client-declared)
RLS = IMPLEMENTED (correct) · SECURITY-ROOT MISSING (app.tenant_id posé depuis le client)
TLS = NOT CONFIGURED (pool sans ssl)

SELECTED_VERTICAL = DOCUMENT (premier) · PROJECT (second)
IDENTITY_ENTRY_POINT = EDGE / server handler (ADR Option A, lib identité interne en appui, JAMAIS seconde autorité)

ARCHITECTURE = SUFFISANTE — aucun changement structurel requis
SECURITY = À CONSTRUIRE (authN edge + tenant authentifié + TLS + permissions) — points d’injection prévus
MIGRATIONS = EXISTANTES (0001-0006) · NON APPLIQUÉES (attendent l’instance) · +0007 membership si besoin
TRANSACTIONS = withTenant ok · atomic update de runs.result À ajouter
RESTART_PROOF = conçu + partiellement outillé (REAL-11 + verifyDurableExecution) · À ÉTENDRE à la verticale (serve après redémarrage)

UNKNOWN_CRITICAL = 0
HARD_BLOCKERS = 0
ENVIRONMENT_BLOCKERS = 1 (PostgreSQL instance + DATABASE_URL)

NEXT_PHASE = NOT_STARTED
STOP = TRUE
```

**STOP.** STATE-04 livre un **plan directement exécutable** ; un autre agent peut commencer la phase d’implémentation sans refaire l’audit. Aucune implémentation n’est lancée ici.
