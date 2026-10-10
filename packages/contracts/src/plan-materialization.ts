// @kelyos/contracts/plan-materialization — FOUNDATION-82 COGNITIVE PLAN
// MATERIALIZATION & EXECUTION READINESS BOUNDARY.
//
// The fail-closed, NON-EXECUTABLE, NON-AUTHORIZING frontier between the FOUNDATION-81
// `AcceptedCognitivePlan` and an inert EXECUTION CANDIDATE: a structural materialization
// + readiness assessment that says only "this accepted cognitive plan can/cannot be
// represented in the existing operational model, step by step" — WITHOUT any permission,
// scope grant, approval, execution token, AgentRun, or execution.
//
// Doctrine (F82 §1):
//   ACCEPTED COGNITIVE PLAN != EXECUTION CANDIDATE != AUTHORIZED EXECUTION
//                        != AGENT RUN != EXECUTION
//   LLM != AUTHORITY.  ACCEPTANCE != AUTHORIZATION.  MATERIALIZATION != AUTHORIZATION.
//   READINESS != AUTHORIZATION.
//
// The candidate deliberately does NOT reuse the F10 `Plan`/`Goal` (execution-coupled:
// `PlanStep.dependsOn` are execution dependencies, `Goal.limits` are orchestration loop
// guards consumed by runOrchestration) NOR the governed `AgentRun` (an authorized actor
// lifecycle carrying proposedPlan/governedPlan/executionProof/approvalId). `proposalToPlan`
// is NEVER called. Each step is materialized against the EXISTING capability model
// (`CognitiveCapability`, F56) and the EXISTING risk taxonomy (`AGENT_RISK_BANDS`, F58) —
// an unknown capability/risk stays UNKNOWN and is NEVER promoted to a permission.
//
// PURE: no IO, no clock, no network, no model, no provider, no agent runtime, no governor,
// no tool plane, no approval store. Every authority is REUSED — the F81 accepted-plan
// integrity (`computeAcceptedPlanHash`/`deriveAcceptedPlanId`), `validatePlannerStep` (F60),
// `validateCognitiveObjective` + `computeObjectiveHash` (F74), `validateReasoningInput` (F79),
// `riskRank` (F58), and the ONE `hashContent` (F18). No new hash authority, no new risk
// taxonomy, no second validator, no second planner, no second LLM path.

import { hashContent } from "./context.js";
import type { CognitiveCapability, CognitiveObjective, ReasoningInput } from "./cognitive.js";
import {
  computeObjectiveHash,
  validateCognitiveObjective,
  validateReasoningInput,
} from "./cognitive.js";
import { validatePlannerStep } from "./planner.js";
import type { PlannerStep } from "./planner.js";
import type { AcceptedCognitivePlan } from "./plan-acceptance.js";
import { computeAcceptedPlanHash, deriveAcceptedPlanId } from "./plan-acceptance.js";
import { AGENT_RISK_BANDS, riskRank } from "./agent.js";

/** The materialization contract version (stamped for forward compatibility). */
export const MATERIALIZATION_VERSION = "f82.1" as const;

/** Per-step materialization status. UNKNOWN is a first-class, non-promoted value:
 *  an unresolvable capability/risk is NEVER silently converted to a permission. */
export const STEP_MATERIALIZATION_STATUSES = ["READY", "UNKNOWN", "NOT_READY"] as const;
export type StepMaterializationStatus = (typeof STEP_MATERIALIZATION_STATUSES)[number];

/** Overall readiness of the candidate. It is an OBSERVATION, never an authorization. */
export const EXECUTION_READINESS_VALUES = ["READY", "PARTIAL", "NOT_READY"] as const;
export type ExecutionReadiness = (typeof EXECUTION_READINESS_VALUES)[number];

/** Observed mutation potential, derived ONLY from existing capability signals. It is a
 *  description for the future execution authority, never a grant (F82 §9/§12). */
export const MUTATION_POTENTIAL_VALUES = ["MUTATION_BEARING", "READ_ONLY", "UNKNOWN"] as const;
export type MutationPotential = (typeof MUTATION_POTENTIAL_VALUES)[number];

/** One structurally-materialized step of the accepted plan, bound to the existing
 *  capability reference it maps to. It names tools/capabilities by STRING only — it
 *  NEVER imports, discovers-for-execution, authorizes, or invokes a tool (F82 §8). */
export interface MaterializedStep {
  stepId: string;
  /** a single cognitive step representation (never the executable F10 PlanStep). */
  stepType: "COGNITIVE_PLAN_STEP";
  requiredTool: string;
  requiredCapabilities: readonly string[];
  inputs: Record<string, unknown>;
  dependencies: readonly string[];
  dataRefs: readonly { param: string; ref: string }[];
  /** the existing risk band, or null => UNKNOWN. Preserved, never converted to permission. */
  riskClass: string | null;
  mutationPotential: MutationPotential;
  materializationStatus: StepMaterializationStatus;
}

/**
 * The single, inert execution-candidate representation. It is NOT `AUTHORIZED`, never
 * carries a `goalId`, `limits`, permission, scope grant, execution token, approval, or
 * AgentRun. It links a validated `AcceptedCognitivePlan` to its structural materialization
 * against the existing operational model using ONLY existing fingerprints.
 */
export interface ExecutionCandidate {
  /** content-bound id `execution_candidate_<hashContent(core)>` (deterministic, no clock). */
  candidateId: string;
  version: string;
  /** the authoritative tenant (never LLM-supplied). */
  tenantId: string;
  /** the F81 accepted-plan identity — the candidate materializes AS this exact plan. */
  acceptedPlanId: string;
  acceptedPlanHash: string;
  proposalId: string;
  proposalHash: string;
  contextHash: string;
  objectiveId: string | null;
  objectiveHash: string | null;
  reasoningInputId: string | null;
  requestId: string | null;
  objective: string;
  steps: readonly MaterializedStep[];
  readiness: ExecutionReadiness;
  /** informational codes for non-READY steps + the mutation-authorization reminder.
   *  NEVER a grant; a description of what a LATER authority must decide. */
  blockers: readonly string[];
  /** a structural marker: this is a materialized candidate, NOT an authorized plan. */
  representation: "EXECUTION_CANDIDATE";
  /** composed from EXISTING fingerprints + the readiness fold (no new authority). */
  candidateHash: string;
}

/** Fail-closed materialization outcome. `candidate` is null on any integrity/security
 *  rejection — never a fabricated candidate. `ok` means ONLY "structurally materialized",
 *  NEVER "authorized" or "executed". */
export interface ExecutionCandidateResult {
  readonly ok: boolean;
  readonly candidate: ExecutionCandidate | null;
  readonly errors: readonly string[];
}

/** A caller-supplied capability reference. This is the EXISTING F56 `CognitiveCapability`
 *  discovery metadata — supplied by the caller from an existing source, NEVER discovered
 *  by F82 for execution. */
export type CapabilityReference = CognitiveCapability;

function isNonEmpty(s: unknown): s is string {
  return typeof s === "string" && s.trim().length > 0;
}

function riskKnown(riskClass: unknown): boolean {
  return typeof riskClass === "string" && (AGENT_RISK_BANDS as readonly string[]).includes(riskClass) && riskRank(riskClass) >= 0;
}

/** The canonical candidate core (excludes the derived id + hash). */
function candidateCore(c: Omit<ExecutionCandidate, "candidateId" | "candidateHash">): unknown {
  return {
    version: c.version,
    tenantId: c.tenantId,
    acceptedPlanId: c.acceptedPlanId,
    acceptedPlanHash: c.acceptedPlanHash,
    proposalId: c.proposalId,
    proposalHash: c.proposalHash,
    contextHash: c.contextHash,
    objectiveId: c.objectiveId,
    objectiveHash: c.objectiveHash,
    reasoningInputId: c.reasoningInputId,
    requestId: c.requestId,
    objective: c.objective,
    steps: c.steps.map((s) => ({
      stepId: s.stepId,
      stepType: s.stepType,
      requiredTool: s.requiredTool,
      requiredCapabilities: [...s.requiredCapabilities],
      inputs: s.inputs,
      dependencies: [...s.dependencies],
      dataRefs: s.dataRefs.map((r) => ({ param: r.param, ref: r.ref })),
      riskClass: s.riskClass,
      mutationPotential: s.mutationPotential,
      materializationStatus: s.materializationStatus,
    })),
    readiness: c.readiness,
    blockers: [...c.blockers],
    representation: c.representation,
  };
}

/** The ONE candidate fingerprint (reuses hashContent; never a second authority). */
export function computeExecutionCandidateHash(c: Omit<ExecutionCandidate, "candidateId" | "candidateHash">): string {
  return hashContent(candidateCore(c));
}

/** Deterministic, content-bound candidate id. Pure, time-independent. */
export function deriveExecutionCandidateId(c: Omit<ExecutionCandidate, "candidateId" | "candidateHash">): string {
  return `execution_candidate_${computeExecutionCandidateHash(c).slice(0, 24)}`;
}

/** True when the plan's steps form a valid DAG over the plan's OWN step ids (no unknown
 *  dependency). A cycle/unknown dep makes the dependent step NOT_READY (never READY). */
function dependencyRefsResolve(steps: readonly PlannerStep[]): Set<string> {
  const ids = new Set(steps.map((s) => s.stepId));
  return ids;
}

/**
 * THE F82 MATERIALIZATION / READINESS GATE (§4/§6/§7): validate + bind an F81
 * `AcceptedCognitivePlan` into an inert `ExecutionCandidate`. Deterministic, fail-closed,
 * tenant-safe, capability-aware, non-executable. In this exact order:
 *   1. an authoritative runtime tenant is required (§10);
 *   2. the input MUST be an accepted cognitive plan (`representation === "ACCEPTED_PLAN"`)
 *      — a raw proposal / forged object is rejected (test B);
 *   3. accepted-plan integrity — recompute `acceptedPlanHash` + `acceptedPlanId` with the
 *      F81 authorities; a tampered accepted plan fails closed (test E);
 *   4. tenant match (§10 test F);
 *   5. structural step validation with the F60 `validatePlannerStep` — a malformed step
 *      fails closed (test G); dependencies must resolve within the plan;
 *   6. OBJECTIVE BINDING (§11) when a `CognitiveObjective` is supplied — reuse the F74
 *      validator + the ONE objective hash; mismatch fails closed (test C);
 *   7. REASONING BINDING (§12) when a `ReasoningInput` is supplied — reuse the F79
 *      validator; context hash + request id must match the accepted plan (test D);
 *   8. CAPABILITY / RISK materialization against the EXISTING capability model — a tool
 *      with no reference is NOT_READY; an unresolvable risk/capability stays UNKNOWN and
 *      is NEVER promoted; a mutation/approval-bearing capability is recorded with the
 *      informational blocker `MUTATION_AUTHORIZATION_REQUIRED` (never granted);
 *   9. produce the inert candidate with a deterministic fingerprint of EXISTING identities.
 *
 * It does NOT authorize, create an AgentRun, call a tool executor / tool plane, invoke
 * `runAgent`/`runOrchestration`/GovernanceGate/ApprovalStore, convert to a `Plan`, mutate
 * any business domain, touch Git/filesystem, or make any LLM call.
 */
export function materializeExecutionCandidate(
  plan: unknown,
  opts: {
    expectedTenantId: string;
    capabilities: readonly CapabilityReference[];
    objective?: CognitiveObjective | null;
    reasoningInput?: ReasoningInput | null;
  },
): ExecutionCandidateResult {
  const reject = (errors: readonly string[]): ExecutionCandidateResult => ({ ok: false, candidate: null, errors });
  const tenant = opts.expectedTenantId;

  // 1. authoritative tenant from the runtime, never LLM-supplied (§10).
  if (!isNonEmpty(tenant)) return reject(["TENANT_INVALID: an authoritative runtime tenant is required"]);

  // 2. the input MUST be an accepted cognitive plan — not a proposal, not a forged object.
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) {
    return reject(["ACCEPTED_PLAN_ABSENT: an AcceptedCognitivePlan object is required"]);
  }
  const p = plan as AcceptedCognitivePlan;
  if (p.representation !== "ACCEPTED_PLAN") {
    return reject(["NOT_AN_ACCEPTED_PLAN: only an F81 AcceptedCognitivePlan may be materialized (proposal != accepted plan)"]);
  }

  // 3. accepted-plan integrity — reuse the F81 authorities (no second hash authority).
  if (p.acceptedPlanHash !== computeAcceptedPlanHash(p)) {
    return reject(["ACCEPTED_PLAN_HASH_MISMATCH: acceptedPlanHash does not reconstruct from the canonical content (tampered)"]);
  }
  if (p.acceptedPlanId !== deriveAcceptedPlanId(p)) {
    return reject(["ACCEPTED_PLAN_ID_MISMATCH: acceptedPlanId does not reconstruct from the canonical content (tampered)"]);
  }

  // 4. tenant match (§10).
  if (!isNonEmpty(p.tenantId) || p.tenantId !== tenant) {
    return reject([`PLAN_TENANT_MISMATCH: accepted plan tenant "${String(p.tenantId)}" differs from the authoritative tenant`]);
  }

  // 5. structural step validation with the F60 validator + dependency resolution.
  const steps = Array.isArray(p.steps) ? (p.steps as readonly PlannerStep[]) : [];
  if (steps.length === 0) return reject(["EMPTY_PLAN: an accepted plan with no steps cannot be materialized"]);
  for (let i = 0; i < steps.length; i++) {
    const sv = validatePlannerStep(steps[i]);
    if (!sv.ok) return reject([`STEP_MALFORMED: step[${i}] is not structurally valid — ${sv.errors.join("; ")}`]);
  }
  const stepIds = dependencyRefsResolve(steps);

  // 6/7. bindings computed with EXISTING authorities only.
  const objective = opts.objective ?? null;
  const input = opts.reasoningInput ?? null;

  if (objective) {
    const ov = validateCognitiveObjective(objective, tenant);
    if (!ov.ok) return reject(ov.errors);
    const ohash = computeObjectiveHash(objective);
    if (p.objectiveId !== objective.objectiveId || p.objectiveHash !== ohash) {
      return reject(["OBJECTIVE_BINDING_MISMATCH: the accepted plan is not bound to this objective identity + hash"]);
    }
  }
  if (input) {
    const iv = validateReasoningInput(input, tenant);
    if (!iv.ok) return reject(iv.errors);
    if (p.contextHash !== input.cognitiveContext.contextHash) {
      return reject(["CONTEXT_HASH_MISMATCH: the accepted plan is not bound to this reasoning input's validated context"]);
    }
    if (p.requestId !== null && p.requestId !== input.reasoningRequest.requestId) {
      return reject(["REQUEST_ID_MISMATCH: the accepted plan references a different reasoning request"]);
    }
  }

  // 8. capability / risk materialization against the EXISTING capability model.
  const capByTool = new Map<string, CapabilityReference>();
  for (const c of opts.capabilities) if (c && isNonEmpty(c.toolId)) capByTool.set(c.toolId, c);

  const materialized: MaterializedStep[] = [];
  const blockers: string[] = [];
  let anyNotReady = false;
  let anyUnknown = false;

  for (const s of steps) {
    const depsOk = s.dependsOn.every((d) => stepIds.has(d) && d !== s.stepId);
    const ref = capByTool.get(s.toolId) ?? null;

    const mutation: MutationPotential = !ref
      ? "UNKNOWN"
      : ref.requiresApproval
        ? "MUTATION_BEARING"
        : ref.deterministic
          ? "READ_ONLY"
          : "UNKNOWN";

    let status: StepMaterializationStatus;
    if (!depsOk) {
      status = "NOT_READY";
      blockers.push(`STEP_DEPENDENCY_UNRESOLVED:${s.stepId}`);
    } else if (!ref) {
      status = "NOT_READY";
      blockers.push(`STEP_CAPABILITY_UNAVAILABLE:${s.stepId}:${s.toolId}`);
    } else if (!riskKnown(ref.riskClass) || ref.capabilities.length === 0) {
      // unresolvable risk/capability stays UNKNOWN — NEVER promoted to a permission (§7).
      status = "UNKNOWN";
      blockers.push(`STEP_CAPABILITY_UNKNOWN:${s.stepId}`);
    } else {
      status = "READY";
    }

    if (status === "NOT_READY") anyNotReady = true;
    else if (status === "UNKNOWN") anyUnknown = true;

    if (ref && ref.requiresApproval) {
      blockers.push(`MUTATION_AUTHORIZATION_REQUIRED:${s.stepId}`); // informational, never a grant
    }

    materialized.push({
      stepId: s.stepId,
      stepType: "COGNITIVE_PLAN_STEP",
      requiredTool: s.toolId,
      requiredCapabilities: ref ? [...ref.capabilities] : [],
      inputs: { ...s.input },
      dependencies: [...s.dependsOn],
      dataRefs: s.dataRefs.map((r) => ({ param: r.param, ref: r.ref })),
      riskClass: ref && riskKnown(ref.riskClass) ? ref.riskClass : null,
      mutationPotential: mutation,
      materializationStatus: status,
    });
  }

  const readiness: ExecutionReadiness = anyNotReady ? "NOT_READY" : anyUnknown ? "PARTIAL" : "READY";

  // 9. produce the inert candidate.
  const core: Omit<ExecutionCandidate, "candidateId" | "candidateHash"> = {
    version: MATERIALIZATION_VERSION,
    tenantId: tenant,
    acceptedPlanId: p.acceptedPlanId,
    acceptedPlanHash: p.acceptedPlanHash,
    proposalId: p.proposalId,
    proposalHash: p.proposalHash,
    contextHash: p.contextHash,
    objectiveId: p.objectiveId ?? null,
    objectiveHash: p.objectiveHash ?? null,
    reasoningInputId: p.reasoningInputId ?? null,
    requestId: p.requestId ?? null,
    objective: p.objective,
    steps: materialized,
    readiness,
    blockers,
    representation: "EXECUTION_CANDIDATE",
  };
  const candidate: ExecutionCandidate = {
    ...core,
    candidateId: deriveExecutionCandidateId(core),
    candidateHash: computeExecutionCandidateHash(core),
  };
  return { ok: true, candidate, errors: [] };
}
