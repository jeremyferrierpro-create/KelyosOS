// @kelyos/data/approvals — human approval gate (L4).
// PENDING -> APPROVED | REJECTED; TTL expiry -> EXPIRED which is always a
// DENY (never auto-approve). Approvals are tenant-scoped and bound to one
// toolId (+ optional runId). The ToolExecutor resolves them; never the LLM.

import { assertTenantContext, DataError, type TenantContext } from "./context.js";
import { newId, nowIso, type ApprovalRow, type ApprovalStatus } from "./store.js";
import type { DataStorePort } from "./port.js";

export const DEFAULT_APPROVAL_TTL_MS = 15 * 60 * 1000;

export class ApprovalStore {
  constructor(private store: DataStorePort) {}

  async request(
    ctx: TenantContext,
    args: { toolId: string; actorId: string; runId?: string; ttlMs?: number; approvalId?: string },
  ): Promise<ApprovalRow> {
    assertTenantContext(ctx);
    if (!args.toolId || !args.toolId.trim()) throw new DataError("INVALID_APPROVAL", "toolId is required");
    if (!args.actorId || !args.actorId.trim()) throw new DataError("ACTOR_MISSING", "actorId is required");
    await this.store.ensureTenant(ctx.tenantId);
    const row: ApprovalRow = {
      approvalId: args.approvalId ?? newId("appr"),
      tenantId: ctx.tenantId,
      traceId: ctx.traceId,
      runId: args.runId ?? null,
      toolId: args.toolId,
      actorId: args.actorId,
      status: "PENDING",
      requestedAt: nowIso(),
      resolvedAt: null,
      ttlMs: args.ttlMs ?? DEFAULT_APPROVAL_TTL_MS,
    };
    await this.store.insertApproval(row);
    // An approval event is a RUN-scoped event (run_events.run_id is a FK to
    // runs). Only append it when the approval is bound to a real run; a
    // standalone approval (runId null) persists in the approvals table and must
    // not fabricate a run_id. Keeping this invariant makes the in-memory and
    // PostgreSQL backends behave identically (one data architecture).
    if (row.runId) {
      await this.store.appendEvent({
        runId: row.runId,
        tenantId: row.tenantId,
        traceId: row.traceId,
        type: "approval.requested",
        payload: { approvalId: row.approvalId, toolId: row.toolId },
      });
    }
    return row;
  }

  /** Returns current status, sweeping TTL first (EXPIRED is terminal DENY). */
  async status(ctx: TenantContext, approvalId: string): Promise<ApprovalStatus> {
    const row = await this.store.getApproval(ctx, approvalId); // tenant gate
    if (row.status === "PENDING" && this.isExpired(row)) {
      const next = await this.store.updateApproval(ctx, approvalId, { status: "EXPIRED", resolvedAt: nowIso() });
      return next.status;
    }
    return row.status;
  }

  async resolve(ctx: TenantContext, approvalId: string, decision: "APPROVED" | "REJECTED"): Promise<ApprovalRow> {
    assertTenantContext(ctx, { requireActor: true });
    const current = await this.status(ctx, approvalId); // sweeps expiry under tenant gate
    if (current !== "PENDING") {
      throw new DataError("APPROVAL_SETTLED", `approval ${approvalId} is ${current}, cannot resolve`);
    }
    const next = await this.store.updateApproval(ctx, approvalId, { status: decision, resolvedAt: nowIso() });
    // Same run-scope rule as request(): emit the resolution event only when the
    // approval belongs to an existing run.
    if (next.runId) {
      await this.store.appendEvent({
        runId: next.runId,
        tenantId: next.tenantId,
        traceId: ctx.traceId,
        type: "approval.resolved",
        payload: { approvalId, decision },
      });
    }
    return next;
  }

  /** Valid approval for executing toolId in this tenant (fail-closed). */
  async isApproved(
    ctx: TenantContext,
    toolId: string,
    approvalId: string | null | undefined,
  ): Promise<boolean> {
    if (!approvalId) return false;
    let row;
    try {
      row = await this.store.getApproval(ctx, approvalId);
    } catch {
      return false;
    }
    if (row.toolId !== toolId) return false;
    return (await this.status(ctx, approvalId)) === "APPROVED";
  }

  isExpired(row: ApprovalRow): boolean {
    return Date.now() - Date.parse(row.requestedAt) > row.ttlMs;
  }

  async get(ctx: TenantContext, approvalId: string): Promise<ApprovalRow> {
    const row = await this.store.getApproval(ctx, approvalId);
    if (row.status === "PENDING" && this.isExpired(row)) {
      return this.store.updateApproval(ctx, approvalId, { status: "EXPIRED", resolvedAt: nowIso() });
    }
    return row;
  }
}
