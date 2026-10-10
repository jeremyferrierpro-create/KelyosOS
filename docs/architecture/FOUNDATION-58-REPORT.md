# FOUNDATION-58 — KELYOS AGENT RUNTIME FOUNDATION

> **Verdict: A / COMPLETE.** FOUNDATION-58 builds the missing governed actor
> substrate
> `CognitiveContext → Agent → Plan → Plan Steps → Governed Execution → Observation →
> Verification` **as a COMPOSITOR over the single existing authorities** — not a new
> authority, not a chatbot. It is deterministic, **NO-LLM**, tenant-bound,
> idempotent, evidence-verified, and it adds **no new execution door, store, table,
> migration or event type**. The only honest limit in this environment is that the
> **live-PostgreSQL restart-survival proof is GATED-BLOCKED** (no authorized
> `DATABASE_URL`); it is never faked as PASS.

---

## 1. Objective and the absolute rule

Build the layer the Cognitive Architecture names as gaps **S3 (Agent vocabulary)** and
**S4 (governed actor runtime)**, while obeying §5's fundamental separation:

```text
probabilistic (an LLM may PROPOSE)  vs  deterministic (the RUNTIME decides)
```

Starting from the current code, the work introduced **none** of: `AgentExecutor`,
`AgentGovernor`, `AgentStore`, `AgentApprovalStore`, `AgentEventStore`, a second
orchestration loop, a new permission system, a new identity, or a new execution door
(§10). Every capability is reached through the authorities the verticals already reuse.

## 2. Mapping to the existing authorities (compositor, not replacement)

| Concern | Single reused authority | F58 posture |
|---|---|---|
| Bounded governed loop | FOUNDATION-10 `runOrchestration` | **composed**, never reimplemented |
| Tool discovery | `ToolPlaneOperator.discover()` | reused; never bypasses to registry/executor |
| Context | FOUNDATION-56 `assembleCognitiveContext` | reused; no second context plane |
| Persistence | single tenant-gated `DataStorePort` + `RunRegistry` | AgentRun is a **governed run** (`recordType "agentRun"`) |
| Approval | single `ApprovalStore` | reused for the autonomy gate |
| Plan vocabulary | FOUNDATION-10 `Goal`/`Plan`/`PlanStep` + validators | reused **by type**, never re-declared |
| Identity/tenant | STATE-05 edge + `resolvePrincipal` | tenant/actor derived ONLY from the verified identity |
| Determinism | FOUNDATION-18 `hashContent`, F16 `UNKNOWN`/`isSerializable` | content-addressed ids |

## 3. The Agent model (S3 — additive contract `packages/contracts/src/agent.ts`)

An **Agent = AgentProfile + AgentRun**:

- **AgentProfile** is a **capability CEILING** (`profileId`, `capabilities`,
  `allowedTools`, `allowedScopes`, `riskPolicy {maxRiskClass, requireApprovalAboveRisk}`,
  `autonomy`, `limits`, `planTemplate`). Every set can only **NARROW** what the
  principal + tool plane already permit — it never grants (ADR-COG-005).
- **AgentRun** is the durable, governed record persisted as a **RUN** (the exact
  vertical-as-run pattern of memory/project/document — **no new table, no migration,
  no second store**). It carries `goal`, `proposedPlan`, `governedPlan`, step views,
  the reused `ExecutionProof`, an `AgentVerification`, an explicit
  `terminationReason`, and provenance with **`noLlmUsed: true`**.
- An explicit **state machine** —
  `CREATED → PLANNING → (WAITING_APPROVAL) → EXECUTING → VERIFYING → SUCCEEDED |
  FAILED | BLOCKED | CANCELLED` — is DISTINCT from both the data run lifecycle and the
  F10 `STEP_STATES` machine. `transitionAgentRun` refuses an illegal edge with
  `ILLEGAL_AGENT_TRANSITION` (never a throw, never a silent transition, never
  resurrecting a terminal run).

`agentRunIdFor` is **content-addressed**
(`tenant + profileId + objective + contextHash + idempotencyKey`), so an idempotent
replay resolves to the SAME id. Planner ids (`plannerGoalIdFor` / `plannerPlanIdFor`)
carry **no clock and no randomness**.

## 4. The governed runtime (S4 — `services/api/src/agent-runtime.ts`)

`runAgent` is the single write entrypoint. Its stages:

1. **Identity** — the authenticated principal is the ONLY tenant/actor authority; a
   null principal yields `AUTH_REQUIRED` (fail-closed).
2. **Profile + objective** — fail-closed validation; a malformed profile is never a
   licence to run with defaults.
3. **Real CognitiveContext** — assembled through the reused F56 seam (memory honestly
   `NOT_AVAILABLE` on the volatile backend). The context `assembledAt` is
   caller-stamped-or-null so the hashed `contextHash` stays stable across a replay
   (record timestamps use a separate, never-hashed runtime clock).
4. **Deterministic planner** — `proposePlan` materialises a **PROPOSED** `Goal`+`Plan`
   from the profile template. It is **never executed here**.
5. **Governance** — `governPlan` intersects the profile ceiling with the principal's
   scopes and the plane's real descriptors, clamps the loop budget, and returns every
   offending step (`TOOL_NOT_ALLOWED`, `TOOL_NOT_AVAILABLE`, `RISK_EXCEEDED`,
   `CAPABILITY_EXCEEDED`, `PROFILE_SCOPE_EXCEEDED`, `SCOPE_DENIED`). Any issue BLOCKS
   the whole plan — never partial execution, never a widened grant.
6. **Autonomy + approval gate** — `NONE`/`PROPOSE` halt with `USER_REQUIRED`;
   `APPROVED` (or a step above the risk line) opens a real `ApprovalStore` gate and
   moves to `WAITING_APPROVAL`; `BOUNDED` executes.
7. **Execution** — the SINGLE `runOrchestration` loop is composed with the SAME
   injected authorities; the orchestration tenant is fixed to the verified principal
   (`resolveTenant: () => ctx.tenantId`), never a client value.
8. **Verification** — evidence-based over the reused `ExecutionProof` +
   observation outcome: `proofPresent`, `tenantMatch`, `finalized`, `statusCompleted`,
   `allStepsCompleted`, `contextHashMatch`. A run SUCCEEDS only when **every** check
   holds — never "because the model says it worked".

`approveAgentRun` resumes a `WAITING_APPROVAL` run from its **frozen governed plan**
(the approval authorizes EXACTLY what was proposed — no re-planning, no
re-governance). `getAgentRun` / `cancelAgentRun` are tenant-gated reads / the AUTHORITY
cancel path.

## 5. API surface (minimal, §17)

```text
POST /api/agents/runs                → runAgent
GET  /api/agents/runs/:id            → getAgentRun (tenant-gated)
POST /api/agents/runs/:id/approve    → approveAgentRun (APPROVED / REJECTED)
POST /api/agents/runs/:id/cancel     → cancelAgentRun
```

Every route is edge-authenticated (`authRuntime.edge(..., "agent:run")`, fail-closed),
derives the principal from the verified identity, and passes responses through
`sanitizeForLog`. HTTP map: `SUCCEEDED→200`, `WAITING_APPROVAL→202`, `CANCELLED→200`,
`BLOCKED→409`, `FAILED→422`, `no-run + AUTH_REQUIRED→401`, `no-run→400`. The response
is a conversation-shaped `AgentResponse` envelope with **no chatbot semantics**.

## 6. Tests (§28) — runtime-proven, honestly gated where required

- **Unit contract** (`tests/unit/foundation-58-agent-contract.test.mjs`, C1–C7): state
  machine, guarded transitions, risk bands, fail-closed validators, content-addressed
  ids, response envelope, canonical taxonomy.
- **Integration** (`tests/integration/foundation-58-agent-runtime.test.mjs`, A1–A14)
  over the real HTTP server with the edge ON: happy path, idempotent replay, approval
  flow, autonomy halt, tool/risk/scope governance, ghost tool, authN/authZ fail-closed,
  tenant isolation, declared tenant mismatch, cancel + terminal replay, malformed
  profile, recordType read-back.
- **E2E** (`tests/e2e/foundation-58-agent-pipeline.test.mjs`, E1–E3): memory seam
  honesty, a real multi-step plan **with a data dependency** resolved end-to-end
  (`system.identity → system.echo` via `$steps.step_1.output.tenantId = "tenant-A"`),
  observation ledger + proof + verification, idempotent replay.
- **PG-gated durable** (`tests/database/foundation-58-durable-agent.test.mjs`, D1–D2):
  run → restart → identical durable AgentRun (physical `runs`-row assertion) + tenant
  isolation over PostgreSQL.

**Targeted F58 suite: 24/24 pass.** Guard **14aj** enforces the compositor invariants.

## 7. PostgreSQL — honest, gated (§23)

No authorized `DATABASE_URL` is configured for the vNext plane in this environment. The
durable restart-survival proof therefore **SKIPS with a `BLOCKED` reason** — exactly the
discipline of the F56/F57 durable suites (the skip delta in this run is precisely +2 for
the two new gated checks). The AgentRun **inherits** PostgreSQL durability by
construction (persisted through the single tenant-gated `DataStorePort`), and the code
path is RUNTIME-PROVEN over the in-memory governed store, but the **physical SQL
survival is not claimed as PASS** without a live server. This is the honesty gate, not a
defect.

## 8. Regression (§29/§31)

- `tsc -b` — **EXIT 0**.
- Architecture + foundation guards — **36 / 0-fail** (was 35; added **14aj**).
- Full env-independent suite — **1454 pass / 1 fail / 62 honest SKIP** vs baseline
  **1429 / 1 / 60**: **+25 pass** (24 F58 tests + 1 guard) and **+2 skip** (F58 durable
  D1/D2). The single failure is `boot.test.mjs`, an environmental probe against the live
  local Ollama endpoint; it is unrelated to FOUNDATION-58 (the agent path makes no model
  call and touches no boot/model-loading code).

## 9. §36 final block

```text
FOUNDATION-58

STATUS                   = COMPLETE
VERDICT                  = A / COMPLETE

AUTHORITIES_ADDED        = NONE (a COMPOSITOR of runOrchestration + reused authorities)
NEW_EXECUTION_DOOR       = NONE
NEW_STORE                = NONE (AgentRun is a governed run, recordType 'agentRun')
NEW_MIGRATION            = NONE
NEW_EVENT_TYPES          = 0
NEW_CONTRACTS            = S3 additive agent.ts (no re-declared F10 Goal/Plan/PlanStep, no second hash/validator)

NO_LLM_FIRST             = PROVEN (0 model/gateway/provider calls; provenance.noLlmUsed true)
COMPOSES_RUNORCHESTRATION= PROVEN (guard 14aj: imports + drives the single loop, never redefines it)
AGENT_STATE_MACHINE      = PROVEN (C1/C2 — explicit, guarded, terminals never resurrected)
PLAN_GOVERNANCE          = PROVEN (A5/A6/A7 — proposal never executed; fail-closed BLOCK)
AUTONOMY_GATE            = PROVEN (A3 APPROVED, A4 REJECTED, A8 NONE/PROPOSE USER_REQUIRED)
TOOL_DISCOVERY_REUSE     = PROVEN (Operator.discover; no registry/executor bypass)
IDEMPOTENCE              = PROVEN (A2/E3 content-addressed agentRunId)
AUTHENTICATION           = PROVEN (A9 no bearer -> 401)
AUTHORIZATION            = PROVEN (A9 missing agent:run scope -> 403)
TENANT_ISOLATION         = PROVEN (A10 cross-read 404; A11 declared TENANT_MISMATCH)
EXECUTION + PROOF        = PROVEN (A1 happy path; E2 real multi-step data dependency)
VERIFICATION             = PROVEN (evidence-based 6 checks; A1/E2)
FULL_E2E_PIPELINE        = PROVEN (E1/E2/E3)
MEMORY_SEAM_HONESTY      = PROVEN (E1 NOT_AVAILABLE on volatile backend)

POSTGRES                 = NOT_CONFIGURED (this environment)
AGENT_RUN_DURABILITY_PG  = GATED-BLOCKED (honest SKIP; never faked as PASS)

TSC                      = 0
GUARDS                   = 36 / 0 (added 14aj)
FAILURES                 = 1 (boot.test.mjs environmental Ollama flake; unrelated to F58)
SKIPS                    = 62 (+2 = F58 durable D1/D2 honest BLOCKED)
REGRESSION               = NONE (1454 pass vs baseline 1429; +25 = 24 F58 tests + 1 guard)

MOCK_SCAN                = CLEAN (no mock, no pg-mem, no fixture-bypass, no simulated restart)
FAKE_STATE_SCAN          = CLEAN (no Map presented as durable; seam AVAILABLE only on postgres)
SECRET_SCAN              = CLEAN (sanitizeForLog on every agent response; context deep-scan reused)

CODE_CHANGE              = packages/contracts/src/agent.ts (new) + barrel;
                           services/api/src/agent-runtime.ts (new);
                           services/api/src/server.ts (routes + agentDeps);
                           tests unit/integration/e2e/database + guard 14aj
CODE_CHANGE_RUNTIME      = 1 (net new runtime-proven component: the governed Agent composer)

BLOCKERS                 = live-PostgreSQL restart-survival proof requires an authorized
                           DATABASE_URL (honestly gated; not a defect)
HUMAN_ACTION_REQUIRED    = NONE

NEXT_PHASE               = STOP — do not auto-start F59 / chatbot UI / RAG / LLM planner /
                           multi-agent / embeddings / GraphQL / MCP / Voice / Vision
STOP                     = TRUE
```

## 10. Explicit separation

```text
IMPLEMENTED       contracts/agent.ts (S3 vocabulary); agent-runtime.ts (S4 composer);
                  /api/agents/runs routes (create/read/approve/cancel).
RUNTIME-PROVEN    A1-A14 + E1-E3 over the real HTTP server (edge ON, volatile backend):
                  governed execution, autonomy, approval, governance, idempotence,
                  tenant isolation, authN/Z, verification, evidence-based proof.
DURABLE-PROVEN    (gated) D1/D2 restart-survival over PostgreSQL — WRITTEN and honest
                  BLOCKED (no DATABASE_URL); PASS only when an authorized server is injected.
CONTRACT-ONLY     LLM planner (future consumer of proposePlan, same governance gate); RAG;
                  chatbot UI (explicitly out of scope).
BLOCKED           live-PostgreSQL restart-survival proof (DATABASE_NOT_CONFIGURED).
NOT_IMPLEMENTED   multi-agent orchestration; dynamic/LLM planning; memory consolidation
                  beyond the reused F56 seam.
```

---

**END OF FOUNDATION-58.** STOP (`STOP=TRUE`). No F59 is started; the next domain is
chosen only after observing this result. The single question left for the operator:
**should the durable AgentRun proof be run now against an authorized PostgreSQL
`DATABASE_URL`, or remain gated?**
