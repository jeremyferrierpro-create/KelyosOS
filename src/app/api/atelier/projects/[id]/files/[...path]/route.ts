import { NextRequest } from "next/server";

import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { getFile, getProjectRow } from "@/lib/atelier/store";

export const dynamic = "force-dynamic";

/**
 * GET /api/atelier/projects/[id]/files/[...path] — contenu d'un fichier
 * projet (specs/069 US4, T034 : aperçu + download dans CodePanel).
 * Scope `atelier:read`. Le chemin catch-all est re-validé par
 * `assertFilePath` ; 404 sur absence OU appartenance croisée.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; path: string[] }> },
) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.atelierRead);
    c.auth = auth;

    const { id, path } = await params;
    const project = await getProjectRow(auth.tenant.id, auth.principal.id, id);
    const filePath = (path ?? []).join("/");
    const file = await getFile(auth.tenant.id, auth.principal.id, project.id, filePath);
    return { file };
  });
}
