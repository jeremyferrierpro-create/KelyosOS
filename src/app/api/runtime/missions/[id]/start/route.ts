import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { defaultMissionStore } from "@/lib/kernel/missionstore";
import { startMission } from "@/lib/kernel/operator";
import { SCOPE } from "@/lib/kernel/types";

export const dynamic = "force-dynamic";

/**
 * POST /api/runtime/missions/:id/start — dispatches a queued mission (queued → running),
 * scope mission:write. Illegal transitions return 409. This does NOT execute the mission:
 * Phase 2 has no execution engine, so a running mission stays running until a real engine
 * (or the deterministic seed) records a terminal outcome. No success is fabricated here.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(req.headers.get("authorization"), defaultStore());
    requireScope(auth.principal, SCOPE.missionWrite);
    c.auth = auth;
    const { id } = await params;
    const mission = await startMission(defaultMissionStore(), auth, ctx.correlationId, id);
    return { mission };
  });
}
