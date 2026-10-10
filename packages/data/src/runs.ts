// @kelyos/data/runs — RunRegistry: single source of execution truth.
// States: CREATED QUEUED RUNNING COMPLETED FAILED CANCEL_REQUESTED CANCELLED.
// STOP (presentation: cut TTS/stream of current channel) is NOT a run state
// and never appears here. CANCEL (authority: revoke + compensate + terminal)
// is the only way to terminate from outside: RUNNING/QUEUED/CREATED ->
// CANCEL_REQUESTED -> CANCELLED. Illegal transitions are refused.
//
// FOUNDATION-03: the registry is backend-agnostic (DataStorePort). All store
// access is awaited so the exact same code runs over in-memory and PostgreSQL.

import { assertTenantContext, type TenantContext } from "./context.js";
import { DataError } from "./context.js";
import { newId, nowIso, type RunRow, type RunStatus } from "./store.js";
import type { DataStorePort } from "./port.js";

const TERMINAL: ReadonlySet<RunStatus> = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

const ALLOWED: Record<RunStatus, readonly RunStatus[]> = {
  CREATED: ["QUEUED", "CANCEL_REQUESTED"],
  QUEUED: ["RUNNING", "CANCEL_REQUESTED"],
  RUNNING: ["COMPLETED", "FAILED", "CANCEL_REQUESTED"],
  COMPLETED: [],
  FAILED: [],
  CANCEL_REQUESTED: ["CANCELLED"],
  CANCELLED: [],
};

const EVENT_FOR: Record<string, string> = {
  CREATED: "run.created",
  QUEUED: "run.queued",
  RUNNING: "run.started",
  COMPLETED: "run.completed",
  FAILED: "run.failed",
  CANCEL_REQUESTED: "run.cancel_requested",
  CANCELLED: "run.cancelled",
};

export function isTerminal(status: RunStatus): boolean {
  return TERMINAL.has(status);
}

export function allowedTransitions(from: RunStatus): readonly RunStatus[] {
  return ALLOWED[from] ?? [];
}

export class RunRegistry {
  constructor(private store: DataStorePort) {}

  async create(
    ctx: TenantContext,
    args: {
      taskClass: string;
      actorId?: string;
      toolName?: string;
      runId?: string;
      idempotencyKey?: string | null;
    },
  ): Promise<RunRow> {
    assertTenantContext(ctx);
    if (!args.taskClass || !args.taskClass.trim()) throw new DataError("INVALID_RUN", "taskClass is required");
    await this.store.ensureTenant(ctx.tenantId);
    // Idempotent replay: a caller-supplied runId that already exists for this
    // tenant returns the existing run and never double-creates.
    if (args.runId) {
      const existing = await this.store.findRun(ctx.tenantId, args.runId);
      if (existing) return existing;
    }
    const row: RunRow = {
      runId: args.runId ?? newId("run"),
      tenantId: ctx.tenantId,
      traceId: ctx.traceId,
      actorId: args.actorId ?? ctx.actorId ?? null,
      taskClass: args.taskClass,
      toolName: args.toolName ?? null,
      status: "CREATED",
      createdAt: nowIso(),
      startedAt: null,
      finishedAt: null,
      idempotencyKey: args.idempotencyKey ?? null,
    };
    await this.store.insertRun(row);
    await this.store.appendEvent({
      runId: row.runId,
      tenantId: row.tenantId,
      traceId: row.traceId,
      type: "run.created",
      payload: { taskClass: row.taskClass, toolName: row.toolName },
    });
    return row;
  }

  async transition(
    ctx: TenantContext,
    runId: string,
    to: RunStatus,
    detail?: Record<string, unknown>,
  ): Promise<RunRow> {
    assertTenantContext(ctx);
    const row = await this.store.getRun(ctx, runId); // tenant gate
    const allowed = ALLOWED[row.status] ?? [];
    if (!allowed.includes(to)) {
      throw new DataError("ILLEGAL_TRANSITION", `cannot transition run ${runId} from ${row.status} to ${to}`);
    }
    const patch: Partial<RunRow> = { status: to };
    if (to === "RUNNING" && !row.startedAt) patch.startedAt = nowIso();
    if (TERMINAL.has(to) && !row.finishedAt) patch.finishedAt = nowIso();
    const next = await this.store.updateRun(ctx, runId, patch);
    await this.store.appendEvent({
      runId,
      tenantId: row.tenantId,
      traceId: ctx.traceId,
      type: EVENT_FOR[to] ?? "run.transition",
      payload: { from: row.status, to, ...(detail ?? {}) },
    });
    return next;
  }

  async queue(ctx: TenantContext, runId: string): Promise<RunRow> {
    return this.transition(ctx, runId, "QUEUED");
  }

  async start(ctx: TenantContext, runId: string): Promise<RunRow> {
    return this.transition(ctx, runId, "RUNNING");
  }

  /** Persist an optional deterministic result payload atomically with COMPLETED. */
  async complete(
    ctx: TenantContext,
    runId: string,
    detail?: Record<string, unknown>,
    result?: unknown,
  ): Promise<RunRow> {
    if (result !== undefined) {
      await this.store.updateRun(ctx, runId, { result }); // tenant-gated internally
    }
    return this.transition(ctx, runId, "COMPLETED", detail);
  }

  async fail(ctx: TenantContext, runId: string, detail?: Record<string, unknown>): Promise<RunRow> {
    return this.transition(ctx, runId, "FAILED", detail);
  }

  /** Authority path: request cancellation (does not stop presentation). */
  async requestCancel(ctx: TenantContext, runId: string): Promise<RunRow> {
    return this.transition(ctx, runId, "CANCEL_REQUESTED");
  }

  /** Authority path: confirm cancellation (terminal). */
  async confirmCancel(ctx: TenantContext, runId: string): Promise<RunRow> {
    return this.transition(ctx, runId, "CANCELLED");
  }

  async get(ctx: TenantContext, runId: string): Promise<RunRow> {
    return this.store.getRun(ctx, runId);
  }

  async list(ctx: TenantContext): Promise<RunRow[]> {
    return this.store.listRuns(ctx);
  }
}
