/**
 * Feature 011 (PHASE MOTEUR 05) — Memory / Second Brain : couche FIDÈLE.
 *
 * Abstraction « souvenir » au-dessus du RAG #22. Ce module **ne réimplémente
 * AUCUNE** capacité vectorielle : il **délègue** intégralement à #22 —
 * `ingestDocument` pour vectoriser/persister, `retrieve` pour le rappel
 * sémantique (isolation tenant **héritée** de `store.buildSearchQuery`, P042).
 * Il ajoute seulement la projection typée (kind/tags restaurés via le module pur).
 *
 * **N'exécute aucune mission, n'approuve rien, ne mute aucun état** (ADR-0001/2).
 * **Aucune SQL, aucun import de `@/lib/db` / `rag/store` / Drizzle** ici — la
 * fidélité consommatrice (SC-003) l'exige. Le `tenantId` vient du serveur.
 */
import { ingestDocument, type IngestDeps } from "@/lib/rag/ingest";
import { retrieve, type RetrieveDeps } from "@/lib/rag/retrieve";
import { KernelError } from "@/lib/kernel/errors";
import {
  deriveMemoryRef,
  encodeMemorySource,
  decodeMemorySource,
  normalizeMemoryContent,
  sanitizeTags,
  isMemoryKind,
  MEMORY_MAX_CONTENT_BYTES,
  type MemoryKind,
  type MemoryEntry,
  type MemoryRecall,
  type RememberResult,
} from "./memory";

function byteLength(s: string): number {
  return typeof Buffer !== "undefined" ? Buffer.byteLength(s, "utf8") : s.length;
}

/**
 * Mémorise un souvenir : encode sa sémantique dans le `source` RAG puis **délègue
 * à `ingestDocument` (#22)** pour la vectorisation + persistance tenant-scopée.
 * Idempotence : même contenu normalisé (+ kind/tags) → même `source` → même
 * `documentId` (#22 `stableDocumentId`) → aucune duplication.
 */
export async function rememberMemory(
  args: { tenantId: string; content: string; kind?: unknown; tags?: readonly string[] },
  deps: IngestDeps = {},
): Promise<RememberResult> {
  const { tenantId, content } = args;
  if (!tenantId) throw KernelError.invalidInput("Tenant requis.");
  if (typeof content !== "string") throw KernelError.invalidInput("Contenu attendu.");

  const norm = normalizeMemoryContent(content);
  if (!norm) throw KernelError.invalidInput("Contenu de mémoire vide.");
  if (byteLength(norm) > MEMORY_MAX_CONTENT_BYTES) {
    throw KernelError.invalidInput("Souvenir trop volumineux (limite mémoire).");
  }

  const kind: MemoryKind = args.kind === undefined || args.kind === null ? "note" : (args.kind as MemoryKind);
  if (!isMemoryKind(kind)) throw KernelError.invalidInput("Type de mémoire inconnu.");
  const tags = sanitizeTags(args.tags);

  const ref = deriveMemoryRef(content);
  const source = encodeMemorySource({ kind, ref, tags });

  // Délégation TOTALE à #22 : chunking + embeddings Ollama + persistance `rag_chunks`.
  const result = await ingestDocument({ tenantId, source, text: content }, deps);

  return {
    memoryId: result.documentId,
    ref,
    kind,
    tags,
    chunksPersisted: result.chunksPersisted,
    embeddingModel: result.embeddingModel,
    embeddingDimension: result.embeddingDimension,
  };
}

/**
 * Rappelle les souvenirs pertinents : **délègue à `retrieve` (#22)** (similarité
 * cosinus, filtre tenant en SQL, bornage top-k/budget), puis projette les hits en
 * `MemoryEntry` typée (kind/tags restaurés depuis `source`, fail-soft).
 */
export async function recallMemories(
  args: { tenantId: string; query: string; k?: number },
  deps: RetrieveDeps = {},
): Promise<MemoryRecall> {
  const { tenantId } = args;
  if (!tenantId) throw KernelError.invalidInput("Tenant requis.");

  const result = await retrieve({ tenantId, query: args.query, k: args.k }, deps);

  const entries: MemoryEntry[] = result.hits.map((h) => {
    const d = decodeMemorySource(h.source);
    return {
      ref: d.ref,
      kind: d.kind,
      tags: d.tags,
      text: h.text,
      score: h.score,
      documentId: h.documentId,
      chunkIndex: h.chunkIndex,
    };
  });

  return { entries, empty: result.empty };
}
