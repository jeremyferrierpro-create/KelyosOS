# FOUNDATION-30-R — POSTGRESQL CONFIGURATION & AUTHORIZATION

**Mode:** READ-ONLY AUDIT / CONFIGURATION & AUTHORIZATION (NOT a functional foundation).
**Hierarchy of truth:** real code > real tests > measured environment > reports > hypotheses.
**This is NOT FOUNDATION-30.** F30-R only prepares/diagnoses the environment so F30 can later be replayed against a real, authorized instance (§2/§10). It performs no durable certification.
**Verdict:** **B — PARTIAL / BLOCKED.** No explicitly authorized PostgreSQL configuration is provided to the KelyOS vNext environment; none was inferred from OS2. Per §7/§9 the correct result is `POSTGRESQL_CONFIGURATION = NOT_PROVIDED`, `BLOCKED_REASON = EXPLICIT_POSTGRESQL_CONFIGURATION_REQUIRED`. `CODE_CHANGE = 0`. **STOP = TRUE.**
**Non-negotiable boundary:** a secret that merely *exists* in OS2 is **not** a secret *authorized* for vNext (`SECRET EXISTING ≠ SECRET AUTHORIZED`, §3/§24).

---

## 1. Executive Summary
KelyOS vNext already owns the complete persistence stack (`DataStorePort → PgDataStore → connectDataPlane → migrations 0001..0006 → verifyDurableExecution`). The only thing preventing FOUNDATION-30's real proof is an **authorized, reachable PostgreSQL connection string**, which this environment does not provide. The audit is therefore complete and the blockage is honest. No application code was modified, no OS2 credential was touched, no second authority was created.

## 2. Scope
In scope: read-only discovery of the vNext PostgreSQL configuration mechanism; confirmation the persistence stack is F30-ready; OS2 integrity check; connectivity probe *only if* an authorized config exists.
Out of scope: the F30 durable proof itself (read-back, commit-across-fresh-connection, tenant isolation, integrity) — §10 explicitly reserves those for F30; any roadmap phase (§27).

## 3. Environment audited
`c:\Users\jerem\Desktop\OS2` (npm-workspaces monorepo, KelyOS vNext). Legacy `OS2/` and `OS2/OS2/` treated as out-of-bounds / read-only / immutable / historical-source-only (§1).

## 4. Configuration discovery (how `DATABASE_URL` is consumed)
- `packages/data/src/postgres/config.ts` — `isDatabaseConfigured(env)` is true **only** when `DATABASE_URL` is a non-blank string; `readDatabaseConfig(env)` **fails closed** with a typed `PostgresConfigError("DATABASE_NOT_CONFIGURED")` when absent and `INVALID_CONFIG` when the value is not a valid `postgres`/`postgresql` connection string.
- The **single source of truth is the process environment**. There is **no `.env` file** anywhere in vNext (`Glob .env*` → 0 hits at vNext root) and **no `dotenv` dependency** (root `package.json` devDeps: `@types/node`, `typescript` only). There is **no intermediate config authority** to route through — §4/§6 satisfied by the environment directly.
- Pool sizing knobs (non-secret) are read as ints: `PGPOOL_MAX`, `PGPOOL_IDLE_TIMEOUT_MS`, `PGPOOL_CONNECT_TIMEOUT_MS`, `PGSTATEMENT_TIMEOUT_MS`.

## 5. PostgreSQL configuration status
```
DATABASE_URL            = ABSENT
PGHOST/PGPORT/PGDATABASE/PGUSER/PGPASSWORD = (treated as secret; not printed)
DATABASE_URL_FORMAT     = UNKNOWN  (no value present to validate)
readDatabaseConfig({})  = throws DATABASE_NOT_CONFIGURED (fail-closed) — verified in F30-R-04
```

## 6. Authorization status
No configuration **explicitly provided for KelyOS vNext** was found. Per §7 the phase must not deduce authorization from an existing secret. Result:
```
POSTGRESQL_CONFIGURATION = NOT_PROVIDED      (NOT "FOUND_IN_OS2")
AUTHORIZATION            = NOT_PROVIDED
```

## 7. OS2 boundary verification (§13/§24)
`OS2/.env` was hashed **bytes-only** (content never read, decoded, returned or logged). SHA256 before = after =
`C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C` — **UNCHANGED** vs the F29/F30 baseline. `OS2/OS2/.env` is not a distinct file in this checkout. No OS2 file was modified; no repair attempted (none needed).

## 8. Secret handling (§3)
No secret was retrieved from OS2, copied, imported, symlinked, logged, committed or reproduced. The F30-R suite uses **one clearly synthetic, unreachable placeholder** (host TLD `.invalid`, port `0`, labeled `synthetic`) solely to exercise the config *parser/redactor* — it is not a connection attempt and not sourced from anywhere real. `describeDatabaseTarget` exposes only `host/port/database/user` + a `redactedUrl`, never the password.

## 9. PgDataStore audit
`packages/data/src/postgres/pg-store.ts` — `class PgDataStore implements DataStorePort`, opened exclusively through `connectDataPlane` (validates env → `PostgresPool.open` → `health()` → `runMigrations` → `new PgDataStore(pool)`). It is the **single** PostgreSQL implementation; every business call opens a tenant-scoped transaction (RLS + explicit WHERE). F30-R-06 confirms the class + its port methods exist.

## 10. DataStorePort audit
`packages/data/src/port.ts` — the one persistence contract; exactly **two** backends implement it: the in-memory `DataStore` and the real `PgDataStore`. F30-R-07 asserts `implements DataStorePort` count = 2 across the sources and that no forbidden second-authority symbol (PostgresService / PersistenceManager / ExecutionDatabase / DurableStore / ProofDatabase / PostgresRepository) is exported.

## 11. Migration audit
Existing chain present and **untouched**: `0001_foundation`, `0002_runtime_persistence`, `0003_application_idempotency`, `0004_ai_demand_events`, `0005_ai_inference_events`, `0006_orchestration_events`. They already cover `runs` / `run_events` (`run_seq`) / `runs.result` / `idempotency_key` / `ai.inference.*` / `orchestration.observation`.
```
migrations_necessary_present = YES
migration_rewritten          = NO
new_migration_added          = NO
destructive_operation        = NONE (no DROP/RESET/TRUNCATE executed — none needed without a server)
```
Migrations were **not executed** (no authorized server); `connectDataPlane` applies them idempotently at runtime once a real instance is provided.

## 12. Runtime configuration path (does F30 read the env directly?)
`services/api/src/server.ts → resolveBackend(opts)`:
```
if (opts.store)                       -> use injected store (tests seam)
if (isDatabaseConfigured(opts.env))   -> connectDataPlane({env})  -> backend "postgres"
else                                  -> new DataStore()           -> backend "memory"
```
The test runtime reads `process.env` (via `opts.env ?? process.env`) **directly** — no intermediary to change. F30 will consume the same path; therefore **no code change is required** for F30 to run once `DATABASE_URL` is authorized (§3/§14).

## 13. Connectivity result
```
DNS / host resolution   = UNKNOWN  (no configured host)
TCP connectivity        = UNKNOWN
PostgreSQL handshake    = UNKNOWN
authentication          = UNKNOWN
database reachability   = UNKNOWN
```
Nothing was probed against any server because no authorized configuration exists. Measured absence only: `docker` NOT FOUND, `psql/postgres/pg_ctl/initdb` NOT FOUND, ports 5432/5433/5434 closed, `node scripts/probe-postgres.mjs` → `BLOCKED / DATABASE_NOT_CONFIGURED` (exit 1). `CONNECTIVITY = BLOCKED`.

## 14. Tests
`tests/unit/foundation-30r-config.test.mjs` — F30-R-01..08. Result **8 tests / 7 pass / 1 BLOCKED-skip / 0 fail**.
- PASS (prove the audit itself): R-01 detection honesty, R-02 no OS2 reuse, R-03 OS2 UNCHANGED, R-04 fail-closed + redaction + malformed-rejection, R-06 PgDataStore single impl, R-07 no new authority, R-08 no secret in artifacts.
- SKIP/BLOCKED: R-05 connectivity (needs an authorized instance; never faked).

## 15. Git status
The vNext root `c:\Users\jerem\Desktop\OS2` is **not a git repository** (`git status` → "not a git repository"). §18 git-diff secret scanning is therefore **NOT_APPLICABLE**; non-exposure was instead verified by scanning the generated artifacts (F30-R report, JSON, test) for any connection-string / `DATABASE_URL=` value in F30-R-08 — zero occurrences. The only changes this phase makes are the addition of its own report, JSON, and honest test file.

## 16. Code changes
```
CODE_CHANGE = 0
application_source_modified = NO
new_file_added = [tests/unit/foundation-30r-config.test.mjs,
                  docs/architecture/FOUNDATION-30R-REPORT.md,
                  docs/architecture/kelyos_vnext_foundation_30r.json]
```
No existing source, config, migration, guard, or test was altered (§14/§16).

## 17. Security verification (§17)
Searched generated artifacts for accidental exposure: no `postgres`/`postgresql` connection string, no password, no token, no full `DATABASE_URL` value. The synthetic test fixture is explicitly labeled and confined to the parser test. **No leak detected** → no STOP/CORRECT/RERUN cycle needed.

## 18. Architectural impact
None. F30-R is a configuration/authorization audit; it introduces no new surface, so no new architecture guard is warranted (§21 of F30 / §15 here). Existing guards (`14h` pg-driver-only-in-pool, `14l`/`14r` single authorities, `14ae` read-only verifier) already forbid the listed risks. F28 / Governor / Gateway / OllamaProvider / PgDataStore / DataStorePort / ExecutionProof / EventStore / tenant isolation / F29 durable verification are all untouched (§16 non-regression).

## 19. Blockers
```
BLOCKED_REASON = EXPLICIT_POSTGRESQL_CONFIGURATION_REQUIRED
```
The single missing input is an authorized, reachable PostgreSQL connection string provided **for KelyOS vNext** (local install, Docker-provided, or an explicitly authorized dev instance). Installing unrequested infrastructure or reusing the OS2 legacy credential are both forbidden (§3/§5). FOUNDATION-30 must be **replayed** after that configuration is explicitly provided.

## 20. Verdict
**B — PARTIAL / BLOCKED (Case A).** No authorized PostgreSQL configuration is provided; the environment was audited correctly, the persistence stack is confirmed F30-ready with `CODE_CHANGE = 0`, OS2 is intact and untouched, no secret was exposed, and the blockage is documented honestly. `F30-R ≠ F30` (§22 Case C): even if connectivity were later confirmed here, F30 itself would still need its full protocol replay.

## 21. Next action (for a human, not for this phase)
Provide an authorized `DATABASE_URL` for KelyOS vNext (out-of-band, never committed), then re-run `node scripts/probe-postgres.mjs` and replay **FOUNDATION-30** (`tests/integration/foundation-30-runtime.test.mjs`) to convert its BLOCKED skips into real PASS assertions. Do not modify application code to enable this.

## 22. STOP
```
FOUNDATION-30R = COMPLETE (read-only audit + configuration discovery + authorization check + OS2 boundary + PgDataStore/migration checks + honest connectivity BLOCKED)
VERDICT        = B / PARTIAL
BLOCKED        = TRUE
CODE_CHANGE    = 0
NEW_AUTHORITY  = FALSE
OS2_SECRETS_USED = FALSE
OS2_MODIFIED   = FALSE
NEXT           = provide authorized DATABASE_URL, then replay FOUNDATION-30
FOUNDATION-31  = NOT STARTED
STOP           = TRUE
```
