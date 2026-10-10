// services/api/reasoning-input-planner — FOUNDATION-80 COGNITIVE REASONING
// PLANNER BOUNDARY (the F79 -> F60/F61 seam).
//
// Mission: prove that a validated, READY ReasoningInput produced by FOUNDATION-79
// can feed the EXISTING cognitive planner and yield a contextualized PlanProposal
// — WITHOUT a new planner, a new authority, a new execution door, or a new
// acceptance mechanism. This module is a THIN, NON-AUTHORITATIVE compositor:
//
//   ReasoningInput (F79, READY)
//     -> integrity + readiness + tenant + objective gate (reuse F73/F74/F78/F79 validators)
//     -> pre-assembled evidence bundle (NO re-assembly, NO re-retrieval, NO re-eval)
//     -> proposeCognitivePlan (the SINGLE existing planner core: same prompt builder,
//        same AIGateway frontier, same deterministic validatePlanProposal)
//     -> validated PlanProposal
//     -> STOP. It NEVER calls runAgent, NEVER executes a tool, NEVER authorizes.
//
// Doctrine (F80 §1): ReasoningInput != PlanProposal != Accepted Plan != Authorization
// != Execution; LLM != Authority; Planner != Governor. The output is the EXISTING
// F60 PlanProposal contract — a PROPOSITION, never accepted/authorized/executed.
//
// This module imports NO gateway, NO agent runtime, NO context assembler, NO
// readiness evaluator, NO hash primitive, NO store, NO LLM SDK. Every authority it
// touches is reached through a pre-existing function (architecture guard 14ao).

import type {
  AgentProfile,
  CognitiveObjective,
  PlanProposal,
  PlannerStatus,
  ReasoningInput,
  ReasoningInputStatus,
} from "@kelyos/contracts";
import {
  computeObjectiveHash,
  reasoningRequestObjectiveStatement,
  validateCognitiveObjective,
  validateReasoningInput,
} from "@kelyos/contracts";
import type { Principal } from "./principal.js";
import {
  proposeCognitivePlan,
  type CognitivePlannerDeps,
  type CognitivePlanParams,
  type PlannerAssembledEvidence,
} from "./cognitive-planner.js";

/** Params for the F80 boundary. `objective` is the SAME accepted CognitiveObjective
 *  (F74) that the F78/F79 chain was built from — supplied by the caller from the
 *  existing durable/existing source, NEVER invented here. F80 only re-validates it
 *  against the ReasoningInput (§6/§7). */
export interface ReasoningPlanParams {
  reasoningInput: ReasoningInput;
  objective: CognitiveObjective;
  principal: Principal | null;
  traceId: string;
  profile: AgentProfile;
  modelId?: string;
  /** FOUNDATION-113: optional governed-inference timeout override (ms), threaded
   *  to the shared planner core exactly like modelId. Absent => planner default
   *  (60_000). Bounds are enforced by validateAIRequest at the gateway. */
  timeoutMs?: number;
  idempotencyKey?: string;
}

/** The honest boundary outcome. `status` reuses the EXISTING vocabularies — the F79
 *  ReasoningInputStatus for a pre-planner halt and the F60 PlannerStatus for a
 *  planner outcome (no new status enum, no new contract). `proposal` is the EXISTING
 *  PlanProposal or null; a null proposal always means the planner was refused or the
 *  governed LLM path failed — never a fabricated fallback (F80 §13). */
export interface ReasoningPlanResult {
  readonly ok: boolean;
  readonly status: ReasoningInputStatus | PlannerStatus;
  readonly proposal: PlanProposal | null;
  readonly contextHash: string;
  readonly errors: readonly string[];
}

/**
 * THE F80 BOUNDARY: gate a READY ReasoningInput and feed the EXISTING planner core,
 * stopping at the validated PlanProposal. Fail-closed, in this exact order (F80 §5/
 * §6/§7):
 *   1. an authenticated principal supplies the authoritative tenant (§7 — never an
 *      LLM-controlled tenant);
 *   2. ReasoningInput integrity via validateReasoningInput (reuse F73/F74/F78/F79 —
 *      catches tampered/sub-hashed/foreign input) BEFORE the planner is called;
 *   3. READINESS gate — ONLY a READY input reaches the planner; BLOCKED_CONFLICT /
 *      INSUFFICIENT_EVIDENCE halt WITHOUT calling the planner/LLM and are NEVER
 *      upgraded (§5);
 *   4. objective <-> input fidelity via the F74 validator + computeObjectiveHash (no
 *      rebuild, no second validator);
 *   5. hand the PRE-ASSEMBLED evidence (context views + the F73 readiness, reused
 *      VERBATIM) to the SINGLE existing planner core; raw knowledge retrieval is
 *      transient (F64) and intentionally NOT carried by the inert input, so the
 *      boundary forwards only the context's own hashed views (§4 — no re-retrieval).
 * On success it returns the validated PlanProposal and STOPS. It never converts the
 * proposal into a plan, never calls runAgent, never executes (§15).
 */
export async function planFromReasoningInput(
  deps: CognitivePlannerDeps,
  params: ReasoningPlanParams,
): Promise<ReasoningPlanResult> {
  const halted = (
    status: ReasoningInputStatus | PlannerStatus,
    errors: readonly string[],
    contextHash = "",
  ): ReasoningPlanResult => ({ ok: false, status, proposal: null, contextHash, errors });

  const { reasoningInput, objective, principal, traceId, profile } = params;

  // 1. authoritative tenant comes ONLY from the authenticated principal (§7).
  if (!principal) return halted("REJECTED", ["AUTH_REQUIRED: an authenticated principal is required"]);
  const tenant = principal.tenantId;

  // 2. ReasoningInput integrity — reuse the F79 validator (no new validator §6).
  const v = validateReasoningInput(reasoningInput, tenant);
  if (!v.ok) return halted("REJECTED", v.errors); // tampered / foreign / invalid => planner NOT called

  // 3. READINESS gate — deterministic, never-upgrading (§5).
  if (v.state !== "READY") {
    const status: ReasoningInputStatus =
      v.state === "BLOCKED_CONFLICT"
        ? "BLOCKED_CONFLICT"
        : v.state === "INSUFFICIENT_EVIDENCE"
          ? "INSUFFICIENT_EVIDENCE"
          : "REJECTED";
    return halted(status, [`READINESS_NOT_READY: reasoning input state "${String(v.state)}" is not admissible to the planner`], reasoningInput.cognitiveContext?.contextHash ?? "");
  }

  // 4. objective <-> input fidelity — reuse the F74 validator + the ONE hash (§6/§7).
  const objV = validateCognitiveObjective(objective, tenant);
  if (!objV.ok) return halted("REJECTED", objV.errors);
  const req = reasoningInput.reasoningRequest;
  if (req.objectiveId !== objective.objectiveId) {
    return halted("REJECTED", ["OBJECTIVE_MISMATCH: the accepted objective is not the one the reasoning input references"], reasoningInput.cognitiveContext.contextHash);
  }
  if (req.objectiveHash !== computeObjectiveHash(objective)) {
    return halted("REJECTED", ["OBJECTIVE_HASH_MISMATCH: the objective fingerprint does not match the reasoning input"], reasoningInput.cognitiveContext.contextHash);
  }

  // 5. Feed the EXISTING planner core with the PRE-ASSEMBLED evidence (no re-assembly,
  //    no re-retrieval, no re-evaluation of readiness — the F73 readiness is reused
  //    VERBATIM from the input). Raw knowledge RetrievalResults are transient (F64)
  //    and are NOT carried by the inert ReasoningInput; forwarding only the context's
  //    own views keeps F80 from becoming a second retrieval path (§4).
  const ctx = reasoningInput.cognitiveContext;
  const assembled: PlannerAssembledEvidence = {
    context: ctx,
    knowledgeEvidence: [],
    memoryEvidence: ctx.memory?.records ?? [],
    graphEvidence: ctx.graph ?? null,
    resolutionEvidence: ctx.resolution ?? null,
    conflictEvidence: ctx.conflicts ?? null,
    readiness: reasoningInput.readiness,
  };

  const plannerParams: CognitivePlanParams = {
    principal,
    traceId,
    profile,
    objective: reasoningRequestObjectiveStatement(req),
    cognitiveObjective: objective,
    ...(params.modelId ? { modelId: params.modelId } : {}),
    ...(params.timeoutMs ? { timeoutMs: params.timeoutMs } : {}),
    ...(params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : {}),
  };

  const res = await proposeCognitivePlan(deps, plannerParams, assembled);
  if (!res.ok || !res.proposal) {
    return halted(res.status, res.error ? [res.error] : [res.status], res.contextHash);
  }

  // SUCCESS — STOP at the validated PlanProposal. No plan conversion, no runAgent,
  // no execution, no authorization (F80 §10/§15). The proposal is a PROPOSITION.
  return { ok: true, status: "LLM_PROPOSAL_ACCEPTED", proposal: res.proposal, contextHash: res.contextHash, errors: [] };
}
