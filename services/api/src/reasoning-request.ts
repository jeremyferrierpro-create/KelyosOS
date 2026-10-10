// services/api/src/reasoning-request.ts — FOUNDATION-78 COMPOSITOR (2026-10-08)
// A THIN, PURE adapter between an ACCEPTED CognitiveObjective (F74, produced only
// through the F76/F77 acquisition boundary) and the EXISTING cognitive planner
// (F60/F61). It makes ZERO LLM calls (mission §10): F78 only PREPARES the
// reasoning request; the planner remains the single place that reasons with an
// LLM. It imports no gateway, no governor, no agent runtime, opens no execution
// door, grants no authority, and persists nothing. The heavy lifting (validation,
// hashing, fail-closed projection) lives in the PURE @kelyos/contracts boundary.
//
// Doctrine (§2): COGNITIVE OBJECTIVE ≠ REASONING TASK ≠ PLAN ≠ AUTHORIZATION ≠
// EXECUTION. The produced params are DATA the planner already consumes verbatim.

import type { CognitiveObjective, ReasoningRequest } from "@kelyos/contracts";
import {
  toReasoningRequest,
  reasoningRequestObjectiveStatement,
  type ReasoningRequestResult,
} from "@kelyos/contracts";

/** Re-exported so callers can reach the F78 boundary through the API surface too,
 *  without any second implementation (the contract stays the sole authority). */
export { toReasoningRequest, reasoningRequestObjectiveStatement };
export type { ReasoningRequest, ReasoningRequestResult };

/** The subset of `CognitivePlanParams` F78 is responsible for producing. The
 *  caller merges these with the principal / traceId / profile / assembled context
 *  it already owns; the planner then reasons as it always has. */
export interface PlannerReasoningInput {
  /** the deterministic WHAT-to-solve statement derived from the request (§3). */
  objective: string;
  /** the accepted objective threaded through unchanged so the planner's existing
   *  F74 conflict-scope projection applies exactly as before (no reinterpretation). */
  cognitiveObjective: CognitiveObjective;
}

/**
 * Map an ACCEPTED CognitiveObjective into an inert ReasoningRequest (fail-closed).
 * A null/invalid/foreign-tenant/non-accepted objective returns `{ request: null }`
 * with structured errors — it NEVER fabricates a request.
 */
export function buildReasoningRequest(
  objective: unknown,
  opts: Parameters<typeof toReasoningRequest>[1],
): ReasoningRequestResult {
  return toReasoningRequest(objective, opts);
}

/**
 * Compose the planner's reasoning input from a ReasoningRequest. PURE: it performs
 * NO LLM call and NO IO; it only derives the deterministic objective statement and
 * re-attaches the accepted objective the planner already consumes. This is the
 * explicit Objective → Reasoning Request → planner-boundary edge (mission §19).
 */
export function plannerInputFromReasoningRequest(
  request: ReasoningRequest,
  objective: CognitiveObjective,
): PlannerReasoningInput {
  return {
    objective: reasoningRequestObjectiveStatement(request),
    cognitiveObjective: objective,
  };
}
