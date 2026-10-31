import { NextRequest } from "next/server";
import { z } from "zod";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { SCOPE } from "@/lib/kernel/types";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { resolveContext } from "@/lib/context/context-service";
import { CONTEXT_ORIGINS } from "@/lib/context/context";
import { ragErrorToKernel } from "@/lib/rag/gateway";

export const dynamic = "force-dynamic";

/**
 * Corps de résolution de contexte. Borné (FR-007) ; le `tenantId` n'est JAMAIS
 * accepté du client (il vient exclusivement du serveur). `budgetTokens` dans les
 * bornes #22 (100..8000), `maxItems` top-k borné (1..50), `include` sous-ensemble
 * d'origines fermé (document|memory).
 */
const ContextRequestSchema = z.object({
  query: z.string().trim().max(2000),
  budgetTokens: z.coerce.number().int().min(100).max(8000).optional(),
  maxItems: z.coerce.number().int().min(1).max(50).optional(),
  include: z.array(z.enum(CONTEXT_ORIGINS)).max(2).optional(),
});

/**
 * POST /api/cognitive/context — Feature 012 (PHASE MOTEUR 06), assemblage de contexte.
 *
 * Résout un **contexte unifié** pour une requête en **déléguant** à `retrieve` (#22)
 * et `recallMemories` (#05) via `resolveContext` (couche fidèle — aucune SQL/LLM
 * directe, aucune capacité vectorielle réimplémentée). Gouvernance : `resolveAuth`
 * fail-closed + scope de **lecture** (`missionRead`) — le plus petit privilège.
 * Le `tenantId` vient exclusivement du contexte serveur (FR-006 héritée de #22).
 * Sortie **assainie** et bornée : fragments tracés (origine/documentId/chunkIndex/
 * score arrondi, texte tronqué) + `contextBlock` subordonné ; **ni tenantId, ni
 * embedding**. État « sans contexte » rendu honnêtement (rien d'inventé, FR-012).
 * **N'exécute/n'approuve/ne mute rien** (ADR-0001/0002).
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
    const { query, budgetTokens, maxItems, include } = mustParse(ContextRequestSchema, body);

    try {
      const rc = await resolveContext({
        tenantId: auth.tenant.id,
        query,
        budgetTokens,
        maxItems,
        include,
      });
      // Sortie assainie : origine + traçabilité + score arrondi + texte borné ; jamais
      // le tenant, jamais un vecteur. Le bloc subordonné garde le cadre #22.
      return {
        empty: rc.empty,
        truncated: rc.truncated,
        usedTokens: rc.usedTokens,
        fragments: rc.fragments.map((f) => ({
          origin: f.origin,
          kind: f.kind,
          tags: f.tags,
          documentId: f.documentId,
          chunkIndex: f.chunkIndex,
          score: Number(f.score.toFixed(4)),
          text: f.text.slice(0, 400),
        })),
        contextBlock: rc.contextBlock,
      };
    } catch (err) {
      throw ragErrorToKernel(err);
    }
  });
}
