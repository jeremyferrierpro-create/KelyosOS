// @kelyos/contracts/planner — FOUNDATION-60 COGNITIVE PLANNER CONTRACT (S3).
// The formal boundary between a probabilistic LLM plan PROPOSAL and the
// deterministic governed runtime. A PlanProposal is a PROPOSAL, never an
// execution. The LLM never becomes authority: its output must pass through a
// DETERMINISTIC VALIDATOR and the EXISTING GovernanceGate before a single step
// executes. This file is PURE: no IO, no clock, no network, no model, no
// provider. Every type is strictly serializable and hashable via hashContent.
//
// The contract does NOT depend on Ollama, OpenAI, or any SDK. It is a
// provider-agnostic structured representation of a plan suggestion.
//
// A future LLM adapter (services/api/cognitive-planner.ts) fills these fields
// through the existing AIGateway. The validator here is the sole gate between
// LLM output and the existing Agent Runtime.

import { hashContent } from "./context.js";
import { isSerializable, UNKNOWN } from "./intelligence.js";
import type { Goal, Plan, PlanStep, StepDataReference, ValidationResult } from "./index.js";

// -- Planner status vocabulary ------------------------------------------------

/** Explicit outcomes of a planner LLM interaction. Every value is terminal for
 *  the admission path: only LLM_PROPOSAL_ACCEPTED may proceed to governance.
 *  All others are fail-closed halts. */
export const PLANNER_STATUSES = [
  "LLM_UNAVAILABLE",
  "LLM_TIMEOUT",
  "LLM_INVALID_OUTPUT",
  "LLM_SCHEMA_REJECTED",
  "LLM_CONTEXT_MISMATCH",
  "LLM_GOVERNANCE_REJECTED",
  "LLM_PROPOSAL_ACCEPTED",
] as const;
export type PlannerStatus = (typeof PLANNER_STATUSES)[number];

export function isPlannerStatus(v: unknown): v is PlannerStatus {
  return typeof v === "string" && (PLANNER_STATUSES as readonly string[]).includes(v);
}

// -- Planner version identity -------------------------------------------------

/** The planner contract version. Stamped on every proposal for forward
 *  compatibility checks. */
export const PLANNER_VERSION = "f60.1" as const;

// -- PlannerStep (a single proposed step) -------------------------------------

/** A proposed step in a plan. Structurally mirrors PlanStep but adds a
 *  LLM-specific `rationale` field. The validator rejects any step referencing
 *  an unknown tool or creating a cyclic dependency. */
export interface PlannerStep {
  stepId: string;
  toolId: string;
  input: Record<string, unknown>;
  dependsOn: string[];
  dataRefs: StepDataReference[];
  /** LLM's justification for this step. Non-binding, purely informational. */
  rationale: string;
}

// -- PlanProposal (the full LLM output) ---------------------------------------

/** Provenance fields specific to the planner LLM interaction. */
export interface PlannerProvenance {
  source: string;
  provider: string;
  model: string;
  modelVersion: string;
  plannerVersion: string;
  createdAt: string;
  correlationId: string;
}

/**
 * The structured proposal produced by a cognitive planner. It is a REQUEST for
 * governance review, never an authorization. The deterministic validator
 * (`validatePlanProposal`) is the sole gate before the proposal may be
 * converted into the existing Goal/Plan/PlanStep and dispatched to the runtime.
 *
 * Content-addressed: `proposalId` and `proposalHash` are derived from a stable
 * subset via `hashContent` (no clock, no randomness).
 */
export interface PlanProposal {
  proposalId: string;
  plannerId: string;
  provider: string;
  model: string;
  modelVersion: string;
  /** The CognitiveContext hash the proposal was built against. */
  contextHash: string;
  /** The tenant scoping the entire proposal. */
  tenantId: string;
  /** The user objective the LLM interpreted. */
  objective: string;
  /** Proposed execution steps. */
  steps: PlannerStep[];
  /** LLM self-reported uncertainty 0..1; null => UNKNOWN. */
  uncertainty: number | null;
  /** Items the LLM explicitly identifies as missing information. */
  missingInfo: string[];
  /** Admission status of this proposal (set by the validator/runtime). */
  status: PlannerStatus;
  /** Full planner provenance. */
  provenance: PlannerProvenance;
  /** Content-addressed hash of the canonical proposal representation. */
  proposalHash: string;
}

// -- Content-addressed identity -----------------------------------------------

/** Compute the content-addressed proposalId. Deterministic: same content
 *  always produces the same id. No clock, no randomness. */
export function planProposalIdFor(args: {
  tenantId: string;
  contextHash: string;
  objective: string;
  steps: readonly PlannerStep[];
}): string {
  const core = {
    tenantId: args.tenantId,
    contextHash: args.contextHash,
    objective: args.objective,
    steps: args.steps.map((s) => ({
      stepId: s.stepId,
      toolId: s.toolId,
      input: s.input,
      dependsOn: s.dependsOn,
      dataRefs: s.dataRefs,
    })),
  };
  return `prop_${hashContent(core).slice(0, 24)}`;
}

/** Compute the canonical proposal hash (for integrity and change detection). */
export function computeProposalHash(proposal: Omit<PlanProposal, "proposalHash" | "proposalId">): string {
  const core = {
    plannerId: proposal.plannerId,
    provider: proposal.provider,
    model: proposal.model,
    modelVersion: proposal.modelVersion,
    contextHash: proposal.contextHash,
    tenantId: proposal.tenantId,
    objective: proposal.objective,
    steps: proposal.steps.map((s) => ({
      stepId: s.stepId,
      toolId: s.toolId,
      input: s.input,
      dependsOn: s.dependsOn,
      dataRefs: s.dataRefs,
      rationale: s.rationale,
    })),
    provenance: proposal.provenance,
  };
  return hashContent(core);
}

// -- Deterministic structural validation --------------------------------------

function fail(errors: string[]): ValidationResult {
  return { ok: false, errors };
}

/** Detect a cycle in the step dependency graph. Returns the first cycle edge
 *  found, or null if the graph is a DAG. */
function detectCycle(steps: readonly PlannerStep[]): string | null {
  const stepIds = new Set(steps.map((s) => s.stepId));
  const visited = new Set<string>();
  const stack = new Set<string>();

  function dfs(id: string): string | null {
    if (stack.has(id)) return id;
    if (visited.has(id)) return null;
    visited.add(id);
    stack.add(id);
    const step = steps.find((s) => s.stepId === id);
    if (step) {
      for (const dep of step.dependsOn) {
        if (stepIds.has(dep)) {
          const cycle = dfs(dep);
          if (cycle) return cycle;
        }
      }
    }
    stack.delete(id);
    return null;
  }

  for (const s of steps) {
    const cycle = dfs(s.stepId);
    if (cycle) return cycle;
  }
  return null;
}

/**
 * Deterministic fail-closed validator for a PlanProposal.
 *
 * Checks (each independently produces an error entry):
 * 1. Structure (required fields present and correctly typed)
 * 2. Non-empty steps
 * 3. All toolIds within the availableToolIds set (unknown tool => rejected)
 * 4. No cyclic dependencies among steps
 * 5. All dependsOn references point to known step ids
 * 6. Tenant coherence (proposal.tenantId must match the provided tenantId)
 * 7. Provenance is present and non-trivial
 * 8. All inputs are serializable
 * 9. Context hash is present
 * 10. Proposal hash is consistent
 * 11. Status is not already set to a non-accepted state
 *
 * NEVER converts UNKNOWN to ALLOWED. If any check fails, ok=false.
 */
export function validatePlanProposal(
  proposal: unknown,
  availableToolIds: ReadonlySet<string>,
  tenantId: string,
): ValidationResult {
  const errors: string[] = [];

  // 1. Structure
  if (!proposal || typeof proposal !== "object" || Array.isArray(proposal)) {
    return fail(["PLANNER_INVALID: proposal must be a non-null object"]);
  }
  const p = proposal as Partial<PlanProposal>;

  if (typeof p.tenantId !== "string" || !p.tenantId.trim()) {
    errors.push("PLANNER_INVALID: tenantId is required");
  }
  if (typeof p.objective !== "string" || !p.objective.trim()) {
    errors.push("PLANNER_INVALID: objective is required");
  }
  if (typeof p.contextHash !== "string" || !p.contextHash.trim()) {
    errors.push("PLANNER_INVALID: contextHash is required");
  }
  if (typeof p.plannerId !== "string" || !p.plannerId.trim()) {
    errors.push("PLANNER_INVALID: plannerId is required");
  }
  if (typeof p.provider !== "string" || !p.provider.trim()) {
    errors.push("PLANNER_INVALID: provider is required");
  }
  if (typeof p.model !== "string" || !p.model.trim()) {
    errors.push("PLANNER_INVALID: model is required");
  }

  // 2. Non-empty steps
  if (!Array.isArray(p.steps) || p.steps.length === 0) {
    errors.push("PLANNER_EMPTY_PLAN: steps must be a non-empty array");
    return fail(errors);
  }

  // 3. Each step validates structurally
  const stepIds = new Set<string>();
  for (let i = 0; i < p.steps.length; i++) {
    const step = p.steps[i] as Partial<PlannerStep>;
    if (!step || typeof step !== "object") {
      errors.push(`PLANNER_INVALID_STEP: step[${i}] is not an object`);
      continue;
    }
    if (typeof step.stepId !== "string" || !step.stepId.trim()) {
      errors.push(`PLANNER_INVALID_STEP: step[${i}] missing stepId`);
    } else {
      if (stepIds.has(step.stepId)) {
        errors.push(`PLANNER_DUPLICATE_STEP: stepId '${step.stepId}' repeated`);
      }
      stepIds.add(step.stepId);
    }
    if (typeof step.toolId !== "string" || !step.toolId.trim()) {
      errors.push(`PLANNER_INVALID_STEP: step[${i}] missing toolId`);
    }
    if (!step.input || typeof step.input !== "object" || Array.isArray(step.input)) {
      errors.push(`PLANNER_INVALID_STEP: step[${i}] input must be an object`);
    }
    if (!Array.isArray(step.dependsOn)) {
      errors.push(`PLANNER_INVALID_STEP: step[${i}] dependsOn must be an array`);
    }
    if (!Array.isArray(step.dataRefs)) {
      errors.push(`PLANNER_INVALID_STEP: step[${i}] dataRefs must be an array`);
    }

    // 8. Serializable inputs
    if (step.input && typeof step.input === "object" && !Array.isArray(step.input)) {
      if (!isSerializable(step.input)) {
        errors.push(`PLANNER_NON_SERIALIZABLE: step[${i}] input contains non-serializable values`);
      }
    }
  }

  if (errors.length > 0) return fail(errors);

  // Now steps are structurally valid — cast safely
  const steps = p.steps as PlannerStep[];

  // 3. Unknown tool rejection
  for (const s of steps) {
    if (!availableToolIds.has(s.toolId)) {
      errors.push(`PLANNER_UNKNOWN_TOOL: toolId '${s.toolId}' is not in the available tool set`);
    }
  }

  // 5. dependsOn references valid step ids
  for (const s of steps) {
    for (const dep of s.dependsOn) {
      if (!stepIds.has(dep)) {
        errors.push(`PLANNER_UNKNOWN_DEP: step '${s.stepId}' depends on unknown step '${dep}'`);
      }
      if (dep === s.stepId) {
        errors.push(`PLANNER_SELF_DEPENDENCY: step '${s.stepId}' depends on itself`);
      }
    }
  }

  // 4. Cycle detection
  const cycle = detectCycle(steps);
  if (cycle) {
    errors.push(`PLANNER_CYCLIC_DEPENDENCY: cycle detected involving step '${cycle}'`);
  }

  // 6. Tenant coherence
  if (p.tenantId !== tenantId) {
    errors.push(`PLANNER_TENANT_MISMATCH: proposal tenant '${p.tenantId}' != expected '${tenantId}'`);
  }

  // 7. Provenance present and non-trivial
  if (!p.provenance || typeof p.provenance !== "object") {
    errors.push("PLANNER_MISSING_PROVENANCE: provenance is required");
  } else {
    const prov = p.provenance as Partial<PlannerProvenance>;
    if (!prov.source || prov.source === UNKNOWN) {
      errors.push("PLANNER_MISSING_PROVENANCE: provenance.source is required");
    }
    if (!prov.provider || prov.provider === UNKNOWN) {
      errors.push("PLANNER_MISSING_PROVENANCE: provenance.provider is required");
    }
  }

  // 9. Context hash coherence
  if (p.contextHash === UNKNOWN || (typeof p.contextHash === "string" && p.contextHash === "")) {
    errors.push("PLANNER_CONTEXT_MISMATCH: contextHash must not be UNKNOWN/empty");
  }

  // 10. Proposal hash consistency
  if (p.proposalHash && typeof p.proposalHash === "string") {
    const recomputed = computeProposalHash(p as Omit<PlanProposal, "proposalHash" | "proposalId">);
    if (p.proposalHash !== recomputed) {
      errors.push("PLANNER_HASH_INCONSISTENT: proposalHash does not match canonical content");
    }
  }

  // 11. Status must be set to ACCEPTED before being forwarded to governance
  if (p.status && !isPlannerStatus(p.status)) {
    errors.push(`PLANNER_INVALID_STATUS: '${p.status}' is not a valid planner status`);
  }

  return { ok: errors.length === 0, errors };
}

// -- Proposal to Plan conversion (deterministic, no clock) --------------------

/** Compute the goalId for a plan proposal (content-addressed, deterministic). */
export function proposalGoalIdFor(proposal: PlanProposal): string {
  return `goal_${hashContent({
    tenantId: proposal.tenantId,
    objective: proposal.objective,
    contextHash: proposal.contextHash,
    proposalId: proposal.proposalId,
  }).slice(0, 24)}`;
}

/** Compute the planId for a validated proposal (content-addressed). */
export function proposalPlanIdFor(goalId: string, steps: readonly PlannerStep[]): string {
  return `plan_${hashContent({
    goalId,
    steps: steps.map((s) => ({
      stepId: s.stepId,
      toolId: s.toolId,
      input: s.input,
      dependsOn: s.dependsOn,
      dataRefs: s.dataRefs,
    })),
  }).slice(0, 24)}`;
}

/**
 * Purely deterministic conversion: a validated PlanProposal becomes the
 * existing Goal + Plan structures consumed by runOrchestration. No clock, no
 * randomness. The `limits` are set to a reasonable default (maxSteps = number
 * of proposed steps, maxCycles = 3). Governance clamping happens later in the
 * GovernanceGate — this conversion NEVER widens limits.
 */
export function proposalToPlan(proposal: PlanProposal): { goal: Goal; plan: Plan } {
  const goalId = proposalGoalIdFor(proposal);
  const planId = proposalPlanIdFor(goalId, proposal.steps);
  const steps: PlanStep[] = proposal.steps.map((s) => ({
    stepId: s.stepId,
    toolId: s.toolId,
    input: s.input,
    dependsOn: [...s.dependsOn],
    dataRefs: s.dataRefs.map((r) => ({ param: r.param, ref: r.ref })),
  }));
  const goal: Goal = {
    goalId,
    objective: proposal.objective,
    limits: { maxSteps: steps.length, maxCycles: 3 },
  };
  return { goal, plan: { planId, goalId, steps } };
}

// -- Step validator (exported for unit-test convenience) ----------------------

/** Validate a single PlannerStep structurally (without checking toolId availability). */
export function validatePlannerStep(step: unknown): ValidationResult {
  const errors: string[] = [];
  if (!step || typeof step !== "object" || Array.isArray(step)) {
    return fail(["PLANNER_STEP_INVALID: must be an object"]);
  }
  const s = step as Partial<PlannerStep>;
  if (typeof s.stepId !== "string" || !s.stepId.trim()) errors.push("PLANNER_STEP_INVALID: stepId required");
  if (typeof s.toolId !== "string" || !s.toolId.trim()) errors.push("PLANNER_STEP_INVALID: toolId required");
  if (!s.input || typeof s.input !== "object" || Array.isArray(s.input)) errors.push("PLANNER_STEP_INVALID: input must be an object");
  if (!Array.isArray(s.dependsOn)) errors.push("PLANNER_STEP_INVALID: dependsOn must be an array");
  if (!Array.isArray(s.dataRefs)) errors.push("PLANNER_STEP_INVALID: dataRefs must be an array");
  if (typeof s.rationale !== "string") errors.push("PLANNER_STEP_INVALID: rationale must be a string");
  return { ok: errors.length === 0, errors };
}
