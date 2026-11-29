/**
 * KelyOS — routines planifiées (specs/066).
 *
 * Store borné : toutes les requêtes sont scopées tenant+principal.
 * `recordRun` est idempotent pour les runs `schedule` (contrainte
 * unique routine_id+run_date en base) — un redémarrage du serveur ne
 * peut pas rejouer deux fois la même routine le même jour.
 */
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { voiceRoutines, voiceRoutineRuns, type VoiceRoutineRow } from "@/lib/db/schema";

export interface RoutineInput {
  label: string;
  actionId: string;
  params: Record<string, string>;
  triggerKind: "schedule" | "at_launch";
  triggerTime: string | null;
}

const OWNER = (tenantId: string, principalId: string) =>
  and(eq(voiceRoutines.tenantId, tenantId), eq(voiceRoutines.principalId, principalId));

export async function listRoutines(tenantId: string, principalId: string): Promise<VoiceRoutineRow[]> {
  return getDb()
    .select().from(voiceRoutines)
    .where(OWNER(tenantId, principalId))
    .orderBy(voiceRoutines.createdAt);
}

/**
 * specs/071 FR-007 — dernier statut de run par routine (proactivité) :
 * la route `/api/routines` l'expose pour que le client puisse nommer
 * les routines en échec sans requête par routine. Scopé tenant+principal.
 */
export async function lastRunStatuses(tenantId: string, principalId: string): Promise<Map<string, string>> {
  const rows = await getDb()
    .select({ routineId: voiceRoutineRuns.routineId, status: voiceRoutineRuns.status })
    .from(voiceRoutineRuns)
    .where(and(eq(voiceRoutineRuns.tenantId, tenantId), eq(voiceRoutineRuns.principalId, principalId)))
    .orderBy(voiceRoutineRuns.createdAt);
  const map = new Map<string, string>();
  for (const r of rows) map.set(r.routineId, r.status); // tri asc → le dernier gagne
  return map;
}

export async function createRoutine(tenantId: string, principalId: string, input: RoutineInput): Promise<VoiceRoutineRow> {
  const [row] = await getDb()
    .insert(voiceRoutines)
    .values({ ...input, tenantId, principalId })
    .returning();
  return row;
}

export async function updateRoutine(
  tenantId: string, principalId: string, id: string,
  patch: { enabled?: boolean; label?: string; triggerTime?: string | null },
): Promise<VoiceRoutineRow | null> {
  const [row] = await getDb()
    .update(voiceRoutines)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(voiceRoutines.id, id), OWNER(tenantId, principalId)))
    .returning();
  return row ?? null;
}

export async function deleteRoutine(tenantId: string, principalId: string, id: string): Promise<boolean> {
  const rows = await getDb()
    .delete(voiceRoutines)
    .where(and(eq(voiceRoutines.id, id), OWNER(tenantId, principalId)))
    .returning({ id: voiceRoutines.id });
  return rows.length > 0;
}

/** Routines `schedule` dont l'heure locale correspond à HH:MM maintenant. */
export async function dueScheduledRoutines(now = new Date()): Promise<VoiceRoutineRow[]> {
  const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  return getDb()
    .select().from(voiceRoutines)
    .where(and(eq(voiceRoutines.enabled, true), eq(voiceRoutines.triggerKind, "schedule"), eq(voiceRoutines.triggerTime, hhmm)));
}

export async function launchRoutines(): Promise<VoiceRoutineRow[]> {
  return getDb()
    .select().from(voiceRoutines)
    .where(and(eq(voiceRoutines.enabled, true), eq(voiceRoutines.triggerKind, "at_launch")));
}

export type RunStatus = "ok" | "approval_pending" | "refused" | "failed" | "skipped";

/** Insère un run ; renvoie null si la dédup (routine,date) a déjà tiré. */
export async function recordRun(
  routine: VoiceRoutineRow, status: RunStatus, detail: string, triggerKind = routine.triggerKind,
): Promise<boolean> {
  try {
    await getDb().insert(voiceRoutineRuns).values({
      routineId: routine.id,
      tenantId: routine.tenantId,
      principalId: routine.principalId,
      runDate: new Date().toISOString().slice(0, 10),
      triggerKind,
      status,
      detail: detail.slice(0, 500),
    });
    await getDb().update(voiceRoutines).set({ lastRunAt: new Date() }).where(eq(voiceRoutines.id, routine.id));
    return true;
  } catch {
    return false; // doublon dédup ou erreur → pas de run enregistré
  }
}

/** Notification bornée pour le principal (kernel_notifications, kinds 0043). */
export async function notifyRoutineResult(
  routine: VoiceRoutineRow, title: string, body: string,
  opts: { severity?: "info" | "warning" | "urgent"; approvalPending?: boolean } = {},
): Promise<void> {
  const { kernelNotifications } = await import("@/lib/db/schema");
  const today = new Date().toISOString().slice(0, 10);
  await getDb().insert(kernelNotifications).values({
    tenantId: routine.tenantId,
    principalId: routine.principalId,
    kind: opts.approvalPending ? "routine_approval_pending" : "routine_result",
    dedupeKey: `routine:${routine.id}:${today}:${opts.approvalPending ? "appr" : "res"}`,
    title: title.slice(0, 200),
    body: body.slice(0, 500), // kernel_notifications_body_chk : 1..500 car.
    severity: opts.severity ?? "info",
    entityKind: "voice_routine",
    entityId: routine.id,
    asOf: today,
  }).onConflictDoNothing();
}
