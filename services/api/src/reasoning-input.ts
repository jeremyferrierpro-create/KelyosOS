// services/api/src/reasoning-input.ts — FOUNDATION-79 COMPOSITOR (2026-10-08)
// A THIN, PURE adapter between an accepted F78 ReasoningRequest and the COMPLETE,
// validated, readiness-safe ReasoningInput that the EXISTING cognitive planner
// (F60/F61) consumes. It assembles the ReasoningRequest (F78) + the CognitiveContext
// (F56, which already carries the knowledge/memory/graph/resolution/conflict
// evidence + the ONE contextHash) + the F73 readiness, then applies the deterministic
// READY-only gate. It makes ZERO LLM calls (mission §13): F79 only PREPARES the
// reasoning input; the planner remains the single place that reasons with an LLM.
// It imports no gateway, no governor, no agent runtime, opens no execution door,
// grants no authority, and persists nothing. The heavy lifting (validation, hashing,
// fail-closed gating) lives in the PURE @kelyos/contracts boundary.
//
// Doctrine (§2): COGNITIVE OBJECTIVE ≠ REASONING REQUEST ≠ REASONING INPUT ≠ PLAN
// PROPOSAL ≠ PLAN ≠ AUTHORIZATION ≠ EXECUTION. The produced params are DATA the
// planner already consumes verbatim — this module changes NO planner semantics (§15).

import type {
  CognitiveContext,
  CognitiveContextReadiness,
  CognitiveObjective,
  ReasoningInput,
  ReasoningRequest,
} from "@kelyos/contracts";
import {
  buildReasoningInput,
  evaluateCognitiveContextReadiness,
  reasoningRequestObjectiveStatement,
  type ReasoningInputResult,
} from "@kelyos/contracts";
import type { PlannerReasoningInput } from "./reasoning-request.js";

/** Re-exported so callers can reach the F79 boundary through the API surface too,
 *  without any second implementation (the contract stays the sole authority). */
export { buildReasoningInput };
export type { ReasoningInput, ReasoningInputResult };

/**
 * Assemble a readiness-safe ReasoningInput from an accepted ReasoningRequest + a
 * validated CognitiveContext + the accepted objective. The F73 readiness is REUSED
 * from the existing authority: when the caller does not supply one it is derived via
 * the EXISTING pure evaluator `evaluateCognitiveContextReadiness` (never re-implemented
 * here — mission §5). Fail-closed: any absent / invalid / tampered / cross-tenant /
 * non-READY input returns `{ input: null }` with structured errors — it NEVER
 * fabricates an admissible input and NEVER upgrades BLOCKED / INSUFFICIENT to READY.
 */
export function assembleReasoningInput(params: {
  reasoningRequest: ReasoningRequest;
  cognitiveContext: CognitiveContext;
  objective: CognitiveObjective;
  tenantId: string;
  readiness?: CognitiveContextReadiness;
}): ReasoningInputResult {
  const readiness = params.readiness ?? evaluateCognitiveContextReadiness(params.cognitiveContext, params.objective);
  return buildReasoningInput({
    reasoningRequest: params.reasoningRequest,
    cognitiveContext: params.cognitiveContext,
    readiness,
    objective: params.objective,
    tenantId: params.tenantId,
  });
}

/**
 * Compose the planner's reasoning input from an ADMITTED ReasoningInput. PURE: it
 * performs NO LLM call and NO IO; it only derives the deterministic objective
 * statement from the reused ReasoningRequest and re-attaches the accepted objective
 * the planner already consumes. This is the explicit ReasoningRequest → Reasoning
 * Input → planner-boundary edge (mission §15/§18). It does NOT modify the planner:
 * the planner still assembles its own context, evaluates readiness, and produces its
 * OWN PlanProposal — ReasoningInput is never a PlanProposal.
 */
export function plannerInputFromReasoningInput(
  input: ReasoningInput,
  objective: CognitiveObjective,
): PlannerReasoningInput {
  return {
    objective: reasoningRequestObjectiveStatement(input.reasoningRequest),
    cognitiveObjective: objective,
  };
}
