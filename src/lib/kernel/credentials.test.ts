/**
 * Feature 005 / US1 — credentials unit tests (REAL, offline).
 *
 * These exercise the ACTUAL Argon2id implementation (@node-rs/argon2), not a mock:
 * correct verification, fail-closed behavior on bad input, and the rehash signal.
 * A mock would only prove the contract — here the dependency is genuinely invoked.
 */
import { describe, expect, it } from "vitest";
import { hashPassword, needsRehash, verifyPassword, MIN_PASSWORD_LENGTH } from "./credentials";

describe("credentials — Argon2id (real)", () => {
  it("produces a self-describing $argon2id$ hash that verifies the correct password", async () => {
    const pw = "correct horse battery staple";
    const h = await hashPassword(pw);
    expect(h.startsWith("$argon2id$v=19$")).toBe(true);
    expect(h).not.toContain(pw); // clear never embedded
    expect(await verifyPassword(pw, h)).toBe(true);
    expect(await verifyPassword("wrong-password", h)).toBe(false);
  });

  it("two hashes of the same password differ (unique salt)", async () => {
    const a = await hashPassword("same-passphrase-x");
    const b = await hashPassword("same-passphrase-x");
    expect(a).not.toBe(b);
    expect(await verifyPassword("same-passphrase-x", a)).toBe(true);
    expect(await verifyPassword("same-passphrase-x", b)).toBe(true);
  });

  it("fails closed on empty or malformed input", async () => {
    expect(await verifyPassword("", "x")).toBe(false);
    expect(await verifyPassword("p", "")).toBe(false);
    expect(await verifyPassword("p", "not-a-hash")).toBe(false);
  });

  it("needsRehash detects weaker parameters, is false for current, true for unparseable", async () => {
    const h = await hashPassword("whatever-passphrase");
    expect(needsRehash(h)).toBe(false); // produced at the current default params
    expect(needsRehash("$argon2id$v=19$m=8192,t=1,p=1$c2FsdA$abc")).toBe(true); // weaker
    expect(needsRehash("garbage")).toBe(true); // unparseable → defensive upgrade
  });

  it("enforces a sane minimum password length constant", () => {
    expect(MIN_PASSWORD_LENGTH).toBeGreaterThanOrEqual(12);
  });
});
