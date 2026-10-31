import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { defaultMissionStore } from "@/lib/kernel/missionstore";
import { defaultApprovalStore } from "@/lib/kernel/approvalstore";
import { executeMission } from "@/lib/kernel/execution";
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
    const result = await executeMission({
      store: defaultMissionStore(),
      registry: buildDefaultRegistry(),
      auth,
      correlationId: ctx.correlationId,
      missionId: id,
      input,
      root: process.cwd(),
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
