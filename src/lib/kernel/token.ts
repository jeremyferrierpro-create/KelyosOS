/**
 * KelyOS kernel — bearer tokens (Phase 1).
 *
 * Session tokens are opaque random strings. At rest we store ONLY
 * HMAC-SHA256(KELYOS_RUNTIME_SECRET, token) as hex, so a database leak does not
 * expose usable bearer credentials. Verification is constant-time. Uses
 * WebCrypto (globalThis.crypto) so it is compatible with nodejs and edge.
 */
import { runtimeSecret } from "./config";
import { KernelError } from "./errors";

const ENC = new TextEncoder();

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hmac(secret: string, token: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    ENC.encode(secret) as unknown as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, ENC.encode(token) as unknown as BufferSource);
  return toHex(sig);
}

/** Generates a fresh opaque bearer token (returned once, never stored raw). */
export function generateToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Hash a token with the runtime secret. Fails closed if the secret is absent. */
export async function hashToken(token: string): Promise<string> {
  const secret = runtimeSecret();
  if (!secret) throw KernelError.unavailable("Secret du runtime non configuré (KELYOS_RUNTIME_SECRET).");
  return hmac(secret, token);
}

/** Constant-time comparison of two hex digests of equal shape. */
function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

/** Verifies a presented token against a stored hash. Fail-closed on missing secret. */
export async function verifyToken(token: string, expectedHash: string): Promise<boolean> {
  const secret = runtimeSecret();
  if (!secret) return false;
  const h = await hmac(secret, token);
  return timingSafeEqualHex(h, expectedHash);
}
