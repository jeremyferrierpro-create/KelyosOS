import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse, paramsToObject, PaginationSchema } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { ContactCreateInputSchema, ContactUpdateInputSchema } from "@/lib/crm/crm-input";
import { isContactStatus } from "@/lib/crm/pipeline";
import {
  createContact,
  deleteContact,
  listContacts,
  updateContact,
} from "@/lib/crm/repository";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * /api/crm/contacts — contacts/prospects GOUVERNÉS (feature 016).
 *
 *  GET    → liste les contacts du TENANT de l'appelant         (scope `crm:read`)
 *  POST   → crée un contact dans ce tenant                     (scope `crm:write`)
 *  PATCH  → modifie nom, société, e-mail, téléphone, état…     (scope `crm:write`)
 *  DELETE → supprime un contact LIBRE d'affaires               (scope `crm:write`)
 *
 * Le tenant vient de la session et jamais du corps : `mustParse` supprime les clés
 * inconnues, donc un `tenantId` envoyé par le client n'existe nulle part en aval.
 *
 * DEUX REFUS QUI COMPTENT :
 *   - un contact qui porte encore des affaires, ou un devis / une facture (feature 018),
 *     répond **409** avec le compte réel. Le supprimer en cascade effacerait un historique
 *     commercial et une pièce comptable non demandés ;
 *   - un contact d'un autre tenant répond **404**, exactement comme un contact absent.
 *     Un tenant ne peut pas sonder les données d'un autre.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.crmRead);
    c.auth = auth;

    const query = paramsToObject(req.nextUrl.searchParams);
    const { limit } = mustParse(PaginationSchema, query);

    const rawStatus = query.status;
    if (rawStatus !== undefined && !isContactStatus(rawStatus)) {
      throw KernelError.invalidInput("État de contact inconnu.");
    }

    const contacts = await listContacts(auth.tenant.id, limit, rawStatus);
    // FR-014 : une liste tronquée est DITE. Le client et l'écran peuvent ainsi annoncer
    // que les totaux affichés ne couvrent que la portion servie.
    return { count: contacts.length, limit, truncated: contacts.length >= limit, contacts };
  });
}

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.crmWrite);
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const input = mustParse(ContactCreateInputSchema, body);

    const contact = await createContact(auth.tenant.id, input, auth.principal.id);
    return { contact };
  });
}

export async function PATCH(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.crmWrite);
    c.auth = auth;

    const raw = req.nextUrl.searchParams.get("id");
    if (!raw) throw KernelError.invalidInput("Paramètre 'id' requis.");
    if (!UUID_RE.test(raw)) throw KernelError.invalidInput("Identifiant de contact invalide.");

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const patch = mustParse(ContactUpdateInputSchema, body);

    const contact = await updateContact(auth.tenant.id, raw, patch);
    if (!contact) throw KernelError.notFound("Contact introuvable.");
    return { contact };
  });
}

export async function DELETE(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.crmWrite);
    c.auth = auth;

    const raw = req.nextUrl.searchParams.get("id");
    if (!raw) throw KernelError.invalidInput("Paramètre 'id' requis.");
    if (!UUID_RE.test(raw)) throw KernelError.invalidInput("Identifiant de contact invalide.");

    const result = await deleteContact(auth.tenant.id, raw);
    if (result.deleted) return { deleted: raw };
    if (result.reason === "has_deals") {
      throw KernelError.conflict(
        `Ce contact porte ${result.dealCount} affaire${result.dealCount > 1 ? "s" : ""} : archivez-le, ou supprimez d'abord ses affaires.`,
        { reason: "has_deals", dealCount: result.dealCount },
      );
    }
    if (result.reason === "has_documents") {
      // La FK composite `erp_documents_contact_fk` est en `RESTRICT` : sans ce refus LU, la
      // base rendrait `23503` et la route répondrait 404 — une cause mensongère.
      throw KernelError.conflict(
        `Ce contact porte ${result.documentCount} devis${result.documentCount > 1 ? "s" : ""} ou facture${result.documentCount > 1 ? "s" : ""} : un document comptable opposable ne se supprime pas avec son client. Archivez le contact.`,
        { reason: "has_documents", documentCount: result.documentCount },
      );
    }
    throw KernelError.notFound("Contact introuvable.");
  });
}
