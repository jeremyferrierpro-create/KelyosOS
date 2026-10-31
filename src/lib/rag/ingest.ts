/**
 * Feature 007 (PHASE MOTEUR 22) — ingestion contrôlée d'un document.
 *
 * Chaîne : validation → chunking déterministe → embeddings via le **provider
 * Ollama réel de la Feature 006** → **validation de dimension par vecteur**
 * (FR-004) → persistance durable tenant-scopée (FR-005). Le `tenantId` vient du
 * contexte d'authentification serveur (FR-001), jamais du client.
 *
 * Garde d'honnêteté : **succès uniquement si** la vectorisation ET la persistance
 * ont réellement réussi (FR-012). Tout refus/échec est typé et n'écrit **rien**
 * sous une étiquette « succès ». Le `documentId` est **dérivé** de
 * (tenant, source) : la réingestion converge vers le même jeu de fragments
 * (idempotence, SC-006).
 */
import { createHash } from "node:crypto";
import { ragConfig, type RagConfig } from "./config";
import { chunk } from "./chunking";
import { RagError, type IngestResult } from "./types";
import { createOllamaProvider } from "@/lib/planner/providers/ollama";
import * as store from "./store";

/** Interface minimale d'embedding (le provider 006 la satisfait ; injectable en test). */
export interface Embedder {
  embed(texts: string[]): Promise<number[][]>;
}

/** Seam de persistance (le module `store` la satisfait ; injectable en test). */
export interface StoreLike {
  upsertChunks(rows: store.UpsertRow[]): Promise<void>;
  countDocumentChunks(tenantId: string, documentId: string): Promise<number>;
}

export interface IngestDeps {
  embedder?: Embedder;
  store?: StoreLike;
  config?: RagConfig;
}

/** documentId stable = f(tenant, source) → réingestion idempotente. */
export function stableDocumentId(tenantId: string, source: string): string {
  const h = createHash("sha256").update(`${tenantId}\u0000${source}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function byteLength(s: string): number {
  return typeof Buffer !== "undefined" ? Buffer.byteLength(s, "utf8") : s.length;
}

export async function ingestDocument(
  args: { tenantId: string; source: string; text: string },
  deps: IngestDeps = {},
): Promise<IngestResult> {
  const cfg = deps.config ?? ragConfig();
  const embedder = deps.embedder ?? createOllamaProvider();
  const st = deps.store ?? store;

  const { tenantId, source, text } = args;
  if (!tenantId) throw new RagError("invalid_input", "Tenant requis.");
  if (!source || typeof source !== "string") throw new RagError("invalid_input", "Provenance requise.");
  if (typeof text !== "string") throw new RagError("invalid_input", "Texte attendu.");
  if (byteLength(text) > cfg.maxDocBytes) throw new RagError("too_large", "Document au-dessus de la limite d'ingestion.");

  const chunks = chunk(text, { chunkTokens: cfg.chunkTokens, chunkOverlapPct: cfg.chunkOverlapPct });
  if (chunks.length === 0) throw new RagError("empty", "Contenu vide ou non exploitable.");

  let vectors: number[][];
  try {
    vectors = await embedder.embed(chunks.map((c) => c.text));
  } catch {
    // Provider injoignable/times out → échec typé, AUCUNE persistance (FR-012).
    throw new RagError("embedding_unavailable", "Cerveau local indisponible ; document non ingéré.");
  }

  if (!Array.isArray(vectors) || vectors.length !== chunks.length) {
    throw new RagError("embedding_unavailable", "Réponse d'embedding incohérente ; document non ingéré.");
  }
  // Validation de dimension PAR vecteur (FR-004) — une incohérence annule TOUT.
  for (const v of vectors) {
    if (!Array.isArray(v) || v.length !== cfg.embedDim) {
      throw new RagError("dimension_mismatch", "Dimension d'embedding incompatible avec la configuration ; rien n'a été écrit.");
    }
  }

  const documentId = stableDocumentId(tenantId, source);
  const rows: store.UpsertRow[] = chunks.map((c, i) => ({
    tenantId,
    documentId,
    source,
    chunkIndex: c.chunkIndex,
    text: c.text,
    embedding: vectors[i],
    embeddingModel: cfg.embedModel,
    embeddingDimension: cfg.embedDim,
  }));

  try {
    await st.upsertChunks(rows);
  } catch {
    throw new RagError("store_unavailable", "Écriture du magasin vectorielle impossible ; document non marqué ingéré.");
  }

  return {
    ok: true,
    documentId,
    chunksPersisted: rows.length,
    embeddingModel: cfg.embedModel,
    embeddingDimension: cfg.embedDim,
  };
}
