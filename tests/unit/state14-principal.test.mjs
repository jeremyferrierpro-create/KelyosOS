// STATE-14 — UNIT: identity resolution + authorization projection contracts.
//
// Locks the pure primitives the spec §14 (UNIT) requires WITHOUT any server or DB:
//   password hashing / verification (identity.ts),
//   identity resolution + tenant resolution (signToken/verifyToken round-trip),
//   role resolution (roleFromScopes projection),
//   scope resolution + the User->Tenant->Role->Scope->Resource decision (authorize).
// Real code, no mock: the credential is genuinely scrypt-hashed and the bearer
// genuinely HMAC-verified; every failure path must fail CLOSED (null / denied).
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  hashCredential,
  verifyCredential,
  signToken,
  verifyToken,
} from "../../services/api/dist/identity.js";
import {
  roleFromScopes,
  resolvePrincipal,
  authorize,
} from "../../services/api/dist/principal.js";

describe("STATE-14 UNIT — credential (authentication substrate)", () => {
  it("a real scrypt envelope verifies the correct password and rejects a wrong one", () => {
    const env = hashCredential("s3cret-pw");
    assert.ok(env.startsWith("scrypt$"), "envelope is a genuine scrypt hash");
    assert.equal(verifyCredential("s3cret-pw", env), true);
    assert.equal(verifyCredential("wrong", env), false);
    assert.ok(!env.includes("s3cret-pw"), "the plaintext is never retained in the envelope");
  });

  it("verifies fail-closed on a malformed envelope", () => {
    assert.equal(verifyCredential("x", "not-an-envelope"), false);
    assert.equal(verifyCredential("x", "scrypt$16384$only3parts"), false);
  });
});

describe("STATE-14 UNIT — bearer identity resolution", () => {
  const secret = "unit-secret";
  it("signs then verifies a token, resolving tenant + actor + scopes", () => {
    const { token } = signToken(secret, { tenantId: "tenant-A", actorId: "writerA", scopes: ["crm:write", "crm:read"] });
    const id = verifyToken(secret, token);
    assert.equal(id.tenantId, "tenant-A", "tenant resolution from the signed payload");
    assert.equal(id.actorId, "writerA", "actor (user) resolution");
    assert.deepEqual([...id.scopes], ["crm:write", "crm:read"], "scope resolution");
  });

  it("fails closed for a token forged with the wrong secret", () => {
    const forged = signToken("other", { tenantId: "t", actorId: "a", scopes: [] }).token;
    assert.equal(verifyToken(secret, forged), null, "wrong-key signature -> null (fail closed)");
    assert.equal(verifyToken(secret, "garbage-not-a-token"), null, "malformed token -> null");
  });
});

describe("STATE-14 UNIT — role resolution (projection over scopes, never stored)", () => {
  it("maps the documented scope -> role projection deterministically", () => {
    assert.equal(roleFromScopes([]), "member");
    assert.equal(roleFromScopes(["crm:read", "document:read"]), "viewer");
    assert.equal(roleFromScopes(["crm:read", "crm:write"]), "editor");
    assert.equal(roleFromScopes(["crm:write", "crm:delete"]), "owner");
    assert.equal(roleFromScopes(["crm:write", "admin"]), "owner");
  });
});

describe("STATE-14 UNIT — resolvePrincipal + authorize (User->Tenant->Role->Scope->Resource)", () => {
  const id = verifyToken(
    "s",
    signToken("s", { tenantId: "tenant-A", actorId: "writerA", scopes: ["crm:write", "crm:read"] }, 60000).token,
  );

  it("resolves a VerifiedIdentity into a Principal carrying tenant + role + scopes", () => {
    const p = resolvePrincipal(id);
    assert.equal(p.tenantId, "tenant-A");
    assert.equal(p.actorId, "writerA");
    assert.equal(p.role, "editor", "role is projected from the write scope");
    assert.deepEqual([...p.scopes], ["crm:write", "crm:read"]);
    assert.equal(typeof p.expiresAt, "number");
  });

  it("has NO default principal: null identity -> null (no implicit membership)", () => {
    assert.equal(resolvePrincipal(null), null);
    assert.equal(resolvePrincipal(undefined), null);
  });

  it("authorizes a granted scope and denies a missing one (fail closed)", () => {
    const p = resolvePrincipal(id);
    assert.deepEqual(authorize(p, "crm:write"), { allowed: true, reason: "GRANTED" });
    assert.deepEqual(authorize(p, "crm:delete"), { allowed: false, reason: "SCOPE_DENIED" });
    assert.deepEqual(authorize(null, "crm:write"), { allowed: false, reason: "NO_ACTIVE_MEMBERSHIP" });
  });
});
