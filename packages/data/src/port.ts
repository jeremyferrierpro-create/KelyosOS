// @kelyos/data/port — the persistence contract (FOUNDATION-03).
// A single interface describes every logical data-plane operation so the
// domain managers (RunRegistry / EventStore / ApprovalStore / ToolExecutor)
// run identically over the in-memory backend (contract tests, no infra) and
// over the real PostgreSQL backend (packages/data/src/postgres). This is the
// anti-duplication boundary: there is exactly ONE data plane, ONE event log,
// ONE run registry — the backend is the only variable.
//
// MaybePromise lets the in-memory store stay synchronous while the Postgres
// repositories return Promises; callers always await, so both satisfy the port.

import type { TenantContext } from "./context.js";
import type {
  ApprovalRow,
  RunEventRow,
  RunRow,
  TenantRow,
  ToolExecutionRow,
  ToolRow,
  UserRow,
} from "./store.js";

export type MaybePromise<T> = T | Promise<T>;

export interface StoreCounts {
  tenants: number;
  runs: number;
  events: number;
  approvals: number;
  executions: number;
}

/**
 * Durable, tenant-scoped idempotency reservation (FOUNDATION-05 §9). Backs
 * same-key/same-params replay and same-key/different-params conflict detection
 * across a process restart. `scope` namespaces the key space (the application
 * engine uses `"application"`); `requestHash` is a fingerprint of the tool +
 * canonical input; `runId` is the deterministic run the key maps to.
 */
export interface IdempotencyRow {
  tenantId: string;
  scope: string;
  idempotencyKey: string;
  requestHash: string;
  runId: string | null;
  createdAt: string;
}

/**
 * The logical data store. Every business read/write receives an explicit
 * TenantContext (tenant + trace); implementations MUST fail closed on a
 * missing/mismatched tenant (never a silent null-leak).
 */
export interface DataStorePort {
  // -- tenants / users -------------------------------------------------
  ensureTenant(tenantId: string): MaybePromise<TenantRow>;
  createUser(ctx: TenantContext, userId?: string): MaybePromise<UserRow>;

  // -- runs ------------------------------------------------------------
  insertRun(row: RunRow): MaybePromise<RunRow>;
  /** Non-throwing lookup used for idempotence replay (tenant-scoped). */
  findRun(tenantId: string, runId: string): MaybePromise<RunRow | null>;
  getRun(ctx: TenantContext, runId: string): MaybePromise<RunRow>;
  updateRun(ctx: TenantContext, runId: string, patch: Partial<RunRow>): MaybePromise<RunRow>;
  listRuns(ctx: TenantContext): MaybePromise<RunRow[]>;

  // -- events (append-only) --------------------------------------------
  appendEvent(args: {
    runId: string;
    tenantId: string;
    traceId: string;
    type: string;
    payload?: Record<string, unknown>;
  }): MaybePromise<RunEventRow>;
  listEvents(ctx: TenantContext, runId: string): MaybePromise<RunEventRow[]>;

  // -- approvals -------------------------------------------------------
  insertApproval(row: ApprovalRow): MaybePromise<ApprovalRow>;
  getApproval(ctx: TenantContext, approvalId: string): MaybePromise<ApprovalRow>;
  updateApproval(
    ctx: TenantContext,
    approvalId: string,
    patch: Partial<ApprovalRow>,
  ): MaybePromise<ApprovalRow>;

  // -- tools registry table --------------------------------------------
  registerToolRow(
    toolId: string,
    version: string,
    tenantId?: string | null,
  ): MaybePromise<ToolRow>;

  // -- tool executions -------------------------------------------------
  insertExecution(row: ToolExecutionRow): MaybePromise<ToolExecutionRow>;
  updateExecution(
    ctx: TenantContext,
    executionId: string,
    patch: Partial<ToolExecutionRow>,
  ): MaybePromise<ToolExecutionRow>;

  // -- idempotency ledger (FOUNDATION-05 §9) ---------------------------
  /**
   * Atomically reserve an idempotency key for a tenant+scope. Returns
   * `{ created: true }` when this call claimed the key (execute now), or
   * `{ created: false, existing }` when the key was already taken (the caller
   * decides replay vs conflict from `existing.requestHash`). Concurrency-safe:
   * exactly one racing caller ever gets `created: true`.
   */
  reserveIdempotency(row: IdempotencyRow): MaybePromise<{ created: boolean; existing: IdempotencyRow }>;

  // -- observability ---------------------------------------------------
  counts(): MaybePromise<StoreCounts>;
}
