import { NextRequest } from "next/server";
import { z } from "zod";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { SCOPE } from "@/lib/kernel/types";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { recallMemories } from "@/lib/memory/memory-service";
import { ragErrorToKernel } from "@/lib/rag/gateway";

export const dynamic = "force-dynamic";

/** Corps de rappel : requête + top-k borné (l'isolation tenant est portée en SQL #22). */
const RecallRequestSchema = z.object({
  query: z.string().trim().max(2000),
  k: z.coerce.number().int().min(1).max(50).optional(),
});

/**
 * POST /api/memory/recall — Feature 011 (PHASE MOTEUR 05), rappel sémantique.
 *
 * Recherche les souvenirs pertinents en **déléguant à `retrieve` (#22)** (similarité
 * cosinus, filtre tenant **porté dans la SQL** — FR-005 héritée) puis projette les
 * hits en entrées de mémoire typées (`kind`/`tags` restaurés depuis `source`).
 * Gouvernance : `resolveAuth` fail-closed + scope de **lecture** (`missionRead`).
 * Le `tenantId` vient exclusivement du contexte serveur. Sortie **assainie** et
 * bornée ; état « sans résultat » rendu honnêtement (aucun souvenir inventé).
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
    const { query, k } = mustParse(RecallRequestSchema, body);

    try {
      const result = await recallMemories({ tenantId: auth.tenant.id, query, k });
      // Sortie assainie : ni tenantId, ni embedding ; texte borné, score arrondi.
      return {
        empty: result.empty,
        entries: result.entries.map((e) => ({
          ref: e.ref,
          kind: e.kind,
          tags: e.tags,
          documentId: e.documentId,
          chunkIndex: e.chunkIndex,
          score: Number(e.score.toFixed(4)),
          text: e.text.slice(0, 400),
        })),
      };
    } catch (err) {
      throw ragErrorToKernel(err);
    }
  });
}
