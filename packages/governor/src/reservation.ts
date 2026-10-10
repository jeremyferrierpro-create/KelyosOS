// @kelyos/governor/reservation — FOUNDATION-07 model reservation ledger (§5).
// Makes the single-slot invariant EXPLICIT and traceable:
//   REQUEST -> VALIDATE -> RESERVE -> LOAD -> EXECUTE -> RELEASE
// error path: ... -> ERROR -> RELEASE ; refusal: REQUEST -> DENY ;
// occupied:   REQUEST -> DEFER.
// MAX_LOCAL_AI_CONCURRENCY = 1 is owned here too (one active reservation). The
// ledger never calls a model and never references the endpoint: "LOAD" is an
// observable lifecycle edge, and the actual inference stays the Gateway's job.
// A reservation never leaves the slot blocked: success AND failure release it.

import { createHash, randomUUID } from "node:crypto";
import type { AiDemand } from "@kelyos/contracts";
import { validateAiDemandContext } from "@kelyos/contracts";
import { ModelLifecycle, type ModelState } from "./lifecycle.js";
import { MAX_LOCAL_AI_CONCURRENCY } from "./registry.js";

export type ReservationOutcome = "RESERVED" | "DEFERRED" | "DENIED";

export interface ReservationView {
  reservationId: string;
  demandId: string;
  tenantId: string;
  runId: string;
  traceId: string;
  modelId: string;
  outcome: ReservationOutcome;
  /** Lifecycle state at the moment the view was taken. */
  state: ModelState | null;
  reservedAt: string;
  releasedAt: string | null;
  queuePos?: number;
  reason: string;
}

export interface ReserveArgs {
  demand: AiDemand;
  modelId: string;
  /** Durable-ish key: same tenant+key returns the same reservation (no double
   *  reserve / no double consume — mission §14). */
  idempotencyKey?: string;
}

function deterministicId(tenantId: string, key: string, modelId: string): string {
  return `resv_${createHash("sha256").update(`${tenantId}|${key}|${modelId}`).digest("hex").slice(0, 24)}`;
}

interface ActiveSlot {
  reservationId: string;
  modelId: string;
  tenantId: string;
  lifecycle: ModelLifecycle;
}

export class ModelReservationLedger {
  private active: ActiveSlot | null = null;
  private readonly byId = new Map<string, ReservationView>();
  private readonly byKey = new Map<string, string>();

  /** Observability snapshot of the single slot. */
  state(): { activeReservationId: string | null; residentModel: string | null; concurrency: number; maxConcurrency: number } {
    return {
      activeReservationId: this.active?.reservationId ?? null,
      residentModel: this.active?.modelId ?? null,
      concurrency: this.active ? 1 : 0,
      maxConcurrency: MAX_LOCAL_AI_CONCURRENCY,
    };
  }

  get(reservationId: string): ReservationView | undefined {
    return this.byId.get(reservationId);
  }

  /** REQUEST -> VALIDATE -> RESERVE (or DEFER / DENY). Fail-closed on missing
   *  tenant/run/trace. A busy slot DEFERs; the same key replays the same slot. */
  reserve(args: ReserveArgs): ReservationView {
    const { demand, modelId } = args;

    // VALIDATE (tenant-bound / run-bound / trace-bound): fail closed.
    const ctx = validateAiDemandContext(demand);
    if (!ctx.ok) {
      const first = ctx.errors[0] ?? "TENANT_MISSING";
      const reason = first.startsWith("TENANT_MISSING")
        ? "TENANT_MISSING"
        : first.startsWith("RUN_MISSING")
          ? "RUN_MISSING"
          : "TRACE_MISSING";
      return this.record({
        reservationId: `resv_${randomUUID()}`,
        demandId: demand.demandId,
        tenantId: demand.tenantId ?? "",
        runId: demand.runId ?? "",
        traceId: demand.traceId ?? "",
        modelId,
        outcome: "DENIED",
        state: null,
        reservedAt: new Date().toISOString(),
        releasedAt: null,
        reason,
      });
    }

    // Idempotent replay: same key + tenant + model => the same reservation.
    if (args.idempotencyKey) {
      const mapKey = `${demand.tenantId}|${args.idempotencyKey}|${modelId}`;
      const priorId = this.byKey.get(mapKey);
      if (priorId) {
        const prior = this.byId.get(priorId);
        if (prior) return prior;
      }
    }

    // One active slot at a time (MAX_LOCAL_AI_CONCURRENCY = 1).
    if (this.active) {
      const swap = this.active.modelId !== modelId;
      const view = this.record({
        reservationId: `resv_${randomUUID()}`,
        demandId: demand.demandId,
        tenantId: demand.tenantId,
        runId: demand.runId,
        traceId: demand.traceId,
        modelId,
        outcome: "DEFERRED",
        state: this.active.lifecycle.current(),
        reservedAt: new Date().toISOString(),
        releasedAt: null,
        queuePos: 1,
        reason: swap ? "MODEL_SWAP_EXCLUSIVE_BUSY" : "SLOT_BUSY",
      });
      return view;
    }

    // RESERVE -> LOAD -> (READY) -> occupy (BUSY).
    const lifecycle = new ModelLifecycle(modelId);
    lifecycle.beginLoad(); // UNLOADED -> LOADING
    lifecycle.markReady(); // LOADING -> READY
    lifecycle.reserve(); // READY -> BUSY (slot occupied)
    const reservationId = args.idempotencyKey
      ? deterministicId(demand.tenantId, args.idempotencyKey, modelId)
      : `resv_${randomUUID()}`;
    this.active = { reservationId, modelId, tenantId: demand.tenantId, lifecycle };
    if (args.idempotencyKey) {
      this.byKey.set(`${demand.tenantId}|${args.idempotencyKey}|${modelId}`, reservationId);
    }
    return this.record({
      reservationId,
      demandId: demand.demandId,
      tenantId: demand.tenantId,
      runId: demand.runId,
      traceId: demand.traceId,
      modelId,
      outcome: "RESERVED",
      state: lifecycle.current(),
      reservedAt: new Date().toISOString(),
      releasedAt: null,
      reason: "SLOT_GRANTED",
    });
  }

  /** EXECUTE then RELEASE. The slot is released on BOTH success and failure,
   *  so an error never leaves a blocked slot (mission §5). Tenant-gated. */
  async execute<T>(reservationId: string, tenantId: string, fn: () => Promise<T>): Promise<{ ok: boolean; value?: T; error?: string }> {
    const slot = this.active;
    const view = this.byId.get(reservationId);
    if (!view || view.outcome !== "RESERVED") {
      return { ok: false, error: "RESERVATION_NOT_ACTIVE" };
    }
    if (view.tenantId !== tenantId) {
      return { ok: false, error: "TENANT_DENY" };
    }
    if (!slot || slot.reservationId !== reservationId) {
      return { ok: false, error: "RESERVATION_NOT_ACTIVE" };
    }
    try {
      const value = await fn();
      this.settleRelease(slot, "EXECUTED_OK");
      return { ok: true, value };
    } catch (e) {
      // ERROR -> RELEASE: mark FAILED, drain through RELEASING -> UNLOADED.
      try {
        slot.lifecycle.fail();
      } catch {
        /* already in a non-failable state; release path below still frees slot */
      }
      this.settleRelease(slot, "EXECUTED_ERROR");
      return { ok: false, error: e instanceof Error ? e.message : "EXECUTION_ERROR" };
    }
  }

  /** Manual RELEASE without executing (e.g. reserved then abandoned). */
  release(reservationId: string, tenantId: string): ReservationView {
    const view = this.byId.get(reservationId);
    if (!view) throw new Error("RESERVATION_NOT_FOUND");
    if (view.tenantId !== tenantId) throw new Error("TENANT_DENY");
    if (this.active && this.active.reservationId === reservationId) {
      this.settleRelease(this.active, "RELEASED");
    }
    return this.byId.get(reservationId) as ReservationView;
  }

  /** Drive the lifecycle to UNLOADED and free the single slot. Idempotent. */
  private settleRelease(slot: ActiveSlot, reason: string): void {
    const lc = slot.lifecycle;
    let s = lc.current();
    try {
      if (s === "BUSY") s = lc.completeExecution(); // BUSY -> READY
      if (s === "FAILED") s = lc.beginRelease(); // FAILED -> RELEASING
      if (s === "READY") s = lc.beginRelease(); // READY -> RELEASING
      if (s === "RELEASING") lc.finishRelease(); // RELEASING -> UNLOADED
    } catch {
      /* defensive: never strand the slot on an unexpected edge */
    }
    const finalView = this.byId.get(slot.reservationId);
    if (finalView) {
      finalView.state = lc.current();
      finalView.releasedAt = new Date().toISOString();
      finalView.reason = reason;
    }
    if (this.active?.reservationId === slot.reservationId) this.active = null;
  }

  private record(view: ReservationView): ReservationView {
    this.byId.set(view.reservationId, view);
    return view;
  }
}
