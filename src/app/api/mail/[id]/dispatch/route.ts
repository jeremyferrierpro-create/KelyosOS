/**
 * Feature 022 / P057 — /api/mail/[id]/dispatch, demander l'expédition d'une demande APPROUVÉE.
 *
 *  POST → tente l'envoi et PERSISTE le verdict                     (scope `mail:write`)
 *
 * CE QUE CETTE ROUTE FAIT RÉELLEMENT, aujourd'hui : elle constate qu'aucun fournisseur n'est
 * configuré, PERSISTE `blocked` + `smtp_not_configured` (+1 tentative, aucun identifiant de
 * fournisseur), et le dit. C'est un fait mesuré, relisible, pas une simulation d'envoi : le mandat
 * (§11.2/§11.3) demande d'isoler la dépendance indisponible derrière un contrat et de nommer le
 * blocage — ce que ce chemin fait, et rien de plus.
 *
 * TROIS REFUS SANS ÉCRITURE, chacun dans son code :
 *   * `approval_required` / `approval_expired` / `rejected` / `already_blocked` → `409` : la machine
 *     à états interdit l'expédition ;
 *   * `not_found` → `404` (absent ou d'un autre tenant, même réponse) ;
 *   * `provider_unavailable` → `503` : la configuration SMTP est COMPLÈTE mais aucun `MailTransport`
 *     n'est branché, et la liste fermée des états ne porte pas `sent` — donc une expédition réussie
 *     ne pourrait pas être enregistrée honnêtement. La décision humaine n'est PAS consumée : le
 *     jour où un transport existe, la même demande pourra partir.
 *
 * AUCUN CORPS N'EST LU : il n'y a rien à proposer. Une adresse, un objet ou un corps glissés dans
 * la requête n'auraient aucun chemin vers une colonne — le contrat est l'absence de contrat.
 */
import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { dispatchMessage } from "@/lib/mail/repository";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.mailWrite);
    c.auth = auth;

    const { id } = await params;
    if (!UUID_RE.test(id)) throw KernelError.invalidInput("Identifiant de message invalide.");

    const result = await dispatchMessage({
      tenantId: auth.tenant.id,
      id,
      now: new Date(),
      // L'environnement est lu ICI, une fois, et passé au verdict PUR : aucune clé de configuration
      // n'est lue par le module de transport, et aucun secret ne sort du verdict.
      env: process.env,
    });

    if (result.ok) {
      return {
        message: result.message,
        outcome: result.outcome,
        errorCode: result.errorCode,
        missing: result.missing,
      };
    }
    if (result.code === "not_found") throw KernelError.notFound(result.reason);
    if (result.code === "provider_unavailable") {
      // `503` et non `409` : ce n'est pas l'état de la demande qui bloque, c'est le produit qui ne
      // sait pas encore envoyer. Confondre les deux ferait croire à un correctif côté données.
      throw KernelError.unavailable(result.reason);
    }
    throw KernelError.conflict(result.reason, { code: result.code });
  });
}
