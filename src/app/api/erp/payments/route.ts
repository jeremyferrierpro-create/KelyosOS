import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse, paramsToObject, PaginationSchema } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { PaymentCreateInputSchema } from "@/lib/erp/erp-input";
import { addPayment, deletePayment, listPayments } from "@/lib/erp/repository";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * /api/erp/payments — encaissements GOUVERNÉS (feature 018, FR-008).
 *
 *  GET    → règlements du tenant, bornés à une facture si `?documentId=`  (scope `erp:read`)
 *  POST   → enregistre un règlement sur une facture ÉMISE                 (scope `erp:write`)
 *  DELETE → `?id=` : retire une erreur de saisie                         (scope `erp:write`)
 *
 * Un règlement est une ÉCRITURE, pas un champ : il ne modifie aucun total stocké et ne
 * remplit aucune colonne « payé ». L'état de règlement se relit depuis la somme des
 * écritures, ce qui veut dire qu'un règlement supprimé rend l'état juste sans aucune
 * écriture de correction.
 *
 * LE REFUS QUI COMPTE : un règlement qui dépasserait le total de la facture répond **409**
 * avec la place réellement restante (`allowedCents`, en centimes). Ce plafond n'est pas
 * contrôlé par une lecture suivie d'une écriture — deux requêtes concurrentes s'y glisseraient :
 * la garde est écrite dans le `WHERE` de l'instruction qui pose le verrou de ligne. La route
 * rend ce que le dépôt a vu, sans le recalculer.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.erpRead);
    c.auth = auth;

    const query = paramsToObject(req.nextUrl.searchParams);
    const { limit } = mustParse(PaginationSchema, query);

    const documentId = query.documentId;
    if (documentId !== undefined && !UUID_RE.test(documentId)) {
      throw KernelError.invalidInput("Identifiant de facture invalide.");
    }

    const payments = await listPayments(auth.tenant.id, limit, documentId);
    return { count: payments.length, limit, truncated: payments.length >= limit, payments };
  });
}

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
    const input = mustParse(PaymentCreateInputSchema, body);

    const result = await addPayment(auth.tenant.id, input, auth.principal.id);
    if (result.ok) return { payment: result.payment };
    if (result.reason === "not_found") throw KernelError.notFound("Facture introuvable.");
    if (result.reason === "over_capacity") {
      throw KernelError.conflict(result.message, {
        reason: "over_capacity",
        allowedCents: result.allowedCents,
      });
    }
    // Ni une facture, ni émise : un paiement sur un brouillon ou sur un devis serait une
    // écriture comptable sans titre opposable.
    throw KernelError.conflict(result.message, { reason: result.reason });
  });
}

export async function DELETE(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.erpWrite);
    c.auth = auth;

    const raw = req.nextUrl.searchParams.get("id");
    if (!raw) throw KernelError.invalidInput("Paramètre 'id' requis.");
    if (!UUID_RE.test(raw)) throw KernelError.invalidInput("Identifiant de règlement invalide.");

    if (!(await deletePayment(auth.tenant.id, raw))) throw KernelError.notFound("Règlement introuvable.");
    return { deleted: raw };
  });
}
