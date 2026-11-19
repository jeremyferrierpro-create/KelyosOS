import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { SCOPE } from "@/lib/kernel/types";
import { sessionBearer } from "@/lib/kernel/cookies";
import { listAidfDocs } from "@/lib/aidf/docs";

export const dynamic = "force-dynamic";

/**
 * GET /api/aidf/docs — specs/065 phase 3 (FR-009) : inventaire borné des
 * documents de gouvernance `.aidf/docs/` enregistrés dans la config AIDF.
 * `aidf:read` requis — consultation seule, aucune écriture possible ici.
 */
export async function GET(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.aidfRead);
    c.auth = auth;
    return { documents: listAidfDocs() };
  });
}
