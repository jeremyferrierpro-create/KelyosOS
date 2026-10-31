import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { mustParse, paramsToObject, PaginationSchema } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { isIsoDate } from "@/lib/crm/pipeline";
import { buildFinanceView, filterByPeriod } from "@/lib/erp/finance-view";
import { financeDocuments } from "@/lib/erp/repository";
import { todayIsoUtc } from "@/lib/erp/schedule";

export const dynamic = "force-dynamic";

/**
 * /api/erp/finance — GET SEUL : l'agrégat financier du tenant (feature 018, FR-009).
 *
 * AUCUNE écriture n'existe ici : un tableau de bord ne se manipule pas, il se lit. Une
 * correction comptable passe par un document ou un règlement, chacun avec ses règles.
 *
 * LA ROUTE NE COMPTE RIEN. Elle lit la matière au dépôt (totaux déjà recalculés depuis les
 * lignes, encaissé déjà sommé depuis les écritures) et passe le tout par `buildFinanceView`,
 * la MÊME fonction pure que celle que l'écran applique à sa propre liste. Un chiffre de
 * tableau de bord calculé deux fois par deux codes différents est un chiffre qui finit par
 * diverger d'un centime.
 *
 * DEUX VÉRITÉS QUI SORTENT AVEC LES NOMBRES :
 *   - `asOf` : le jour sur lequel le retard a été jugé — sans lui, un chiffre se relirait faux ;
 *   - `truncated` + `limit` : si la liste est tronquée, l'agrégat ne couvre QUE la portion
 *     servie, et ça se dit (FR-014). Aucun total partiel ne se présente comme un total.
 *
 * Et surtout : PAS DE TOTAL GÉNÉRAL. Les montants sont groupés par devise et jamais sommés
 * à travers elles — additionner 1 000 EUR et 1 000 USD produirait un nombre faux qui a l'air juste.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.erpRead);
    c.auth = auth;

    const query = paramsToObject(req.nextUrl.searchParams);
    const { limit } = mustParse(PaginationSchema, query);

    const from = query.from;
    const to = query.to;
    if (from !== undefined && !isIsoDate(from)) throw KernelError.invalidInput("Date de début attendue au format AAAA-MM-JJ.");
    if (to !== undefined && !isIsoDate(to)) throw KernelError.invalidInput("Date de fin attendue au format AAAA-MM-JJ.");
    if (from !== undefined && to !== undefined && to < from) {
      throw KernelError.invalidInput("La fin de période précède son début.");
    }

    const matter = await financeDocuments(auth.tenant.id, limit);
    const period = filterByPeriod(matter.documents, from, to);
    // La vue est bâtie sur la date du jour en UTC : le retard dépend du calendrier, pas d'un
    // état figé à l'écriture.
    const view = buildFinanceView(period, todayIsoUtc());

    return {
      ...view,
      limit,
      truncated: matter.truncated,
      period: { from: from ?? null, to: to ?? null },
      filteredOut: matter.documents.length - period.length,
    };
  });
}
