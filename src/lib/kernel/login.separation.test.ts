/**
 * Feature 005 / US1 — server-side separation + no-auto-privilege unit tests (REAL, offline).
 *
 * These exercise the ACTUAL decision logic of the login gate (no DB): the strict
 * separation between the demo tenant and a real login, and the rejection of inactive
 * or unverified accounts. They genuinely run here; they are UNIT-PASSED proofs of the
 * pure predicate, NOT a substitute for the DB-backed PROVEN-LIVE path.
 */
import { describe, expect, it } from "vitest";
import { isLoginable, type LoginGate } from "./login";
import { normalizeEmail, DEFAULT_REAL_USER_SCOPES } from "./identities";

function gate(over: Partial<LoginGate> = {}): LoginGate {
  return { tenantIsDemo: false, status: "active", emailVerifiedAt: "2026-01-01T00:00:00.000Z", ...over };
}

describe("isLoginable — real-vs-demo separation and account state (server-side only)", () => {
  it("accepts an active, verified, non-demo principal", () => {
    expect(isLoginable(gate())).toBe(true);
  });

  it("REFUSES a demo-tenant principal in the real login path (strict separation)", () => {
    expect(isLoginable(gate({ tenantIsDemo: true }))).toBe(false);
  });

  it("REFUSES pending and disabled accounts (no activation without state)", () => {
    expect(isLoginable(gate({ status: "pending" }))).toBe(false);
    expect(isLoginable(gate({ status: "disabled" }))).toBe(false);
  });

  it("REFUSES an unverified e-mail even if active (B4-bis)", () => {
    expect(isLoginable(gate({ emailVerifiedAt: null }))).toBe(false);
  });
});

describe("normalizeEmail + least-privilege defaults", () => {
  it("canonicalizes case and surrounding whitespace", () => {
    expect(normalizeEmail("  Admin@Example.COM  ")).toBe("admin@example.com");
    expect(normalizeEmail(normalizeEmail("MiXeD@Case.io"))).toBe("mixed@case.io"); // idempotent
  });

  it("a freshly provisioned real user gets NO tool:execute / admin (no auto privilege)", () => {
    expect(DEFAULT_REAL_USER_SCOPES).not.toContain("tool:execute");
    expect(DEFAULT_REAL_USER_SCOPES.every((s) => !s.endsWith(":admin") && s !== "admin")).toBe(true);
  });
});
