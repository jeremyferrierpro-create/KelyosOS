import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { defaultMissionStore } from "@/lib/kernel/missionstore";
import { getMission, getMissionHistory } from "@/lib/kernel/operator";
import { SCOPE } from "@/lib/kernel/types";

export const dynamic = "force-dynamic";

/**
 * GET /api/runtime/missions/:id — governed, tenant-scoped read of one mission.
 * Add `?history=1` to include the append-only lifecycle events.
 * A mission belonging to another tenant resolves to 404 (its existence is not revealed).
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(req.headers.get("authorization"), defaultStore());
    requireScope(auth.principal, SCOPE.missionRead);
    c.auth = auth;

    const { id } = await params;
    const store = defaultMissionStore();
    const mission = await getMission(store, auth, id);
    if (req.nextUrl.searchParams.get("history") === "1") {
      const events = await getMissionHistory(store, auth, id);
      return { mission, events };
    }
    return { mission };
  });
}
