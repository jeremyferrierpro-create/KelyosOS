import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse, paramsToObject, PaginationSchema } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { isDocKind } from "@/lib/erp/numbering";
import { isDocStatus } from "@/lib/erp/transitions";
import { DocumentCreateInputSchema, DocumentUpdateInputSchema, draftFromCreate } from "@/lib/erp/erp-input";
import type { DocumentAllowanceInput, DocumentLineInput } from "@/lib/erp/erp-input";
import {
  createDocument,
  deleteDocument,
  deriveDocumentState,
  getDocument,
  listDocumentLines,
  listDocuments,
  sellerTaxRatesBps,
  updateDocument,
} from "@/lib/erp/repository";
import { todayIsoUtc } from "@/lib/erp/schedule";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Décision « fail-closed au dépôt » : `erp-input.ts` borne la FORME d'un taux (0..10000), mais
 * l'APPARTENANCE au pack légal du vendeur se juge ICI, avant toute écriture, sur le référentiel
 * lu en base (`sellerTaxRatesBps`). Un taux qu'aucun pack attesté ne reconnaît est refusé (400)
 * EN NOMMANT les fautifs — `createDocument`/`updateDocument` ne sont pas appelés : on ne dépose
 * pas une TVA qu'aucun référentiel source n'atteste. Un vendeur sans pays ou sans pack rend la
 * liste vide : tout taux porté est alors refusé, jamais remplacé par un « 20 % » implicite.
 */
async function assertTaxRatesInPack(
  tenantId: string,
  rates: number[],
): Promise<void> {
  if (rates.length === 0) return;
  const allowed = new Set(await sellerTaxRatesBps(tenantId));
  const offenders = [...new Set(rates)].filter((r) => !allowed.has(r));
  if (offenders.length > 0) {
    throw KernelError.invalidInput(
      `Taux de TVA hors du pack légal du vendeur : ${offenders.join(", ")} (points de base).`,
      { reason: "tax_rate_not_in_pack", offenders, allowed: [...allowed].sort((a, b) => a - b) },
    );
  }
}

/** Les taux que le contrat soumet : ceux des lignes ET des remises/surtaxes déclarées. */
function submittedTaxBps(
  lines: readonly DocumentLineInput[] | undefined,
  allowances: readonly DocumentAllowanceInput[] | undefined,
): number[] {
  return [...(lines?.map((l) => l.taxBps) ?? []), ...(allowances?.map((a) => a.taxBps) ?? [])];
}

/**
 * /api/erp/documents — devis et factures GOUVERNÉS (feature 018).
 *
 *  GET    → liste du tenant, ou détail d'un document si `?id=`        (scope `erp:read`)
 *  POST   → crée un document **brouillon**, numéroté par le serveur   (scope `erp:write`)
 *  PATCH  → `?id=` : modifie un brouillon, ou fait changer d'état     (scope `erp:write`)
 *  DELETE → `?id=` : supprime une pièce SANS règlement                (scope `erp:write`)
 *
 * TROIS CHOSES QU'UNE ROUTE ERP NE DOIT PAS FAIRE, et qu'elle ne fait pas :
 *   - lire un total venu du client : `mustParse` sur un contrat qui ne contient **ni**
 *     `tenantId`, **ni** `number`, **ni** `subtotalCents`/`taxCents`/`totalCents` (FR-004) ;
 *   - décider d'une transition : le dépôt la juge sur la valeur **réellement en base**, et la
 *     route rend son refus (409) sans le reformuler ;
 *   - inventer un état de règlement : `settlement`, `overdue` et l'encours sont DÉRIVÉS à la
 *     lecture par `deriveDocumentState`, datés du jour jugé (`asOf`), et jamais lus d'une
 *     colonne (FR-007).
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.erpRead);
    c.auth = auth;

    const id = req.nextUrl.searchParams.get("id");
    if (id !== null) {
      if (!UUID_RE.test(id)) throw KernelError.invalidInput("Identifiant de document invalide.");
      // Un document d'un autre tenant est introuvable, mot pour mot comme un document absent :
      // la route ne doit pas laisser sonder l'existence d'une pièce chez un voisin (FR-012).
      const document = await getDocument(auth.tenant.id, id);
      if (!document) throw KernelError.notFound("Document introuvable.");
      const lines = await listDocumentLines(auth.tenant.id, id);
      return { document, lines, state: deriveDocumentState(document, todayIsoUtc()) };
    }

    const query = paramsToObject(req.nextUrl.searchParams);
    const { limit } = mustParse(PaginationSchema, query);

    const filter: { kind?: string; status?: string; contactId?: string; projectId?: string } = {};
    if (query.kind !== undefined) {
      if (!isDocKind(query.kind)) throw KernelError.invalidInput(`Type de document inconnu : « ${query.kind} ».`);
      filter.kind = query.kind;
    }
    if (query.status !== undefined) {
      if (!isDocStatus(query.status)) throw KernelError.invalidInput(`Statut de document inconnu : « ${query.status} ».`);
      filter.status = query.status;
    }
    if (query.contactId !== undefined) {
      if (!UUID_RE.test(query.contactId)) throw KernelError.invalidInput("Identifiant de contact invalide.");
      filter.contactId = query.contactId;
    }
    // Feature 023 (P058) — filtre ADDITIF : les documents d'un espace (D3). La condition est
    // ajoutée côté dépôt ; l'écran ne filtre jamais une liste déjà tronquée par lui-même.
    if (query.projectId !== undefined) {
      if (!UUID_RE.test(query.projectId)) throw KernelError.invalidInput("Identifiant d'espace invalide.");
      filter.projectId = query.projectId;
    }

    const documents = await listDocuments(auth.tenant.id, limit, filter);
    // FR-014 : une liste tronquée est DITE, avec l'état dérivé de chaque ligne — un écran qui
    // afficherait des totaux sans dire qu'ils ne couvrent que la portion servie menttrait.
    const today = todayIsoUtc();
    return {
      count: documents.length,
      limit,
      truncated: documents.length >= limit,
      asOf: today,
      documents: documents.map((d) => ({ ...d, state: deriveDocumentState(d, today) })),
    };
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
    const input = mustParse(DocumentCreateInputSchema, body);

    // Fail-closed au dépôt : l'appartenance des taux au pack du vendeur se juge AVANT que le
    // dépôt n'écrive quoi que ce soit (le contrat ne juge que la forme).
    await assertTaxRatesInPack(auth.tenant.id, submittedTaxBps(input.lines, input.allowances));

    // Le tenant et l'auteur viennent de la session ; le numéro, les totaux et le statut viennent
    // du dépôt. Il ne reste dans l'écriture que ce qu'un client a le droit de proposer.
    const result = await createDocument(auth.tenant.id, draftFromCreate(input), auth.principal.id);
    if (!result.ok) throw result.error;
    return { document: result.document };
  });
}

export async function PATCH(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.erpWrite);
    c.auth = auth;

    const raw = req.nextUrl.searchParams.get("id");
    if (!raw) throw KernelError.invalidInput("Paramètre 'id' requis.");
    if (!UUID_RE.test(raw)) throw KernelError.invalidInput("Identifiant de document invalide.");

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const patch = mustParse(DocumentUpdateInputSchema, body);

    // Même fail-closed : un taux soumis hors pack (lignes ou remises) est refusé avant écriture.
    await assertTaxRatesInPack(auth.tenant.id, submittedTaxBps(patch.lines, patch.allowances));

    const result = await updateDocument(auth.tenant.id, raw, patch);
    if (result.ok) return { document: result.document };
    if (result.reason === "not_found") throw KernelError.notFound("Document introuvable.");
    // Transition interdite, document non modifiable, garde d'état qui n'a rien écrit : trois
    // façons de ne pas modifier, toutes un CONFLIT d'état (409) — et le motif du dépôt est
    // rendu TEL QUEL, parce qu'il nomme l'état réel du document.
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
    if (!UUID_RE.test(raw)) throw KernelError.invalidInput("Identifiant de document invalide.");

    const result = await deleteDocument(auth.tenant.id, raw);
    if (result.deleted) return { deleted: raw };
    if (result.reason === "has_payments") {
      throw KernelError.conflict(
        `Ce document porte ${result.paymentCount} règlement${result.paymentCount > 1 ? "s" : ""} : une pièce comptable encaissée ne se supprime pas. Annulez-le, ou supprimez d'abord ses règlements.`,
        { reason: "has_payments", paymentCount: result.paymentCount },
      );
    }
    throw KernelError.notFound("Document introuvable.");
  });
}
