// services/api/object-knowledge-ingestion — FOUNDATION-65 OBJECT -> KNOWLEDGE.
// The thin orchestrator that lets a real Object Storage BINARY become Knowledge,
// WITHOUT rebuilding anything already proven:
//
//   ObjectStoragePort.get(bucket, key)   <- bytes (Object Storage; F65 port)
//        -> content hash (the ONE hashContent authority)
//        -> KnowledgeObjectRef metadata (F63 contract: objectRefIdFor/validate)
//   -> extractCanonicalText (F67 multi-format: TXT/Markdown reused from F65; real
//      PDF text-layer + real DOCX; scanned PDF -> UNSUPPORTED_WITHOUT_OCR)
//        -> ingestKnowledgeDocument (F62: normalize -> chunk -> embed -> persist)
//        -> store.putObject (F63: knowledge_objects METADATA only, never bytes)
//
// HARD CONSTRAINTS:
// - Reuses the EXISTING ingestion, chunking, embedding and store. It creates NO
//   second Knowledge pipeline, NO second embedding provider, NO second store.
// - The binary NEVER goes to PostgreSQL. Only KnowledgeObjectRef metadata is
//   persisted; the file stays in Object Storage (spec §4/§8/§11).
// - Document content is UNTRUSTED DATA. This module performs NO authority, NO
//   Governor call, NO Agent Runtime call, NO tool execution (spec §11/§21). The
//   "content != authority" defense stays architectural (validator + Governor),
//   exactly as F64 proved.
// - Idempotent & content-addressed: identity is the BYTE hash, never the file
//   name (spec §9). Same object key + different bytes -> distinct objectRefId /
//   record. Same bytes re-ingested -> DUPLICATE.
// - Fail-closed on every edge: missing object, empty, oversized, unsupported,
//   gated format, corrupt bytes, invalid ref, tenant missing. No fake fallback.

import type {
  KnowledgeObjectRef,
  KnowledgeSource,
  EmbeddingVector,
  KnowledgeChunk,
  KnowledgeRecord,
  KnowledgeSourceKind,
} from "@kelyos/contracts";
import { hashContent, objectRefIdFor, validateKnowledgeObjectRef } from "@kelyos/contracts";
import { ingestKnowledgeDocument, type IngestionResult } from "./knowledge-ingestion.js";
import type { KnowledgeStore } from "./knowledge-store.js";
import { extractCanonicalText } from "./document-extractors.js";
import type { ObjectStoragePort } from "./object-storage-port.js";

/** Terminal status of an object -> knowledge ingestion attempt. */
export const OBJECT_INGEST_STATUSES = [
  "INGESTED",
  "DUPLICATE",
  "EMBEDDING_BLOCKED",
  "OBJECT_NOT_FOUND",
  "NOT_KNOWLEDGE",
  "GATED_BLOCKED",
  "EMPTY_DOCUMENT",
  "TOO_LARGE",
  "CORRUPTED",
  "UNSUPPORTED_WITHOUT_OCR",
  "TENANT_MISSING",
  "OBJECT_REF_INVALID",
  "FAILED",
] as const;
export type ObjectIngestStatus = (typeof OBJECT_INGEST_STATUSES)[number];

export interface ObjectIngestionResult {
  ok: boolean;
  status: ObjectIngestStatus;
  objectRef?: KnowledgeObjectRef;
  document?: KnowledgeRecord;
  chunks?: readonly KnowledgeChunk[];
  /** The canonical extracted format, when extraction succeeded. */
  format?: string;
  error?: { code: string; message: string };
}

export interface ObjectIngestionArgs {
  tenantId: string;
  /** Logical knowledge source this object is the durable origin of. */
  sourceId: string;
  bucket: string;
  objectKey: string;
  version: string;
  /** Object Storage read boundary (injected; never constructed here). */
  objectStorage: ObjectStoragePort;
  /** Persistence port (memory or Pg). Reused unchanged from F62/F63. */
  store: KnowledgeStore;
  /** Optional real embed function (F63). Absent => honest EMBEDDING_BLOCKED. */
  embed?: (text: string) => Promise<EmbeddingVector | null>;
  /** Declared MIME. When absent, the transport-declared contentType is used. */
  mimeType?: string;
  sourceKind?: KnowledgeSourceKind;
  createdAt?: string;
}

/** sha256 over the RAW BYTES via the one hashContent authority (base64 feed is
 *  deterministic and independent of the file name). */
function hashBytes(bytes: Uint8Array): string {
  const b64 = Buffer.from(bytes).toString("base64");
  return hashContent(b64);
}

/**
 * Ingest one Object Storage object as Knowledge. Deterministic + idempotent.
 * Never touches authority/governance/execution.
 */
export async function ingestObjectAsKnowledge(
  args: ObjectIngestionArgs,
): Promise<ObjectIngestionResult> {
  const { tenantId, sourceId, bucket, objectKey, version, objectStorage, store, embed, createdAt } = args;

  if (!tenantId || !tenantId.trim()) {
    return { ok: false, status: "TENANT_MISSING", error: { code: "TENANT_MISSING", message: "tenantId is required" } };
  }
  if (!bucket || !bucket.trim() || !objectKey || !objectKey.trim()) {
    return { ok: false, status: "FAILED", error: { code: "OBJECT coordinates", message: "bucket and objectKey are required" } };
  }

  // 1) Read the object bytes (fail-closed when absent).
  const content = await objectStorage.get(bucket, objectKey);
  if (content === null) {
    return { ok: false, status: "OBJECT_NOT_FOUND", error: { code: "OBJECT_NOT_FOUND", message: `no object at ${bucket}/${objectKey}` } };
  }

  // 2) Content hash over the RAW BYTES (identity never derives from the name).
  const contentHash = hashBytes(content.bytes);

  // 3) Resolve the declared MIME (argument wins over transport hint).
  const mimeType = args.mimeType ?? content.contentType;
  if (!mimeType) {
    return { ok: false, status: "NOT_KNOWLEDGE", error: { code: "MIME_UNKNOWN", message: "no MIME declared; not knowledge-eligible" } };
  }

  // 4) Extract text via the F67 multi-format port (TXT/MD reused from F65; real
  //    PDF/DOCX; scanned PDF -> UNSUPPORTED_WITHOUT_OCR; unsupported -> NOT_KNOWLEDGE).
  const extracted = await extractCanonicalText({ bytes: content.bytes, mimeType });
  if (!extracted.ok) {
    const code = extracted.error?.code ?? "EXTRACTION_FAILED";
    let status: ObjectIngestStatus;
    switch (extracted.status) {
      case "UNSUPPORTED_FORMAT":
        status = "NOT_KNOWLEDGE";
        break;
      case "GATED_BLOCKED":
        status = "GATED_BLOCKED";
        break;
      case "EMPTY_DOCUMENT":
        status = "EMPTY_DOCUMENT";
        break;
      case "TOO_LARGE":
        status = "TOO_LARGE";
        break;
      case "CORRUPTED":
        status = "CORRUPTED";
        break;
      case "UNSUPPORTED_WITHOUT_OCR":
        status = "UNSUPPORTED_WITHOUT_OCR";
        break;
      default:
        status = "FAILED";
    }
    return { ok: false, status, error: extracted.error ?? { code, message: "extraction failed" } };
  }

  // 5) Build + validate the Object Storage metadata reference (F63 contract).
  const objectRef: KnowledgeObjectRef = Object.freeze({
    objectRefId: objectRefIdFor({ tenantId, bucket, objectKey, contentHash }),
    tenantId,
    sourceId,
    bucket,
    objectKey,
    contentHash,
    mimeType,
    sizeBytes: content.sizeBytes,
    version,
    status: "ACTIVE" as const,
    ...(createdAt ? { createdAt } : {}),
  });
  const refValid = validateKnowledgeObjectRef(objectRef);
  if (!refValid.ok) {
    return { ok: false, status: "OBJECT_REF_INVALID", error: { code: "OBJECT_REF_INVALID", message: refValid.errors.join("; ") } };
  }

  // 6) Reuse the EXISTING F62/F63 ingestion (chunk -> embed -> persist). No second pipeline.
  const source: KnowledgeSource = {
    sourceId,
    tenantId,
    kind: args.sourceKind ?? "DOCUMENT",
    version,
    status: "ACTIVE",
    ...(createdAt ? { createdAt } : {}),
  };
  const ingest: IngestionResult = await ingestKnowledgeDocument({
    tenantId,
    source,
    text: extracted.text as string,
    version,
    store,
    ...(embed ? { embed } : {}),
    ...(createdAt ? { createdAt } : {}),
  });

  if (!ingest.ok) {
    return { ok: false, status: "FAILED", error: ingest.error ?? { code: "INGESTION_FAILED", message: "ingestion failed" } };
  }

  // 7) Persist Object Storage METADATA only (bytes never enter PostgreSQL).
  await store.putObject?.(objectRef);

  return {
    ok: true,
    status: ingest.status as ObjectIngestStatus,
    objectRef,
    document: ingest.document,
    chunks: ingest.chunks,
    format: extracted.format,
  };
}
