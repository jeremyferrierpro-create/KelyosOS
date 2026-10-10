// services/api/execution-authorization-boundary — FOUNDATION-83 EXECUTION AUTHORIZATION
// RUNTIME SEAM.
//
// The thin, ZERO-LLM, ZERO-EXECUTION runtime wiring for the F83 contract gate. It proves
// the mandated chain step:
//
//   F82 ExecutionCandidate (inert)
//     -> derive the AUTHORITATIVE tenant + actor from the authenticated principal (§8)
//     -> authorizeExecutionCandidate (the contract gate: reuse the F82 candidate integrity,
//        the F81 accepted-plan integrity, and the EXISTING F58 risk policy / taxonomy)
//     -> inert authorization DECISION (DENIED / REQUIRES_APPROVAL / AUTHORIZED)
//     -> STOP. Authorization is NEVER execution, NEVER an AgentRun, NEVER a tool call.
//
// This module imports NO gateway, NO AIGateway, NO agent runtime, NO tool executor,
// NO tool plane, NO governor/ResourceGovernor, NO approval store, NO plan/Goal builder,
// NO proposal->plan conversion, NO hash primitive, NO store, NO LLM SDK (guard 14ar).

import type {
  AcceptedCognitivePlan,
  AgentRiskPolicy,
  ExecutionAuthorizationResult,
  ExecutionCandidate,
} from "@kelyos/contracts";
import { authorizeExecutionCandidate } from "@kelyos/contracts";
import type { Principal } from "./principal.js";

/** Params for the F83 authorization seam. `candidate` is the EXISTING F82
 *  ExecutionCandidate (or null when F82 halted — then nothing may be authorized).
 *  `policy` is the EXISTING F58 AgentRiskPolicy the caller already holds (the single risk
 *  governance ceiling); F83 does NOT invent a second policy engine (§12/§16). `acceptedPlan`
 *  is the SAME F81 accepted plan the candidate was materialized from, supplied for the
 *  identity binding check (§9); it is only re-validated here, never re-accepted. */
export interface ExecutionAuthorizationParams {
  candidate: ExecutionCandidate | null;
  policy: AgentRiskPolicy;
  acceptedPlan?: AcceptedCognitivePlan | null;
  principal: Principal | null;
}

/**
 * THE F83 RUNTIME BOUNDARY: decide whether an inert F82 ExecutionCandidate may be
 * considered AUTHORIZED for a FUTURE execution runtime. Fail-closed and non-executable.
 * The authoritative tenant/actor come ONLY from the authenticated principal (§8); the
 * candidate / accepted-plan / risk policy are re-validated by the reused contract gate.
 * It NEVER executes, NEVER runs an agent, NEVER calls a tool, NEVER creates an AgentRun.
 * An AUTHORIZED decision triggers NOTHING (AUTHORIZED != EXECUTED).
 */
export function authorizeCandidate(params: ExecutionAuthorizationParams): ExecutionAuthorizationResult {
  // 1. an authenticated principal supplies the authoritative tenant + actor (§8, never LLM).
  if (!params.principal) {
    return { ok: false, authorization: null, errors: ["AUTH_REQUIRED: an authenticated principal is required"] };
  }
  // 2. a halted F82 produced no candidate — nothing may be authorized (fail-closed).
  if (!params.candidate) {
    return { ok: false, authorization: null, errors: ["NO_EXECUTION_CANDIDATE: F82 produced no candidate to authorize"] };
  }
  // 3. delegate the entire fail-closed gate + decision to the contract.
  return authorizeExecutionCandidate(params.candidate, {
    expectedTenantId: params.principal.tenantId,
    actorId: params.principal.actorId,
    policy: params.policy,
    acceptedPlan: params.acceptedPlan ?? null,
  });
}
