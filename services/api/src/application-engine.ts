// services/api/application-engine — FOUNDATION-05 APPLICATION EXECUTION CORE.
// The deterministic Request -> Intent -> Application Action -> Tool -> Policy ->
// Approval -> Validation -> Execution -> Run -> Event -> Proof -> Response
// chain (implementation plan layer 9 / gate G6), wired at the composition root
// so it reuses the ONE existing authority chain and adds no parallel system:
//   * @kelyos/router       -> deterministic intent classification (never a model)
//   * ./vertical-slice      -> intent -> application action -> concrete tool plan
//   * @kelyos/tools         -> ToolExecutor is the SOLE path that runs a tool
//                              (registry resolve + policy + schema validation)
//   * @kelyos/data          -> RunRegistry / EventStore / ApprovalStore / ledger
// This module performs NO network, NO model call, NO dynamic code. aiGateway is
// a literal NOT_CALLED: NO-LLM-first (mission §4) — a deterministic request is
// never escalated to a model just because one is available, and a request that
// WOULD require a model is refused here rather than silently served.

import { createHash } from "node:crypto";
import type {
  ApplicationCommand,
  ApplicationContext,
  ApplicationErrorCode,
  ApplicationResult,
  ExecutionProof,
  Intent,
} from "@kelyos/contracts";
import { validateApplicationCommand, APPLICATION_ERROR_CODES } from "@kelyos/contracts";
import { routeIntent, type RouteDecision } from "@kelyos/router";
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
import { ToolError, ToolRegistry, idempotentRunId, type ToolPlaneOperator, type ToolCallContext } from "@kelyos/tools";
import { planVerticalSlice } from "./vertical-slice.js";

const IDEMPOTENCY_SCOPE = "application";

export interface ApplicationEngineDeps {
  store: DataStorePort;
  runs: RunRegistry;
  events: EventStore;
  approvals: ApprovalStore;
  registry: ToolRegistry;
  /** FOUNDATION-06: the engine reaches the tool plane ONLY through the
   *  Operator (single front door). It never calls the ToolExecutor directly. */
  operator: ToolPlaneOperator;
  /** §16 server-controlled tenant: map the authenticated actor to its tenant.
   *  Returns null when the actor is not a provisioned server identity. The
   *  engine never reads a client-supplied tenant. */
  resolveTenant(actorId: string): string | null;
}

/** Deterministic fingerprint of the operation a key would perform. */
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

function requestHash(toolId: string, input: Record<string, unknown>): string {
  return createHash("sha256").update(`${toolId}|${canonical(input)}`).digest("hex");
}

function intentOf(decision: RouteDecision): Intent {
  return {
    kind: decision.kind,
    confidence: decision.confidence,
    route: decision.route,
    taskClass: decision.taskClass,
    aiRequired: decision.aiRequired,
    requiresApproval: decision.requiresApproval,
    reason: decision.reason,
  };
}

const SENTINEL_INTENT: Intent = {
  kind: "OUT_OF_SCOPE",
  confidence: 0,
  route: "REFUSE",
  taskClass: "L1_LOCAL",
  aiRequired: false,
  requiresApproval: false,
  reason: "NOT_CLASSIFIED",
};

/** Map an internal error code (executor / data / tool) onto the §13 taxonomy. */
export function mapErrorCode(code: string | undefined): ApplicationErrorCode {
  // Idempotent passthrough: a code that is already a canonical taxonomy entry
  // (e.g. emitted directly by the request validator) is returned unchanged.
  if (code && (APPLICATION_ERROR_CODES as readonly string[]).includes(code)) {
    return code as ApplicationErrorCode;
  }
  switch (code) {
    case "APPROVAL_REQUIRED":
      return "APPROVAL_REQUIRED";
    case "APPROVAL_EXPIRED":
      return "APPROVAL_EXPIRED";
    case "POLICY_DENY_FILESYSTEM":
    case "POLICY_DENY_NETWORK":
    case "POLICY_DENIED":
      return "POLICY_DENIED";
    case "UNKNOWN_TOOL":
    case "RUN_NOT_FOUND":
    case "APPROVAL_NOT_FOUND":
    case "TOOL_VERSION_UNSUPPORTED":
      return "NOT_FOUND";
    case "TOOL_FORBIDDEN_TENANT":
    case "TENANT_DENY":
    case "PERMISSION_DENIED":
      return "FORBIDDEN";
    case "TENANT_MISSING":
    case "TRACE_MISSING":
    case "ACTOR_MISSING":
      return "UNAUTHORIZED";
    case "INVALID_PARAMS":
    case "INVALID_EXPRESSION":
    case "INVALID_REQUEST":
    case "INVALID_INPUT":
    case "INVALID_TIMEOUT":
    case "IDEMPOTENCY_KEY_REQUIRED":
      return "INVALID_INPUT";
    case "ILLEGAL_TRANSITION":
    case "RUN_CONFLICT":
      return "CONFLICT";
    case "IDEMPOTENCY_CONFLICT":
      return "IDEMPOTENCY_CONFLICT";
    case "TOOL_FAILED":
    case "TOOL_TIMEOUT":
      return "TOOL_FAILURE";
    case "DATA_FAILURE":
    case "TENANT_UNAVAILABLE":
    case "IDEMPOTENCY_UNAVAILABLE":
      return "DATA_FAILURE";
    default:
      return "INTERNAL_ERROR";
  }
}

/** Assemble proof strictly from persisted run + event rows (§14). Returns null
 *  when no run is readable for this tenant (fail closed, never fabricated). */
async function buildProof(
  store: DataStorePort,
  ctx: TenantContext,
  runId: string,
  executionId: string | null,
): Promise<ExecutionProof | null> {
  try {
    const run = await store.getRun(ctx, runId);
    const events = await store.listEvents(ctx, runId);
    return {
      runId: run.runId,
      tenantId: run.tenantId,
      traceId: run.traceId,
      eventSeq: events.map((e) => e.seq),
      eventTypes: events.map((e) => e.type),
      executionId,
      finalized: isTerminal(run.status),
      // FOUNDATION-06 §11: widened minimal set, read from the persisted run.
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

function noRunResult(
  command: ApplicationCommand,
  tenantId: string,
  intent: Intent,
  execution: ApplicationResult["execution"],
  ok: boolean,
  error: ApplicationErrorCode | undefined,
  output: string,
): ApplicationResult {
  return {
    ok,
    commandId: command.commandId,
    traceId: command.context.traceId,
    tenantId,
    taskClass: intent.taskClass,
    route: intent.route,
    intent,
    execution,
    aiGateway: "NOT_CALLED",
    toolId: null,
    runId: null,
    status: null,
    output,
    proof: null,
    ...(error ? { error } : {}),
  };
}

/**
 * The single deterministic application execution entry point. Returns a fully
 * structured ApplicationResult; every branch is fail-closed and NO-LLM.
 */
export async function executeApplication(
  deps: ApplicationEngineDeps,
  command: ApplicationCommand,
): Promise<ApplicationResult> {
  // Stage 1-2: Request intake + fail-closed validation (§12).
  const validity = validateApplicationCommand(command);
  if (!validity.ok) {
    const first = validity.errors[0] ?? "INVALID_INPUT";
    const code = mapErrorCode(first.split(":")[0]);
    return noRunResult(command, "", SENTINEL_INTENT, "refused", false, code, first);
  }

  const ctxIn = command.context as ApplicationContext;

  // Stage: server-controlled tenant (§16). No client tenant is ever trusted.
  const tenantId = deps.resolveTenant(ctxIn.actorId);
  if (!tenantId) {
    return noRunResult(command, "", SENTINEL_INTENT, "refused", false, "UNAUTHORIZED", "No server-provisioned tenant for this actor.");
  }
  const ctx: TenantContext = { tenantId, traceId: ctxIn.traceId, actorId: ctxIn.actorId };

  // Stage: Intent (deterministic router, never a model).
  const decision = routeIntent(command.input);
  const intent = intentOf(decision);

  // CLARIFY: a valid non-error outcome that runs no tool and calls no model.
  if (decision.route === "CLARIFY") {
    return noRunResult(command, tenantId, intent, "clarify", true, undefined, "Pouvez-vous préciser votre demande ?");
  }
  // REFUSE: out of the deterministic scope.
  if (decision.route === "REFUSE") {
    return noRunResult(command, tenantId, intent, "refused", false, "NOT_FOUND", "Demande hors périmètre du socle déterministe.");
  }
  // §4 NO-LLM-first: an intent that would require a model is refused here —
  // never escalated to a gateway call — because the core is deterministic.
  if (decision.aiRequired) {
    return noRunResult(command, tenantId, intent, "refused", false, "POLICY_DENIED", "Exécution déterministe uniquement : cette requête nécessiterait un modèle, aucun modèle n'est appelé.");
  }

  // Stage: Intent -> Application Action -> Tool (deterministic mapping; an
  // unmapped goal yields no plan — never a guessed tool).
  const plan = planVerticalSlice(command.input);
  if (!plan) {
    return noRunResult(command, tenantId, intent, "refused", false, "NOT_FOUND", "Aucune application action déterministe pour cette requête.");
  }
  const { toolId, input: toolInput } = plan;

  // Resolve the definition for the approval gate; unknown/forbidden => deny.
  let requiresApproval = false;
  try {
    requiresApproval = deps.registry.resolve(ctx, toolId).def.requiresApproval;
  } catch (e) {
    const code = mapErrorCode(e instanceof ToolError ? e.code : "UNKNOWN_TOOL");
    return noRunResult(command, tenantId, intent, "refused", false, code, "Tool unavailable for this identity.");
  }

  // §9 durable + concurrency-safe idempotence.
  const key = ctxIn.idempotencyKey;
  const hash = requestHash(toolId, toolInput);
  let replay = false;
  if (key) {
    const reservedRunId = idempotentRunId(tenantId, key);
    const reserve = await deps.store.reserveIdempotency({
      tenantId,
      scope: IDEMPOTENCY_SCOPE,
      idempotencyKey: key,
      requestHash: hash,
      runId: reservedRunId,
      createdAt: nowIso(),
    });
    if (!reserve.created) {
      if (reserve.existing.requestHash !== hash) {
        // same key, different params => explicit conflict, no execution
        return noRunResult(command, tenantId, intent, "refused", false, "IDEMPOTENCY_CONFLICT", "Idempotency key already used with different parameters.");
      }
      const prior = await deps.store.findRun(tenantId, reservedRunId);
      if (prior && !isTerminal(prior.status)) {
        return noRunResult(command, tenantId, intent, "refused", false, "IDEMPOTENCY_CONFLICT", "A prior execution for this key is still in progress.");
      }
      replay = true; // settled run -> executor short-circuits to the stored result
    }
  }

  // §10 approval gate: sensitive actions need a valid human approval; nothing
  // is executed implicitly. A PENDING approval is issued for the human to act.
  if (requiresApproval) {
    if (!ctxIn.approvalId) {
      const approval = await deps.approvals.request(ctx, { toolId, actorId: ctx.actorId as string });
      const result = noRunResult(command, tenantId, intent, "approval_required", false, "APPROVAL_REQUIRED", "Approbation humaine requise avant exécution.");
      result.approvalId = approval.approvalId;
      return result;
    }
    const status = await deps.approvals.status(ctx, ctxIn.approvalId);
    if (status === "EXPIRED") {
      return noRunResult(command, tenantId, intent, "refused", false, "APPROVAL_EXPIRED", "Approval expired; a new approval is required.");
    }
    if (status === "REJECTED") {
      return noRunResult(command, tenantId, intent, "refused", false, "FORBIDDEN", "Approval was rejected.");
    }
    if (status !== "APPROVED") {
      const result = noRunResult(command, tenantId, intent, "approval_required", false, "APPROVAL_REQUIRED", "Approval is still pending.");
      result.approvalId = ctxIn.approvalId;
      return result;
    }
  }

  // Stage: Execution via the ToolExecutor (the sole authority). Policy, schema
  // validation, run lifecycle and event append all happen there — reused, not
  // reimplemented.
  const tcc: ToolCallContext = {
    tenantId,
    traceId: ctxIn.traceId,
    actorId: ctxIn.actorId,
    approvalId: ctxIn.approvalId,
    idempotencyKey: key,
  };
  let runId: string | null = null;
  let executionId: string | null = null;
  let status: string | null = null;
  let ok = false;
  let output: unknown = null;
  let error: ApplicationErrorCode | undefined;

  try {
    const outcome = await deps.operator.execute(tcc, toolId, toolInput);
    runId = outcome.runId;
    executionId = outcome.executionId === "replay" ? null : outcome.executionId;
    ok = outcome.ok;
    output = outcome.output;
    if (!ok) error = mapErrorCode(outcome.error);
    // Read the persisted run status for the response (§14 status from storage).
    try {
      status = (await deps.store.getRun(ctx, outcome.runId)).status;
    } catch {
      status = null;
    }
  } catch (e) {
    const code = e instanceof ToolError || e instanceof DataError ? (e as { code: string }).code : undefined;
    error = mapErrorCode(code);
    ok = false;
  }

  // Stage: Proof assembled from persisted run + events.
  const proof = runId ? await buildProof(deps.store, ctx, runId, executionId) : null;
  if (proof) status = proof.finalized ? status : status;

  return {
    ok,
    commandId: command.commandId,
    traceId: ctxIn.traceId,
    tenantId,
    taskClass: intent.taskClass,
    route: intent.route,
    intent,
    execution: ok ? "deterministic" : error === "APPROVAL_REQUIRED" ? "approval_required" : "refused",
    aiGateway: "NOT_CALLED",
    toolId,
    runId,
    status,
    output,
    proof,
    error,
    replay: replay || undefined,
  };
}
