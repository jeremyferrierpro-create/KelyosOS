import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { defaultMissionStore } from "@/lib/kernel/missionstore";
import { defaultApprovalStore } from "@/lib/kernel/approvalstore";
import { executeMission } from "@/lib/kernel/execution";
import { requiresProjectRoot, resolveConfinedRootOrRefuse } from "@/lib/kernel/direct-root";
import { buildDefaultRegistry } from "@/lib/kernel/tools";
import { mustParse, MissionExecuteSchema } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";

export const dynamic = "force-dynamic";

/**
 * POST /api/runtime/missions/:id/execute — Phase 3 real execution engine entry.
 * Drives a queued mission to a real terminal state by invoking an authorized, real tool
 * and persisting its genuine result. Scope tool:execute (enforced in the execution loop,
 * after the tenant-scoped mission read). Body: { tool, args }. Pre-dispatch problems return
 * 400/403/404/409; once dispatched, the persisted mission (completed|failed) is returned
 * with a 200 — a genuine failure is reported honestly, never masked as success.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(req.headers.get("authorization"), defaultStore());
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const input = mustParse(MissionExecuteSchema, body);
    const { id } = await params;
    const store = defaultMissionStore();
    // Feature 039 (C-118, D-FK-12) — miroir exact de la route cockpit : une capacité FR-007
    // (`file.write`/`code.execute`/`test.run`) s'exécute dans la racine CONFINÉE de l'atelier
    // du projet, jamais `process.cwd()`. Refus nommé levé AVANT dispatch (mission reste
    // `queued`, 0 octet). Lectures dépôt non-capables : `process.cwd()` (exemption T006).
    const confined = requiresProjectRoot(input.tool)
      ? await resolveConfinedRootOrRefuse(store, auth, id)
      : null;
    const result = await executeMission({
      store,
      registry: buildDefaultRegistry(),
      auth,
      correlationId: ctx.correlationId,
      missionId: id,
      input,
      root: confined ? confined.root : process.cwd(),
      ...(confined ? { projectId: confined.projectId } : {}),
      signal: req.signal,
      approvals: defaultApprovalStore(),
    });
    return {
      mission: result.mission,
      outcome: result.outcome,
      ...(result.approvalRequired ? { approvalRequired: true, approval: result.approval } : {}),
    };
  });
}
