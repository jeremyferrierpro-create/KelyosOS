// services/api/object-storage-port — FOUNDATION-65 OBJECT STORAGE PORT.
// A narrow READ boundary between private Object Storage and the knowledge plane:
// "give me the bytes for bucket/objectKey, or nothing". It defines the SHAPE of
// an object source so the document -> knowledge pipeline can be proven WITHOUT
// the binary ever entering PostgreSQL (only KnowledgeObjectRef metadata is
// persisted, by the knowledge store).
//
// HONESTY (spec §2 / §3 / §15) — this is the whole point of FOUNDATION-65:
// - A REAL Object Storage backend (Neon S3-compatible Store / any S3 client) is
//   NOT reachable in this environment: there is no storage SDK installed and no
//   bucket credential/endpoint in the environment. This module therefore does
//   NOT fabricate an S3 client and does NOT pretend Object Storage is live.
// - resolveObjectStorage() returns status "GATED-BLOCKED" and a null port unless
//   a real transport is explicitly injected by the composition root. Nothing here
//   ever reports Object Storage as PROVEN on the strength of the contract alone.
// - The in-memory and filesystem adapters are TRANSPORTS used to prove the LOGIC
//   of the pipeline (extraction -> chunking -> REAL embedding -> REAL pgvector ->
//   retrieval -> CognitiveContext). They replace ONLY the unreachable binary
//   SOURCE boundary; they never replace retrieval, embedding or Postgres. This
//   mirrors the accepted F61/F64 pattern of injecting a transport double at a
//   single unreachable seam while every governed step stays real.
//
// It creates NO authority, NO executor, NO Governor path, NO execution door. It
// reads bytes and nothing else.

/** A raw object as returned by an Object Storage transport. The bytes are the
 *  authoritative content; `contentType` is a storage-declared MIME hint that is
 *  used ONLY to select an extractor — it is never trusted as authority. */
export interface ObjectContent {
  /** The exact object bytes. Never base64-packed into a DB column here. */
  bytes: Uint8Array;
  /** Byte length (== bytes.byteLength, carried for metadata fidelity). */
  sizeBytes: number;
  /** Declared MIME type from the storage layer, when known. */
  contentType?: string;
}

/** The read-only Object Storage boundary the knowledge plane depends on. */
export interface ObjectStoragePort {
  /** Stable transport id (e.g. "memory", "filesystem", "s3"). For provenance. */
  readonly id: string;
  /** Returns the object content, or null when the object/bucket is absent.
   *  MUST fail closed: never throw a fake hit, never return placeholder bytes. */
  get(bucket: string, objectKey: string): Promise<ObjectContent | null>;
}

// -- In-memory transport (test / demo seeding) --------------------------------

export interface InMemoryObjectStorage extends ObjectStoragePort {
  /** Seed an object. Test/demo only — this is the "upload" side of a private
   *  bucket, NOT a production write path (no production write is claimed). */
  put(bucket: string, objectKey: string, bytes: Uint8Array | string, contentType?: string): void;
  /** Remove an object (for failure-mode tests: object-not-found). */
  remove(bucket: string, objectKey: string): void;
}

function memKey(bucket: string, objectKey: string): string {
  return `${bucket}\u0000${objectKey}`;
}

/** A volatile in-memory Object Storage. NOT durable, NOT a real bucket. It
 *  exists so the extraction/ingestion logic can be proven over real bytes. */
export function createInMemoryObjectStorage(): InMemoryObjectStorage {
  const map = new Map<string, ObjectContent>();
  return {
    id: "memory",
    async get(bucket: string, objectKey: string): Promise<ObjectContent | null> {
      return map.get(memKey(bucket, objectKey)) ?? null;
    },
    put(bucket: string, objectKey: string, bytes: Uint8Array | string, contentType?: string): void {
      const arr = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
      const content: ObjectContent = {
        bytes: arr,
        sizeBytes: arr.byteLength,
        ...(contentType !== undefined ? { contentType } : {}),
      };
      map.set(memKey(bucket, objectKey), Object.freeze(content));
    },
    remove(bucket: string, objectKey: string): void {
      map.delete(memKey(bucket, objectKey));
    },
  };
}

// -- Filesystem transport (private-directory stand-in for a bucket) -----------

import { promises as fsp } from "node:fs";
import { resolve as pathResolve, sep } from "node:path";

/** Guards a joined path stays INSIDE `root` — prevents traversal escape. */
function safeJoin(root: string, ...parts: string[]): string | null {
  const target = pathResolve(root, ...parts);
  const normalizedRoot = pathResolve(root);
  if (target !== normalizedRoot && !target.startsWith(normalizedRoot + sep)) return null;
  return target;
}

/** A filesystem-backed Object Storage rooted at `rootDir`. `bucket` is a
 *  top-level directory, `objectKey` a relative path within it. The binary stays
 *  on disk (Object Storage); PostgreSQL never sees these bytes. This is a real
 *  transport for durability proofs but is explicitly NOT a networked cloud
 *  bucket — the cloud connectivity remains GATED-BLOCKED. */
export function createFilesystemObjectStorage(rootDir: string): ObjectStoragePort {
  return {
    id: "filesystem",
    async get(bucket: string, objectKey: string): Promise<ObjectContent | null> {
      const full = safeJoin(rootDir, bucket, objectKey);
      if (full === null) return null; // traversal attempt -> fail closed
      try {
        const buf = await fsp.readFile(full);
        return { bytes: new Uint8Array(buf), sizeBytes: buf.byteLength };
      } catch {
        return null; // missing object / bucket -> fail closed, never throws
      }
    },
  };
}

// -- Gated real-backend resolver (honest fail-closed) -------------------------

export interface ObjectStorageResolution {
  /** The live transport, or null when Object Storage is not reachable. */
  port: ObjectStoragePort | null;
  /** Granular status. Only ever "INJECTED" (a real port was provided) or
   *  "GATED-BLOCKED" (no reachable backend). Never claims "PROVEN". */
  status: "INJECTED" | "GATED-BLOCKED";
  reason: string;
}

/** Resolves an Object Storage transport. A real networked backend (S3/Neon
 *  Store) is intentionally NOT implemented because no client/credentials are
 *  reachable in this environment — returning a fake client would violate §15.
 *  So: if the composition root injects a `provided` port, use it (INJECTED);
 *  otherwise GATED-BLOCKED with an explicit reason. This function reads NO
 *  secret value and never logs a credential. */
export function resolveObjectStorage(provided?: ObjectStoragePort | null): ObjectStorageResolution {
  if (provided) {
    return { port: provided, status: "INJECTED", reason: `transport "${provided.id}" injected by composition root` };
  }
  return {
    port: null,
    status: "GATED-BLOCKED",
    reason:
      "No Object Storage SDK installed and no bucket credential/endpoint reachable; " +
      "a real backend adapter is intentionally not fabricated (spec §2/§15).",
  };
}
