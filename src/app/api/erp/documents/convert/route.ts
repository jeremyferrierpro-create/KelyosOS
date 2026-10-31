import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { ConvertInputSchema } from "@/lib/erp/erp-input";
import { convertQuote } from "@/lib/erp/repository";

export const dynamic = "force-dynamic";

/**
 * /api/erp/documents/convert — POST SEUL : la conversion devis → facture (feature 018, FR-006).
 *
 * Une conversion n'est pas une modification du devis, c'est la naissance d'une **nouvelle
 * pièce numérotée** qui trace son origine. Trois décisions appartiennent au dépôt et à la
 * base, jamais à cette route ni au client :
 *   - le devis doit être `accepted` (un devis brouillon, envoyé, refusé ou annulé ne se
 *     convertit pas) ;
 *   - il ne doit pas déjà avoir été converti — l'index partiel unique `erp_documents`
 *     `(tenant_id, source_quote_id)` WHERE `kind = 'invoice'` est le filet, la route ne rend
 *     qu'un 409 **portant l'identifiant de la facture existante** : l'opérateur doit pouvoir
 *     ouvrir la pièce déjà émise au lieu d'en relancer une seconde ;
 *   - les lignes sont RECOPIÉES puis recalculées, jamais re-arrondies : la facture doit être
 *     exactement l'objet que le client a accepté.
 *
 * GET/PUT/DELETE ne sont pas exportés : une conversion n'est ni consultable par cette voie,
 * ni modifiable, ni annulable — la facture obtenue se traite ensuite comme tout document.
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.erpWrite);
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const input = mustParse(ConvertInputSchema, body);

    const result = await convertQuote(
      auth.tenant.id,
      input.quoteId,
      { issuedOn: input.issuedOn ?? null, paymentTermDays: input.paymentTermDays },
      auth.principal.id,
    );
    if (result.ok) return { document: result.document };
    if (result.reason === "not_found") throw KernelError.notFound("Devis introuvable.");
    if (result.reason === "already_converted") {
      throw KernelError.conflict("Ce devis a déjà été converti en facture.", {
        reason: "already_converted",
        invoiceId: result.invoiceId,
      });
    }
    throw KernelError.conflict(result.message, { reason: "illegal_conversion" });
  });
}
