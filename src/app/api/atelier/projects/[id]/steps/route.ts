import { NextRequest } from "next/server";

import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { getProjectRow, listSteps } from "@/lib/atelier/store";

export const dynamic = "force-dynamic";

/**
 * GET /api/atelier/projects/[id]/steps — les 6 étapes du stepper (US2,
 * T021). Scope `atelier:read`. `getProjectRow` d'abord : un projet
 * d'un autre (tenant, principal) répond 404, jamais 403.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.atelierRead);
    c.auth = auth;

    const { id } = await params;
    const project = await getProjectRow(auth.tenant.id, auth.principal.id, id);
    const steps = await listSteps(auth.tenant.id, auth.principal.id, project.id);
    return { steps };
  });
}
