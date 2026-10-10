# FOUNDATION-83 — EXECUTION AUTHORIZATION BOUNDARY

## STATUS
COMPLETE. The deterministic, ZERO-LLM, ZERO-EXECUTION authorization DECISION boundary over the
FOUNDATION-82 inert `ExecutionCandidate` is implemented, guarded, unit-tested (19/19), and proven
end-to-chain against the real governed Ollama planner (integration 9/9, 0 skipped). The mission
STOPS at the authorization decision. Nothing executes; no AgentRun is created; no tool is called.

## VERDICT
**A** — the boundary is CONTRACT-PROVEN, RUNTIME-PROVEN, INTEGRATION-PROVEN and
DURABILITY-PROVEN (deterministic reconstruction, no store). **EXECUTION-PROVEN = NOT IN SCOPE /
NOT PROVEN** — an `AUTHORIZED` decision is never treated as a proof that anything executed.
Per mission §26: an authorization is NEVER declared "proven" merely because a function returns
`AUTHORIZED`; the AUTHORIZED→EXECUTED edge does not exist in this foundation.

## MISSION
Single question (§0): *"Under what conditions may an `ExecutionCandidate` be considered AUTHORIZED
to be submitted to the FUTURE execution runtime?"* Chain:
`F82 ExecutionCandidate → F83 Authorization Decision (DENIED / REQUIRES_APPROVAL / AUTHORIZED) → STOP`.
The mission does NOT execute, does NOT create the execution runtime, does NOT create an AgentRun,
does NOT call a business tool, and STOPS at the decision.

## INSPECT-FIRST
Inspected the existing authorization / governance / approval surface before writing anything:
- `packages/governor/src/governor.ts` → `ResourceGovernor` = the ONLY AI-**resource** admission door
  (GPU / model / VRAM / concurrency; ALLOW/DENY/DEFER/FALLBACK_EXTERNAL). It is **not** plan-execution
  authorization.
- `services/api/src/agent-runtime.ts` → `governPlan` = the closest deterministic governance gate,
  but it is **private** and **execution-coupled**: it needs an `AgentProfile`, a `ToolPlane`
  descriptor map, produces a **clamped `Goal`** and feeds `runOrchestration`. Reusing it would drag
  F83 through the forbidden execution doors (§14).
- `packages/contracts/src/agent.ts` → reusable risk primitives: `AGENT_RISK_BANDS` [L0..L4],
  `riskRank`, `isRiskWithin`, `AgentRiskPolicy`, `validateAgentRiskPolicy`, `AUTONOMY_LEVELS`,
  `AGENT_RUN_STATUSES`.
- `services/api/src/principal.ts` → `Principal {tenantId, actorId, scopes, role, expiresAt}`;
  `authorize()` is a pure single-scope subset check returning `AuthorizationDecision {allowed, reason}`
  (unrelated to execution authorization).
- `packages/contracts/src/plan-materialization.ts` (F82) → the inert `ExecutionCandidate` carries
  `readiness` (READY/PARTIAL/NOT_READY), per-step `materializationStatus`
  (READY/UNKNOWN/NOT_READY), `mutationPotential` (MUTATION_BEARING/READ_ONLY/UNKNOWN), and blockers
  including `MUTATION_AUTHORIZATION_REQUIRED:<stepId>` — an existing approval **SIGNAL**.

## EXISTING AUTHORIZATION AUTHORITY
`EXISTING_AUTHORIZATION_AUTHORITY = NO`. No standalone, reusable plan-execution authorization gate
exists. `governPlan` is private + execution-coupled; `ResourceGovernor` admits AI resources, not
plans; `principal.authorize` is a single-scope subset test. Therefore F83 creates the minimal
decision contract and **reuses** — rather than re-declares — the existing risk taxonomy, candidate
and accepted-plan integrity, the approval SIGNAL, and the one hash authority.

## NEW CONTRACT DECISION
`NEW_CONTRACT = 1` — `ExecutionAuthorization` (an inert decision representation) +
`authorizeExecutionCandidate` (the deterministic gate) + a thin compositor `authorizeCandidate`.
Justified because the closest authority (`governPlan`) cannot be reached without opening execution
doors. The contract adds **NO** new hash, risk, approval, store, or governance authority. The
compositor imports no gateway / agent-runtime / executor / tool-plane / governor / approval / hash /
store — it only derives the trusted tenant/actor from the authenticated principal and delegates.

## ARCHITECTURE
- Contract: `packages/contracts/src/execution-authorization.ts` (leaf module; imports `hashContent`
  (F18), F58 risk primitives, F81 accepted-plan integrity, F82 candidate integrity — no import cycle).
- Barrel: `packages/contracts/src/index.ts` (one added `export * from "./execution-authorization.js"`).
- Compositor: `services/api/src/execution-authorization-boundary.ts` (`authorizeCandidate`).
- Flow: `F82 ExecutionCandidate (+ authenticated Principal + AgentRiskPolicy [+ optional F81
  AcceptedCognitivePlan]) → gate → ExecutionAuthorization decision → STOP`.

## AUTHORIZATION MODEL
`ExecutionAuthorization` fields: `authorizationId`, `version` (`f83.1`), `tenantId`, `decision`,
`reasons[]`, `candidateId`, `candidateHash`, `acceptedPlanId`, `acceptedPlanHash`, `objectiveId|null`,
`objectiveHash|null`, `riskCeiling`, `approvalAboveRisk|null`, `provenance` (clock-free),
`representation` = `EXECUTION_AUTHORIZATION`, `authorizationHash`. It carries **NO** `goalId`,
`limits`, `agentRunId`, `executionResult`, `toolResult`, `executionProof`, `businessMutation`,
`approval`, `permission`, or `run`. The result envelope is `{ ok, authorization|null, errors }`:
`ok=false` ⇒ a security/integrity rejection (no decision); `ok=true` ⇒ a decision was produced.

## READINESS GATE (§7)
The candidate MUST be `readiness === "READY"` and EVERY step MUST be `materializationStatus ===
"READY"` or the decision is `DENIED` (`READINESS_NOT_READY:<r>` / `STEP_NOT_READY:<stepId>:<status>`).
UNKNOWN / PARTIAL / NOT_READY / BLOCKED / INSUFFICIENT are **never promoted** to AUTHORIZED. F83
never repairs F73/F79/F82 — a non-ready candidate stays non-ready and is denied.

## TENANT BOUNDARY (§8)
The authoritative tenant comes ONLY from the authenticated principal (`expectedTenantId`), never from
LLM/user input. Order: empty tenant → `TENANT_INVALID`; empty actor → `ACTOR_INVALID`; candidate
`tenantId` ≠ authoritative → `CANDIDATE_TENANT_MISMATCH` (fail-closed, `ok=false`). Tested: correct,
missing, forged, and cross-tenant (foreign principal) — all fail closed (§21 F/Q, integration F).

## OBJECTIVE BINDING (§9)
When the accepted plan is supplied, the candidate's `objectiveId`/`objectiveHash` MUST equal the
accepted plan's. A divergence is rejected `BINDING_OBJECTIVE_MISMATCH` (fail-closed). Proven by unit
test G (forged objective identity, integrity re-stamped so the gate reaches the binding check).

## PLAN BINDING (§9/§10)
The candidate's `acceptedPlanId`/`acceptedPlanHash` MUST equal the supplied accepted plan (else
`BINDING_PLAN_MISMATCH`); the supplied plan MUST be a real `ACCEPTED_PLAN` (representation + F81
integrity recompute → `BINDING_NOT_AN_ACCEPTED_PLAN` / `BINDING_PLAN_INTEGRITY_MISMATCH`). ONLY the
F82 `ExecutionCandidate` is a valid entry: a raw `PlanProposal` / accepted plan passed as the
candidate is refused `NOT_AN_EXECUTION_CANDIDATE`. A PlanProposal can NEVER be authorized directly
(unit K, integration K; unit J).

## RISK (§12)
Reuses ONLY the existing taxonomy `AGENT_RISK_BANDS` / `riskRank` / `isRiskWithin` / `AgentRiskPolicy`
/ `validateAgentRiskPolicy` (F58) — no second taxonomy, no Governor responsibility move. A step whose
band is unknown → `RISK_UNKNOWN:<stepId>`; a band above the ceiling → `RISK_EXCEEDED:<stepId>:<band>`;
either ⇒ `DENIED`. The policy snapshot (`riskCeiling`, `approvalAboveRisk`) is recorded on the decision.

## APPROVAL (§11/§19)
Reuses the candidate's EXISTING approval SIGNAL (`mutationPotential === MUTATION_BEARING`, blocker
`MUTATION_AUTHORIZATION_REQUIRED:<stepId>`, or risk above `requireApprovalAboveRisk`) → decision
`REQUIRES_APPROVAL` with `APPROVAL_REQUIRED:<stepId>`. **No second ApprovalStore** is created.
`REQUIRES_APPROVAL ≠ AUTHORIZED ≠ EXECUTE` — an approval-required decision is never executed and never
auto-authorized.

## GOVERNOR (§13)
F83 introduces **NO** F83-Governor / AuthorizationGovernor. The existing `ResourceGovernor` (AI-resource
admission) and `governPlan` (execution-coupled) are NOT invoked. The only new logic is a thin, pure
policy decision gate + compositor — the smallest surface that answers §0 without touching any
governance authority.

## DETERMINISM (§17)
The gate is a pure function with a **clock-free** provenance, so identical inputs reconstruct an
identical `authorizationId` + `authorizationHash`. Proven: idempotence (unit M), JSON round-trip
"restart" reconstruction yields the identical decision + identity (unit N, integration R), and live
proof `idStable=true`, `hashRecomputeStable=true`, `restartSameDecision=true`. No store is added just
to demonstrate determinism (§22).

## TAMPER RESISTANCE (§18)
Fail-closed against: tampered `candidateHash` (`CANDIDATE_HASH_MISMATCH`), tampered `candidateId`
(`CANDIDATE_ID_MISMATCH`), forged accepted-plan identity (`BINDING_PLAN_INTEGRITY_MISMATCH`), broken
objective/plan binding, foreign/forged tenant, and a non-candidate input. The gate REFUSES to decide
(`ok=false`, `authorization=null`) rather than silently recompute or fabricate. Proven unit I/J/G/H/K
and integration I.

## ZERO LLM (§15)
F83 calls no LLM/gateway/provider and references no model endpoint. Compositor + contract import no
gateway/AIGateway/provider/OllamaProvider. Live proof: `planner_calls_delta=1` (the F80 planner only),
`f83_llm_calls_delta=0`. Proven in the integration chain (test A, R1) and enforced by guard 14ar.

## ZERO EXECUTION (§14)
F83 never calls `runAgent`/`runOrchestration`/`runCognitiveAgent`, a `ToolExecutor`/`ToolPlane`, or any
business mutation; it creates no `AgentRun`, no `Goal`, no orchestration `limits`. Even an AUTHORIZED
decision triggers NOTHING. Decision keys are exactly `{authorization, errors, ok}` (integration O); no
execution field escapes; no `EXECUTED`/`COMPLETED`/`SUCCESS` status exists.

## SECURITY (§24)
Code-level scans on the two F83 files: SECRET=0, RAW_HASH=0 (uses `hashContent`, never `createHash`/
`node:crypto`), NETWORK/HTTP=0 (no env/DB/fetch/createServer/route). EXECUTION-DOOR and LLM tokens
appear ONLY in doc comments and are 0 in code (comment-strip). No new public HTTP surface. Guard 14ar
strips comments and enforces all of the above.

## TEST MATRIX (§21)
Unit (`tests/unit/foundation-83-execution-authorization.test.mjs`, 19/19, 0 skipped): A AUTHORIZED,
B non-candidate reject, C NOT_READY→DENIED, D no candidate/no principal, E UNKNOWN→DENIED,
F foreign tenant, G objective-binding mismatch, H plan-binding mismatch, I tampered hash,
J raw proposal as plan refused, K proposal-as-candidate refused, L mutation→REQUIRES_APPROVAL,
L2 risk-exceeded→DENIED, M idempotence, N restart determinism, O AUTHORIZED inert (no exec fields),
P pure/no-LLM, Q foreign principal at compositor, R distinct representation + decision set.
Integration (`tests/integration/foundation-83-execution-authorization.test.mjs`, 9/9, 0 skipped,
real Ollama): A (chain + ZERO extra LLM), O (inert), F (tenant), I (tamper), D (null), K (proposal),
G (delegation + deterministic identity), R (durability), R1 (real governed planner → F83).

## LIVE PROOFS
`logs/p83_live_proof.json` (real qwen3:1.7b): `backendReachable=true`, `modelAvailable=true`,
chain `planner_ok/accepted_ok/materialized_ok` = true, candidate `readiness=READY`, decision
`AUTHORIZED`, reasons `[]`, `representation=EXECUTION_AUTHORIZATION`,
`authorizationId=execution_authorization_6e9d6d9e075cbc09a4555149`, `planner_calls_delta=1`,
`f83_llm_calls_delta=0`, determinism all true, `has_agentRun_or_execution_field=false`. A skip is
never counted as PASS; here the model was reachable so the live proof is genuine.

## DURABILITY (§22)
No new table / store / migration. Durability is **deterministic reconstruction**: the same candidate +
principal + policy reproduces a byte-identical decision after a "restart" (JSON round-trip), so an
authorization state is re-derivable without persistence. Proven unit N, integration R, live proof.

## REGRESSION (§23)
`tsc -b` exit 0. Architecture guards 44/44 (added 14ar, 0 weakened). F74..F83 integration chain
111/111, 0 skipped (real Ollama). Full unit suite 1430 total / 1427 pass / 0 fail / 3 skipped (the 3
skips are pre-existing F30/F31 PostgreSQL-env skips; F83 introduced 0 skips). Security scans green
(see SECURITY).

## ARCHITECTURE GUARDS (§20)
Guard **14ar** (renamed to avoid collision; no existing guard weakened) enforces: compositor delegates
to `authorizeExecutionCandidate` + derives `principal.tenantId`/`principal.actorId`; imports no
execution/governance/approval/LLM/hash surface; no F81/F82 bypass (`acceptPlanProposal`/
`materializeExecutionCandidate`), no `proposalToPlan`; reuses the F58 risk primitives + F81/F82
integrity + `hashContent` (never re-declares a risk taxonomy or crypto); emits only
DENIED/REQUIRES_APPROVAL/AUTHORIZED and never EXECUTED/COMPLETED/SUCCESS; `ExecutionAuthorization` is
never a type alias and carries no execution fields; the barrel exports `execution-authorization.js`.

## INVARIANTS (§23) — all target 0
AGENT_RUNS=0 · EXECUTIONS=0 · TOOL_INVOCATIONS=0 · BUSINESS_MUTATIONS=0 · AUTHORIZATIONS_EXECUTED=0 ·
APPROVALS_STORED=0 · NEW_LLM_CALLS_BY_F83=0 · NEW_STORES=0 · NEW_TABLES=0 · NEW_MIGRATIONS=0 ·
NEW_PLANNERS=0 · NEW_MEMORY_TYPES=0 · NEW_GRAPH_TYPES=0 · NEW_PERMISSION_TYPES=0 ·
NEW_HASH_AUTHORITIES=0 · NEW_RISK_TAXONOMIES=0 · NEW_GOVERNORS=0 · WEAKENED_GUARDS=0.
NEW_AUTHORITIES=1 — declared, justified (EXISTING_AUTHORIZATION_AUTHORITY=NO) and guarded (14ar): the
`ExecutionAuthorization` decision representation.

## LIMITATIONS
- Authorization is assessed only against the caller-supplied `AgentRiskPolicy` + candidate + optional
  accepted plan; it does not re-plan, re-materialize, or resolve missing information.
- Accepted-plan / objective binding is enforced only when the accepted plan is supplied (the contract
  keeps the candidate integrity recompute as the always-on floor).
- `AUTHORIZED` means ONLY "governed to be submittable to a FUTURE runtime" — feasibility of that future
  runtime is out of scope and unproven here.
- Live proof depends on a reachable governed Ollama model; when unreachable the live suite skips
  cleanly and is never presented as a PASS.

## NOT IN SCOPE
Execution, `runAgent`, `AgentRun`, `ToolPlane`/`ToolExecutor` invocation, Governor admission,
ApprovalStore, autonomy, business mutation, new HTTP surface, new stores/tables/migrations, and
FOUNDATION-84.

## NEXT FOUNDATION
`NEXT = FOUNDATION-84` — **NOT started**. The invariant `AUTHORIZED ≠ EXECUTED` is absolute; any future
foundation that turns an AUTHORIZED decision into execution must establish its OWN governed execution
boundary and must not assume F83 has executed anything.

## STOP
STOP = TRUE. The mission ends at the authorization decision.
`VERDICT = A` · `NEXT_FOUNDATION = FOUNDATION-84 (not started)` · `STOP = TRUE`.
Absolute invariant preserved: **AUTHORIZED ≠ EXECUTED**.
