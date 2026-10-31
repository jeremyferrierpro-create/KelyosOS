/**
 * Feature 021 / P056 — /api/notifications/[id], les deux gestes humains sur UNE alerte.
 *
 *  PATCH → `{ "action": "read" | "dismiss" }`                            (scope `notification:write`)
 *
 * POURQUOI UN VERBE DÉDIÉ, MESURÉ : le spec exige que `read`/`dismiss` survivent à une relecture
 * (SC-004) et qu'une alerte lue ne reparaît pas (FR-009). Sans cette route, ces deux exigences
 * n'étaient atteignables que par un script — et une exigence que l'écran ne peut pas atteindre n'est
 * pas implémentée. Le dépôt rend déjà les deux gestes (`markNotificationRead`, `dismissNotification`) ;
 * ce fichier ne fait que les exposer sous garde.
 *
 * TROIS ABSENCES QUI SONT DES DÉCISIONS :
 *   - **pas de `DELETE`** : ce feature n'efface rien. Une alerte lue reste, une alerte écartée reste
 *     datée, une alerte éteinte reste relisible (FR-009) ;
 *   - **pas de `PUT`** : rien dans cette ligne n'est éditable par un client. Le titre, le corps, la
 *     sévérité et `as_of` viennent du relevé du serveur ; un client qui les enverrait les verrait
 *     strippés par le contrat, et le verbe qui pourrait les écrire n'existe pas ;
 *   - **pas de relance implicite** : marquer lu n'approuve aucune demande d'outil et ne remet aucune
 *     mission en marche. Le geste porte sur l'ALERTE, jamais sur l'objet.
 *
 * LE CHEMIN EST CELUI DE LA SESSION : `tenantId` et `principalId` du dépôt viennent d'`auth`, jamais
 * de la requête. Une alerte d'un autre tenant répond `404`, mot pour mot comme une absence (FR-012).
 */
import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { dismissNotification, markNotificationRead } from "@/lib/notifications/repository";
import { NotificationGestureSchema } from "@/lib/notifications/notifications-input";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.notificationWrite);
    c.auth = auth;

    const { id } = await params;
    if (!UUID_RE.test(id)) throw KernelError.invalidInput("Identifiant de notification invalide.");

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const { action } = mustParse(NotificationGestureSchema, raw);

    // L'horodatage du geste vient du SERVEUR : un client ne peut pas dater sa propre lecture.
    const now = new Date();
    const result =
      action === "read"
        ? await markNotificationRead({ tenantId: auth.tenant.id, principalId: auth.principal.id, id, now })
        : await dismissNotification({ tenantId: auth.tenant.id, principalId: auth.principal.id, id, now });

    if (result.ok) return { notification: result.notification, action };
    // Le MOTIF du dépôt est rendu TEL QUEL : il nomme l'état réel de l'alerte et, pour une
    // transition interdite, la contrainte que la base applique — le reformuler serait perdre
    // l'information qui permet à l'opérateur de comprendre le refus (FR-008, FR-016).
    if (result.code === "not_found") throw KernelError.notFound(result.reason);
    throw KernelError.conflict(result.reason, { code: result.code, action });
  });
}
