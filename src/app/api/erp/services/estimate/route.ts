/**
 * specs/043 T021 (FR-004, FR-006) — `/api/erp/services/estimate` : le chiffrage **calculé serveur**.
 *
 * POST { at, taxBps, currency?, dealId?/documentId?, items[] } → **200** avec la version écrite.
 *
 * La phrase qui tient toute la route : **un client ne déclare pas un total, il demande un chiffrage.**
 * Le contrat d'entrée (`EstimateInputSchema`) n'a pas de clé `subtotalCents`, `taxCents`, `totalCents`
 * ni `lines` : un corps qui en porte voit ces clés **ignorées** (le précédent est `erp-input.ts` —
 * « un total ne se déclare pas, il se recalcule »), et ce que le dépôt reçoit est l'objet que
 * `computePriceVersion` a rendu. T021 le prouve en écrivant les deux : `subtotalCents: 1` envoyé,
 * `450 000` calculé, et le dossier passé à `writePriceVersion` porte le second.
 *
 * L'ordre est celui de toutes les routes de cette unité : origine → session → **portée `erp:write`**
 * → parse → **gardiennage pur** (cible double, TVA hors pack du vendeur, carte absente à la date
 * jouée, change absent) → **ensuite seulement** l'écriture. Les quatre refus sont donc des **422
 * nommés** qui n'ont rien écrit — pas un devis à 0 €, pas une version avec un total faux, pas une
 * trace dont le produit ne rendrait plus le montant.
 *
 * Ce que la route écrit : `erp_price_versions` + `erp_price_version_lines` + `erp_pricing_traces`,
 * en **une seule instruction** (`store.writePriceVersion`) — le pilote HTTP n'a pas de transaction,
 * et une version sans trace serait un prix non rejouable (FR-003).
 *
 * `status: "draft"` : une version produite ici est un **brouillon**. L'émission (`issued`, invariant 6)
 * est un autre geste, governed ailleurs (`specs/044` : pipeline et documents).
 */
import { NextRequest } from "next/server";

import { mustParse } from "@/lib/kernel/contracts";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { defaultStore } from "@/lib/kernel/store";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { PRICE_ENGINE_VERSION } from "@/lib/pricing/engine";
import { priceEstimate } from "@/lib/services/estimate";
import { EstimateInputSchema } from "@/lib/services/services-input";
import { jouePure } from "@/lib/services/refus";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
    const entree = mustParse(EstimateInputSchema, corps);

    // Refus du moteur → 422 nommé, **avant** toute écriture (`jouePure` ne fait pas ce détour à
    // l'envers : une panne de la base reste une panne, elle ne se déguise pas en décision).
    const { dossier, ecrite } = await jouePure(() => priceEstimate(auth.tenant.id, entree, auth.principal.id));

    return {
      version: {
        id: ecrite.id,
        number: dossier.number,
        status: dossier.status,
        currency: dossier.currency,
        engineVersion: dossier.engineVersion,
        subtotalCents: dossier.totals.subtotalCents,
        taxBps: dossier.totals.taxBps,
        taxCents: dossier.totals.taxCents,
        totalCents: dossier.totals.totalCents,
        costCents: dossier.totals.costCents,
        marginBps: dossier.totals.marginBps,
      },
      lines: dossier.lines,
      digest: dossier.digest,
      engineVersion: PRICE_ENGINE_VERSION,
    };
  });
}
