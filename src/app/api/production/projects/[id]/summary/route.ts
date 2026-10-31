import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { mustParse, paramsToObject, PaginationSchema } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { projectInTenant } from "@/lib/projects/repository";
import { projectSummary } from "@/lib/production/repository";
import { minutesLabel } from "@/lib/production/time";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * /api/production/projects/[id]/summary — l'agrégat d'un espace (feature 019, FR-007).
 *
 * GET SEUL. Une agrégation ne s'écrit pas : il n'existe aucun POST ici, parce qu'un avancement
 * et un cumul qui se saisiraient seraient deux chiffres libres de mentir (FR-004, FR-003).
 *
 * CE QUE LA RÉPONSE CONTIENT, et pourquoi :
 *   - `progress` : pourcentage ENTIER dérivé des comptes par état, pris sur la POPULATION
 *     ENTIÈRE des livrables. Un projet à 0 livrable rend `0 %` — défini, jamais `NaN` (US2.2) ;
 *   - `totalMinutes` : somme lue par la base sur toutes les entrées, en minutes entières ;
 *   - `byDeliverable` : répartition sur les seules entrées servies, avec `timeTruncated` qui le
 *     dit (FR-012) — une répartition tronquée non annoncée est un chiffre faux bien présenté ;
 *   - `asOf` : le jour sur lequel le retard a été jugé. Un nombre dérivé se date, sinon il est
 *     relu comme une vérité alors qu'il est une photo.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.productionRead);
    c.auth = auth;

    const { id: projectId } = await params;
    if (!UUID_RE.test(projectId)) throw KernelError.invalidInput("Identifiant d'espace invalide.");
    // Un espace d'un autre tenant répond exactement ce que répondrait un espace inexistant :
    // la production ne laisse pas sonder l'existence d'un voisin (FR-010, US5.1).
    if (!(await projectInTenant(auth.tenant.id, projectId))) throw KernelError.notFound("Espace introuvable.");

    const query = paramsToObject(req.nextUrl.searchParams);
    const { limit } = mustParse(PaginationSchema, query);

    const s = await projectSummary(auth.tenant.id, projectId, limit);
    return {
      ...s,
      minutesLabel: minutesLabel(s.totalMinutes),
      // La route ne réinvente aucune arithmétique : `projectSummary` appelle les fonctions pures
      // du domaine, et l'écran rappelle les mêmes sur les comptes qu'on lui sert (US6.3).
    };
  });
}
