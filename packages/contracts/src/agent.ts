// packages/contracts/agent — FOUNDATION-58 AGENT RUNTIME CONTRACTS (S3, additive).
//
// The capability-scoped ACTOR vocabulary the Cognitive Architecture names as gap
// S3 (KELYOS-COGNITIVE-ARCHITECTURE §7 / ADR-COGNITIVE ADR-COG-005): an Agent is a
// PROFILE + a governed RUN that can only NARROW authority, never grant it. These
// contracts are the deterministic substrate the governed runtime composes into the
// EXISTING single orchestration loop — they add NO new authority, NO second plan/
// step taxonomy, NO executor/governor/store/approval and NO LLM.
//
// ANTI-DUPLICATION (§4/§27): an Agent PLAN is a FOUNDATION-10 Goal + Plan (reused
// here by type, never re-declared). Agent STEPS are the existing PlanStep shape.
// A RUN lifecycle stays in @kelyos/data (RunRegistry) — the AgentRun STATUS machine
// below is a distinct, higher-level actor lifecycle over a governed run, exactly as
// STEP_STATES is distinct from the run machine. Nothing here imports a tool, decides
// permission, or executes: those are the runtime's (and the existing authorities')
// job. The runtime decides whether a PROPOSED plan may become an ACTION (§5).
//
// PURE (§12 doctrine, mirroring cognitive.ts): no IO, no clock, no network, no
// randomness, no model, no provider. It REUSES the ONE hash authority (hashContent,
// F18), the ONE UNKNOWN sentinel + isSerializable (F16) and the shared
// ValidationResult — never re-declaring them. Import ONLY through the barrel.

import type { ValidationResult, Goal, Plan, PlanStep, ExecutionProof, StepState } from "./index.js";
import { UNKNOWN, isSerializable } from "./intelligence.js";
import { hashContent } from "./context.js";

/* ---------------------------- risk taxonomy ------------------------------- */

/** Canonical mission risk bands (§5 L0..L4). A deterministic ordering; the
 *  ceiling a profile declares is compared by rank, never by a model. */
export const AGENT_RISK_BANDS = ["L0", "L1", "L2", "L3", "L4"] as const;
export type AgentRiskBand = (typeof AGENT_RISK_BANDS)[number];

/** Band rank for ceiling comparison. Unknown band => -1 (fail-closed: it can never
 *  satisfy any "within ceiling" test). */
export function riskRank(band: string): number {
  const i = (AGENT_RISK_BANDS as readonly string[]).indexOf(band);
  return i < 0 ? -1 : i;
}

/** True when `actual` is at or below `ceiling` (both known bands). A malformed
 *  actual (-1) or malformed ceiling (-1) is NEVER within (fail closed). */
export function isRiskWithin(actual: string, ceiling: string): boolean {
  const a = riskRank(actual);
  const c = riskRank(ceiling);
  return a >= 0 && c >= 0 && a <= c;
}

/* ------------------------------ autonomy ---------------------------------- */

/** Bounded autonomy levels (§12). The runtime maps these to whether/how a
 *  validated plan may execute; NONE/PROPOSE never execute, APPROVED requires a
 *  human approval gate, BOUNDED executes within the profile's hard limits. */
export const AUTONOMY_LEVELS = ["NONE", "PROPOSE", "APPROVED", "BOUNDED"] as const;
export type AutonomyLevel = (typeof AUTONOMY_LEVELS)[number];

/** Explicit, structured termination reasons (§13). A run NEVER stops silently:
 *  it always carries one of these. */
export const AGENT_TERMINATION_REASONS = [
  "SUCCESS",
  "FAILED",
  "BLOCKED",
  "DENIED",
  "MAX_STEPS",
  "MAX_TOOL_CALLS",
  "VERIFICATION_FAILED",
  "USER_REQUIRED",
  "CANCELLED",
] as const;
export type AgentTerminationReason = (typeof AGENT_TERMINATION_REASONS)[number];

/* ------------------------- AgentRun status machine ------------------------ */

/** The governed actor lifecycle (§21). This is DISTINCT from both the run
 *  lifecycle (CREATED/QUEUED/RUNNING/… in @kelyos/data) and the step machine
 *  (STEP_STATES in FOUNDATION-10) — it is the Agent's own high-level state. */
export const AGENT_RUN_STATUSES = [
  "CREATED",
  "PLANNING",
  "WAITING_APPROVAL",
  "EXECUTING",
  "VERIFYING",
  "SUCCEEDED",
  "FAILED",
  "BLOCKED",
  "CANCELLED",
] as const;
export type AgentRunStatus = (typeof AGENT_RUN_STATUSES)[number];

/** Settled states never transition again (fail-closed against silent revival). */
export const AGENT_RUN_TERMINAL_STATUSES: readonly AgentRunStatus[] = [
  "SUCCEEDED",
  "FAILED",
  "BLOCKED",
  "CANCELLED",
];

/** Allowed agent-status transitions. Any other transition is refused. A WAITING
 *  run may resume to EXECUTING; BLOCKED/FAILED/CANCELLED are terminal — recovery
 *  only through a new run (a new plan revision), never an in-place retry. */
export const ALLOWED_AGENT_RUN_TRANSITIONS: Record<AgentRunStatus, readonly AgentRunStatus[]> = {
  CREATED: ["PLANNING", "BLOCKED", "FAILED", "CANCELLED"],
  PLANNING: ["EXECUTING", "WAITING_APPROVAL", "BLOCKED", "FAILED", "CANCELLED"],
  WAITING_APPROVAL: ["EXECUTING", "BLOCKED", "FAILED", "CANCELLED"],
  EXECUTING: ["VERIFYING", "WAITING_APPROVAL", "BLOCKED", "FAILED", "CANCELLED"],
  VERIFYING: ["SUCCEEDED", "FAILED", "BLOCKED"],
  SUCCEEDED: [],
  FAILED: [],
  BLOCKED: [],
  CANCELLED: [],
};

export function isTerminalAgentRunStatus(s: AgentRunStatus): boolean {
  return AGENT_RUN_TERMINAL_STATUSES.includes(s);
}

export function allowedAgentRunTransitions(from: AgentRunStatus): readonly AgentRunStatus[] {
  return ALLOWED_AGENT_RUN_TRANSITIONS[from] ?? [];
}

/** Guarded transition: { ok, next } where a refused transition yields the current
 *  status unchanged and an ILLEGAL_AGENT_TRANSITION code (never a throw). */
export function transitionAgentRun(
  from: AgentRunStatus,
  to: AgentRunStatus,
): { ok: boolean; next: AgentRunStatus; code: string | null } {
  if (allowedAgentRunTransitions(from).includes(to)) return { ok: true, next: to, code: null };
  return { ok: false, next: from, code: "ILLEGAL_AGENT_TRANSITION" };
}

/* ------------------------------ risk policy ------------------------------- */

export interface AgentRiskPolicy {
  /** Highest band any permitted step may reach. */
  maxRiskClass: AgentRiskBand;
  /** Bands strictly above this require a human approval; null = none extra. */
  requireApprovalAboveRisk: AgentRiskBand | null;
}

/* --------------------------- profile (S3 ceiling) ------------------------- */

/** A bounded actor budget. The runtime CLAMPS the orchestration limits to these
 *  and refuses a plan that would exceed them (a plan NEVER raises its own ceiling). */
export interface AgentProfileLimits {
  maxSteps: number;
  maxCycles: number;
  maxToolCalls: number;
  maxDurationMs: number;
}

/** One deterministic planner intent: names a registered tool by id only (never
 *  imports or invokes it). `dependsOn`/`dataRefs` reuse the FOUNDATION-10 mechanism. */
export interface AgentPlanStepTemplate {
  toolId: string;
  input: Record<string, unknown>;
  dependsOn?: string[];
  dataRefs?: { param: string; ref: string }[];
  label?: string;
}

/**
 * The capability-scoped actor PROFILE — a CEILING, not a grant. Every set here
 * (capabilities, allowedTools, allowedScopes, riskPolicy, limits, autonomy) can
 * only NARROW what the authenticated principal + the tool plane already permit.
 * The runtime intersects these; it never lets a profile widen a principal's scope.
 */
export interface AgentProfile {
  profileId: string;
  name: string;
  purpose: string;
  capabilities: string[];
  constraints: string[];
  allowedTools: string[];
  allowedScopes: string[];
  riskPolicy: AgentRiskPolicy;
  autonomy: AutonomyLevel;
  limits: AgentProfileLimits;
  planTemplate: AgentPlanStepTemplate[];
  /** Optional producer timestamp string (a durable stamp, never a runtime clock). */
  createdAt?: string;
}

/** The record discriminator for a governed agent run (a vertical-as-run recordType,
 *  exactly like "memory"/"project"/"document" — NO new table, NO new store). */
export const AGENT_RUN_RECORD_TYPE = "agentRun" as const;

/* --------------------------- validators (pure) ---------------------------- */

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

export function validateAgentRiskPolicy(p: unknown): ValidationResult {
  const errors: string[] = [];
  const x = p as Partial<AgentRiskPolicy> | null;
  if (!x || typeof x !== "object") return { ok: false, errors: ["INVALID_PROFILE: riskPolicy is required"] };
  if (!(AGENT_RISK_BANDS as readonly string[]).includes(String(x.maxRiskClass)))
    errors.push(`INVALID_PROFILE: riskPolicy.maxRiskClass must be one of ${AGENT_RISK_BANDS.join(",")}`);
  if (
    x.requireApprovalAboveRisk !== null &&
    x.requireApprovalAboveRisk !== undefined &&
    !(AGENT_RISK_BANDS as readonly string[]).includes(String(x.requireApprovalAboveRisk))
  )
    errors.push("INVALID_PROFILE: riskPolicy.requireApprovalAboveRisk must be a band or null");
  return { ok: errors.length === 0, errors };
}

function validateLimits(l: unknown, maxStepsHard = 100): ValidationResult {
  const errors: string[] = [];
  const x = l as Partial<AgentProfileLimits> | null;
  if (!x || typeof x !== "object") return { ok: false, errors: ["INVALID_PROFILE: limits is required"] };
  const intOk = (n: unknown, lo: number, hi: number) =>
    typeof n === "number" && Number.isInteger(n) && n >= lo && n <= hi;
  if (!intOk(x.maxSteps, 1, maxStepsHard)) errors.push(`INVALID_PROFILE: limits.maxSteps must be an integer 1..${maxStepsHard}`);
  if (!intOk(x.maxCycles, 1, maxStepsHard)) errors.push(`INVALID_PROFILE: limits.maxCycles must be an integer 1..${maxStepsHard}`);
  if (!intOk(x.maxToolCalls, 1, 1000)) errors.push("INVALID_PROFILE: limits.maxToolCalls must be an integer 1..1000");
  if (!intOk(x.maxDurationMs, 1, 3_600_000)) errors.push("INVALID_PROFILE: limits.maxDurationMs must be an integer 1..3600000");
  return { ok: errors.length === 0, errors };
}

/** Fail-closed structural profile validation. A malformed profile is NEVER a
 *  permission to run with defaults; every field is required and bounded. */
export function validateAgentProfile(p: unknown): ValidationResult {
  const errors: string[] = [];
  if (!p || typeof p !== "object" || Array.isArray(p)) {
    return { ok: false, errors: ["INVALID_PROFILE: AgentProfile must be an object"] };
  }
  const x = p as Partial<AgentProfile>;
  if (!isNonEmptyString(x.profileId)) errors.push("INVALID_PROFILE: profileId is required");
  if (!isNonEmptyString(x.name)) errors.push("INVALID_PROFILE: name is required");
  if (!isNonEmptyString(x.purpose)) errors.push("INVALID_PROFILE: purpose is required");
  const strArray = (v: unknown, field: string, required: boolean): boolean => {
    if (!Array.isArray(v)) {
      errors.push(`INVALID_PROFILE: ${field} must be an array of strings`);
      return false;
    }
    for (const s of v as unknown[]) if (!isNonEmptyString(s)) errors.push(`INVALID_PROFILE: ${field} entries must be non-empty strings`);
    if (required && (v as unknown[]).length === 0) errors.push(`INVALID_PROFILE: ${field} must be non-empty`);
    return true;
  };
  strArray(x.capabilities, "capabilities", false);
  strArray(x.constraints, "constraints", false);
  strArray(x.allowedTools, "allowedTools", true);
  strArray(x.allowedScopes, "allowedScopes", false);
  if (!(AUTONOMY_LEVELS as readonly string[]).includes(String(x.autonomy)))
    errors.push(`INVALID_PROFILE: autonomy must be one of ${AUTONOMY_LEVELS.join(",")}`);
  errors.push(...validateAgentRiskPolicy(x.riskPolicy).errors);
  errors.push(...validateLimits(x.limits).errors);
  if (!Array.isArray(x.planTemplate)) errors.push("INVALID_PROFILE: planTemplate must be an array");
  else {
    (x.planTemplate as AgentPlanStepTemplate[]).forEach((t, i) => {
      if (!t || !isNonEmptyString(t.toolId)) errors.push(`INVALID_PROFILE: planTemplate[${i}].toolId is required`);
      if (!t || !t.input || typeof t.input !== "object" || Array.isArray(t.input))
        errors.push(`INVALID_PROFILE: planTemplate[${i}].input must be an object`);
      if (t && t.dependsOn !== undefined && !Array.isArray(t.dependsOn))
        errors.push(`INVALID_PROFILE: planTemplate[${i}].dependsOn must be an array`);
    });
  }
  return { ok: errors.length === 0, errors };
}

/* ------------------------------- AgentRun --------------------------------- */

/** One step's outcome view persisted on the agent run (mirrors the orchestration
 *  StepResultView; kept here so the durable contract is self-contained). */
export interface AgentStepView {
  stepId: string;
  toolId: string;
  state: StepState;
  runId: string | null;
  executionId: string | null;
  output?: unknown;
  error?: string;
}

/** The deterministic, evidence-based verification result (§14). A run SUCCEEDS
 *  only if every check holds — never because "the model says it worked". */
export interface AgentVerification {
  verified: boolean;
  checks: {
    proofPresent: boolean;
    tenantMatch: boolean;
    finalized: boolean;
    statusCompleted: boolean;
    allStepsCompleted: boolean;
    contextHashMatch: boolean;
  };
  reason: string | null;
}

export interface AgentRunProvenance {
  tenantId: string;
  actorId: string;
  traceId: string;
  contextHash: string;
  source: "AgentRuntime";
  noLlmUsed: true;
}

/**
 * The durable, governed agent run record. It is persisted as a RUN (RunRow.result)
 * discriminated by `recordType: "agentRun"` through the single DataStorePort +
 * RunRegistry — exactly the vertical-as-run pattern of memory/project/document.
 * It references, but never duplicates, the orchestration execution run: the
 * executionProof + steps are that governed run's outcome.
 */
export interface AgentRun {
  recordType: typeof AGENT_RUN_RECORD_TYPE;
  agentRunId: string;
  tenantId: string;
  actorId: string;
  traceId: string;
  profileId: string;
  objective: string;
  autonomy: AutonomyLevel;
  contextHash: string;
  status: AgentRunStatus;
  goal: Goal | null;
  proposedPlan: Plan | null;
  governedPlan: Plan | null;
  steps: AgentStepView[];
  result: unknown;
  executionProof: ExecutionProof | null;
  orchestrationRunId: string | null;
  approvalId: string | null;
  terminationReason: AgentTerminationReason | null;
  verification: AgentVerification | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  provenance: AgentRunProvenance;
}

/* ---------------------------- AgentResponse (§16) ------------------------- */

export interface AgentProposedAction {
  stepId: string;
  toolId: string;
  description: string;
  riskClass: string;
  requiresApproval: boolean;
}

/** Conversation-shaped, honest response envelope (§16). It carries ONLY evidence
 *  the runtime produced; `response` is a deterministic summary of the run state,
 *  never a fabricated assistant message. There is NO chatbot semantics here. */
export interface AgentResponse {
  response: string;
  agentRunId: string;
  status: AgentRunStatus;
  contextHash: string;
  provenance: { tenantId: string; actorId: string; traceId: string; contextHash: string };
  proposedActions: AgentProposedAction[];
  requiredApproval: { required: boolean; approvalId: string | null };
  terminationReason: AgentTerminationReason | null;
}

/** Fail-closed structural validation of a response (for contract + route tests). */
export function validateAgentResponse(r: unknown): ValidationResult {
  const errors: string[] = [];
  if (!r || typeof r !== "object" || Array.isArray(r)) return { ok: false, errors: ["INVALID_RESPONSE: object required"] };
  const x = r as Partial<AgentResponse>;
  if (typeof x.response !== "string") errors.push("INVALID_RESPONSE: response must be a string");
  if (!isNonEmptyString(x.agentRunId)) errors.push("INVALID_RESPONSE: agentRunId is required");
  if (!(AGENT_RUN_STATUSES as readonly string[]).includes(String(x.status))) errors.push("INVALID_RESPONSE: status must be a known AgentRunStatus");
  if (!isNonEmptyString(x.contextHash)) errors.push("INVALID_RESPONSE: contextHash is required");
  if (!x.provenance || typeof x.provenance !== "object") errors.push("INVALID_RESPONSE: provenance is required");
  if (!Array.isArray(x.proposedActions)) errors.push("INVALID_RESPONSE: proposedActions must be an array");
  if (!x.requiredApproval || typeof x.requiredApproval !== "object") errors.push("INVALID_RESPONSE: requiredApproval is required");
  return { ok: errors.length === 0, errors };
}

/* --------------------------- content-addressed id ------------------------- */

/** Deterministic, tenant-bound, content-addressed agent-run id (a replay of the
 *  same objective + context + key resolves to the SAME run — never a random id).
 *  Reuses the single F18 hash authority. */
export function agentRunIdFor(args: {
  tenantId: string;
  profileId: string;
  objective: string;
  contextHash: string;
  idempotencyKey?: string | null;
}): string {
  const core = {
    tenantId: args.tenantId,
    profileId: args.profileId,
    objective: args.objective,
    contextHash: args.contextHash,
    idempotencyKey: args.idempotencyKey ?? null,
  };
  if (!isSerializable(core)) return `ar_${UNKNOWN}`;
  return `ar_${hashContent(core).slice(0, 24)}`;
}

/** Deterministic goal/plan ids derived from the run identity (no clock/randomness)
 *  so a proposed plan is stable and replayable. */
export function plannerGoalIdFor(tenantId: string, profileId: string, objective: string, contextHash: string): string {
  return `goal_${hashContent({ tenantId, profileId, objective, contextHash }).slice(0, 24)}`;
}

export function plannerPlanIdFor(goalId: string, template: readonly AgentPlanStepTemplate[]): string {
  return `plan_${hashContent({ goalId, template }).slice(0, 24)}`;
}
