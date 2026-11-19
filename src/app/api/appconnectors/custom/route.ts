/**
 * POST /api/appconnectors/custom — enregistrement d'un connecteur MCP
 * personnalisé par tenant (spec 059 phase 3).
 *
 * Session + `settings:write`. Validation stricte : https partout, http
 * uniquement sur loopback, pas d'identifiants embarqués, jeton sans espace.
 * Le payload est chiffré au repos ; la réponse ne rend que l'id publique —
 * jamais le jeton ni l'URL stockée en clair au-delà de l'accusé.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { mustParse } from "@/lib/kernel/contracts";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { saveCustomConnector } from "@/lib/appconnectors/custom";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  name: z.string().min(1).max(60),
  url: z.string().min(1).max(500),
  token: z.string().max(500).optional(),
});

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.settingsWrite);
    c.auth = auth;
    const body = mustParse(Body, await req.json().catch(() => null));
    try {
      const id = await saveCustomConnector(auth.tenant.id, body);
      return NextResponse.json({ ok: true, id }, { status: 201 });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "enregistrement impossible";
      return NextResponse.json({ ok: false, error: msg }, { status: 422 });
    }
  });
}
