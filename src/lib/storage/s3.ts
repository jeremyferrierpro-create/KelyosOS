/**
 * Neon S3 Storage — client objet minimal, SANS dépendance (AWS SigV4 maison).
 *
 * UNIQUEMENT côté serveur (Route Handlers runtime "nodejs"). Neon expose UN SEUL
 * endpoint (AWS_ENDPOINT_URL_S3) contenant PLUSIEURS buckets adressés en path-style
 * (/<bucket>/<clé>). KelyOS route les objets par catégorie (assets, media, documents,
 * exports, uploads, backups) — le bucket d'une catégorie est résolu ainsi :
 *   1. NEON_S3_BUCKET_<CATEGORIE>  (ex: NEON_S3_BUCKET_MEDIA="media")
 *   2. NEON_S3_BUCKET              (bucket par défaut commun)
 *   3. le nom de la catégorie lui-même (correspond aux buckets créés : assets, media…)
 *
 * Vars lues : AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION,
 *             NEON_S3_BUCKET (optionnel), NEON_S3_BUCKET_<CAT> (optionnel), NEON_S3_PREFIX (optionnel).
 */
import crypto from "node:crypto";

export type BucketCategory =
  | "assets"
  | "media"
  | "documents"
  | "exports"
  | "uploads"
  | "backups";

interface S3Base {
  endpoint: string; // ex https://<...>.storage.<region>.aws.neon.tech
  host: string; // sans schéma
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  prefix: string;
  pathStyle: boolean;
}

export function getS3Base(): S3Base | null {
  const endpoint = process.env.AWS_ENDPOINT_URL_S3;
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
  const region = process.env.AWS_REGION;

  if (!endpoint || !accessKeyId || !secretAccessKey || !region) return null;

  const host = endpoint.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return {
    endpoint: endpoint.startsWith("http") ? endpoint : `https://${endpoint}`,
    host,
    region,
    accessKeyId,
    secretAccessKey,
    prefix: process.env.NEON_S3_PREFIX || "kelyos",
    pathStyle: (process.env.S3_FORCE_PATH_STYLE ?? "true").toLowerCase() !== "false",
  };
}

/** Bucket effectif pour une catégorie (voir règle de résolution en-tête de fichier). */
export function resolveBucket(category?: BucketCategory): string {
  if (category) {
    const override = process.env[`NEON_S3_BUCKET_${category.toUpperCase()}`];
    if (override) return override;
  }
  return process.env.NEON_S3_BUCKET || category || "assets";
}

export function isS3Configured(): boolean {
  return getS3Base() !== null;
}

/* ─────────────── Primitives SigV4 ─────────────── */

const enc = (s: string): string =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

const hmac = (key: crypto.BinaryLike | Buffer, data: string): Buffer =>
  crypto.createHmac("sha256", key as crypto.BinaryLike).update(data, "utf8").digest();

const sha256hex = (data: string | Buffer): string =>
  crypto.createHash("sha256").update(data).digest("hex");

function amzDates(now: Date): { amzDate: string; dateStamp: string } {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, ""); // YYYYMMDDTHHMMSSZ
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

function resourcePath(base: S3Base, bucket: string, key: string): string {
  const safeKey = key.replace(/^\/+/, "");
  return base.pathStyle ? `/${bucket}/${safeKey}` : `/${safeKey}`;
}

function signingKey(secret: string, dateStamp: string, region: string): Buffer {
  const kDate = hmac("AWS4" + secret, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, "s3");
  return hmac(kService, "aws4_request");
}

interface SignedHeaders {
  host: string;
  "x-amz-date": string;
  "x-amz-content-sha256": string;
  [k: string]: string;
}

function authorizationHeader(
  base: S3Base,
  method: string,
  path: string,
  query: Record<string, string>,
  headers: SignedHeaders,
  payloadHash: string,
  amzDate: string,
  dateStamp: string,
): string {
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((k) => `${enc(k)}=${enc(query[k])}`)
    .join("&");

  const headerNames = Object.keys(headers).sort();
  const canonicalHeaders = headerNames.map((h) => `${h}:${headers[h].trim()}\n`).join("");
  const signedHeaders = headerNames.join(";");

  const canonicalRequest = [method, path, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join("\n");

  const scope = `${dateStamp}/${base.region}/s3/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256hex(canonicalRequest)].join("\n");
  const signature = hmac(signingKey(base.secretAccessKey, dateStamp, base.region), stringToSign).toString("hex");

  return `AWS4-HMAC-SHA256 Credential=${base.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
}

/* ─────────────── API publique ─────────────── */

export interface PutResult {
  bucket: string;
  key: string;
  url: string;
  etag?: string;
}

/** Téléverse un objet (Buffer/string) dans Neon S3. Retourne le bucket, la clé et son URL. */
export async function putObject(
  rawKey: string,
  body: Buffer | string,
  contentType = "application/octet-stream",
  category?: BucketCategory,
): Promise<PutResult> {
  const base = getS3Base();
  if (!base) throw new Error("Neon S3 non configuré (AWS_ENDPOINT_URL_S3 / credentials manquants).");

  const bucket = resolveBucket(category);
  const seg = category ? `${category}/` : "";
  const key = `${base.prefix}/${seg}${rawKey.replace(/^\/+/, "")}`;
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, "utf8");
  const now = new Date();
  const { amzDate, dateStamp } = amzDates(now);
  const payloadHash = sha256hex(buf);
  const path = resourcePath(base, bucket, key);

  const headers: SignedHeaders = {
    host: base.host,
    "x-amz-date": amzDate,
    "x-amz-content-sha256": payloadHash,
    "content-type": contentType,
  };

  const authorization = authorizationHeader(base, "PUT", path, {}, headers, payloadHash, amzDate, dateStamp);
  const url = base.pathStyle
    ? `${base.endpoint}${path}`
    : `https://${bucket}.${base.host}/${key.replace(/^\/+/, "")}`;

  const res = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: authorization,
      "x-amz-date": amzDate,
      "x-amz-content-sha256": payloadHash,
      "Content-Type": contentType,
    },
    body: new Uint8Array(buf),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Échec upload S3 (${res.status}) : ${text.slice(0, 200)}`);
  }

  return { bucket, key, url, etag: res.headers.get("etag") ?? undefined };
}

/** Génère une URL présignée GET (accès temporaire, défaut 15 min).
 *  `bucket` = bucket EXACT où l'objet a été stocké (ex: metadata.storageBucket).
 *  À défaut, retombe sur le bucket par défaut (NEON_S3_BUCKET ou "assets"). */
export function presignedGetUrl(key: string, expiresSec = 900, bucket?: string): string | null {
  const base = getS3Base();
  if (!base) return null;

  const useBucket = bucket || resolveBucket();
  const now = new Date();
  const { amzDate, dateStamp } = amzDates(now);
  const path = resourcePath(base, useBucket, key);
  const scope = `${dateStamp}/${base.region}/s3/aws4_request`;

  const query: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${base.accessKeyId}/${scope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(expiresSec),
    "X-Amz-SignedHeaders": "host",
  };

  const canonicalQuery = Object.keys(query)
    .sort()
    .map((k) => `${enc(k)}=${enc(query[k])}`)
    .join("&");

  const canonicalRequest = ["GET", path, canonicalQuery, `host:${base.host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256hex(canonicalRequest)].join("\n");
  const signature = hmac(signingKey(base.secretAccessKey, dateStamp, base.region), stringToSign).toString("hex");

  return `${base.endpoint}${path}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/** SHA-256 du corps vide (requis pour DELETE / listes non signées côté payload). */
const EMPTY_SHA256 = crypto.createHash("sha256").update(Buffer.alloc(0)).digest("hex");

/** Supprime un objet du bucket indiqué (bucket EXACT, défaut = resolveBucket()). */
export async function deleteObject(key: string, bucket?: string): Promise<void> {
  const base = getS3Base();
  if (!base) throw new Error("Neon S3 non configuré.");

  const useBucket = bucket || resolveBucket();
  const now = new Date();
  const { amzDate, dateStamp } = amzDates(now);
  const path = resourcePath(base, useBucket, key);

  const headers: SignedHeaders = {
    host: base.host,
    "x-amz-date": amzDate,
    "x-amz-content-sha256": EMPTY_SHA256,
  };

  const authorization = authorizationHeader(base, "DELETE", path, {}, headers, EMPTY_SHA256, amzDate, dateStamp);
  const url = base.pathStyle
    ? `${base.endpoint}${path}`
    : `https://${useBucket}.${base.host}/${key.replace(/^\/+/, "")}`;

  const res = await fetch(url, {
    method: "DELETE",
    headers: { Authorization: authorization, "x-amz-date": amzDate, "x-amz-content-sha256": EMPTY_SHA256 },
  });

  // S3 renvoie 204 (ou 200) même si la clé n'existait pas : idempotent.
  if (!res.ok && res.status !== 404) {
    const text = await res.text().catch(() => "");
    throw new Error(`Échec suppression S3 (${res.status}) : ${text.slice(0, 200)}`);
  }
}

/** Liste les clés d'un bucket sous un préfixe donné (ListObjectsV2). */
export async function listObjectKeys(prefix: string, bucket?: string): Promise<string[]> {
  const base = getS3Base();
  if (!base) throw new Error("Neon S3 non configuré.");

  const useBucket = bucket || resolveBucket();
  const now = new Date();
  const { amzDate, dateStamp } = amzDates(now);
  const path = resourcePath(base, useBucket, "");
  const query: Record<string, string> = { "list-type": "2", prefix };

  const headers: SignedHeaders = {
    host: base.host,
    "x-amz-date": amzDate,
    "x-amz-content-sha256": EMPTY_SHA256,
  };

  const authorization = authorizationHeader(base, "GET", path, query, headers, EMPTY_SHA256, amzDate, dateStamp);
  const qs = Object.keys(query)
    .sort()
    .map((k) => `${enc(k)}=${enc(query[k])}`)
    .join("&");

  const res = await fetch(`${base.endpoint}${path}?${qs}`, {
    headers: { Authorization: authorization, "x-amz-date": amzDate, "x-amz-content-sha256": EMPTY_SHA256 },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Échec listage S3 (${res.status}) : ${text.slice(0, 200)}`);
  }
  const xml = await res.text();
  return [...xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g)].map((m) => m[1]);
}
