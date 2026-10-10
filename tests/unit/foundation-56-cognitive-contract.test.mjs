// tests/unit/foundation-56-cognitive-contract.test.mjs
// FOUNDATION-56 — COGNITIVE CONTEXT CONTRACT (pure, deterministic unit coverage).
// Covers C1 (minimal build), C9 (context determinism), C10 (hash determinism),
// C11 (provenance completeness), C12 (no secret leakage), C13 (no fabricated
// data -> UNKNOWN, never invented), C15 (immutability / defensive copy).
// Synthetic draft data ONLY — no provider, no server, no clock, no LLM (§18).
import test, { describe } from "node:test";
import assert from "node:assert/strict";

import {
  buildCognitiveContext,
  validateCognitiveContext,
  computeContextHash,
  findSecretPath,
  COGNITIVE_CONTEXT_VERSION,
} from "../../packages/contracts/dist/index.js";

/** A minimal, complete, honest draft (every required provenance field present). */
function baseDraft(overrides = {}) {
  return {
    traceId: "trace-unit-1",
    tenantId: "tenant-A",
    principal: { actorId: "actor-1", tenantId: "tenant-A", role: "owner", scopes: ["crm:write", "crm:read"] },
    request: { text: "Prépare le projet du client X", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [
      { kind: "client", id: null, resolved: false },
      { kind: "project", id: null, resolved: false },
      { kind: "document", id: null, resolved: false },
    ],
    client: null,
    project: null,
    documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }, { scope: "crm:write", granted: true }],
    capabilities: [{ toolId: "crm.convert_to_client", version: "1.0.0", riskClass: "L3", capabilities: ["crm.write"], deterministic: true, requiresApproval: true }],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" },
    knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-unit-1" },
      { field: "tenantId", source: "AUTHENTICATED", kind: "FACT", ref: "tenant-A" },
      { field: "principal", source: "AUTHENTICATED", kind: "FACT", ref: "actor-1" },
      { field: "request", source: "REQUEST", kind: "FACT", ref: "request.text" },
      { field: "client", source: "CRM", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "project", source: "PROJECT", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "documents", source: "DOCUMENT", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "permissions", source: "AUTHENTICATED", kind: "DERIVED", ref: "n=2" },
      { field: "capabilities", source: "DATASTORE", kind: "DERIVED", ref: "n=1" },
      { field: "memory", source: "MEMORY", kind: "UNKNOWN", ref: "no runtime" },
      { field: "knowledge", source: "KNOWLEDGE", kind: "UNKNOWN", ref: "RAG=CONTRACT-ONLY" },
    ],
    assembledAt: null,
    ...overrides,
  };
}

describe("FOUNDATION-56 C1 — minimal deterministic build", () => {
  test("builds a valid CognitiveContext with a contextHash", () => {
    const r = buildCognitiveContext(baseDraft());
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    assert.equal(r.context.schemaVersion, COGNITIVE_CONTEXT_VERSION);
    assert.equal(r.context.tenantId, "tenant-A");
    assert.match(r.context.contextHash, /^[0-9a-f]{64}$/);
    // validator accepts its own output
    const v = validateCognitiveContext(r.context);
    assert.equal(v.ok, true, JSON.stringify(v.errors));
  });
});

describe("FOUNDATION-56 C9 / C10 — context + hash determinism", () => {
  test("same inputs => identical normalized context and identical contextHash", () => {
    const a = buildCognitiveContext(baseDraft()).context;
    const b = buildCognitiveContext(baseDraft()).context;
    assert.equal(a.contextHash, b.contextHash);
    assert.deepEqual(a, b);
  });

  test("array order in the draft does not change the hash (deterministic normalization)", () => {
    const d1 = baseDraft();
    const d2 = baseDraft({
      permissions: [{ scope: "crm:write", granted: true }, { scope: "crm:read", granted: true }],
      provenance: baseDraft().provenance.slice().reverse(),
    });
    const c1 = buildCognitiveContext(d1);
    const c2 = buildCognitiveContext(d2);
    assert.equal(c1.ok, true);
    assert.equal(c2.ok, true);
    assert.equal(c1.context.contextHash, c2.context.contextHash);
  });

  test("a changed fact changes the hash", () => {
    const base = buildCognitiveContext(baseDraft()).context;
    const changed = buildCognitiveContext(baseDraft({ traceId: "trace-unit-2" })).context;
    assert.notEqual(base.contextHash, changed.contextHash);
  });
});

describe("FOUNDATION-56 C11 — provenance completeness", () => {
  test("removing a required provenance field => PROVENANCE_MISSING", () => {
    const d = baseDraft();
    d.provenance = d.provenance.filter((p) => p.field !== "capabilities");
    const r = buildCognitiveContext(d);
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "PROVENANCE_MISSING" && i.message.includes("capabilities")));
  });

  test("an unknown provenance source => SOURCE_INVALID", () => {
    const d = baseDraft();
    d.provenance = d.provenance.map((p) => (p.field === "client" ? { ...p, source: "GITHUB" } : p));
    const r = buildCognitiveContext(d);
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "SOURCE_INVALID"));
  });
});

describe("FOUNDATION-56 C12 — no secret leakage", () => {
  test("a connection string anywhere in the payload => SECRET_PRESENT", () => {
    const d = baseDraft();
    d.request = { text: "postgres://user:pass@host/db", refs: { clientId: null, projectId: null, documentId: null } };
    const r = buildCognitiveContext(d);
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "SECRET_PRESENT"));
  });

  test("findSecretPath locates nested credential material", () => {
    assert.ok(findSecretPath({ a: { b: "DATABASE_URL=x" } }));
    assert.equal(findSecretPath({ a: "harmless text" }), null);
  });
});

describe("FOUNDATION-56 C13 — no fabricated data (UNKNOWN, never invented)", () => {
  test("an absent client stays null and its provenance kind is UNKNOWN", () => {
    const ctx = buildCognitiveContext(baseDraft()).context;
    assert.equal(ctx.client, null);
    assert.equal(ctx.project, null);
    const clientProv = ctx.provenance.find((p) => p.field === "client");
    assert.equal(clientProv.kind, "UNKNOWN");
    assert.equal(clientProv.ref, "UNKNOWN");
    // memory + knowledge are honestly NOT_AVAILABLE with empty content
    assert.equal(ctx.memory.status, "NOT_AVAILABLE");
    assert.deepEqual(ctx.knowledge.retrievedSources, []);
  });
});

describe("FOUNDATION-56 C15 — immutability / defensive copy", () => {
  test("the built context is deeply frozen", () => {
    const ctx = buildCognitiveContext(baseDraft()).context;
    assert.ok(Object.isFrozen(ctx));
    assert.ok(Object.isFrozen(ctx.principal));
    assert.ok(Object.isFrozen(ctx.permissions));
    assert.throws(() => {
      ctx.tenantId = "tenant-B";
    }, TypeError);
  });

  test("mutating the draft AFTER build does not change the frozen context", () => {
    const d = baseDraft();
    const built = buildCognitiveContext(d);
    assert.equal(built.ok, true);
    // attempt a post-build draft mutation
    d.principal.scopes.push("admin:*");
    assert.ok(!built.context.principal.scopes.includes("admin:*"), "defensive copy at build time");
  });
});

describe("FOUNDATION-56 — tamper-evidence + tenant binding", () => {
  test("a modified context fails CONTEXT_HASH_MISMATCH", () => {
    const ctx = buildCognitiveContext(baseDraft()).context;
    const tampered = { ...ctx, tenantId: "tenant-EVIL" };
    const v = validateCognitiveContext(tampered);
    assert.equal(v.ok, false);
    assert.ok(v.errors.join(" ").includes("CONTEXT_HASH_MISMATCH") || v.errors.join(" ").includes("TENANT_MISMATCH"));
  });

  test("a principal tenant different from the context tenant is refused", () => {
    const d = baseDraft({ principal: { actorId: "a", tenantId: "tenant-B", role: "viewer", scopes: [] } });
    const r = buildCognitiveContext(d);
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "TENANT_MISMATCH"));
  });

  test("a missing principal is refused (no unauthenticated context)", () => {
    const d = baseDraft({ principal: { actorId: "", tenantId: "tenant-A", role: "member", scopes: [] } });
    const r = buildCognitiveContext(d);
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "PRINCIPAL_MISSING"));
  });

  test("computeContextHash is a pure function of the core", () => {
    const ctx = buildCognitiveContext(baseDraft()).context;
    const { contextHash, ...core } = ctx;
    assert.equal(computeContextHash(core), contextHash);
  });
});
