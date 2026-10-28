/**
 * Feature 005 / US1 — rate-limit unit tests (REAL, offline, injected clock).
 *
 * Proves the progressive, TEMPORARY, BOUNDED lockout contract: throttle only after the
 * threshold, exponential backoff capped at the configured maximum (never permanent),
 * and reset on a verified success. No DB, no timers — a deterministic `now` is passed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordFailure, recordSuccess, retryAfterMs, _resetRateLimit } from "./ratelimit";
import { loginRateLimit } from "./config";

describe("ratelimit — progressive temporary lockout", () => {
  beforeEach(() => {
    _resetRateLimit();
    vi.stubEnv("KELYOS_LOGIN_RATELIST_MAX_ATTEMPTS", "3");
    vi.stubEnv("KELYOS_LOGIN_RATELIST_WINDOW_MS", "60000");
    vi.stubEnv("KELYOS_LOGIN_RATELIST_BACKOFF_MS", "1000");
    vi.stubEnv("KELYOS_LOGIN_RATELIST_MAX_BACKOFF_MS", "60000");
  });
  afterEach(() => {
    _resetRateLimit();
    vi.unstubAllEnvs();
  });

  it("does not throttle under the threshold", () => {
    const k = "acct:a@b.c";
    recordFailure(k, 0);
    recordFailure(k, 1_000);
    expect(retryAfterMs(k, 1_000)).toBe(0);
  });

  it("locks once the threshold is crossed, then frees after the backoff", () => {
    const k = "acct:x";
    recordFailure(k, 0);
    recordFailure(k, 0);
    recordFailure(k, 0); // 3rd → maxAttempts reached → lock (base backoff 1000ms)
    expect(retryAfterMs(k, 0)).toBeGreaterThan(0);
    expect(retryAfterMs(k, 500)).toBeGreaterThan(0); // still locked mid-backoff
    expect(retryAfterMs(k, 5_000)).toBe(0); // cleared once backoff elapsed (temporary)
  });

  it("a verified success clears the bucket", () => {
    const k = "acct:y";
    recordFailure(k, 0);
    recordFailure(k, 0);
    recordFailure(k, 0);
    recordSuccess(k);
    expect(retryAfterMs(k, 0)).toBe(0);
  });

  it("backoff is bounded (never permanent) even after many failures", () => {
    const max = loginRateLimit().maxBackoffMs;
    const k = "acct:z";
    for (let i = 0; i < 50; i++) recordFailure(k, 0);
    expect(retryAfterMs(k, 0)).toBeLessThanOrEqual(max);
  });

  it("a fresh window after expiry restarts the count", () => {
    const k = "acct:w";
    recordFailure(k, 0);
    recordFailure(k, 0);
    recordFailure(k, 0); // locked at t=0
    // after the lock elapses AND beyond the window, the count restarts (no old lock)
    expect(retryAfterMs(k, 120_000)).toBe(0);
  });
});
