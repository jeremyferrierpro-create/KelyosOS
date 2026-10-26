import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { defaultMissionStore } from "@/lib/kernel/missionstore";
import { createMission, listMissions } from "@/lib/kernel/operator";
import { mustParse, paramsToObject, PaginationSchema, MissionCreateSchema } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";

export const dynamic = "force-dynamic";

/**
 * /api/cockpit/missions — thin BFF for the cockpit (Phase 4).
 *
 * Same governed contract as /api/runtime/missions, but the bearer is read from the
 * HttpOnly demo cookie SERVER-side (never from a client header) and mutations check
 * the request origin. No authorization is reimplemented here: it delegates entirely
 * to resolveAuth + requireScope + the Operator Core. Tenant isolation is inherited
 * from auth.tenant; the client cannot choose tenant/principal/scopes.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionRead);
    c.auth = auth;
    const { limit } = mustParse(PaginationSchema, paramsToObject(req.nextUrl.searchParams));
    const missions = await listMissions(defaultMissionStore(), auth, limit);
    return { count: missions.length, missions };
  });
}

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionWrite);
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const input = mustParse(MissionCreateSchema, body);
    const mission = await createMission(defaultMissionStore(), auth, ctx.correlationId, input);
    return { mission };
  });
}
