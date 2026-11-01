/**
 * KelyOS kernel — mission persistence port + adapters (Phase 2).
 *
 * Mirrors the Phase 1 store pattern: a narrow port so the Operator Core is
 * independent of the storage engine, with a deterministic in-memory adapter
 * (offline unit/security tests) and a Postgres/Neon adapter (real persistence).
 *
 * Transitions use a compare-and-set (WHERE id AND tenant AND state = expected) so a
 * state change is applied at most once and a lifecycle event is emitted only when the
 * CAS actually mutated the row — no duplicate events on retry, no cross-tenant write.
 */
import { and, desc, eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured, kernelMissions, kernelMissionEvents } from "@/lib/db";
import type { MissionRecord, MissionState, MissionEvent } from "./mission";

interface RawMission {
  id: string;
  tenantId: string;
  principalId: string;
  correlationId: string;
  contractVersion: number;
  request: string;
  state: string;
  idempotencyKey: string | null;
  kernelProjectId: string | null;
  result: unknown | null;
  error: { code: string; message: string } | null;
  createdAt: Date;
  startedAt: Date | null;
  updatedAt: Date;
  finishedAt: Date | null;
}

function toMission(r: RawMission): MissionRecord {
  return {
    id: r.id,
    tenantId: r.tenantId,
    principalId: r.principalId,
    correlationId: r.correlationId,
    contractVersion: r.contractVersion,
    request: r.request,
    state: r.state as MissionState,
    idempotencyKey: r.idempotencyKey,
    projectId: r.kernelProjectId ?? null,
    result: r.result ?? null,
    error: r.error ?? null,
    createdAt: r.createdAt.toISOString(),
    startedAt: r.startedAt ? r.startedAt.toISOString() : null,
    updatedAt: r.updatedAt.toISOString(),
    finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
  };
}

export interface InsertMissionArgs {
  tenantId: string;
  principalId: string;
  correlationId: string;
  contractVersion: number;
  request: string;
  idempotencyKey: string | null;
  /** Feature 039 (C-118, D-FK-12) — ancre mission → projet (null = mission sans projet). */
  projectId: string | null;
}

export interface CasStateArgs {
  id: string;
  tenantId: string;
  fromState: MissionState;
  toState: MissionState;
  startedAt?: Date | null;
  finishedAt?: Date | null;
  result?: unknown | null;
  error?: { code: string; message: string } | null;
}

export interface AddEventArgs {
  missionId: string;
  type: MissionEvent["type"];
  fromState: MissionState | null;
  toState: MissionState;
  correlationId: string;
}

export interface MissionStore {
  insertMission(a: InsertMissionArgs): Promise<MissionRecord>;
  findByIdempotencyKey(tenantId: string, key: string): Promise<MissionRecord | null>;
  getForTenant(id: string, tenantId: string): Promise<MissionRecord | null>;
  listForTenant(tenantId: string, limit: number): Promise<MissionRecord[]>;
  /** Compare-and-set on (id, tenant, state). Returns the new record, or null if state didn't match. */
  casState(a: CasStateArgs): Promise<MissionRecord | null>;
  addEvent(a: AddEventArgs): Promise<void>;
  listEvents(missionId: string, limit: number): Promise<MissionEvent[]>;
}

/** Neon/Drizzle adapter. */
export function postgresMissionStore(): MissionStore {
  return {
    async insertMission(a) {
      const [row] = await getDb()
        .insert(kernelMissions)
        .values({
          tenantId: a.tenantId,
          principalId: a.principalId,
          correlationId: a.correlationId,
          contractVersion: a.contractVersion,
          request: a.request,
          state: "queued",
          idempotencyKey: a.idempotencyKey,
          kernelProjectId: a.projectId,
        })
        .returning();
      return toMission(row as RawMission);
    },
    async findByIdempotencyKey(tenantId, key) {
      const [row] = await getDb()
        .select()
        .from(kernelMissions)
        .where(and(eq(kernelMissions.tenantId, tenantId), eq(kernelMissions.idempotencyKey, key)))
        .limit(1);
      return row ? toMission(row as RawMission) : null;
    },
    async getForTenant(id, tenantId) {
      const [row] = await getDb()
        .select()
        .from(kernelMissions)
        .where(and(eq(kernelMissions.id, id), eq(kernelMissions.tenantId, tenantId)))
        .limit(1);
      return row ? toMission(row as RawMission) : null;
    },
    async listForTenant(tenantId, limit) {
      const rows = await getDb()
        .select()
        .from(kernelMissions)
        .where(eq(kernelMissions.tenantId, tenantId))
        .orderBy(desc(kernelMissions.createdAt))
        .limit(limit);
      return rows.map((r) => toMission(r as RawMission));
    },
    async casState(a) {
      const set: Record<string, unknown> = { state: a.toState, updatedAt: new Date() };
      if (a.startedAt !== undefined) set.startedAt = a.startedAt;
      if (a.finishedAt !== undefined) set.finishedAt = a.finishedAt;
      if (a.result !== undefined) set.result = a.result;
      if (a.error !== undefined) set.error = a.error;
      const [row] = await getDb()
        .update(kernelMissions)
        .set(set)
        .where(
          and(
            eq(kernelMissions.id, a.id),
            eq(kernelMissions.tenantId, a.tenantId),
            eq(kernelMissions.state, a.fromState),
          ),
        )
        .returning();
      return row ? toMission(row as RawMission) : null;
    },
    async addEvent(a) {
      await getDb().insert(kernelMissionEvents).values({
        missionId: a.missionId,
        type: a.type,
        fromState: a.fromState,
        toState: a.toState,
        correlationId: a.correlationId,
      });
    },
    async listEvents(missionId, limit) {
      const rows = await getDb()
        .select()
        .from(kernelMissionEvents)
        .where(eq(kernelMissionEvents.missionId, missionId))
        .orderBy(desc(kernelMissionEvents.at))
        .limit(limit);
      return rows.map((r) => ({
        id: r.id,
        missionId: r.missionId,
        type: r.type as MissionEvent["type"],
        fromState: (r.fromState as MissionState | null) ?? null,
        toState: r.toState as MissionState,
        correlationId: r.correlationId,
        at: r.at.toISOString(),
      }));
    },
  };
}

/** Deterministic in-memory adapter for offline unit + security tests. */
export class InMemoryMissionStore implements MissionStore {
  private missions: MissionRecord[] = [];
  private events: MissionEvent[] = [];
  private seq = 0;

  private nextId(prefix: string): string {
    return `${prefix}-${++this.seq}`;
  }

  async insertMission(a: InsertMissionArgs): Promise<MissionRecord> {
    const now = new Date().toISOString();
    const m: MissionRecord = {
      id: this.nextId("mission"),
      tenantId: a.tenantId,
      principalId: a.principalId,
      correlationId: a.correlationId,
      contractVersion: a.contractVersion,
      request: a.request,
      state: "queued",
      idempotencyKey: a.idempotencyKey,
      projectId: a.projectId ?? null,
      result: null,
      error: null,
      createdAt: now,
      startedAt: null,
      updatedAt: now,
      finishedAt: null,
    };
    this.missions.push(m);
    return { ...m };
  }
  async findByIdempotencyKey(tenantId: string, key: string): Promise<MissionRecord | null> {
    const m = this.missions.find((x) => x.tenantId === tenantId && x.idempotencyKey === key);
    return m ? { ...m } : null;
  }
  async getForTenant(id: string, tenantId: string): Promise<MissionRecord | null> {
    const m = this.missions.find((x) => x.id === id && x.tenantId === tenantId);
    return m ? { ...m } : null;
  }
  async listForTenant(tenantId: string, limit: number): Promise<MissionRecord[]> {
    return this.missions.filter((x) => x.tenantId === tenantId).slice(0, limit).map((m) => ({ ...m }));
  }
  async casState(a: CasStateArgs): Promise<MissionRecord | null> {
    const idx = this.missions.findIndex((x) => x.id === a.id && x.tenantId === a.tenantId && x.state === a.fromState);
    if (idx === -1) return null;
    const cur = this.missions[idx];
    const updated: MissionRecord = {
      ...cur,
      state: a.toState,
      updatedAt: new Date().toISOString(),
      startedAt: a.startedAt !== undefined ? (a.startedAt ? a.startedAt.toISOString() : null) : cur.startedAt,
      finishedAt: a.finishedAt !== undefined ? (a.finishedAt ? a.finishedAt.toISOString() : null) : cur.finishedAt,
      result: a.result !== undefined ? a.result : cur.result,
      error: a.error !== undefined ? a.error : cur.error,
    };
    this.missions[idx] = updated;
    return { ...updated };
  }
  async addEvent(a: AddEventArgs): Promise<void> {
    this.events.push({
      id: this.nextId("event"),
      missionId: a.missionId,
      type: a.type,
      fromState: a.fromState,
      toState: a.toState,
      correlationId: a.correlationId,
      at: new Date().toISOString(),
    });
  }
  async listEvents(missionId: string, limit: number): Promise<MissionEvent[]> {
    return this.events
      .filter((e) => e.missionId === missionId)
      .slice()
      .reverse()
      .slice(0, limit)
      .map((e) => ({ ...e }));
  }
}

/** Selects the real store when Neon is configured, else null (route fails closed). */
export function defaultMissionStore(): MissionStore | null {
  return isDatabaseConfigured() ? postgresMissionStore() : null;
}
