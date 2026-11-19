import { NextRequest, NextResponse } from "next/server";

import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { getProjectRow } from "@/lib/atelier/store";
import { buildDeliverableZip } from "@/lib/atelier/deliver";

export const dynamic = "force-dynamic";

/**
 * GET /api/atelier/projects/[id]/deliver/zip — télécharge le livrable
 * ZIP (specs/069 T038) : `docs/*` + `README.md` racine + `code/*`.
 * Chaque corps est re-scanné anti-secret avant archivage ; un secret
 * détecté → 422, jamais de ZIP partiel. Scope `atelier:read`.
 */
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
    // Visibilité d'abord : 404 cross-tenant/absent, jamais un 409
    // « livrable vide » qui révélerait l'existence du projet.
    await getProjectRow(auth.tenant.id, auth.principal.id, id);
    const { zip, stats } = await buildDeliverableZip(id, {
      tenantId: auth.tenant.id,
      principalId: auth.principal.id,
    });

    return new NextResponse(new Uint8Array(zip), {
      status: 200,
      headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="atelier-${id.slice(0, 8)}.zip"`,
        "x-atelier-entries": String(stats.entries),
        "x-atelier-docs": String(stats.docs),
        "x-atelier-files": String(stats.files),
        "cache-control": "private, no-store",
      },
    });
  });
}
