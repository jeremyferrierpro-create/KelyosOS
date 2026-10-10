// @kelyos/data/events — append-only typed event log.
// Events are never updated or deleted through this API. Every event carries
// runId + tenantId + traceId + timestamp. Consumers read via list() which is
// tenant-gated through the owning run.

import { assertTenantContext, DataError, type TenantContext } from "./context.js";
import { newId, nowIso, type RunEventRow } from "./store.js";
import type { DataStorePort } from "./port.js";

export const RUN_EVENT_TYPES = [
  "run.created",
  "run.queued",
  "run.started",
  "tool.requested",
  "tool.started",
  "tool.completed",
  "tool.failed",
  "approval.requested",
  "approval.resolved",
  "run.completed",
  "run.failed",
  "run.cancel_requested",
  "run.cancelled",
  // FOUNDATION-07 — AI demand & resource lifecycle (existing EventStore only,
  // migration 0004 widens the run_events.type CHECK to this superset).
  "ai.demand.created",
  "ai.demand.decided",
  "ai.demand.denied",
  "ai.demand.deferred",
  "ai.resource.reserved",
  "ai.model.loading",
  "ai.model.ready",
  "ai.model.busy",
  "ai.model.released",
  // FOUNDATION-08 — controlled local inference (existing EventStore only,
  // migration 0005 widens the run_events.type CHECK to this superset).
  "ai.inference.requested",
  "ai.inference.started",
  "ai.inference.completed",
  "ai.inference.failed",
  "ai.model.loaded",
  "ai.model.releasing",
  // FOUNDATION-10 — deterministic multi-step orchestration observations. Every
  // structured Observation of the decision loop is journalled on the ONE
  // canonical EventStore as an `orchestration.observation` event (no parallel
  // journal); migration 0006 widens the run_events.type CHECK to include it.
  "orchestration.observation",
] as const;

export type RunEventType = (typeof RUN_EVENT_TYPES)[number];

export function isKnownEventType(t: string): t is RunEventType {
  return (RUN_EVENT_TYPES as readonly string[]).includes(t);
}

export class EventStore {
  constructor(private store: DataStorePort) {}

  async append(
    ctx: TenantContext,
    runId: string,
    type: RunEventType,
    payload: Record<string, unknown> = {},
  ): Promise<RunEventRow> {
    assertTenantContext(ctx);
    if (!isKnownEventType(type)) throw new DataError("UNKNOWN_EVENT", `unknown event type ${type}`);
    // Tenant gate: the run owns the tenant; cross-tenant append is denied.
    const run = await this.store.getRun(ctx, runId);
    return this.store.appendEvent({
      runId,
      tenantId: run.tenantId,
      traceId: ctx.traceId,
      type,
      payload,
    });
  }

  async list(ctx: TenantContext, runId: string): Promise<RunEventRow[]> {
    assertTenantContext(ctx);
    return this.store.listEvents(ctx, runId);
  }
}

/** Test/shim helper: raw typed row without a registry (kept tenant-safe). */
export function buildEventRow(args: {
  runId: string;
  tenantId: string;
  traceId: string;
  type: string;
  payload?: Record<string, unknown>;
}): RunEventRow {
  return {
    seq: 0,
    eventId: newId("evt"),
    runId: args.runId,
    tenantId: args.tenantId,
    traceId: args.traceId,
    type: args.type,
    at: nowIso(),
    payload: args.payload ?? {},
  };
}
