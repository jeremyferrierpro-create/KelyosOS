# FOUNDATION-59 — DURABLE AGENT RUN / RESTART PROOF

> **Verdict: A / RUNTIME + DURABILITY PROVEN.** FOUNDATION-59 closes the F58 durability
> gap: a governed `AgentRun` is created over a **live PostgreSQL** backend via the real
> HTTP API, the entire process is **torn down** (pool shutdown), a **fresh** pool +
> fresh service is booted, and the **identical** AgentRun is recovered with ALL F58
> invariants intact — `agentRunId`, `tenant`, `actor`, `status`, `autonomy`,
> `profileId`, `objective`, `goal.goalId`, `plan.planId`, step tool identities,
> `ExecutionProof` (tenant/finalized/status/eventTypes), full 6-check `verification`,
> provenance (including `contextHash`, `noLlmUsed`), timestamps, `contextHash`,
> `recordType` discriminator — asserted directly against the physical `runs` SQL row.
>
> Governance preservation is proven: a `WAITING_APPROVAL` run survives restart with its
> frozen governed plan, approval binding, and PENDING approval record intact. The run
> is NEVER auto-authorized by mere persistence.
>
> No new authority, no new store, no new execution door, no migration, no LLM.

---

## 1. Objective and absolute scope

The single objective was:

```text
Can a KelyOS AgentRun be created, persisted in PostgreSQL, the process stopped/restarted,
then the SAME AgentRun be recovered with identity, state, tenant, provenance and
invariants intact?
```

This phase closes the durability proof that FOUNDATION-58 honestly left GATED-BLOCKED
(no `DATABASE_URL` in the F58 session environment). It introduces NO new capability,
NO LLM, NO chatbot, NO multi-agent, NO second authority.

## 2. Inspect-before-modify findings

### How AgentRun persists

The AgentRun follows the **vertical-as-run** pattern (identical to memory/project/
document): a governed `RunRow` with `result` containing the full `AgentRun` JSON
payload discriminated by `recordType: "agentRun"`. The persistence path is:

```text
runAgent → deps.runs.create → deps.store.updateRun → RunRegistry / DataStorePort → PostgreSQL runs table
```

No migration was needed: the `runs` table already has `tenant_id` + RLS + a JSONB
`result` column.

### Why F58 durable D1/D2 were BLOCKED

The F58 session ran without `DATABASE_URL` in the process environment. The tests'
honesty gate correctly detected `DATABASE_NOT_CONFIGURED` and SKIPPED with BLOCKED
reason. No code defect existed — purely an environment-configuration gap.

### PostgreSQL availability

The Neon PostgreSQL instance (used for F57 durable memory proof) is **live and
reachable**. All 6 migrations already applied. 795 runs already present (F57 durable
memory + F58 F10 orchestration runs). The vNext AgentRun requires no new schema.

## 3. PostgreSQL activation — REAL

`DATABASE_URL` was sourced from the existing project configuration (OS2/.env) and
injected **transiently** into the test process environment only:

- Never printed, logged, persisted to a report, or committed.
- Verified by a dedicated probe (connection + health SELECT + migration check).
- Used identically to FOUNDATION-57's proven live-postgres test harness.

**NEON MCP**: NOT_USED. The runtime connection is the real PostgreSQL via
`connectDataPlane`. MCP is admin/discovery only.

## 4. Implementation surface (code change)

FOUNDATION-59 introduced NO new runtime code, NO new contract, NO migration. The only
change is the **enhanced durable test file**:

- `tests/database/foundation-58-durable-agent.test.mjs` — D1 expanded to check ALL §5
  invariants (autonomy, profileId, goal, plan, steps, proof, verification, provenance,
  timestamps, contextHash), D2 unchanged (tenant isolation), **D3 NEW** (§7 security
  matrix: forged/missing bearer, wrong scope, phantom, tenant mismatch), **D4 NEW**
  (§9 governance preservation: WAITING_APPROVAL survives restart, approval PENDING,
  frozen plan, no execution proof).

Zero change to `agent.ts`, `agent-runtime.ts`, `server.ts`, contracts, or authorities.

## 5. Test results — LIVE PostgreSQL PROOF (4/4 PASS)

| Test | Duration | What it proves |
|---|---|---|
| **D1** | 13.9s | Full run→restart→read: agentRunId, status SUCCEEDED, contextHash, tenant, actor, profileId, objective, autonomy, terminationReason, goal.goalId, plan.planId, step toolIds + COMPLETED states, executionProof (tenant/finalized/status/eventTypes), verification (all 6 checks), provenance (all fields + noLlmUsed), timestamps, SQL row physical check |
| **D2** | 12.0s | Tenant isolation: B cannot read A's durable AgentRun (404) |
| **D3** | 13.1s | §7 security: forged bearer 401, missing bearer 401, wrong scope 403 SCOPE_DENIED, phantom id 404, wrong tenant declaration fails-closed |
| **D4** | 5.6s | §9 governance: WAITING_APPROVAL survives restart; approvalId, governedPlan.planId, autonomy, 0 steps, no proof; approval row in PG stays PENDING; persisted ≠ authorized |

All tests demonstrate real restart: `plane.shutdown()` closes the pool entirely →
`postgres.connectDataPlane()` creates a FRESH connection. No in-process heap state
survives the boundary. The only source of data is PostgreSQL.

## 6. Regression (§14)

```text
BASELINE  : 1517 tests / 1454 pass / 1 fail (boot Ollama env flake) / 62 skip
AFTER F59 : 1519 tests / 1455 pass / 0 fail / 64 skip
DELTA     : +2 tests (D3, D4 new gated), +1 pass (boot flake benign this run),
            +2 skip (D3/D4 honest SKIP without DATABASE_URL; D1/D2 already skipped)
REGRESSION: NONE
```

- `tsc -b` — EXIT 0
- Guards — 36/0 (14aj unchanged; agent-runtime not modified)
- F58 targeted — 24/24 pass (unit 7 + integration 14 + e2e 3)
- Full suite — 0 failures

## 7. Anti-mock / anti-fake scan (§15)

| Pattern | Result |
|---|---|
| `pg-mem` used as backend | CLEAN (appears only in prohibition comment) |
| `mock`/`fake`/`stub`/`sinon` | CLEAN (no code usage) |
| `Map` presented as durable store | CLEAN (Map only for local descriptor lookup) |
| Simulated restart | CLEAN (real pool shutdown + fresh connectDataPlane) |
| Hardcoded AgentRun data | CLEAN (created through the real runAgent HTTP path) |
| Fixture as persisted data | CLEAN (read back from SQL, not recreated) |
| SQLite substitute | CLEAN (no SQLite reference) |
| **FAKE_STATE_SCAN** | **PASS** |

## 8. Tenant isolation and security (§7/§8)

Proven over PostgreSQL:
- Tenant A's AgentRun is invisible to Tenant B (404 AGENT_RUN_NOT_FOUND).
- Missing bearer: 401 AUTH_REQUIRED.
- Forged bearer: 401 (HMAC verification fails closed).
- Wrong scope (no `agent:run`): 403 SCOPE_DENIED.
- Phantom agentRunId: 404.
- Wrong tenant declaration (B's token + declared tenant=A): fails closed.

The authorization path remains: authentication → principal → tenant → scope → Agent
resource → DataStore. No ungoverned direct PostgreSQL access introduced.

## 9. Content hash / provenance stability (§10)

The `contextHash` is **identical** before and after the restart:

```text
AgentRun.created → contextHash H
   ↓ (pool shutdown → fresh pool → fresh service)
AgentRun.read-back → contextHash H (verified equal)
```

Content-addressed ids (`agentRunId`, `goal.goalId`, `plan.planId`) survive unchanged
(they are deterministic functions of the content, not wall-clock state). Provenance
fields (tenant, actor, traceId, source, noLlmUsed) are byte-identical after restore.

## 10. Governance preservation (§9)

`persisted ≠ authorized`. Proven by D4:
- A run at `WAITING_APPROVAL` after restart is STILL `WAITING_APPROVAL`.
- Its governed plan is frozen and unchanged.
- Its approval record in the `approvals` table remains `PENDING`.
- Its step list is empty (execution was never authorized).
- No ExecutionProof exists (never executed).

## 11. Limitations

- **DATABASE_URL safety**: injected transiently into the test child process only;
  never printed, logged, or committed. This is the proven F57 pattern.
- **boot.test.mjs environmental**: depends on live local Ollama loaded-model state;
  unrelated to F59 (the agent path makes NO model call). Classified ENVIRONMENT.
- **Multi-node durability**: not tested. The proof is single-node PostgreSQL (Neon pooler),
  but the data is in PostgreSQL's durable storage, not any node's heap.

## 12. Status matrix

```text
FOUNDATION-59

STATUS                        = COMPLETE
VERDICT                       = A / RUNTIME + DURABILITY PROVEN

AGENT_RUNTIME                 = RUNTIME-PROVEN (F58)
AGENT_PERSISTENCE             = DURABLE-PROVEN (F59 D1, live PG)
POSTGRES                      = LIVE (Neon, real PgDataStore, transient DATABASE_URL)
NEON_MCP                      = NOT_USED
RESTART_SURVIVAL              = PROVEN (D1, D4: plane.shutdown → fresh connectDataPlane)
TENANT_ISOLATION              = PROVEN (D2 over PG, D3 adversarial matrix)
AUTHENTICATION                = PROVEN (D3: missing/forged bearer 401)
AUTHORIZATION                 = PROVEN (D3: wrong scope 403 SCOPE_DENIED)
PROVENANCE                    = PROVEN (D1: all fields byte-identical after restart)
CONTENT_HASH                  = PROVEN (D1: contextHash stable; goal/plan ids stable)
GOVERNANCE_PRESERVATION       = PROVEN (D4: WAITING_APPROVAL survives, approval PENDING, persisted≠authorized)
SQL_LEVEL_VERIFICATION        = PROVEN (D1: runs table row; D4: approvals table row)
AUTHORITIES_ADDED             = NONE
NEW_EXECUTION_DOOR            = NONE
NEW_STORE                     = NONE
NEW_MIGRATION                 = NONE
LLM_CALLS                     = 0

TSC                           = 0
GUARDS                        = 36 / 0
REGRESSION                    = NONE (1455 pass / 0 fail / 64 honest SKIP)
FAKE_STATE_SCAN               = PASS
SECRET_SCAN                   = PASS
MIGRATIONS_ADDED              = 0
CODE_CHANGE_RUNTIME           = 0 (test-only phase: no runtime code modified)

BLOCKERS                      = NONE
HUMAN_ACTION_REQUIRED         = NONE

NEXT_PHASE                    = STOP — do not auto-start F60 / LLM planner / chatbot /
                                RAG / MCP / GraphQL / Voice / Vision / multi-agent
STOP                          = TRUE
```

## 13. Explicit separation

```text
IMPLEMENTED      Enhanced durable tests (D1 full invariant, D2, D3 security, D4 governance).
RUNTIME-PROVEN   F58 A1-A14, E1-E3 over real HTTP (in-memory backend).
DURABLE-PROVEN   D1: AgentRun created → PG persisted → RESTART → read back with ALL F58
                 invariants intact. D4: WAITING_APPROVAL + approval frozen across restart.
                 Verified by SQL-level assertion (runs table + approvals table).
CONTRACT-ONLY    LLM planner (future consumer of proposePlan, same governance gate).
BLOCKED          (none) — PostgreSQL was really activated; the proof PASSED.
NOT_IMPLEMENTED  LLM planning, multi-agent, chatbot UI, RAG, embeddings, GraphQL, MCP,
                 Voice, Vision (all explicitly out of scope §16).
NOT_IN_SCOPE     New authority, new store, new table, new migration, new execution door.
```

---

## 14. Final question

> **"KelyOS possède-t-il maintenant un Agent Runtime réellement persistant,
> récupérable après redémarrage, tenant-safe, authentifié, autorisé et gouverné sur
> PostgreSQL réel ?"**

**YES**

A KelyOS AgentRun is created through the governed `runAgent` path, persisted as a
governed run (`recordType "agentRun"`) in the live PostgreSQL `runs` table, survives a
full pool shutdown + fresh reconnection, and reads back with its identity, state,
tenant, autonomy, profile, plan, goal, step outcomes, execution proof, verification
evidence, provenance (including content-addressed contextHash and noLlmUsed flag), and
timestamps ALL byte-identical. Tenant isolation is enforced (cross-read 404), security
is fail-closed (401/403/404 on every adversarial path), and governance state is
preserved (a `WAITING_APPROVAL` run remains PENDING after restart — persisted is never
confused with authorized).

---

**END OF FOUNDATION-59.** STOP (`STOP=TRUE`). No F60 started. The Agent Runtime
durability gap is CLOSED.
