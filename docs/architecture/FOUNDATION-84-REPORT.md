# FOUNDATION-84 — AUTHORIZED EXECUTION BOUNDARY — REPORT

Status vocabulary used below: `IMPLEMENTED` · `PROVEN` · `CONTRACT-PROVEN` · `TESTED` · `BLOCKED` · `UNKNOWN` · `NOT IN SCOPE`.
Verdict: **VERDICT A** (see §29). Absolute doctrine held: `AUTHORIZED ≠ EXECUTED`, `EXECUTED ≠ VERIFIED`, `VERIFIED ≠ AUTONOMOUS`.

---

## §0 Mission

Prove that ONE valid F83 `ExecutionAuthorization` with decision `AUTHORIZED` can be consumed by the
**EXISTING** KelyOS governed execution runtime to produce **exactly ONE real execution**, verified by
the **EXISTING** verification mechanism, yielding the **EXISTING** `ExecutionProof` — without creating
a second runtime, a second authority, an autonomous loop, or a business capability.

Controlled transition: `DECISION / AUTHORIZATION → REAL EXECUTION`, ONLY through the pre-existing
governed execution path. `AUTHORIZED ≠ EXECUTED` remains true at the F83 layer; F84 is precisely the
bounded frontier that lets the runtime turn `AUTHORIZED` into `ONE REAL EXECUTION`.

```text
F83 ExecutionAuthorization (AUTHORIZED)
   ↓ F84 execution boundary (thin compositor)
EXISTING GOVERNED RUNTIME (runAgent -> runOrchestration)
   ↓ ONE REAL EXECUTION
EXISTING VERIFICATION (verifyRun)
   ↓
EXISTING ExecutionProof
   ↓ STOP
```

## §1 Scope

IN SCOPE: the F84 authorized-execution boundary + its guards/tests/live proof.
OUT OF SCOPE (`NOT IN SCOPE`): autonomy, retry, replanning, self-reflection, multi-agent, new
capabilities/tools, MCP, Figma, GitHub, CRM, ERP, production, new business workflows, FOUNDATION-85.

## §2 Starting State

At entry FOUNDATION-80..83 were complete: F81 `AcceptedCognitivePlan`, F82 `ExecutionCandidate`
(`materializeExecutionCandidate`), F83 `ExecutionAuthorization` (`authorizeExecutionCandidate`) — all
inert decision contracts with real integrity authorities. The governed runtime (`runAgent`) already
existed and produced `AgentRun` + `ExecutionProof` + verification. No F84 file existed yet
(`authorized-execution-boundary.*` absent; intended JSON absent). `tsc -b` was clean.

## §3 Existing Execution Runtime — `PROVEN` / `REUSED`

`services/api/src/agent-runtime.ts` exports `runAgent(deps: AgentRuntimeDeps, params): Promise<AgentRunResult>`.
Stages: identity → profile+objective validate → assemble cognitive context → content-addressed
`agentRunIdFor` + replay → deterministic NO-LLM `proposePlan` from `profile.planTemplate` →
`governPlan` (fail-closed) → autonomy/approval gate → `executeAndVerify` → `runOrchestration` →
`verifyRun` → `ExecutionProof` persisted on the `AgentRun` → `SUCCEEDED`. F84 calls this **once**; it
does not reimplement or replace any stage.

## §4 Existing Execution Authority (architectural question) — `PROVEN`

> **Quelle est aujourd'hui la porte d'entrée réelle permettant à KelyOS d'exécuter une action déjà
> supportée ?** → `runAgent` (agent-runtime.ts), which internally routes the governed plan through
> `runOrchestration` over the `ToolPlane`. There is no other execution door. F84 opens no new door;
> it is the first authorized *consumer* of this single existing door.

| Element | Value | Status |
|---|---|---|
| EXECUTION_AUTHORITY | `governPlan` (agent-runtime.ts) — allowedTools ∩ principal.scopes ∩ descriptors; risk/capability/scope fail-closed | EXISTS / REUSED |
| EXECUTION_RUNTIME | `runAgent` + `runOrchestration` over ToolPlane | EXISTS / REUSED |
| EXECUTION_ENTRY_POINT | `executeAuthorizedExecution` → `runAgent` (the only call site) | NEW (thin compositor, justified §12/§13) |
| CAPABILITY_AUTHORITY | `ToolPlaneOperator.discover` + `governPlan` capability/scope intersection | EXISTS / REUSED |
| APPROVAL_AUTHORITY | existing runtime approval gate (`approvalAboveRiskRequired`) + `ApprovalStore` (via deps) | EXISTS / REUSED |
| EXECUTION_RESULT | `AgentRunResult` / `AgentRun.steps[].result` | EXISTS / REUSED |
| VERIFICATION_AUTHORITY | `verifyRun(...)` → `AgentVerification` | EXISTS / REUSED |
| EXECUTION_PROOF_AUTHORITY | `ExecutionProof` derived from persisted run + events | EXISTS / REUSED |

The single `NEW` item is the compositor entry point itself — not a new authority/runtime/proof/hash.

## §5 Existing Capability Authority — `PROVEN` / `REUSED`

Capability availability is decided by the existing registry (`operator.discover`) intersected in
`governPlan`. The compositor builds the profile `capabilities` as the union of the candidate steps'
`requiredCapabilities` (NEVER widened) and delegates enforcement to the runtime. A READY-but-unavailable
tool is admitted then fail-closed to `BLOCKED` with `executionProof = null` (§19, unit J) — never a
fabricated success. Live proof records `capability=["clock.read","system.health"]`, `capability_available=true`.

## §6 Existing Approval Authority — `PROVEN` / `REUSED`

F84 does NOT create an approval and does NOT request one (§9). `REQUIRES_APPROVAL` is refused *before*
the runtime with `executionCalls = 0`. If the reused authorization's `approvalAboveRisk` line still
requires approval at execution time, the existing runtime gate handles it; F84 never bypasses it and
never becomes an `ApprovalStore`.

## §7 Existing Verification — `PROVEN` / `REUSED`

`verifyRun` produces `AgentVerification{verified, checks{proofPresent,tenantMatch,finalized,statusCompleted,allStepsCompleted,contextHashMatch}}`.
`ok` is surfaced **only** when the existing verification says verified. Live proof: all 6 checks true,
`verified=true`.

## §8 Existing ExecutionProof — `PROVEN` / `REUSED`

`ExecutionProof` (contracts index.ts) is derived by the runtime from the persisted run + events; F84
surfaces `run.executionProof` verbatim. No `NEW_EXECUTION_PROOF_SYSTEM`, no re-derivation. Live proof
`executionProof.status="COMPLETED"`, `finalized=true`, `eventTypes` include 4×`orchestration.observation`
and `run.completed`, `idempotencyKey="ar_0b87ddd20c96c597ca1fac8d"`.

## §9 Existing AgentRun — `PROVEN` / `REUSED`

The execution persists as a governed run record discriminated by `recordType:"agentRun"` (vertical-as-run
through the single `DataStorePort`). F84 does not create a second run system and adds no table. Restart
read-back confirms `recordType="agentRun"` (DB D1, SQL `result->>'recordType'='agentRun'`).

## §10 F83 Boundary — `CONTRACT-PROVEN` / `REUSED`

F83 is the SOLE authorization authority. F84 re-verifies `authorizationHash`/`authorizationId` via the
F83 authorities `computeExecutionAuthorizationHash`/`deriveExecutionAuthorizationId`. F84 NEVER
recomputes a new authorization, NEVER upgrades `DENIED`/`REQUIRES_APPROVAL` to `AUTHORIZED`, never asks
the LLM. Only `decision === "AUTHORIZED"` may pass (§6/§10 of the mission).

## §11 F82 Boundary — `CONTRACT-PROVEN` / `REUSED`

Candidate integrity re-verified via `computeExecutionCandidateHash`/`deriveExecutionCandidateId`;
authorization→candidate binding re-checked (`candidateId`/`candidateHash`) so F83 cannot be bypassed by
replaying a valid authorization onto a different candidate. `readiness === "READY"` and every step
`materializationStatus === "READY"` required before execution.

## §12 Reuse Decision — `PROVEN`

A thin async compositor (`executeAuthorizedExecution`) mirroring the existing `runCognitiveAgent`
adapter — the established F58→F83 pattern of adapters that build a bounded `AgentProfile` and hand it
to `runAgent`. No second runtime is justified because the existing runtime already enforces every
authority F84 must respect (governance, capability, approval, verification, proof, idempotence).

## §13 New Contracts — `NEW_CONTRACT = 0`

No new contract was created in `packages/contracts`. The compositor's request/result DTOs
(`AuthorizedExecutionParams` / `AuthorizedExecutionResult`) are a service-local, inert transport of the
reused F82/F83/F81 objects + the runtime's own result — they merge nothing and are not a domain contract.

## §14 Execution Entry Point — `IMPLEMENTED` / `PROVEN`

`services/api/src/authorized-execution-boundary.ts` → `executeAuthorizedExecution(deps, params)`, called
exactly once against `runAgent` (verified by guard 14as: `runAgent\s*\(` count === 1). Exposed to tests
via `startService(...).agent` (`AgentRuntimeDeps`), an additive read-only field on `StartedService`.

## §15 Security Boundary — `PROVEN`

The compositor imports NO gateway/LLM/ollama, NO network, NO fs/env, NO route registration, NO new hash
primitive (`createHash`/`crypto`/`hashContent` forbidden by guard 14as). It cannot open `LLM → arbitrary
command` or `plan → arbitrary code`: `allowedTools` are exactly the candidate's step tools, capabilities
are never widened, and the existing `governPlan` + principal-scope intersection is the enforcement point.
No HTTP route was added — the boundary is not reachable from outside the authenticated service surface.

## §16 Tenant Boundary — `PROVEN`

Tenant comes ONLY from the authenticated principal. Enforced BEFORE any execution:
`authorization.tenantId === principal.tenantId === candidate.tenantId`; the proof's `tenantId` is the
same tenant. Cross-tenant candidate → `TENANT_MISMATCH`, `executionCalls = 0` (unit F; guard 14as).
Live proof `tenant_integrity=true`.

## §17 Exactly-One Execution — `PROVEN`

Boundary-level `executionCalls ∈ {0,1}` (guarded to a single `runAgent` call). Real DB observables from
the live proof (fresh tenant):

```text
AUTHORIZED:  execution_count_before=0  execution_count_after=1  execution_count_delta=1
             agent_run_delta=1   tool_executions_delta=2 (two real tool executions)
DENIED:      execution_count_delta=0   agent_run_delta=0
REQUIRES_APPROVAL (real F83 decision): execution_count_delta=0  agent_run_delta=0
```

`execution_count` is measured against the runtime itself (0/1 compositor invocations) corroborated by
durable `runs`/`tool_executions` row deltas — no artificial metric.

## §18 Negative Paths — `TESTED`

All §15/§19 failure modes fail closed with `executionCalls = 0`, no run, no proof (unit + live):
missing authorization (`NO_AUTHORIZATION`), non-authorization representation, `DENIED`,
`REQUIRES_APPROVAL`, tampered authorization (`AUTHORIZATION_HASH_MISMATCH`/`ID_MISMATCH`), tampered
candidate (`CANDIDATE_INTEGRITY_MISMATCH`), cross-tenant (`TENANT_MISMATCH`), objective/plan binding
(`BINDING_PLAN_MISMATCH`/`BINDING_PLAN_INTEGRITY_MISMATCH`/`BINDING_OBJECTIVE_MISMATCH`), readiness
(`READINESS_NOT_READY`/`CANDIDATE_EMPTY`/`STEP_NOT_READY`). Aggregate §22 unit test: refusals ⇒ 0,
AUTHORIZED ⇒ exactly 1.

## §19 Runtime Failure — `TESTED`

A READY step naming an unavailable/ghost tool is admitted (authorization valid) then fail-closed inside
the existing runtime to `status="BLOCKED"` with `executionProof=null`, `verified=false` — never presented
as success (unit J; §15-K semantics). Runtime failure yields explicit failure, never `SUCCESS`.

## §20 Verification Failure — `TESTED`

`ok` mirrors the runtime's `verified` verdict only. Any unverified run → `NOT VERIFIED`, never
`EXECUTION-PROVEN`. The compositor surfaces `run.verification` verbatim and never fabricates it (unit L;
guard 14as asserts `r.run.executionProof`/`r.run.verification` are surfaced, not built).

## §21 Durability — `PROVEN` (real Neon)

Reuses existing PostgreSQL/Neon storage; no new table/store/migration. `tests/database/...durable...`
(2/2): execute → `SUCCEEDED` → full `closeService` + `plane.shutdown()` → FRESH pool + FRESH service →
read back the identical durable `AgentRun` + verified `ExecutionProof` over authenticated HTTP AND a SQL
row check (`result->>'recordType'='agentRun'`, rowCount 1). F83 authorization hash/id reconstruct
byte-identically from SQL. DENIED leaves the run count unchanged.

## §22 Live Proof — `PROVEN` (`logs/p84_live_proof.json`)

Real Neon + real governed runtime + real capability. §28 required fields, all present and measured:

```text
authorization_status=AUTHORIZED  candidate_integrity=true  authorization_integrity=true
tenant_integrity=true  capability=[clock.read,system.health]  capability_available=true
execution_entry_point=executeAuthorizedExecution -> runAgent -> runOrchestration
execution_count before/after/delta = 0/1/1   agent_run_delta=1   tool_executions_delta=2
llm_calls_delta=0  planner_calls_delta=0
runtime_result.status=SUCCEEDED  runtime_result.autonomy=BOUNDED  noLlmUsed=true
verification_result.verified=true (all 6 checks)   execution_proof.status=COMPLETED (finalized)
determinism: authorizationHashStable / candidateHashStable / proofStable = true
DENIED => delta 0 ; REQUIRES_APPROVAL => delta 0 (real F83 decisions)
verdict_inputs: RUNTIME_PROVEN, REAL_TOOL_EXECUTION, VERIFIED, DURABILITY_PROVEN, DENIED_ZERO,
                REQUIRES_APPROVAL_ZERO, ZERO_LLM, INTEGRITY_ALL — all true
```

## §23 Guards — `PROVEN`

`tests/unit/architecture.test.mjs` guard **14as** (12 assertion groups) enforces: consumes only an
`AUTHORIZED` F83 decision; re-verifies F82/F83/F81 integrity via existing authorities (no `createHash`/
`crypto`/`hashContent`); auth→candidate binding; principal-tenant enforcement; exactly one `runAgent`
call (no `runOrchestration`/`ToolExecutor`/2nd runtime); `autonomy:"BOUNDED"` with no loop/retry/replan/
recursion; no gateway/llm/ollama; no `authorizeExecutionCandidate`/`acceptPlanProposal`/
`materializeExecutionCandidate`/`ApprovalStore`/`governPlan`/proof-hash builders; no CRM/ERP/fs/env/route;
reuses `idempotencyKey=authorizationId` + imports from `./agent-runtime.js`; server exposes `agent: agentDeps`;
runtime still exports `runAgent`. Never weakens an existing guard.

## §24 Tests — `TESTED`

- Unit `tests/unit/foundation-84-authorized-execution.test.mjs`: **17/17**, 0 skip (deterministic, in-memory `svc.agent`, §15 A–L + §22 aggregate).
- Integration `tests/integration/foundation-84-authorized-execution.test.mjs`: **4/4**, 0 skip (real F82/F83 authorities; real Ollama chain F74..F83→F84, `backendReachable=true modelAvailable=true`).
- Database `tests/database/foundation-84-durable-authorized-execution.test.mjs`: **2/2**, 0 skip (real Neon restart).
- Guards: architecture **45/45** incl. 14as.

## §25 Regression — `PROVEN`

`tsc -b` exit **0**. Full unit directory `tests/unit/*.test.mjs`: **1448 tests / 1445 pass / 0 fail / 3 skipped**.
F84 integration chain + guards green. The only production change (`server.ts`) is additive: one new
read-only `agent` field on `StartedService` + its return; no existing behavior altered.

## §26 Security / Secret Scan — `PROVEN` / `BLOCKED(git)`

No secrets/credentials/raw keys introduced; test tenants/actors are synthetic (`p84-az-<uuid>`), token
secrets are per-run ephemeral. No network/fs/dynamic-exec/shell door added by the boundary (guard 14as).
**GIT DIFF AUDIT (§19-of-order):** `git` (2.56) is installed but the workspace root is **not** a git
repository (`fatal: not a git repository`) — recorded honestly as `BLOCKED`, not faked. Substituted by a
filesystem change-surface audit; the complete F84 change set is:

```text
NEW  services/api/src/authorized-execution-boundary.ts            (compositor)
MOD  services/api/src/server.ts                                   (+agent field, additive)
NEW  tests/unit/architecture.test.mjs  guard 14as                 (+1 guard)
NEW  tests/unit/foundation-84-authorized-execution.test.mjs
NEW  tests/integration/foundation-84-authorized-execution.test.mjs
NEW  tests/database/foundation-84-durable-authorized-execution.test.mjs
NEW  logs/p84_live_proof.json
NEW  docs/architecture/FOUNDATION-84-REPORT.md
NEW  docs/architecture/kelyos_vnext_foundation_84.json
```

## §27 Invariants — `PROVEN`

```text
NEW_TABLES=0  NEW_STORES=0  NEW_MIGRATIONS=0  NEW_AUTHORITIES=0  NEW_GOVERNORS=0
NEW_PLANNERS=0  NEW_LLM_PATHS=0  NEW_MEMORY_SYSTEMS=0  NEW_GRAPH_SYSTEMS=0
NEW_PERMISSION_SYSTEMS=0  NEW_HASH_AUTHORITIES=0  NEW_EXECUTION_PROOF_SYSTEMS=0  NEW_RUNTIMES=0
```

`EXECUTION_DOORS`: F84 opens **no new** execution door — it is the FIRST authorized *consumer* of the one
existing `runAgent`→`runOrchestration` door. The boundary entry point (`executeAuthorizedExecution`) is
IDENTIFIED, JUSTIFIED, BOUNDED, GUARDED (14as), LIVE-TESTED.

## §28 Limitations

- Full `tests/database/*.test.mjs` batch exceeds a single wall-clock window (many slow Neon tests); the
  F84 durability suite is proven individually (2/2) and the production change is additive, so no broad DB
  regression is expected. Optional: sharded full-DB run on request.
- §19 GIT DIFF AUDIT unavailable at this workspace root (no `.git`); filesystem change-surface audit provided instead.
- Idempotence is reused at the runtime layer (content-addressed `agentRunId` + `idempotencyKey=authorizationId`);
  F84 is deliberately NOT a general idempotence project (§18 of mission).
- Live proof uses read-only L0 tools (`clock.now`,`system.health`) for a safe real execution; the mutation
  path is exercised only as refusals (`DENIED`/`REQUIRES_APPROVAL`) to keep F84 free of business effect.

## §29 Verdict — **VERDICT A**

All VERDICT-A conditions satisfied: the real runtime was used; the F83 authorization is genuinely consumed;
`DENIED` and `REQUIRES_APPROVAL` execute nothing (delta 0, real F83 decisions); `AUTHORIZED` produced exactly
ONE real execution (`tool_executions_delta=2` real tool runs, `agent_run_delta=1`); the result is really
verified (`verified=true`, all 6 checks); the EXISTING `ExecutionProof` was produced; NO concurrent authority,
NO new runtime, NO new LLM path (`llm_calls_delta=0`, `planner_calls_delta=0`); guards pass (14as, 45/45);
tests pass (unit 17/17, integration 4/4, DB 2/2, full unit 0 fail); security clean; limits documented.

## §30 Next Foundation

```text
FOUNDATION-84 = COMPLETE
NEXT = FOUNDATION-85
FOUNDATION-85 = NOT STARTED
STOP = TRUE
```

No autonomy, retry, replanning, self-reflection, multi-agent, new capability/tool, MCP, Figma, GitHub,
CRM, ERP, production, or new business workflow was added. The final demonstrable chain holds:
`PROPOSED ≠ ACCEPTED ≠ EXECUTABLE ≠ AUTHORIZED ≠ EXECUTED ≠ VERIFIED ≠ AUTONOMOUS`. F84 proves only
`AUTHORIZED → ONE REAL GOVERNED EXECUTION → VERIFIED EXECUTION PROOF`. Nothing more.
