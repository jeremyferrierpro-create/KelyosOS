// services/api/inference-engine — FOUNDATION-08 CONTROLLED LOCAL INFERENCE.
// The single governed path DEMAND -> GOVERNOR -> RESERVATION -> LIFECYCLE ->
// PROVIDER -> GATEWAY -> INFERENCE -> PROOF -> RELEASE.
// It REUSES the one existing authorities (RunRegistry / EventStore /
// DataStorePort / ResourceGovernor / ModelReservationLedger) and the ONE AI
// Gateway. It performs NO network IO itself: every backend touch goes through
// the gateway (the single frontier, guard 14n). Fail-closed at every gate; a
// missing precondition DENIES/DEFERs/BLOCKs WITHOUT ever calling a model, and
// a real backend that lacks an installed certified model is reported honestly
// as BLOCKED — never a fake success (mission §18/§25/§33).

import { createHash } from "node:crypto";
import type {
  AIRequest,
  AiDemand,
  ExecutionProof,
  InferenceRequest,
  InferenceResult,
  InferenceStatus,
} from "@kelyos/contracts";
import { newInferenceId, validateInferenceRequest } from "@kelyos/contracts";
import {
  AIGateway,
  ModelReservationLedger,
  ResourceGovernor,
  isCertified,
  isLocalAllowed,
  localDenyReason,
} from "@kelyos/governor";
import {
  EventStore,
  RunRegistry,
  isTerminal,
  nowIso,
  type DataStorePort,
  type TenantContext,
} from "@kelyos/data";

const INFER_IDEMPOTENCY_SCOPE = "ai_infer";

export interface InferenceDeps {
  store: DataStorePort;
  runs: RunRegistry;
  events: EventStore;
  governor: ResourceGovernor;
  ledger: ModelReservationLedger;
  gateway: AIGateway;
}

/** Deterministic run id for a tenant + inference idempotency key (§14). */
function inferRunId(tenantId: string, key: string): string {
  return `run_${createHash("sha256").update(`${tenantId}|${INFER_IDEMPOTENCY_SCOPE}|${key}`).digest("hex").slice(0, 24)}`;
}

function inferHash(r: Partial<InferenceRequest>): string {
  // NOTE: the prompt is deliberately EXCLUDED from the hash inputs that get
  // persisted/logged; the hash binds identity + model + classes only.
  return createHash("sha256")
    .update(`${r.tenantId}|${r.modelId ?? ""}|${r.task ?? "chat"}|${r.dataClass ?? "INTERNAL"}`)
    .digest("hex");
}

/** Assemble a proof from persisted run + event rows (reuse ExecutionProof). */
async function buildInferProof(store: DataStorePort, ctx: TenantContext, runId: string): Promise<ExecutionProof | null> {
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
      toolId: null,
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

/** Minimal AiDemand view for the reservation ledger's context gate. The ledger
 *  only needs tenant/run/trace + a demandId; no parallel reservation system. */
function demandView(req: InferenceRequest, demandId: string): AiDemand {
  return {
    demandId,
    tenantId: req.tenantId,
    runId: req.runId,
    traceId: req.traceId,
    capability: "chat",
    requestedLevel: "L2_LOCAL_AI",
    reason: "controlled_inference",
    inputClass: (req.dataClass ?? "INTERNAL") as AiDemand["inputClass"],
    outputClass: (req.dataClass ?? "INTERNAL") as AiDemand["outputClass"],
    sensitivity: "LOW",
    latencyClass: "standard",
    estimatedTokens: null,
    estimatedVramMiB: null,
    externalAllowed: false,
    createdAt: nowIso(),
  };
}

function blocked(
  req: InferenceRequest,
  status: InferenceStatus,
  error: string,
  opts: { runId?: string | null; proof?: ExecutionProof | null } = {},
): InferenceResult {
  return {
    ok: false,
    status,
    inferenceId: req.inferenceId,
    tenantId: req.tenantId,
    runId: opts.runId ?? null,
    traceId: req.traceId,
    modelId: req.modelId,
    output: null,
    usage: null,
    provider: null,
    durationMs: null,
    aiGateway: "NOT_CALLED",
    replay: false,
    proof: opts.proof ?? null,
    error,
  };
}

/**
 * Run one controlled local inference. Every gate is fail-closed; the model is
 * reached ONLY through the gateway and ONLY when the resource is reserved.
 */
export async function runControlledInference(
  deps: InferenceDeps,
  raw: Partial<InferenceRequest>,
): Promise<InferenceResult> {
  const req: InferenceRequest = {
    inferenceId: raw.inferenceId && raw.inferenceId.trim() ? raw.inferenceId : newInferenceId(),
    tenantId: raw.tenantId ?? "",
    runId: raw.runId ?? "",
    traceId: raw.traceId ?? "",
    modelId: raw.modelId ?? "",
    prompt: raw.prompt ?? "",
    task: raw.task,
    dataClass: raw.dataClass,
    idempotencyKey: raw.idempotencyKey,
    // FOUNDATION-27 (§7): transient context REFERENCES forwarded to the governed
    // AIRequest. Never persisted/hashed/journalled (inferHash + the requested
    // event below intentionally omit it), exactly like the prompt.
    context: raw.context,
  };

  // Gate 0 — shape + identity (fail-closed). A missing tenant denies BEFORE
  // any run is created (§15, mirrors the F07 identity gate).
  const validity = validateInferenceRequest(req);
  if (!req.tenantId.trim()) {
    return blocked(req, "DENIED", "TENANT_MISSING");
  }
  if (!validity.ok) {
    return blocked(req, "DENIED", validity.errors[0] ?? "INVALID_INPUT");
  }

  const ctx: TenantContext = { tenantId: req.tenantId, traceId: req.traceId, actorId: req.inferenceId };
  const key = req.idempotencyKey && req.idempotencyKey.trim() ? req.idempotencyKey : req.runId;

  // Gate 1 — CERTIFICATION + local allow (registry authority, fail-closed).
  // A CANDIDATE / unknown / external-only model never reaches a provider.
  if (!isCertified(req.modelId)) {
    return blocked(req, "DENIED", "MODEL_NOT_CERTIFIED");
  }
  if (!isLocalAllowed(req.modelId)) {
    return blocked(req, "DENIED", localDenyReason(req.modelId));
  }

  // Gate 2 — durable idempotence (reuse reserveIdempotency; one key => one run).
  const reservedRun = inferRunId(req.tenantId, key);
  const reserve = await deps.store.reserveIdempotency({
    tenantId: req.tenantId,
    scope: INFER_IDEMPOTENCY_SCOPE,
    idempotencyKey: key,
    requestHash: inferHash(req),
    runId: reservedRun,
    createdAt: nowIso(),
  });
  if (!reserve.created) {
    if (reserve.existing.requestHash !== inferHash(req)) {
      return blocked(req, "DENIED", "IDEMPOTENCY_CONFLICT");
    }
    const prior = await deps.store.findRun(req.tenantId, reservedRun);
    if (prior && !isTerminal(prior.status)) {
      return blocked(req, "DENIED", "CONFLICT", { runId: prior.runId });
    }
    if (prior) {
      // Settled run => replay the recorded proof; NEVER re-infer (mission §14).
      const proof = await buildInferProof(deps.store, ctx, prior.runId);
      return {
        ok: prior.status === "COMPLETED",
        status: prior.status === "COMPLETED" ? "OK" : "BLOCKED",
        inferenceId: req.inferenceId,
        tenantId: req.tenantId,
        runId: prior.runId,
        traceId: req.traceId,
        modelId: req.modelId,
        output: null,
        usage: null,
        provider: null,
        durationMs: null,
        aiGateway: "NOT_CALLED",
        replay: true,
        proof,
      };
    }
  }

  // Create + start the run (single RunRegistry authority).
  const run = await deps.runs.create(ctx, {
    taskClass: "L2_LOCAL_AI",
    actorId: req.inferenceId,
    runId: reservedRun,
    idempotencyKey: key,
  });
  await deps.runs.queue(ctx, run.runId);
  await deps.runs.start(ctx, run.runId);
  await deps.events.append(ctx, run.runId, "ai.inference.requested", {
    inferenceId: req.inferenceId,
    modelId: req.modelId,
    task: req.task ?? "chat",
    dataClass: req.dataClass ?? "INTERNAL",
    // NOTE: the raw prompt is intentionally NOT persisted.
  });

  // Gate 3 — provider availability THROUGH the gateway (state read only).
  // If the backend is unreachable or lacks the model, we BLOCK before calling
  // the gateway inference frontier — no LLM call, no fake success.
  const avail = await deps.gateway.modelAvailability(req.modelId);
  if (!avail.available) {
    await deps.events.append(ctx, run.runId, "ai.inference.failed", {
      reason: avail.reason,
      stage: "availability",
    });
    await deps.runs.fail(ctx, run.runId, { reason: avail.reason });
    const proof = await buildInferProof(deps.store, ctx, run.runId);
    return blocked(req, "BLOCKED", avail.reason, { runId: run.runId, proof });
  }

  // Gate 4 — reservation (single slot; governor-sanctioned via the gateway).
  const reservation = deps.ledger.reserve({ demand: demandView(req, req.inferenceId), modelId: req.modelId, idempotencyKey: key });
  if (reservation.outcome === "DEFERRED") {
    await deps.events.append(ctx, run.runId, "ai.demand.deferred", { reason: reservation.reason });
    await deps.runs.complete(ctx, run.runId, { deferred: true, reason: reservation.reason });
    const proof = await buildInferProof(deps.store, ctx, run.runId);
    return blocked(req, "DEFERRED", reservation.reason, { runId: run.runId, proof });
  }
  if (reservation.outcome === "DENIED") {
    await deps.events.append(ctx, run.runId, "ai.demand.denied", { reason: reservation.reason });
    await deps.runs.fail(ctx, run.runId, { reason: reservation.reason });
    const proof = await buildInferProof(deps.store, ctx, run.runId);
    return blocked(req, "DENIED", reservation.reason, { runId: run.runId, proof });
  }

  // RESERVED: drive LOAD -> GATEWAY INFERENCE -> RELEASE. All IO via gateway.
  await deps.events.append(ctx, run.runId, "ai.model.loading", { modelId: req.modelId });
  const load = await deps.gateway.loadModel(req.modelId);
  if (!load.ok) {
    deps.ledger.release(reservation.reservationId, req.tenantId);
    await deps.events.append(ctx, run.runId, "ai.inference.failed", { reason: load.error ?? "MODEL_LOAD_FAILED", stage: "load" });
    await deps.runs.fail(ctx, run.runId, { reason: load.error ?? "MODEL_LOAD_FAILED" });
    const proof = await buildInferProof(deps.store, ctx, run.runId);
    return blocked(req, "BLOCKED", load.error ?? "MODEL_LOAD_FAILED", { runId: run.runId, proof });
  }
  await deps.events.append(ctx, run.runId, "ai.model.loaded", { modelId: req.modelId });
  await deps.events.append(ctx, run.runId, "ai.inference.started", { modelId: req.modelId, reservationId: reservation.reservationId });

  const aiRequest: AIRequest = {
    tenantId: req.tenantId,
    traceId: req.traceId,
    requestId: req.inferenceId,
    task: req.task ?? "chat",
    modelId: req.modelId,
    priority: "operator-plan",
    timeoutMs: 60000,
    idempotencyKey: key,
    dataClass: req.dataClass ?? "INTERNAL",
    // FOUNDATION-09: the governed prompt is passed TRANSIENTLY to the real
    // provider. It is never persisted, hashed or logged upstream (see inferHash
    // and the ai.inference.requested event which intentionally omit it).
    prompt: req.prompt,
    // FOUNDATION-27 (§7): map the transient context references onto the single
    // existing F16 `AIRequest.context` seam (no new field, no re-validation).
    ...(req.context && req.context.length > 0 ? { context: req.context } : {}),
  };

  const startedAt = Date.now();
  let gwOk = false;
  let gwError: string | undefined;
  let outputRef: string | null = null;
  let genText: string | null = null;
  let genUsage: InferenceResult["usage"] = null;
  try {
    // THE single governed inference call. Increments gateway.calls.
    const gw = await deps.gateway.request(aiRequest, "L2_LOCAL_AI");
    gwOk = gw.ok;
    outputRef = gw.outputRef;
    // FOUNDATION-09: real normalized text + measured usage from the provider.
    genText = gw.text ?? null;
    genUsage = gw.usage ?? null;
    gwError = gw.error;
  } catch (e) {
    gwOk = false;
    gwError = e instanceof Error ? e.message : "GATEWAY_ERROR";
  }
  const durationMs = Date.now() - startedAt;

  // RELEASE (always): the slot never stays occupied; the model is unloaded.
  deps.ledger.release(reservation.reservationId, req.tenantId);
  await deps.events.append(ctx, run.runId, "ai.model.releasing", { modelId: req.modelId });
  await deps.gateway.unloadModel(req.modelId);
  await deps.events.append(ctx, run.runId, "ai.model.released", { reservationId: reservation.reservationId });

  if (!gwOk) {
    await deps.events.append(ctx, run.runId, "ai.inference.failed", { reason: gwError ?? "INFERENCE_FAILED" });
    await deps.runs.fail(ctx, run.runId, { reason: gwError ?? "INFERENCE_FAILED" });
    const proof = await buildInferProof(deps.store, ctx, run.runId);
    return blocked(req, "BLOCKED", gwError ?? "INFERENCE_FAILED", { runId: run.runId, proof });
  }

  await deps.events.append(ctx, run.runId, "ai.inference.completed", { modelId: req.modelId, durationMs });
  await deps.runs.complete(ctx, run.runId, { modelId: req.modelId, outputRef, durationMs });
  const proof = await buildInferProof(deps.store, ctx, run.runId);
  return {
    ok: true,
    status: "OK",
    inferenceId: req.inferenceId,
    tenantId: req.tenantId,
    runId: run.runId,
    traceId: req.traceId,
    modelId: req.modelId,
    // FOUNDATION-09: real generated text from the model when produced; the
    // artifact reference remains the fallback (never a fabricated string).
    output: genText ?? outputRef,
    // usage is the provider's measured tokens, or null (UNKNOWN) when absent.
    usage: genUsage,
    provider: deps.gateway.providerId,
    durationMs,
    aiGateway: "CALLED",
    replay: false,
    proof,
  };
}
