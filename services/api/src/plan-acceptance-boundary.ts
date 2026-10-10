// services/api/plan-acceptance-boundary — FOUNDATION-81 COGNITIVE PLAN PROPOSAL
// ACCEPTANCE RUNTIME SEAM.
//
// The thin, zero-LLM, zero-execution runtime wiring for the F81 contract gate. It
// proves the mandated chain step:
//
//   F80 PlanProposal
//     -> derive the AUTHORITATIVE tenant from the authenticated principal (§13)
//     -> acceptPlanProposal (the contract gate: reuse F60 validatePlanProposal,
//        F79 validateReasoningInput, F74 validateCognitiveObjective/computeObjectiveHash)
//     -> inert AcceptedCognitivePlan
//     -> STOP. Acceptance is NEVER authorization, NEVER an AgentRun, NEVER execution.
//
// This module imports NO gateway, NO AIGateway, NO agent runtime, NO tool executor,
// NO context assembler, NO readiness evaluator, NO plan/Goal builder, NO proposal->plan
// conversion, NO hash primitive, NO store, NO LLM SDK (architecture guard 14ap).

import type {
  AcceptedCognitivePlanResult,
  CognitiveObjective,
  PlanProposal,
  ReasoningInput,
} from "@kelyos/contracts";
import { acceptPlanProposal } from "@kelyos/contracts";
import type { Principal } from "./principal.js";

/** Params for the F81 acceptance seam. `proposal` is the EXISTING F80 PlanProposal (or
 *  null when F80 halted — then nothing may be accepted). `objective` and `reasoningInput`
 *  are the SAME accepted F74 objective and F79 READY input the chain was built from; they
 *  are supplied by the caller from existing sources and only re-validated here (§11/§12). */
export interface PlanAcceptanceParams {
  proposal: PlanProposal | null;
  objective: CognitiveObjective;
  reasoningInput: ReasoningInput;
  availableToolIds: ReadonlySet<string>;
  principal: Principal | null;
}

/**
 * THE F81 RUNTIME BOUNDARY: accept an F80 PlanProposal into an inert AcceptedCognitivePlan.
 * Fail-closed and non-executable. The authoritative tenant comes ONLY from the
 * authenticated principal (§13); the proposal/objective/reasoning-input are re-validated
 * and bound by the reused contract gate. It NEVER authorizes, NEVER runs an agent, NEVER
 * executes a tool, NEVER converts the proposal into a `Plan`.
 */
export function acceptPlanFromReasoning(params: PlanAcceptanceParams): AcceptedCognitivePlanResult {
  // 1. an authenticated principal supplies the authoritative tenant (§13, never LLM).
  if (!params.principal) {
    return { ok: false, plan: null, errors: ["AUTH_REQUIRED: an authenticated principal is required"] };
  }
  // 2. a halted F80 produced no proposal — nothing may be accepted (fail-closed).
  if (!params.proposal) {
    return { ok: false, plan: null, errors: ["PLAN_PROPOSAL_ABSENT: F80 produced no plan proposal to accept"] };
  }
  // 3. delegate the entire fail-closed gate + binding to the EXISTING contract authorities.
  return acceptPlanProposal(params.proposal, {
    expectedTenantId: params.principal.tenantId,
    availableToolIds: params.availableToolIds,
    objective: params.objective,
    reasoningInput: params.reasoningInput,
  });
}
