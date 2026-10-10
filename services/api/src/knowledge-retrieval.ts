// services/api/knowledge-retrieval - FOUNDATION-62 RETRIEVAL ENGINE.
// Tenant-safe, bounded retrieval with provenance. NOT a truth authority:
// results are "candidate evidence", not "confirmed correct".
//
// Architecture constraints:
// - Retrieval NEVER executes a tool, NEVER modifies a run, NEVER bypasses
//   the Governor. It produces RetrievalResult[] for context enrichment.
// - Tenant enforced: only chunks matching query.tenantId are considered.
//   Cross-tenant retrieval is IMPOSSIBLE by construction.
// - Diversity: dedup by contentHash; max 3 chunks per document.
// - Context budget: total characters in returned chunks capped (default 4000).
// - When embedding is available: cosine similarity on stored vectors.
// - When embedding is NOT available: lexical token-overlap fallback
//   (NOT presented as semantic search).
// - The LLM never queries this directly. Results feed CognitiveContext only.

import type {
  RetrievalQuery,
  RetrievalResult,
} from "@kelyos/contracts";
import { validateRetrievalQuery } from "@kelyos/contracts";
import type { KnowledgeStore } from "./knowledge-store.js";

/** Default context budget: maximum characters of retrieved content. */
export const DEFAULT_CONTEXT_BUDGET_CHARS = 4000;
/** Maximum chunks from the same document in one retrieval. */
export const MAX_CHUNKS_PER_DOCUMENT = 3;

export interface RetrievalEngine {
  retrieve(query: RetrievalQuery): Promise<RetrievalResult[]>;
}

export interface RetrievalEngineArgs {
  store: KnowledgeStore;
  /** Optional embedding function for the query. Returns null when unavailable. */
  embedQuery?: (text: string) => Promise<number[] | null>;
  /** Total character budget for returned chunks. */
  contextBudgetChars?: number;
}

/**
 * Creates a retrieval engine over the given store.
 * Deterministic, tenant-safe, budget-bounded.
 */
export function createRetrievalEngine(args: RetrievalEngineArgs): RetrievalEngine {
  const { store, embedQuery, contextBudgetChars = DEFAULT_CONTEXT_BUDGET_CHARS } = args;

  return {
    async retrieve(query: RetrievalQuery): Promise<RetrievalResult[]> {
      // Validate query contract.
      const valid = validateRetrievalQuery(query);
      if (!valid.ok) {
        return []; // Fail closed: invalid query returns nothing, never throws across boundary.
      }

      // Semantic path: embed the query AND the store can do vector search.
      // This is REAL cosine retrieval (in-memory over stored embeddings, or
      // pgvector when the durable store is wired). Never a fake vector.
      if (embedQuery && typeof store.searchByVector === "function") {
        const queryVector = await embedQuery(query.query);
        if (queryVector !== null) {
          const vecResults = await store.searchByVector(queryVector, query.tenantId, query.topK * 3);
          if (vecResults.length > 0) {
            return applyFiltersAndBudget(vecResults, query, contextBudgetChars);
          }
          // No vector hits (e.g. nothing embedded yet): fall through to lexical.
        }
      }

      // Lexical fallback (deterministic, honest, NOT semantic).
      return lexicalSearch(store, query, contextBudgetChars);
    },
  };
}

// -- Internal search strategies ------------------------------------------------

async function lexicalSearch(
  store: KnowledgeStore,
  query: RetrievalQuery,
  budget: number,
): Promise<RetrievalResult[]> {
  const results = await store.searchByTokenOverlap(query.query, query.tenantId, query.topK * 3);
  return applyFiltersAndBudget(results, query, budget);
}

function applyFiltersAndBudget(
  results: RetrievalResult[],
  query: RetrievalQuery,
  budget: number,
): RetrievalResult[] {
  const seen: Set<string> = new Set(); // contentHash dedup
  const docCount: Map<string, number> = new Map(); // chunks per document
  const filtered: RetrievalResult[] = [];
  let totalChars = 0;

  for (const r of results) {
    // Minimum score filter.
    if (query.minScore !== undefined && r.score < query.minScore) continue;

    // Optional source/document filters.
    if (query.filters?.sourceId && r.chunk.sourceId !== query.filters.sourceId) continue;
    if (query.filters?.documentId && r.chunk.documentId !== query.filters.documentId) continue;

    // Content hash dedup.
    if (seen.has(r.chunk.contentHash)) continue;

    // Diversity: max chunks per document.
    const docKey = r.chunk.documentId;
    const count = docCount.get(docKey) ?? 0;
    if (count >= MAX_CHUNKS_PER_DOCUMENT) continue;

    // Context budget.
    if (totalChars + r.chunk.content.length > budget) break;

    seen.add(r.chunk.contentHash);
    docCount.set(docKey, count + 1);
    totalChars += r.chunk.content.length;
    filtered.push(r);

    if (filtered.length >= query.topK) break;
  }

  return filtered;
}
