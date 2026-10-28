/**
 * KelyOS kernel — login rate limiting (feature 005, US1 / R3). Server-only, in-process.
 *
 * Progressive TEMPORARY lockout keyed per account and (best-effort) per source IP.
 * After `maxAttempts` failures within the window, subsequent attempts are throttled
 * with an exponential backoff capped at `maxBackoffMs` — NEVER a permanent ban, and
 * a verified success clears the bucket.
 *
 * HONEST SCOPE LIMIT: this is a single-process memory map. It does NOT survive a
 * restart and is NOT shared across instances/serverless invocations, so on its own it
 * is a best-effort, defense-in-depth control — it complements (does not replace) the
 * Argon2id cost and generic error responses. A durable/distributed limiter is a
 * production-activation concern tracked under gate B5 (NOT_PROVEN here).
 *
 * The per-IP key is also best-effort: `x-forwarded-for` is client-forgeable (see the
 * transport-trust analysis in config.ts / Phase 4H), so IP is a secondary signal. The
 * account key (normalized email) is not client-forgeable and is the primary control.
 */
import { loginRateLimit } from "./config";

interface Bucket {
  failures: number;
  firstAttemptAt: number;
  lockedUntil: number;
}

const buckets = new Map<string, Bucket>();

/** Milliseconds the key must still wait (0 when not currently throttled). */
export function retryAfterMs(key: string, now = Date.now()): number {
  const b = buckets.get(key);
  if (!b) return 0;
  return b.lockedUntil > now ? b.lockedUntil - now : 0;
}

/** Registers a failed attempt; crosses into a bounded lockout past the threshold. */
export function recordFailure(key: string, now = Date.now()): void {
  const { windowMs, maxAttempts, baseBackoffMs, maxBackoffMs } = loginRateLimit();
  let b = buckets.get(key);
  if (!b || now - b.firstAttemptAt > windowMs) {
    b = { failures: 0, firstAttemptAt: now, lockedUntil: 0 };
    buckets.set(key, b);
  }
  b.failures += 1;
  if (b.failures >= maxAttempts) {
    const over = b.failures - maxAttempts; // 0-based exponent → base backoff at threshold
    const backoff = Math.min(baseBackoffMs * 2 ** over, maxBackoffMs);
    b.lockedUntil = now + backoff; // temporary, bounded, never permanent
  }
}

/** Clears the bucket after a verified success (reset). */
export function recordSuccess(key: string): void {
  buckets.delete(key);
}

/** Test/teardown helper — drops all buckets. Not used on the request path. */
export function _resetRateLimit(): void {
  buckets.clear();
}
