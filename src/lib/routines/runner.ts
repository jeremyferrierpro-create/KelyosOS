/**
 * KelyOS — exécuteur de routines (specs/066).
 *
 * D1 : la routine s'exécute en frappant les MÊMES routes gouvernées que
 * la voix — une session kernel est mintée côté serveur pour le
 * principal propriétaire (ttl court, révoquée après usage) et l'appel
 * passe par `Authorization: Bearer`. Aucune garde n'est contournée :
 * scopes, isolation tenant et #09 sont re-jugés par les routes.
 *
 * D2 : une routine `write` ne produit JAMAIS d'écriture — elle dépose
 * une notification `routine_approval_pending` ; #09 reste le seul
 * moteur de consentement.
 *
 * D3 : scheduler in-process (setInterval 60 s) + hook `at_launch`.
 * Limite honnête : pas de rattrapage si le serveur dort ; la dédup
 * (routine_id, run_date) garantit l'idempotence au sein d'un jour.
 */
import { appAction } from "@/lib/apps/actions";
import type { VoiceRoutineRow } from "@/lib/db/schema";
import { dueScheduledRoutines, launchRoutines, notifyRoutineResult, recordRun, type RunStatus } from "./store";
import { rememberActionFact } from "@/lib/voice/memory-store";
import { governedFetch } from "@/lib/kernel/governed-route";
import { generateBriefing } from "@/lib/briefing/service";

function brief(data: unknown): string {
  const d = data as Record<string, unknown> | undefined;
  const rows = Array.isArray(data) ? data : d ? Object.values(d).find(Array.isArray) as unknown[] ?? [] : [];
  if (!rows.length) return "aucune donnée";
  const first = rows[0] as Record<string, unknown>;
  const label = String(first.subject ?? first.title ?? first.name ?? first.label ?? "").slice(0, 80);
  return `${rows.length} élément(s)${label ? ` — ex. ${label}` : ""}`;
}

/** Routine `briefing.daily` (specs/070 R-8) : déléguée au moteur
 *  briefing — artefact persisté `trigger:"routine"`, notification avec
 *  le texte parlé. Contrat de sortie identique (`RunStatus`). */
export async function runBriefingRoutine(routine: VoiceRoutineRow, triggerKind = routine.triggerKind): Promise<RunStatus> {
  const { record } = await generateBriefing(
    { tenantId: routine.tenantId, principalId: routine.principalId },
    "briefing",
    { trigger: "routine" },
  );
  const text = record.spoken;
  if (record.status !== "ready" || !text) {
    await notifyRoutineResult(routine, "Briefing du jour", `Briefing impossible : ${record.error ?? "cerveau muet"}`, { severity: "warning" });
    await recordRun(routine, "failed", record.error ?? "cerveau muet", triggerKind);
    return "failed";
  }
  await notifyRoutineResult(routine, "Briefing du jour", text.slice(0, 900));
  await recordRun(routine, "ok", text.slice(0, 400), triggerKind);
  // specs/068 FR-005 : routine aboutie → fait `source:"action"`.
  void rememberActionFact(routine.tenantId, routine.principalId, `routine « ${routine.label} »`, text.slice(0, 200));
  return "ok";
}

/** Exécute UNE routine et consigne le run. Jamais d'exception vers l'appelant. */
export async function runRoutine(routine: VoiceRoutineRow, triggerKind = routine.triggerKind): Promise<RunStatus> {
  if (routine.actionId === "briefing.daily") return runBriefingRoutine(routine, triggerKind);
  const action = appAction(routine.actionId);
  if (!action) {
    await recordRun(routine, "failed", `action inconnue ${routine.actionId}`, triggerKind);
    return "failed";
  }
  if (action.access === "write") {
    // D2 : écriture → notification d'approbation, JAMAIS d'exécution.
    await notifyRoutineResult(routine,
      `Routine « ${routine.label} » : action à approuver`,
      `${action.summary} — dites-la à voix haute ou approuvez-la dans le centre pour l'exécuter.`,
      { severity: "warning", approvalPending: true });
    await recordRun(routine, "approval_pending", action.summary, triggerKind);
    return "approval_pending";
  }
  const r = await governedFetch(routine, routine.actionId, routine.params ?? {});
  if (!r.ok) {
    const status: RunStatus = r.status === 403 ? "refused" : "failed";
    await notifyRoutineResult(routine, `Routine « ${routine.label} » en échec`, r.error ?? "erreur inconnue", { severity: "warning" });
    await recordRun(routine, status, r.error ?? `HTTP ${r.status}`, triggerKind);
    return status;
  }
  const summary = brief(r.data);
  await notifyRoutineResult(routine, `Routine « ${routine.label} »`, `${action.summary} : ${summary}`);
  await recordRun(routine, "ok", summary, triggerKind);
  // specs/068 FR-005 : routine aboutie → fait `source:"action"`.
  void rememberActionFact(routine.tenantId, routine.principalId, `routine « ${routine.label} »`, `${action.summary} : ${summary}`.slice(0, 300));
  return "ok";
}

let started = false;
let atLaunchDone = false;

/** Démarre le scheduler in-process. Appelé depuis instrumentation.ts —
 *  jamais bloquant, idempotent (un seul intervalle par process). */
export function startRoutineScheduler(): void {
  if (started || process.env.NEXT_RUNTIME !== "nodejs") return;
  started = true;
  const tick = async () => {
    try {
      const now = new Date();
      if (!atLaunchDone) {
        atLaunchDone = true;
        for (const r of await launchRoutines()) await runRoutine(r, "at_launch");
      }
      for (const r of await dueScheduledRoutines(now)) await runRoutine(r, "schedule");
    } catch {
      // une routine en échec ne doit jamais casser le scheduler
    }
  };
  setTimeout(() => void tick(), 15_000); // laisse le serveur finir de monter
  setInterval(() => void tick(), 60_000);
}
