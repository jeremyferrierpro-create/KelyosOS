import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { appAction } from "@/lib/apps/actions";
import { createRoutine, lastRunStatuses, listRoutines } from "@/lib/routines/store";
import { runRoutine } from "@/lib/routines/runner";

export const dynamic = "force-dynamic";

const TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/**
 * /api/routines — routines planifiées (specs/066).
 *   GET  → liste les routines du principal — `voice:read`
 *   POST {label,actionId,params?,triggerKind,triggerTime?,runNow?}
 *        → crée une routine — `voice:write` ; `runNow` l'exécute aussitôt.
 * Tenant + principal = session authentifiée, jamais le corps.
 */
export async function GET(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceRead);
    c.auth = auth;
    const routines = await listRoutines(auth.tenant.id, auth.principal.id);
    // specs/071 FR-007 — lastRunStatus joint pour la proactivité : une
    // routine en échec devient un événement déclaré, jamais un silence.
    const statuses = await lastRunStatuses(auth.tenant.id, auth.principal.id);
    return {
      routines: routines.map((r) => ({ ...r, lastRunStatus: statuses.get(r.id) ?? null })),
      count: routines.length,
    };
  });
}

export async function POST(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceWrite);
    c.auth = auth;
    let body: unknown;
    try { body = await req.json(); } catch { throw KernelError.invalidInput("Corps JSON invalide."); }
    const b = body as Record<string, unknown>;
    const label = typeof b?.label === "string" ? b.label.trim().slice(0, 120) : "";
    const actionId = typeof b?.actionId === "string" ? b.actionId.trim() : "";
    const triggerKind = b?.triggerKind === "at_launch" ? "at_launch" : b?.triggerKind === "schedule" ? "schedule" : null;
    if (!label) throw KernelError.invalidInput("label requis.");
    if (!triggerKind) throw KernelError.invalidInput("triggerKind ∈ schedule|at_launch.");
    const triggerTime = typeof b?.triggerTime === "string" ? b.triggerTime.trim() : null;
    if (triggerKind === "schedule" && !triggerTime) throw KernelError.invalidInput("triggerTime HH:MM requis pour schedule.");
    if (triggerTime && !TIME_RE.test(triggerTime)) throw KernelError.invalidInput("triggerTime doit être HH:MM.");
    const action = appAction(actionId);
    // « briefing.daily » = pseudo-action composée (spec 066 FR-010..012),
    // pas une entrée du catalogue — validée ici, exécutée par le runner.
    if (!action && actionId !== "briefing.daily") throw KernelError.invalidInput(`actionId inconnu du catalogue : ${actionId}`);
    const rawParams = (b?.params ?? {}) as Record<string, unknown>;
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawParams).slice(0, 10)) {
      if (typeof v === "string" && v.length <= 300) params[k] = v;
    }
    const routine = await createRoutine(auth.tenant.id, auth.principal.id, {
      label, actionId, params, triggerKind, triggerTime: triggerKind === "schedule" ? triggerTime : null,
    });
    let run: string | null = null;
    if (b?.runNow === true) run = await runRoutine(routine);
    return { routine, run };
  });
}
