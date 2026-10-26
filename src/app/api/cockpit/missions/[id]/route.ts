import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { defaultMissionStore } from "@/lib/kernel/missionstore";
import { getMission, getMissionHistory } from "@/lib/kernel/operator";
import { SCOPE } from "@/lib/kernel/types";
import { sessionBearer } from "@/lib/kernel/cookies";

export const dynamic = "force-dynamic";

/**
 * /api/cockpit/missions/:id — governed, tenant-scoped READ for the cockpit (BFF).
 * Add `?history=1` to include the append-only lifecycle events. Auth comes from the
 * HttpOnly demo cookie, resolved server-side. A foreign-tenant mission → 404 (no
 * existence leak), identical to the runtime contract.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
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
