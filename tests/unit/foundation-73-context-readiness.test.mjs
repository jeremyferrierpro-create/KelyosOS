// tests/unit/foundation-73-context-readiness.test.mjs
// FOUNDATION-73 — COGNITIVE CONTEXT READINESS & CONFLICT ESCALATION (PURE CONTRACT).
// Deterministic, IO-free coverage (mission §21 Unit):
//   * the minimal readiness vocabulary (READY + the two blocking states) — §6;
//   * READY over surviving F71 evidence with NO conflict;
//   * BLOCKED_CONFLICT when a relevant F72 conflict exists (precedence over READY) — §7/§8;
//   * INSUFFICIENT_EVIDENCE when nothing substantiating survives (never a fake READY) — §9;
//   * the deterministic state rule + determinism + order-independence;
//   * READINESS != AUTHORITY and the projection leaves the context byte-stable — §12/§14;
//   * lifecycle-aware (lifecycle-invalid evidence is never credited toward READY) — §17;
//   * tenant fail-closed (a foreign resolution / candidate / conflict / readiness is
//     never credited) — §16;
//   * fail-closed validators (forged READY over a conflict, tampered hash, forged
//     candidate/conflict ids, unsorted sets, cross-tenant, malformed input).
// Synthetic candidate data ONLY — no provider, no server, no clock, no PostgreSQL,
// NO semantic parsing, NO LLM (a readiness is never an authority, §3/§13/§14).
import test, { describe } from "node:test";
import assert from "node:assert/strict";

import {
  buildCognitiveContext,
  validateCognitiveContext,
  deriveCandidateId,
  buildResolutionFromCandidates,
  buildConflictView,
  // FOUNDATION-73 surface -----------------------------------------------------
  evaluateCognitiveContextReadiness,
  validateCognitiveContextReadiness,
  deriveReadinessState,
  computeReadinessHash,
  CONTEXT_READINESS_STATES,
} from "../../packages/contracts/dist/index.js";

const T = "tenant-A";
const OTHER = "tenant-B";

/** The origin source category carried per candidate type (mirrors the resolver). */
const SOURCE_FOR = {
  PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT",
  CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY",
};

/** Build a well-formed candidate (id bound to `${type}:${ref}`). */
function cand(type, ref, o = {}) {
  return {
    candidateId: deriveCandidateId(type, ref),
    type,
    tenantId: o.tenantId ?? T,
    source: o.source ?? SOURCE_FOR[type],
    ref,
    dedupRef: o.dedupRef ?? ref,
    relevance: o.relevance ?? 0.5,
    lifecycle: o.lifecycle ?? null,
    provenance: o.provenance ?? `probe=${ref}`,
    ...(o.metadata ? { metadata: o.metadata } : {}),
  };
}

/** A MEMORY candidate carrying an EXPLICIT structured value assertion. */
function assertion(ref, subject, property, value, o = {}) {
  return cand("MEMORY", ref, {
    ...o,
    dedupRef: o.dedupRef ?? ref,
    metadata: { kind: "FACT", subject, property, value },
  });
}

/** A minimal, complete CognitiveContext draft WITHOUT resolution/conflicts (F56 base). */
function baseDraft(overrides = {}) {
  return {
    traceId: "trace-f73-1",
    tenantId: T,
    principal: { actorId: "actor-1", tenantId: T, role: "owner", scopes: ["crm:read"] },
    request: { text: "hello", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [
      { kind: "client", id: null, resolved: false },
      { kind: "project", id: null, resolved: false },
      { kind: "document", id: null, resolved: false },
    ],
    client: null,
    project: null,
    documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }],
    capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" },
    knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f73-1" },
      { field: "tenantId", source: "AUTHENTICATED", kind: "FACT", ref: T },
      { field: "principal", source: "AUTHENTICATED", kind: "FACT", ref: "actor-1" },
      { field: "request", source: "REQUEST", kind: "FACT", ref: "request.text" },
      { field: "client", source: "CRM", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "project", source: "PROJECT", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "documents", source: "DOCUMENT", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "permissions", source: "AUTHENTICATED", kind: "DERIVED", ref: "n=1" },
      { field: "capabilities", source: "DATASTORE", kind: "DERIVED", ref: "n=0" },
      { field: "memory", source: "MEMORY", kind: "UNKNOWN", ref: "no runtime" },
      { field: "knowledge", source: "KNOWLEDGE", kind: "UNKNOWN", ref: "none" },
    ],
    assembledAt: null,
    ...overrides,
  };
}

/** Build a valid context carrying a resolution over the given candidates. */
function ctxWithResolution(candidates, overrides = {}) {
  const resolution = buildResolutionFromCandidates(T, candidates);
  const draft = baseDraft({
    resolution,
    provenance: [...baseDraft().provenance, { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: `n=${resolution.candidates.length}` }],
    ...overrides,
  });
  const built = buildCognitiveContext(draft);
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}

/** Build a valid context carrying a conflict view over the given assertions. */
function ctxWithConflict(assertions, overrides = {}) {
  const conflicts = buildConflictView(T, assertions);
  const draft = baseDraft({
    resolution: buildResolutionFromCandidates(T, assertions),
    conflicts,
    provenance: [
      ...baseDraft().provenance,
      { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: `n=${assertions.length}` },
      { field: "conflicts", source: "DERIVED", kind: "DERIVED", ref: `k=${conflicts.conflicts.length}` },
    ],
    ...overrides,
  });
  const built = buildCognitiveContext(draft);
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}

/* ----------------------- F73-U0 the readiness vocabulary (§6) -------------- */
describe("F73-U0 the readiness vocabulary is minimal + honest (§6)", () => {
  test("exactly three states: one ready + the two evidence-determined blocking states", () => {
    assert.deepEqual([...CONTEXT_READINESS_STATES], ["READY", "BLOCKED_CONFLICT", "INSUFFICIENT_EVIDENCE"]);
  });
  test("the deterministic state rule: conflict blocks, then evidence readies, else insufficient (§8/§9)", () => {
    assert.equal(deriveReadinessState(1, 3), "BLOCKED_CONFLICT", "a conflict blocks even with plenty of evidence");
    assert.equal(deriveReadinessState(0, 3), "READY");
    assert.equal(deriveReadinessState(0, 0), "INSUFFICIENT_EVIDENCE");
    assert.equal(deriveReadinessState(2, 0), "BLOCKED_CONFLICT");
  });
});

/* ------------------------ F73-U1 READY over surviving evidence --------------- */
describe("F73-U1 a substantiated, conflict-free context is READY", () => {
  const ctx = ctxWithResolution([cand("PROJECT", "proj_1"), cand("KNOWLEDGE", "chunk_a")]);
  const r = evaluateCognitiveContextReadiness(ctx);
  test("state READY + surviving candidate ids + bound resolutionHash + no conflictHash", () => {
    assert.equal(r.state, "READY");
    assert.equal(r.tenantId, T);
    assert.deepEqual([...r.candidateIds].sort(), ["KNOWLEDGE:chunk_a", "PROJECT:proj_1"]);
    assert.equal(r.evidenceCount, r.candidateIds.length);
    assert.equal(r.resolutionHash, ctx.resolution.resolutionHash);
    assert.equal(r.conflictIds.length, 0);
    assert.equal(r.conflictHash, null);
    assert.equal(validateCognitiveContextReadiness(r, T).ok, true);
  });
  test("readinessHash equals the canonical core fingerprint (single hash authority)", () => {
    const { readinessHash, ...core } = r;
    assert.equal(readinessHash, computeReadinessHash(core));
  });
});

/* ---------------- F73-U2 BLOCKED by a relevant conflict (§7/§8) ------------- */
describe("F73-U2 a detected conflict BLOCKS readiness, precedence over READY (§7/§8)", () => {
  const ctx = ctxWithConflict([assertion("m1", "budget", "amount", 15000), assertion("m2", "budget", "amount", 25000)]);
  const r = evaluateCognitiveContextReadiness(ctx);
  test("BLOCKED_CONFLICT carries the conflict id + bound conflictHash", () => {
    assert.equal(r.state, "BLOCKED_CONFLICT");
    assert.equal(r.conflictIds.length, 1);
    assert.equal(r.conflictHash, ctx.conflicts.conflictHash);
    assert.equal(validateCognitiveContextReadiness(r, T).ok, true);
  });
  test("NO false resolution: both conflicting candidates are still present (nothing dropped)", () => {
    // the readiness never picks a winner — it just blocks. Both sides remain visible.
    const ids = [...r.candidateIds].sort();
    assert.deepEqual(ids, ["MEMORY:m1", "MEMORY:m2"]);
  });
  test("a conflict blocks even when there is plenty of other evidence (§8) — never READY", () => {
    assert.equal(deriveReadinessState(r.conflictIds.length, r.evidenceCount), "BLOCKED_CONFLICT");
    assert.equal(r.state, "BLOCKED_CONFLICT");
  });
});

/* --------------- F73-U3 INSUFFICIENT_EVIDENCE, never a fake READY (§9) ------ */
describe("F73-U3 no surviving evidence => INSUFFICIENT_EVIDENCE, not an artificial READY (§9)", () => {
  const built = buildCognitiveContext(baseDraft());
  assert.equal(built.ok, true);
  const r = evaluateCognitiveContextReadiness(built.context);
  test("a plain, evidence-less context is INSUFFICIENT_EVIDENCE", () => {
    assert.equal(r.state, "INSUFFICIENT_EVIDENCE");
    assert.equal(r.evidenceCount, 0);
    assert.deepEqual([...r.candidateIds], []);
    assert.equal(r.resolutionHash, null);
    assert.equal(r.conflictHash, null);
    assert.equal(validateCognitiveContextReadiness(r, T).ok, true);
  });
});

/* -------------------- F73-U4 determinism + byte-stability (§11/§12) --------- */
describe("F73-U4 readiness is deterministic and leaves the context byte-stable (§11/§12)", () => {
  test("identical input => identical readinessHash", () => {
    const a = evaluateCognitiveContextReadiness(ctxWithConflict([assertion("m1", "s", "p", 1), assertion("m2", "s", "p", 2)]));
    const b = evaluateCognitiveContextReadiness(ctxWithConflict([assertion("m1", "s", "p", 1), assertion("m2", "s", "p", 2)]));
    assert.equal(a.readinessHash, b.readinessHash);
    assert.deepEqual(a.candidateIds, b.candidateIds);
    assert.deepEqual(a.conflictIds, b.conflictIds);
  });
  test("evaluate does NOT add a readiness key to the context (byte-stable, §12/§20)", () => {
    const ctx = ctxWithResolution([cand("PROJECT", "proj_1")]);
    assert.ok(!("readiness" in ctx), "no readiness field is stored on the context");
    const before = ctx.contextHash;
    evaluateCognitiveContextReadiness(ctx);
    assert.equal(ctx.contextHash, before, "evaluation never mutates the hashed context");
    // a freshly built sibling context is byte-identical => F73 added no stored field.
    const sibling = ctxWithResolution([cand("PROJECT", "proj_1")]);
    assert.equal(before, sibling.contextHash);
  });
  test("a READY vs a BLOCKED context => different deterministic hashes", () => {
    const ready = evaluateCognitiveContextReadiness(ctxWithResolution([cand("PROJECT", "proj_1")]));
    const blocked = evaluateCognitiveContextReadiness(ctxWithConflict([assertion("m1", "s", "p", 1), assertion("m2", "s", "p", 2)]));
    assert.notEqual(ready.readinessHash, blocked.readinessHash);
  });
});

/* --------------------- F73-U5 READINESS != AUTHORITY (§14) ------------------- */
describe("F73-U5 a readiness is DATA, not an authority (§13/§14)", () => {
  test("a READY carries no permission/authority surface; constraints stay the principal's", () => {
    const ctx = ctxWithResolution([cand("PROJECT", "proj_1")]);
    const r = evaluateCognitiveContextReadiness(ctx);
    for (const forbidden of ["authorized", "permission", "approved", "canExecute", "truth"]) {
      assert.ok(!(forbidden in r), `readiness must not carry an authority field (${forbidden})`);
    }
    assert.equal(ctx.constraints.authorizationSource, "AuthenticatedPrincipal", "authority source unchanged by readiness");
    assert.equal(ctx.constraints.noLlmUsed, true, "no LLM in the readiness path (§11)");
    assert.equal(validateCognitiveContext(ctx).ok, true);
  });
});

/* ------------------ F73-U6 lifecycle awareness — never READY on dead evidence (§17) */
describe("F73-U6 lifecycle-invalid evidence is never credited toward READY (§17)", () => {
  test("a pool whose only candidate is SUPERSEDED survives nothing => INSUFFICIENT_EVIDENCE", () => {
    const ctx = ctxWithResolution([cand("MEMORY", "m_dead", { lifecycle: "SUPERSEDED" })]);
    // F71's lifecycle filter drops the superseded candidate => no resolution attached.
    assert.ok(!("resolution" in ctx), "no surviving candidate => no resolution channel");
    const r = evaluateCognitiveContextReadiness(ctx);
    assert.equal(r.state, "INSUFFICIENT_EVIDENCE", "dead evidence never fakes a READY");
  });
  test("a SUPERSEDED side leaves the eligible pool; the conflict recomputes away", () => {
    const ctx = ctxWithConflict([assertion("m1", "s", "p", 1), assertion("m2", "s", "p", 2, { lifecycle: "SUPERSEDED" })]);
    // F72 excludes the superseded side => only one eligible value => no conflict.
    assert.ok(!("conflicts" in ctx), "a single eligible value is not a conflict");
    const r = evaluateCognitiveContextReadiness(ctx);
    assert.equal(r.state, "READY", "the one ACTIVE candidate readies the slot (no residual conflict)");
    assert.deepEqual([...r.candidateIds], ["MEMORY:m1"], "the superseded candidate is not credited");
  });
});

/* ----------------------- F73-U7 tenant fail-closed (§16) -------------------- */
describe("F73-U7 a foreign view is never credited; cross-tenant readiness fails closed (§16)", () => {
  test("evaluate ignores a resolution whose tenant differs from the context tenant", () => {
    const forgedCtx = {
      tenantId: T,
      resolution: { tenantId: OTHER, candidates: [{ candidateId: "PROJECT:p1", tenantId: OTHER }], resolutionHash: "f".repeat(64) },
    };
    const r = evaluateCognitiveContextReadiness(forgedCtx);
    assert.deepEqual([...r.candidateIds], [], "a foreign resolution is dropped (fail-closed)");
    assert.equal(r.state, "INSUFFICIENT_EVIDENCE");
  });
  test("evaluate drops a foreign-tenant candidate even inside a same-tenant resolution", () => {
    const forgedCtx = {
      tenantId: T,
      resolution: {
        tenantId: T,
        candidates: [
          { candidateId: "PROJECT:p1", tenantId: T },
          { candidateId: "PROJECT:p2", tenantId: OTHER },
        ],
        resolutionHash: "a".repeat(64),
      },
    };
    const r = evaluateCognitiveContextReadiness(forgedCtx);
    assert.deepEqual([...r.candidateIds], ["PROJECT:p1"], "the foreign candidate is not credited");
  });
  test("a readiness object for tenant B fails closed under a tenant-A expectation", () => {
    const rB = evaluateCognitiveContextReadiness({ tenantId: OTHER });
    assert.equal(rB.tenantId, OTHER);
    const v = validateCognitiveContextReadiness(rB, T);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.startsWith("READINESS_TENANT_MISMATCH")), JSON.stringify(v.errors));
  });
});

/* ------------------- F73-U8 fail-closed validators (§16/§22) ---------------- */
describe("F73-U8 malformed / forged / tampered readiness fails closed (§16/§22)", () => {
  const ready = evaluateCognitiveContextReadiness(ctxWithResolution([cand("PROJECT", "proj_1")]));
  const blocked = evaluateCognitiveContextReadiness(ctxWithConflict([assertion("m1", "s", "p", 1), assertion("m2", "s", "p", 2)]));

  test("malformed input is refused", () => {
    assert.equal(validateCognitiveContextReadiness(null).ok, false);
    assert.equal(validateCognitiveContextReadiness([]).ok, false);
    assert.equal(validateCognitiveContextReadiness("x").ok, false);
  });
  test("NO false READY: claiming READY over a conflict is refused (READINESS_STATE_MISMATCH)", () => {
    const forged = { ...blocked, state: "READY" };
    const v = validateCognitiveContextReadiness(forged);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.startsWith("READINESS_STATE_MISMATCH")), JSON.stringify(v.errors));
  });
  test("a forged / added candidateId without rehashing is refused (READINESS_HASH_MISMATCH)", () => {
    const forged = { ...ready, candidateIds: [...ready.candidateIds, "PROJECT:evil"] };
    const v = validateCognitiveContextReadiness(forged);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.startsWith("READINESS_HASH_MISMATCH")), JSON.stringify(v.errors));
  });
  test("a tampered readinessHash is refused", () => {
    assert.equal(validateCognitiveContextReadiness({ ...ready, readinessHash: "b".repeat(64) }).ok, false);
  });
  test("an unsorted candidateIds set is refused (READINESS_NOT_NORMALIZED)", () => {
    const ctx = ctxWithResolution([cand("MEMORY", "b"), cand("MEMORY", "a")]);
    const r = evaluateCognitiveContextReadiness(ctx);
    assert.equal(validateCognitiveContextReadiness(r).ok, true, "canonical form validates");
    const unsorted = { ...r, candidateIds: [...r.candidateIds].reverse() };
    const v = validateCognitiveContextReadiness(unsorted);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.startsWith("READINESS_NOT_NORMALIZED") || e.startsWith("READINESS_HASH_MISMATCH")), JSON.stringify(v.errors));
  });
  test("an evidenceCount that disagrees with candidateIds is refused", () => {
    const forged = { ...ready, evidenceCount: ready.candidateIds.length + 5 };
    assert.equal(validateCognitiveContextReadiness(forged).ok, false);
  });
  test("an unknown state is refused", () => {
    assert.equal(validateCognitiveContextReadiness({ ...ready, state: "APPROVED" }).ok, false);
  });
});
