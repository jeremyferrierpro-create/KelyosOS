/**
 * Feature 022 / P057 — /api/mail, la route gouvernée de la boîte d'envoi.
 *
 *  GET  → la file du tenant, bornée, état DÉRIVÉ, verdict de transport dit     (scope `mail:read`)
 *  POST → composer une demande depuis un DEVIS, en `approval_required`        (scope `mail:write`)
 *
 * CE QUE CETTE ROUTE NE FAIT PAS, et c'est son contrat :
 *   - **elle n'envoie rien** : aucune connexion, aucun fournisseur. Composer CRÉE une demande ; la
 *     décision est un autre geste (`PATCH /api/mail/[id]`), l'expédition un troisième
 *     (`POST /api/mail/[id]/dispatch`) ;
 *   - **elle n'accepte ni adresse, ni objet, ni corps** : le destinataire vient du CONTACT du devis,
 *     le texte de `message.ts`, et c'est le dépôt qui les résout. Une adresse libre transformerait
 *     le cockpit en relais ouvert (D4) ; un objet libre rouvrirait l'injection d'en-têtes par un
 *     champ que la base refuserait ensuite ;
 *   - **elle ne lit pas le devis « pour vérifier »** : c'est le dépôt qui le relit sous le tenant de
 *     la session, une seule fois, et qui en tire le message. Un `documentId` d'un autre tenant est
 *     un `404`, mot pour mot comme un identifiant inexistant (FR-012).
 *
 * LE TENANT ET LE PRINCIPAL VIENNENT DE LA SESSION : un `tenantId` ou `principalId` envoyé par le
 * client est strippé par le contrat d'entrée (`mail-input.ts`) et n'atteint jamais le dépôt.
 *
 * CORPS ABSENT ≠ CORPS INVALIDE : ici le corps est REQUIS (il porte `documentId`). Un `POST` sans
 * corps JSON est un `400` nommé, pas un devis choisi au hasard.
 */
import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse, paramsToObject, PaginationSchema } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { composeForDocument, listMessages } from "@/lib/mail/repository";
import { MailComposeSchema } from "@/lib/mail/mail-input";

export const dynamic = "force-dynamic";

/**
 * GET /api/mail?limit=N — la file du tenant, la plus récente d'abord.
 *
 * `transport` est rendu AVEC la liste : l'écran doit pouvoir dire « aucun fournisseur configuré »
 * sans le deviner, et sans qu'on lui transmette une seule valeur de configuration. La liste ne
 * filtre pas par principal : la file appartient au TENANT (un opérateur remplace l'autre), et
 * `decided_by` dit qui a décidé.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.mailRead);
    c.auth = auth;

    const { limit } = mustParse(PaginationSchema, paramsToObject(req.nextUrl.searchParams));
    const list = await listMessages({
      tenantId: auth.tenant.id,
      limit,
      // L'horloge du serveur est le seul « maintenant » : c'est elle qui dérive `expired`.
      now: new Date(),
      env: process.env,
    });
    return { ...list, limit };
  });
}

/**
 * POST /api/mail — `{ "documentId": "…", "windowMs": 3600000 }`.
 *
 * `windowMs` est optionnel et sa valeur est jugée par `resolveDecisionWindowMs` DANS le dépôt : un
 * flottant, une chaîne ou une valeur hors bornes est un `400` typé, jamais un rognage silencieux.
 *
 * Les refus du dépôt sont traduits en statuts par leur CODE, jamais par leur phrase :
 *   * `not_found` → `404` (devis absent ou d'un autre tenant) ;
 *   * les autres → `409` avec `{ code }` : le devis existe, mais l'état ou la donnée interdit ce
 *     geste (pas de destinataire, pas un devis, demande déjà décidée). Un `409` dit « ta demande
 *     est compréhensible, l'état ne la permet pas » — c'est exactement la situation.
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.mailWrite);
    c.auth = auth;

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide : `documentId` est requis.");
    }
    const { documentId, windowMs } = mustParse(MailComposeSchema, raw);

    const result = await composeForDocument({
      tenantId: auth.tenant.id,
      principalId: auth.principal.id,
      documentId,
      windowMs,
      now: new Date(),
    });

    if (result.ok) return { message: result.message, created: result.created };
    // Le MOTIF est rendu TEL QUEL (FR-015) : il nomme le contact à compléter ou l'état réel, et le
    // reformuler ferait perdre l'information qui permet d'agir.
    if (result.code === "not_found") throw KernelError.notFound(result.reason);
    throw KernelError.conflict(result.reason, { code: result.code });
  });
}
