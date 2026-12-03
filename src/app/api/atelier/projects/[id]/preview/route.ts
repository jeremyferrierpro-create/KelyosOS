import { NextRequest } from "next/server";
import { z } from "zod";

import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { SCOPE } from "@/lib/kernel/types";
import { previewManager } from "@/lib/atelier/preview";

export const dynamic = "force-dynamic";

/**
 * /api/atelier/projects/[id]/preview — specs/082 : preview navigateur.
 *
 *  GET  → état RÉEL de la preview (processus + sonde HTTP) — scope
 *         `atelier:read`. Jamais d'état persisté : `stopped` si le
 *         serveur a redémarré.
 *  POST {action: start|stop|restart} → mutation gouvernée — scope
 *         `atelier:write` + origine de confiance. `start` répond
 *         immédiatement (installing/starting) ; le client poll GET.
 */

const ActionSchema = z.object({
  action: z.enum(["start", "stop", "restart"], { message: "Action attendue : start, stop ou restart." }),
}).strict();

function keyOf(auth: { tenant: { id: string }; principal: { id: string } }, projectId: string): string {
  return `${auth.tenant.id}:${auth.principal.id}:${projectId}`;
}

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
    return previewManager.status(keyOf(auth, id));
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

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      body = {};
    }
    const { action } = mustParse(ActionSchema, body);

    const { id } = await params;
    const k = keyOf(auth, id);
    const scope = { tenantId: auth.tenant.id, principalId: auth.principal.id };
    if (action === "stop") return previewManager.stop(k);
    if (action === "restart") return previewManager.restart(k, id, scope.tenantId, scope.principalId);
    return previewManager.start(k, id, scope.tenantId, scope.principalId);
  });
}
