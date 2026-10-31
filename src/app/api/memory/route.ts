import { NextRequest } from "next/server";
import { z } from "zod";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { SCOPE } from "@/lib/kernel/types";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { rememberMemory } from "@/lib/memory/memory-service";
import { ragErrorToKernel } from "@/lib/rag/gateway";

export const dynamic = "force-dynamic";

/** Corps d'enregistrement : contenu du souvenir + type/étiquettes optionnels (bornés). */
const RememberRequestSchema = z.object({
  content: z.string().min(1, "Contenu requis.").max(20_000, "Contenu trop long."),
  kind: z.enum(["note", "fact", "preference", "episode"]).optional(),
  tags: z.array(z.string().max(60)).max(16).optional(),
});

/**
 * POST /api/memory — Feature 011 (PHASE MOTEUR 05), enregistrement d'un souvenir.
 *
 * Mémorise un souvenir en **déléguant intégralement au RAG #22** (`ingestDocument`) :
 * vectorisation (cerveau local Ollama) + persistance `rag_chunks` **tenant-scopée**.
 * Gouvernance : `resolveAuth` fail-closed + scopes d'**écriture** (`missionWrite`,
 * `toolExecute`) — mémoriser est une écriture gouvernée. Le `tenantId` vient
 * **uniquement** du contexte serveur (`auth.tenant.id`), jamais du client (FR-005).
 * Succès signalé seulement si vectorisation ET persistance ont réellement réussi
 * (#22 FR-012). N'exécute aucune mission, n'approuve rien (ADR-0001/2).
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionWrite, SCOPE.toolExecute);
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON requis.");
    }
    const { content, kind, tags } = mustParse(RememberRequestSchema, body);

    try {
      const result = await rememberMemory({ tenantId: auth.tenant.id, content, kind, tags });
      // Sortie assainie : identité mémoire + compteurs ; aucun embedding, aucun tenantId.
      return {
        memoryId: result.memoryId,
        ref: result.ref,
        kind: result.kind,
        tags: result.tags,
        chunksPersisted: result.chunksPersisted,
        embeddingModel: result.embeddingModel,
        embeddingDimension: result.embeddingDimension,
      };
    } catch (err) {
      throw ragErrorToKernel(err);
    }
  });
}
