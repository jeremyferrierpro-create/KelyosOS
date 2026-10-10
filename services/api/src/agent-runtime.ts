// services/api/agent-runtime — FOUNDATION-58 KELYOS AGENT RUNTIME (S4, governed actor).
//
// This is the missing layer CognitiveContext -> Agent -> Plan -> Plan Steps ->
// Governed Execution -> Observation -> Verification. It is an ORCHESTRATOR /
// COMPOSITOR, NOT A NEW AUTHORITY (§10). It owns NO store, NO executor, NO
// RunRegistry, NO ApprovalStore, NO governor/gateway and opens NO second execution
// door. It drives the SINGLE existing governed loop — FOUNDATION-10 runOrchestration
// — and reuses every authority the verticals already reuse.
//
// PROBABILITY / DETERMINISM SEPARATION (§5): the LLM (a future consumer) may
// PROPOSE a plan. THIS runtime decides whether a proposal may become an ACTION.
// NO-LLM-FIRST: nothing here calls a model or the gateway; a fact is established
// only by deterministic resolution over the reused authorities, and a run only
// SUCCEEDS when the ExecutionProof + observation + tenant/context verification pass
// (§14) — never because "the model says it worked".
//
// AN AUTHORITY-NARROWING, ADDITIVE DESIGN (ADR-COG-005): an Agent can only NARROW
// (effective set = profile-ceiling ∩ demand/tool capabilities ∩ principal scopes ∩
// risk policy ∩ autonomy). It never grants. A proposed plan is validated against
// that ceiling and, if it fails, the run is BLOCKED with the offending step — the
// proposal is NEVER executed and NEVER widens a permission.
//
// AgentRun persistence follows the vertical-as-run pattern (memory/project/
// document): one governed RUN (RunRow.result) discriminated by recordType
// "agentRun" through the single tenant-gated DataStorePort + RunRegistry — NO new
// table, NO migration, NO second store, NO second event log.

import {
  nowIso,
  type ApprovalStore,
  type DataStorePort,
  type EventStore,
  type RunRegistry,
  type TenantContext,
} from "@kelyos/data";
import { type ToolPlaneOperator, type ToolRegistry } from "@kelyos/tools";
import {
  AGENT_RUN_RECORD_TYPE,
  agentRunIdFor,
  isRiskWithin,
  isTerminalAgentRunStatus,
  plannerGoalIdFor,
  plannerPlanIdFor,
  riskRank,
  transitionAgentRun,
  validateAgentProfile,
  validateGoal,
  validatePlan,
  type AgentPlanStepTemplate,
  type AgentProfile,
  type AgentProposedAction,
  type AgentResponse,
  type AgentRun,
  type AgentRunStatus,
  type AgentTerminationReason,
  type AgentVerification,
  type Goal,
  type Plan,
  type PlanStep,
} from "@kelyos/contracts";
import { type Principal } from "./principal.js";
import { assembleCognitiveContext, type CognitiveContextDeps, type CognitiveResolveRefs } from "./cognitive-context.js";
import {
  runOrchestration,
  type OrchestrationDeps,
  type OrchestrationRequest,
  type OrchestrationResult,
  type StepResultView,
} from "./orchestration.js";

/** A safe, tenant-visible tool descriptor as returned by operator.discover(). */
interface ToolDescriptorView {
  toolId: string;
  description: string;
  riskClass: string;
  capabilities: readonly string[];
  requiredPermissions: readonly string[];
  approvalRequired: boolean;
}

/** The composer reaches ONLY already-constructed authorities + the read-model
 *  assembler deps. It constructs NOTHING itself (§10). */
export interface AgentRuntimeDeps {
  store: DataStorePort;
  runs: RunRegistry;
  events: EventStore;
  approvals: ApprovalStore;
  registry: ToolRegistry;
  operator: ToolPlaneOperator;
  /** Reused F56 read-model assembler deps (never a second context plane). */
  cognitive: CognitiveContextDeps;
}

export interface AgentRunParams {
  /** The authenticated principal — the ONLY tenant/actor authority (§7). null => DENY. */
  principal: Principal | null;
  traceId: string;
  profile: AgentProfile;
  objective: string;
  requestText?: string;
  refs?: CognitiveResolveRefs;
  idempotencyKey?: string;
  /** Present when resuming a run paused on WAITING_APPROVAL. */
  approvalId?: string;
  /** Optional caller-supplied stamp (a runtime clock is used only when absent). */
  now?: string;
}

export interface AgentRunResult {
  ok: boolean;
  status: AgentRunStatus;
  tenantId: string;
  traceId: string;
  agentRunId: string;
  contextHash: string;
  run: AgentRun | null;
  response: AgentResponse | null;
  error: string | null;
}

type SliceCtx = TenantContext & { actorId?: string };

/* ----------------------------- small helpers ------------------------------ */

function trim(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** A governance issue tied to one plan step (a machine-readable deny code). */
interface GovernanceIssue {
  stepId: string;
  code: string;
  message: string;
}

/* --------------------------- the deterministic planner -------------------- */

/**
 * NO-LLM, deterministic planner. It materialises a PROPOSED Goal + Plan from the
 * profile's plan template + the run identity — content-addressed ids (no clock,
 * no randomness) so the same objective over the same context replays identically.
 * The output is ALWAYS a proposal: it is never executed here; governance + the
 * orchestration loop decide. A future LLM planner would replace only this function
 * and remain subject to the SAME governance gate.
 */
function proposePlan(
  profile: AgentProfile,
  tenantId: string,
  objective: string,
  contextHash: string,
): { goal: Goal; plan: Plan } {
  const goalId = plannerGoalIdFor(tenantId, profile.profileId, objective, contextHash);
  const steps: PlanStep[] = (profile.planTemplate as AgentPlanStepTemplate[]).map((t, i) => ({
    stepId: `step_${i + 1}`,
    toolId: t.toolId,
    input: t.input && typeof t.input === "object" ? t.input : {},
    // A deterministic, ordered chain unless the template declares explicit deps.
    dependsOn: Array.isArray(t.dependsOn) ? [...t.dependsOn] : i > 0 ? [`step_${i}`] : [],
    dataRefs: Array.isArray(t.dataRefs) ? t.dataRefs.map((r) => ({ param: r.param, ref: r.ref })) : [],
  }));
  const planId = plannerPlanIdFor(goalId, profile.planTemplate);
  const goal: Goal = {
    goalId,
    objective,
    limits: { maxSteps: profile.limits.maxSteps, maxCycles: profile.limits.maxCycles },
  };
  return { goal, plan: { planId, goalId, steps } };
}

/* ------------------------------- governance ------------------------------- */

/**
 * The DETERMINISTIC governance gate (§5/§9/§11): it decides whether a PROPOSED plan
 * may become an ACTION. It intersects the profile ceiling with the authenticated
 * principal's scopes and the tool plane's real descriptors, clamps the loop limits
 * to the profile budget, and returns every offending step. Fail-closed: any issue
 * means the plan is BLOCKED, never partially executed, and never widens a grant.
 */
function governPlan(
  profile: AgentProfile,
  principalScopes: readonly string[],
  descriptors: Map<string, ToolDescriptorView>,
  goal: Goal,
  plan: Plan,
): { ok: boolean; issues: GovernanceIssue[]; clampedGoal: Goal; approvalAboveRiskRequired: boolean } {
  const issues: GovernanceIssue[] = [];

  // Structural integrity first (the single F10 validators, reused).
  const goalCheck = validateGoal(goal);
  const planCheck = validatePlan(plan);
  if (!goalCheck.ok) issues.push({ stepId: "*", code: "INVALID_GOAL", message: goalCheck.errors[0] ?? "invalid goal" });
  if (!planCheck.ok) issues.push({ stepId: "*", code: "INVALID_PLAN", message: planCheck.errors[0] ?? "invalid plan" });

  const allowed = new Set(profile.allowedTools);
  const caps = new Set(profile.capabilities);
  const profileScopes = new Set(profile.allowedScopes);
  const holderScopes = new Set(principalScopes);
  let approvalAboveRiskRequired = false;
  const ceilingRank = riskRank(profile.riskPolicy.maxRiskClass);

  for (const step of plan.steps) {
    if (!allowed.has(step.toolId)) {
      issues.push({ stepId: step.stepId, code: "TOOL_NOT_ALLOWED", message: `tool '${step.toolId}' is not in the profile's allowedTools` });
    }
    const d = descriptors.get(step.toolId);
    if (!d) {
      issues.push({ stepId: step.stepId, code: "TOOL_NOT_AVAILABLE", message: `tool '${step.toolId}' is not discoverable for this tenant` });
      continue;
    }
    // risk ceiling (fail closed on an unknown band).
    if (!isRiskWithin(d.riskClass, profile.riskPolicy.maxRiskClass) || riskRank(d.riskClass) > ceilingRank) {
      issues.push({ stepId: step.stepId, code: "RISK_EXCEEDED", message: `tool '${step.toolId}' risk ${d.riskClass} exceeds ceiling ${profile.riskPolicy.maxRiskClass}` });
    }
    // agent may only NARROW capabilities: every tool capability must be within the profile.
    for (const cap of d.capabilities) {
      if (!caps.has(cap)) issues.push({ stepId: step.stepId, code: "CAPABILITY_EXCEEDED", message: `tool capability '${cap}' is outside the profile capabilities` });
    }
    // permission tokens the tool requires must be in BOTH the profile scopes and the principal scopes.
    for (const perm of d.requiredPermissions) {
      if (!profileScopes.has(perm)) issues.push({ stepId: step.stepId, code: "PROFILE_SCOPE_EXCEEDED", message: `required permission '${perm}' is outside the profile allowedScopes` });
      if (!holderScopes.has(perm)) issues.push({ stepId: step.stepId, code: "SCOPE_DENIED", message: `principal does not hold required permission '${perm}'` });
    }
    // agent-level approval if the step's band exceeds the "require approval above" line.
    const abv = profile.riskPolicy.requireApprovalAboveRisk;
    if (abv && riskRank(d.riskClass) > riskRank(abv)) approvalAboveRiskRequired = true;
  }

  // Clamp the loop budget to the profile ceiling (a plan never raises its own limits).
  const clampedGoal: Goal = {
    ...goal,
    limits: {
      maxSteps: Math.min(goal.limits.maxSteps, profile.limits.maxSteps, profile.limits.maxToolCalls),
      maxCycles: Math.min(goal.limits.maxCycles, profile.limits.maxCycles),
    },
  };

  return { ok: issues.length === 0, issues, clampedGoal, approvalAboveRiskRequired };
}

/* ------------------------------ persistence ------------------------------- */

function toStepView(s: StepResultView): AgentRun["steps"][number] {
  return { stepId: s.stepId, toolId: s.toolId, state: s.state, runId: s.runId, executionId: s.executionId, ...(s.output !== undefined ? { output: s.output } : {}), ...(s.error !== undefined ? { error: s.error } : {}) };
}

async function loadAgentRun(store: DataStorePort, ctx: SliceCtx, agentRunId: string): Promise<AgentRun | null> {
  try {
    const run = await store.getRun(ctx, agentRunId); // tenant-gated
    const rec = run.result as AgentRun | undefined;
    return rec && rec.recordType === AGENT_RUN_RECORD_TYPE ? rec : null;
  } catch {
    return null;
  }
}

/* ------------------------------- response --------------------------------- */

function buildProposedActions(plan: Plan | null, descriptors: Map<string, ToolDescriptorView>): AgentProposedAction[] {
  if (!plan) return [];
  return plan.steps.map((s) => {
    const d = descriptors.get(s.toolId);
    return {
      stepId: s.stepId,
      toolId: s.toolId,
      description: d ? d.description : `tool ${s.toolId}`,
      riskClass: d ? d.riskClass : "UNKNOWN",
      requiresApproval: d ? d.approvalRequired : false,
    };
  });
}

function summarize(rec: AgentRun): string {
  const completed = rec.steps.filter((s) => s.state === "COMPLETED").length;
  const total = rec.steps.length;
  return `agent '${rec.profileId}' status=${rec.status} objective="${rec.objective}" steps=${completed}/${total}${rec.error ? ` error=${rec.error}` : ""}`;
}

function buildResponse(rec: AgentRun, proposedActions: AgentProposedAction[]): AgentResponse {
  const required = rec.status === "WAITING_APPROVAL";
  return {
    response: summarize(rec),
    agentRunId: rec.agentRunId,
    status: rec.status,
    contextHash: rec.contextHash,
    provenance: { tenantId: rec.tenantId, actorId: rec.actorId, traceId: rec.traceId, contextHash: rec.contextHash },
    proposedActions,
    requiredApproval: { required, approvalId: required ? rec.approvalId : null },
    terminationReason: rec.terminationReason,
  };
}

/* ----------------------------- verification (§14) -------------------------- */

/**
 * Deterministic, evidence-based verification. A run SUCCEEDS only if every check
 * holds over the reused ExecutionProof + the orchestration outcome. NO field is
 * trusted from a model; an unproven check fails closed.
 */
function verifyRun(
  orchResult: OrchestrationResult,
  tenantId: string,
  contextHash: string,
  recordedContextHash: string,
): AgentVerification {
  const proof = orchResult.proof;
  const checks = {
    proofPresent: proof !== null && proof !== undefined,
    tenantMatch: !!proof && proof.tenantId === tenantId,
    finalized: !!proof && proof.finalized === true,
    statusCompleted: orchResult.status === "COMPLETE" && !!proof && proof.status === "COMPLETED",
    allStepsCompleted: orchResult.steps.length > 0 && orchResult.steps.every((s) => s.state === "COMPLETED"),
    contextHashMatch: contextHash === recordedContextHash && contextHash.length > 0,
  };
  const firstFailed = (Object.keys(checks) as (keyof typeof checks)[]).find((k) => !checks[k]);
  return { verified: firstFailed === undefined, checks, reason: firstFailed ? `VERIFICATION_FAILED:${firstFailed}` : null };
}

/* ----------------------------- run mapping -------------------------------- */

function mapOrchestrationStatus(result: OrchestrationResult): { status: AgentRunStatus; termination: AgentTerminationReason | null } {
  switch (result.status) {
    case "COMPLETE":
      return { status: "VERIFYING", termination: null };
    case "WAITING":
      return { status: "WAITING_APPROVAL", termination: null };
    case "BLOCKED": {
      const term: AgentTerminationReason = result.error === "MAX_STEPS_EXCEEDED" || result.error === "MAX_CYCLES_EXCEEDED" ? "MAX_STEPS" : "BLOCKED";
      return { status: "BLOCKED", termination: term };
    }
    case "STOPPED":
      return { status: "BLOCKED", termination: "CANCELLED" };
    case "REFUSED":
      return { status: "FAILED", termination: "FAILED" };
    case "FAILED":
    default:
      return { status: "FAILED", termination: "FAILED" };
  }
}

/* ================================ runAgent ================================ */

export async function runAgent(deps: AgentRuntimeDeps, params: AgentRunParams): Promise<AgentRunResult> {
  const principal = params.principal;
  const traceId = trim(params.traceId) || "trace-unknown";
  // The CONTEXT stamp must be stable across a replay so the content-addressed
  // contextHash (and therefore the agentRunId) does not drift: a caller-supplied
  // value pins it; otherwise it stays null (excluded from the hash core's clock).
  // The record's own durable createdAt/updatedAt use the runtime clock (never hashed).
  const contextAssembledAt = trim(params.now) || null;
  const recStamp = nowIso();

  const failFast = (status: AgentRunStatus, error: string): AgentRunResult => ({
    ok: false,
    status,
    tenantId: principal ? principal.tenantId : "",
    traceId,
    agentRunId: "",
    contextHash: "",
    run: null,
    response: null,
    error,
  });

  // Stage 0 — identity is the ONLY tenant authority (§7).
  if (!principal) return failFast("BLOCKED", "AUTH_REQUIRED");
  const tenantId = principal.tenantId;
  const actorId = principal.actorId;
  if (!trim(tenantId) || !trim(actorId)) return failFast("BLOCKED", "AUTH_REQUIRED");
  const ctx: SliceCtx = { tenantId, traceId, actorId };

  // Stage 1 — fail-closed profile + objective validation (a malformed profile is
  // never a licence to run with defaults).
  const pv = validateAgentProfile(params.profile);
  if (!pv.ok) return failFast("BLOCKED", pv.errors[0] ?? "AGENT_PROFILE_INVALID");
  const objective = trim(params.objective);
  if (!objective || objective.length > 4000) return failFast("BLOCKED", "AGENT_OBJECTIVE_INVALID");
  const profile = params.profile;

  // Stage 2 — the real CognitiveContext (tenant-bound, deterministic, NO-LLM).
  const cRes = await assembleCognitiveContext(deps.cognitive, {
    principal,
    traceId,
    requestText: trim(params.requestText) || objective,
    refs: params.refs,
    assembledAt: contextAssembledAt,
  });
  if (!cRes.ok) return failFast("BLOCKED", cRes.code);
  const contextHash = cRes.context.contextHash;

  // Stage 3 — resolve the content-addressed run id + existing record (idempotent
  // replay / resume) BEFORE any durable write.
  const agentRunId = agentRunIdFor({ tenantId, profileId: profile.profileId, objective, contextHash, idempotencyKey: params.idempotencyKey ?? null });
  const descriptors = deps.operator.discover({ tenantId }) as unknown as ToolDescriptorView[];
  const descriptorMap = new Map<string, ToolDescriptorView>(descriptors.map((d) => [d.toolId, d]));

  const persist = async (rec: AgentRun): Promise<void> => {
    rec.updatedAt = nowIso();
    await deps.store.updateRun(ctx, rec.agentRunId, { result: rec });
  };
  const setResult = (rec: AgentRun, status: AgentRunStatus): boolean => {
    const t = transitionAgentRun(rec.status, status);
    if (t.ok) rec.status = status;
    return t.ok;
  };

  const existing = await loadAgentRun(deps.store, ctx, agentRunId);

  // Replay: a settled run returns its persisted view — nothing is re-executed (§21).
  if (existing && isTerminalAgentRunStatus(existing.status)) {
    const res: AgentRunResult = {
      ok: existing.status === "SUCCEEDED",
      status: existing.status,
      tenantId,
      traceId,
      agentRunId,
      contextHash,
      run: existing,
      response: buildResponse(existing, buildProposedActions(existing.governedPlan ?? existing.proposedPlan, descriptorMap)),
      error: existing.error,
    };
    return res;
  }

  // Resume: a WAITING_APPROVAL run continues from its FROZEN governed plan (never
  // re-planned), gated on the real approval status (§21 no partial mutation).
  if (existing && existing.status === "WAITING_APPROVAL") {
    return resumeApprovedRun(deps, ctx, existing, descriptorMap);
  }

  // ---- fresh run --------------------------------------------------------------
  const { goal, plan } = proposePlan(profile, tenantId, objective, contextHash);

  // Create the governed run (the durable AgentRun host) + CREATED initial record.
  const initial: AgentRun = {
    recordType: AGENT_RUN_RECORD_TYPE,
    agentRunId,
    tenantId,
    actorId,
    traceId,
    profileId: profile.profileId,
    objective,
    autonomy: profile.autonomy,
    contextHash,
    status: "CREATED",
    goal: null,
    proposedPlan: null,
    governedPlan: null,
    steps: [],
    result: null,
    executionProof: null,
    orchestrationRunId: null,
    approvalId: null,
    terminationReason: null,
    verification: null,
    error: null,
    createdAt: recStamp,
    updatedAt: recStamp,
    provenance: { tenantId, actorId, traceId, contextHash, source: "AgentRuntime", noLlmUsed: true },
  };

  await deps.runs.create(ctx, { taskClass: "L0_DIRECT", actorId, toolName: `agent:${profile.profileId}`, runId: agentRunId });
  await deps.store.updateRun(ctx, agentRunId, { result: initial });
  await deps.runs.queue(ctx, agentRunId);
  await deps.runs.start(ctx, agentRunId);
  const rec = initial;
  setResult(rec, "PLANNING");
  rec.goal = goal;
  rec.proposedPlan = plan;
  await persist(rec);

  // Stage 4 — governance decides whether the PROPOSAL may become an ACTION (§5).
  const gov = governPlan(profile, principal.scopes, descriptorMap, goal, plan);
  if (!gov.ok) {
    const first = gov.issues[0];
    rec.error = first ? first.code : "PLAN_REFUSED";
    rec.terminationReason = "DENIED";
    setResult(rec, "BLOCKED");
    await deps.store.updateRun(ctx, agentRunId, { result: rec });
    await deps.runs.fail(ctx, agentRunId, { reason: rec.error });
    return resultFromRec(false, ctx, rec, descriptorMap, first ? first.message : "plan refused");
  }
  rec.governedPlan = plan;
  // Persist the GOVERNED (clamped) goal so a later resume replays the frozen plan
  // the approval actually authorized — never a re-derived one.
  rec.goal = gov.clampedGoal;

  // Stage 5 — autonomy + approval gate (§12).
  const proposeOnly = profile.autonomy === "NONE" || profile.autonomy === "PROPOSE";
  const gateRequired = profile.autonomy === "APPROVED" || gov.approvalAboveRiskRequired;

  if (proposeOnly) {
    // Planning responsibility succeeded, but execution is autonomously forbidden:
    // a durable, evidence-bearing halt — never a silent stop (§13).
    rec.terminationReason = "USER_REQUIRED";
    setResult(rec, "BLOCKED");
    await deps.store.updateRun(ctx, agentRunId, { result: rec });
    await deps.runs.fail(ctx, agentRunId, { reason: "AUTONOMY_PROPOSE_ONLY" });
    return resultFromRec(false, ctx, rec, descriptorMap, "AUTONOMY_PROPOSE_ONLY");
  }

  if (gateRequired) {
    const apId = trim(params.approvalId);
    if (apId) {
      const st = await deps.approvals.status(ctx, apId);
      if (st === "REJECTED" || st === "EXPIRED") {
        rec.approvalId = apId;
        rec.error = st === "REJECTED" ? "APPROVAL_REJECTED" : "APPROVAL_EXPIRED";
        rec.terminationReason = "DENIED";
        setResult(rec, "FAILED");
        await deps.store.updateRun(ctx, agentRunId, { result: rec });
        await deps.runs.fail(ctx, agentRunId, { reason: rec.error });
        return resultFromRec(false, ctx, rec, descriptorMap, rec.error);
      }
      if (st !== "APPROVED") {
        rec.approvalId = apId;
        setResult(rec, "WAITING_APPROVAL");
        await persist(rec); // run stays RUNNING (resumable)
        return resultFromRec(false, ctx, rec, descriptorMap, "APPROVAL_PENDING");
      }
      // APPROVED -> fall through to execution.
      rec.approvalId = apId;
    } else {
      const approval = await deps.approvals.request(ctx, { toolId: `agent:${profile.profileId}`, actorId, runId: agentRunId });
      rec.approvalId = approval.approvalId;
      setResult(rec, "WAITING_APPROVAL");
      await persist(rec);
      return resultFromRec(false, ctx, rec, descriptorMap, "APPROVAL_REQUIRED");
    }
  }

  // Stage 6 — execute through the SINGLE governed loop (reused runOrchestration).
  return executeAndVerify(deps, ctx, rec, gov.clampedGoal, rec.governedPlan as Plan, descriptorMap, params.approvalId);
}

/* --------------------------- resume (approved) ---------------------------- */

async function resumeApprovedRun(
  deps: AgentRuntimeDeps,
  ctx: SliceCtx,
  rec: AgentRun,
  descriptorMap: Map<string, ToolDescriptorView>,
): Promise<AgentRunResult> {
  const apId = rec.approvalId ?? undefined;
  if (apId) {
    const st = await deps.approvals.status(ctx, apId);
    if (st === "REJECTED" || st === "EXPIRED") {
      rec.error = st === "REJECTED" ? "APPROVAL_REJECTED" : "APPROVAL_EXPIRED";
      rec.terminationReason = "DENIED";
      setResultOf(rec, "FAILED");
      await deps.store.updateRun(ctx, rec.agentRunId, { result: rec });
      await deps.runs.fail(ctx, rec.agentRunId, { reason: rec.error });
      return resultFromRec(false, ctx, rec, descriptorMap, rec.error);
    }
    if (st !== "APPROVED") {
      return resultFromRec(false, ctx, rec, descriptorMap, "APPROVAL_PENDING");
    }
  }
  const governedPlan = rec.governedPlan ?? rec.proposedPlan;
  const goal = rec.goal; // already governance-clamped at proposal time
  if (!governedPlan || !goal) {
    rec.error = "PLAN_NOT_RESUMABLE";
    rec.terminationReason = "FAILED";
    setResultOf(rec, "FAILED");
    await deps.store.updateRun(ctx, rec.agentRunId, { result: rec });
    await deps.runs.fail(ctx, rec.agentRunId, { reason: rec.error });
    return resultFromRec(false, ctx, rec, descriptorMap, rec.error);
  }
  return executeAndVerify(deps, ctx, rec, goal, governedPlan, descriptorMap, apId);
}

function discoverDescriptors(deps: AgentRuntimeDeps, tenantId: string): Map<string, ToolDescriptorView> {
  const descriptors = deps.operator.discover({ tenantId }) as unknown as ToolDescriptorView[];
  return new Map(descriptors.map((d) => [d.toolId, d]));
}

/**
 * Resolve a WAITING_APPROVAL agent run's human approval and continue it. The
 * approval is resolved through the SINGLE ApprovalStore; the run then resumes its
 * frozen governed plan (approved) or fails (rejected/expired). No re-planning, no
 * re-governance — the approval authorizes EXACTLY the plan that was proposed.
 */
export async function approveAgentRun(
  deps: AgentRuntimeDeps,
  params: { principal: Principal | null; traceId: string; agentRunId: string; decision: "APPROVED" | "REJECTED" },
): Promise<AgentRunResult> {
  const principal = params.principal;
  const traceId = trim(params.traceId) || "trace-unknown";
  if (!principal) {
    return { ok: false, status: "BLOCKED", tenantId: "", traceId, agentRunId: trim(params.agentRunId), contextHash: "", run: null, response: null, error: "AUTH_REQUIRED" };
  }
  const ctx: SliceCtx = { tenantId: principal.tenantId, traceId, actorId: principal.actorId };
  const rec = await loadAgentRun(deps.store, ctx, trim(params.agentRunId));
  if (!rec) {
    return { ok: false, status: "BLOCKED", tenantId: ctx.tenantId, traceId, agentRunId: trim(params.agentRunId), contextHash: "", run: null, response: null, error: "AGENT_RUN_NOT_FOUND" };
  }
  const descriptorMap = discoverDescriptors(deps, ctx.tenantId);
  if (isTerminalAgentRunStatus(rec.status)) {
    return resultFromRec(rec.status === "SUCCEEDED", ctx, rec, descriptorMap, rec.error);
  }
  if (rec.status !== "WAITING_APPROVAL") {
    return resultFromRec(false, ctx, rec, descriptorMap, "NOT_AWAITING_APPROVAL");
  }
  if (!rec.approvalId) {
    return resultFromRec(false, ctx, rec, descriptorMap, "APPROVAL_NOT_FOUND");
  }
  try {
    await deps.approvals.resolve(ctx, rec.approvalId, params.decision);
  } catch {
    return resultFromRec(false, ctx, rec, descriptorMap, "APPROVAL_SETTLED");
  }
  return resumeApprovedRun(deps, ctx, rec, descriptorMap);
}

function setResultOf(rec: AgentRun, status: AgentRunStatus): boolean {
  const t = transitionAgentRun(rec.status, status);
  if (t.ok) rec.status = status;
  return t.ok;
}

/* --------------------------- execute + verify ----------------------------- */

async function executeAndVerify(
  deps: AgentRuntimeDeps,
  ctx: SliceCtx,
  rec: AgentRun,
  goal: Goal,
  plan: Plan,
  descriptorMap: Map<string, ToolDescriptorView>,
  approvalId: string | undefined,
): Promise<AgentRunResult> {
  setResultOf(rec, "EXECUTING");
  await persistRun(deps, ctx, rec);

  // Compose the SINGLE existing governed loop with the SAME injected authorities.
  const orchDeps: OrchestrationDeps = {
    store: deps.store,
    runs: deps.runs,
    events: deps.events,
    approvals: deps.approvals,
    registry: deps.registry,
    operator: deps.operator,
    resolveTenant: () => ctx.tenantId, // server-controlled tenant (never a client value)
  };
  const orchReq: OrchestrationRequest = {
    goal,
    plan,
    context: {
      traceId: ctx.traceId,
      actorId: ctx.actorId ?? "",
      idempotencyKey: rec.agentRunId,
      approvalId: approvalId && approvalId.trim() ? approvalId : undefined,
    },
  };

  let orchResult: OrchestrationResult;
  try {
    orchResult = await runOrchestration(orchDeps, orchReq);
  } catch {
    rec.error = "ORCHESTRATION_ERROR";
    rec.terminationReason = "FAILED";
    setResultOf(rec, "FAILED");
    await persistRun(deps, ctx, rec);
    await deps.runs.fail(ctx, rec.agentRunId, { reason: rec.error });
    return resultFromRec(false, ctx, rec, descriptorMap, rec.error);
  }

  rec.steps = orchResult.steps.map(toStepView);
  rec.orchestrationRunId = orchResult.parentRunId;
  rec.executionProof = orchResult.proof;
  rec.result = { status: orchResult.status, decision: orchResult.decision };

  const mapped = mapOrchestrationStatus(orchResult);

  if (mapped.status === "WAITING_APPROVAL") {
    // A step-level approval halted the governed loop; carry its approval id.
    if (orchResult.approvalId) rec.approvalId = orchResult.approvalId;
    setResultOf(rec, "WAITING_APPROVAL");
    await persistRun(deps, ctx, rec); // run stays RUNNING (resumable)
    return resultFromRec(false, ctx, rec, descriptorMap, "APPROVAL_REQUIRED");
  }

  if (mapped.status === "VERIFYING") {
    setResultOf(rec, "VERIFYING");
    const verification = verifyRun(orchResult, ctx.tenantId, rec.contextHash, rec.contextHash);
    rec.verification = verification;
    if (verification.verified) {
      rec.terminationReason = "SUCCESS";
      setResultOf(rec, "SUCCEEDED");
      await deps.store.updateRun(ctx, rec.agentRunId, { result: rec });
      await deps.runs.complete(ctx, rec.agentRunId, { goalId: goal.goalId }, rec);
      return resultFromRec(true, ctx, rec, descriptorMap, null);
    }
    rec.error = verification.reason ?? "VERIFICATION_FAILED";
    rec.terminationReason = "VERIFICATION_FAILED";
    setResultOf(rec, "FAILED");
    await deps.store.updateRun(ctx, rec.agentRunId, { result: rec });
    await deps.runs.fail(ctx, rec.agentRunId, { reason: rec.error });
    return resultFromRec(false, ctx, rec, descriptorMap, rec.error);
  }

  // BLOCKED / FAILED terminal mapping.
  rec.status = "EXECUTING"; // settle source for a legal transition below
  if (mapped.status === "BLOCKED") {
    setResultOf(rec, "BLOCKED");
    rec.terminationReason = mapped.termination;
    rec.error = orchResult.error ?? "ORCHESTRATION_BLOCKED";
    await deps.store.updateRun(ctx, rec.agentRunId, { result: rec });
    await deps.runs.fail(ctx, rec.agentRunId, { reason: rec.error });
    return resultFromRec(false, ctx, rec, descriptorMap, rec.error);
  }
  // FAILED
  setResultOf(rec, "FAILED");
  rec.terminationReason = "FAILED";
  rec.error = orchResult.error ?? "TOOL_FAILURE";
  await deps.store.updateRun(ctx, rec.agentRunId, { result: rec });
  await deps.runs.fail(ctx, rec.agentRunId, { reason: rec.error });
  return resultFromRec(false, ctx, rec, descriptorMap, rec.error);
}

async function persistRun(deps: AgentRuntimeDeps, ctx: SliceCtx, rec: AgentRun): Promise<void> {
  rec.updatedAt = nowIso();
  await deps.store.updateRun(ctx, rec.agentRunId, { result: rec });
}

function resultFromRec(
  ok: boolean,
  ctx: SliceCtx,
  rec: AgentRun,
  descriptorMap: Map<string, ToolDescriptorView>,
  error: string | null,
): AgentRunResult {
  return {
    ok,
    status: rec.status,
    tenantId: ctx.tenantId,
    traceId: ctx.traceId,
    agentRunId: rec.agentRunId,
    contextHash: rec.contextHash,
    run: rec,
    response: buildResponse(rec, buildProposedActions(rec.governedPlan ?? rec.proposedPlan, descriptorMap)),
    error: error ?? rec.error,
  };
}

/* ============================ read / cancel ============================== */

/** Read one tenant-gated AgentRun (a projection over the single DataStorePort). */
export async function getAgentRun(deps: AgentRuntimeDeps, ctx: SliceCtx, agentRunId: string): Promise<AgentRun | null> {
  return loadAgentRun(deps.store, ctx, trim(agentRunId));
}

/** Cancel an unsettled AgentRun through the AUTHORITY cancel path (RUNNING ->
 *  CANCEL_REQUESTED -> CANCELLED). A terminal run is never resurrected (§21). */
export async function cancelAgentRun(deps: AgentRuntimeDeps, ctx: SliceCtx, agentRunId: string): Promise<AgentRunResult> {
  const rec = await loadAgentRun(deps.store, ctx, trim(agentRunId));
  if (!rec) {
    return { ok: false, status: "BLOCKED", tenantId: ctx.tenantId, traceId: ctx.traceId, agentRunId: trim(agentRunId), contextHash: "", run: null, response: null, error: "AGENT_RUN_NOT_FOUND" };
  }
  if (isTerminalAgentRunStatus(rec.status)) {
    const descriptors = deps.operator.discover({ tenantId: ctx.tenantId }) as unknown as ToolDescriptorView[];
    const dm = new Map(descriptors.map((d) => [d.toolId, d]));
    return { ok: true, status: rec.status, tenantId: ctx.tenantId, traceId: ctx.traceId, agentRunId: rec.agentRunId, contextHash: rec.contextHash, run: rec, response: buildResponse(rec, buildProposedActions(rec.governedPlan ?? rec.proposedPlan, dm)), error: rec.error };
  }
  if (!setResultOf(rec, "CANCELLED")) {
    return { ok: false, status: rec.status, tenantId: ctx.tenantId, traceId: ctx.traceId, agentRunId: rec.agentRunId, contextHash: rec.contextHash, run: rec, response: null, error: "ILLEGAL_AGENT_TRANSITION" };
  }
  rec.terminationReason = "CANCELLED";
  await deps.store.updateRun(ctx, rec.agentRunId, { result: rec });
  await deps.runs.requestCancel(ctx, rec.agentRunId);
  await deps.runs.confirmCancel(ctx, rec.agentRunId);
  return { ok: false, status: "CANCELLED", tenantId: ctx.tenantId, traceId: ctx.traceId, agentRunId: rec.agentRunId, contextHash: rec.contextHash, run: rec, response: buildResponse(rec, buildProposedActions(rec.governedPlan ?? rec.proposedPlan, new Map())), error: null };
}
