// @kelyos/tools/executor — ToolResolver -> policy -> risk -> approval gate
// -> ToolExecutor -> RunRegistry -> event log. The ONLY path that runs a
// tool. Denies fail closed with explicit codes; every attempt (allowed or
// denied) leaves a run + event trace. No LLM import anywhere in this chain.

import { createHash } from "node:crypto";
import { ApprovalStore, assertTenantContext, DataError, EventStore, isTerminal, newId, nowIso, RunRegistry, type DataStorePort } from "@kelyos/data";
import { ToolError, validateToolInput, type ToolCallContext, type ToolOutcome } from "./types.js";
import { ToolRegistry } from "./registry.js";

/** Deterministic run id derived from (tenant, idempotencyKey): a replay maps
 *  to the same run instead of producing a second business execution. */
export function idempotentRunId(tenantId: string, idempotencyKey: string): string {
  const h = createHash("sha256").update(`${tenantId}:${idempotencyKey}`).digest("hex").slice(0, 32);
  return `run_${h}`;
}

export interface ExecutorDeps {
  registry: ToolRegistry;
  runs: RunRegistry;
  events: EventStore;
  approvals: ApprovalStore;
  store: DataStorePort;
  /** FOUNDATION-06 §5/§15 permission resolver: the set of permission tokens
   *  the calling identity holds. When present, a tool's requiredPermissions
   *  must be a subset — enforced fail-closed here so the denial still leaves a
   *  run + event trace (single execution authority). */
  permissionsFor?(ctx: ToolCallContext): string[];
}

export class ToolExecutor {
  constructor(private deps: ExecutorDeps) {}

  async execute(ctx: ToolCallContext, toolId: string, input: Record<string, unknown>): Promise<ToolOutcome> {
    // 1. Identity gate (fail closed).
    try {
      assertTenantContext(ctx);
    } catch (e) {
      const code = e instanceof DataError ? e.code : "TENANT_MISSING";
      throw new ToolError(code, code);
    }

    // 2. Every attempt gets a run (source of truth) + requested event.
    //    A supplied idempotencyKey maps deterministically to one run; replaying
    //    an already-settled run returns its stored result instead of re-running.
    const runId = ctx.idempotencyKey ? idempotentRunId(ctx.tenantId, ctx.idempotencyKey) : undefined;
    const run = await this.deps.runs.create(ctx, {
      taskClass: "L0_DIRECT",
      actorId: ctx.actorId,
      toolName: toolId,
      runId,
      idempotencyKey: ctx.idempotencyKey ?? null,
    });
    if (runId && isTerminal(run.status)) {
      return {
        ok: run.status === "COMPLETED",
        toolId,
        output: run.status === "COMPLETED" ? (run.result ?? null) : null,
        runId: run.runId,
        executionId: "replay",
        error: run.status === "COMPLETED" ? undefined : run.status,
      };
    }
    const finishDenied = async (code: string): Promise<ToolOutcome> => {
      const executionId = newId("exec");
      await this.deps.store.insertExecution({
        executionId,
        runId: run.runId,
        tenantId: ctx.tenantId,
        traceId: ctx.traceId,
        toolId,
        status: "DENIED",
        startedAt: nowIso(),
        finishedAt: nowIso(),
        error: code,
      });
      await this.deps.events.append(ctx, run.runId, "tool.requested", { toolId, input: {} });
      await this.deps.events.append(ctx, run.runId, "tool.failed", { toolId, error: code });
      await this.deps.runs.queue(ctx, run.runId);
      await this.deps.runs.start(ctx, run.runId);
      await this.deps.runs.fail(ctx, run.runId, { error: code });
      return { ok: false, toolId, output: null, runId: run.runId, executionId, error: code };
    };

    // 3. Resolve (unknown tool / tenant allowlist => deny, never throw out).
    let resolved;
    try {
      resolved = this.deps.registry.resolve(ctx, toolId);
    } catch (e) {
      const code = e instanceof ToolError ? e.code : "UNKNOWN_TOOL";
      return finishDenied(code);
    }

    // 4. Schema validation.
    const validity = validateToolInput(resolved.def, input);
    if (!validity.ok) return finishDenied(validity.errors[0]?.split(":")[0] ?? "INVALID_PARAMS");

    // 5. Capability + risk policy. Filesystem/network tools are not part of
    // FOUNDATION-02: any tool declaring them is denied until its specialized
    // phase ships its security gate.
    if (resolved.def.filesystemAccess) return finishDenied("POLICY_DENY_FILESYSTEM");
    if (resolved.def.networkAccess) return finishDenied("POLICY_DENY_NETWORK");

    // 5b. FOUNDATION-06 §5/§15 permission gate (fail-closed). Only enforced
    //     when the host supplies a permission resolver; a missing grant denies
    //     BEFORE any handler runs and still produces a run + event trace.
    const required = resolved.def.requiredPermissions ?? [];
    if (required.length > 0 && this.deps.permissionsFor) {
      const granted = new Set(this.deps.permissionsFor(ctx));
      const missing = required.filter((p) => !granted.has(p));
      if (missing.length > 0) return finishDenied("PERMISSION_DENIED");
    }

    // 6. Approval gate.
    if (resolved.def.requiresApproval) {
      const ok = await this.deps.approvals.isApproved(ctx, toolId, ctx.approvalId);
      if (!ok) return finishDenied("APPROVAL_REQUIRED");
    }

    // 6b. FOUNDATION-06 §12 idempotency-policy gate: a 'required' tool must be
    //     presented with an idempotency key so a retry can never become a
    //     second business mutation. Fail-closed deny (no handler runs).
    if (resolved.def.idempotencyPolicy === "required" && !ctx.idempotencyKey) {
      return finishDenied("IDEMPOTENCY_KEY_REQUIRED");
    }

    // 6c. FOUNDATION-06 §13 timeout validity: a bound must be a positive
    //     integer when declared. An invalid bound is refused, never ignored.
    const declaredTimeout = resolved.def.timeoutMs;
    if (declaredTimeout !== undefined && declaredTimeout !== null) {
      if (!Number.isFinite(declaredTimeout) || declaredTimeout <= 0) {
        return finishDenied("INVALID_TIMEOUT");
      }
    }

    // 7. Execute: run lifecycle + tool events + execution record.
    const executionId = newId("exec");
    await this.deps.store.insertExecution({
      executionId,
      runId: run.runId,
      tenantId: ctx.tenantId,
      traceId: ctx.traceId,
      toolId,
      status: "OK",
      startedAt: nowIso(),
      finishedAt: null,
      error: null,
    });
    await this.deps.runs.queue(ctx, run.runId);
    await this.deps.runs.start(ctx, run.runId);
    await this.deps.events.append(ctx, run.runId, "tool.requested", { toolId });
    await this.deps.events.append(ctx, run.runId, "tool.started", { toolId });
    try {
      const output = await runWithTimeout(resolved.handler(input, ctx), declaredTimeout);
      await this.deps.events.append(ctx, run.runId, "tool.completed", { toolId });
      await this.deps.store.updateExecution(ctx, executionId, { status: "OK", finishedAt: nowIso(), error: null });
      await this.deps.runs.complete(ctx, run.runId, { toolId }, output);
      return { ok: true, toolId, output, runId: run.runId, executionId };
    } catch (e) {
      const code = e instanceof ToolError ? e.code : e instanceof Error ? e.message : "TOOL_FAILED";
      await this.deps.events.append(ctx, run.runId, "tool.failed", { toolId, error: code });
      await this.deps.store.updateExecution(ctx, executionId, { status: "FAILED", finishedAt: nowIso(), error: code });
      await this.deps.runs.fail(ctx, run.runId, { error: code });
      return { ok: false, toolId, output: null, runId: run.runId, executionId, error: code };
    }
  }
}

/** Run a handler result to completion or reject with TOOL_TIMEOUT when the
 *  declared wall-clock bound elapses first. The timer is always cleared, so a
 *  fast handler never keeps the process alive. No second run/event system is
 *  touched: the caller owns lifecycle and events. A synchronous handler has
 *  already produced its value before the race can matter. */
function runWithTimeout<T>(result: T | Promise<T>, timeoutMs: number | null | undefined): Promise<T> {
  const value = result as Promise<T>;
  if (timeoutMs === undefined || timeoutMs === null) return Promise.resolve(value);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ToolError("TOOL_TIMEOUT", `tool exceeded ${timeoutMs}ms`)), timeoutMs);
    // Never hold the event loop open just for the guard.
    if (typeof timer === "object" && "unref" in timer) (timer as { unref: () => void }).unref();
  });
  return Promise.race([value, guard]).finally(() => {
    if (timer) clearTimeout(timer);
  }) as Promise<T>;
}
