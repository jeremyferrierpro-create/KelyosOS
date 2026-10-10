# FOUNDATION-03-REPORT — Real PostgreSQL Data Plane + Vertical Slice (NO LLM)

> Mission: KELYOS-VNEXT-FOUNDATION-03. Date: 2026-10-02.
> Claim scale: PROVEN (test/build evidence) / MEASURED (executed numbers) /
> OBSERVED (directly read) / INFERRED (reasoned, not executed) / UNKNOWN
> (cannot be determined here) / BLOCKED (infrastructure absent — never faked).

## 0. Executive verdict

FOUNDATION-03 transforms the in-process/contractual persistence of FOUNDATION-02
into a **real PostgreSQL data plane**, reconnects the **tool plane** over that
persistence through a single backend-agnostic port, and proves a **complete
deterministic vertical slice** end-to-end with **zero LLM**:

`HTTP → Intent → Tool selection → Policy → Approval → RunRegistry → PostgreSQL →
EventStore → Tool Executor → Result → Run completion → Events → Audit`.

The data-plane code is real, non-mock, and type-checked. The **live PostgreSQL
server is absent from this environment**, so every claim that requires a running
server is recorded **BLOCKED**, not PASS. The in-memory backend executes the same
domain managers over the same port and keeps the contracts and the vertical slice
**PROVEN** without infrastructure.

- `tsc -b`: **clean, 0 errors** — PROVEN (MEASURED this run).
- `npm test` (unit+integration+e2e+database): **100 PASS / 6 BLOCKED-skipped / 0 FAIL, 106 tests, 21 suites** — MEASURED.
- Vertical slice over HTTP: **E2E-FOUNDATION-03-01..04 PROVEN** (5/5) on the memory backend.
- NO-LLM external witness: **PROVEN** — Ollama `/api/ps` reachable, **0 loaded models**; `gateway.calls === 0` across the whole slice.
- G7 (real data plane) / G8 (real tool execution via PostgreSQL): **BLOCKED** — no reachable PostgreSQL in this environment.

## 1. Files created

| File | Role | Status |
|---|---|---|
| `packages/data/src/port.ts` | `DataStorePort` + `MaybePromise<T>` + `StoreCounts` — the single persistence contract | PROVEN (build; 21 contract tests) |
| `packages/data/src/postgres/config.ts` | env-only DB config, fail-closed (`DATABASE_NOT_CONFIGURED`/`INVALID_CONFIG`) | PROVEN (C1-C3) |
| `packages/data/src/postgres/pool.ts` | SOLE owner of the `pg` driver; pool/transaction/withTenant(RLS)/health/shutdown; lazy `import("pg")` | PROVEN (R5, build) |
| `packages/data/src/postgres/migrate.ts` | checksummed, idempotent, transactional migration runner | PROVEN (M1-M7) |
| `packages/data/src/postgres/repositories.ts` | explicit parameterized SQL; tenant always bound; per-run `run_seq`; jsonb result | PROVEN (R1-R4) |
| `packages/data/src/postgres/pg-store.ts` | `PgDataStore implements DataStorePort` (tenant-tunneled business calls) | PROVEN (R5-R6) |
| `packages/data/src/postgres/index.ts` | barrel + `connectDataPlane()` (open→health→migrate→ready) | PROVEN (build) |
| `database/migrations/0002_runtime_persistence.sql` | `schema_migrations.checksum`, `runs.result/idempotency_key`, `run_events.run_seq`, `idempotency_keys` + RLS | OBSERVED (SQL reviewed; live apply = BLOCKED) |
| `services/api/src/vertical-slice.ts` | deterministic `goal → tool plan` (reuses router; no LLM; unmatched → null) | PROVEN (E2E-03-01/04) |
| `tests/database/contract.test.mjs` | DATABASE-CONTRACT: config/migration/repositories/domain invariants (no server) | MEASURED 21/21 PASS |
| `tests/database/real.test.mjs` | DATABASE-REAL: live-PostgreSQL vertical slice (honest BLOCKED probe) | MEASURED 6 BLOCKED / 1 classification PASS |
| `tests/e2e/foundation-03.test.mjs` | E2E-FOUNDATION-03-01..04 + NO-LLM proof | MEASURED 5/5 PASS |

## 2. Files modified

| File | Change | Reason |
|---|---|---|
| `packages/data/src/store.ts` | `DataStore implements DataStorePort`; +`findRun`; `RunRow.result`/`idempotencyKey`; `counts(): StoreCounts` | single port across backends (§27 no parallel system) |
| `packages/data/src/runs.ts` | async over `DataStorePort`; idempotent replay via `findRun`; `complete(.., result)` persists result | real persistence is async |
| `packages/data/src/events.ts` | async `append`/`list` | port async contract |
| `packages/data/src/approvals.ts` | async request/status/resolve/get; `isExpired` stays pure sync | port async contract |
| `packages/data/src/index.ts` | export port types + `export * as postgres` | public surface |
| `packages/tools/src/executor.ts` | async/await over `DataStorePort`; `idempotentRunId(tenant,key)`; terminal-run replay short-circuit | tool plane wired to persistence (§24/G8) |
| `packages/tools/src/types.ts` | `ToolCallContext.idempotencyKey` | idempotence (§20) |
| `packages/tools/src/builtin.ts` | `BuiltinRunSurface` → `MaybePromise`; async handlers (**`safeEvaluate` logic unchanged**) | run over PG backend unchanged |
| `packages/tools/src/index.ts` | export `idempotentRunId` | surface |
| `services/api/src/server.ts` | async managers; backend factory (`resolveBackend`); await migrations; `POST /api/runs`; `POST /api/approvals/:id/resolve`; boot logs backend | §14 endpoints + real-plane boot |
| `services/api/tsconfig.json` | +ref `packages/routing` | vertical-slice uses router |
| `package.json` | +`test:database`; aggregate `test` now includes `tests/database/*.test.mjs` | run DB suites |
| `tests/unit/architecture.test.mjs` | +14h (pg driver confined to `postgres/pool.ts`) + 14g file list | §13/§27 isolation guard |
| `tests/unit/data-tool-plane.test.mjs`, `tests/integration/api-data-tools.test.mjs`, `tests/e2e/foundation-02.test.mjs` | added `await` on now-async manager calls (**assertions unchanged**) | async refactor; 0 behaviour change |

## 3. Dependencies added / OS2 containment

- Installed into `@kelyos/data` workspace: **`pg` (driver)** + **`@types/pg`** (dev). The driver is referenced **only** in `postgres/pool.ts` behind a lazy `import("pg")`; architecture test **14h** enforces that no other module imports `pg`. PROVEN (14h green).
- Aria/OS2 code copied: **zero lines**. Nothing under `C:\Users\jerem\Desktop\OS2\OS2\` touched (all writes confined to vNext `packages/`, `services/`, `database/`, `tests/`, `docs/`). OBSERVED.
- No agent framework, no LangChain/Hermes/OpenClaw, no LLM provider call added, no new port (4101 + ephemeral test ports only). PROVEN (build + 14-series).

## 4. Architecture decision — one port, two backends

Real PostgreSQL persistence is inherently asynchronous; FOUNDATION-02 managers were
synchronous. To honour mission §27 (**do not build a parallel system when a contract
exists**) and the ZERO-mock-runtime rule, a single `DataStorePort` with
`MaybePromise<T>` was introduced:

- `RunRegistry` / `EventStore` / `ApprovalStore` / `ToolExecutor` depend only on `DataStorePort` and always `await`.
- The in-memory `DataStore` resolves synchronously (still one backend); `PgDataStore` returns real promises.
- **The exact same domain code runs over both.** The vertical slice is proven on memory now and will run unchanged against a live server, so the BLOCKED real-DB tests exercise identical logic, not a mock.

`connectDataPlane({env, migrationsDir})` opens the pool, health-checks (`SELECT 1`),
applies the checksummed migration chain idempotently, and returns a ready
`PgDataStore`. Any failure to reach PostgreSQL propagates as a typed error so the
caller records **BLOCKED** — it never silently degrades to a fake success.

## 5. Endpoints (§14) — no SQL in routes

`GET /api/health` (now reports `backend`), `GET /api/tools`,
`POST /api/tools/:toolId/execute`, `GET /api/runs/:runId`,
`GET /api/runs/:runId/events`, `POST /api/runs/:runId/cancel`,
`GET /api/approvals/:approvalId`, **`POST /api/runs`** (vertical slice: goal→plan→
execute, returns `{ok, taskClass, tool, aiGateway:"NOT_CALLED", runId, output}`),
**`POST /api/approvals/:approvalId/resolve`** (human decision APPROVED/REJECTED).
All route handlers `await` the managers; none contain SQL. PROVEN (E2E-03-01..04).

## 6. Tests & results (MEASURED this run)

- `tsc -b`: **clean**. PROVEN.
- `npm test`: **106 tests / 21 suites / 100 pass / 6 skipped(BLOCKED) / 0 fail**. MEASURED.
  - **DATABASE-CONTRACT** `contract.test.mjs` **21/21 PASS**: config C1-C3, migration M1-M7 (ordering, idempotence, incoherence refusal, transactional runner + checksum against a recorded fake driver), repositories R1-R6 (tenant always a positional parameter, `RUN_CONFLICT`, cross-tenant `TENANT_DENY`, per-run `run_seq` ordering, tenant-tunneled store, empty-tenant fail-closed), domain invariants D1-D5 (tenant isolation, independent L0 concurrency, handler-throw→FAILED, idempotent replay, illegal terminal transition refused).
  - **DATABASE-REAL** `real.test.mjs` **6 BLOCKED (skipped) + 1 classification PASS**: probe found no configured/reachable server → `DATABASE_NOT_CONFIGURED`; every live-server check is skipped with the explicit BLOCKED reason, never faked.
  - **E2E-FOUNDATION-03** `foundation-03.test.mjs` **5/5 PASS** (memory backend): full slice, approval gate end-to-end, HTTP idempotence, tenant isolation + no-fabricated-plan, NO-LLM.
  - Pre-existing F01/F02: **73/73 still green** (72 + new 14h guard) — no regression from the async refactor.
- **G2 DATA GATE**: PASS (in-process contract) — isolation/transitions/append-only/idempotence all executed; live RLS apply deferred (BLOCKED).
- **G5 TOOL GATE**: PASS — registry + deterministic tools + policy + approval gate over the async port; fs/network deny intact.
- **G6 ZERO-LLM GATE**: PASS — `gateway.calls === 0` across the slice; `/api/ps` reachable with 0 models (PROVEN); no LLM import in tool/data plane (14g/14h).
- **G7 REAL DATA PLANE (PostgreSQL)**: **BLOCKED** — no reachable PostgreSQL here. Code is real (non-mock) and contract-proven; live apply + RLS + `run_seq` under a server cannot be executed in this environment.
- **G8 REAL TOOL EXECUTION VIA POSTGRESQL**: **BLOCKED** — same root cause; `PgDataStore` runs the identical executor logic, proven on memory and wired, but not executed against a live server here.

## 7. Proofs (key evidence)

- **Vertical slice determinism**: E2E-03-01 asserts the exact event chain `run.created → run.queued → run.started → tool.requested → tool.started → tool.completed → run.completed` and `output.value === 6000` for `calcule 125 * 48`; `aiGateway:"NOT_CALLED"`.
- **Approval gate fail-closed**: `annule la facture F-12` routes L4 → `billing.void_draft` → `APPROVAL_REQUIRED` (403) with **no implicit approval**; only after a `PENDING → APPROVED` resolve over HTTP does execution complete.
- **Idempotence durable + replay**: same `idempotencyKey` → same `runId`; replay returns the stored result without a second execution (`executionId:"replay"`; `store.counts().runs === 1` in D4).
- **SQL injection safety**: R1 asserts `tenant-A` never appears in SQL text and is bound as `$2`; every repository query is parameterized with tenant in the WHERE clause.
- **NO-LLM (PROVEN)**: `runtime.gateway.calls === 0` before/after all slice runs; Ollama `/api/ps` returned `models: []` (reachable witness). If `/api/ps` were offline the test reports **UNKNOWN**, never PASS.
- **Driver containment**: `pg` is imported only inside `postgres/pool.ts` (14h); the migration runner and repositories never touch the driver directly.

## 8. F02 mandatory invariants — preserved

- `sanitizeForLog` still does **not** mask KelyOS run IDs (unit 14d green).
- `safeEvaluate` remains **fail-closed** on forbidden characters (letters → `INVALID_EXPRESSION`); its logic was not altered by the async-handler change (unit X-series green).

## 9. Risks / UNKNOWN / BLOCKED

- **B-F03-1 (BLOCKED)**: live PostgreSQL migration apply (`0001`+`0002`), RLS enforcement, and `run_seq` monotonicity under a real server. Requires a reachable PostgreSQL + `DATABASE_URL`. DATABASE-REAL will turn PASS automatically once the server is present; logic is identical to the contract-proven path.
- **B-F03-2 (BLOCKED)**: G8 tool execution end-to-end through `PgDataStore` against a live server (same root cause).
- **U-F03-1 (UNKNOWN)**: `0002` DDL correctness against a real engine (e.g. `SET NOT NULL` on backfilled `run_seq`, `ON CONFLICT` index inference for the nullable-tenant tool upsert). INFERRED safe: standard PG14+ constructs; reviewed by eye only.
- Migration chain is idempotent and refuses an incoherent checksum (M4/M7); a fresh DB applies both, an up-to-date DB applies none (M2/M3).

## 10. STOP-condition compliance (§32)

- Stopped at FOUNDATION-03. No Voice/STT/TTS/Vision/RAG/embeddings/CRM/ERP/UI/WebGPU/multi-agent/browser/code-exec/external-provider work performed.
- No second Operator / Gateway / RunRegistry / data plane (one `ToolExecutor`, one `RunRegistry`, one `DataStorePort` with two backends).
- No new Ollama access point, no model load at boot, no new ports.

**FOUNDATION-03 DoD: satisfied for everything executable in this environment.**
G2/G5/G6 and the vertical slice + NO-LLM are PROVEN/MEASURED; G7/G8 (live
PostgreSQL) are honestly **BLOCKED** (infrastructure absent), never fabricated.
