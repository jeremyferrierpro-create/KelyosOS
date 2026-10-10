// @kelyos/data/store — single vNext data chain (FOUNDATION-02).
// Minimal tables: tenants, users, runs, run_events, approvals, tools,
// tool_executions. Every business read/write takes a TenantContext and
// fails closed on cross-tenant access. This in-memory store implements
// the exact invariants of database/migrations/0001_foundation.sql so
// unit/integration/E2E prove the contracts without external infra.
// A live Postgres applies the same DDL + RLS (see migration file).

import { randomUUID } from "node:crypto";
import { assertTenantContext, DataError, type TenantContext } from "./context.js";
import type { DataStorePort, IdempotencyRow, StoreCounts } from "./port.js";

export type RunStatus =
  | "CREATED"
  | "QUEUED"
  | "RUNNING"
  | "COMPLETED"
  | "FAILED"
  | "CANCEL_REQUESTED"
  | "CANCELLED";

export type ApprovalStatus = "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED";

export interface TenantRow {
  tenantId: string;
  createdAt: string;
}

export interface UserRow {
  userId: string;
  tenantId: string;
  createdAt: string;
}

export interface RunRow {
  runId: string;
  tenantId: string;
  traceId: string;
  actorId: string | null;
  taskClass: string;
  toolName: string | null;
  status: RunStatus;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** Deterministic vertical-slice result payload (nullable; auditability). */
  result?: unknown;
  /** Optional idempotency key guarding against double execution on replay. */
  idempotencyKey?: string | null;
}

export interface RunEventRow {
  seq: number;
  eventId: string;
  runId: string;
  tenantId: string;
  traceId: string;
  type: string;
  at: string;
  payload: Record<string, unknown>;
}

export interface ApprovalRow {
  approvalId: string;
  tenantId: string;
  traceId: string;
  runId: string | null;
  toolId: string;
  actorId: string;
  status: ApprovalStatus;
  requestedAt: string;
  resolvedAt: string | null;
  ttlMs: number;
}

export interface ToolRow {
  toolId: string;
  version: string;
  tenantId: string | null; // null = global definition, visible to all tenants
  registeredAt: string;
}

export interface ToolExecutionRow {
  executionId: string;
  runId: string;
  tenantId: string;
  traceId: string;
  toolId: string;
  status: "OK" | "DENIED" | "FAILED";
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
}

export function newId(prefix: string): string {
  return `${prefix}_${randomUUID()}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Single data chain. Tenant isolation rule: any row carrying a tenantId
 * can only be read/written with a context whose tenantId matches exactly.
 * Global tool definitions (tenantId null) are readable by any tenant.
 */
export class DataStore implements DataStorePort {
  private tenants = new Map<string, TenantRow>();
  private users = new Map<string, UserRow>();
  private runs = new Map<string, RunRow>();
  private events: RunEventRow[] = [];
  private eventsByRun = new Map<string, RunEventRow[]>();
  private approvals = new Map<string, ApprovalRow>();
  private tools = new Map<string, ToolRow>();
  private executions = new Map<string, ToolExecutionRow>();
  private idempotency = new Map<string, IdempotencyRow>();
  private seq = 0;

  // -- tenants / users -------------------------------------------------

  ensureTenant(tenantId: string): TenantRow {
    if (!tenantId || !tenantId.trim()) throw new DataError("TENANT_MISSING", "tenantId is required");
    let row = this.tenants.get(tenantId);
    if (!row) {
      row = { tenantId, createdAt: nowIso() };
      this.tenants.set(tenantId, row);
    }
    return row;
  }

  createUser(ctx: TenantContext, userId?: string): UserRow {
    assertTenantContext(ctx);
    const row: UserRow = { userId: userId ?? newId("user"), tenantId: ctx.tenantId, createdAt: nowIso() };
    this.users.set(row.userId, row);
    return row;
  }

  // -- runs ------------------------------------------------------------

  insertRun(row: RunRow): RunRow {
    if (!row.tenantId || !row.tenantId.trim()) throw new DataError("TENANT_MISSING", "run requires tenantId");
    if (!row.traceId || !row.traceId.trim()) throw new DataError("TRACE_MISSING", "run requires traceId");
    if (this.runs.has(row.runId)) throw new DataError("RUN_CONFLICT", `run ${row.runId} already exists`);
    this.runs.set(row.runId, row);
    return row;
  }

  /** Non-throwing, tenant-scoped lookup used for idempotent replay. */
  findRun(tenantId: string, runId: string): RunRow | null {
    const row = this.runs.get(runId);
    if (!row || row.tenantId !== tenantId) return null;
    return row;
  }

  /** Tenant-scoped read: cross-tenant runId => TENANT_DENY (never null-leak). */
  getRun(ctx: TenantContext, runId: string): RunRow {
    assertTenantContext(ctx);
    const row = this.runs.get(runId);
    if (!row) throw new DataError("RUN_NOT_FOUND", `run ${runId} not found`);
    if (row.tenantId !== ctx.tenantId) throw new DataError("TENANT_DENY", "cross-tenant run access denied");
    return row;
  }

  updateRun(ctx: TenantContext, runId: string, patch: Partial<RunRow>): RunRow {
    const row = this.getRun(ctx, runId); // enforces tenant
    const next = { ...row, ...patch, runId: row.runId, tenantId: row.tenantId };
    this.runs.set(runId, next);
    return next;
  }

  listRuns(ctx: TenantContext): RunRow[] {
    assertTenantContext(ctx);
    return [...this.runs.values()].filter((r) => r.tenantId === ctx.tenantId);
  }

  // -- events (append-only) --------------------------------------------

  appendEvent(args: {
    runId: string;
    tenantId: string;
    traceId: string;
    type: string;
    payload?: Record<string, unknown>;
  }): RunEventRow {
    if (!args.tenantId || !args.tenantId.trim()) throw new DataError("TENANT_MISSING", "event requires tenantId");
    if (!args.traceId || !args.traceId.trim()) throw new DataError("TRACE_MISSING", "event requires traceId");
    this.seq += 1;
    const row: RunEventRow = {
      seq: this.seq,
      eventId: newId("evt"),
      runId: args.runId,
      tenantId: args.tenantId,
      traceId: args.traceId,
      type: args.type,
      at: nowIso(),
      payload: args.payload ?? {},
    };
    this.events.push(row);
    const list = this.eventsByRun.get(args.runId) ?? [];
    list.push(row);
    this.eventsByRun.set(args.runId, list);
    return row;
  }

  listEvents(ctx: TenantContext, runId: string): RunEventRow[] {
    this.getRun(ctx, runId); // tenant gate first: unknown/forbidden run => deny
    return [...(this.eventsByRun.get(runId) ?? [])].sort((a, b) => a.seq - b.seq);
  }

  // -- approvals ---------------------------------------------------------

  insertApproval(row: ApprovalRow): ApprovalRow {
    if (!row.tenantId || !row.tenantId.trim()) throw new DataError("TENANT_MISSING", "approval requires tenantId");
    this.approvals.set(row.approvalId, row);
    return row;
  }

  getApproval(ctx: TenantContext, approvalId: string): ApprovalRow {
    assertTenantContext(ctx);
    const row = this.approvals.get(approvalId);
    if (!row) throw new DataError("APPROVAL_NOT_FOUND", `approval ${approvalId} not found`);
    if (row.tenantId !== ctx.tenantId) throw new DataError("TENANT_DENY", "cross-tenant approval access denied");
    return row;
  }

  updateApproval(ctx: TenantContext, approvalId: string, patch: Partial<ApprovalRow>): ApprovalRow {
    const row = this.getApproval(ctx, approvalId);
    const next = { ...row, ...patch, approvalId: row.approvalId, tenantId: row.tenantId };
    this.approvals.set(approvalId, next);
    return next;
  }

  // -- tools registry table ----------------------------------------------

  registerToolRow(toolId: string, version: string, tenantId: string | null = null): ToolRow {
    const key = tenantId ? `${tenantId}:${toolId}` : toolId;
    let row = this.tools.get(key);
    if (!row) {
      row = { toolId, version, tenantId, registeredAt: nowIso() };
      this.tools.set(key, row);
    }
    return row;
  }

  // -- tool executions -----------------------------------------------------

  insertExecution(row: ToolExecutionRow): ToolExecutionRow {
    if (!row.tenantId || !row.tenantId.trim()) throw new DataError("TENANT_MISSING", "execution requires tenantId");
    this.executions.set(row.executionId, row);
    return row;
  }

  updateExecution(ctx: TenantContext, executionId: string, patch: Partial<ToolExecutionRow>): ToolExecutionRow {
    assertTenantContext(ctx);
    const row = this.executions.get(executionId);
    if (!row) throw new DataError("EXECUTION_NOT_FOUND", `execution ${executionId} not found`);
    if (row.tenantId !== ctx.tenantId) throw new DataError("TENANT_DENY", "cross-tenant execution access denied");
    const next = { ...row, ...patch, executionId: row.executionId, tenantId: row.tenantId };
    this.executions.set(executionId, next);
    return next;
  }

  // -- idempotency ledger (FOUNDATION-05 §9) ---------------------------

  reserveIdempotency(row: IdempotencyRow): { created: boolean; existing: IdempotencyRow } {
    if (!row.tenantId || !row.tenantId.trim()) throw new DataError("TENANT_MISSING", "idempotency requires tenantId");
    if (!row.scope || !row.idempotencyKey) throw new DataError("INVALID_IDEMPOTENCY", "scope and idempotencyKey are required");
    const key = `${row.tenantId}:${row.scope}:${row.idempotencyKey}`;
    const existing = this.idempotency.get(key);
    if (existing) return { created: false, existing };
    this.idempotency.set(key, { ...row });
    return { created: true, existing: { ...row } };
  }

  counts(): StoreCounts {
    return {
      tenants: this.tenants.size,
      runs: this.runs.size,
      events: this.events.length,
      approvals: this.approvals.size,
      executions: this.executions.size,
    };
  }
}
