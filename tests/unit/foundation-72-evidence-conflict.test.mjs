// tests/unit/foundation-72-evidence-conflict.test.mjs
// FOUNDATION-72 — COGNITIVE EVIDENCE CONFLICT & UNCERTAINTY (PURE CONTRACT).
// Deterministic, IO-free coverage (mission §19 Unit):
//   * the minimal conflict vocabulary (UNRESOLVED + VALUE_INCOMPATIBLE) — §7;
//   * deterministic conflict detection over EXPLICIT structured value assertions
//     (same subject + same property + incompatible normalized values) — §6;
//   * compatible values + no-conflict + single-assertion produce NOTHING;
//   * multiple conflicts, deterministic identity + canonical ordering;
//   * provenance retained per side (answerable without a model) — §8;
//   * tenant fail-closed (a conflict NEVER spans tenants) — §14;
//   * lifecycle-aware (a SUPERSEDED side leaves the eligible pool; the conflict
//     recomputes away; durable history untouched) — §15;
//   * determinism + order-independence + idempotent canonicalization — §9;
//   * fail-closed validators (forged id / tampered hash / malformed conflict);
//   * the byte-stable CONDITIONAL conflict channel on the CognitiveContext — §11.
// Synthetic candidate data ONLY — no provider, no server, no clock, no PostgreSQL,
// NO semantic parsing, NO LLM (a conflict is never resolved by a model, §4/§13).
import test, { describe } from "node:test";
import assert from "node:assert/strict";

import {
  buildCognitiveContext,
  validateCognitiveContext,
  deriveCandidateId,
  buildResolutionFromCandidates,
  // FOUNDATION-72 surface -----------------------------------------------------
  detectConflicts,
  buildConflictView,
  finalizeConflicts,
  deriveConflictId,
  computeConflictHash,
  validateCognitiveEvidenceConflict,
  validateCognitiveContextConflicts,
  CONTEXT_CONFLICT_STATUSES,
  CONTEXT_CONFLICT_TYPES,
  CONTEXT_ASSERTION_KEYS,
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

/** A MEMORY candidate carrying an EXPLICIT structured value assertion. */
function assertion(ref, subject, property, value, o = {}) {
  return cand("MEMORY", ref, {
    ...o,
    dedupRef: o.dedupRef ?? ref,
    metadata: { kind: "FACT", subject, property, value },
  });
}

/** A minimal, complete CognitiveContext draft WITHOUT conflicts (F56/F71 base). */
function baseDraft(overrides = {}) {
  return {
    traceId: "trace-f72-1",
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
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f72-1" },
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

/* --------------------------- F72 vocabulary (§7) --------------------------- */
describe("F72-U0 the conflict vocabulary is minimal + honest", () => {
  test("the ONLY conflict status is UNRESOLVED (a conflict is never resolved, §7)", () => {
    assert.deepEqual([...CONTEXT_CONFLICT_STATUSES], ["UNRESOLVED"]);
  });
  test("the ONLY conflict type is the structurally-verifiable VALUE_INCOMPATIBLE (§7)", () => {
    assert.deepEqual([...CONTEXT_CONFLICT_TYPES], ["VALUE_INCOMPATIBLE"]);
  });
  test("the reserved assertion metadata keys are subject/property/value", () => {
    assert.equal(CONTEXT_ASSERTION_KEYS.subject, "subject");
    assert.equal(CONTEXT_ASSERTION_KEYS.property, "property");
    assert.equal(CONTEXT_ASSERTION_KEYS.value, "value");
  });
});

/* ----------------------- F72-U1 detection (incompatible) ------------------- */
describe("F72-U1 a conflict fires only on same subject+property with incompatible values", () => {
  test("two ACTIVE assertions with different values => ONE UNRESOLVED conflict", () => {
    const conflicts = detectConflicts(T, [
      assertion("m1", "budget", "amount", 15000),
      assertion("m2", "budget", "amount", 25000),
    ]);
    assert.equal(conflicts.length, 1);
    const k = conflicts[0];
    assert.equal(k.status, "UNRESOLVED");
    assert.equal(k.conflictType, "VALUE_INCOMPATIBLE");
    assert.equal(k.subject, "budget");
    assert.equal(k.property, "amount");
    assert.deepEqual([...k.values], ["15000", "25000"]); // sorted distinct
    assert.deepEqual([...k.candidateIds], ["MEMORY:m1", "MEMORY:m2"]); // sorted
  });

  test("compatible values (identical) => NO conflict", () => {
    const conflicts = detectConflicts(T, [
      assertion("m1", "budget", "amount", 15000),
      assertion("m2", "budget", "amount", 15000),
    ]);
    assert.equal(conflicts.length, 0, "the same value asserted twice is not a conflict");
  });

  test("a candidate WITHOUT a complete assertion never participates (no magic)", () => {
    const conflicts = detectConflicts(T, [
      assertion("m1", "budget", "amount", 15000),
      cand("MEMORY", "m2", { metadata: { kind: "FACT" } }), // no assertion keys
      cand("MEMORY", "m3", { metadata: { subject: "budget", property: "amount" } }), // no value
      cand("MEMORY", "m4", { metadata: { subject: "budget", property: "amount", value: "" } }), // empty value
    ]);
    assert.equal(conflicts.length, 0, "a single assertion with no comparable peer is not a conflict");
  });
});

/* ------------------------ F72-U2 no-conflict / empty view ------------------ */
describe("F72-U2 a no-conflict collection yields an EMPTY but valid view", () => {
  test("an empty candidate pool => empty conflicts + a defined conflictHash", () => {
    const v = buildConflictView(T, []);
    assert.deepEqual(v.conflicts, []);
    assert.equal(typeof v.conflictHash, "string");
    assert.equal(validateCognitiveContextConflicts(v).ok, true, "an empty view still validates");
  });
  test("a single assertion (no peer) => empty view", () => {
    const v = buildConflictView(T, [assertion("m1", "x", "y", 1)]);
    assert.equal(v.conflicts.length, 0);
  });
});

/* --------------------------- F72-U3 multiple conflicts --------------------- */
describe("F72-U3 multiple conflicts are canonical-ordered by (subject, property)", () => {
  test("two conflicting slots produce two ordered conflicts", () => {
    const v = buildConflictView(T, [
      assertion("a1", "zeta", "p", 1),
      assertion("a2", "zeta", "p", 2),
      assertion("b1", "alpha", "p", 10),
      assertion("b2", "alpha", "p", 20),
    ]);
    assert.equal(v.conflicts.length, 2);
    assert.equal(v.conflicts[0].subject, "alpha");
    assert.equal(v.conflicts[1].subject, "zeta");
  });
  test("same subject, different property are SEPARATE conflicts", () => {
    const v = buildConflictView(T, [
      assertion("a1", "budget", "amount", 1),
      assertion("a2", "budget", "amount", 2),
      assertion("b1", "budget", "currency", "EUR"),
      assertion("b2", "budget", "currency", "USD"),
    ]);
    assert.equal(v.conflicts.length, 2);
    assert.deepEqual(v.conflicts.map((k) => k.property).sort(), ["amount", "currency"]);
  });
});

/* --------------------- F72-U4 deterministic conflict identity -------------- */
describe("F72-U4 a conflict id is content-bound and tamper-evident", () => {
  test("conflictId equals deriveConflictId over the canonical core", () => {
    const [k] = detectConflicts(T, [assertion("m1", "s", "p", 1), assertion("m2", "s", "p", 2)]);
    assert.equal(k.conflictId, deriveConflictId(T, "s", "p", [...k.candidateIds], [...k.values]));
  });
  test("a flipped value invalidates the carried conflictId", () => {
    const [k] = detectConflicts(T, [assertion("m1", "s", "p", 1), assertion("m2", "s", "p", 2)]);
    const forged = { ...k, values: ["1", "999"] };
    const v = validateCognitiveEvidenceConflict(forged);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.startsWith("CONFLICT_ID_MISMATCH")), JSON.stringify(v.errors));
  });
});

/* ------------------------- F72-U5 provenance retained ---------------------- */
describe("F72-U5 a conflict retains the provenance of every side (§8)", () => {
  test("the conflict provenance carries both sides' traces, sorted + de-duplicated", () => {
    const conflicts = detectConflicts(T, [
      assertion("m1", "s", "p", 1, { provenance: "memory=m1 hash=aaa" }),
      assertion("m2", "s", "p", 2, { provenance: "memory=m2 hash=bbb" }),
    ]);
    assert.deepEqual([...conflicts[0].provenance], ["memory=m1 hash=aaa", "memory=m2 hash=bbb"]);
  });
});

/* -------------------------- F72-U6 tenant isolation ----------------------- */
describe("F72-U6 a conflict NEVER spans tenants (fail-closed, §14)", () => {
  test("tenant-A assertions conflict only with tenant-A; foreign peers are ignored", () => {
    const pool = [
      assertion("a1", "budget", "amount", 15000),
      assertion("a2", "budget", "amount", 25000),
      assertion("b1", "budget", "amount", 99999, { tenantId: OTHER }),
    ];
    const forA = buildConflictView(T, pool);
    assert.equal(forA.conflicts.length, 1);
    assert.deepEqual([...forA.conflicts[0].candidateIds], ["MEMORY:a1", "MEMORY:a2"], "never a foreign candidateId");
    assert.ok(!forA.conflicts[0].values.includes("99999"), "the foreign value never leaks in");
  });
  test("a single foreign assertion alone yields no conflict for the local tenant", () => {
    const v = buildConflictView(T, [assertion("b1", "budget", "amount", 99999, { tenantId: OTHER })]);
    assert.equal(v.conflicts.length, 0);
  });
});

/* ------------------------ F72-U7 lifecycle awareness (§15) ----------------- */
describe("F72-U7 a SUPERSEDED side leaves the eligible pool; the conflict recomputes", () => {
  test("ACTIVE + SUPERSEDED different values => NO conflict (only one eligible value)", () => {
    const conflicts = detectConflicts(T, [
      assertion("m1", "s", "p", 1),
      assertion("m2", "s", "p", 2, { lifecycle: "SUPERSEDED" }),
    ]);
    assert.equal(conflicts.length, 0, "a superseded assertion cannot sustain a conflict (§9)");
  });
  test("ACTIVE + ACTIVE + SUPERSEDED => conflict over the two ACTIVE values only", () => {
    const conflicts = detectConflicts(T, [
      assertion("m1", "s", "p", 1),
      assertion("m2", "s", "p", 2),
      assertion("m3", "s", "p", 3, { lifecycle: "DELETED" }),
    ]);
    assert.equal(conflicts.length, 1);
    assert.deepEqual([...conflicts[0].values], ["1", "2"], "the DELETED value is excluded");
    assert.ok(!conflicts[0].candidateIds.includes("MEMORY:m3"));
  });
});

/* --------------------- F72-U8 determinism + order independence ------------- */
describe("F72-U8 the conflict view is deterministic and order-independent (§9)", () => {
  const pool = [
    assertion("m1", "budget", "amount", 15000),
    assertion("m2", "budget", "amount", 25000),
    assertion("c1", "phase", "status", "draft"),
    assertion("c2", "phase", "status", "final"),
  ];
  test("reversing / shuffling insertion order yields an identical conflictHash", () => {
    const forward = buildConflictView(T, pool);
    const reversed = buildConflictView(T, [...pool].reverse());
    assert.equal(forward.conflictHash, reversed.conflictHash);
    assert.deepEqual(forward.conflicts.map((k) => k.conflictId), reversed.conflicts.map((k) => k.conflictId));
  });
  test("finalizeConflicts is idempotent", () => {
    const once = finalizeConflicts(T, detectConflicts(T, pool));
    const twice = finalizeConflicts(T, once);
    assert.deepEqual(twice, once);
  });
});

/* ------------------------ F72-U9 fail-closed validators -------------------- */
describe("F72-U9 malformed / tampered conflict data fails closed", () => {
  test("a conflict with < 2 values or < 2 candidateIds is refused", () => {
    const k = detectConflicts(T, [assertion("m1", "s", "p", 1), assertion("m2", "s", "p", 2)])[0];
    assert.equal(validateCognitiveEvidenceConflict({ ...k, values: ["1"] }).ok, false);
    assert.equal(validateCognitiveEvidenceConflict({ ...k, candidateIds: ["MEMORY:m1"] }).ok, false);
  });
  test("an unsorted inner array is refused as NOT_NORMALIZED", () => {
    const k = detectConflicts(T, [assertion("m1", "s", "p", 2), assertion("m2", "s", "p", 1)])[0];
    const unsorted = { ...k, values: [...k.values].reverse() };
    const v = validateCognitiveEvidenceConflict(unsorted);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.startsWith("CONFLICT_NOT_NORMALIZED") || e.startsWith("CONFLICT_ID_MISMATCH")), JSON.stringify(v.errors));
  });
  test("an unknown status / type is refused", () => {
    const k = detectConflicts(T, [assertion("m1", "s", "p", 1), assertion("m2", "s", "p", 2)])[0];
    assert.equal(validateCognitiveEvidenceConflict({ ...k, status: "RESOLVED" }).ok, false);
    assert.equal(validateCognitiveEvidenceConflict({ ...k, conflictType: "SEMANTIC" }).ok, false);
  });
  test("a tampered view conflictHash is refused", () => {
    const v = buildConflictView(T, [assertion("m1", "s", "p", 1), assertion("m2", "s", "p", 2)]);
    assert.equal(validateCognitiveContextConflicts({ ...v, conflictHash: "f".repeat(64) }).ok, false);
  });
  test("a mis-ordered view conflict set is refused as NOT_NORMALIZED", () => {
    const v = buildConflictView(T, [
      assertion("a1", "zeta", "p", 1), assertion("a2", "zeta", "p", 2),
      assertion("b1", "alpha", "p", 10), assertion("b2", "alpha", "p", 20),
    ]);
    assert.equal(v.conflicts.length, 2);
    const scrambled = { ...v, conflicts: [v.conflicts[1], v.conflicts[0]] };
    const r = validateCognitiveContextConflicts(scrambled);
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.startsWith("CONFLICTS_NOT_NORMALIZED")), JSON.stringify(r.errors));
  });
  test("a cross-tenant conflict inside the view is refused", () => {
    const v = buildConflictView(T, [assertion("m1", "s", "p", 1), assertion("m2", "s", "p", 2)]);
    const foreign = { ...v, conflicts: [{ ...v.conflicts[0], tenantId: OTHER }] };
    const r = validateCognitiveContextConflicts(foreign);
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.startsWith("CONFLICT_TENANT_MISMATCH")), JSON.stringify(r.errors));
  });
});

/* -------- F72-U10 conditional, byte-stable conflict channel on context ----- */
describe("F72-U10 the conflict channel is conditional + byte-stable (§11)", () => {
  const conflicts = buildConflictView(T, [assertion("m1", "budget", "amount", 15000), assertion("m2", "budget", "amount", 25000)]);
  const draftWith = baseDraft({
    conflicts,
    provenance: [
      ...baseDraft().provenance,
      { field: "conflicts", source: "DERIVED", kind: "DERIVED", ref: `k=${conflicts.conflicts.length}` },
    ],
  });

  test("no conflicts => context has NO conflicts key + a stable hash", () => {
    const a = buildCognitiveContext(baseDraft());
    const b = buildCognitiveContext(baseDraft());
    assert.equal(a.ok, true, JSON.stringify(a.issues));
    assert.ok(!("conflicts" in a.context), "conflicts absent when not supplied");
    assert.equal(a.context.contextHash, b.context.contextHash);
  });

  test("an EMPTY conflict view is NOT attached (byte-identical to no conflicts)", () => {
    const empty = buildConflictView(T, []);
    const withEmpty = buildCognitiveContext(baseDraft({ conflicts: empty }));
    const plain = buildCognitiveContext(baseDraft());
    assert.equal(withEmpty.ok, true, JSON.stringify(withEmpty.issues));
    assert.ok(!("conflicts" in withEmpty.context), "an empty conflict view never enters the core");
    assert.equal(withEmpty.context.contextHash, plain.context.contextHash, "F71 context == F72 no-conflict context, byte-for-byte");
  });

  test("a non-empty conflict enters the core, moves the hash, and validates", () => {
    const withConf = buildCognitiveContext(draftWith);
    assert.equal(withConf.ok, true, JSON.stringify(withConf.issues));
    assert.ok(withConf.context.conflicts, "conflict channel present");
    assert.equal(withConf.context.conflicts.conflicts.length, 1);
    assert.equal(withConf.context.conflicts.conflicts[0].status, "UNRESOLVED");
    const plain = buildCognitiveContext(baseDraft());
    assert.notEqual(withConf.context.contextHash, plain.context.contextHash, "a conflict moves the hash");
    const again = buildCognitiveContext(draftWith);
    assert.equal(withConf.context.contextHash, again.context.contextHash, "deterministic fingerprint");
    assert.equal(validateCognitiveContext(withConf.context).ok, true);
    assert.equal(validateCognitiveContextConflicts(withConf.context.conflicts).ok, true);
  });

  test("conflict state A vs conflict state B => different deterministic hashes", () => {
    const other = baseDraft({
      conflicts: buildConflictView(T, [assertion("n1", "phase", "status", "draft"), assertion("n2", "phase", "status", "final")]),
      provenance: [...baseDraft().provenance, { field: "conflicts", source: "DERIVED", kind: "DERIVED", ref: "k=1" }],
    });
    const a = buildCognitiveContext(draftWith);
    const b = buildCognitiveContext(other);
    assert.equal(a.ok && b.ok, true);
    assert.notEqual(a.context.contextHash, b.context.contextHash);
  });

  test("a context may carry BOTH a resolution and a conflict view together", () => {
    const both = baseDraft({
      resolution: buildResolutionFromCandidates(T, [cand("PROJECT", "proj_1"), assertion("m1", "s", "p", 1), assertion("m2", "s", "p", 2)]),
      conflicts: buildConflictView(T, [assertion("m1", "s", "p", 1), assertion("m2", "s", "p", 2)]),
      provenance: [
        ...baseDraft().provenance,
        { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: "n=3" },
        { field: "conflicts", source: "DERIVED", kind: "DERIVED", ref: "k=1" },
      ],
    });
    const r = buildCognitiveContext(both);
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    assert.ok(r.context.resolution && r.context.conflicts);
    assert.equal(validateCognitiveContext(r.context).ok, true);
  });

  test("NO silent resolution: the conflict keeps BOTH sides visible (never drops a value)", () => {
    const v = buildConflictView(T, [assertion("m1", "s", "p", 1), assertion("m2", "s", "p", 2), assertion("m3", "s", "p", 3)]);
    assert.equal(v.conflicts[0].values.length, 3, "all three incompatible values remain represented (§4/§10)");
    assert.equal(v.conflicts[0].candidateIds.length, 3);
    assert.equal(v.conflicts[0].status, "UNRESOLVED");
  });
});
