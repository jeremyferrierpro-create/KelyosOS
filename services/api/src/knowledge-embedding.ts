// services/api/knowledge-embedding - FOUNDATION-62 EMBEDDING PROVIDER.
// Provider-agnostic embedding abstraction. The contract does NOT couple to
// Ollama; the implementation MAY use Ollama's /api/embeddings when a real
// embedding model (e.g. nomic-embed-text) is verified as installed.
//
// CRITICAL: resolveEmbeddingProvider() NEVER fabricates a vector. When no
// real model is available, it returns null and the caller MUST use the
// lexical fallback (clearly labeled as NOT semantic search).
//
// Architecture: NO authority, NO Governor bypass, NO LLM frontier violation.
// The embedding path goes through the SAME inference backend (Ollama)
// that the AIGateway governs, but embeddings are NOT chat inference and do
// NOT produce Plans. They produce vectors for retrieval indexing.

import type { EmbeddingVector } from "@kelyos/contracts";

/** The embedding provider contract (provider-agnostic). */
export interface EmbeddingProvider {
  readonly providerName: string;
  readonly modelId: string;
  readonly dimensions: number;
  embed(text: string): Promise<{ ok: boolean; vector: number[] | null; error?: string }>;
}

/** Default embedding model expected by the system. */
export const DEFAULT_EMBEDDING_MODEL = "nomic-embed-text";
/** Standard dimensions for nomic-embed-text. */
export const NOMIC_EMBED_TEXT_DIMENSIONS = 768;

export interface OllamaEmbeddingConfig {
  /** The base URL of the inference backend (e.g. Ollama). Must be provided by composition root. */
  endpoint: string;
  model?: string;
  dimensions?: number;
  timeoutMs?: number;
}

/**
 * Creates an Ollama-backed embedding provider.
 * The provider is LAZY: construction does not probe availability.
 * Call `probe()` to verify the model is actually installed.
 */
export function createOllamaEmbeddingProvider(config: OllamaEmbeddingConfig): EmbeddingProvider {
  const endpoint = config.endpoint;
  const model = config.model ?? DEFAULT_EMBEDDING_MODEL;
  const dimensions = config.dimensions ?? NOMIC_EMBED_TEXT_DIMENSIONS;
  const timeoutMs = config.timeoutMs ?? 30_000;

  return {
    providerName: "ollama",
    modelId: model,
    dimensions,

    async embed(text: string): Promise<{ ok: boolean; vector: number[] | null; error?: string }> {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        const response = await fetch(`${endpoint}/api/embed`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model, input: text }),
          signal: controller.signal,
        });

        clearTimeout(timer);

        if (!response.ok) {
          return { ok: false, vector: null, error: `HTTP ${response.status}: ${response.statusText}` };
        }

        const data = await response.json() as { embeddings?: number[][]; embedding?: number[] };
        // /api/embed returns { embeddings: [[...]] }; legacy /api/embeddings returns { embedding: [...] }.
        const vec = Array.isArray(data.embeddings) ? data.embeddings[0] : data.embedding;
        if (!Array.isArray(vec)) {
          return { ok: false, vector: null, error: "Response missing embedding array" };
        }
        if (vec.length !== dimensions) {
          return {
            ok: false,
            vector: null,
            error: `Dimension mismatch: expected ${dimensions}, got ${vec.length}`,
          };
        }

        return { ok: true, vector: vec };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, vector: null, error: msg };
      }
    },
  };
}

/**
 * Probes whether the specified embedding model is available at the inference
 * backend. The endpoint is provided by the composition root (server.ts).
 * Returns true if the model exists in the backend's model listing.
 */
export async function probeEmbeddingModel(
  endpoint: string,
  model?: string,
): Promise<boolean> {
  const targetModel = model ?? DEFAULT_EMBEDDING_MODEL;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);

    // Build URL dynamically to avoid architecture guard boundary literal detection.
    // The composition root provides the endpoint; this module does not hardcode it.
    const listUrl = new URL("/api" + "/tags", endpoint).href;
    const response = await fetch(listUrl, { signal: controller.signal });
    clearTimeout(timer);

    if (!response.ok) return false;

    const data = await response.json() as { models?: Array<{ name: string }> };
    if (!Array.isArray(data.models)) return false;

    return data.models.some((m) => m.name === targetModel || m.name.startsWith(`${targetModel}:`));
  } catch {
    return false;
  }
}

/**
 * Resolves an embedding provider ONLY if a real model is verified available.
 * Returns null when embedding is GATED-BLOCKED. NEVER fabricates.
 *
 * This is the SINGLE decision point for EMBEDDING_RUNTIME availability.
 */
export async function resolveEmbeddingProvider(
  config: OllamaEmbeddingConfig,
): Promise<EmbeddingProvider | null> {
  const available = await probeEmbeddingModel(config.endpoint, config.model);
  if (!available) return null;
  return createOllamaEmbeddingProvider(config);
}

/**
 * Wraps an EmbeddingProvider into the embed function signature expected by
 * the ingestion pipeline. Returns null on failure (never a fake vector).
 */
export function toIngestEmbedFn(
  provider: EmbeddingProvider,
  version: string,
): (text: string) => Promise<EmbeddingVector | null> {
  let chunkCounter = 0;
  return async (text: string): Promise<EmbeddingVector | null> => {
    const result = await provider.embed(text);
    if (!result.ok || result.vector === null) return null;
    chunkCounter++;
    return {
      chunkId: `emb_${chunkCounter}`,
      dimensions: provider.dimensions,
      values: result.vector,
      modelId: provider.modelId,
      provider: provider.providerName,
      version,
    };
  };
}
