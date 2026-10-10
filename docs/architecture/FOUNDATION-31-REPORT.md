# FOUNDATION-31 — POSTGRESQL INFRASTRUCTURE ENABLEMENT & ENVIRONMENT BINDING

> Verdict : **CAS C — B / PARTIAL — BLOCKED** · `POSTGRESQL_INFRASTRUCTURE_NOT_AUTHORIZED` · `CODE_CHANGE = 0` · `STOP = TRUE` · FOUNDATION-32 = NOT STARTED.
> Cette phase **prépare** les préconditions de FOUNDATION-30 ; elle ne certifie **pas** la durabilité F30.

## 1. Executive Summary

FOUNDATION-31 a audité l'environnement d'exécution de KelyOS vNext afin de déterminer
si une infrastructure PostgreSQL **explicitement autorisée** est disponible ou peut être
provisionnée. Résultat mesuré : **aucune instance PostgreSQL n'est présente et aucune
autorisation explicite d'installation/provisionnement n'existe dans l'environnement**.
Conformément à §4 (CAS C) et §32, **rien n'a été installé, téléchargé ou modifié**.
La phase se conclut honnêtement en `BLOCKED` avec `CODE_CHANGE = 0`.

## 2. Scope

Périmètre : activation contrôlée de l'infrastructure PostgreSQL + liaison d'environnement
(`process.env.DATABASE_URL`). Hors périmètre : certification F30, code applicatif,
OS2, FOUNDATION-32.

## 3. Preconditions

État certifié avant F31 (résumé de la chaîne) :

```text
FOUNDATION-28 = A / COMPLETE            (modèle gouverné qwen3:1.7b)
FOUNDATION-29 = B / PARTIAL             (verifyDurableExecution, lecture seule)
FOUNDATION-30 = B / PARTIAL             (BLOCKED : PostgreSQL indisponible)
FOUNDATION-30-R = B / PARTIAL           (audit config/authorisation, CODE_CHANGE 0)
FOUNDATION-30 REPLAY = B / PARTIAL      (DATABASE_URL absent)
FOUNDATION-30-A = B / PARTIAL           (précondition d'autorisation absente)
```

La chaîne applicative est déjà « F30-ready » : `DataStorePort → PgDataStore →
connectDataPlane → migrations 0001..0006 → server.ts resolveBackend → DATABASE_URL`.

## 4. Authorization Gate (§4)

Trois situations évaluées :

```text
CAS A — instance déjà disponible ................ NON (aucune instance détectée, §8)
CAS B — absente mais installation autorisée ..... NON (aucune autorisation/méthode
                                                     de provisioning dans l'environnement)
CAS C — absente et aucune autorisation .......... OUI  → BLOCKED
```

Décision : **CAS C**. Aucun logiciel n'est installé (§32). `BLOCKED_REASON =
POSTGRESQL_INFRASTRUCTURE_NOT_AUTHORIZED`.

## 5. Infrastructure Audit (§6)

Mesures read-only (valeurs jamais affichées) :

```text
DATABASE_URL / PGHOST / PGPORT / PGDATABASE / PGUSER / PGPASSWORD = ABSENT
docker / podman / psql / postgres / pg_ctl / initdb ............. = NOT_FOUND
ports 5432 / 5433 / 5434 ........................................ = closed
```

## 6. PostgreSQL Availability

```text
POSTGRESQL_INSTALLED = NO
POSTGRESQL_RUNNING   = NO
POSTGRESQL_REACHABLE = NO
```

Aucun binaire serveur, aucun runtime conteneur, aucun port ouvert.

## 7. PostgreSQL Authorization

```text
AUTHORIZATION = NOT_PROVIDED
```

Aucune instance autorisée pour vNext ; aucune autorisation d'en provisionner une.

## 8. Configuration (§11/§12)

Le mécanisme consommé par vNext reste `process.env.DATABASE_URL` (prouvé en F30-R).
Aucun `dotenv`, aucun loader `.env`, aucune autorité de configuration intermédiaire n'a
été introduit (§11). La validation de configuration est **fail-closed** : une URL absente
lève `DATABASE_NOT_CONFIGURED` ; un schéma non `postgres` lève `INVALID_CONFIG`.

## 9. Connectivity (§13)

`probe-postgres.mjs` : `BLOCKED` (`DATABASE_NOT_CONFIGURED`), exit 1. Aucune connexion
réelle tentée (aucune cible autorisée). Erreur réelle conservée, jamais convertie en PASS.

## 10. Migration Readiness (§14)

Jeu de migrations requis présent et inchangé :

```text
0001_foundation.sql
0002_runtime_persistence.sql
0003_application_idempotency.sql
0004_ai_demand_events.sql
0005_ai_inference_events.sql
0006_orchestration_events.sql
```

Aucune migration exécutée (aucune base accessible), aucune créée, aucune supprimée,
aucune opération destructive (`DROP`/`TRUNCATE`/`RESET`) : non applicable et interdit ici.

## 11. PgDataStore (§15/§16)

`PgDataStore` reste l'unique backend PostgreSQL de `DataStorePort`. Aucune seconde
autorité concurrente (`PostgresRepository`, `PostgresService`, `DatabaseService`,
`NewPgStore`) n'a été créée. L'architecture en couches est préservée.

## 12. Security (§18)

```text
DATABASE_URL exposée dans source ... NO
DATABASE_URL exposée dans tests .... NO  (seule référence : fixture synthétique "synthetic")
DATABASE_URL exposée dans reports .. NO  (ce rapport ne contient aucune connection string)
PASSWORD exposé .................... NO
CREDENTIAL exposé .................. NO
OS2 secret utilisé ................. NO
```

## 13. OS2 Boundary (§5/§19)

OS2 entièrement hors périmètre. Aucun secret OS2 recherché ou utilisé. Aucun lien symbolique,
aucune copie de `OS2/OS2/.env`. Intégrité mesurée :

```text
OS2/.env SHA256 BEFORE = C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C
OS2/.env SHA256 AFTER  = C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C
→ UNCHANGED
```

## 14. Tests (§20)

Nouveau fichier `tests/unit/foundation-31-env.test.mjs` — F31-01..F31-10 :

```text
F31-01 environment detection ................ PASS
F31-02 availability detection ................ PASS
F31-03 authorization gate .................... PASS
F31-04 configuration presence ................ BLOCKED (no authorized DATABASE_URL)
F31-05 configuration validation (synthetic) .. PASS
F31-06 PostgreSQL connectivity ............... BLOCKED (infrastructure not authorized)
F31-07 PgDataStore selection ................. PASS
F31-08 migration readiness ................... PASS
F31-09 secret non-exposure ................... PASS
F31-10 OS2 immutability ...................... PASS
```

Bilan : **10 tests / 8 pass / 2 BLOCKED-skip / 0 fail**. Les tests dépendant de
l'infrastructure rendent `BLOCKED`, jamais `PASS`, en environnement absent.

## 15. Regression (§23)

```text
tsc -b --force .............................. EXIT 0
suites scopées .............................. 1106 tests / 1061 pass / 0 fail / 45 skipped / 0 todo
architecture guards ......................... 31 / 31 / 0
```

Comparaison à la référence F30 (`1096 / 507 / 1053 / 0 / 43`) : **+10 tests** = exactement
les 10 tests F31 (+8 pass, +2 skipped). Aucun test supprimé, désactivé, ni assertion
assouplie. Aucune régression.

## 16. Code Changes (§24)

```text
CODE_CHANGE = 0
```

Aucune modification applicative. Une infrastructure absente/non autorisée ne justifie
aucun changement de code ; vNext est déjà F30-ready.

## 17. Architecture Impact

Nul. Aucune nouvelle autorité, aucun nouveau loader, aucune migration ajoutée. La
préférence architecturale (PostgreSQL → base dédiée vNext, credentials dédiés) reste
documentée mais non instanciée faute d'autorisation.

## 18. Blockers

```text
PRIMARY_BLOCKER = POSTGRESQL_INFRASTRUCTURE_NOT_AUTHORIZED
CAUSE           = aucune instance PostgreSQL + aucune autorisation explicite de provisionner
```

## 19. Verdict (§25 CAS C)

```text
FOUNDATION-31   = BLOCKED
VERDICT         = B / PARTIAL
CODE_CHANGE     = 0
BLOCKED_REASON  = POSTGRESQL_INFRASTRUCTURE_NOT_AUTHORIZED
STOP            = TRUE
```

## 20. F30 Replay Readiness

```text
F30_REPLAY_READY = false
```

Préconditions manquantes : une instance PostgreSQL **autorisée et accessible** liée à un
`DATABASE_URL` présent **dans le même environnement qui lance `node --test`**. Dès qu'une
telle configuration est fournie, `probe-postgres.mjs` → `REACHABLE` et
`tests/integration/foundation-30-runtime.test.mjs` peut convertir ses skips BLOCKED en
preuves réelles. FOUNDATION-31 **n'exécute pas** le replay F30 (§3/§34).

## 21. STOP (§34)

```text
NEXT_REQUIRED_ACTION = Un humain doit explicitement autoriser/fournir l'infrastructure
                       PostgreSQL (base dédiée vNext + DATABASE_URL dans l'environnement
                       d'exécution des tests).
INSTALL_PROVISIONING = NOT_PERFORMED (non autorisé, §32)
FOUNDATION-32        = NOT STARTED
STOP                 = TRUE
```

Un BLOCKED honnête est préférable à une modification non autorisée.
