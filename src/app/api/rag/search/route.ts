import { NextRequest } from "next/server";
import { z } from "zod";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { SCOPE } from "@/lib/kernel/types";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { retrieve } from "@/lib/rag/retrieve";
import { ragErrorToKernel } from "@/lib/rag/gateway";

export const dynamic = "force-dynamic";

/** Corps de recherche : requête + top-k borné (l'isolation tenant est portée en SQL). */
const SearchRequestSchema = z.object({
  query: z.string().trim().max(2000),
  k: z.coerce.number().int().min(1).max(50).optional(),
});

/**
 * POST /api/rag/search — Feature 007 (PHASE MOTEUR 22), retrieval vectoriel réel.
 *
 * Recherche par similarité cosinus dans le magasin **tenant-scopé** : le `tenantId`
 * vient exclusivement du contexte serveur (`auth.tenant.id`), et le filtre de tenant
 * est porté DANS la requête SQL (FR-008) — un fragment d'un autre tenant ne peut être
 * exposé, même plus proche. Gouvernance : `resolveAuth` fail-closed + scope de
 * lecture (`missionRead`). Sortie assainie et bornée (top-k + budget) ; état « sans
 * résultat » rendu honnêtement (aucun contenu inventé).
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionRead);
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON requis.");
    }
    const { query, k } = mustParse(SearchRequestSchema, body);

    try {
      const result = await retrieve({ tenantId: auth.tenant.id, query, k });
      return {
        empty: result.empty,
        hits: result.hits.map((h) => ({
          source: h.source,
          documentId: h.documentId,
          chunkIndex: h.chunkIndex,
          score: Number(h.score.toFixed(4)),
          text: h.text.slice(0, 1200),
        })),
      };
    } catch (err) {
      throw ragErrorToKernel(err);
    }
  });
}
