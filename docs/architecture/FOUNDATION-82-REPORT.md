# FOUNDATION-82 — Cognitive Plan Materialization & Execution Readiness Boundary

## STATUS
COMPLETE. Frontier established and proven: `F81 AcceptedCognitivePlan → F82 materialization / execution-readiness → inert ExecutionCandidate → STOP`. Verdict **A** (RUNTIME + DURABILITY PROVEN). No execution, no AgentRun, no authorization, no FOUNDATION-83.

## VERDICT
**A — RUNTIME + DURABILITY PROVEN.** The materialization gate runs in the live service (real governed Ollama chain reached a READY inert candidate) and reconstructs deterministically with zero stores. EXECUTION is explicitly **NOT PROVEN / NOT IN SCOPE** — materialization never implies execution.

## MISSION
Single mission (§0): establish and prove the boundary between the `AcceptedCognitivePlan` (F81) and KelyOS's existing operational/executable model, **without creating any authorization and without executing anything**. Direct continuation of F74→F75→F76→F77→F78→F79→F80→F81. Doctrine held throughout (§1):
`ACCEPTED COGNITIVE PLAN ≠ EXECUTION CANDIDATE ≠ AUTHORIZED EXECUTION ≠ AGENT RUN ≠ EXECUTION`;
`LLM ≠ AUTHORITY`; `ACCEPTANCE ≠ AUTHORIZATION`; `MATERIALIZATION ≠ AUTHORIZATION`; `READINESS ≠ AUTHORIZATION`.

## INSPECT-FIRST FINDINGS
§2 full inspection before any decision:
- **F81** `AcceptedCognitivePlan` (`packages/contracts/src/plan-acceptance.ts`) — inert, non-executable; exports `computeAcceptedPlanHash` / `deriveAcceptedPlanId`.
- **F10** `Plan {planId, goalId, steps}`, `PlanStep {toolId, dependsOn (execution deps), dataRefs}`, `Goal {limits: OrchestrationLimits}` — **execution-coupled** (`dependsOn` are execution dependencies, `limits` are consumed by `runOrchestration`). Forbidden as the accepted→candidate representation.
- **agent.ts (F58)** `AgentRun` — an **authorized** actor lifecycle (`proposedPlan`/`governedPlan`/`executionProof`/`approvalId`/`verification`). Not usable as an inert candidate. `AgentPlanStepTemplate` — profile template intent, no readiness/status. `AGENT_RISK_BANDS = [L0..L4]` + `riskRank()` + `AgentRiskPolicy` — the **existing** risk taxonomy. `runAgent` = the single write entrypoint.
- **cognitive.ts** `CognitiveCapability {toolId, version, riskClass, capabilities[], deterministic, requiresApproval}` — the **existing** capability model (discovery metadata only).
- Reusable authorities: `validatePlannerStep` (F60), `validateCognitiveObjective`/`computeObjectiveHash` (F74), `validateReasoningInput` (F79), `hashContent` (F18).
- **No existing type** represents an accepted→candidate materialization with a per-step readiness assessment.

## CONTRACT DECISION
**NEW_CONTRACT = 1** — a new type is required and was created: `ExecutionCandidate`. Justification: none of the existing types carries the frontier cleanly without merging responsibilities. `Plan`/`Goal`/`PlanStep` are executable; `AgentRun` is an authorized lifecycle; `AgentPlanStepTemplate` is a profile template with no readiness; `CognitiveCapability` is a reference. Using any of them would merge the accepted-cognitive representation with the executable/authorized model — exactly what the doctrine forbids. The new contract is minimal, inert, non-executable, tenant-bound, and hashable ONLY via the existing authority. It introduces **no store, no permission, no authority, no new table/migration** (§15).

## REUSED CONTRACTS
- F81 accepted-plan integrity: `computeAcceptedPlanHash`, `deriveAcceptedPlanId`.
- F60 step structure: `validatePlannerStep`.
- F74 objective: `validateCognitiveObjective`, `computeObjectiveHash`.
- F79 reasoning input: `validateReasoningInput`.
- F58 risk taxonomy: `AGENT_RISK_BANDS`, `riskRank`.
- F56 capability model: `CognitiveCapability` (aliased as `CapabilityReference`).
- F18 hash: the ONE `hashContent`. **No new hash authority, no new risk taxonomy, no second validator, no second planner, no second LLM path.**

## COGNITIVE → OPERATIONAL BOUNDARY
`packages/contracts/src/plan-materialization.ts` defines the structural join. `ExecutionCandidate` references the operational model by STRING (required tool id, required capability names) and by reused fingerprint (accepted-plan/objective/context hashes) — it never imports the executable `Plan`/`Goal`, never calls `proposalToPlan`, never becomes an `AgentRun`. `MaterializedStep.stepType = "COGNITIVE_PLAN_STEP"` and `representation = "EXECUTION_CANDIDATE"` mark the boundary explicitly.

## MATERIALIZATION
`materializeExecutionCandidate(plan, {expectedTenantId, capabilities, objective?, reasoningInput?})` — deterministic, PURE, zero-LLM, fail-closed, tenant-safe, hash-stable (F82 §6). Two materializations of the same accepted plan yield a byte-identical candidate (proven by unit L + integration D). The candidate folds all existing identities + per-step materialization + readiness + blockers into one `hashContent` fingerprint.

## VALIDATION
§4 boundary checks, in fail-closed order: authoritative tenant present (`TENANT_INVALID`) → input is an accepted plan (`ACCEPTED_PLAN_ABSENT` / `NOT_AN_ACCEPTED_PLAN`) → accepted-plan integrity (`ACCEPTED_PLAN_HASH_MISMATCH` / `ACCEPTED_PLAN_ID_MISMATCH`) → tenant match (`PLAN_TENANT_MISMATCH`) → non-empty steps (`EMPTY_PLAN`) → per-step F60 validation (`STEP_MALFORMED`) + dependency resolution → objective binding (`OBJECTIVE_BINDING_MISMATCH`) → reasoning binding (`CONTEXT_HASH_MISMATCH` / `REQUEST_ID_MISMATCH`) → capability/risk materialization. `ok=true` means ONLY "structurally materialized", never "authorized".

## TENANT ISOLATION
§10: the authoritative tenant comes ONLY from the authenticated principal at the compositor (`principal.tenantId`) and via `expectedTenantId` at the contract. Foreign authoritative tenant → `PLAN_TENANT_MISMATCH`; empty tenant → `TENANT_INVALID`; foreign objective → `OBJECTIVE_BINDING_MISMATCH`; foreign reasoning context → `CONTEXT_HASH_MISMATCH`. Proven by unit F + integration F (fail-closed, no candidate produced).

## HASH INTEGRITY
§11: reuse the ONE `hashContent` and the existing fingerprints (F74/F79/F81). `computeExecutionCandidateHash` folds the candidate core; `deriveExecutionCandidateId` slices that hash. Tampered accepted-plan hash fails closed (unit E, integration T) — no silent repair. Recompute-stability verified in the live proof (`f82_hash_recompute_stable=true`, `f82_id_recompute_stable=true`).

## STEP VALIDATION
§7: each step validated by the F60 `validatePlannerStep` (identity/type/tool/inputs/dependencies/dataRefs). A malformed step fails closed. Dependencies must resolve to step ids inside the plan; a self/unknown dependency → `NOT_READY` + blocker `STEP_DEPENDENCY_UNRESOLVED:<id>`. Proven by unit G.

## CAPABILITY HANDLING
§8: tools/capabilities are verified against the EXISTING capability model supplied by the caller — NEVER dynamically discovered to execute. A tool with no reference → `NOT_READY` + `STEP_CAPABILITY_UNAVAILABLE`; an unresolvable risk/capability → `UNKNOWN` + `STEP_CAPABILITY_UNKNOWN`. **`UNKNOWN` is a first-class value, NEVER promoted to a permission.** Proven by unit H.

## RISK HANDLING
§9: risk uses only `AGENT_RISK_BANDS`/`riskRank`. `riskClass` is preserved (or `null` → UNKNOWN), never converted to a permission. `MATERIALIZATION ≠ APPROVAL`. Mutation/approval-bearing capability → `mutationPotential = MUTATION_BEARING` + informational blocker `MUTATION_AUTHORIZATION_REQUIRED:<id>` (the future authority is named, not granted). Proven by unit I.

## TOOL HANDLING
§8: a tool-bearing step is represented by STRING id (`requiredTool`) + capability names; no tool is imported, invoked, or executed. Proven by unit J and by the zero-execution proof/guard.

## ZERO-LLM PROOF
§14: F82 imports no gateway/provider/LLM SDK and makes no inference call. Guard 14aq forbids `.gateway`/`AIGateway`/`.infer`/`provider`/`ollama`. Live proof: `f82_llm_calls_delta = 0` while the upstream chain consumed exactly `planner_calls_delta = 1` governed inference (§18 distinguishes the LLM-live segment from the F82 structural segment).

## ZERO-EXECUTION PROOF
§13: code-level scan (comments stripped, as the guard does) shows `runAgent`/`runOrchestration`/`ToolExecutor`/`ToolPlane`/`GovernanceGate`/`governPlan`/`ApprovalStore`/`proposalToPlan` hits = **0** in both the contract and compositor. The candidate carries no `goalId`/`limits`/`authorization`/`permission`/`executionToken`/`approval`/`agentRunId` (unit M, integration L, live `f82_no_agentRun=true`, `f82_no_goalId_limits=true`).

## PROOF MATRIX
| Level | Status | Evidence |
|---|---|---|
| CONTRACT-PROVEN | ✅ PROVEN | `tsc -b` exit 0; contract + barrel export; `ExecutionCandidate` inert shape |
| RUNTIME-PROVEN | ✅ PROVEN | compositor + contract exercised in `startService`; unit 15/15, integration 9/9 |
| INTEGRATION-PROVEN | ✅ PROVEN | F74..F82 chain 102/102 (0 skipped) with real Ollama |
| DURABILITY-PROVEN | ✅ PROVEN | deterministic reconstruction (unit K/L, integration D) — no store, no migration |
| EXECUTION-PROVEN | ⛔ **NOT IN SCOPE / NOT PROVEN** | never executed; must never be inferred from materialization (§21) |

## ARCHITECTURE GUARDS
Guard **14aq** added (`tests/unit/architecture.test.mjs`): F82 compositor + contract cannot reach runtime/AgentRun/execution/authorization/ToolExecutor/ToolPlane/Governance/Approval; cannot bypass F76 (`admitObjectiveCandidate`/`acceptedObjectiveForScope`) or F81 (`acceptPlanProposal`); no gateway/LLM; no second hash (`createHash`/`crypto`/`sha256`) or second risk taxonomy; must reuse the existing authorities; `ExecutionCandidate` is never a type alias and carries no execution/authorization field; `AUTHORIZED`/`ALLOWED` never emitted; MUST contain `EXECUTION_CANDIDATE` and delegate via `materializeExecutionCandidate` + `principal.tenantId`. No existing guard weakened (14ap preserved; renamed on collision to `computeExecutionCandidateHash`/`deriveExecutionCandidateId`). Guard total: **43/43**.

## UNIT TESTS
`tests/unit/foundation-82-plan-materialization.test.mjs` — tests **A–O: 15/15 pass, 0 fail, 0 skipped**. Covers §16 mandated cases (valid, non-accepted, invalid objective, invalid reasoning, tampered hash, tenant mismatch, malformed step, unknown capability, mutation-bearing, tool-bearing, deterministic identity, repeat) plus representation-distinctness (M), compositor fail-closed (N), and step-change identity flip (O).

## INTEGRATION TESTS
`tests/integration/foundation-82-plan-materialization.test.mjs` — **9/9 pass, 0 skipped**, run with `--test-concurrency=1` and NO `--env-file` (real Ollama). Full chain F77(real)→F76→F74→F78→F79→F80→F81→F82 with capability references derived from the real operator discovery. Asserts: candidate bound to exact accepted plan; F82 adds ZERO LLM calls; no AgentRun/authorization/execution field; tenant isolation; tamper fail-closed; compositor==contract authority; deterministic reconstruction.

## LIVE PROOF
`logs/p82_live_proof.txt` (real Ollama `qwen3:1.7b` reachable, `model_available=true`): `chain_status="MATERIALIZED_CANDIDATE"`, `f80_status="LLM_PROPOSAL_ACCEPTED"`, `planner_calls_delta=1`, `f81_ok=true`, `f82_ok=true`, `f82_llm_calls_delta=0`, `f82_representation="EXECUTION_CANDIDATE"`, `f82_readiness="READY"`, bindings + recompute stability `true`, `f82_no_agentRun=true`, `f82_no_goalId_limits=true`. The LLM-live proof and the F82 structural proof are explicitly separated (§18).

## DURABILITY
§19: durability = **deterministic reconstruction**, no artificial store. Same accepted plan + same references reconstructs a byte-identical candidate (unit L, integration D). §15: **NEW_TABLES / NEW_STORES / NEW_MIGRATIONS = 0**; no persistence seemed necessary, so none was added.

## REGRESSION
§23 (no SKIP counted as PASS):
- `tsc -b` → exit **0**.
- Architecture guards → **43/43**.
- F74..F82 chain integration → **102/102, 0 fail, 0 skipped** (real Ollama, concurrency 1).
- Full unit suite → **1410 total, 1407 pass, 0 fail, 3 skipped**. The 3 skips are pre-existing F30/F31 PostgreSQL-connectivity (environmental), NOT F82; F82 unit/integration introduced 0 skips.

## SECURITY
§24: secret scan over F82 files → **SECRET_SCAN_HITS = 0**; forbidden-API / execution-door scan (contract + compositor) → **RAW_HASH_HITS = 0** and **code-level EXECUTION_DOOR_HITS = 0** (the only textual matches are comments stating what F82 does NOT call). Tenant isolation + tamper tests green. No secret in logs/fixtures/reports/prompts/tests.

## INVARIANTS
§22 (all zero across proofs): AgentRun created = 0; executions = 0; tool invocations = 0; business mutations = 0; authorizations/grants issued = 0; approvals = 0; new tables/stores/migrations = 0; new hash authorities = 0; new risk taxonomies = 0; LLM calls added by F82 = 0.

## LIMITATIONS
F82 assesses readiness only against caller-supplied capability references; it does not (and must not) resolve missing information via an LLM or perform dynamic discovery-to-execute. Readiness `READY` reflects structural materializability, not runtime feasibility. Live proof depends on a reachable governed Ollama model; when unreachable the live suite skips cleanly (never faked as PASS).

## NOT IN SCOPE
Execution, `runAgent`, `AgentRun`, ToolPlane/ToolExecutor invocation, Governor admission, approvals, autonomy, business mutation, any new HTTP surface, and FOUNDATION-83. **EXECUTION-PROVEN is NOT IN SCOPE and is never inferred from materialization.**

## SUCCESS CRITERIA
§27 (all met): (1) F81 inspected & validated; (2) NEW_CONTRACT explicitly justified; (3) cognitive→operational boundary explicit; (4) deterministic pure fail-closed tenant-safe hash-stable materialization; (5) per-step readiness with UNKNOWN never promoted; (6) reuse of existing hash/risk/capability authorities only; (7) tenant isolation proven; (8) integrity/tamper proven; (9) zero-LLM proven; (10) zero-execution proven; (11) no new store/migration; (12) unit §16 green; (13) integration §17 chain green with real Ollama; (14) durability via reconstruction; (15) guards non-regressive; (16) full regression green (no SKIP=PASS); (17) security scans clean; (18) report + JSON produced; (19) verdict compatible with evidence; STOP held.

## NEXT FOUNDATION
FOUNDATION-83 — **NOT started.** The mission explicitly stops at the inert ExecutionCandidate. Any later execution authority (Governor admission, approval, AgentRun) is a separate, unaddressed frontier.

## STOP
The mission ends exactly here:
`F81 ACCEPTED COGNITIVE PLAN → F82 MATERIALIZATION / EXECUTION READINESS → STOP`.
Materialization ≠ Authorization ≠ AgentRun ≠ Execution. FOUNDATION-82 is COMPLETE with verdict **A**; execution remains NOT PROVEN.
