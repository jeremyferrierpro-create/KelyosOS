/**
 * KELYOS — LOT 15 · Step-level execution journal.
 *
 * Durable per-step state tracking for orchestrated missions.
 * Each step transitions through: pending → running → (succeeded|failed|blocked|cancelled).
 *
 * Design guarantees:
 * - Terminal states are immutable (no overwrite by late/stale writes).
 * - Atomic conditional transitions (same pattern as updateMissionState).
 * - Tenant isolation enforced on every read/write.
 * - A step is NEVER marked succeeded before its result is persisted.
 * - No automatic retry of uncertain steps.
 *
 * This module is additive: it does NOT replace the orchestrator's internal logic,
 * nor does it create a competing mission state machine. It provides durable audit
 * records that the existing reconciliation can exploit after a crash.
 */
import { eq, and, inArray } from "drizzle-orm";
import { getDb, isDatabaseConfigured, orchestratedMissionSteps } from "@/lib/db";
import type { OrchestratedMissionStep } from "@/lib/db/schema";
import { EXECUTOR_ID } from "./orchestrated-store";
// LOT 17 (SM1) : le journal n'est PAS une autorité de transition. Les tables
// d'étapes vivent dans state-machine.ts ; ce module les importe et ré-exporte
// les noms consommés par les tests existants (TERMINAL_STEP_STATES,
// STEP_VALID_TRANSITIONS, StepJournalState).
import {
  type StepJournalState,
  STEP_TERMINAL_STATES as TERMINAL_STEP_STATES,
  STEP_VALID_TRANSITIONS,
  isMissionTerminal,
  isStepTerminal,
} from "./state-machine";

/** Journal step states (lowercase, matching the DB convention). */
export type { StepJournalState };

/** In-memory fallback store for journal records (when DB unavailable). */
const memoryJournal = new Map<string, OrchestratedMissionStep>();

/** Generates a composite key for the memory store. */
function journalKey(missionId: string, stepId: string): string {
  return `${missionId}:${stepId}`;
}

/**
 * Batch-inserts pending journal records for all steps of a mission.
 * Idempotent: uses ON CONFLICT DO NOTHING for the unique (mission_id, step_id) index.
 * No-op in memory mode (records created on first claim).
 */
export async function initJournal(
  missionId: string,
  tenantId: string,
  steps: Array<{ id: string; tool: string }>,
): Promise<void> {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const now = new Date();
    for (const step of steps) {
      await db
        .insert(orchestratedMissionSteps)
        .values({
          missionId,
          tenantId,
          stepId: step.id,
          tool: step.tool,
          state: "pending",
          executorId: null,
          result: null,
          error: null,
          startedAt: null,
          finishedAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing();
    }
  } else {
    // Memory fallback
    const now = new Date();
    for (const step of steps) {
      const key = journalKey(missionId, step.id);
      if (!memoryJournal.has(key)) {
        memoryJournal.set(key, {
          id: key,
          missionId,
          tenantId,
          stepId: step.id,
          tool: step.tool,
          state: "pending",
          executorId: null,
          result: null,
          error: null,
          startedAt: null,
          finishedAt: null,
          createdAt: now,
          updatedAt: now,
        } as OrchestratedMissionStep);
      }
    }
  }
}

/**
 * Atomically claims a step for execution: pending → running.
 * Sets executorId and startedAt. Returns ok=false if step is not in pending.
 */
export async function claimStep(
  missionId: string,
  tenantId: string,
  stepId: string,
): Promise<{ ok: boolean; reason?: string }> {
  const now = new Date();
  if (isDatabaseConfigured()) {
    const db = getDb();
    const result = await db
      .update(orchestratedMissionSteps)
      .set({ state: "running", executorId: EXECUTOR_ID, startedAt: now, updatedAt: now })
      .where(
        and(
          eq(orchestratedMissionSteps.missionId, missionId),
          eq(orchestratedMissionSteps.tenantId, tenantId),
          eq(orchestratedMissionSteps.stepId, stepId),
          eq(orchestratedMissionSteps.state, "pending"),
        ),
      )
      .returning({ state: orchestratedMissionSteps.state });
    if (result.length === 0) {
      return { ok: false, reason: "step_not_pending" };
    }
    return { ok: true };
  } else {
    const key = journalKey(missionId, stepId);
    const record = memoryJournal.get(key);
    if (!record) return { ok: false, reason: "not_found" };
    if (record.tenantId !== tenantId) return { ok: false, reason: "not_found" };
    if (record.state !== "pending") return { ok: false, reason: "step_not_pending" };
    memoryJournal.set(key, { ...record, state: "running", executorId: EXECUTOR_ID, startedAt: now, updatedAt: now });
    return { ok: true };
  }
}

/**
 * Atomically finalizes a step with its outcome.
 * Valid source states depend on target:
 * - succeeded/failed: only from 'running' (must have started)
 * - blocked/cancelled: from 'pending' or 'running' (skipped or dependency failed)
 * The result is persisted as part of the same atomic UPDATE.
 * A step is NEVER marked succeeded before the result is durably written.
 */
export async function completeStep(
  missionId: string,
  tenantId: string,
  stepId: string,
  finalState: "succeeded" | "failed" | "blocked" | "cancelled" | "uncertain",
  patch?: { result?: unknown; error?: { code: string; message: string } },
): Promise<{ ok: boolean; reason?: string }> {
  if (!TERMINAL_STEP_STATES.has(finalState)) {
    return { ok: false, reason: `invalid_target:${finalState}` };
  }

  // Determine valid source states for this target
  // - succeeded/failed/uncertain: only from 'running' (must have started;
  //   LOT 17: 'uncertain' = issue inconnue observée APRÈS avoir démarré)
  // - blocked/cancelled: from 'pending' or 'running' (skipped or dependency failed)
  const validSources = (finalState === "succeeded" || finalState === "failed" || finalState === "uncertain")
    ? ["running"]
    : ["pending", "running"]; // blocked/cancelled can come from either

  const now = new Date();
  const updates: Record<string, unknown> = {
    state: finalState,
    finishedAt: now,
    updatedAt: now,
  };
  if (patch?.result !== undefined) updates.result = patch.result;
  if (patch?.error) updates.error = patch.error;

  if (isDatabaseConfigured()) {
    const db = getDb();
    const result = await db
      .update(orchestratedMissionSteps)
      .set(updates)
      .where(
        and(
          eq(orchestratedMissionSteps.missionId, missionId),
          eq(orchestratedMissionSteps.tenantId, tenantId),
          eq(orchestratedMissionSteps.stepId, stepId),
          inArray(orchestratedMissionSteps.state, validSources),
        ),
      )
      .returning({ state: orchestratedMissionSteps.state });
    if (result.length === 0) {
      // Step was not in 'running' — could be stale executor or already finalized
      const check = await getStepJournal(missionId, tenantId, stepId);
      if (!check) return { ok: false, reason: "not_found" };
      if (TERMINAL_STEP_STATES.has(check.state)) return { ok: false, reason: `already_terminal:${check.state}` };
      return { ok: false, reason: `invalid_from:${check.state}` };
    }
    return { ok: true };
  } else {
    const key = journalKey(missionId, stepId);
    const record = memoryJournal.get(key);
    if (!record) return { ok: false, reason: "not_found" };
    if (record.tenantId !== tenantId) return { ok: false, reason: "not_found" };
    if (TERMINAL_STEP_STATES.has(record.state)) {
      return { ok: false, reason: `already_terminal:${record.state}` };
    }
    if (!validSources.includes(record.state)) {
      return { ok: false, reason: `invalid_from:${record.state}` };
    }
    memoryJournal.set(key, {
      ...record,
      state: finalState,
      result: patch?.result ?? record.result,
      error: patch?.error ?? record.error,
      finishedAt: now,
      updatedAt: now,
    });
    return { ok: true };
  }
}

/**
 * Marks all remaining 'pending' steps as 'blocked' (dependency failure or cancellation).
 * Used when the orchestrator determines a step cannot proceed.
 */
export async function blockPendingSteps(
  missionId: string,
  tenantId: string,
  stepIds: string[],
  error: { code: string; message: string },
): Promise<void> {
  const now = new Date();
  if (isDatabaseConfigured()) {
    const db = getDb();
    for (const stepId of stepIds) {
      await db
        .update(orchestratedMissionSteps)
        .set({ state: "blocked", error, finishedAt: now, updatedAt: now })
        .where(
          and(
            eq(orchestratedMissionSteps.missionId, missionId),
            eq(orchestratedMissionSteps.tenantId, tenantId),
            eq(orchestratedMissionSteps.stepId, stepId),
            eq(orchestratedMissionSteps.state, "pending"),
          ),
        );
    }
  } else {
    for (const stepId of stepIds) {
      const key = journalKey(missionId, stepId);
      const record = memoryJournal.get(key);
      if (record && record.state === "pending") {
        memoryJournal.set(key, { ...record, state: "blocked", error, finishedAt: now, updatedAt: now });
      }
    }
  }
}

/**
 * Reads a single step journal record.
 */
export async function getStepJournal(
  missionId: string,
  tenantId: string,
  stepId: string,
): Promise<OrchestratedMissionStep | null> {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const rows = await db
      .select()
      .from(orchestratedMissionSteps)
      .where(
        and(
          eq(orchestratedMissionSteps.missionId, missionId),
          eq(orchestratedMissionSteps.tenantId, tenantId),
          eq(orchestratedMissionSteps.stepId, stepId),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }
  const record = memoryJournal.get(journalKey(missionId, stepId));
  if (!record || record.tenantId !== tenantId) return null;
  return record;
}

/**
 * Lists all journal records for a mission (tenant-scoped).
 */
export async function listStepJournal(
  missionId: string,
  tenantId: string,
): Promise<OrchestratedMissionStep[]> {
  if (isDatabaseConfigured()) {
    const db = getDb();
    return db
      .select()
      .from(orchestratedMissionSteps)
      .where(
        and(
          eq(orchestratedMissionSteps.missionId, missionId),
          eq(orchestratedMissionSteps.tenantId, tenantId),
        ),
      );
  }
  // Memory: filter by missionId + tenantId
  const results: OrchestratedMissionStep[] = [];
  for (const record of memoryJournal.values()) {
    if (record.missionId === missionId && record.tenantId === tenantId) {
      results.push(record);
    }
  }
  return results;
}

/**
 * LOT 15 Reconciliation: marks stale 'running' step journal records as 'blocked'.
 * Called after mission-level reconciliation at startup.
 * Only touches records where the executor is different AND updatedAt is older than threshold.
 * Returns count of reconciled records.
 */
export async function reconcileStaleSteps(staleThresholdMs: number): Promise<number> {
  const cutoff = new Date(Date.now() - staleThresholdMs);
  if (isDatabaseConfigured()) {
    const db = getDb();
    const { or: dOr, ne: dNe, isNull: dIsNull, lt: dLt } = await import("drizzle-orm");
    const result = await db
      .update(orchestratedMissionSteps)
      .set({
        state: "blocked",
        error: { code: "stale_step_at_restart", message: "Étape interrompue : exécuteur absent." },
        finishedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(orchestratedMissionSteps.state, "running"),
          dLt(orchestratedMissionSteps.updatedAt, cutoff),
          dOr(
            dNe(orchestratedMissionSteps.executorId, EXECUTOR_ID),
            dIsNull(orchestratedMissionSteps.executorId),
          ),
        ),
      )
      .returning({ id: orchestratedMissionSteps.id });
    return result.length;
  }
  // LOT 16: Memory-mode reconciliation — mirrors the DB logic for reproducible
  // crash-recovery tests. Only touches 'running' steps owned by a DIFFERENT
  // executor and stale beyond the threshold. Never restarts them.
  let count = 0;
  const now = new Date();
  for (const [key, record] of memoryJournal.entries()) {
    if (
      record.state === "running" &&
      record.updatedAt < cutoff &&
      (record.executorId === null || record.executorId !== EXECUTOR_ID)
    ) {
      memoryJournal.set(key, {
        ...record,
        state: "blocked",
        error: { code: "stale_step_at_restart", message: "Étape interrompue : exécuteur absent." },
        finishedAt: now,
        updatedAt: now,
      });
      count++;
    }
  }
  return count;
}

/** Export for tests. */
export { TERMINAL_STEP_STATES, STEP_VALID_TRANSITIONS, memoryJournal };

/* ─────────────── LOT 17 — Détection d'incohérence mission↔journal (§1) ─────────────── */

/** Typologie des incohérences détectées entre l'état de mission et le journal. */
export type InconsistencyCode =
  | "terminal_mission_open_steps"
  | "running_mission_all_steps_terminal"
  | "missing_step_records";

export interface Inconsistency {
  code: InconsistencyCode;
  /** stepIds concernés (vide pour running_mission_all_steps_terminal). */
  stepIds: string[];
}

/**
 * Détecte les incohérences entre l'état déclaré d'une mission et son journal
 * d'étapes. Fonction PURE (pas d'I/O) — entièrement unit-testable. La passe de
 * réconciliation (`reconcileIncoherentMissions`, dans orchestrated-store) traite
 * ces codes de façon CONSERVATRICE : jamais de relance, jamais de pending→running
 * (SM4) ; les résultats déjà persistés sont préservés (§1 LOT 17).
 *
 * - terminal_mission_open_steps : mission terminale ∧ ∃ étape pending/running.
 * - running_mission_all_steps_terminal : mission running/cancel_requested ∧
 *   toutes les étapes DÉCLARÉES présentes ∧ toutes terminales (la mission est
 *   bloquée sans terminal connu → journal_mismatch).
 * - missing_step_records : ∃ étape déclarée sans ligne de journal (consigné seul).
 */
export function detectMissionJournalInconsistencies(
  missionState: string,
  journalRows: ReadonlyArray<{ stepId: string; state: string }>,
  declaredStepIds: readonly string[],
): Inconsistency[] {
  const out: Inconsistency[] = [];
  const byStep = new Map(journalRows.map((r) => [r.stepId, r.state]));

  if (isMissionTerminal(missionState)) {
    const open = journalRows
      .filter((r) => r.state === "pending" || r.state === "running")
      .map((r) => r.stepId);
    if (open.length > 0) out.push({ code: "terminal_mission_open_steps", stepIds: open });
  } else if (missionState === "running" || missionState === "cancel_requested") {
    const declaredPresent = declaredStepIds.filter((id) => byStep.has(id));
    const allPresent = declaredPresent.length === declaredStepIds.length && declaredStepIds.length > 0;
    const allTerminal = allPresent && declaredStepIds.every((id) => isStepTerminal(byStep.get(id)!));
    if (allTerminal) out.push({ code: "running_mission_all_steps_terminal", stepIds: [] });
  }

  const missing = declaredStepIds.filter((id) => !byStep.has(id));
  if (missing.length > 0) out.push({ code: "missing_step_records", stepIds: missing });

  return out;
}

/* ─────────────── LOT 16 — External read view (used by the steps API) ─────────────── */

/** A sanitized, ordered step-journal entry suitable for external display. */
export interface StepJournalView {
  order: number;
  stepId: string;
  tool: string;
  state: StepJournalState;
  startedAt: Date | null;
  finishedAt: Date | null;
  durationMs: number | null;
  error: { code: string; message: string } | null;
}

/** Max error message length surfaced externally. */
const MAX_ERROR_MESSAGE = 300;

/**
 * Sanitizes a step error for external exposure: keeps the machine code,
 * truncates the message, and redacts absolute filesystem paths (defense-in-depth).
 */
export function sanitizeStepError(
  err: OrchestratedMissionStep["error"] | undefined | null,
): { code: string; message: string } | null {
  if (!err || typeof err !== "object") return null;
  const code = typeof err.code === "string" ? err.code.slice(0, 60) : "error";
  let message = typeof err.message === "string" ? err.message : "";
  // Redact absolute paths (Windows `C:\...` and POSIX `/home|Users|var|.../...`)
  message = message
    .replace(/[A-Za-z]:\\[^\s"']+/g, "[chemin]")
    .replace(/\/(?:home|Users|var|opt|app|root|tmp)\/[^\s"']*/g, "[chemin]");
  if (message.length > MAX_ERROR_MESSAGE) message = message.slice(0, MAX_ERROR_MESSAGE) + "…";
  return { code, message };
}

/**
 * Builds an ordered, sanitized view of the step journal for a mission.
 * Steps are sorted by their index in the mission declaration; unknown steps
 * fall to the end (stable by stepId). Never exposes the raw tool `result`.
 * Pure function — no I/O — so it is fully unit-testable.
 */
export function buildStepJournalView(
  journal: OrchestratedMissionStep[],
  declaredSteps: Array<{ id: string }>,
): StepJournalView[] {
  const orderIndex = new Map<string, number>();
  declaredSteps.forEach((s, i) => orderIndex.set(s.id, i));

  const sorted = [...journal].sort((a, b) => {
    const ai = orderIndex.get(a.stepId) ?? Number.MAX_SAFE_INTEGER;
    const bi = orderIndex.get(b.stepId) ?? Number.MAX_SAFE_INTEGER;
    if (ai !== bi) return ai - bi;
    return a.stepId.localeCompare(b.stepId);
  });

  return sorted.map((s, i) => {
    let durationMs: number | null = null;
    if (s.startedAt && s.finishedAt) {
      durationMs = new Date(s.finishedAt).getTime() - new Date(s.startedAt).getTime();
    }
    return {
      order: i,
      stepId: s.stepId,
      tool: s.tool,
      state: s.state as StepJournalState,
      startedAt: s.startedAt,
      finishedAt: s.finishedAt,
      durationMs,
      error: sanitizeStepError(s.error),
    };
  });
}
