/**
 * Feature 022 / P057 — /api/mail/[id], la décision humaine sur UNE demande d'envoi.
 *
 *  PATCH → `{ "action": "approve" | "reject" }`                              (scope `mail:write`)
 *
 * TROIS ABSENCES QUI SONT DES DÉCISIONS :
 *   - **pas de `DELETE`** : rien n'efface une demande. Un refus reste lisible, un blocage reste
 *     daté avec son motif — c'est le récit de ce qui a été décidé, et un récit qu'on efface n'est
 *     plus un récit (FR-006) ;
 *   - **pas de `PUT`** : aucun champ de cette ligne n'est éditable. Le destinataire, l'objet et le
 *     corps ont été rendus par le serveur au moment de la composition ; les réécrire créerait un
 *     message que le devis n'a jamais produit ;
 *   - **pas de relance implicite** : décider n'envoie rien. L'expédition est un acte distinct
 *     (`POST …/dispatch`), parce qu'une décision qui enverrait toute seule rendrait l'écran menteur
 *     sur ce qui vient de se passer.
 *
 * LA DÉCISION EST CELLE DE LA SESSION : `decided_by` vient d'`auth`, jamais de la requête, et
 * l'horodatage vient de l'horloge du serveur — un client ne date pas son propre geste.
 *
 * UN MESSAGE D'UN AUTRE TENANT RÉPOND `404`, mot pour mot comme un identifiant absent (FR-012) :
 * distinguer « existe ailleurs » de « n'existe pas » serait une fuite d'existence.
 */
import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { decideMessage } from "@/lib/mail/repository";
import { MailDecisionSchema } from "@/lib/mail/mail-input";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.mailWrite);
    c.auth = auth;

    const { id } = await params;
    // L'identifiant est refusé AVANT toute requête : un UUID mal formé ne mérite pas un aller-retour
    // en base, et le contrat d'entrée ne dit rien de `params`.
    if (!UUID_RE.test(id)) throw KernelError.invalidInput("Identifiant de message invalide.");

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide : `action` est requis.");
    }
    const { action } = mustParse(MailDecisionSchema, raw);

    const result = await decideMessage({
      tenantId: auth.tenant.id,
      principalId: auth.principal.id,
      id,
      action,
      now: new Date(),
    });

    if (result.ok) return { message: result.message, action };
    // Le motif du dépôt est rendu TEL QUEL (FR-015) : il nomme l'état réel de la demande.
    if (result.code === "not_found") throw KernelError.notFound(result.reason);
    throw KernelError.conflict(result.reason, { code: result.code, action });
  });
}
