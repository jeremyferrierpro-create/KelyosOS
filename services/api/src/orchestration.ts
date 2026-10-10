// services/api/orchestration — FOUNDATION-10 DETERMINISTIC MULTI-STEP RUNTIME.
// Evolves the single-step application chain into a governed cycle:
//   GOAL -> TASK -> PLAN -> STEPS -> DEPENDENCIES -> DECISION -> EXECUTION ->
//   OBSERVATION -> REASSESSMENT -> ... -> COMPLETE / FAIL / BLOCKED / WAIT.
//
// NO-LLM-FIRST is absolute: this module performs no model call, no network, no
// dynamic code, and fixes aiGateway to "NOT_CALLED". It reuses the ONE existing
// authority chain (RunRegistry / EventStore / ApprovalStore / DataStorePort) and
// reaches the tool plane ONLY through the Operator (which delegates to the sole
// ToolExecutor). It adds NO parallel gateway/executor/EventStore/RunRegistry:
//   * each step is a normal governed tool execution (its own child run + events);
//   * every Observation is journalled on the parent run via the canonical
//     EventStore (migration 0006 event type `orchestration.observation`);
//   * step idempotence is DURABLE: a step carries a deterministic idempotency
//     key `${goalId}:${stepId}`, so a COMPLETED step's child run is replayed by
//     the executor and NEVER re-executed;
//   * STOP is a CONTROL ACTION that halts the current cycle WITHOUT converting
//     any resource to CANCELLED (it is never a step state nor a run cancel).

import { createHash } from "node:crypto";
import {
  ApprovalStore,
  DataError,
  EventStore,
  RunRegistry,
  isTerminal,
  nowIso,
  type DataStorePort,
  type TenantContext,
} from "@kelyos/data";
import {
  ToolError,
  ToolRegistry,
  idempotentRunId,
  type ToolPlaneOperator,
  type ToolCallContext,
} from "@kelyos/tools";
import {
  allowedStepTransitions,
  isTerminalStepState,
  newTaskId,
  validateGoal,
  validatePlan,
  type Decision,
  type DecisionAction,
  type ExecutionProof,
  type Goal,
  type Observation,
  type ObservationOutcome,
  type ObservationType,
  type OrchestrationErrorCode,
  type Plan,
  type PlanStep,
  type StepState,
} from "@kelyos/contracts";
import { resolveStepInput, type StepOutputs } from "./data-reference.js";

const ORCH_SCOPE = "orchestration";
const ORCH_EVENT = "orchestration.observation";

export interface OrchestrationContext {
  traceId: string;
  actorId: string;
  idempotencyKey?: string;
  /** Present when resuming a plan paused on a WAITING_APPROVAL step. */
  approvalId?: string;
}

export interface OrchestrationRequest {
  goal: Goal;
  plan: Plan;
  context: OrchestrationContext;
}

/** Optional control surface for the STOP action (deterministic test hook). */
export interface OrchestrationControl {
  /** Checked at the top of each cycle; true => halt WITHOUT cancelling. */
  shouldStop?(): boolean;
}

export interface OrchestrationDeps {
  store: DataStorePort;
  runs: RunRegistry;
  events: EventStore;
  approvals: ApprovalStore;
  registry: ToolRegistry;
  operator: ToolPlaneOperator;
  resolveTenant(actorId: string): string | null;
}

export interface StepResultView {
  stepId: string;
  toolId: string;
  state: StepState;
  runId: string | null;
  executionId: string | null;
  output?: unknown;
  error?: string;
}

export interface OrchestrationResult {
  ok: boolean;
  traceId: string;
  tenantId: string;
  goalId: string;
  taskId: string;
  planId: string;
  parentRunId: string | null;
  status: "COMPLETE" | "FAILED" | "BLOCKED" | "WAITING" | "STOPPED" | "REFUSED";
  decision: Decision;
  steps: StepResultView[];
  observations: Observation[];
  proof: ExecutionProof | null;
  aiGateway: "NOT_CALLED";
  approvalId?: string;
  error?: OrchestrationErrorCode;
  replay?: boolean;
}

// -- helpers -----------------------------------------------------------------

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.keys(value as Record<string, unknown>)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

function planHash(goal: Goal, plan: Plan): string {
  return createHash("sha256").update(`${canonical(goal)}|${canonical(plan)}`).digest("hex");
}

interface StepRuntime {
  step: PlanStep;
  state: StepState;
  runId: string | null;
  executionId: string | null;
  output?: unknown;
  error?: string;
}

// -- the engine --------------------------------------------------------------

export async function runOrchestration(
  deps: OrchestrationDeps,
  req: OrchestrationRequest,
  control: OrchestrationControl = {},
): Promise<OrchestrationResult> {
  // Stage 1: fail-closed structural validation (goal + plan shape + integrity).
  const goalCheck = validateGoal(req.goal);
  const planCheck = validatePlan(req.plan);
  if (!goalCheck.ok || !planCheck.ok) {
    return refuse(req, "", "INVALID_PLAN", (goalCheck.errors[0] ?? planCheck.errors[0] ?? "invalid goal/plan"), "INVALID_GOAL");
  }

  // Stage 2: server-controlled tenant (never a client tenant).
  const tenantId = deps.resolveTenant(req.context.actorId);
  if (!tenantId) {
    return refuse(req, "", "TENANT_DENY", "No server-provisioned tenant for this actor.", "TENANT_DENY");
  }
  const ctx: TenantContext = { tenantId, traceId: req.context.traceId, actorId: req.context.actorId };
  const goal = req.goal;
  const plan = req.plan;
  const taskId = newTaskId();

  // FOUNDATION-12: the tenant row must physically exist BEFORE any durable,
  // tenant-referencing write. Stage 3 reserves an idempotency key whose table
  // FK-references tenants; the in-memory backend tolerates the absent parent, a
  // real PostgreSQL rejects it (application_idempotency_tenant_id_fkey). runs.create
  // ensures the tenant later, which is too late here, so ensure it now (idempotent
  // upsert on both backends).
  // Stage 3: durable goal idempotence (conflict detection + settled replay).
  await deps.store.ensureTenant(tenantId);
  const goalKey = req.context.idempotencyKey ?? goal.goalId;
  const hash = planHash(goal, plan);
  const parentRunId = idempotentRunId(tenantId, `${ORCH_SCOPE}:${goalKey}`);
  const reserve = await deps.store.reserveIdempotency({
    tenantId,
    scope: ORCH_SCOPE,
    idempotencyKey: goalKey,
    requestHash: hash,
    runId: parentRunId,
    createdAt: nowIso(),
  });
  if (!reserve.created && reserve.existing.requestHash !== hash) {
    return refuse(req, tenantId, "INVALID_PLAN", "Goal idempotency key already used with a different plan.", "INVALID_PLAN");
  }
  const existingParent = await deps.store.findRun(tenantId, parentRunId);
  if (existingParent && isTerminal(existingParent.status)) {
    // The whole goal already settled: replay its persisted view, run nothing.
    const stored = (existingParent.result ?? {}) as { steps?: StepResultView[]; decision?: Decision; status?: OrchestrationResult["status"] };
    const proof = await buildProof(deps.store, ctx, parentRunId);
    return {
      ok: stored.status === "COMPLETE",
      traceId: req.context.traceId,
      tenantId,
      goalId: goal.goalId,
      taskId,
      planId: plan.planId,
      parentRunId,
      status: stored.status ?? "COMPLETE",
      decision: stored.decision ?? { action: "COMPLETE", reason: "REPLAY", stepId: null, cycle: 0 },
      steps: stored.steps ?? [],
      observations: [],
      proof,
      aiGateway: "NOT_CALLED",
      replay: true,
    };
  }

  // Stage 4: parent run (source of truth for the orchestration + events).
  const parent = await deps.runs.create(ctx, {
    taskClass: "L0_DIRECT",
    actorId: req.context.actorId,
    toolName: `orchestration:${plan.steps.length}`,
    runId: parentRunId,
    idempotencyKey: goalKey,
  });
  if (!isTerminal(parent.status)) {
    if (parent.status === "CREATED") await deps.runs.queue(ctx, parentRunId);
    if ((await deps.store.getRun(ctx, parentRunId)).status === "QUEUED") await deps.runs.start(ctx, parentRunId);
  }

  const runtimes: StepRuntime[] = plan.steps.map((s) => ({ step: s, state: "PENDING", runId: null, executionId: null }));
  const byId = new Map<string, StepRuntime>(runtimes.map((r) => [r.step.stepId, r]));
  const outputs: StepOutputs = new Map<string, { completed: boolean; output: unknown }>();
  // mutable view of outputs for the resolver:
  const outputMap = outputs as Map<string, { completed: boolean; output: unknown }>;
  const observations: Observation[] = [];

  const emit = async (
    type: ObservationType,
    outcome: ObservationOutcome,
    stepId: string | null,
    executionId: string | null,
    data: Record<string, unknown>,
  ): Promise<void> => {
    const obs: Observation = {
      traceId: req.context.traceId,
      goalId: goal.goalId,
      taskId,
      planId: plan.planId,
      stepId,
      executionId,
      type,
      outcome,
      data,
      timestamp: nowIso(),
    };
    observations.push(obs);
    await deps.events.append(ctx, parentRunId, ORCH_EVENT, obs as unknown as Record<string, unknown>);
  };

  let cycle = 0;
  let executed = 0;
  let finalAction: DecisionAction = "FAIL";
  let finalReason = "NO_PROGRESS";
  let finalLimit: "MAX_STEPS" | "MAX_CYCLES" | undefined;
  let status: OrchestrationResult["status"] = "FAILED";
  let approvalIdOut: string | undefined;
  let errorCodeOut: OrchestrationErrorCode | undefined;

  // eslint-disable-next-line no-constant-condition
  while (true) {
    cycle += 1;

    // STOP: halt the current cycle without converting anything to CANCELLED.
    if (control.shouldStop && control.shouldStop()) {
      finalAction = "STOP";
      finalReason = "STOPPED";
      status = "STOPPED";
      break;
    }

    // maxCycles guard (structured, never a silent loop).
    if (cycle > goal.limits.maxCycles) {
      finalAction = "BLOCKED";
      finalReason = "MAX_CYCLES_EXCEEDED";
      finalLimit = "MAX_CYCLES";
      status = "BLOCKED";
      errorCodeOut = "MAX_CYCLES_EXCEEDED";
      await emit("DECISION", "BLOCKED", null, null, { action: "BLOCKED", limit: "MAX_CYCLES" });
      break;
    }

    // select the next READY step in strict plan order (single-slot sequential).
    let ready: StepRuntime | null = null;
    for (const rt of runtimes) {
      if (rt.state !== "PENDING" && rt.state !== "READY") continue;
      const depsDone = rt.step.dependsOn.every((d) => byId.get(d)?.state === "COMPLETED");
      if (depsDone) {
        ready = rt;
        break;
      }
    }

    if (!ready) {
      const allTerminal = runtimes.every((rt) => isTerminalStepState(rt.state));
      const anyFailed = runtimes.some((rt) => rt.state === "FAILED");
      if (allTerminal && !anyFailed) {
        finalAction = "COMPLETE";
        finalReason = "ALL_STEPS_COMPLETED";
        status = "COMPLETE";
      } else if (allTerminal && anyFailed) {
        finalAction = "FAIL";
        finalReason = "A_STEP_FAILED";
        status = "FAILED";
        errorCodeOut = "TOOL_FAILURE";
      } else {
        finalAction = "FAIL";
        finalReason = "NO_PROGRESS";
        status = "FAILED";
        errorCodeOut = "NO_PROGRESS";
      }
      await emit("DECISION", finalAction === "COMPLETE" ? "OK" : "FAIL", null, null, { action: finalAction, reason: finalReason });
      break;
    }

    // maxSteps guard before executing (never a silent truncation).
    if (executed >= goal.limits.maxSteps) {
      finalAction = "BLOCKED";
      finalReason = "MAX_STEPS_EXCEEDED";
      finalLimit = "MAX_STEPS";
      status = "BLOCKED";
      errorCodeOut = "MAX_STEPS_EXCEEDED";
      await emit("DECISION", "BLOCKED", ready.step.stepId, null, { action: "BLOCKED", limit: "MAX_STEPS" });
      break;
    }

    const stepId = ready.step.stepId;
    // The step is eligible and within the execution budget: transition it to
    // READY now (a step blocked by a limit stays PENDING, never falsely READY).
    if (ready.state === "PENDING") applyTransition(ready, "READY");

    // approval pre-check (before any execution): sensitive steps WAIT, never run implicitly.
    let requiresApproval = false;
    try {
      requiresApproval = deps.registry.resolve(ctx, ready.step.toolId).def.requiresApproval;
    } catch (e) {
      const code = e instanceof ToolError ? e.code : "TOOL_FAILURE";
      ready.state = "FAILED";
      ready.error = code;
      finalAction = "FAIL";
      finalReason = code;
      status = "FAILED";
      errorCodeOut = "TOOL_FAILURE";
      await emit("STEP_FAILED", "FAIL", stepId, null, { toolId: ready.step.toolId, error: code });
      break;
    }

    if (requiresApproval) {
      const apId = req.context.approvalId;
      if (!apId) {
        const approval = await deps.approvals.request(ctx, { toolId: ready.step.toolId, actorId: req.context.actorId });
        applyTransition(ready, "WAITING_APPROVAL");
        approvalIdOut = approval.approvalId;
        finalAction = "WAIT";
        finalReason = "APPROVAL_REQUIRED";
        status = "WAITING";
        errorCodeOut = "APPROVAL_REQUIRED";
        await emit("STEP_WAITING", "WAIT", stepId, null, { approvalId: approval.approvalId, toolId: ready.step.toolId });
        await emit("DECISION", "WAIT", stepId, null, { action: "WAIT", reason: "APPROVAL_REQUIRED" });
        break;
      }
      const st = await deps.approvals.status(ctx, apId);
      if (st === "EXPIRED") {
        ready.state = "FAILED";
        ready.error = "APPROVAL_EXPIRED";
        finalAction = "FAIL";
        finalReason = "APPROVAL_EXPIRED";
        status = "FAILED";
        errorCodeOut = "APPROVAL_REQUIRED";
        await emit("STEP_FAILED", "FAIL", stepId, null, { error: "APPROVAL_EXPIRED" });
        break;
      }
      if (st === "REJECTED") {
        ready.state = "FAILED";
        ready.error = "APPROVAL_REJECTED";
        finalAction = "FAIL";
        finalReason = "APPROVAL_REJECTED";
        status = "FAILED";
        errorCodeOut = "APPROVAL_REQUIRED";
        await emit("STEP_FAILED", "FAIL", stepId, null, { error: "APPROVAL_REJECTED" });
        break;
      }
      if (st !== "APPROVED") {
        applyTransition(ready, "WAITING_APPROVAL");
        approvalIdOut = apId;
        finalAction = "WAIT";
        finalReason = "APPROVAL_PENDING";
        status = "WAITING";
        await emit("STEP_WAITING", "WAIT", stepId, null, { approvalId: apId });
        break;
      }
    }

    // resolve data references (fail-closed).
    const resolved = resolveStepInput(ready.step, outputMap);
    if (!resolved.ok) {
      ready.state = "FAILED";
      ready.error = resolved.error;
      finalAction = "FAIL";
      finalReason = resolved.error ?? "DATA_REF_UNRESOLVED";
      status = "FAILED";
      errorCodeOut = resolved.error;
      await emit("DATA_REF_FAILED", "FAIL", stepId, null, { error: resolved.error, detail: resolved.detail });
      await emit("STEP_FAILED", "FAIL", stepId, null, { error: resolved.error });
      break;
    }
    if (resolved.resolutions.length > 0) {
      await emit("DATA_REF_RESOLVED", "OK", stepId, null, { refs: resolved.resolutions.map((r) => r.ref) });
    }

    // execute via the SOLE authority chain (Operator -> ToolExecutor).
    applyTransition(ready, "RUNNING");
    executed += 1;
    const tcc: ToolCallContext = {
      tenantId,
      traceId: req.context.traceId,
      actorId: req.context.actorId,
      approvalId: requiresApproval ? req.context.approvalId : undefined,
      idempotencyKey: `${goal.goalId}:${stepId}`,
    };
    let outcome;
    try {
      outcome = await deps.operator.execute(tcc, ready.step.toolId, resolved.input ?? {});
    } catch (e) {
      const code = e instanceof ToolError || e instanceof DataError ? (e as { code: string }).code : "TOOL_FAILURE";
      ready.state = "FAILED";
      ready.error = code;
      finalAction = "FAIL";
      finalReason = code;
      status = "FAILED";
      errorCodeOut = "TOOL_FAILURE";
      await emit("STEP_FAILED", "FAIL", stepId, null, { error: code });
      break;
    }

    ready.runId = outcome.runId;
    ready.executionId = outcome.executionId === "replay" ? null : outcome.executionId;

    if (outcome.ok) {
      applyTransition(ready, "COMPLETED");
      ready.output = outcome.output;
      outputMap.set(stepId, { completed: true, output: outcome.output });
      await emit("STEP_COMPLETED", "OK", stepId, ready.executionId, { toolId: ready.step.toolId, childRunId: outcome.runId });
    } else {
      ready.state = "FAILED";
      ready.error = outcome.error ?? "TOOL_FAILURE";
      finalAction = "FAIL";
      finalReason = ready.error;
      status = "FAILED";
      errorCodeOut = "TOOL_FAILURE";
      await emit("STEP_FAILED", "FAIL", stepId, ready.executionId, { toolId: ready.step.toolId, error: ready.error });
      break;
    }
  }

  const decision: Decision = { action: finalAction, reason: finalReason, stepId: null, cycle, ...(finalLimit ? { limit: finalLimit } : {}) };
  await emitDecisionFinal(decision, status, emit);

  // Persist the parent run to a coherent terminal (STOP/WAIT stay resumable).
  const stepsView: StepResultView[] = runtimes.map((rt) => ({
    stepId: rt.step.stepId,
    toolId: rt.step.toolId,
    state: rt.state,
    runId: rt.runId,
    executionId: rt.executionId,
    ...(rt.output !== undefined ? { output: rt.output } : {}),
    ...(rt.error !== undefined ? { error: rt.error } : {}),
  }));
  const summary = { goalId: goal.goalId, taskId, planId: plan.planId, status, decision, steps: stepsView };

  if (status === "COMPLETE") {
    await deps.runs.complete(ctx, parentRunId, { goalId: goal.goalId }, summary);
  } else if (status === "FAILED" || status === "BLOCKED") {
    await deps.runs.fail(ctx, parentRunId, { reason: finalReason });
    await deps.store.updateRun(ctx, parentRunId, { result: summary });
  } else {
    // STOP / WAITING: the run stays RUNNING (resumable); nothing is cancelled.
    await deps.store.updateRun(ctx, parentRunId, { result: summary });
  }

  const proof = await buildProof(deps.store, ctx, parentRunId);
  const result: OrchestrationResult = {
    ok: status === "COMPLETE",
    traceId: req.context.traceId,
    tenantId,
    goalId: goal.goalId,
    taskId,
    planId: plan.planId,
    parentRunId,
    status,
    decision,
    steps: stepsView,
    observations,
    proof,
    aiGateway: "NOT_CALLED",
  };
  if (approvalIdOut) result.approvalId = approvalIdOut;
  if (errorCodeOut) result.error = errorCodeOut;
  return result;
}

// -- internals ---------------------------------------------------------------

async function emitDecisionFinal(
  decision: Decision,
  status: OrchestrationResult["status"],
  emit: (t: ObservationType, o: ObservationOutcome, s: string | null, e: string | null, d: Record<string, unknown>) => Promise<void>,
): Promise<void> {
  if (status === "COMPLETE") await emit("GOAL_COMPLETE", "OK", null, null, { action: decision.action });
  else if (status === "FAILED") await emit("GOAL_FAIL", "FAIL", null, null, { action: decision.action, reason: decision.reason });
  else if (status === "BLOCKED") await emit("GOAL_BLOCKED", "BLOCKED", null, null, { action: decision.action, limit: decision.limit ?? null });
  else if (status === "WAITING") await emit("GOAL_WAIT", "WAIT", null, null, { action: decision.action, reason: decision.reason });
  else if (status === "STOPPED") await emit("DECISION", "WAIT", null, null, { action: "STOP", reason: "STOPPED" });
}

/** Apply a step-state transition guarded by the canonical state machine. */
function applyTransition(rt: StepRuntime, to: StepState): boolean {
  const allowed = allowedStepTransitions(rt.state);
  if (!allowed.includes(to)) {
    rt.state = "FAILED";
    rt.error = "ILLEGAL_STEP_TRANSITION";
    return false;
  }
  rt.state = to;
  return true;
}

/** Reconstruct the multi-step ExecutionProof from the PARENT run + its events
 *  only (never from console output). */
async function buildProof(store: DataStorePort, ctx: TenantContext, runId: string): Promise<ExecutionProof | null> {
  try {
    const run = await store.getRun(ctx, runId);
    const events = await store.listEvents(ctx, runId);
    return {
      runId: run.runId,
      tenantId: run.tenantId,
      traceId: run.traceId,
      eventSeq: events.map((e) => e.seq),
      eventTypes: events.map((e) => e.type),
      executionId: null,
      finalized: isTerminal(run.status),
      toolId: run.toolName ?? null,
      status: run.status,
      result: run.result ?? null,
      idempotencyKey: run.idempotencyKey ?? null,
      createdAt: run.createdAt,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
    };
  } catch {
    return null;
  }
}

function refuse(
  req: OrchestrationRequest,
  tenantId: string,
  error: OrchestrationErrorCode,
  reason: string,
  fallback: OrchestrationErrorCode,
): OrchestrationResult {
  void fallback;
  return {
    ok: false,
    traceId: req.context.traceId,
    tenantId,
    goalId: req.goal.goalId,
    taskId: "",
    planId: req.plan.planId,
    parentRunId: null,
    status: "REFUSED",
    decision: { action: "FAIL", reason, stepId: null, cycle: 0 },
    steps: [],
    observations: [],
    proof: null,
    aiGateway: "NOT_CALLED",
    error,
  };
}
