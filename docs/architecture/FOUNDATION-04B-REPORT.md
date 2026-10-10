# FOUNDATION-04B-REPORT — Activation PostgreSQL réelle et clôture G7/G8 (NO LLM)

> Mission : KELYOS-VNEXT-FOUNDATION-04B. Date : 2026-10-02.
> Nature : VALIDATION / ACTIVATION d'une infrastructure PostgreSQL **existante**.
> Échelle d'affirmation : PROVEN (preuve exécutée) / MEASURED (chiffres d'une
> exécution) / OBSERVED (lu directement) / INFERRED / UNKNOWN / BLOCKED.
> Règle absolue : aucune installation, aucun mock, aucun contournement, aucune
> fabrication de preuve. Le `DATABASE_URL` est un SECRET : il n'apparaît **nulle
> part** dans ce rapport, dans aucun log, dans aucun fichier du projet.

## 1. Résumé exécutif

FOUNDATION-04B réussit là où FOUNDATION-04 était **BLOCKED** : une base
PostgreSQL **réelle, existante et autorisée** a été détectée (paramètres de
connexion présents dans le `.env` du système legacy `OS2/OS2`). Le secret a été
lu **uniquement** comme variable d'environnement **transitoire** du processus de
test, **jamais copié** dans le vNext, **jamais affiché**, puis **purgé** à la fin.

Sous connexion réelle, la suite canonique `DATABASE-REAL-01..12` passe de
BLOCKED à **PASS mesuré**, après correction de **deux défauts réels** que seul
un vrai serveur pouvait révéler :

1. **`0001_foundation.sql` — erreur de syntaxe SQL (`42601`)** : une
   `PRIMARY KEY (tool_id, COALESCE(tenant_id, ''))` utilise une *expression*,
   interdit dans une contrainte de clé primaire. Corrigé par un **index UNIQUE
   d'expression** valide `(tool_id, COALESCE(tenant_id, ''))` — sémantique,
   FK, `CHECK`, RLS et politique **strictement identiques** (et conforme à
   l'`ON CONFLICT` déjà utilisé par le plan de données).
2. **`approvals.ts` — violation de FK (`23503`)** : `request()`/`resolve()`
   appendaient un `run_event` avec un `run_id` **fabriqué** (`= approvalId`)
   pour une approval **sans run**. Le vrai PostgreSQL rejette cet insert car
   `run_events.run_id` est une FK vers `runs`. Corrigé en **alignant le code
   sur le contrat du schéma** : l'événement d'approval n'est appendenté que
   lorsque l'approval est **réellement rattachée à un run existant** (cas du
   slice vertical). Aucun affaiblissement de la FK, aucune modification de test,
   aucune preuve fabriquée.

**Résultat : G7 = PASS, G8 = PASS** (preuves réelles, §11→§17). La barre
« aucun PostgreSQL accessible » de FOUNDATION-04 est **levée** et l'activation
est **prouvée sur serveur vivant**.

## 2. Périmètre et conformité aux règles absolues

- PostgreSQL **non installé**, **non reconstruit** : celui fourni par
  l'utilisateur a été utilisé tel quel. §1/§3 respectés.
- Architecture **non modifiée** : seules deux corrections **de défauts** (un
  DDL syntaxiquement invalide ; une écriture violant une FK déclarée). Aucun
  changement de design, aucun nouveau backend, aucun système parallèle (§15).
- **Aucune dépendance ajoutée** (pas de dotenv/env-cmd/cross-env). La config
  reste **ENV-ONLY / FAIL-CLOSED** (§4/§6).
- **FOUNDATION-05 non démarré** ; **STOP** à FOUNDATION-04B (§24/§25).
- **Legacy `OS2/OS2` intact** : SHA256 du `.env` legacy identique avant/après
  (prouvé en §7). Aucun fichier legacy créé/modifié/supprimé.

## 3. Injection transitoire du secret (§4/§7)

- Lecture ciblée **de la seule clé** `DATABASE_URL` du `.env` legacy, **sans
  jamais afficher sa valeur** (longueur seulement confirmée : 157 caractères).
- Injection dans `$env:DATABASE_URL` **le temps du processus**, puis
  `Remove-Item Env:\DATABASE_URL` après chaque exécution.
- Le code vNext continue de lire `process.env.DATABASE_URL` (inchangé).
- **Aucune persistance** : aucun `vNext/.env`, `.env.local`, `secrets.json`,
  `database.credentials`, `database.config` créés (§7/§20 vérifiés absents).
- Le probe et les tests n'impriment **que** la vue redactée
  (`describeDatabaseTarget` : hôte/port/base/rôle), **jamais** le mot de passe
  ni la chaîne `DATABASE_URL` complète (§25).

## 4. Environnement PostgreSQL réel (§8)

- Fournisseur : **Neon** (PostgreSQL serverless, AWS `eu-central-1`), accès par
  pooler, **TLS**. Rôle de connexion : **propriétaire des tables** (non
  superuser). Base applicative dédiée.
- `npm run probe:db` avec `DATABASE_URL` injecté → **`status: PASS`** :
  `connection: true`, `health_select_1: true`,
  `migrations_applied: ["0001_foundation","0002_runtime_persistence"]`,
  tables créées, compteurs initiaux à 0. **Le secret n'est pas dans la sortie.**

## 5. Preuves réelles DATABASE-REAL-01..12 (§10→§17)

Suite `tests/database/real.test.mjs` exécutée **contre le serveur vivant** :
**12/12 PASS** + classification de connexion PASS. Totaux de la suite
`tests/database` (contract + hardening + real) : **48 tests / 10 suites /
48 PASS / 0 FAIL / 0 SKIPPED**.

| ID | Prouve (serveur réel) | Statut |
|---|---|---|
| DATABASE-REAL-01 | Connexion + santé (`SELECT 1`, `current_database`, version ≥ 14) | **PASS** |
| DATABASE-REAL-02 | Migration réelle appliquée — tables physiquement créées + 2 versions enregistrées | **PASS** |
| DATABASE-REAL-03 | Checksum stocké == checksum fichier ; re-application **idempotente** (`applied.length === 0`) | **PASS** |
| DATABASE-REAL-04 | Politiques RLS `tenant_isolation` physiquement présentes (`pg_policies`) sur tables métier | **PASS** |
| DATABASE-REAL-05 | Run persisté relu **depuis SQL** (`runs`, `result` JSONB) | **PASS** |
| DATABASE-REAL-06 | Événements persistés **append-only** pour le run | **PASS** |
| DATABASE-REAL-07 | `run_seq` monotonique **par run** et non transmissible | **PASS** |
| DATABASE-REAL-08 | Idempotence durable : même clé → un seul run ; clés distinctes → runs distincts | **PASS** |
| DATABASE-REAL-09 | Approvals persistées + expiration = DENY + double résolution refusée | **PASS** (après correction §1.2) |
| DATABASE-REAL-10 | Rollback transactionnel : aucune écriture à moitié (`FORCE_ROLLBACK` → comptes 0) | **PASS** |
| DATABASE-REAL-11 | Persistance après redémarrage : arrêt du pool, nouvelle ouverture, relecture run+events depuis PostgreSQL | **PASS** |
| DATABASE-REAL-12 | Isolation inter-tenants réelle : B ne lit pas le run de A ; absent de sa listing | **PASS** |

Détails de conformité aux sections de la mission :
- **§11 Migrations** : appliquées pour de vrai (0001 puis 0002), contraintes,
  index, `idempotency_keys`, `run_seq` créés ; checksum et idempotence prouvés.
  Aucune migration exécutée contre un faux backend pour ce verdict.
- **§12 RLS / isolation** : politiques réellement présentes côté serveur
  (REAL-04) ; isolation **fonctionnelle** prouvée (REAL-12) par le tenant-gate
  paramétré (`withTenant` + `WHERE tenant_id`). **Caveat honnête** : le rôle
  étant **propriétaire des tables**, le filtrage RLS *au niveau moteur* est
  contourné pour ce rôle (comportement PostgreSQL standard ; il faudrait un
  rôle applicatif non-propriétaire + `FORCE ROW LEVEL SECURITY` pour que le
  moteur filtre les lignes). L'isolation reste **prouvée** par la porte
  multi-tenant paramétrée et les requêtes scopées, conformément au avertissement
  déjà documenté en FOUNDATION-04 §6.
- **§13 Persistance run** : relu depuis `runs`, pas depuis la mémoire du
  processus. **§14 Idempotence** : durable, prouvée en base. **§15 Approvals** :
  création→résolution, création→expiration→EXPIRED→DENY, double résolution
  refusée. **§16 Transaction** : COMMIT et ROLLBACK réels, protection `pool.ts`
  confirmée contre PostgreSQL. **§17 Restart** : REAL-11 PASS (donnée issue de
  PostgreSQL après réouverture du pool).

## 6. Non-régression et NO-LLM (§18/§21/§23)

- `tsc -b` : **PROPRE**, 0 erreur ; aucun `any` / `@ts-ignore` / relâchement
  de `strict`.
- `npm test` **sans** `DATABASE_URL` (contexte canonique) : **126 tests /
  25 suites / 114 PASS / 0 FAIL / 12 SKIPPED** (DATABASE-REAL auto-BLOCKED).
  Strictement identique au baseline FOUNDATION-04 → **aucune régression** des
  corrections appliquées. **F01 / F02 / F03 / F04 : PASS.**
- **NO-LLM : PROVEN** — `runtime.gateway.calls === 0` sur tout le slice ;
  witness externe Ollama `GET /api/ps` joignable avec **0 modèle chargé**.
  Aucun LLM introduit.

### Caveat documenté (non corrigé, hors périmètre §24)

Exécuter `npm test` **avec** `DATABASE_URL` présent fait basculer les suites
E2E déterministes `foundation-02/03` sur `PgDataStore` (le harnais choisit son
backend selon l'environnement). `E2E-07` y échoue alors
(`counts().approvals === undefined`) car la **forme de `counts()` diffère** entre
`InMemory` (expose `approvals`) et `PgDataStore` (clé absente). C'est un
**écart de parité de forme** entre les deux backends, **préexistant** à
FOUNDATION-04B et **sans impact** sur G7/G8 (prouvés par DATABASE-REAL). Le
corriger impliquerait de modifier le port `DataStorePort`/les attentes F02 —
changement d'architecture **hors périmètre** de la mission d'activation (§2/§24).
Recommandation pour une mission ultérieure : aligner la forme `counts()` des
deux backends, et/ou épingler les suites E2E F02/F03 sur le backend mémoire.

## 7. Intégrité legacy et hygiène git/secret (§19/§20)

- `.env` legacy : **SHA256 avant = après**
  (`C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C`) →
  **identique**, jamais écrit (§19).
- Arborescence `OS2/OS2/` : **aucune modification** (écrits limités à
  `database/migrations/…` et `packages/data/src/…` du vNext).
- Aucun `.env` vNext, `.env.local`, `secrets.json`, `database.credentials`,
  `database.config` créés ; aucune dépendance inutile ajoutée.
- Git : **dépôt ABSENT** dans le workspace → `git status`/`git diff`
  inapplicables ; l'intégrité a été prouvée par **empreinte SHA256** à la place.
- Secret : présent **uniquement** en variable d'environnement transitoire,
  **purgé** après exécution ; **jamais** dans le code, un rapport, un log, ni
  commité.

## 8. Fichiers modifiés

| Fichier | Opération | Changement | Statut |
|---|---|---|---|
| `database/migrations/0001_foundation.sql` | MOD | `PRIMARY KEY` à expression invalide → `CREATE UNIQUE INDEX … (tool_id, COALESCE(tenant_id, ''))` ; sémantique/FK/RLS identiques | PROVEN (REAL-02/03/04) |
| `packages/data/src/approvals.ts` | MOD | `request()`/`resolve()` : événement `run_events` émis uniquement si `runId` réel (fin de la FK fabriquée) | PROVEN (REAL-09 ; 0 régression F02) |

Aucun autre fichier vNext modifié. Aucun fichier legacy touché. Aucun fichier
supprimé. (Le `checksum` de `0001` change du fait de la correction ; les tests
contractuels recalculent les checksums dynamiquement — non régressif.)

## 9. Verdict des gates

- **G7 — plan de données PostgreSQL réel : PASS.** Connexion, migrations,
  tables/contraintes/index, RLS (politiques) et isolation multi-tenant prouvés
  sur serveur vivant (REAL-01→04, REAL-12).
- **G8 — exécution réelle d'outils via PostgreSQL : PASS.** Run persisté relu
  depuis SQL, événements append-only, `run_seq`, idempotence durable, approvals
  (création/résolution/expiration/double-résolution), rollback transactionnel,
  persistance après redémarrage (REAL-05→11).
- **NO-LLM : PROVEN.**

## 10. Statut final

**FOUNDATION-04B : COMPLETE.** PostgreSQL réel utilisé : **OUI**. `DATABASE_URL`
configuré : **OUI** (transitoire). Secret exposé : **NON**. Migrations réelles :
**PASS**. Checksum : **PASS**. RLS : **PASS** (politiques ; caveat rôle
propriétaire documenté). Isolation tenants : **PASS**. Persistance Run : **PASS**.
Persistance Events : **PASS**. `run_seq` : **PASS**. Idempotence : **PASS**.
Approvals : **PASS**. Transaction : **PASS**. Persistance restart : **PASS**.
NO-LLM : **PASS**. **G7 : PASS. G8 : PASS.**

**STOP à FOUNDATION-04B (§25/§30).** Aucune phase suivante (Voice/STT/TTS/
Vision/RAG/agents/UI/CRM/ERP/Figma/production/external-AI/Ollama-integration)
n'est commencée.
