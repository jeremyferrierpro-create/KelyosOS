// services/api/identity — FOUNDATION-50/STATE-05 EDGE IDENTITY LIBRARY.
//
// A MINIMAL, SELF-CONTAINED, REAL identity mechanism. It is a STATELESS CRYPTO
// LIBRARY, NOT A NEW BUSINESS AUTHORITY: it defines no DataStore, no RunRegistry,
// no EventStore, no ApprovalStore, no ToolRegistry/Executor/Operator, no Governor,
// no Artifact/Renderer/ExecutionProof door and no second HTTP server. It consumes
// ONLY node:crypto (no external provider, no network, no filesystem) and produces a
// VERIFIED identity that the composition root (server.ts) turns into a trusted
// TenantContext at the EDGE (ADR STATE-04 Option A — identity enters at the edge).
//
// HONESTY (STATE-05 I12): verification is REAL. A token is authenticated ONLY by a
// constant-time HMAC-SHA256 signature check + expiry; a credential ONLY by a
// constant-time scrypt hash comparison. There is NO `authenticated = true` literal,
// NO simulated session, NO header-trust shortcut, NO fabricated provider. Every
// failure path FAILS CLOSED (returns null / unauthenticated), never a success.
//
// The library makes NO policy decisions and holds NO tenant data: it proves that a
// presented secret was produced by this server's key and, if a password is checked,
// that it matches a stored scrypt hash. Tenant/actor/scope BINDINGS are supplied by
// the caller (server), so identity stays a subordinate mechanism, not an authority.

import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

/** A successfully verified identity, bound to a single tenant + actor + scopes. */
export interface VerifiedIdentity {
  readonly tenantId: string;
  readonly actorId: string;
  readonly scopes: readonly string[];
  /** Absolute expiry, epoch milliseconds. */
  readonly exp: number;
}

/** A provisioned principal: an actor inside a tenant, with a credential hash and scopes. */
export interface AuthUser {
  readonly actorId: string;
  readonly tenantId: string;
  /** scrypt credential envelope produced by hashCredential(). */
  readonly passwordHash: string;
  readonly scopes: readonly string[];
}

/** Deterministic edge/identity error codes (never a fabricated success). */
export type IdentityErrorCode =
  | "AUTH_REQUIRED"
  | "AUTH_INVALID"
  | "TENANT_MISMATCH"
  | "SCOPE_DENIED"
  | "CREDENTIAL_INVALID";

const TOKEN_TTL_MS_DEFAULT = 15 * 60 * 1000; // 15 minutes
const SCRYPT_KEYLEN = 32;
const SCRYPT_PREFIX = "scrypt";

function b64url(input: string | Buffer): string {
  return Buffer.from(input as never).toString("base64url");
}

function fromB64url(input: string): Buffer {
  return Buffer.from(input, "base64url");
}

function hmac(secret: string, payloadSegment: string): string {
  return createHmac("sha256", secret).update(payloadSegment).digest("base64url");
}

/** Constant-time comparison of two base64url signature segments. */
function signatureMatches(a: string, b: string): boolean {
  const bufA = fromB64url(a);
  const bufB = fromB64url(b);
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Produce a REAL scrypt credential envelope: `scrypt$N$<saltB64url>$<hashB64url>`.
 * The salt is fresh random bytes; verification re-derives with the stored salt.
 */
export function hashCredential(password: string, cost = 16384): string {
  if (typeof password !== "string" || password.length === 0) {
    throw new Error("CREDENTIAL_EMPTY");
  }
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN, { N: cost, r: 8, p: 1 });
  return `${SCRYPT_PREFIX}$${cost}$${b64url(salt)}$${b64url(hash)}`;
}

/** Constant-time credential verification. Fails closed on any structural problem. */
export function verifyCredential(password: string, envelope: string): boolean {
  if (typeof password !== "string" || typeof envelope !== "string") return false;
  const parts = envelope.split("$");
  if (parts.length !== 4 || parts[0] !== SCRYPT_PREFIX) return false;
  const cost = Number(parts[1]);
  if (!Number.isFinite(cost) || cost <= 0) return false;
  const expected = fromB64url(parts[3] as string);
  if (expected.length !== SCRYPT_KEYLEN) return false;
  let actual: Buffer;
  try {
    actual = scryptSync(password, fromB64url(parts[2] as string), SCRYPT_KEYLEN, { N: cost, r: 8, p: 1 });
  } catch {
    return false;
  }
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

/** Sign a VERIFIABLE bearer token: `base64url(payload).base64url(hmac)`. */
export function signToken(
  secret: string,
  identity: { tenantId: string; actorId: string; scopes: readonly string[] },
  ttlMs: number = TOKEN_TTL_MS_DEFAULT,
): { token: string; expiresAt: number } {
  if (typeof secret !== "string" || secret.length === 0) throw new Error("SECRET_REQUIRED");
  if (!identity.tenantId.trim() || !identity.actorId.trim()) throw new Error("IDENTITY_INCOMPLETE");
  const now = Date.now();
  const exp = now + Math.max(1, Math.floor(ttlMs));
  const payload = { t: identity.tenantId, a: identity.actorId, s: [...identity.scopes], iat: now, exp };
  const payloadSegment = b64url(JSON.stringify(payload));
  const token = `${payloadSegment}.${hmac(secret, payloadSegment)}`;
  return { token, expiresAt: exp };
}

/**
 * Verify a bearer token. Returns the VerifiedIdentity ONLY when the signature is
 * valid, the payload is well-formed and unexpired. Any problem => null (fail closed).
 */
export function verifyToken(secret: string, raw: string): VerifiedIdentity | null {
  if (typeof secret !== "string" || secret.length === 0) return null;
  if (typeof raw !== "string") return null;
  const dot = raw.indexOf(".");
  if (dot <= 0 || dot === raw.length - 1) return null;
  const payloadSegment = raw.slice(0, dot);
  const signature = raw.slice(dot + 1);
  if (!signatureMatches(hmac(secret, payloadSegment), signature)) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(fromB64url(payloadSegment).toString("utf8"));
  } catch {
    return null;
  }
  if (typeof payload !== "object" || payload === null) return null;
  const p = payload as Record<string, unknown>;
  if (typeof p.t !== "string" || typeof p.a !== "string" || !p.t.trim() || !p.a.trim()) return null;
  if (!Array.isArray(p.s) || !p.s.every((x) => typeof x === "string")) return null;
  if (typeof p.exp !== "number" || !Number.isFinite(p.exp)) return null;
  if (p.exp <= Date.now()) return null; // expired => fail closed
  return { tenantId: p.t, actorId: p.a, scopes: p.s as string[], exp: p.exp };
}

/** Extract the raw token from an `Authorization: Bearer <token>` header value. */
export function parseBearer(headerValue: string | undefined): string | null {
  if (typeof headerValue !== "string") return null;
  const match = /^Bearer (\S+)$/.exec(headerValue.trim());
  return match ? (match[1] as string) : null;
}

export interface EdgeResult {
  readonly ok: boolean;
  readonly identity?: VerifiedIdentity;
  readonly status?: number;
  readonly error?: IdentityErrorCode;
}

/**
 * Authenticate a request at the EDGE and enforce tenant binding (I7/I8).
 *  - No bearer            -> 401 AUTH_REQUIRED
 *  - Invalid/expired      -> 401 AUTH_INVALID
 *  - Declared tenant != authenticated tenant -> 403 TENANT_MISMATCH (never a silent swap)
 *  - Missing required scope -> 403 SCOPE_DENIED
 * `declaredTenantId` is the tenantId present in the body/query (if any). On success
 * the CALLER must use identity.tenantId (never the declared value) downstream.
 */
export function authenticateEdge(params: {
  secret: string;
  authorization: string | undefined;
  declaredTenantId?: string;
  requiredScope?: string;
}): EdgeResult {
  const raw = parseBearer(params.authorization);
  if (!raw) return { ok: false, status: 401, error: "AUTH_REQUIRED" };
  const identity = verifyToken(params.secret, raw);
  if (!identity) return { ok: false, status: 401, error: "AUTH_INVALID" };
  const declared = typeof params.declaredTenantId === "string" ? params.declaredTenantId.trim() : "";
  if (declared && declared !== identity.tenantId) {
    return { ok: false, status: 403, error: "TENANT_MISMATCH" };
  }
  if (params.requiredScope && !identity.scopes.includes(params.requiredScope)) {
    return { ok: false, status: 403, error: "SCOPE_DENIED" };
  }
  return { ok: true, identity };
}
