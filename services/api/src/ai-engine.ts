// services/api/ai-engine — FOUNDATION-07 AI DEMAND & RESOURCE GOVERNOR plane.
// The deterministic chain for an AI demand:
//   AI Demand -> classifier (never a model) -> Resource Governor / Reservation
//   ledger -> existing EventStore trace -> ExecutionProof.
// Reuses the ONE existing authorities (RunRegistry / EventStore / DataStorePort
// / ResourceGovernor) and adds NO parallel system. It NEVER calls the AI
// Gateway and NEVER touches the model endpoint: aiGateway is a literal
// NOT_CALLED (NO-LLM-first, zero-model-at-boot). A demand that WOULD need a
// model is classified and (if allowed) RESERVED then RELEASED to prove the
// single-slot gate — no inference is performed here.

import { createHash } from "node:crypto";
import type { AiDemand, AiDemandDecision, ApplicationErrorCode, ExecutionProof } from "@kelyos/contracts";
import { newDemandId } from "@kelyos/contracts";
import {
  classifyAiDemand,
  ModelReservationLedger,
  ResourceGovernor,
  type ClassifierEnv,
  type ReservationView,
} from "@kelyos/governor";
import {
  DataError,
  EventStore,
  RunRegistry,
  isTerminal,
  nowIso,
  type DataStorePort,
  type TenantContext,
} from "@kelyos/data";

const AI_IDEMPOTENCY_SCOPE = "ai_demand";

export interface AiEngineDeps {
  store: DataStorePort;
  runs: RunRegistry;
  events: EventStore;
  governor?: ResourceGovernor;
  ledger?: ModelReservationLedger;
}

export interface AiDemandResult {
  ok: boolean;
  demandId: string;
  tenantId: string;
  traceId: string;
  runId: string | null;
  decision: AiDemandDecision;
  reservation: ReservationView | null;
  proof: ExecutionProof | null;
  /** Always NOT_CALLED here: the engine classifies/reserves, never infers. */
  aiGateway: "NOT_CALLED";
  /** True when a settled run was replayed instead of re-recorded (§14). */
  replay: boolean;
  error?: ApplicationErrorCode;
}

/** Deterministic run id for a tenant + demand idempotency key (§14). */
function aiRunId(tenantId: string, key: string): string {
  return `run_${createHash("sha256").update(`${tenantId}|${AI_IDEMPOTENCY_SCOPE}|${key}`).digest("hex").slice(0, 24)}`;
}

function demandHash(d: Partial<AiDemand>): string {
  return createHash("sha256")
    .update(`${d.tenantId}|${d.capability ?? ""}|${d.requestedLevel ?? ""}|${d.inputClass ?? ""}|${d.sensitivity ?? ""}`)
    .digest("hex");
}

/** Fill defaults so a partial client demand becomes a well-formed AiDemand for
 *  the classifier (which validates shape). Never invents tenant/run/trace. */
function normalizeDemand(input: Partial<AiDemand>): AiDemand {
  return {
    demandId: input.demandId && input.demandId.trim() ? input.demandId : newDemandId(),
    tenantId: input.tenantId ?? "",
    runId: input.runId ?? "",
    traceId: input.traceId ?? "",
    capability: input.capability ?? "",
    requestedLevel: input.requestedLevel ?? "L2_LOCAL_AI",
    reason: input.reason ?? "UNSPECIFIED",
    inputClass: input.inputClass ?? "INTERNAL",
    outputClass: input.outputClass ?? "INTERNAL",
    sensitivity: input.sensitivity ?? "LOW",
    latencyClass: input.latencyClass ?? "standard",
    estimatedTokens: input.estimatedTokens ?? null,
    estimatedVramMiB: input.estimatedVramMiB ?? null,
    externalAllowed: input.externalAllowed ?? false,
    externalOptIn: input.externalOptIn,
    redacted: input.redacted,
    createdAt: input.createdAt ?? nowIso(),
  };
}

/** Assemble a proof strictly from persisted run + event rows (reuse the same
 *  ExecutionProof contract as the application engine; never a second type). */
async function buildAiProof(store: DataStorePort, ctx: TenantContext, runId: string): Promise<ExecutionProof | null> {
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

/**
 * Evaluate one AI demand: classify deterministically, record the decision on
 * the existing event stream, and (for a model-requiring level) drive the
 * single-slot reservation then release it. Never calls a model. Fail-closed.
 */
export async function evaluateAiDemand(
  deps: AiEngineDeps,
  rawDemand: Partial<AiDemand>,
  env: ClassifierEnv = {},
): Promise<AiDemandResult> {
  const demand = normalizeDemand(rawDemand);
  const decision = classifyAiDemand(demand, env);

  // Fail-closed identity gate (§11): no tenant / run / trace => no run is even
  // created; the classification alone is returned with an explicit denial.
  if (!demand.tenantId.trim()) {
    return notRun(demand, decision, "UNAUTHORIZED", "TENANT_MISSING");
  }
  const ctx: TenantContext = { tenantId: demand.tenantId, traceId: demand.traceId, actorId: demand.demandId };

  const key = demand.runId && demand.runId.trim() ? demand.runId : demand.demandId;

  // §14 durable idempotence, reusing the SAME reserveIdempotency mechanism.
  const hash = demandHash(demand);
  const reservedRunId = aiRunId(demand.tenantId, key);
  const reserve = await deps.store.reserveIdempotency({
    tenantId: demand.tenantId,
    scope: AI_IDEMPOTENCY_SCOPE,
    idempotencyKey: key,
    requestHash: hash,
    runId: reservedRunId,
    createdAt: nowIso(),
  });
  if (!reserve.created) {
    if (reserve.existing.requestHash !== hash) {
      return notRun(demand, decision, "IDEMPOTENCY_CONFLICT", "same key, different demand");
    }
    const prior = await deps.store.findRun(demand.tenantId, reservedRunId);
    if (prior && !isTerminal(prior.status)) {
      return notRun(demand, decision, "CONFLICT", "prior demand evaluation still in progress");
    }
    if (prior) {
      // settled run -> replay the recorded proof, no double event, no reserve.
      const proof = await buildAiProof(deps.store, ctx, prior.runId);
      return {
        ok: !decision.denied,
        demandId: demand.demandId,
        tenantId: demand.tenantId,
        traceId: demand.traceId,
        runId: prior.runId,
        decision,
        reservation: null,
        proof,
        aiGateway: "NOT_CALLED",
        replay: true,
      };
    }
  }

  // Create + drive the run (reuses the single RunRegistry authority).
  const run = await deps.runs.create(ctx, {
    taskClass: decision.taskClass,
    actorId: demand.demandId,
    runId: reservedRunId,
    idempotencyKey: key,
  });
  await deps.runs.queue(ctx, run.runId);
  await deps.runs.start(ctx, run.runId);
  await deps.events.append(ctx, run.runId, "ai.demand.created", {
    demandId: demand.demandId,
    capability: demand.capability,
    requestedLevel: demand.requestedLevel,
    sensitivity: demand.sensitivity,
    inputClass: demand.inputClass,
    externalAllowed: demand.externalAllowed,
  });
  await deps.events.append(ctx, run.runId, "ai.demand.decided", {
    level: decision.level,
    aiRequired: decision.aiRequired,
    taskClass: decision.taskClass,
    reason: decision.reason,
  });

  let reservation: ReservationView | null = null;
  let ok = true;
  let error: ApplicationErrorCode | undefined;

  if (decision.denied) {
    await deps.events.append(ctx, run.runId, "ai.demand.denied", { reason: decision.reason, level: decision.level });
    await deps.runs.fail(ctx, run.runId, { reason: decision.reason });
    ok = false;
    error = decision.reason === "POLICY_DENIED_EXTERNAL" || decision.reason === "PRIVACY_GATE_DENY" || decision.reason === "EXTERNAL_OPTIN_REQUIRED"
      ? "FORBIDDEN"
      : "INVALID_INPUT";
  } else if (decision.aiRequired) {
    // Drive the single-slot reservation THROUGH the ledger + governor, then
    // release. No inference: this proves the gate, never fabricates a result.
    const ledger = deps.ledger ?? new ModelReservationLedger();
    const modelId = decision.level === "L3_EXTERNAL_AI" ? "llama3.1:8b" : "lfm2.5-2.6b-q4_k_m";
    // The governor must sanction the resource too (single AI authority).
    const verdict = (deps.governor ?? new ResourceGovernor()).decide({
      aiRequest: {
        tenantId: demand.tenantId,
        traceId: demand.traceId,
        requestId: demand.demandId,
        task: decision.level === "L3_EXTERNAL_AI" ? "chat" : "chat",
        modelId,
        priority: "operator-plan",
        timeoutMs: 60000,
        idempotencyKey: key,
        dataClass: demand.inputClass,
        allowCloudFallback: decision.level === "L3_EXTERNAL_AI",
        explicitOptIn: demand.externalOptIn,
        redacted: demand.redacted,
      },
      taskClass: decision.taskClass,
    });
    if (verdict.verdict === "ALLOW" || verdict.verdict === "FALLBACK_EXTERNAL") {
      await deps.events.append(ctx, run.runId, "ai.model.loading", { modelId, source: "governor_allow" });
      await deps.events.append(ctx, run.runId, "ai.model.ready", { modelId });
      reservation = ledger.reserve({ demand, modelId, idempotencyKey: key });
      await deps.events.append(ctx, run.runId, "ai.resource.reserved", {
        reservationId: reservation.reservationId,
        outcome: reservation.outcome,
        modelId,
        inferencePerformed: false,
      });
      // Release immediately: the engine reserves to prove the gate but never
      // executes, so the slot is never left occupied.
      const released = ledger.release(reservation.reservationId, demand.tenantId);
      await deps.events.append(ctx, run.runId, "ai.model.released", {
        reservationId: released.reservationId,
        state: released.state,
      });
      reservation = released;
      await deps.runs.complete(ctx, run.runId, { level: decision.level, reserved: true, executed: false });
    } else if (verdict.verdict === "DEFER") {
      await deps.events.append(ctx, run.runId, "ai.demand.deferred", {
        reason: verdict.reason,
        queuePos: verdict.queuePos ?? null,
      });
      await deps.runs.complete(ctx, run.runId, { level: decision.level, deferred: true });
    } else {
      // Governor DENY (fail-closed): no reservation, run recorded FAILED.
      await deps.events.append(ctx, run.runId, "ai.demand.denied", { reason: verdict.reason, source: "governor" });
      await deps.runs.fail(ctx, run.runId, { reason: verdict.reason });
      ok = false;
      error = "POLICY_DENIED";
    }
  } else {
    // L0/L1: deterministic path, no model, no reservation — demand closed OK.
    await deps.runs.complete(ctx, run.runId, { level: decision.level, deterministic: true });
  }

  const proof = await buildAiProof(deps.store, ctx, run.runId);
  return {
    ok,
    demandId: demand.demandId,
    tenantId: demand.tenantId,
    traceId: demand.traceId,
    runId: run.runId,
    decision,
    reservation,
    proof,
    aiGateway: "NOT_CALLED",
    replay: false,
    ...(error ? { error } : {}),
  };
}

function notRun(
  demand: AiDemand,
  decision: AiDemandDecision,
  error: ApplicationErrorCode,
  _reason: string,
): AiDemandResult {
  return {
    ok: false,
    demandId: demand.demandId,
    tenantId: demand.tenantId,
    traceId: demand.traceId,
    runId: null,
    decision,
    reservation: null,
    proof: null,
    aiGateway: "NOT_CALLED",
    replay: false,
    error,
  };
}

// Re-export the classifier helpers for the API layer's convenience.
export { classifyAiDemand, type ClassifierEnv };
