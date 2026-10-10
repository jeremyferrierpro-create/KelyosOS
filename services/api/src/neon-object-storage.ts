// services/api/neon-object-storage — FOUNDATION-66 REAL Neon Object Storage adapter.
//
// This is the ONE and ONLY runtime module permitted to import an S3 SDK. It sits
// behind the F65 `ObjectStoragePort` boundary so that NOTHING downstream (the
// knowledge plane, ingestion, chunking, embedding, pgvector, CognitiveContext)
// depends on the provider SDK (spec §7/§8/§22 guard 10): they see only
// `ObjectStoragePort`. Swapping Neon for another S3-compatible bucket would not
// touch a single knowledge file.
//
// WHAT CHANGED vs F65: F65 could only inject a transport double because no
// networked Object Storage was reachable. F66 discovers a REAL Neon
// S3-compatible Object Storage (endpoint + credentials provisioned in `.env`)
// and implements the actual read/write transport against it, promoting
// OBJECT_STORAGE from GATED-BLOCKED toward RUNTIME/DURABLE-PROVEN.
//
// MCP vs RUNTIME (spec §3/§19): Neon MCP/CLI is a developer/discovery surface.
// This adapter is the RUNTIME transport. It NEVER routes through MCP and never
// calls the Neon Management API to move bytes — it speaks S3 directly. There is
// deliberately no import of any MCP/management client here.
//
// SECRETS (spec §5/§6/§28): this module reads endpoint/region/credentials from
// an injected config (or, in the env factory, from process.env by NAME). It never
// logs, returns, embeds or hashes a credential value. Credentials flow only into
// the SDK client config.

import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  ListBucketsCommand,
} from "@aws-sdk/client-s3";
import type { ObjectContent, ObjectStoragePort } from "./object-storage-port.js";

/** Connection material for the Neon S3-compatible endpoint. Supplied by the
 *  composition root (env) or a live test — never hardcoded here. */
export interface NeonObjectStorageConfig {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** A real object's storage-side statistics (HEAD), used for metadata proofs. */
export interface NeonObjectStat {
  exists: boolean;
  sizeBytes: number;
  contentType?: string;
  etag?: string;
}

/** The Neon S3 transport. It IS an `ObjectStoragePort` (read boundary) and adds
 *  the private-bucket "upload side" operations a real proof needs: put/head/
 *  delete/list. Those extras are used only to seed and verify REAL objects; the
 *  knowledge pipeline consumes ONLY `get`. */
export interface NeonS3ObjectStorage extends ObjectStoragePort {
  readonly id: "neon-s3";
  /** Read object metadata (HEAD) without the bytes. */
  head(bucket: string, objectKey: string): Promise<NeonObjectStat | null>;
  /** Write an object into a PRIVATE bucket (the upload side of the origin). */
  put(bucket: string, objectKey: string, body: Uint8Array | string, contentType?: string): Promise<{ etag: string }>;
  /** Delete an object (used by cleanup and orphan-behaviour tests). */
  remove(bucket: string, objectKey: string): Promise<void>;
  /** Discover the real buckets that exist in this project. */
  listBuckets(): Promise<string[]>;
}

/** Consumes an SDK response body into bytes without depending on a specific
 *  stream type (Node IncomingMessage is async-iterable; browsers expose
 *  transformToByteArray). Purely mechanical — no authority. */
async function readBodyBytes(body: unknown): Promise<Uint8Array> {
  if (body == null) return new Uint8Array();
  const maybe = body as { transformToByteArray?: () => Promise<Uint8Array | ArrayBuffer> };
  if (typeof maybe.transformToByteArray === "function") {
    const out = await maybe.transformToByteArray();
    return out instanceof Uint8Array ? out : new Uint8Array(out);
  }
  const iterable = body as AsyncIterable<Uint8Array | string>;
  const chunks: Buffer[] = [];
  for await (const c of iterable) {
    chunks.push(typeof c === "string" ? Buffer.from(c, "utf8") : Buffer.from(c));
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/** True when an SDK error represents "object/bucket not found" (fail-closed to
 *  null), as opposed to a transport/auth error which must surface honestly. */
function isNotFound(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === "NoSuchKey" || e?.name === "NotFound" || e?.name === "NoSuchBucket" || e?.$metadata?.httpStatusCode === 404;
}

/**
 * Build a REAL Neon S3-compatible Object Storage transport.
 *
 * `forcePathStyle: true` is REQUIRED for Neon's endpoint (virtual-host style
 * addressing puts the bucket in the hostname, which Neon's TLS certificate does
 * not cover — path-style keeps it under the provisioned host). This is discovered
 * behaviour, not an assumption.
 */
export function createNeonS3ObjectStorage(cfg: NeonObjectStorageConfig): NeonS3ObjectStorage {
  const client = new S3Client({
    endpoint: cfg.endpoint,
    region: cfg.region,
    forcePathStyle: true,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
  });

  return {
    id: "neon-s3",

    async get(bucket: string, objectKey: string): Promise<ObjectContent | null> {
      let out;
      try {
        out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: objectKey }));
      } catch (err) {
        if (isNotFound(err)) return null; // absent object -> fail closed, never fake
        throw err; // transport/auth failure must surface, never masquerade as "empty"
      }
      const bytes = await readBodyBytes(out.Body);
      const contentType = out.ContentType;
      return {
        bytes,
        sizeBytes: bytes.byteLength,
        ...(typeof contentType === "string" ? { contentType } : {}),
      };
    },

    async head(bucket: string, objectKey: string): Promise<NeonObjectStat | null> {
      try {
        const h = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: objectKey }));
        return {
          exists: true,
          sizeBytes: h.ContentLength ?? 0,
          ...(typeof h.ContentType === "string" ? { contentType: h.ContentType } : {}),
          ...(typeof h.ETag === "string" ? { etag: h.ETag } : {}),
        };
      } catch (err) {
        if (isNotFound(err)) return null;
        throw err;
      }
    },

    async put(bucket, objectKey, body, contentType) {
      const res = await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: objectKey,
          Body: body,
          ...(typeof contentType === "string" ? { ContentType: contentType } : {}),
        }),
      );
      return { etag: String(res.ETag ?? "") };
    },

    async remove(bucket: string, objectKey: string): Promise<void> {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: objectKey }));
    },

    async listBuckets(): Promise<string[]> {
      const r = await client.send(new ListBucketsCommand({}));
      return (r.Buckets ?? []).map((b) => b.Name ?? "").filter((n) => n.length > 0);
    },
  };
}

// -- Composition-root resolver (honest, reads env by NAME only) ---------------

export interface ObjectStorageEnvResolution {
  /** The live Neon transport, or null when it is not configured/reachable. */
  port: ObjectStoragePort | null;
  /** Granular status. "NEON_S3_CONFIGURED" means the real transport was built
   *  from environment material; it does NOT by itself claim PROVEN — a live read
   *  proof is required for that (see the F66 database suite). */
  status: "NEON_S3_CONFIGURED" | "GATED-BLOCKED";
  /** Variable NAMES that were found, plus a reason. Never any value. */
  detail: { endpoint: "PRESENT" | "ABSENT"; region: "PRESENT" | "ABSENT"; accessKeyId: "PRESENT" | "ABSENT"; secretAccessKey: "PRESENT" | "ABSENT" };
  reason: string;
}

/** Resolve a REAL Neon Object Storage transport from the environment. When the
 *  endpoint/region/credentials are all present it constructs the S3 adapter;
 *  otherwise it stays GATED-BLOCKED and returns null (fail-closed — the route
 *  then answers 503 rather than faking storage). This function NEVER prints or
 *  returns a credential value; it only classifies presence. */
export function createObjectStorageFromEnv(env: NodeJS.ProcessEnv = process.env): ObjectStorageEnvResolution {
  const endpoint = (env.AWS_ENDPOINT_URL_S3 ?? "").trim();
  const region = (env.AWS_REGION ?? "").trim();
  const accessKeyId = (env.AWS_ACCESS_KEY_ID ?? "").trim();
  const secretAccessKey = (env.AWS_SECRET_ACCESS_KEY ?? "").trim();

  const detail = {
    endpoint: endpoint ? "PRESENT" : "ABSENT",
    region: region ? "PRESENT" : "ABSENT",
    accessKeyId: accessKeyId ? "PRESENT" : "ABSENT",
    secretAccessKey: secretAccessKey ? "PRESENT" : "ABSENT",
  } as const;

  if (!endpoint || !region || !accessKeyId || !secretAccessKey) {
    return {
      port: null,
      status: "GATED-BLOCKED",
      detail,
      reason: "Object Storage environment incomplete (needs AWS_ENDPOINT_URL_S3, AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY); no adapter fabricated (fail-closed)",
    };
  }

  return {
    port: createNeonS3ObjectStorage({ endpoint, region, accessKeyId, secretAccessKey }),
    status: "NEON_S3_CONFIGURED",
    detail,
    reason: "Real Neon S3-compatible Object Storage transport constructed from environment (path-style). Presence of config is not proof — a live read is.",
  };
}
