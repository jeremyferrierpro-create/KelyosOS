import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { mustParse, paramsToObject, PaginationSchema } from "@/lib/kernel/contracts";
import { SCOPE } from "@/lib/kernel/types";
import { buildPipelineView } from "@/lib/crm/pipeline";
import { listDeals } from "@/lib/crm/repository";

export const dynamic = "force-dynamic";

/**
 * /api/crm/pipeline — vue agrégée du pipeline (feature 016, scope `crm:read`).
 *
 * Lecture seule, et c'est délibéré : le pipeline est une PROJECTION des affaires, pas
 * une seconde source de vérité. Il n'existe donc aucun `POST /api/crm/pipeline` — une
 * agrégation qu'on pourrait écrire serait un doublon d'état à réconcilier plus tard.
 *
 * Le calcul est fait par le module PUR `buildPipelineView` (testé sans base) : la route
 * ne fait que résoudre la session, lire les affaires du tenant et rendre la vue.
 *
 * Le tronçonnage est DIT (`truncated`) : une vue agrégée calculée sur une liste bornée
 * n'est pas un total exhaustif, et l'afficher comme tel serait un mensonge (FR-014).
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.crmRead);
    c.auth = auth;

    const { limit } = mustParse(PaginationSchema, paramsToObject(req.nextUrl.searchParams));

    const deals = await listDeals(auth.tenant.id, limit);
    const pipeline = buildPipelineView(
      deals.map((d) => ({
        id: d.id,
        title: d.title,
        amountCents: d.amountCents,
        currency: d.currency,
        stage: d.stage,
        contactName: d.contactName,
        expectedCloseDate: d.expectedCloseDate,
      })),
    );

    return { pipeline, limit, truncated: deals.length >= limit };
  });
}
