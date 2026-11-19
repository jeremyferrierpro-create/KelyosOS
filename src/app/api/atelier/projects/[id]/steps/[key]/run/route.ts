import { NextRequest } from "next/server";

import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { runStep } from "@/lib/atelier/pipeline";

export const dynamic = "force-dynamic";

/**
 * POST /api/atelier/projects/[id]/steps/[key]/run — lance une étape du
 * pipeline (specs/069 contrat). Transition atomique côté dépôt ; une étape
 * déjà `running`/`done` ou une précédente non terminée répond 409. Scope
 * `atelier:write` + garde d'origine (effet de bord LLM = écriture gouvernée).
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; key: string }> },
) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.atelierWrite);
    c.auth = auth;

    const { id, key } = await params;
    const result = await runStep(auth.tenant.id, auth.principal.id, id, key);
    return result;
  });
}
