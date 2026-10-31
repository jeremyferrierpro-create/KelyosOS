/**
 * Feature 012 (PHASE MOTEUR 06) — Context Engine : couche FIDÈLE.
 *
 * Assembles un **contexte résolu** pour une requête et un tenant **en réappelant** :
 *   - `retrieve` (#22) pour la **connaissance documentaire**, et
 *   - `recallMemories` (#05) pour les **souvenirs typés**.
 * Ce module **ne réimplémente AUCUNE** capacité vectorielle : pas de chunking, pas
 * d'embedding, pas de requête vectorielle, pas de filtre tenant, **pas de recalcul
 * de similarité**. Il **ne touche aucune SQL** et **n'importe ni `@/lib/db` ni
 * `rag/store` ni Drizzle** (fidélité consommatrice SC-003). **N'exécute aucune
 * mission, n'approuve rien, ne mute aucun état** (ADR-0001/2). Le `tenantId` vient
 * du serveur.
 *
 * **Recouvrement & dédup** : un souvenir vit dans `rag_chunks` (#22) → il remonte
 * AUSSI par `retrieve`. `recallMemories` projette CHAQUE hit #22 en `MemoryEntry`
 * (fail-soft : un document usuel → `ref:""`, `kind:"note"`). Pour ne **pas**
 * déqualifier un document en « mémoire », on ne retient de la projection mémoire
 * que les **vrais souvenirs** (`ref` non vide) ; l'assembleur pur **dédupplique**
 * ensuite par `documentId:chunkIndex` en **privilégiant** la projection mémoire.
 */
import { retrieve, type RetrieveDeps } from "@/lib/rag/retrieve";
import { recallMemories } from "@/lib/memory/memory-service";
import { KernelError } from "@/lib/kernel/errors";
import {
  assembleContext,
  fromMemoryEntry,
  fromRetrievalHit,
  type ContextFragment,
  type ContextOrigin,
  type ResolvedContext,
} from "./context";

export interface ResolveContextArgs {
  tenantId: string;
  query: string;
  budgetTokens?: number;
  maxItems?: number;
  include?: ContextOrigin[];
}

/** Seam de test : les deps #22 (`retrieve`/`recallMemories` les transpercent) — offline sans Neon. */
export type ContextDeps = RetrieveDeps;

const EMPTY_CONTEXT: ResolvedContext = {
  fragments: [],
  contextBlock: "",
  usedTokens: 0,
  truncated: false,
  empty: true,
};

/**
 * Résout un contexte unifié pour `{tenantId, query}`. Requête vide → contexte vide
 * **honnête** (aucun appel d'embedding, rien d'inventé). Sinon délègue à #22 + #05
 * puis assemble (dédup/classement/fenêtrage/rendu subordonné).
 */
export async function resolveContext(
  args: ResolveContextArgs,
  deps: ContextDeps = {},
): Promise<ResolvedContext> {
  const { tenantId, query } = args;
  if (!tenantId) throw KernelError.invalidInput("Tenant requis.");
  if (typeof query !== "string") throw KernelError.invalidInput("Requête attendue.");
  if (!query.trim()) return EMPTY_CONTEXT; // aucune fabrication, aucun appel

  const k = args.maxItems;

  // Délégation TOTALE aux surfaces réelles : #22 (connaissance) et #05 (souvenirs).
  const [ragOut, memOut] = await Promise.all([
    retrieve({ tenantId, query, k }, deps),
    recallMemories({ tenantId, query, k }, deps),
  ]);

  const docs: ContextFragment[] = ragOut.hits.map(fromRetrievalHit);
  // On ne retient de la projection mémoire que les VRAIS souvenirs (ref non vide) : un
  // document usuel rappelé par #05 porte `ref:""` (fail-soft) et n'EST pas un souvenir.
  const memories: ContextFragment[] = memOut.entries
    .filter((e) => e.ref && e.ref.length > 0)
    .map(fromMemoryEntry);

  return assembleContext(docs, memories, {
    budgetTokens: args.budgetTokens,
    maxItems: k,
    include: args.include,
  });
}
