/**
 * KelyOS kernel — Operator Core (Phase 2).
 *
 * The single authority that receives a request, creates a persisted, tenant-owned
 * mission, and drives it through an EXPLICIT lifecycle. Every operation is bounded
 * to the caller's tenant (data isolation) and every transition is guarded by the
 * state machine; illegal transitions are rejected (409), never applied.
 *
 * Phase 2 defines the orchestration CONTRACT. It deliberately does NOT fabricate an
 * execution engine: `start` dispatches a mission (queued → running) and only a real
 * engine (later phases) or the deterministic seed may record a terminal result. A
 * mission is never `completed` merely because a handler returned.
 */
import { KernelError } from "./errors";
import { assertTransition, MISSION_CONTRACT_VERSION, type MissionRecord, type MissionState, type NewMissionInput } from "./mission";
import type { AuthContext } from "./types";
import type { MissionStore } from "./missionstore";

function needStore(store: MissionStore | null): MissionStore {
  if (!store) throw KernelError.unavailable("Persistance du runtime indisponible.");
  return store;
}

/** Creates a queued mission (idempotent by key within the tenant) + a `created` event. */
export async function createMission(
  store: MissionStore | null,
  auth: AuthContext,
  correlationId: string,
  input: NewMissionInput,
): Promise<MissionRecord> {
  const s = needStore(store);
  const key = input.idempotencyKey?.trim() || null;

  if (key) {
    const existing = await s.findByIdempotencyKey(auth.tenant.id, key);
    if (existing) return existing; // idempotent replay → same record, no duplicate event
  }

  const created = await s.insertMission({
    tenantId: auth.tenant.id,
    principalId: auth.principal.id,
    correlationId,
    contractVersion: MISSION_CONTRACT_VERSION,
    request: input.request.trim(),
    idempotencyKey: key,
    // Feature 039 (C-118, D-FK-12) — ancre mission → projet. La garde d'appartenance tenant
    // (`projectInTenant`) est appliquée À LA ROUTE avant cet appel ; le port reste pur et se
    // contente de persister l'ancre déjà vérifiée. `null` = mission sans projet (sans droit
    // d'écrire une capacité FR-007).
    projectId: input.projectId ?? null,
  });
  await s.addEvent({ missionId: created.id, type: "created", fromState: null, toState: "queued", correlationId });
  return created;
}

/** Reads a mission for the caller's tenant. Missing/foreign → not_found (no existence leak). */
export async function getMission(store: MissionStore | null, auth: AuthContext, id: string): Promise<MissionRecord> {
  const s = needStore(store);
  const m = await s.getForTenant(id, auth.tenant.id);
  if (!m) throw KernelError.notFound("Mission introuvable.");
  return m;
}

export async function listMissions(
  store: MissionStore | null,
  auth: AuthContext,
  limit: number,
): Promise<MissionRecord[]> {
  const s = needStore(store);
  return s.listForTenant(auth.tenant.id, limit);
}

/** queued → running (dispatch). Enforces the machine + compare-and-set. Emits `started`. */
export async function startMission(
  store: MissionStore | null,
  auth: AuthContext,
  correlationId: string,
  id: string,
): Promise<MissionRecord> {
  const s = needStore(store);
  const m = await getMission(s, auth, id);
  assertTransition(m.state, "running");
  const updated = await s.casState({
    id,
    tenantId: auth.tenant.id,
    fromState: m.state,
    toState: "running",
    startedAt: new Date(),
  });
  if (!updated) throw KernelError.conflict("La mission a changé pendant l'opération.");
  await s.addEvent({ missionId: id, type: "started", fromState: m.state, toState: "running", correlationId });
  return updated;
}

/** queued|running → cancelled (terminal). Emits `cancelled`. */
export async function cancelMission(
  store: MissionStore | null,
  auth: AuthContext,
  correlationId: string,
  id: string,
): Promise<MissionRecord> {
  const s = needStore(store);
  const m = await getMission(s, auth, id);
  assertTransition(m.state, "cancelled");
  const updated = await s.casState({
    id,
    tenantId: auth.tenant.id,
    fromState: m.state,
    toState: "cancelled",
    finishedAt: new Date(),
  });
  if (!updated) throw KernelError.conflict("La mission a changé pendant l'opération.");
  await s.addEvent({ missionId: id, type: "cancelled", fromState: m.state, toState: "cancelled", correlationId });
  return updated;
}

/**
 * Records a terminal outcome (running → completed|failed). Reserved for a real
 * execution engine and the deterministic seed — NOT exposed as a public HTTP route
 * in Phase 2, precisely so the runtime never fabricates success.
 */
export async function recordTerminal(
  store: MissionStore | null,
  auth: AuthContext,
  correlationId: string,
  id: string,
  outcome: { state: Extract<MissionState, "completed" | "failed">; result?: unknown; error?: { code: string; message: string } },
): Promise<MissionRecord> {
  const s = needStore(store);
  const m = await getMission(s, auth, id);
  assertTransition(m.state, outcome.state);
  const updated = await s.casState({
    id,
    tenantId: auth.tenant.id,
    fromState: m.state,
    toState: outcome.state,
    finishedAt: new Date(),
    result: outcome.state === "completed" ? outcome.result ?? null : null,
    error: outcome.state === "failed" ? outcome.error ?? { code: "failed", message: "Échec de la mission." } : null,
  });
  if (!updated) throw KernelError.conflict("La mission a changé pendant l'opération.");
  await s.addEvent({
    missionId: id,
    type: outcome.state,
    fromState: m.state,
    toState: outcome.state,
    correlationId,
  });
  return updated;
}

/** Returns the useful lifecycle history for a mission (tenant-guarded). */
export async function getMissionHistory(store: MissionStore | null, auth: AuthContext, id: string, limit = 50) {
  const s = needStore(store);
  await getMission(s, auth, id); // ensures tenant ownership before reading events
  return s.listEvents(id, limit);
}
