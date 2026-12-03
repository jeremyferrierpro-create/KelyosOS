import { NextRequest } from "next/server";
import { z } from "zod";

import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { SCOPE } from "@/lib/kernel/types";
import { getDevisErpStatus, syncDevisToErp } from "@/lib/atelier/devis-erp";

export const dynamic = "force-dynamic";

/**
 * /api/atelier/projects/[id]/devis-erp — specs/083 : devis CDC → ERP.
 *
 *  GET  → état lu des artefacts (quote présente ? liaison ? dernière erreur)
 *         — scope `atelier:read`.
 *  POST {} → synchronisation gouvernée : extraction DevisQuote (LLM borné
 *         si absente) puis POST /api/erp/documents sous session mintée —
 *         scopes/TVA/numérotation jugés par les routes cibles.
 *         Idempotent (quoteHash + GET de confirmation). Scope
 *         `atelier:write` + origine de confiance.
 */

const SyncSchema = z.object({}).strict();

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.atelierRead);
    c.auth = auth;

    const { id } = await params;
    const status = await getDevisErpStatus(id, {
      tenantId: auth.tenant.id,
      principalId: auth.principal.id,
    });
    return status;
  });
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.atelierWrite);
    c.auth = auth;

    let body: unknown = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }
    mustParse(SyncSchema, body);

    const { id } = await params;
    const result = await syncDevisToErp(id, {
      tenantId: auth.tenant.id,
      principalId: auth.principal.id,
    });
    return result;
  });
}
