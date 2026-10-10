// tests/unit/foundation-71-context-resolution.test.mjs
// FOUNDATION-71 — COGNITIVE CONTEXT RESOLUTION & EVIDENCE FUSION (PURE CONTRACT).
// Deterministic, IO-free coverage (mission §21 Unit):
//   * candidate normalization + id derivation + fail-closed validation;
//   * the resolution pipeline order (§8): TENANT filter -> LIFECYCLE filter (§9)
//     -> DEDUP by strongest identity (a GRAPH node never shadows direct evidence,
//     §12) -> STABLE ORDER (tier -> relevance -> id, §8/§14) -> BUDGET cap (§13);
//   * order-independence (§14): the same candidate SET in any insertion order
//     produces the same surviving set, the same order and the same resolutionHash;
//   * fingerprint tamper-evidence + idempotency (the ONE reused F18 hash authority);
//   * the byte-stable CONDITIONAL resolution channel on the CognitiveContext (§15).
// Synthetic candidate data ONLY — no provider, no server, no clock, no PostgreSQL,
// NO retrieval/recall/traversal (resolution != retrieval, mission §5).
import test, { describe } from "node:test";
import assert from "node:assert/strict";

import {
  buildCognitiveContext,
  validateCognitiveContext,
  deriveCandidateId,
  computeResolutionHash,
  isLifecycleEligible,
  finalizeCandidates,
  buildResolutionFromCandidates,
  validateCognitiveContextCandidate,
  validateCognitiveContextResolution,
  validateResolutionBudget,
  CONTEXT_CANDIDATE_TYPES,
  CONTEXT_CANDIDATE_TIERS,
  CONTEXT_CANDIDATE_DEDUP_RANK,
  CONTEXT_RESOLUTION_DEFAULTS,
  CONTEXT_RESOLUTION_MAX,
} from "../../packages/contracts/dist/index.js";

const T = "tenant-A";
const OTHER = "tenant-B";

/** The origin source category carried per candidate type (mirrors the resolver). */
const SOURCE_FOR = {
  PROJECT: "PROJECT",
  CLIENT: "CRM",
  DOCUMENT: "DOCUMENT",
  CONVERSATION: "DATASTORE",
  GRAPH: "GRAPH",
  KNOWLEDGE: "KNOWLEDGE",
  MEMORY: "MEMORY",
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

/** A minimal, complete CognitiveContext draft WITHOUT a resolution (F56 base). */
function baseDraft(overrides = {}) {
  return {
    traceId: "trace-f71-1",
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
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f71-1" },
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

/* ------------------------- contract-shape invariants ----------------------- */
describe("F71-U0 candidate vocabulary is minimal, justified, tier-ordered", () => {
  test("only the 7 justified candidate types exist (mission §6)", () => {
    assert.deepEqual(
      [...CONTEXT_CANDIDATE_TYPES].sort(),
      ["CLIENT", "CONVERSATION", "DOCUMENT", "GRAPH", "KNOWLEDGE", "MEMORY", "PROJECT"],
    );
  });
  test("every candidate type has a tier AND a dedup rank", () => {
    for (const t of CONTEXT_CANDIDATE_TYPES) {
      assert.equal(typeof CONTEXT_CANDIDATE_TIERS[t], "number", `${t} tier`);
      assert.equal(typeof CONTEXT_CANDIDATE_DEDUP_RANK[t], "number", `${t} rank`);
    }
  });
  test("a structural GRAPH node is the LEAST authoritative dedup path (§12)", () => {
    assert.ok(CONTEXT_CANDIDATE_DEDUP_RANK.GRAPH < CONTEXT_CANDIDATE_DEDUP_RANK.PROJECT);
    assert.ok(CONTEXT_CANDIDATE_DEDUP_RANK.GRAPH < CONTEXT_CANDIDATE_DEDUP_RANK.KNOWLEDGE);
    assert.ok(CONTEXT_CANDIDATE_DEDUP_RANK.GRAPH < CONTEXT_CANDIDATE_DEDUP_RANK.MEMORY);
  });
  test("the budget default is strictly inside the hard maximum (§13)", () => {
    assert.ok(CONTEXT_RESOLUTION_DEFAULTS.maxCandidates < CONTEXT_RESOLUTION_MAX.maxCandidates);
  });
});

/* --------------------------- U1: normalization + id ------------------------ */
describe("F71-U1 candidate normalization + identity binding", () => {
  test("a well-formed candidate validates", () => {
    assert.equal(validateCognitiveContextCandidate(cand("PROJECT", "proj_1")).ok, true);
  });
  test("candidateId MUST equal `${type}:${ref}` — a decoupling is refused", () => {
    const bad = { ...cand("PROJECT", "proj_1"), candidateId: "CLIENT:proj_1" };
    assert.equal(validateCognitiveContextCandidate(bad).ok, false);
  });
  test("unknown type / foreign source / out-of-range relevance fail closed", () => {
    assert.equal(validateCognitiveContextCandidate({ ...cand("PROJECT", "p"), type: "WIDGET" }).ok, false);
    assert.equal(validateCognitiveContextCandidate(cand("PROJECT", "p", { source: "MAGIC" })).ok, false);
    assert.equal(validateCognitiveContextCandidate(cand("PROJECT", "p", { relevance: 1.5 })).ok, false);
    assert.equal(validateCognitiveContextCandidate(cand("PROJECT", "p", { relevance: -0.1 })).ok, false);
  });
  test("finalize clamps relevance + binds the id + defaults dedupRef to ref", () => {
    const raw = { ...cand("MEMORY", "mem_1"), relevance: 2, candidateId: "stale", dedupRef: "" };
    const [out] = finalizeCandidates(T, [raw]);
    assert.equal(out.relevance, 1, "clamped to [0,1]");
    assert.equal(out.candidateId, deriveCandidateId("MEMORY", "mem_1"), "id re-bound");
    assert.equal(out.dedupRef, "mem_1", "dedupRef defaults to ref");
  });
});

/* ---------------------------- U2: tenant isolation ------------------------- */
describe("F71-U2 tenant filter fails closed (§10)", () => {
  test("a foreign-tenant candidate is never composed", () => {
    const out = finalizeCandidates(T, [cand("PROJECT", "proj_1"), cand("CLIENT", "lead_9", { tenantId: OTHER })]);
    assert.equal(out.length, 1);
    assert.equal(out[0].type, "PROJECT");
    assert.ok(!out.some((c) => c.tenantId === OTHER), "no cross-tenant leak");
  });
  test("a resolution that carries a foreign candidate is refused by the validator", () => {
    const r = buildResolutionFromCandidates(T, [cand("PROJECT", "proj_1")]);
    const tampered = { ...r, candidates: [...r.candidates, cand("CLIENT", "lead_x", { tenantId: OTHER })] };
    const v = validateCognitiveContextResolution(tampered);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.startsWith("RESOLUTION_TENANT_MISMATCH")), JSON.stringify(v.errors));
  });
});

/* ---------------------------- U3: lifecycle filter ------------------------- */
describe("F71-U3 lifecycle filter — a dead item never re-enters for scoring (§9)", () => {
  test("isLifecycleEligible admits ACTIVE/absent and refuses the rest", () => {
    assert.equal(isLifecycleEligible(null), true);
    assert.equal(isLifecycleEligible("ACTIVE"), true);
    for (const s of ["SUPERSEDED", "INVALID", "DELETED", "ARCHIVED"]) {
      assert.equal(isLifecycleEligible(s), false, `${s} refused`);
    }
  });
  test("a SUPERSEDED memory / DELETED document is dropped BEFORE ranking even at relevance 1", () => {
    const out = finalizeCandidates(T, [
      cand("MEMORY", "mem_dead", { relevance: 1, lifecycle: "SUPERSEDED" }),
      cand("DOCUMENT", "doc_dead", { relevance: 1, lifecycle: "DELETED" }),
      cand("KNOWLEDGE", "chunk_live", { relevance: 0.1, lifecycle: "ACTIVE" }),
    ]);
    const refs = out.map((c) => c.ref);
    assert.deepEqual(refs, ["chunk_live"], "only the ACTIVE, low-relevance item survives");
  });
});

/* ------------------------------- U4: dedup --------------------------------- */
describe("F71-U4 dedup by strongest identity — a GRAPH node never shadows direct evidence (§12)", () => {
  test("a graph node and the direct candidate for the SAME identity collapse to the direct one", () => {
    const out = finalizeCandidates(T, [
      cand("PROJECT", "proj_1", { relevance: 1 }), // direct, dedupRef=proj_1
      cand("GRAPH", "PROJECT:proj_1", { dedupRef: "proj_1", relevance: 0.5 }), // structural, same identity
    ]);
    assert.equal(out.length, 1, "one candidate for the identity");
    assert.equal(out[0].type, "PROJECT", "the DIRECT candidate wins over GRAPH");
  });
  test("an identical knowledge chunk reached twice collapses by content-hash dedupRef", () => {
    const out = finalizeCandidates(T, [
      cand("KNOWLEDGE", "chunk_a", { dedupRef: "hash-111" }),
      cand("KNOWLEDGE", "chunk_a", { dedupRef: "hash-111" }),
    ]);
    assert.equal(out.length, 1);
  });
  test("different identities of the same type are NOT collapsed", () => {
    const out = finalizeCandidates(T, [cand("KNOWLEDGE", "c1", { dedupRef: "h1" }), cand("KNOWLEDGE", "c2", { dedupRef: "h2" })]);
    assert.equal(out.length, 2);
  });
});

/* ---------------------------- U5: deterministic order ---------------------- */
describe("F71-U5 stable resolution order — tier primary, relevance within tier, id tie-break (§8)", () => {
  test("the tier order is PROJECT, CLIENT, DOCUMENT, CONVERSATION, GRAPH, KNOWLEDGE, MEMORY", () => {
    const out = finalizeCandidates(T, [
      cand("MEMORY", "m1"), cand("KNOWLEDGE", "k1"), cand("GRAPH", "g1"),
      cand("CONVERSATION", "c1"), cand("DOCUMENT", "d1"), cand("CLIENT", "cl1"), cand("PROJECT", "p1"),
    ]);
    assert.deepEqual(out.map((c) => c.type), ["PROJECT", "CLIENT", "DOCUMENT", "CONVERSATION", "GRAPH", "KNOWLEDGE", "MEMORY"]);
  });
  test("within one tier, higher relevance ranks first", () => {
    const out = finalizeCandidates(T, [
      cand("KNOWLEDGE", "low", { dedupRef: "hl", relevance: 0.2 }),
      cand("KNOWLEDGE", "high", { dedupRef: "hh", relevance: 0.9 }),
    ]);
    assert.deepEqual(out.map((c) => c.ref), ["high", "low"]);
  });
  test("a full relevance tie breaks deterministically on candidateId", () => {
    const out = finalizeCandidates(T, [cand("KNOWLEDGE", "zeta", { dedupRef: "dz", relevance: 0.5 }), cand("KNOWLEDGE", "alpha", { dedupRef: "da", relevance: 0.5 })]);
    assert.deepEqual(out.map((c) => c.ref), ["alpha", "zeta"]);
  });
});

/* ------------------------------- U6: budget -------------------------------- */
describe("F71-U6 bounded budget — deterministic tail-drop, fail-closed (§13)", () => {
  const many = Array.from({ length: 30 }, (_, i) => cand("KNOWLEDGE", `k${String(i).padStart(2, "0")}`, { dedupRef: `h${i}`, relevance: 0.5 }));
  test("a small budget keeps only the resolved-order prefix", () => {
    const out = finalizeCandidates(T, many, { maxCandidates: 3 });
    assert.equal(out.length, 3);
  });
  test("the default budget caps at CONTEXT_RESOLUTION_DEFAULTS", () => {
    const out = finalizeCandidates(T, many);
    assert.equal(out.length, CONTEXT_RESOLUTION_DEFAULTS.maxCandidates);
  });
  test("an over-max budget input is validated fail-closed", () => {
    assert.equal(validateResolutionBudget({ maxCandidates: CONTEXT_RESOLUTION_MAX.maxCandidates + 1 }).ok, false);
    assert.equal(validateResolutionBudget({ maxCandidates: 0 }).ok, false);
    assert.equal(validateResolutionBudget({ maxCandidates: 5 }).ok, true);
  });
  test("the budget is echoed on the resolution and included in validation", () => {
    const r = buildResolutionFromCandidates(T, many, { maxCandidates: 4 });
    assert.equal(r.budget.maxCandidates, 4);
    assert.equal(r.candidates.length, 4);
    assert.equal(validateCognitiveContextResolution(r).ok, true, JSON.stringify(validateCognitiveContextResolution(r).errors));
  });
});

/* ------------------------ U7: order-independence (§14) --------------------- */
describe("F71-U7 two identical candidate SETS resolve identically in any insertion order (§14)", () => {
  const setA = [
    cand("PROJECT", "proj_1", { relevance: 1 }),
    cand("CLIENT", "lead_1", { relevance: 1 }),
    cand("GRAPH", "CLIENT:lead_1", { dedupRef: "lead_1", relevance: 0.5 }), // dedup with CLIENT
    cand("KNOWLEDGE", "chunk_1", { dedupRef: "hash-1", relevance: 0.6 }),
    cand("MEMORY", "mem_1", { dedupRef: "mem_1", relevance: 0.3 }),
  ];
  const setB = [...setA].reverse();
  const setC = [setA[3], setA[0], setA[4], setA[2], setA[1]];
  test("the surviving set + order + hash are insertion-order independent", () => {
    const ra = buildResolutionFromCandidates(T, setA);
    const rb = buildResolutionFromCandidates(T, setB);
    const rc = buildResolutionFromCandidates(T, setC);
    assert.deepEqual(ra.candidates.map((c) => c.candidateId), rb.candidates.map((c) => c.candidateId), "same order");
    assert.deepEqual(ra.candidates.map((c) => c.candidateId), rc.candidates.map((c) => c.candidateId), "same order (shuffle)");
    assert.equal(ra.resolutionHash, rb.resolutionHash, "same fingerprint");
    assert.equal(ra.resolutionHash, rc.resolutionHash, "same fingerprint (shuffle)");
  });
  test("build is idempotent: re-finalizing a resolution yields the same hash", () => {
    const ra = buildResolutionFromCandidates(T, setA);
    const again = buildResolutionFromCandidates(T, ra.candidates);
    assert.equal(again.resolutionHash, ra.resolutionHash);
    assert.equal(computeResolutionHash(T, again.candidates), ra.resolutionHash);
  });
});

/* -------------------- U8: fingerprint tamper-evidence ---------------------- */
describe("F71-U8 resolutionHash is tamper-evident (single reused F18 authority)", () => {
  test("a mutated candidate breaks the recomputed fingerprint", () => {
    const r = buildResolutionFromCandidates(T, [cand("PROJECT", "proj_1"), cand("KNOWLEDGE", "k1", { dedupRef: "h1", relevance: 0.4 })]);
    assert.equal(validateCognitiveContextResolution(r).ok, true);
    const tampered = {
      ...r,
      candidates: r.candidates.map((c) => (c.type === "KNOWLEDGE" ? { ...c, relevance: 0.99 } : c)),
    };
    const v = validateCognitiveContextResolution(tampered);
    assert.equal(v.ok, false);
    assert.ok(
      v.errors.some((e) => e.startsWith("RESOLUTION_HASH_MISMATCH") || e.startsWith("RESOLUTION_NOT_NORMALIZED")),
      JSON.stringify(v.errors),
    );
  });
  test("a re-ordered (but same-set) candidate array is refused as NOT_NORMALIZED", () => {
    const r = buildResolutionFromCandidates(T, [cand("PROJECT", "p1"), cand("KNOWLEDGE", "k1", { dedupRef: "h1" }), cand("MEMORY", "m1")]);
    const scrambled = { ...r, candidates: [r.candidates[2], r.candidates[0], r.candidates[1]] };
    const v = validateCognitiveContextResolution(scrambled);
    assert.equal(v.ok, false, "a mis-ordered resolution fails closed");
  });
});

/* -------------- U9: conditional resolution channel on context -------------- */
describe("F71-U9 the resolution channel is conditional + byte-stable (§15)", () => {
  const resolution = buildResolutionFromCandidates(T, [cand("PROJECT", "proj_1"), cand("KNOWLEDGE", "k1", { dedupRef: "h1" })]);
  const draftWith = baseDraft({
    resolution,
    provenance: [
      ...baseDraft().provenance,
      { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: `n=${resolution.candidates.length}` },
    ],
  });

  test("no resolution => context has NO resolution key + a stable hash", () => {
    const a = buildCognitiveContext(baseDraft());
    const b = buildCognitiveContext(baseDraft());
    assert.equal(a.ok, true, JSON.stringify(a.issues));
    assert.ok(!("resolution" in a.context), "resolution absent when not supplied");
    assert.equal(a.context.contextHash, b.context.contextHash, "deterministic without resolution");
  });

  test("an EMPTY candidate resolution is NOT attached (byte-identical to no resolution)", () => {
    const empty = buildResolutionFromCandidates(T, []);
    const withEmpty = buildCognitiveContext(baseDraft({ resolution: empty }));
    const plain = buildCognitiveContext(baseDraft());
    assert.equal(withEmpty.ok, true, JSON.stringify(withEmpty.issues));
    assert.ok(!("resolution" in withEmpty.context), "an empty resolution never enters the core");
    assert.equal(withEmpty.context.contextHash, plain.context.contextHash);
  });

  test("a non-empty resolution enters the core, changes the hash deterministically, validates", () => {
    const withRes = buildCognitiveContext(draftWith);
    assert.equal(withRes.ok, true, JSON.stringify(withRes.issues));
    assert.ok(withRes.context.resolution, "resolution channel present");
    assert.equal(withRes.context.resolution.candidates.length, 2);
    const plain = buildCognitiveContext(baseDraft());
    assert.notEqual(withRes.context.contextHash, plain.context.contextHash, "a resolution moves the hash");
    const again = buildCognitiveContext(draftWith);
    assert.equal(withRes.context.contextHash, again.context.contextHash, "deterministic fingerprint");
    assert.equal(validateCognitiveContext(withRes.context).ok, true);
    assert.equal(validateCognitiveContextResolution(withRes.context.resolution).ok, true);
  });

  test("resolution state A vs state B => different deterministic hashes", () => {
    const other = baseDraft({
      resolution: buildResolutionFromCandidates(T, [cand("PROJECT", "proj_2"), cand("KNOWLEDGE", "k9", { dedupRef: "h9" })]),
      provenance: [...baseDraft().provenance, { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: "n=2" }],
    });
    const ca = buildCognitiveContext(draftWith).context;
    const cb = buildCognitiveContext(other).context;
    assert.notEqual(ca.contextHash, cb.contextHash, "a different resolution changes the hash");
  });
});
