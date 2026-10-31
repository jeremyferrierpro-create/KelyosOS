import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse, paramsToObject, PaginationSchema } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { DealCreateInputSchema, DealUpdateInputSchema } from "@/lib/crm/crm-input";
import { isDealStage } from "@/lib/crm/pipeline";
import { createDeal, deleteDeal, listDeals, updateDeal } from "@/lib/crm/repository";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * /api/crm/deals — affaires GOUVERNÉES (feature 016).
 *
 *  GET    → liste les affaires du TENANT (nom du contact joint)  (scope `crm:read`)
 *  POST   → crée une affaire sur un contact DU MÊME tenant       (scope `crm:write`)
 *  PATCH  → modifie une affaire, passage d'étape compris         (scope `crm:write`)
 *  DELETE → supprime une affaire de ce tenant                    (scope `crm:write`)
 *
 * Le passage d'étape n'est pas une simple écriture : la règle est décidée par
 * `canTransition` (`lib/crm/pipeline.ts`) sur la valeur LUE EN BASE. Un recul d'étape
 * ou une ressortie d'affaire gagnée répondent **409** avec un motif lisible — pas 400,
 * car la requête est bien formée : c'est l'ÉTAT qui s'y oppose.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.crmRead);
    c.auth = auth;

    const query = paramsToObject(req.nextUrl.searchParams);
    const { limit } = mustParse(PaginationSchema, query);

    const rawStage = query.stage;
    if (rawStage !== undefined && !isDealStage(rawStage)) {
      throw KernelError.invalidInput("Étape d'affaire inconnue.");
    }

    const deals = await listDeals(auth.tenant.id, limit, rawStage);
    // FR-014 : le tronçonnage est dit, pas caché derrière un simple `count`.
    return { count: deals.length, limit, truncated: deals.length >= limit, deals };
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
    const input = mustParse(DealCreateInputSchema, body);

    const deal = await createDeal(auth.tenant.id, input, auth.principal.id);
    return { deal };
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
    if (!UUID_RE.test(raw)) throw KernelError.invalidInput("Identifiant d'affaire invalide.");

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const patch = mustParse(DealUpdateInputSchema, body);

    const result = await updateDeal(auth.tenant.id, raw, patch);
    if (result.ok) return { deal: result.deal };
    if (result.reason === "illegal_transition") {
      throw KernelError.conflict(result.message, { reason: "illegal_transition" });
    }
    throw KernelError.notFound("Affaire introuvable.");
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
    if (!UUID_RE.test(raw)) throw KernelError.invalidInput("Identifiant d'affaire invalide.");

    const deleted = await deleteDeal(auth.tenant.id, raw);
    if (!deleted) throw KernelError.notFound("Affaire introuvable.");
    return { deleted: raw };
  });
}
