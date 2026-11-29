/**
 * specs/070 T026 — faits complémentaires du DÉBRIEFING : runs de routines
 * du jour + approbations #09 tranchées du jour. Lectures tenant+principal
 * scopées en base (même périmètre que le store briefing) — aucune jointure
 * libre, bornes strictes, erreurs nommées jamais propagées.
 */
import { and, desc, eq, sql } from "drizzle-orm";

import { getDb, isDatabaseConfigured, kernelMissionApprovals, voiceRoutineRuns } from "@/lib/db";
import type { GovernedIdentity } from "@/lib/kernel/governed-route";
import { localDateString } from "./dates";

export interface DebriefExtras {
  routineRuns: Record<string, unknown>[] | { erreur: string } | string;
  approvals: Record<string, unknown>[] | { erreur: string } | string;
}

/** Bornes : 10 runs, 10 approbations, champs tronqués. */
export async function collectDebriefExtras(identity: GovernedIdentity): Promise<DebriefExtras> {
  const out: DebriefExtras = { routineRuns: [], approvals: [] };
  if (!isDatabaseConfigured()) {
    out.routineRuns = { erreur: "base non configurée" };
    out.approvals = { erreur: "base non configurée" };
    return out;
  }
  const today = localDateString();
  const dayStart = new Date(`${today}T00:00:00`);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  const d = getDb();

  try {
    const runs = await d
      .select({
        status: voiceRoutineRuns.status,
        detail: voiceRoutineRuns.detail,
        triggerKind: voiceRoutineRuns.triggerKind,
        createdAt: voiceRoutineRuns.createdAt,
      })
      .from(voiceRoutineRuns)
      .where(and(
        eq(voiceRoutineRuns.tenantId, identity.tenantId),
        eq(voiceRoutineRuns.principalId, identity.principalId),
        eq(voiceRoutineRuns.runDate, today),
      ))
      .orderBy(desc(voiceRoutineRuns.createdAt))
      .limit(10);
    out.routineRuns = runs.map((r) => ({
      status: r.status,
      detail: typeof r.detail === "string" ? r.detail.slice(0, 140) : undefined,
      trigger: r.triggerKind,
      at: r.createdAt?.toISOString?.() ?? String(r.createdAt),
    }));
    if (!runs.length) out.routineRuns = "AUCUN RUN DE ROUTINE AUJOURD'HUI";
  } catch (e) {
    out.routineRuns = { erreur: e instanceof Error ? e.message.slice(0, 160) : "illisible" };
  }

  try {
    const approvals = await d
      .select({
        tool: kernelMissionApprovals.tool,
        status: kernelMissionApprovals.status,
        decidedAt: kernelMissionApprovals.decidedAt,
      })
      .from(kernelMissionApprovals)
      .where(and(
        eq(kernelMissionApprovals.tenantId, identity.tenantId),
        eq(kernelMissionApprovals.requestedBy, identity.principalId),
        sql`${kernelMissionApprovals.decidedAt} >= ${dayStart} AND ${kernelMissionApprovals.decidedAt} < ${dayEnd}`,
      ))
      .orderBy(desc(kernelMissionApprovals.decidedAt))
      .limit(10);
    out.approvals = approvals.map((a) => ({
      tool: a.tool,
      status: a.status,
      at: a.decidedAt?.toISOString?.() ?? String(a.decidedAt),
    }));
    if (!approvals.length) out.approvals = "AUCUNE APPROBATION TRANCHÉE AUJOURD'HUI";
  } catch (e) {
    out.approvals = { erreur: e instanceof Error ? e.message.slice(0, 160) : "illisible" };
  }

  return out;
}
