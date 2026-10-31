import { NextRequest } from "next/server";
import { z } from "zod";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { SCOPE } from "@/lib/kernel/types";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { ingestDocument } from "@/lib/rag/ingest";
import { ragErrorToKernel } from "@/lib/rag/gateway";

export const dynamic = "force-dynamic";

/** Corps d'ingestion : provenance + texte brut du document (borné côté `ingest`). */
const IngestRequestSchema = z.object({
  source: z.string().trim().min(1, "Provenance requise.").max(300),
  text: z.string().min(1, "Texte requis."),
});

/**
 * POST /api/rag/documents — Feature 007 (PHASE MOTEUR 22), ingestion contrôlée.
 *
 * Vectorise (via le cerveau local Ollama de la Feature 006) et persiste un
 * document dans le magasin vectoriel **tenant-scopé**. Gouvernance : `resolveAuth`
 * fail-closed + scope d'écriture (`missionWrite`, `toolExecute`) — l'ingestion est
 * une écriture gouvernée consommant le cerveau local. Le `tenantId` vient
 * **uniquement** du contexte serveur (`auth.tenant.id`), jamais du client (FR-001).
 * Succès signalé seulement si vectorisation ET persistance ont réellement réussi ;
 * sinon refus typé, rien d'écrit (FR-012). N'exécute aucune mission (ADR-0001).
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
    const { source, text } = mustParse(IngestRequestSchema, body);

    try {
      const result = await ingestDocument({ tenantId: auth.tenant.id, source, text });
      // Sortie assainie : identifiants + compteurs ; aucun contenu brut, aucun secret.
      return {
        documentId: result.documentId,
        chunksPersisted: result.chunksPersisted,
        embeddingModel: result.embeddingModel,
        embeddingDimension: result.embeddingDimension,
      };
    } catch (err) {
      throw ragErrorToKernel(err);
    }
  });
}
