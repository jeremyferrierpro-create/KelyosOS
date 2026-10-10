// STATE-05 — edge identity library unit proof.
//
// Not a contract exercise: it runs the REAL node:crypto primitives and proves they
// authenticate/verify for real and FAIL CLOSED on any tampering. No mock, no fake
// provider, no fabricated success. Forbidden-in-test (none appear): fake*/mock*/stub*,
// synthetic success.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  signToken,
  verifyToken,
  parseBearer,
  hashCredential,
  verifyCredential,
  authenticateEdge,
} from "../../services/api/dist/identity.js";

const SECRET = "test-secret-key-do-not-use-in-prod";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe("STATE-05 identity — HMAC bearer tokens are real and fail closed", () => {
  it("sign -> verify roundtrip returns the bound tenant/actor/scopes", () => {
    const { token } = signToken(SECRET, { tenantId: "tenant-A", actorId: "u1", scopes: ["document:write"] });
    const id = verifyToken(SECRET, token);
    assert.ok(id, "a genuinely signed token verifies");
    assert.equal(id.tenantId, "tenant-A");
    assert.equal(id.actorId, "u1");
    assert.deepEqual([...id.scopes], ["document:write"]);
  });

  it("a tampered payload is rejected (signature no longer matches)", () => {
    const { token } = signToken(SECRET, { tenantId: "tenant-A", actorId: "u1", scopes: ["document:read"] });
    const dot = token.indexOf(".");
    // forge a payload claiming tenant-B, keep the OLD signature segment.
    const forged = Buffer.from(JSON.stringify({ t: "tenant-B", a: "u1", s: ["document:write"], exp: Date.now() + 60000 })).toString("base64url");
    const tampered = `${forged}.${token.slice(dot + 1)}`;
    assert.equal(verifyToken(SECRET, tampered), null, "a forged payload never verifies");
  });

  it("a token signed with a different secret is rejected", () => {
    const { token } = signToken("other-secret", { tenantId: "tenant-A", actorId: "u1", scopes: [] });
    assert.equal(verifyToken(SECRET, token), null, "verification is bound to the server secret");
  });

  it("an expired token fails closed", async () => {
    const { token } = signToken(SECRET, { tenantId: "tenant-A", actorId: "u1", scopes: [] }, 1); // 1ms TTL
    await sleep(15);
    assert.equal(verifyToken(SECRET, token), null, "expiry is enforced, not ignored");
  });

  it("malformed input never verifies", () => {
    for (const bad of ["", "abc", ".", "a.", ".b", "a.b.c", "notbase64!!.x"]) {
      assert.equal(verifyToken(SECRET, bad), null, `rejects malformed ${JSON.stringify(bad)}`);
    }
  });

  it("parseBearer only accepts a real Bearer scheme", () => {
    assert.equal(parseBearer("Bearer abc.def"), "abc.def");
    assert.equal(parseBearer("bearer abc"), null, "scheme is case-sensitive (RFC)");
    assert.equal(parseBearer(undefined), null);
    assert.equal(parseBearer("Basic abc"), null);
  });
});

describe("STATE-05 identity — scrypt credentials are real and fail closed", () => {
  it("a correct password verifies; a wrong one does not", () => {
    const envelope = hashCredential("correct horse battery staple");
    assert.equal(verifyCredential("correct horse battery staple", envelope), true);
    assert.equal(verifyCredential("wrong password", envelope), false);
  });

  it("two hashes of the same password differ (random salt) yet both verify", () => {
    const a = hashCredential("pw");
    const b = hashCredential("pw");
    assert.notEqual(a, b, "a fresh salt is used each time");
    assert.equal(verifyCredential("pw", a), true);
    assert.equal(verifyCredential("pw", b), true);
  });

  it("a malformed envelope fails closed", () => {
    assert.equal(verifyCredential("pw", "garbage"), false);
    assert.equal(verifyCredential("pw", "scrypt$16384$only$three$parts"), false);
    assert.equal(verifyCredential("pw", ""), false);
  });
});

describe("STATE-05 identity — edge authentication binds tenant + scope (I7/I8)", () => {
  const mk = (scopes) => signToken(SECRET, { tenantId: "tenant-A", actorId: "u1", scopes }).token;

  it("no bearer -> 401 AUTH_REQUIRED", () => {
    const r = authenticateEdge({ secret: SECRET, authorization: undefined });
    assert.equal(r.ok, false);
    assert.equal(r.status, 401);
    assert.equal(r.error, "AUTH_REQUIRED");
  });

  it("invalid bearer -> 401 AUTH_INVALID", () => {
    const r = authenticateEdge({ secret: SECRET, authorization: "Bearer nonsense.garbage" });
    assert.equal(r.ok, false);
    assert.equal(r.status, 401);
    assert.equal(r.error, "AUTH_INVALID");
  });

  it("declared tenant != authenticated tenant -> 403 TENANT_MISMATCH (never a silent swap)", () => {
    const r = authenticateEdge({ secret: SECRET, authorization: `Bearer ${mk(["document:write"])}`, declaredTenantId: "tenant-B" });
    assert.equal(r.ok, false);
    assert.equal(r.status, 403);
    assert.equal(r.error, "TENANT_MISMATCH");
  });

  it("missing required scope -> 403 SCOPE_DENIED", () => {
    const r = authenticateEdge({ secret: SECRET, authorization: `Bearer ${mk(["document:read"])}`, requiredScope: "document:write" });
    assert.equal(r.ok, false);
    assert.equal(r.status, 403);
    assert.equal(r.error, "SCOPE_DENIED");
  });

  it("valid bearer + matching tenant + scope -> authenticated identity", () => {
    const r = authenticateEdge({ secret: SECRET, authorization: `Bearer ${mk(["document:write"])}`, declaredTenantId: "tenant-A", requiredScope: "document:write" });
    assert.equal(r.ok, true);
    assert.equal(r.identity.tenantId, "tenant-A");
  });
});
