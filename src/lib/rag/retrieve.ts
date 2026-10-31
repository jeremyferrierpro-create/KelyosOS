/**
 * Feature 007 (PHASE MOTEUR 22) — retrieval par similarité vectorielle réelle.
 *
 * Isolation tenant **portée dans la requête** (garantie par `store.buildSearchQuery`,
 * testée) : `retrieve` ne filtre jamais après coup et ne peut donc exposer un
 * fragment d'un autre tenant, **même si** sa similarité est supérieure (FR-008).
 * Refus explicite d'incompatibilité modèle/dimension (FR-009), état « sans
 * résultat » honnête (aucun contexte inventé), échec typé en cas d'indisponibilité
 * (FR-012). Le volume de contexte retourné est **borné** (top-k + budget tokens).
 */
import { ragConfig, approxTokens, type RagConfig } from "./config";
import { RagError, type RetrievalHit, type RetrievalResult } from "./types";
import { createOllamaProvider, type OllamaProvider } from "@/lib/planner/providers/ollama";
import * as store from "./store";

export interface RetrieveStoreLike {
  searchSimilar(args: { tenantId: string; embeddingModel: string; embeddingDimension: number; vector: number[]; k: number }): Promise<store.RetrievalHitRow[]>;
  tenantEmbeddingSignature(tenantId: string): Promise<{ embeddingModel: string; embeddingDimension: number } | null>;
}

export interface RetrieveDeps {
  embedder?: OllamaProvider;
  store?: RetrieveStoreLike;
  config?: RagConfig;
}

export async function retrieve(
  args: { tenantId: string; query: string; k?: number },
  deps: RetrieveDeps = {},
): Promise<RetrievalResult> {
  const cfg = deps.config ?? ragConfig();
  const embedder = deps.embedder ?? createOllamaProvider();
  const st = deps.store ?? store;

  const { tenantId, query } = args;
  if (!tenantId) throw new RagError("invalid_input", "Tenant requis.");

  // Requête vide/hors sujet : retour typé « sans résultat », aucune fabrication, aucun appel.
  if (!query || !query.trim()) return { hits: [], empty: true };

  let qvecs: number[][];
  try {
    qvecs = await embedder.embed([query]);
  } catch {
    throw new RagError("embedding_unavailable", "Cerveau local indisponible ; recherche impossible.");
  }
  const qvec = qvecs?.[0];
  if (!Array.isArray(qvec) || qvec.length !== cfg.embedDim) {
    throw new RagError("dimension_mismatch", "Dimension d'embedding de la requête incompatible.");
  }

  // Détection d'incompatibilité avec les fragments déjà persistés (FR-009) :
  // un changement de modèle/dimension est REFUSÉ explicitement, jamais mélangé.
  let sig: { embeddingModel: string; embeddingDimension: number } | null;
  try {
    sig = await st.tenantEmbeddingSignature(tenantId);
  } catch {
    throw new RagError("store_unavailable", "Magasin vectoriel indisponible.");
  }
  if (sig && (sig.embeddingModel !== cfg.embedModel || sig.embeddingDimension !== cfg.embedDim)) {
    throw new RagError("model_incompatible", "Modèle/dimension d'embedding incompatibles avec le corpus persisté ; réindexation explicite requise.");
  }

  let rows: store.RetrievalHitRow[];
  try {
    rows = await st.searchSimilar({
      tenantId,
      embeddingModel: cfg.embedModel,
      embeddingDimension: cfg.embedDim,
      vector: qvec,
      k: args.k ?? cfg.topK,
    });
  } catch {
    throw new RagError("store_unavailable", "Requête de recherche impossible.");
  }

  // Bornage du volume de contexte (top-k déjà appliqué en SQL + budget tokens).
  const hits: RetrievalHit[] = [];
  let used = 0;
  for (const r of rows) {
    const cost = approxTokens(r.text);
    if (hits.length > 0 && used + cost > cfg.contextBudgetTokens) break;
    hits.push({ source: r.source, documentId: r.documentId, chunkIndex: r.chunkIndex, text: r.text, score: r.score });
    used += cost;
  }

  return { hits, empty: hits.length === 0 };
}
