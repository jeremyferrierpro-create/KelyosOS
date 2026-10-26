/**
 * KelyOS — LOT 7 · Service de persistance des missions orchestrées.
 *
 * Point d'accès unique entre l'orchestrateur gouverné (LOT 6) et la base de données.
 * Gère : création, exécution asynchrone, lecture, mise à jour d'état.
 * Respecte le périmètre tenant/principal et ne contourne JAMAIS le catalogue.
 *
 * L'exécution est SYNCHRONE dans la requête HTTP (modèle serverless Neon + timeout
 * Next.js), bornée par les limites de la mission. Si la base n'est pas disponible,
 * le mode "memory fallback" conserve les rapports pour la session en cours sans
 * les revendiquer comme persistés durablement.
 */
import { eq, and, or, desc, inArray, lt, ne, isNull } from "drizzle-orm";
import { getDb, isDatabaseConfigured, orchestratedMissions } from "@/lib/db";
import type { OrchestratedMission } from "@/lib/db/schema";
import { validateMission, orchestrateMission, MissionValidationError } from "@/lib/kernel/orchestrator";
import type { MissionDef, MissionReport, StepResult } from "@/lib/kernel/orchestrator";
import { buildDefaultRegistry } from "@/lib/kernel/tools";
import { KernelError } from "@/lib/kernel/errors";
import type { AuthContext } from "@/lib/kernel/types";
import { initJournal, claimStep, completeStep } from "@/lib/kernel/step-journal";

/** Maps orchestrator StepState (uppercase) to journal terminal state (lowercase). */
function mapStepState(state: string): "succeeded" | "failed" | "blocked" | "cancelled" | null {
  switch (state) {
    case "SUCCEEDED": return "succeeded";
    case "FAILED": return "failed";
    case "BLOCKED": return "blocked";
    case "TIMED_OUT": return "blocked"; // conservative: uncertain outcome
    case "SKIPPED": return "cancelled";
    default: return null; // RUNNING/PENDING handled separately by claimStep
  }
}

/**
 * LOT 16: Builds the journal hooks shared by the async and sync execution paths.
 * Both paths initialize the journal then feed these callbacks to orchestrateMission,
 * guaranteeing identical, idempotent step transitions regardless of entry point.
 * claimStep/completeStep are atomic and tenant-scoped, so a double invocation is a no-op.
 */
function buildJournalHooks(missionId: string, tenantId: string) {
  return {
    onStepStart: async (stepId: string) => {
      await claimStep(missionId, tenantId, stepId);
    },
    onStepComplete: async (result: StepResult) => {
      const journalState = mapStepState(result.state);
      if (journalState) {
        await completeStep(missionId, tenantId, result.stepId, journalState, {
          result: result.output ?? undefined,
          error: result.error ?? undefined,
        });
      }
    },
  };
}

/** Max JSON body size for mission declarations (~100 KB). */
export const MAX_DECLARATION_SIZE = 100_000;

/** In-memory fallback store (used when DB unavailable). */
const memoryStore = new Map<string, OrchestratedMission>();

/** Returns the current storage mode: 'database' or 'memory'. */
export function storageMode(): "database" | "memory" {
  return isDatabaseConfigured() ? "database" : "memory";
}

/**
 * In-flight AbortController registry: maps missionId → controller.
 * Exists ONLY for the lifetime of the process. Used for cancellation propagation.
 * NOT a distributed mechanism — single-process only.
 */
const inflightControllers = new Map<string, AbortController>();

/** Tracks cancellation request timestamps for instrumentation. */
const cancelRequestedAt = new Map<string, number>();

/**
 * LOT 13: Per-process executor ID.
 * Generated once at module load. Used to identify which process owns a running mission.
 * On reconciliation, only missions with a DIFFERENT executor are considered stale.
 */
export const EXECUTOR_ID = `proc-${process.pid}-${Date.now().toString(36)}`;

/**
 * LOT 13: Minimum age (ms) before a 'running' mission can be considered stale.
 * Prevents reconciling a mission recently claimed by this or another process.
 * LOT 16: Shared with step-journal reconciliation so both use the same threshold.
 */
export const STALE_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes

// In-memory guard: prevents concurrent reconciliation within same process
let reconciling = false;

/** Records the timestamp when cancellation was requested (for metrics). */
export function recordCancelRequested(missionId: string, ts: number): void {
  cancelRequestedAt.set(missionId, ts);
  // Bound the map
  if (cancelRequestedAt.size > 200) {
    const first = cancelRequestedAt.keys().next().value;
    if (first) cancelRequestedAt.delete(first);
  }
}

/** Requests cancellation of an in-flight orchestrated mission. */
export function requestCancellation(missionId: string): boolean {
  const ctrl = inflightControllers.get(missionId);
  if (ctrl) {
    ctrl.abort(new KernelError("canceled", "Mission annulée par demande explicite."));
    return true;
  }
  return false; // not in-flight (already finished or running in another process)
}

/** Checks if a mission is currently executing in this process. */
export function isInflight(missionId: string): boolean {
  return inflightControllers.has(missionId);
}

// reconciling flag defined above with LOT 13 additions

/** States allowed in the DB (superset of MissionReport.overallState + lifecycle). */
export type OrchMissionState =
  | "pending"
  | "running"
  | "cancel_requested"
  | "succeeded"
  | "partial"
  | "failed"
  | "blocked"
  | "timed_out"
  | "cancelled";

/** Terminal states that must NEVER be overwritten by a late write. */
const TERMINAL_STATES: ReadonlySet<string> = new Set([
  "succeeded", "partial", "failed", "blocked", "timed_out", "cancelled",
]);

/**
 * Valid state transitions (state machine).
 * Key = source, Values = allowed targets.
 * Any transition not listed here is REJECTED.
 */
const VALID_TRANSITIONS: Readonly<Record<string, ReadonlySet<string>>> = {
  pending: new Set(["running", "cancelled", "cancel_requested", "failed", "blocked"]),
  running: new Set(["cancel_requested", "succeeded", "partial", "failed", "blocked", "timed_out", "cancelled"]),
  cancel_requested: new Set(["cancelled", "succeeded", "partial", "failed", "blocked", "timed_out"]),
  // Terminal states: no outgoing transitions (immutable)
  succeeded: new Set<string>([]),
  partial: new Set<string>([]),
  failed: new Set<string>([]),
  blocked: new Set<string>([]),
  timed_out: new Set<string>([]),
  cancelled: new Set<string>([]),
};

/**
 * For each target state, computes the set of valid SOURCE states that can
 * transition to it. Derived from VALID_TRANSITIONS (inverted).
 * Used by the atomic UPDATE ... WHERE state IN (sources).
 */
const VALID_SOURCES: Readonly<Record<string, readonly string[]>> = (() => {
  const inverse: Record<string, Set<string>> = {};
  for (const [src, targets] of Object.entries(VALID_TRANSITIONS)) {
    for (const t of targets) {
      if (!inverse[t]) inverse[t] = new Set();
      inverse[t].add(src);
    }
  }
  const result: Record<string, string[]> = {};
  for (const [target, sources] of Object.entries(inverse)) {
    result[target] = [...sources];
  }
  return result;
})();

/** Maps MissionReport.overallState to a DB state. */
function reportToState(report: MissionReport): OrchMissionState {
  switch (report.overallState) {
    case "SUCCEEDED": return "succeeded";
    case "PARTIAL": return "partial";
    case "FAILED": return "failed";
    case "BLOCKED": return "blocked";
    case "TIMED_OUT": return "timed_out";
  }
}

/** Generates a UUID (uses crypto.randomUUID available in Node 19+/Edge). */
function generateId(): string {
  return crypto.randomUUID();
}

/** Creates a new orchestrated mission record in the DB (or memory fallback). */
export async function createOrchestratedMission(
  auth: AuthContext,
  correlationId: string,
  def: MissionDef,
  idempotencyKey?: string,
): Promise<OrchestratedMission> {
  // Idempotency check
  if (idempotencyKey) {
    const existing = await findByIdempotencyKey(auth.tenant.id, idempotencyKey);
    if (existing) return existing;
  }

  const id = generateId();
  const now = new Date();
  const record: OrchestratedMission = {
    id,
    tenantId: auth.tenant.id,
    principalId: auth.principal.id,
    correlationId,
    goal: def.goal,
    state: "pending",
    declaration: def as unknown as Record<string, unknown>,
    report: null,
    error: null,
    idempotencyKey: idempotencyKey ?? null,
    contractVersion: 1,
    executorId: null,
    createdAt: now,
    startedAt: null,
    finishedAt: null,
    updatedAt: now,
  };

  if (isDatabaseConfigured()) {
    const db = getDb();
    await db.insert(orchestratedMissions).values({
      id: record.id,
      tenantId: record.tenantId,
      principalId: record.principalId,
      correlationId: record.correlationId,
      goal: record.goal,
      state: record.state,
      declaration: record.declaration,
      idempotencyKey: record.idempotencyKey,
      contractVersion: record.contractVersion,
    });
  } else {
    memoryStore.set(id, record);
  }
  return record;
}

/**
 * ATOMIC state transition via single conditional UPDATE.
 * Uses UPDATE ... WHERE state IN (valid_sources) RETURNING — no SELECT-then-UPDATE race.
 * PostgreSQL guarantees row-level atomicity for a single UPDATE statement.
 * Returns { ok, reason? } — if 0 rows updated, transition was rejected.
 */
export async function updateMissionState(
  id: string,
  tenantId: string,
  newState: OrchMissionState,
  patch?: { report?: MissionReport; error?: { code: string; message: string }; executorId?: string },
): Promise<{ ok: boolean; reason?: string }> {
  const now = new Date();
  if (isDatabaseConfigured()) {
    const db = getDb();
    // Compute valid source states for this target
    const validSources = VALID_SOURCES[newState];
    if (!validSources || validSources.length === 0) {
      return { ok: false, reason: `no_valid_source_for:${newState}` };
    }
    const updates: Record<string, unknown> = { state: newState, updatedAt: now };
    if (newState === "running") updates.startedAt = now;
    if (TERMINAL_STATES.has(newState)) updates.finishedAt = now;
    if (patch?.report) updates.report = patch.report;
    if (patch?.error) updates.error = patch.error;
    if (patch?.executorId) updates.executorId = patch.executorId;

    // ATOMIC: single UPDATE with WHERE ... AND state IN (...)
    const result = await db
      .update(orchestratedMissions)
      .set(updates)
      .where(
        and(
          eq(orchestratedMissions.id, id),
          eq(orchestratedMissions.tenantId, tenantId),
          inArray(orchestratedMissions.state, validSources as unknown as string[]),
        )
      )
      .returning({ state: orchestratedMissions.state });

    if (result.length === 0) {
      // Either not_found, wrong tenant, or state not in valid sources
      // Diagnostic read (best-effort, NOT used for the decision):
      const check = await db
        .select({ state: orchestratedMissions.state })
        .from(orchestratedMissions)
        .where(and(eq(orchestratedMissions.id, id), eq(orchestratedMissions.tenantId, tenantId)))
        .limit(1);
      if (!check[0]) return { ok: false, reason: "not_found" };
      const actual = check[0].state as string;
      if (TERMINAL_STATES.has(actual)) return { ok: false, reason: `already_terminal:${actual}` };
      return { ok: false, reason: `invalid_transition:${actual}->${newState}` };
    }
    return { ok: true };
  } else {
    // Memory store: JS single-thread means no true race, but we enforce same logic
    const existing = memoryStore.get(id);
    if (!existing) return { ok: false, reason: "not_found" };
    if (existing.tenantId !== tenantId) return { ok: false, reason: "not_found" };
    const current = existing.state;
    if (TERMINAL_STATES.has(current)) {
      return { ok: false, reason: `already_terminal:${current}` };
    }
    const allowed = VALID_TRANSITIONS[current];
    if (!allowed || !allowed.has(newState)) {
      return { ok: false, reason: `invalid_transition:${current}->${newState}` };
    }
    memoryStore.set(id, {
      ...existing,
      state: newState,
      updatedAt: now,
      startedAt: newState === "running" ? now : existing.startedAt,
      finishedAt: TERMINAL_STATES.has(newState) ? now : existing.finishedAt,
      report: patch?.report ? (patch.report as unknown as Record<string, unknown>) : existing.report,
      error: patch?.error ?? existing.error,
      executorId: patch?.executorId ?? existing.executorId,
    });
    return { ok: true };
  }
}

/**
 * Checks whether a mission has been externally cancelled or cancellation requested.
 * Used by the orchestrator between steps for cross-process cancellation.
 */
export async function isCancellationRequested(id: string, tenantId: string): Promise<boolean> {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const rows = await db
      .select({ state: orchestratedMissions.state })
      .from(orchestratedMissions)
      .where(and(eq(orchestratedMissions.id, id), eq(orchestratedMissions.tenantId, tenantId)))
      .limit(1);
    if (!rows[0]) return false;
    return rows[0].state === "cancel_requested" || rows[0].state === "cancelled";
  }
  const record = memoryStore.get(id);
  if (!record || record.tenantId !== tenantId) return false;
  return record.state === "cancel_requested" || record.state === "cancelled";
}

/** Gets a mission by ID, scoped to tenant. Throws notFound if absent or cross-tenant. */
export async function getOrchestratedMission(id: string, tenantId: string): Promise<OrchestratedMission> {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const rows = await db
      .select()
      .from(orchestratedMissions)
      .where(and(eq(orchestratedMissions.id, id), eq(orchestratedMissions.tenantId, tenantId)))
      .limit(1);
    if (!rows[0]) throw KernelError.notFound("Mission orchestrée introuvable.");
    return rows[0];
  }
  const record = memoryStore.get(id);
  if (!record || record.tenantId !== tenantId) throw KernelError.notFound("Mission orchestrée introuvable.");
  return record;
}

/** Lists missions for the tenant, newest first. */
export async function listOrchestratedMissions(tenantId: string, limit = 50): Promise<OrchestratedMission[]> {
  if (isDatabaseConfigured()) {
    const db = getDb();
    return db
      .select()
      .from(orchestratedMissions)
      .where(eq(orchestratedMissions.tenantId, tenantId))
      .orderBy(desc(orchestratedMissions.createdAt))
      .limit(limit);
  }
  return [...memoryStore.values()]
    .filter((m) => m.tenantId === tenantId)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, limit);
}

/** Finds a mission by idempotency key within a tenant. */
async function findByIdempotencyKey(tenantId: string, key: string): Promise<OrchestratedMission | null> {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const rows = await db
      .select()
      .from(orchestratedMissions)
      .where(and(eq(orchestratedMissions.tenantId, tenantId), eq(orchestratedMissions.idempotencyKey, key)))
      .limit(1);
    return rows[0] ?? null;
  }
  for (const m of memoryStore.values()) {
    if (m.tenantId === tenantId && m.idempotencyKey === key) return m;
  }
  return null;
}

/**
 * Instrumentation timing for a single mission execution.
 */
export interface CancellationMetrics {
  missionId: string;
  requestedAt?: number;    // Date.now() when cancel was requested
  signalSentAt?: number;   // when abort() was called
  signalObservedAt?: number; // when the orchestrator loop detected it
  executionStoppedAt?: number; // when orchestrateMission returned
  stateFinalizedAt?: number;  // when the final DB write completed
  method: "inprocess" | "db_check" | "direct";
}

/** Metrics store (in-process, bounded, non-durable). */
const metricsStore = new Map<string, CancellationMetrics>();
/** Keep metrics for last 100 missions only. */
function recordMetrics(m: CancellationMetrics): void {
  metricsStore.set(m.missionId, m);
  if (metricsStore.size > 100) {
    const first = metricsStore.keys().next().value;
    if (first) metricsStore.delete(first);
  }
}

/** Retrieves cancellation metrics for a mission (if available). */
export function getCancellationMetrics(id: string): CancellationMetrics | undefined {
  return metricsStore.get(id);
}

/**
 * LOT 12 — Asynchronous execution split:
 *
 * 1. submitOrchestratedMission: validate + persist in 'pending' + return immediately.
 * 2. runOrchestratedMission: atomically claim, orchestrate, finalize.
 *
 * Compatible with persistent process deployment (next dev / next start).
 * NOT compatible with serverless cold-start (function killed after response).
 * Reconciliation at startup handles crashed executions.
 */

/**
 * Validates and creates a mission in 'pending' state. Returns immediately.
 * Does NOT start execution — that is the responsibility of runOrchestratedMission().
 */
export async function submitOrchestratedMission(
  auth: AuthContext,
  correlationId: string,
  def: MissionDef,
  idempotencyKey?: string,
): Promise<OrchestratedMission> {
  // Validate BEFORE creating
  try {
    validateMission(def);
  } catch (e) {
    if (e instanceof MissionValidationError) {
      throw KernelError.invalidInput(e.message, { code: e.code, details: e.details });
    }
    throw e;
  }
  // Create persistent record in 'pending'
  return createOrchestratedMission(auth, correlationId, def, idempotencyKey);
}

/**
 * Claims and executes a pending mission.
 * Uses atomic transition 'pending → running' to prevent double execution.
 * Returns silently on failure (the mission will be reconciled at next startup).
 */
export async function runOrchestratedMission(
  missionId: string,
  auth: AuthContext,
  def: MissionDef,
): Promise<void> {
  // ATOMIC claim: only one executor can win 'pending → running'
  const claimed = await updateMissionState(missionId, auth.tenant.id, "running", { executorId: EXECUTOR_ID });
  if (!claimed.ok) {
    // Already running, cancelled, or terminal — do not execute
    console.log(`[orchestrated] claim rejected for ${missionId}: ${claimed.reason}`);
    // If the mission was cancelled BEFORE execution started, finalize to cancelled
    if (claimed.reason === "invalid_transition:cancel_requested->running") {
      await updateMissionState(missionId, auth.tenant.id, "cancelled", {
        error: { code: "cancelled", message: "Annulée avant le démarrage." },
      });
    }
    return;
  }

  // Register in-flight controller for cancellation
  const ctrl = new AbortController();
  inflightControllers.set(missionId, ctrl);

  // LOT 15: Initialize step journal records
  await initJournal(missionId, auth.tenant.id, def.steps.map((s) => ({ id: s.id, tool: s.tool })));

  // Execute via governed orchestrator with DB-aware cancellation check + journal
  const registry = buildDefaultRegistry();
  let report: MissionReport;
  try {
    report = await orchestrateMission(def, {
      registry,
      auth,
      root: process.cwd(),
      signal: ctrl.signal,
      cancelCheck: async () => isCancellationRequested(missionId, auth.tenant.id),
      // LOT 15/16: Journal hooks (shared with sync path)
      ...buildJournalHooks(missionId, auth.tenant.id),
    });
  } catch (execErr) {
    // Unexpected crash during orchestration
    inflightControllers.delete(missionId);
    const errorState: OrchMissionState = "failed";
    await updateMissionState(missionId, auth.tenant.id, errorState, {
      error: { code: "execution_crash", message: (execErr as Error).message ?? "Erreur inattendue" },
    });
    return;
  } finally {
    inflightControllers.delete(missionId);
  }

  // Determine final state
  const wasAborted = ctrl.signal.aborted;
  const dbCancelled = await isCancellationRequested(missionId, auth.tenant.id);
  const wasCancelled = wasAborted || dbCancelled;

  // Instrumentation
  const requested = cancelRequestedAt.get(missionId);
  const metrics: CancellationMetrics = {
    missionId,
    requestedAt: requested,
    signalSentAt: requested ? requested + 1 : undefined,
    signalObservedAt: wasCancelled ? Date.now() : undefined,
    executionStoppedAt: Date.now(),
    method: wasAborted ? "inprocess" : dbCancelled ? "db_check" : "direct",
  };
  if (wasCancelled) recordMetrics(metrics);

  const finalState: OrchMissionState = wasCancelled ? "cancelled" : reportToState(report);
  const result = await updateMissionState(missionId, auth.tenant.id, finalState, {
    report,
    error: wasCancelled ? { code: "cancelled", message: "Mission annulée pendant l'exécution." } : undefined,
  });

  if (!result.ok) {
    console.log(`[orchestrated] late write rejected for ${missionId}: ${result.reason}`);
  }
  metrics.stateFinalizedAt = Date.now();
  if (wasCancelled) recordMetrics(metrics);
}

/**
 * LEGACY synchronous execution — kept for existing tests and backward compatibility.
 * Creates, validates, and executes an orchestrated mission in one pass.
 * Returns the persisted mission with its report.
 *
 * LOT 16: Journal integrated into the sync path for full step traceability.
 */
export async function executeOrchestratedMission(
  auth: AuthContext,
  correlationId: string,
  def: MissionDef,
  idempotencyKey?: string,
  externalSignal?: AbortSignal,
): Promise<OrchestratedMission> {
  // Validate BEFORE creating
  try {
    validateMission(def);
  } catch (e) {
    if (e instanceof MissionValidationError) {
      throw KernelError.invalidInput(e.message, { code: e.code, details: e.details });
    }
    throw e;
  }

  // Create persistent record
  const record = await createOrchestratedMission(auth, correlationId, def, idempotencyKey);

  // Mark running (conditional)
  await updateMissionState(record.id, auth.tenant.id, "running", { executorId: EXECUTOR_ID });

  // Register in-flight controller for cancellation
  const ctrl = new AbortController();
  inflightControllers.set(record.id, ctrl);
  // Forward external signal if provided
  if (externalSignal) {
    if (externalSignal.aborted) ctrl.abort(externalSignal.reason);
    else externalSignal.addEventListener("abort", () => ctrl.abort(externalSignal.reason), { once: true });
  }

  // LOT 16: Initialize step journal for sync path
  await initJournal(record.id, auth.tenant.id, def.steps.map((s) => ({ id: s.id, tool: s.tool })));

  // Execute via governed orchestrator with DB-aware cancellation check + journal
  const registry = buildDefaultRegistry();
  let report: MissionReport;
  try {
    report = await orchestrateMission(def, {
      registry,
      auth,
      root: process.cwd(),
      signal: ctrl.signal,
      // Cross-process cancellation: check DB state between steps
      cancelCheck: async () => isCancellationRequested(record.id, auth.tenant.id),
      // LOT 16: Journal hooks (shared with async path)
      ...buildJournalHooks(record.id, auth.tenant.id),
    });
  } finally {
    inflightControllers.delete(record.id);
  }

  // Determine final state: cancelled if signal aborted OR DB says cancel_requested
  const wasAborted = ctrl.signal.aborted;
  const dbCancelled = await isCancellationRequested(record.id, auth.tenant.id);
  const wasCancelled = wasAborted || dbCancelled;

  // Instrumentation
  const requested = cancelRequestedAt.get(record.id);
  const metrics: CancellationMetrics = {
    missionId: record.id,
    requestedAt: requested,
    signalSentAt: requested ? requested + 1 : undefined, // approx: 1ms after request
    signalObservedAt: wasCancelled ? Date.now() : undefined,
    executionStoppedAt: Date.now(),
    method: wasAborted ? "inprocess" : dbCancelled ? "db_check" : "direct",
  };
  if (wasCancelled) recordMetrics(metrics);

  const finalState: OrchMissionState = wasCancelled ? "cancelled" : reportToState(report);
  const result = await updateMissionState(record.id, auth.tenant.id, finalState, {
    report,
    error: wasCancelled ? { code: "cancelled", message: "Mission annulée pendant l'exécution." } : undefined,
  });

  if (!result.ok) {
    // Late write after external cancel — DO NOT overwrite terminal state
    // Log for observability (no sensitive data)
    console.log(`[orchestrated] late write rejected for ${record.id}: ${result.reason}`);
  }
  metrics.stateFinalizedAt = Date.now();
  if (wasCancelled) recordMetrics(metrics);

  // Return updated record
  return getOrchestratedMission(record.id, auth.tenant.id);
}

/**
 * LOT 13 — Startup reconciliation: ATOMIC conditional UPDATE.
 *
 * Addresses the three risks identified by LOT 12:
 * - Only marks missions that are TRULY stale (started before threshold AND owned by a DIFFERENT executor)
 * - Cannot overwrite terminal states (uses WHERE state IN (...))
 * - Does NOT cancel missions currently being executed by THIS process
 * - Idempotent: already-blocked missions are not touched
 *
 * Recovery policy: conservative.
 * - Mission marked 'blocked' ≠ 'recovered'. No auto-retry is attempted.
 * - A blocked mission requires explicit user intervention or future resubmission.
 */
export async function reconcileStaleMissions(): Promise<void> {
  if (!isDatabaseConfigured()) return;
  if (reconciling) return;
  reconciling = true;
  try {
    const db = getDb();
    const staleCutoff = new Date(Date.now() - STALE_THRESHOLD_MS);

    // ATOMIC single UPDATE: conditional WHERE prevents races.
    // Conditions:
    // 1. State is 'running' or 'cancel_requested' (non-terminal in-flight states)
    // 2. startedAt is older than threshold (not just claimed)
    // 3. executor_id is NOT this process (don't reconcile our own still-executing missions)
    //    OR executor_id IS NULL (legacy missions before LOT 13)
    const result = await db
      .update(orchestratedMissions)
      .set({
        state: "blocked",
        error: { code: "stale_at_restart", message: "Mission interrompue : exécuteur absent ou redémarrage." },
        finishedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          inArray(orchestratedMissions.state, ["running", "cancel_requested"]),
          lt(orchestratedMissions.updatedAt, staleCutoff),
          or(
            ne(orchestratedMissions.executorId, EXECUTOR_ID),
            isNull(orchestratedMissions.executorId),
          ),
        ),
      )
      .returning({ id: orchestratedMissions.id });

    if (result.length > 0) {
      console.log(`[orchestrated] reconciled ${result.length} stale mission(s) [executor=${EXECUTOR_ID}].`);
    }
  } catch {
    // DB unavailable or error → skip silently (never leak secrets)
  } finally {
    reconciling = false;
  }
}
