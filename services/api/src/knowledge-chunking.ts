// services/api/knowledge-chunking — FOUNDATION-62 DETERMINISTIC CHUNKING.
// Pure text segmentation with NO IO: no filesystem, no network, no DB, no LLM,
// no clock, no randomness. Deterministic: same input always produces the same
// ordered chunks with the same IDs.
//
// Strategy justified for KelyOS:
// - Chunk size: 512 characters (~130 tokens for mixed French/English text).
//   KelyOS work-flows involve medium-length documents (specs, notes, code);
//   512 chars balances retrieval granularity vs context coherence.
// - Overlap: 64 characters (12.5%). Small enough to avoid excessive duplication,
//   large enough to preserve cross-boundary sentence context.
// - Separation priority: paragraph (\n\n) > sentence (. ! ? \n) > hard split.
//   This keeps semantic units intact while accommodating unstructured text.
// - Max chunks: 200. Prevents unbounded ingestion of extremely large documents
//   and caps context budget injection.
//
// Architecture guard: this module creates NO authority, NO executor, NO store.
// It is a pure transformation: text → KnowledgeChunk[].

import type { KnowledgeChunk } from "@kelyos/contracts";
import { chunkIdFor, hashContent } from "@kelyos/contracts";

/** Default chunk size in characters. */
export const CHUNK_SIZE = 512;
/** Default overlap in characters. */
export const CHUNK_OVERLAP = 64;
/** Maximum chunks per document. */
export const MAX_CHUNKS_PER_DOCUMENT = 200;

export interface ChunkDocumentArgs {
  tenantId: string;
  documentId: string;
  sourceId: string;
  text: string;
  chunkSize?: number;
  overlap?: number;
  maxChunks?: number;
}

/**
 * Deterministic chunking: splits `text` into KnowledgeChunk[] using the
 * paragraph → sentence → hard-split strategy. Same inputs always produce
 * the same chunks with the same content-addressed IDs.
 */
export function chunkDocument(args: ChunkDocumentArgs): readonly KnowledgeChunk[] {
  const {
    tenantId,
    documentId,
    sourceId,
    text,
    chunkSize = CHUNK_SIZE,
    overlap = CHUNK_OVERLAP,
    maxChunks = MAX_CHUNKS_PER_DOCUMENT,
  } = args;

  if (!text || text.trim().length === 0) return [];

  const segments = splitText(text, chunkSize, overlap);
  const limited = segments.slice(0, maxChunks);

  return limited.map((content, index) => {
    const contentHash = computeChunkHash(content);
    const chunkId = chunkIdFor({ tenantId, documentId, chunkIndex: index, content });
    return Object.freeze({
      chunkId,
      documentId,
      sourceId,
      tenantId,
      chunkIndex: index,
      content,
      contentHash,
      tokenCount: estimateTokens(content),
      status: "ACTIVE" as const,
    });
  });
}

// -- Internal helpers ----------------------------------------------------------

/**
 * Splits text into overlapping segments honoring paragraph and sentence
 * boundaries when possible, falling back to hard character split.
 */
function splitText(text: string, size: number, overlap: number): string[] {
  const segments: string[] = [];
  let pos = 0;

  while (pos < text.length) {
    // Determine the ideal end for this chunk.
    let end = Math.min(pos + size, text.length);

    // Try to break at a paragraph boundary (within the latter 30% of chunk).
    if (end < text.length) {
      const searchStart = pos + Math.floor(size * 0.7);
      const paraIdx = text.lastIndexOf("\n\n", end);
      if (paraIdx > searchStart) {
        end = paraIdx + 2; // include the \n\n in the chunk
      } else {
        // Try sentence boundary.
        const sentenceEnd = findSentenceBoundary(text, searchStart, end);
        if (sentenceEnd > searchStart) {
          end = sentenceEnd;
        }
        // else: hard split at `end` (already set)
      }
    }

    const chunk = text.slice(pos, end).trim();
    if (chunk.length > 0) segments.push(chunk);

    // If we've consumed the entire text, stop.
    if (end >= text.length) break;

    // Advance: non-overlapping portion = actual chunk span minus overlap.
    // Ensure we always advance at least 1 character to prevent infinite loop.
    const chunkSpan = end - pos;
    const advance = Math.max(1, chunkSpan - overlap);
    pos = pos + advance;
  }

  return segments;
}

/** Finds the last sentence-ending punctuation before `end`, after `start`. */
function findSentenceBoundary(text: string, start: number, end: number): number {
  for (let i = end - 1; i >= start; i--) {
    const ch = text[i];
    if (ch === "." || ch === "!" || ch === "?" || ch === "\n") {
      return i + 1;
    }
  }
  return -1;
}

/** sha256 hex of chunk content via the ONE hash authority. */
function computeChunkHash(content: string): string {
  return hashContent(content);
}

/** Heuristic token estimation: ~4 chars per token for mixed text. */
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
