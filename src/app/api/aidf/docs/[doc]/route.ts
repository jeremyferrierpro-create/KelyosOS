import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { SCOPE } from "@/lib/kernel/types";
import { sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { isAidfDocName, readAidfDoc } from "@/lib/aidf/docs";

export const dynamic = "force-dynamic";

/**
 * GET /api/aidf/docs/:doc — contenu borné (≤ 256 Kio) d'un document de
 * gouvernance. `aidf:read` requis. Nom strictement validé contre les
 * documents enregistrés dans `.aidf/config.json` — pas de traversal.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ doc: string }> },
) {
  return runGuarded(baseContext(req), async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.aidfRead);
    c.auth = auth;
    const { doc } = await params;
    if (!isAidfDocName(doc)) throw KernelError.notFound("Document AIDF inconnu.");
    const content = readAidfDoc(doc);
    if (!content) throw KernelError.notFound("Document AIDF illisible ou absent.");
    return { document: content };
  });
}
