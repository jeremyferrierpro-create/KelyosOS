/**
 * specs/043 T020 (FR-006) — `/api/erp/services` : le **catalogue de prestations** de l'atelier.
 *
 *  GET  → les prestations du tenant, famille incluse (`erp:read`)
 *  POST → en crée une (`erp:write`)
 *
 * Le test qui compte est une **cloison entre domaines** : un porteur de `settings:write` — qui pose
 * donc les marges et les cartes — n'a **pas** `erp:write`. Le paramétrage et la vente sont deux
 * domaines depuis `specs/018` ; une portée qui déborde de l'un à l'autre est exactement ce que cette
 * route a le droit d'interdire, et elle le fait avant de toucher le dépôt.
 *
 * Deux refus de natures différentes, et la distinction est le contrat :
 *  - `familyCode: "seo"` ou `unit: "quart-dheure"` → **400 à champ nommé** : la forme est hors des
 *    listes fermées de `refs.ts` (D-7, les mêmes que `drizzle/0031`), donc la requête n'est pas ce
 *    que l'API sait lire ;
 *  - `recurrenceYears: 2` sur une prestation facturée au forfait → **422 nommé** (`recurrence_years`) :
 *    la requête est parfaitement formée et l'intention n'a pas de sens. Le dépôt n'est pas atteint.
 *
 * Une prestation **ne porte pas de prix** : ni `rateCents` ni `defaultPriceCents` n'existent dans ce
 * contrat, parce que le prix d'une prestation est une **carte datée** (`rate-cards`, D14). Laisser un
 * montant sur la prestation serait recréer le « pas de prix des services » que cette unité répare.
 */
import { NextRequest } from "next/server";

import { mustParse, paramsToObject, PaginationSchema } from "@/lib/kernel/contracts";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { defaultStore } from "@/lib/kernel/store";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { SERVICE_FAMILY_CODES } from "@/lib/pricing/refs";
import { createService, listServices } from "@/lib/services/store";
import { ServiceCreateSchema, assertRecurrenceCoherent } from "@/lib/services/services-input";
import { jouePure } from "@/lib/services/refus";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.erpRead);
    c.auth = auth;

    const query = paramsToObject(req.nextUrl.searchParams);
    const { limit } = mustParse(PaginationSchema, query);
    const familyCode = query.familyCode;
    if (familyCode !== undefined && !(SERVICE_FAMILY_CODES as readonly string[]).includes(familyCode)) {
      throw KernelError.invalidInput("Famille de prestation hors liste fermée.", { familyCode });
    }

    const services = await listServices(auth.tenant.id, {
      familyCode,
      active: query.active === undefined ? undefined : query.active === "true",
      limit,
    });
    return { services, count: services.length, limit, truncated: services.length >= limit };
  });
}

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.erpWrite);
    c.auth = auth;

    let corps: unknown;
    try {
      corps = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const entree = mustParse(ServiceCreateSchema, corps);

    // Garde **pure** avant le dépôt : le sens de la récurrence ne se demande pas à la base.
    await jouePure(() => assertRecurrenceCoherent(entree));

    const service = await createService(auth.tenant.id, entree, auth.principal.id);
    return { service };
  });
}
