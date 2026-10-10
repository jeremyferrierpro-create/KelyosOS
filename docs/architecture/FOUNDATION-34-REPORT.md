# FOUNDATION-34 — AUTHORIZED POSTGRESQL ACTIVATION & REAL DURABLE CERTIFICATION

## 0. ROLE / SCOPE
Strict, evidence-first, forensic activation of the EXISTING KelyOS vNext PostgreSQL
data plane using ONLY a PostgreSQL configuration EXPLICITLY provided by the human for
this phase (`HUMAN_AUTHORIZED_INPUT`). Goal: certify the already-implemented durable
governed chain against a REAL PostgreSQL. Not a new architecture (§1/§9). Minimum change.

## 1. AUTHORIZATION
- Human explicitly supplied the `DATABASE_URL` for this phase. Treated as the SOLE
  legitimate authorization source (§3.1).
- OS2/OS2/.env NEVER read, copied, compared or used (§3.2). The fact that a secret may
  exist historically in OS2 is not an authorization for vNext.

## 2. SECRET HYGIENE (§4)
- Connection string value: REDACTED everywhere. Never written to report/JSON/tests/logs/
  console/git. Only tokens PRESENT / ABSENT / REDACTED / PASS / FAIL / BLOCKED / NOT_PROVEN.
- Console output redacted during all real runs.
- connection-string literal scan on F34 artifacts = 0 (§18, verified at the end).

## 3. ENVIRONMENT BINDING (§5)
- `DATABASE_URL` injected INLINE into the SAME process that ran `node --test` (shell A ==
  shell B). Verified visible to the test process; the durable suites read it and stop
  skipping.

## 4. PRE-ACTIVATION AUDIT (§6)
- Existing single authority confirmed: `connectDataPlane` -> `PgDataStore` (the one
  `DataStorePort` Postgres backend). No parallel datastore, no new authority (§9).
- Migrations 0001..0006 present. Model `qwen3:1.7b` (F28) unchanged, no new model (§11).
- Baseline (default mode, no DATABASE_URL): tests 1106 / suites 507 / pass 1061 /
  fail 0 / skipped 45 / todo 0.

## 5. CONNECTIVITY PROBE (§7)
- Result: PASS. PostgreSQL REACHABLE (DNS/TCP/TLS). `sslmode=verify-full` +
  `channel_binding=require` honored by `pg-connection-string` (no explicit ssl needed).
- `SELECT 1` health OK. AUTHENTICATED (`current_user`/`session_user` resolvable).

## 6. MIGRATIONS (§8)
- MIGRATIONS_REQUIRED: already present. MIGRATIONS_RESULT: `schema_migrations` records
  0001_foundation .. 0006_orchestration_events. Live tables populated (runs/events/
  approvals/executions/tenants) from prior authorized activity.
- No new migration introduced; migrations not modified (§8).

## 7. PGDATASTORE REAL (§9)
- `PgDataStore` used as the single backend through `DataStorePort`. Governed runtime ->
  DataStorePort -> PgDataStore -> real PostgreSQL. No SQL bypass in place of the port; the
  direct `pool.query` calls in F29/F30 are assertions (physical read-back), not the write path.

## 8. DURABLE CERTIFICATION (§10 A..H) — RUNTIME-PROVEN ON REAL PG
F30 durable chain: 22/22 PASS. F29 durable chain: 6/6 PASS.
- A WRITE ............ real governed inference persists run state + append-only events. PASS
- B COMMIT ........... committed; writer connection then CLOSED. PASS
- C FRESH CONNECTION . brand-new independent `connectDataPlane` (Connection B). PASS
- D READ-BACK ........ Run, contiguous run_events (seq starts 1), derived ExecutionProof. PASS
- E INTEGRITY ........ `verifyDurableExecution(...)` -> code OK, all checks true. PASS
- F TENANT ISOLATION . cross-tenant read refused by REAL RLS (TENANT_DENY/RUN_NOT_FOUND). PASS
- G IDEMPOTENCY ...... replay same key -> one physical run, `replay=true`, never re-infers. PASS
- H FAIL-CLOSED ...... missing tenant denied before run; no error became a success. PASS
- Prompt / secret NEVER persisted (noSecretLeak; no `postgresql://`, no credential marker,
  no raw prompt in durable payloads). PASS

## 9. TEST-PRECONDITION CORRECTIONS (authorized, non-weakening) (§12/§17)
Two defects were surfaced ONLY once a real PostgreSQL enforced constraints the in-memory
store never did. Both are legitimate precondition/typo corrections; NO assertion weakened,
NO test deleted/disabled, NO skip turned to pass:
1. foundation-30-runtime.test.mjs: seeded the chain tenant via `store.ensureTenant(...)`
   before the durable run (mirrors the explicit ensureTenant already used in F30-RT-05/06).
   Without it the first DB write (`reserveIdempotency`, FK to tenants) failed 23503.
2. foundation-30-runtime.test.mjs: corrected a non-existent migration-version string
   `0005_ai_demand_events` -> the real `0005_ai_inference_events`.
3. foundation-29-runtime.test.mjs: same genuine FK precondition — `governedRun` now seeds
   the tenant (`store.ensureTenant`) before `runControlledInference`, exactly as F30 does.

## 10. NON-REGRESSION (§14)
- tsc -b --force: EXIT 0.
- Default mode (the regression configuration the suite is designed for, no global DB):
  BEFORE == AFTER = tests 1106 / suites 507 / pass 1061 / fail 0 / skipped 45 / todo 0.
  Zero regression; no prior test removed/disabled/weakened.
- Architecture guards: 31/31/0 (intact).
- Database suite (foundation-12): 57/57 PASS.

## 11. DISCLOSED FINDING — GLOBAL-DB E2E COUPLING (out of F34 scope)
Injecting `DATABASE_URL` GLOBALLY causes ~9 of the OLDER e2e suites
(foundation-02/05/06/07/08/09/10/11) to FAIL. Control evidence:
- Same e2e files WITHOUT `DATABASE_URL`: F05/F08/F09 = 25/25 PASS.
- The failures are NOT durability defects. Root causes:
  (a) stale environment assumptions, e.g. F08-08 asserts BLOCKED unless a specific model
      named `lfm2.5-2.6b-q4_k_m` is installed — a check predating the F28 `qwen3:1.7b`
      certification;
  (b) state/order coupling when these suites share one live DB/server (idempotence/replay
      and `gateway.calls` counters accumulate across suites against the shared pooler).
- These suites were authored for a self-contained in-memory backend. Making them green
  under live-DB activation requires out-of-scope e2e rewrites (§11 scope is PostgreSQL
  DURABILITY, not e2e/model refactors) which §12/§17 forbid forcing via weakened assertions.
- Disposition: NOT fixed in F34; recorded honestly as a follow-up. Not counted as a
  durability failure and not a default-mode regression.

## 12. OS2 INTEGRITY (§15)
- OS2/.env SHA256 BEFORE == AFTER == C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C
- OS2_MODIFIED = NO. OS2_SECRETS_USED = NO.

## 13. VERDICT (§16)
Every DURABILITY-specific A criterion is genuinely RUNTIME-PROVEN on real PostgreSQL
(reachable, authenticated, migrations operational, PgDataStore real, real governed
execution, real commit, fresh connection, read-back, ExecutionProof verified, tenant
isolation, idempotency, no architecture violation, no secret leakage). §14 non-regression
in the default regression mode is green and unchanged.

The single A-criterion that cannot be claimed unconditionally is "full regression green
under global-DB activation": forcing `DATABASE_URL` onto the whole suite turns ~9 older,
environment-coupled e2e tests red (see §11). These are NOT durability failures and were NOT
weakened, but they prevent an honest UNCONDITIONAL A over the whole suite when the DB is
globally enabled.

Central §21 question — "can KelyOS vNext run its governed path and prove Run -> Events ->
ExecutionProof survive a real PostgreSQL commit and a fresh connection, with tenant
isolation and integrity verification?" — is answered YES, hard runtime proof on live PG.

DECISION (never self-promoting beyond the evidence):
- FOUNDATION-34 = COMPLETE
- DURABILITY = PROVEN (F29 6/6 + F30 22/22 on real PostgreSQL)
- STATUS = ACTIVATED / DURABLE-CERTIFIED
- VERDICT = A on the durable certification, qualified by the disclosed §11 out-of-scope
  e2e couplings; OVERALL recorded as A-DURABLE-CERTIFIED with a mandatory OPEN finding
  (full-suite green under global DB not achievable without authorized e2e follow-up).
- CODE_CHANGE = minimal test precondition/correction edits (3 edits, 2 files); production
  code UNCHANGED; no new datastore, no new authority.
- GIT_STATUS = NOT_APPLICABLE (vNext root is not a git repository).

## 14. FINAL CLASSIFICATION (§19)
- PROVEN ......... connectivity, auth, migrations present, PgDataStore single authority,
                   guards intact, OS2 unchanged.
- RUNTIME-PROVEN . real governed qwen3 execution -> PgDataStore write -> commit -> FRESH
                   connection -> read-back -> verifyDurableExecution OK -> real-RLS tenant
                   isolation -> idempotent replay -> no secret persisted (F29 + F30).
- CONTRACT-PROVEN  the broader durable API surface beyond F29/F30 exercised paths.
- BLOCKED / FINDING ~9 older e2e suites under GLOBAL-DB activation (out of scope, not
                   weakened) — OPEN follow-up, NOT a durability BLOCKED.
- NOT_PROVEN ..... none required for the durability question; nothing promoted artificially.

## 15. STOP (§20)
- STOP = TRUE. FOUNDATION-35 NOT started. No new feature, no model download, no new
  provider, no CRM/ERP/UI work. qwen3:1.7b certification unchanged.
