# FOUNDATION-81 — Cognitive Plan Proposal Acceptance Boundary

## STATUS
COMPLETE. Verdict **A** (see VERDICT). The frontier `F80 PlanProposal -> F81 validation -> F81 acceptance -> Accepted Cognitive Plan -> STOP` is implemented, guarded, and proven against the REAL governed Ollama model. No execution, no authorization, no LLM call is added by F81. FOUNDATION-82 is NOT started.

## VERDICT
**A — fully delivered from real evidence.** The mandated chain holds; every §19 unit case, the §20/§21 integration chain (real model, 0 skipped), the §23 guard, and the §26 regression are green. Fail-closed behaviour is asserted, never skipped-as-pass.

## MISSION
Single objective (§0): build an explicit, fail-closed, **non-executable** frontier between the FOUNDATION-80 `PlanProposal` and an accepted cognitive plan treated as a structured representation of the reasoning. Doctrine (§1): `PLAN PROPOSAL ≠ ACCEPTED COGNITIVE PLAN ≠ EXECUTABLE PLAN ≠ AUTHORIZATION ≠ EXECUTION`; `LLM ≠ AUTHORITY ≠ GOVERNOR ≠ EXECUTION AUTHORITY`. F81 must directly extend F60/F61/F74/F76/F77/F78/F79/F80 without opening any execution door and without creating F82.

## INSPECT-FIRST
Read-only inspection (§2) established:
- `PlanProposal` (F60, `packages/contracts/src/planner.ts`) carries `proposalId/plannerId/provider/model/modelVersion/contextHash/tenantId/objective(STRING)/steps(PlannerStep[])/uncertainty/missingInfo/status/provenance/proposalHash`. It has **no `objectiveId` field** — objective identity is reached only through the supplied `ReasoningInput`.
- `validatePlanProposal(proposal, availableToolIds, tenantId)` is the sole deterministic gate: structure, non-empty steps (`PLANNER_EMPTY_PLAN`), unknown tool (`PLANNER_UNKNOWN_TOOL`), deps (`PLANNER_UNKNOWN_DEP`/`PLANNER_SELF_DEPENDENCY`), cycle (`PLANNER_CYCLIC_DEPENDENCY`), tenant, provenance, contextHash, hash consistency, status.
- `proposalToPlan()` returns `{ goal: Goal, plan: Plan }`, feeding `runOrchestration`. Confirmed EXECUTION-coupled: `PlanStep.dependsOn` are execution dependencies and `Goal.limits` are `OrchestrationLimits` loop guards. `Plan { planId, goalId, steps }`.
- `ReasoningInput` (F79) carries `reasoningRequest(objectiveId/objectiveHash/requestId)`, `cognitiveContext(contextHash)`, `readiness`. `validateReasoningInput` re-verifies folded id/hash + request readback + context + sub-view tenants + readiness. `reasoningRequestObjectiveStatement(request)` is the deterministic objective STRING.
- F76 acceptance pattern (`admitObjectiveCandidate` -> `acceptedObjectiveForScope`) reused for style only; not bypassed.
- **Conclusion:** no existing type represents "accepted-but-still-non-executable plan". No duplicate found.

## CONTRACT DECISION
§4/§18 decision: **NEW minimal contract `AcceptedCognitivePlan`** is justified. Candidate evaluation — `PlanProposal` = a proposal (not accepted); `Plan`/`Goal`/`PlanStep` = execution-coupled (forbidden as the accepted representation by §18); `ReasoningInput` = planner input; `AgentRun` = execution. None matches. `acceptPlanProposal` reuses ONLY existing authorities (`validatePlanProposal` F60, `validateReasoningInput` F79, `validateCognitiveObjective`+`computeObjectiveHash` F74, `reasoningRequestObjectiveStatement` F78, the ONE `hashContent` F18). Steps reuse the INERT `PlannerStep` (carries `rationale`), never executable `PlanStep`. `proposalToPlan` is never called. New pure module `packages/contracts/src/plan-acceptance.ts` (no import cycle: neither `planner.ts` nor `cognitive.ts` imports the other) + runtime compositor `services/api/src/plan-acceptance-boundary.ts`.

## PLAN PROPOSAL
The input to the boundary is the EXISTING, unmodified F80 `PlanProposal`. F81 does not touch the planner. In the live proof the proposal is the real F80 output bound to the F79 context hash and validated by the reused F60 validator (`proposal_valid=true`).

## ACCEPTANCE BOUNDARY
`acceptPlanProposal(proposal, { expectedTenantId, availableToolIds, objective?, reasoningInput? })` performs a fixed, independently fail-closed order: (1) authoritative tenant required; (2) proposal present + tenant match (`PLAN_TENANT_MISMATCH`); (3) `validatePlanProposal`; (4) recompute `proposalHash` (`PLAN_PROPOSAL_HASH_MISMATCH`) + `proposalId` (`PLAN_PROPOSAL_ID_MISMATCH`); (5) reasoning binding when input supplied; (6) objective binding when objective supplied; (7) build the inert `AcceptedCognitivePlan` with a deterministic `acceptedPlanId`/`acceptedPlanHash` composed only of existing sub-identities. The compositor `acceptPlanFromReasoning` derives the tenant from the authenticated principal, halts on null principal (`AUTH_REQUIRED`) and null proposal (`PLAN_PROPOSAL_ABSENT`), then delegates to the contract gate.

## OBJECTIVE BINDING
§11 — when an accepted `CognitiveObjective` is supplied it is re-validated via `validateCognitiveObjective` and `computeObjectiveHash`; if a reasoning input is also supplied, the objective `objectiveId`/`objectiveHash` MUST match the request's referenced objective or the gate rejects with `PLAN_OBJECTIVE_BINDING_MISMATCH`. No plan is accepted for a different objective. Verified by unit test E (foreign objective -> reject) and the live `f81_objectiveId_match=true`.

## REASONING BINDING
§12 — when a `ReasoningInput` is supplied it is re-validated via `validateReasoningInput`; the proposal's `contextHash` MUST equal the input's context hash (`PLAN_CONTEXT_HASH_MISMATCH`) and the proposal's `objective` MUST equal `reasoningRequestObjectiveStatement(request)` (`PLAN_OBJECTIVE_STATEMENT_MISMATCH`). `PlanProposal(A)` can never become `AcceptedPlan(B)`. Verified by unit tests F/F2 and live `f81_contextHash_match=true, f81_objective_statement=true`. No second context authority is introduced.

## TENANT ISOLATION
§13 — the authoritative tenant comes ONLY from the runtime/principal, never LLM-supplied. Cases: correct tenant ACCEPT; absent/empty authoritative tenant REJECT (`TENANT_INVALID`); forged/foreign proposal tenant REJECT (`PLAN_TENANT_MISMATCH`); foreign objective REJECT (validateCognitiveObjective); foreign reasoning input REJECT (validateReasoningInput). Verified by unit test D (T2/T3/T4), unit A (T1 ACCEPT), integration test F.

## HASH INTEGRITY
§14 — the proposal identity is re-derived deterministically from the canonical content; any tampering of steps/order/params/objective/tenant/provenance flips `computeProposalHash`/`planProposalIdFor` and fails closed. `acceptedPlanHash` = `hashContent(acceptedPlanCore(...))` — folds EXISTING fingerprints only; **no new hash authority**. `computeProposalHash` folds `provenance.createdAt` (clock), so fixtures pin `createdAt` for determinism. Verified by unit tests C/C2/N and integration test T.

## PROVENANCE
§15 — the proposal's `PlannerProvenance` (LLM_PROPOSED lineage) is carried through unchanged into the accepted plan. Provenance is treated as lineage only; it never becomes an authorization. No new provenance taxonomy was invented. Empty plan / stripped source are rejected by the reused F60 validator (`PLANNER_EMPTY_PLAN` / `PLANNER_MISSING_PROVENANCE`). Verified by unit tests G/J.

## FAIL-CLOSED
Every branch returns `{ ok:false, plan:null, errors:[...] }` on rejection — never a fabricated accepted plan. Null proposal and null principal halt at the compositor before the gate. Verified across the §19 matrix and integration tests N/T/F.

## RUNTIME
§17 — the runtime layer is a thin compositor only (`plan-acceptance-boundary.ts`): 0 LLM, 0 execution, 0 tools, 0 business mutation. It imports no gateway/agent-runtime/executor/assembler/hash primitive/store. The heavy lifting stays in the pure contract.

## EXECUTION ABSENCE
§7/§1 — the accepted result shape is exactly `{ ok, plan, errors }` and the plan carries no `agentRunId/run/response/authorization/permission/executionToken/goalId/limits/approval`. Steps stay the inert `PlannerStep` representation (every step has `rationale`). `runAgent`/`runOrchestration`/`ToolExecutor`/`ToolPlane` are never reachable. Verified by unit tests K + L and integration test L; enforced by guard 14ap.

## LLM ABSENCE
§21 — F81 adds no LLM path and reuses the F80 planner. In the live proof: `planner_calls_delta=1` (exactly one governed inference) and `f81_llm_calls_delta=0`. The integration chain asserts F81 acceptance makes zero additional gateway calls.

## PERSISTENCE
§16 — NEW_TABLES / NEW_STORES / NEW_MIGRATIONS = 0. The accepted plan is an in-memory inert value object; nothing is persisted by F81.

## RESTART
§22 — no new durability mechanism is required and none was added. Reconstructability is provided deterministically: the accepted plan can be rebuilt from the SAME proposal + reasoning input + objective, yielding an identical `acceptedPlanId`/`acceptedPlanHash` (time-independent), verified by unit test M.

## TESTS
§19 unit suite `tests/unit/foundation-81-plan-acceptance.test.mjs` — **16 tests, 16 pass, 0 fail, 0 skipped** (A valid accept; B unknown tool; C/C2 tampered hash; D tenant isolation T2/T3/T4; E objective mismatch; F/F2 reasoning binding; G empty plan; H malformed step; I cyclic/unknown dep; J provenance tamper; K no execution/authorization fields; L compositor null guards; M deterministic reconstruction; N step change flips hash).
§20/§21 integration suite `tests/integration/foundation-81-plan-acceptance.test.mjs` — **8 tests, 8 pass, 0 fail, 0 skipped** (deterministic full chain A/L/T/F/N/G + real-Ollama R1/R2).

## LIVE PROOFS
Real governed Ollama (`qwen3:1.7b`, `backendReachable=true, modelAvailable=true`). Captured in `logs/p81_live_proof.txt`:
`F80 LLM_PROPOSAL_ACCEPTED -> proposal_valid=true -> F81 ACCEPTED_PLAN; proposalId/contextHash/objectiveId/objective-statement all match; planner_calls_delta=1; f81_llm_calls_delta=0.` The LLM was NOT mocked for the live proof.

## REGRESSION
§26 (real runs, no SKIP/GATED counted as PASS):
- `tsc -b` exit 0.
- Architecture guards **42/42** (guard 14ap added; no existing guard weakened).
- Full unit suite **1394 tests, 1391 pass, 0 fail, 3 skipped** — the 3 skips are pre-existing `F30/F31` PostgreSQL-connectivity audits honestly labelled `BLOCKED (no authorized DATABASE_URL)`, not silent-green.
- Chain integration (F61/F76/F77/F77-real/F78/F79/F80/F81) **66/66, 0 fail, 0 skipped** against real Ollama.

## ARCHITECTURE GUARDS
§23 — guard **14ap** scans the compositor (`plan-acceptance-boundary.ts`) for absence of agent runtime / tools / gateway / planner-core / `proposalToPlan` / F76 bypass / hash primitive / env / routes, and requires `acceptPlanProposal` + `principal.tenantId`. It scans the contract (`plan-acceptance.ts`) to require reuse of the 5 existing authorities + `hashContent`; forbids `createHash`/`sha256`/`proposalToPlan`; forbids `AcceptedCognitivePlan` being a type alias; forbids `goalId/limits/authorization/permission/executionToken/approval/scopeGrant/grant` in the interface and `AUTHORIZED`. Barrel export presence is enforced. Guards went 41 -> 42.

## SECURITY
§25 — secret scan over all F81-touched files: **0 hits** (AWS/GCP keys, private-key blocks, OpenAI/Slack/GitHub tokens, credential assignments, DB URLs with credentials, JWTs).

## INVARIANTS
§24 — all zero: NEW_LLM_CALLS=0, NEW_PLANNERS=0, NEW_EXECUTION_DOORS=0, NEW_STORES=0, NEW_TABLES=0, NEW_MIGRATIONS=0, NEW_HASH_AUTHORITIES=0, AGENT_RUNS=0, EXECUTIONS=0, CRM/ERP/PRODUCTION_MUTATIONS=0, WEAKENED_GUARDS=0. The F80 planner and F10 `Plan/Goal/PlanStep` are unchanged.

## LIMITATIONS
- The accepted plan is intentionally inert: it certifies STRUCTURAL admissibility only and carries no governance decision. Turning it into an authorized/executable plan is out of scope and must pass the existing GovernanceGate in a later foundation.
- Objective/reasoning binding is only enforced when the caller supplies `objective`/`reasoningInput`; a caller may accept a proposal with no bindings (fields default to null) — this is a deliberate, honest degradation of the pure contract, exercised separately from the full-chain compositor which always supplies both.

## NOT IN SCOPE
- Execution / orchestration / tool invocation.
- Authorization / approval / scope grants / permission model.
- Persistence of accepted plans (no table/store/migration).
- Any second LLM path or new planner.
- FOUNDATION-82 and beyond.

## NEXT FOUNDATION
FOUNDATION-82 is the natural successor (governed authorization / conversion of an accepted cognitive plan toward execution behind the existing GovernanceGate). It is **NOT started** here.

## STOP
FOUNDATION-81 is **COMPLETE** (verdict A). The boundary is proven and stopped at the inert `AcceptedCognitivePlan`. No execution, no authorization, no F82 work performed.
