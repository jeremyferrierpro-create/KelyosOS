import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { SCOPE } from "@/lib/kernel/types";
import { KernelError } from "@/lib/kernel/errors";
import { sessionBearer } from "@/lib/kernel/cookies";
import { resolveDemoAtelier } from "@/lib/workspace/demo-atelier";

export const dynamic = "force-dynamic";

/**
 * GET /api/cockpit/demo-atelier — pointeur de l'ATELIER de démonstration (feature 039, D-FK-12).
 *
 * Le compte de démonstration porte des portées ÉPINGLées sans domaine métier (pas de
 * `project:read`/`project:write`) : il ne peut donc pas lister des espaces ni provisionner.
 * Cette route ne lui donne NI l'un NI l'autre. Elle ne fait que RENDRE le pointeur de
 * l'atelier DÉJÀ provisionné par le seed pour CE tenant, afin qu'une mission de démo qui
 * ÉCRIT une capacité FR-007 puisse s'y ancrer EXPLICITEMENT (jamais un repli silencieux).
 *
 * Garde fail-closed : réservée aux sessions de DÉMONSTRATION (`tenant.isDemo`), sinon 403.
 * Lecture seule : ne provisionne rien ; si l'atelier est absent (seed non joué), 404 honnête.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionWrite);
    c.auth = auth;

    if (!auth.tenant.isDemo) {
      throw KernelError.forbidden("Pointeur d'atelier réservé aux sessions de démonstration.");
    }

    const pointer = await resolveDemoAtelier(auth.tenant.id);
    if (!pointer) {
      throw KernelError.notFound("Atelier de démonstration indisponible (seed non joué).");
    }
    return { projectId: pointer.projectId, workspace: pointer.workspace };
  });
}
