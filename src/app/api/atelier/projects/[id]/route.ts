import { NextRequest } from "next/server";

import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { getProjectDetail } from "@/lib/atelier/store";

export const dynamic = "force-dynamic";

/**
 * GET /api/atelier/projects/[id] — détail complet : projet, 6 étapes,
 * métadonnées docs (sans corps) et fichiers (sans contenu). Scope
 * `atelier:read`. 404 si le projet n'appartient pas au (tenant, principal).
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.atelierRead);
    c.auth = auth;

    const { id } = await params;
    const detail = await getProjectDetail(auth.tenant.id, auth.principal.id, id);
    return detail;
  });
}
