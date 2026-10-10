// @kelyos/contracts/plan-acceptance — FOUNDATION-81 COGNITIVE PLAN PROPOSAL
// ACCEPTANCE BOUNDARY.
//
// The fail-closed, NON-EXECUTABLE frontier between the FOUNDATION-80 `PlanProposal`
// and an ACCEPTED COGNITIVE PLAN: a structured, inert representation that the
// reasoning produced a structurally-admissible plan — WITHOUT any authorization,
// permission, grant, approval, or execution.
//
// Doctrine (F81 §1):
//   PlanProposal != Accepted Cognitive Plan != Executable Plan != Authorization != Execution
//   LLM != Authority.  Acceptance != Authorization (acceptance certifies STRUCTURAL
//   admissibility ONLY; governance authorization remains a strictly later concern).
//
// The accepted representation deliberately does NOT reuse the F10 `Plan`/`Goal`
// (those are EXECUTION-coupled: `PlanStep.dependsOn` are execution dependencies and
// `Goal.limits` are orchestration loop guards consumed by `runOrchestration`). F81
// reuses the INERT F60 `PlannerStep` shape only. `proposalToPlan` is NEVER called.
//
// PURE: no IO, no clock, no network, no model, no provider, no agent runtime. Every
// authority is REUSED — `validatePlanProposal` (F60), `validateReasoningInput` (F79),
// `validateCognitiveObjective` + `computeObjectiveHash` (F74),
// `reasoningRequestObjectiveStatement` (F78), and the ONE `hashContent` (F18). No new
// hash authority, no new validator, no second planner, no second LLM path.

import { hashContent } from "./context.js";
import type { CognitiveObjective, ReasoningInput } from "./cognitive.js";
import {
  computeObjectiveHash,
  reasoningRequestObjectiveStatement,
  validateCognitiveObjective,
  validateReasoningInput,
} from "./cognitive.js";
import type { PlannerProvenance, PlannerStep, PlanProposal } from "./planner.js";
import { computeProposalHash, planProposalIdFor, validatePlanProposal } from "./planner.js";

/** The accepted-plan contract version (stamped for forward compatibility). */
export const ACCEPTED_PLAN_VERSION = "f81.1" as const;

/**
 * The single, inert representation of an accepted cognitive plan. It is NOT an
 * `AUTHORIZED` state and NEVER carries a `goalId`, `limits`, permission, scope
 * grant, execution token, approval, or authorization field. It links a validated
 * `PlanProposal` to its accepted objective + reasoning identity using ONLY the
 * existing fingerprints.
 */
export interface AcceptedCognitivePlan {
  /** content-bound id `accepted_plan_<hashContent(core)>` (deterministic, no clock). */
  acceptedPlanId: string;
  version: string;
  /** the authoritative tenant (never LLM-supplied). */
  tenantId: string;
  /** the F60 proposal identity — the plan is accepted AS this exact proposal. */
  proposalId: string;
  proposalHash: string;
  /** the validated reasoning context hash the proposal was built against. */
  contextHash: string;
  /** the F74 accepted objective identity (binding §11); null when none was supplied. */
  objectiveId: string | null;
  objectiveHash: string | null;
  /** the F79 reasoning input identity (binding §12); null when none was supplied. */
  reasoningInputId: string | null;
  /** the F78 reasoning request identity (binding §12); null when none was supplied. */
  requestId: string | null;
  /** the objective statement the accepted plan realizes (from the proposal). */
  objective: string;
  /** INERT structural steps — the F60 PlannerStep representation, NOT executable PlanStep. */
  steps: readonly PlannerStep[];
  /** proposal-reported uncertainty (0..1) or null => UNKNOWN. */
  uncertainty: number | null;
  /** proposal-reported missing information. */
  missingInfo: readonly string[];
  /** the proposal's provenance, carried through (LLM_PROPOSED lineage; never a grant). */
  provenance: PlannerProvenance;
  /** a structural marker: the reasoning admitted this plan as a representation. It is
   *  NOT an authorization; governance authorization is a strictly later concern (§7). */
  representation: "ACCEPTED_PLAN";
  /** composed from EXISTING fingerprints only (representation integrity, no new authority). */
  acceptedPlanHash: string;
}

/** Fail-closed acceptance outcome. `plan` is null on any rejection — never a
 *  fabricated accepted plan. `ok` means ONLY "structurally admissible", NEVER
 *  "authorized" or "executed". */
export interface AcceptedCognitivePlanResult {
  readonly ok: boolean;
  readonly plan: AcceptedCognitivePlan | null;
  readonly errors: readonly string[];
}

/** The canonical accepted-plan core (excludes the derived id + hash). */
function acceptedPlanCore(p: Omit<AcceptedCognitivePlan, "acceptedPlanId" | "acceptedPlanHash">): unknown {
  return {
    version: p.version,
    tenantId: p.tenantId,
    proposalId: p.proposalId,
    proposalHash: p.proposalHash,
    contextHash: p.contextHash,
    objectiveId: p.objectiveId,
    objectiveHash: p.objectiveHash,
    reasoningInputId: p.reasoningInputId,
    requestId: p.requestId,
    objective: p.objective,
    steps: p.steps.map((s) => ({
      stepId: s.stepId,
      toolId: s.toolId,
      input: s.input,
      dependsOn: s.dependsOn,
      dataRefs: s.dataRefs,
      rationale: s.rationale,
    })),
    provenance: p.provenance,
    representation: p.representation,
  };
}

/** The ONE accepted-plan fingerprint (reuses hashContent; never a second authority). */
export function computeAcceptedPlanHash(p: Omit<AcceptedCognitivePlan, "acceptedPlanId" | "acceptedPlanHash">): string {
  return hashContent(acceptedPlanCore(p));
}

/** Deterministic, content-bound accepted-plan id. Pure, time-independent. */
export function deriveAcceptedPlanId(p: Omit<AcceptedCognitivePlan, "acceptedPlanId" | "acceptedPlanHash">): string {
  return `accepted_plan_${computeAcceptedPlanHash(p).slice(0, 24)}`;
}

function isNonEmpty(s: unknown): s is string {
  return typeof s === "string" && s.trim().length > 0;
}

/**
 * THE F81 ACCEPTANCE GATE (§6): validate + bind an F80 `PlanProposal` into an inert
 * `AcceptedCognitivePlan`. Deterministic, fail-closed, tenant-safe, provenance-safe,
 * non-executable. It performs the following, in order, each independently fail-closed:
 *   1. an authoritative runtime tenant is required (§13);
 *   2. the proposal's own tenant must equal the authoritative tenant (§13 T2/T3/T4);
 *   3. `validatePlanProposal` (F60) — structure, non-empty steps (EMPTY_PLAN => reject),
 *      known tools only, acyclic dependencies, provenance, contextHash, hash (§9/§10);
 *   4. proposal integrity — recompute `proposalHash` + `proposalId` from the canonical
 *      fields; a tampered proposal fails closed (§14);
 *   5. REASONING BINDING (§12) when a `ReasoningInput` is supplied — reuse
 *      `validateReasoningInput` (F79) and require the proposal to be bound to that
 *      validated context (same `contextHash`) AND to realize the request's exact
 *      objective statement. PlanProposal(A) may NEVER become AcceptedPlan(B);
 *   6. OBJECTIVE BINDING (§11) when an accepted `CognitiveObjective` is supplied — reuse
 *      `validateCognitiveObjective` (F74) and require it to match the reasoning input's
 *      referenced objective identity + hash. A plan may never be accepted for a
 *      different objective;
 *   7. produce the accepted plan with a deterministic fingerprint composed ONLY of the
 *      existing sub-identities.
 *
 * It does NOT authorize, create an AgentRun, call a tool executor / tool plane, invoke
 * `runAgent`/`runOrchestration`, convert the proposal to a `Plan`, mutate any business
 * domain, touch Git/filesystem, or make any LLM call. Acceptance != Authorization (§7).
 */
export function acceptPlanProposal(
  proposal: unknown,
  opts: {
    expectedTenantId: string;
    availableToolIds: ReadonlySet<string>;
    objective?: CognitiveObjective | null;
    reasoningInput?: ReasoningInput | null;
  },
): AcceptedCognitivePlanResult {
  const reject = (errors: readonly string[]): AcceptedCognitivePlanResult => ({ ok: false, plan: null, errors });
  const tenant = opts.expectedTenantId;

  // 1. authoritative tenant from the runtime, never LLM-supplied (§13).
  if (!isNonEmpty(tenant)) return reject(["TENANT_INVALID: an authoritative runtime tenant is required"]);

  // 2. proposal present + its own tenant must match the authoritative tenant (§13).
  if (!proposal || typeof proposal !== "object" || Array.isArray(proposal)) {
    return reject(["PLAN_PROPOSAL_ABSENT: a PlanProposal object is required"]);
  }
  const p = proposal as PlanProposal;
  if (!isNonEmpty(p.tenantId) || p.tenantId !== tenant) {
    return reject([`PLAN_TENANT_MISMATCH: proposal tenant "${String(p.tenantId)}" differs from the authoritative tenant`]);
  }

  // 3. reuse the F60 deterministic validator (covers empty plan, unknown tool, cyclic
  //    /unknown dependency, provenance, contextHash, hash consistency) (§9/§10).
  const v = validatePlanProposal(p, opts.availableToolIds, tenant);
  if (!v.ok) return reject(v.errors);

  // 4. proposal integrity — recompute the canonical hash + id (a swapped/tampered
  //    proposal fails closed here) (§14).
  if (p.proposalHash !== computeProposalHash(p)) {
    return reject(["PLAN_PROPOSAL_HASH_MISMATCH: proposalHash does not reconstruct from the canonical content (tampered)"]);
  }
  if (p.proposalId !== planProposalIdFor({ tenantId: p.tenantId, contextHash: p.contextHash, objective: p.objective, steps: p.steps })) {
    return reject(["PLAN_PROPOSAL_ID_MISMATCH: proposalId does not reconstruct from the canonical content (tampered)"]);
  }

  // 5/6. bindings computed with EXISTING authorities only.
  let objectiveId: string | null = null;
  let objectiveHash: string | null = null;
  let reasoningInputId: string | null = null;
  let requestId: string | null = null;

  const objective = opts.objective ?? null;
  const input = opts.reasoningInput ?? null;

  if (input) {
    const iv = validateReasoningInput(input, tenant); // foreign / tampered input fails closed (§13 T6)
    if (!iv.ok) return reject(iv.errors);
    reasoningInputId = input.inputId;
    requestId = input.reasoningRequest.requestId;
    // §12 the plan is bound to the SAME validated reasoning context that produced it.
    if (p.contextHash !== input.cognitiveContext.contextHash) {
      return reject(["PLAN_CONTEXT_HASH_MISMATCH: the proposal is not bound to the reasoning input's validated context"]);
    }
    // §12 the plan realizes the reasoning request's EXACT objective statement.
    if (p.objective !== reasoningRequestObjectiveStatement(input.reasoningRequest)) {
      return reject(["PLAN_OBJECTIVE_STATEMENT_MISMATCH: the proposal does not realize the reasoning request's objective statement"]);
    }
    objectiveId = input.reasoningRequest.objectiveId;
    objectiveHash = input.reasoningRequest.objectiveHash;
  }

  if (objective) {
    const ov = validateCognitiveObjective(objective, tenant); // invalid / foreign objective fails closed (§13 T5)
    if (!ov.ok) return reject(ov.errors);
    const ohash = computeObjectiveHash(objective);
    if (input && (objective.objectiveId !== input.reasoningRequest.objectiveId || ohash !== input.reasoningRequest.objectiveHash)) {
      return reject(["PLAN_OBJECTIVE_BINDING_MISMATCH: the proposal's reasoning input references a different objective than the accepted one"]);
    }
    objectiveId = objective.objectiveId;
    objectiveHash = ohash;
  }

  // 7. produce the inert accepted plan.
  const core: Omit<AcceptedCognitivePlan, "acceptedPlanId" | "acceptedPlanHash"> = {
    version: ACCEPTED_PLAN_VERSION,
    tenantId: tenant,
    proposalId: p.proposalId,
    proposalHash: p.proposalHash,
    contextHash: p.contextHash,
    objectiveId,
    objectiveHash,
    reasoningInputId,
    requestId,
    objective: p.objective,
    steps: p.steps.map((s) => ({
      stepId: s.stepId,
      toolId: s.toolId,
      input: s.input,
      dependsOn: [...s.dependsOn],
      dataRefs: s.dataRefs.map((r) => ({ param: r.param, ref: r.ref })),
      rationale: s.rationale,
    })),
    uncertainty: p.uncertainty ?? null,
    missingInfo: [...(p.missingInfo ?? [])],
    provenance: p.provenance,
    representation: "ACCEPTED_PLAN",
  };
  const plan: AcceptedCognitivePlan = {
    ...core,
    acceptedPlanId: deriveAcceptedPlanId(core),
    acceptedPlanHash: computeAcceptedPlanHash(core),
  };
  return { ok: true, plan, errors: [] };
}
