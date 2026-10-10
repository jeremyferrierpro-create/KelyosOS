// services/api/plan-materialization-boundary — FOUNDATION-82 COGNITIVE PLAN
// MATERIALIZATION / EXECUTION READINESS RUNTIME SEAM.
//
// The thin, zero-LLM, zero-execution runtime wiring for the F82 contract gate. It proves
// the mandated chain step:
//
//   F81 AcceptedCognitivePlan
//     -> derive the AUTHORITATIVE tenant from the authenticated principal (§10)
//     -> materializeExecutionCandidate (the contract gate: reuse the F81 accepted-plan
//        integrity, the F60 step validator, the F74 objective authority, the F79 reasoning
//        validator, the F58 risk taxonomy, and the EXISTING capability model)
//     -> inert ExecutionCandidate (MATERIALIZED / READY / PARTIAL / NOT_READY)
//     -> STOP. Materialization is NEVER authorization, NEVER an AgentRun, NEVER execution.
//
// This module imports NO gateway, NO AIGateway, NO agent runtime, NO tool executor,
// NO tool plane, NO governor/admission, NO approval store, NO context assembler, NO plan/
// Goal builder, NO proposal->plan conversion, NO hash primitive, NO store, NO LLM SDK
// (architecture guard 14aq).

import type {
  AcceptedCognitivePlan,
  CapabilityReference,
  CognitiveObjective,
  ExecutionCandidateResult,
  ReasoningInput,
} from "@kelyos/contracts";
import { materializeExecutionCandidate } from "@kelyos/contracts";
import type { Principal } from "./principal.js";

/** Params for the F82 materialization seam. `plan` is the EXISTING F81
 *  AcceptedCognitivePlan (or null when F81 halted — then nothing may be materialized).
 *  `capabilities` are the EXISTING F56 capability references the caller already holds —
 *  F82 does NOT dynamically discover a tool in order to execute it (§8). `objective` and
 *  `reasoningInput` are the SAME accepted F74 objective + F79 READY input the chain was
 *  built from; they are supplied by the caller and only re-validated here (§11/§12). */
export interface PlanMaterializationParams {
  plan: AcceptedCognitivePlan | null;
  capabilities: readonly CapabilityReference[];
  objective?: CognitiveObjective | null;
  reasoningInput?: ReasoningInput | null;
  principal: Principal | null;
}

/**
 * THE F82 RUNTIME BOUNDARY: materialize an F81 AcceptedCognitivePlan into an inert
 * ExecutionCandidate with a per-step readiness assessment. Fail-closed and non-executable.
 * The authoritative tenant comes ONLY from the authenticated principal (§10); the accepted
 * plan / objective / reasoning input are re-validated and bound by the reused contract gate.
 * It NEVER authorizes, NEVER runs an agent, NEVER executes a tool, NEVER converts the plan
 * into an operational `Plan`/`Goal`.
 */
export function materializePlanFromAccepted(params: PlanMaterializationParams): ExecutionCandidateResult {
  // 1. an authenticated principal supplies the authoritative tenant (§10, never LLM).
  if (!params.principal) {
    return { ok: false, candidate: null, errors: ["AUTH_REQUIRED: an authenticated principal is required"] };
  }
  // 2. a halted F81 produced no accepted plan — nothing may be materialized (fail-closed).
  if (!params.plan) {
    return { ok: false, candidate: null, errors: ["NO_ACCEPTED_PLAN: F81 produced no accepted cognitive plan to materialize"] };
  }
  // 3. delegate the entire fail-closed gate + capability materialization to the contract.
  return materializeExecutionCandidate(params.plan, {
    expectedTenantId: params.principal.tenantId,
    capabilities: params.capabilities,
    objective: params.objective ?? null,
    reasoningInput: params.reasoningInput ?? null,
  });
}
