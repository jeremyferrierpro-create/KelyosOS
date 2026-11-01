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
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";

export const dynamic = "force-dynamic";

/**
 * /api/cockpit/missions/:id/execute — BFF entry to the Phase 3 real execution engine.
 *
 * Auth from the HttpOnly demo cookie (server-side). Origin checked (mutation). The
 * scope `tool:execute` and every pre-dispatch guard are enforced INSIDE executeMission
 * (not reimplemented here). `root` is server-provided (never caller-controlled) and the
 * request's AbortSignal is forwarded. A genuine failure is persisted and returned
 * honestly — never masked as success.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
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
    // Feature 039 (C-118, D-FK-12) — une capacité FR-007 (`file.write`/`code.execute`/`test.run`)
    // s'exécute dans la racine CONFINÉE de l'atelier du projet de la mission, jamais dans
    // `process.cwd()` (le dépôt Kelyos). Un refus de résolution est NOMMÉ et levé AVANT dispatch
    // : la mission reste `queued`, 0 outil appelé, 0 octet écrit. Les lectures dépôt non-capables
    // (`system.info`, `project.analyze`) gardent `process.cwd()` (exemption T006). `projectId` est
    // transmis au moteur pour la liaison d'approbation SC-005 (l'empreinte porte le projet).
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
