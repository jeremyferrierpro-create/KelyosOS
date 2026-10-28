/**
 * Feature 005 / US1 — login unit tests (REAL, offline, no DB).
 *
 * These prove only the fail-closed PREREQUISITE contract that needs no persistence:
 * an absent secret or an unconfigured store yields 503 (never a silent success or a
 * half-minted session). The full credential/cookie path is proven by the integration
 * harness against a real non-prod DB — it is deliberately NOT mocked as "real" here.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { login } from "./login";

afterEach(() => vi.unstubAllEnvs());

describe("login — fail-closed prerequisites", () => {
  it("refuses with 503 when the runtime secret is absent", async () => {
    vi.stubEnv("KELYOS_RUNTIME_SECRET", "");
    vi.stubEnv("DATABASE_URL", "");
    await expect(login({ email: "user@example.com", password: "x" })).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  it("refuses with 503 when the secret is present but the DB is not configured", async () => {
    vi.stubEnv("KELYOS_RUNTIME_SECRET", "a".repeat(40));
    vi.stubEnv("DATABASE_URL", "");
    await expect(login({ email: "user@example.com", password: "x" })).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  it("never throws a raw error — always a typed KernelError", async () => {
    vi.stubEnv("KELYOS_RUNTIME_SECRET", "");
    await expect(login({ email: "user@example.com", password: "x" })).rejects.toMatchObject({
      name: "KernelError",
    });
  });
});
