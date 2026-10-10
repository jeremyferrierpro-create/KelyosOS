// @kelyos/data/postgres/pg-store — real PostgreSQL implementation of the
// DataStorePort. The domain managers (RunRegistry / EventStore / ApprovalStore
// / ToolExecutor) run over THIS unchanged, so the vertical slice exercises the
// same invariants as the in-memory contract backend — one data plane, two backends.
// Every business call opens a tenant-scoped transaction (RLS + explicit WHERE);
// global/admin reads (registry rows, counts) use an untunneled transaction.

import { DataError, type TenantContext } from "../context.js";
import type {
  ApprovalRow,
  RunEventRow,
  RunRow,
  TenantRow,
  ToolExecutionRow,
  ToolRow,
  UserRow,
} from "../store.js";
import type { DataStorePort, IdempotencyRow, StoreCounts } from "../port.js";
import type { PostgresPool } from "./pool.js";
import * as repo from "./repositories.js";

export class PgDataStore implements DataStorePort {
  constructor(private readonly pool: PostgresPool) {}

  private tenant<T>(tenantId: string, fn: (c: import("./pool.js").PgClient) => Promise<T>): Promise<T> {
    if (!tenantId || !tenantId.trim()) return Promise.reject(new DataError("TENANT_MISSING", "tenantId is required"));
    return this.pool.withTenant(tenantId, fn);
  }

  ensureTenant(tenantId: string): Promise<TenantRow> {
    return this.tenant(tenantId, (c) => repo.ensureTenant(c, tenantId));
  }

  createUser(ctx: TenantContext, userId?: string): Promise<UserRow> {
    return this.tenant(ctx.tenantId, (c) => repo.createUser(c, ctx, userId));
  }

  insertRun(row: RunRow): Promise<RunRow> {
    return this.tenant(row.tenantId, (c) => repo.insertRun(c, row));
  }

  findRun(tenantId: string, runId: string): Promise<RunRow | null> {
    return this.tenant(tenantId, (c) => repo.findRun(c, tenantId, runId));
  }

  getRun(ctx: TenantContext, runId: string): Promise<RunRow> {
    return this.tenant(ctx.tenantId, (c) => repo.getRun(c, ctx, runId));
  }

  updateRun(ctx: TenantContext, runId: string, patch: Partial<RunRow>): Promise<RunRow> {
    return this.tenant(ctx.tenantId, (c) => repo.updateRun(c, ctx, runId, patch));
  }

  listRuns(ctx: TenantContext): Promise<RunRow[]> {
    return this.tenant(ctx.tenantId, (c) => repo.listRuns(c, ctx));
  }

  appendEvent(args: {
    runId: string;
    tenantId: string;
    traceId: string;
    type: string;
    payload?: Record<string, unknown>;
  }): Promise<RunEventRow> {
    return this.tenant(args.tenantId, (c) => repo.appendEvent(c, args));
  }

  listEvents(ctx: TenantContext, runId: string): Promise<RunEventRow[]> {
    return this.tenant(ctx.tenantId, (c) => repo.listEvents(c, ctx, runId));
  }

  insertApproval(row: ApprovalRow): Promise<ApprovalRow> {
    return this.tenant(row.tenantId, (c) => repo.insertApproval(c, row));
  }

  getApproval(ctx: TenantContext, approvalId: string): Promise<ApprovalRow> {
    return this.tenant(ctx.tenantId, (c) => repo.getApproval(c, ctx, approvalId));
  }

  updateApproval(ctx: TenantContext, approvalId: string, patch: Partial<ApprovalRow>): Promise<ApprovalRow> {
    return this.tenant(ctx.tenantId, (c) => repo.updateApproval(c, ctx, approvalId, patch));
  }

  /** Global registry rows are written on an untunneled transaction (owner role). */
  registerToolRow(toolId: string, version: string, tenantId: string | null = null): Promise<ToolRow> {
    return this.pool.transaction((c) => repo.registerToolRow(c, toolId, version, tenantId));
  }

  insertExecution(row: ToolExecutionRow): Promise<ToolExecutionRow> {
    return this.tenant(row.tenantId, (c) => repo.insertExecution(c, row));
  }

  updateExecution(ctx: TenantContext, executionId: string, patch: Partial<ToolExecutionRow>): Promise<ToolExecutionRow> {
    return this.tenant(ctx.tenantId, (c) => repo.updateExecution(c, ctx, executionId, patch));
  }

  reserveIdempotency(row: IdempotencyRow): Promise<{ created: boolean; existing: IdempotencyRow }> {
    return this.tenant(row.tenantId, (c) => repo.reserveIdempotency(c, row));
  }

  counts(): Promise<StoreCounts> {
    return this.pool.transaction((c) => repo.counts(c));
  }

  /** Closes the underlying pool. */
  shutdown(): Promise<void> {
    return this.pool.shutdown();
  }
}
