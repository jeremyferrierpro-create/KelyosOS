/**
 * Feature 021 / P056 — /api/notifications, la route gouvernée du réveil borné.
 *
 *  GET  → liste persistée du principal, bornée, état DÉRIVÉ            (scope `notification:read`)
 *  POST → un scan du tenant, sur l'horizon demandé                      (scope `notification:write`)
 *
 * CE QUE CETTE ROUTE NE FAIT PAS, et c'est l'essentiel de son contrat :
 *   - **elle n'exécute rien** : aucun outil, aucune mission, aucune relance. Un scan LIT l'état déjà
 *     écrit par le noyau et en dérive des alertes (SC-002 — les compteurs noyau sont identiques
 *     avant et après, prouvé en vif par `scripts/verify-notifications-live.ts`) ;
 *   - **elle ne décide rien** : une approbation en attente reste en attente. Le texte d'une alerte
 *     propose une action à un humain, il ne la prend pas (FR-007, et la contrainte de gouvernance
 *     « la relance appartient à l'humain ») ;
 *   - **elle ne lit aucun domaine par faveur** : `notification:read` n'ouvre aucun domaine métier.
 *     La portée de domaine de CHAQUE source est vérifiée dans le dépôt, et une source fermée est
 *     rendue dans `skippedSources` — jamais passée sous silence (FR-010, SC-006).
 *
 * LE TENANT ET LE DESTINATAIRE VIENNENT DE LA SESSION. Un `tenantId` ou `principalId` envoyé par le
 * client n'atteint pas le dépôt : le contrat d'entrée ne contient pas ces clés (`notifications-input.ts`)
 * et la valeur persistée est celle de `auth` (FR-012, SC-005).
 *
 * LE SCAN EST UNE ÉCRITURE : il pose des lignes. `assertTrustedOrigin` est donc exigé, comme sur
 * `POST /api/erp/documents`. Le GET ne touche rien, et ne le demande pas.
 *
 * CORPS ABSENT ≠ CORPS INVALIDE : un `POST` sans corps est licite (horizon par défaut). Un `POST`
 * annoncé `application/json` dont le JSON ne se parse pas est un `400` — avaler ce dernier comme
 * « pas de corps » serait deviner l'intention d'un client au lieu de la lire.
 */
import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse, paramsToObject, PaginationSchema } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { todayIsoUtc } from "@/lib/erp/schedule";
import { listNotifications, scanTenant, DEFAULT_HORIZON_DAYS } from "@/lib/notifications/repository";
import { NotificationScanSchema } from "@/lib/notifications/notifications-input";

export const dynamic = "force-dynamic";

/**
 * GET /api/notifications?limit=N — les alertes VIVANTES du principal, dans CE tenant.
 * `truncated` et `unread` sont rendus avec la liste : un écran qui afficherait « 50 » sans dire
 * que la fenêtre est pleine mentrait sur ce qui reste (FR-012 du spec 018, même règle ici).
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.notificationRead);
    c.auth = auth;

    const { limit } = mustParse(PaginationSchema, paramsToObject(req.nextUrl.searchParams));
    const list = await listNotifications({
      tenantId: auth.tenant.id,
      principalId: auth.principal.id,
      limit,
    });
    return { ...list, limit, asOf: todayIsoUtc(), defaultHorizonDays: DEFAULT_HORIZON_DAYS };
  });
}

/**
 * POST /api/notifications — un scan borné. Le corps ne porte QUE `horizonDays`, et sa valeur est
 * jugée par `resolveHorizonDays` dans le dépôt : une valeur hors borne est un `400` typé, jamais
 * une réduction silencieuse (SC-007).
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.notificationWrite);
    c.auth = auth;

    const announcesJson = (req.headers.get("content-type") ?? "").includes("application/json");
    let raw: unknown = {};
    if (announcesJson) {
      try {
        raw = await req.json();
      } catch {
        throw KernelError.invalidInput("Corps JSON invalide.");
      }
    }
    const { horizonDays } = mustParse(NotificationScanSchema, raw);

    // L'horloge du SERVEUR est le seul « maintenant » du relevé : le client ne propose pas de date.
    return scanTenant({
      tenantId: auth.tenant.id,
      principalId: auth.principal.id,
      scopes: auth.principal.scopes,
      requestedHorizon: horizonDays,
      now: new Date(),
    });
  });
}
