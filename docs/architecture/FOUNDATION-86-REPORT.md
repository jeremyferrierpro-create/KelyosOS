# FOUNDATION-86 — OUTCOME CONSUMPTION & RESULT PROJECTION BOUNDARY — REPORT

## §0 Mission
Establish the smallest governed boundary that lets a higher-level KelyOS component **consume** an
already-closed F85 `ExecutionOutcome` and obtain a **derived projection** of it as a result — WITHOUT
creating a new execution, authorization, objective, planner cycle, LLM call, or autonomous loop.

> Under what conditions may a verified `ExecutionOutcome` be consumed or projected as a result for a
> higher-level KelyOS component without creating a new execution, authorization, objective, planner
> cycle, or autonomous loop?

Chain position (§32): `… F85 OUTCOME → F86 CONSUMPTION / PROJECTION → STOP` (NOT `→ NEW OBJECTIVE`).

## §1 Current state (verified)
F77…F85 are complete boundaries. F85 provides the durable, inert `ExecutionOutcome`
(`VERIFIED_SUCCESS` / `NOT_VERIFIED`), persisted vertical-as-run through the single `runs` table,
reconstructable after restart. F85 doctrine `VERIFIED ≠ AUTONOMOUS` holds; STOP was true.

## §2 F85 boundary (respected, unchanged)
- `packages/contracts/src/execution-outcome.ts` — INERT contract + `validateExecutionOutcome`
  (structural + semantic floor + hash/id reconstruction) + `projectExecutionOutcome`.
- `services/api/src/execution-outcome-boundary.ts` — `closeVerifiedExecutionOutcome` (the producer).
- F86 consumes these; it does NOT modify, re-run, or re-close them.

## §3 Existing authority discovery (§4 classification)
| Responsibility probed | Finding | Class |
|---|---|---|
| Consumption (read + validate an outcome) | `store.findRun` (tenant-gated) + `validateExecutionOutcome` (integrity + semantic floor) | **EXISTS / REUSABLE** |
| Projection to a higher-level consumer (outcome-level) | none — the `???` between F85 outcome and a consumer was unrepresented | **ABSENT** |
| Run→response projection | `AgentResponse` / `buildResponse` (§16, `agent-runtime.ts`) — bound to `AgentRun` status, not the outcome closure | **EXISTS / INSUFFICIENT** |
| AgentRun result representation | `AgentRun.result` / `AgentRunResult` | EXISTS (run-level, not outcome-level) |
| User response from a verified result | `buildResponse(summarize(run))` — run-level projection | EXISTS / INSUFFICIENT for outcome |
| Runtime ↔ presentation / conversation boundary | `buildResponse` / `conversation-continuity.ts` | EXISTS at run level |
| Notification/audit confusable with consumption | `events`/`appendEvent`, `AgentResponse` run-summary | EXISTS — F86 must NOT be this |
| Any consumer of `ExecutionOutcome` | **zero references** outside F85's own two files | **ABSENT** |

## §4 Existing result/response representations
`ExecutionProof` (F74), `AgentVerification` (F58), `AgentRun`/`AgentRunResult` (F56/F58),
`AgentResponse` (§16, response envelope), `ExecutionOutcome` (F85, the closure). None of these is a
governed **consumer** of the F85 outcome; `AgentResponse` projects a *run*, not a *verified closure*,
and reusing it for outcome consumption would conflate run-projection with post-verification
consumption (§15 forbidden conflation set).

## §5 Reuse analysis
The **read authority** and the **integrity authority** already exist and are reused verbatim:
- tenant-scoped read: `DataStorePort.findRun` (the same non-throwing lookup F85/F84 use);
- integrity + semantic floor: `validateExecutionOutcome` (the ONE F85 validator — it reconstructs the
  `outcomeHash`/`outcomeId`, so every identity binding inside the outcome (objective/plan/candidate/
  authorization/proof) is covered transitively by the single hash, no second validator needed).
No second validation, hash, proof, or verification authority is introduced.

## §6 New contract decision — **NEW_CONTRACT = 0**
Per §6 the default is 0. An existing representation (`ExecutionOutcome`) carries the source of truth,
and the consumption/projection responsibility is satisfied by a **services-local boundary** (the
established precedent of F84 `AuthorizedExecutionResult` and F85 `ExecutionClosureResult`). F86 adds
**NO** domain contract to `packages/contracts` and **NO** barrel export. The returned
`ExecutionOutcomeProjection` is a non-persisted, non-hashed, read-only TS view marked
`notASourceOfTruth: true, derived: true`. It is NOT a new source of truth, NOT a new hash/proof/
result authority (§21), and NOT a second runtime.

## §7 Consumption boundary
`consumeVerifiedExecutionOutcome(deps, { outcomeId, principal, traceId })` — reads the durable F85
outcome via `findRun`, requires it to be `representation: "EXECUTION_OUTCOME"`, tenant-matches, and
validates via `validateExecutionOutcome`. Consumption = *read + validate without changing meaning*
(§15). Deps are narrowed to `Pick<AgentRuntimeDeps,"store">` — only the tenant-gated read is reachable
(no `runs`/`events`/`executor`/`gateway`).

## §8 Projection boundary
On a valid, integrity-passing outcome the seam projects a **derived** view: `state`/`verified` are
mirrored VERBATIM, the `integrity` identities (hash/proofRunId/authorizationId/candidateId/
acceptedPlanId/objectiveHash) are carried forward as references (never re-hashed), and `summary` is a
deterministic honest rendering of the closure state — never a fabricated success (§14). Projection
never becomes truth (§16).

## §9 Source of truth
**SOURCE OF TRUTH = the F85 `ExecutionOutcome`** (unique). The F86 projection is subordinate and
derived. Consumption mutates nothing: after all consumption paths (valid + refusals) the durable
outcome reloaded from SQL still validates and reconstructs byte-identically
(`integrity.source_outcome_still_valid = true`). No `ProjectedResult → new truth` chain exists (§16).

## §10 Integrity (fail-closed)
Every consumption re-checks, via the EXISTING authority only: tenant, execution identity, outcome
identity, `outcomeHash` reconstruction, provenance, final state, and verification status (all bound
transitively in the outcome hash). Tampering any of these breaks the reconstruction →
`OUTCOME_INTEGRITY_FAILED`. Live proof: a tampered outcome (changed `objectiveHash`, stale hash) is
refused with `outcomeHash/outcomeId do not reconstruct (tampered)` and **zero** deltas.

## §11 Tenant isolation (§17)
Tenant comes ONLY from the authenticated principal; the read is tenant-scoped (`findRun`).
- same tenant → admitted;
- foreign tenant → `OUTCOME_NOT_FOUND` (the row is invisible across tenants), zero deltas;
- missing principal → `AUTH_REQUIRED`; a stored-tenant mismatch → `TENANT_MISMATCH`.
Verified in unit (`F86-tenant`), integration (test 3), and live Neon (`refusals.foreign_tenant`).

## §12 Semantic floor (§14)
A `NOT_VERIFIED` outcome is consumed honestly as `NOT_VERIFIED`; F86 NEVER upgrades it to
`VERIFIED_SUCCESS` and NEVER invents `completed/verified/success`. Guard 14au asserts the code never
hardcodes `state: "VERIFIED_SUCCESS"` or `verified: true`; the projection mirrors `outcome.state`/
`outcome.verified`. A re-hashed forgery claiming `VERIFIED_SUCCESS` on false evidence is refused by
the F85 validator's semantic floor (unit `F86-floor`).

## §13 Zero execution (§9)
F86 executes nothing and creates nothing. Measured across a real consumption on Neon:
`runs +0, agentRuns +0, outcomes +0, tool_executions +0, llm_calls +0`
(`consumption.measured_delta_across_consume` all zero). Refusals move nothing either. The result DTO
hard-zeros `executionCalls/newAgentRuns/toolExecutions/llmCalls`.

## §14 Zero LLM (§8)
No gateway/LLM/planner/model call is made to read, validate, or project the outcome. Live:
`llm_calls = 0` around consumption and around the fresh-process consumption.

## §15 No authorization (§10)
F86 never produces/decides `AUTHORIZED`; it does not call `authorizeExecutionCandidate` and does not
re-run F83. It only consumes an outcome whose integrity already binds an authorization.

## §16 No objective creation (§11)
Outcome → `CognitiveObjective` / `ObjectiveCandidate` / `ReasoningRequest` / `PlanProposal` /
`ExecutionCandidate` is OUT OF SCOPE and never performed. Guard 14au forbids those symbols in F86.

## §17 No autonomous loop (§12)
No retry / re-plan / delegation / self-heal / cognitive feedback / event append. The path is terminal:
consume → project → return. Guard 14au asserts no `while`/`for(;;)`/`setInterval`/`replan`/`retry`.

## §18 Idempotence (§19)
Consumption is a **pure read**, therefore inherently **idempotent**: double consumption of the same
outcome yields a byte-identical derived projection and writes nothing. No consume-once marker is
invented (that would add state/authority — contrary to §21). Verified in unit (`F86-determinism`),
integration (test 2), and live (`idempotence.same_projection_across_double_consume = true`).

## §19 Durability (§20)
F86 **persists nothing** → `NEW_TABLES/STORES/MIGRATIONS = 0` trivially. The durability requirement is
demonstrated for the consumption path: real execution → F85 outcome → consume → **plane shutdown +
reconnect (fresh process)** → reload the durable outcome from SQL only → consume → **identical
projection** (`durability.fresh_projection_identical = true`) with zero deltas. No new persistence was
needed, so none was added.

## §20 Tests
- **Unit** `tests/unit/foundation-86-outcome-consumption.test.mjs`: **11/11** (valid VERIFIED_SUCCESS
  & NOT_VERIFIED; foreign tenant; tampered outcome; semantic-floor forgery; missing; not-an-outcome;
  auth-missing; determinism/idempotence; source-of-truth mirror; safety aggregate).
- **Integration** `tests/integration/foundation-86-outcome-consumption.test.mjs`: **5/5** (Suite 1
  deterministic chain F81→F86 with zero deltas; Suite 2 REAL governed Ollama `modelAvailable=true`).
- **Durability/DB** `tests/database/foundation-86-durable-outcome-consumption.test.mjs`: **2/2** on
  REAL Neon (D1 fresh-process reconstruction identical projection + zero deltas; D2 foreign refusal).
- **Regression (no prior boundary weakened)**: `tsc -b` exit 0; architecture guards **47/47** (14at
  unchanged, new 14au); F84+F85+F86 unit **92/92**; F84+F85 integration **8/8**; F84+F85 DB **4/4**;
  full unit directory **1478 tests / 0 fail / 3 pre-existing env skips** (never faked as PASS).

## §21 Live proof (§23)
`logs/p86_live_proof.json` — real Neon. `verdict_inputs_all_true = true` (14 inputs). Measured
consumption deltas `{runs:0, agentRuns:0, outcomes:0, toolExec:0, llm:0}`; upstream (F84/F85) deltas
`execution_count +1, tool_executions +2, outcome_run +1, agent_run +0` (execution_count ≠
tool_execution_count preserved). Foreign tenant → `OUTCOME_NOT_FOUND`; tampered outcome →
`OUTCOME_INTEGRITY_FAILED`; fresh-process projection identical.

## §22 Architecture guards (§24)
`14au` added to `tests/unit/architecture.test.mjs` (confirmed `14at` was the last guard; `14au` unused
before). 13 assertion groups forbid: execution calls, LLM/planner/gateway, authorization/objective/
plan/candidate/reasoning creation, re-close/re-proof, second hash/validation authority, source-outcome
mutation, non-principal tenant, semantic-floor upgrade, autonomous loop/cognitive feedback,
persistence (runs.create/updateRun/insertRun/table/store), route/network/env/fs, and prove
`NEW_CONTRACT = 0` (no consumption/projection file in `packages/contracts`, no such barrel export).

## §23 Invariants (§25) — measured before/after
```
NEW_CONTRACTS          0   (services-local seam only; ExecutionOutcome stays the source of truth)
NEW_TABLES             0   NEW_STORES 0   NEW_MIGRATIONS 0   (F86 persists nothing)
NEW_AUTHORITIES        0   NEW_PROOF_AUTHORITIES 0   NEW_HASH_AUTHORITIES 0
NEW_GOVERNORS          0   NEW_PLANNERS 0   NEW_LLM_PATHS 0
NEW_EXECUTION_DOORS    0   NEW_AGENT_RUNTIMES 0   NEW_AGENT_RUNS 0   NEW_TOOL_EXECUTORS 0
NEW_AUTONOMOUS_LOOPS   0   NEW_BUSINESS_CAPABILITIES 0
PROOF_AUTHORITIES      1 -> 1     HASH_AUTHORITIES  1 -> 1     SOURCE_OF_TRUTH  1 -> 1
```

## §24 Limitations
- F86 is a programmatic boundary; it adds **no HTTP route / network surface** (deliberate — a route
  would be a new surface, not required by the mission).
- The derived `summary` is a deterministic honest sentence, not natural-language interpretation; any
  LLM interpretation of a result would be a separate, explicitly governed future boundary (§8).
- Consumption trusts the durability of the F85 vertical-as-run read; it does not re-verify the live
  upstream chain beyond what the outcome hash already binds.

## §25 Git / change-surface audit (§27)
`git rev-parse --show-toplevel` → **exit 128, "not a git repository"**. Per §27 this is recorded
honestly as **`GIT_AUDIT = BLOCKED`** (NOT converted to PASS; no repository created). Filesystem
change-surface substitute (F86 files):
```
services/api/src/outcome-consumption.ts                      (NEW)  F86 consumption/projection seam
services/api/dist/outcome-consumption.js                     (BUILD) compiled artifact
tests/unit/architecture.test.mjs                             (EDIT)  +guard 14au (66 lines)
tests/unit/foundation-86-outcome-consumption.test.mjs        (NEW)  11 tests
tests/integration/foundation-86-outcome-consumption.test.mjs (NEW)  5 tests
tests/database/foundation-86-durable-outcome-consumption.test.mjs (NEW) 2 tests
_scratch_f86_probe.mjs                                       (NEW)  §23 live-proof harness
logs/p86_live_proof.json                                     (NEW)  measured proof
docs/architecture/FOUNDATION-86-REPORT.md                    (NEW)  this report
docs/architecture/kelyos_vnext_foundation_86.json            (NEW)  machine report
```
No prior F85 file (contract/boundary/guard 14at) was modified.

## §26 Verdict — **A**
The F86 boundary is implemented, guarded, and proven end-to-chain on real authorities: a REAL F84
verified execution → F85 outcome → F86 consumption/projection with **zero** execution / run / tool /
LLM deltas, fail-closed tenant + integrity + semantic floor, inherent idempotence, fresh-process
reconstruction, and a single (unchanged) source of truth. All `verdict_inputs` are true; all invariants
hold (`NEW_* = 0`, authorities stay 1). No prior boundary regressed. Verdict A is fully backed.

## §27 Next foundation
`NEXT_FOUNDATION = FOUNDATION-87 (NOT STARTED)`.

## §28 STOP
```
FOUNDATION-86 = COMPLETE
VERDICT       = A
STOP          = TRUE
```
No reflection/implementation of autonomy, self-healing, retry, replanning, recursive agents,
multi-agent delegation, continuous execution, autonomous objectives, self-generated tasks, or
autonomous business actions. F86 closes and exposes the CURRENT workflow result; it does not start the
next one. **STOP.**
