// tests/unit/foundation-74-objective-conflict-scope.test.mjs
// FOUNDATION-74 — STRUCTURED COGNITIVE OBJECTIVE & CONFLICT SCOPE (PURE CONTRACT).
// Deterministic, IO-free coverage (mission §17 Unit):
//   * the minimal scope vocabulary (RELEVANT / IRRELEVANT / UNKNOWN) — §7;
//   * a content-bound objective identity (reuse of the ONE F18 hashContent) — §10;
//   * a RELEVANT conflict still BLOCKS; an explicitly OUT-OF-SCOPE conflict does NOT
//     block THIS objective; an INDETERMINATE one BLOCKS (fail-closed) — §8/§9;
//   * scoping NEVER removes or resolves a conflict (the full conflictIds persists) — §7;
//   * determinism + order-independence + hash binding across permutations;
//   * a result computed for objective A is NEVER accepted for objective B — §10;
//   * a FORGED scope (relevant -> irrelevant) or a forged READY is detectable — §8/§11;
//   * TENANT fail-closed (a foreign objective can never make a tenant READY) — §11;
//   * the NO-OBJECTIVE path is BYTE-IDENTICAL to the pre-F74 (== F73) behaviour.
// Synthetic candidate/conflict data ONLY — no provider, no server, no clock, no SQL,
// NO semantic parsing, NO LLM (scope is never a truth verdict, §2/§6/§14).
import test, { describe } from "node:test";
import assert from "node:assert/strict";

import {
  buildCognitiveContext,
  deriveCandidateId,
  buildResolutionFromCandidates,
  buildConflictView,
  // FOUNDATION-73 surface (the objective-aware extension lives here) -------------
  evaluateCognitiveContextReadiness,
  validateCognitiveContextReadiness,
  // FOUNDATION-74 surface -------------------------------------------------------
  buildCognitiveObjective,
  deriveObjectiveId,
  computeObjectiveHash,
  scopeConflictsToObjective,
  blockingConflictIds,
  validateCognitiveObjective,
  validateCognitiveConflictScope,
  verifyReadinessForObjective,
  CONFLICT_SCOPE_RESULTS,
  CONFLICT_SCOPE_REASONS,
} from "../../packages/contracts/dist/index.js";

const T = "tenant-A";
const OTHER = "tenant-B";

const SOURCE_FOR = {
  PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT",
  CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY",
};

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

function baseDraft(overrides = {}) {
  return {
    traceId: "trace-f74-1",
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
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f74-1" },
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

/** Build a valid context carrying resolution + conflicts over the given assertions. */
function ctxWith(assertions) {
  const resolution = buildResolutionFromCandidates(T, assertions);
  const conflicts = buildConflictView(T, assertions);
  const draft = baseDraft({
    resolution,
    conflicts: conflicts.conflicts.length > 0 ? conflicts : undefined,
    provenance: [
      ...baseDraft().provenance,
      { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: `n=${resolution.candidates.length}` },
      ...(conflicts.conflicts.length > 0 ? [{ field: "conflicts", source: "DERIVED", kind: "DERIVED", ref: `k=${conflicts.conflicts.length}` }] : []),
    ],
  });
  const built = buildCognitiveContext(draft);
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}

/** The database/vendor slot conflict (a NON-budget slot). */
const DB = [assertion("m1", "atlas.database", "vendor", "PostgreSQL"), assertion("m2", "atlas.database", "vendor", "MySQL")];
/** The budget/total slot conflict (a budget slot). */
const BUD = [assertion("m3", "atlas.budget", "total", "100"), assertion("m4", "atlas.budget", "total", "200")];

const objBudget = () => buildCognitiveObjective({ tenantId: T, taskType: "report", subject: "budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
const objOther = () => buildCognitiveObjective({ tenantId: T, taskType: "report", subject: "documents", slots: [{ subject: "atlas.doc", property: "title" }], scopeIsExhaustive: true });
const objNonExhaustive = () => buildCognitiveObjective({ tenantId: T, taskType: "report", subject: "budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: false });

/* ----------------------- F74-U0 vocabulary + identity ---------------------- */
describe("F74-U0 the scope vocabulary is minimal + the objective identity is content-bound (§7/§10)", () => {
  test("exactly three scope results + the deterministic reasons", () => {
    assert.deepEqual([...CONFLICT_SCOPE_RESULTS], ["RELEVANT", "IRRELEVANT", "UNKNOWN"]);
    assert.ok(CONFLICT_SCOPE_REASONS.includes("SLOT_MATCH") && CONFLICT_SCOPE_REASONS.includes("OUT_OF_EXHAUSTIVE_SCOPE"));
  });
  test("objectiveId is content-bound + order-independent over slots (ONE F18 hash)", () => {
    const a = buildCognitiveObjective({ tenantId: T, taskType: "report", subject: "x", slots: [{ subject: "s2", property: "p2" }, { subject: "s1", property: "p1" }], scopeIsExhaustive: true });
    const b = buildCognitiveObjective({ tenantId: T, taskType: "report", subject: "x", slots: [{ subject: "s1", property: "p1" }, { subject: "s2", property: "p2" }], scopeIsExhaustive: true });
    assert.equal(a.objectiveId, b.objectiveId, "slot insertion order does not change the identity");
    assert.equal(a.objectiveId, deriveObjectiveId(a), "objectiveId re-derives from the canonical core");
    assert.equal(deriveObjectiveId(a), `objective_${computeObjectiveHash(a)}`, "id is the ONE hash over the core");
  });
});

/* ------------------------ F74-U1 objective validation ---------------------- */
describe("F74-U1 a valid objective validates; a malformed one fails closed (§6)", () => {
  test("a well-formed objective validates ok", () => {
    assert.equal(validateCognitiveObjective(objBudget(), T).ok, true);
  });
  test("empty taskType / subject / slot is refused; cross-tenant expected fails", () => {
    const bad = buildCognitiveObjective({ tenantId: T, taskType: "", subject: "x", slots: [], scopeIsExhaustive: true });
    assert.equal(validateCognitiveObjective(bad).ok, false, "empty taskType invalid");
    assert.equal(validateCognitiveObjective(objBudget(), OTHER).ok, false, "expectedTenantId mismatch");
    const forgedId = { ...objBudget(), objectiveId: "objective_deadbeef" };
    assert.ok(validateCognitiveObjective(forgedId).errors.some((e) => e.startsWith("OBJECTIVE_ID_MISMATCH")), "forged id caught");
  });
});

/* ------------------- F74-U2 a RELEVANT conflict still BLOCKS --------------- */
describe("F74-U2 a conflict relevant to the objective blocks readiness (§8 rule 1)", () => {
  test("budget objective over a budget conflict => RELEVANT => BLOCKED_CONFLICT", () => {
    const ctx = ctxWith(BUD);
    const view = scopeConflictsToObjective(ctx.conflicts, objBudget());
    assert.equal(view.scopes[0].scope, "RELEVANT");
    assert.equal(view.scopes[0].reason, "SLOT_MATCH");
    const r = evaluateCognitiveContextReadiness(ctx, objBudget());
    assert.equal(r.state, "BLOCKED_CONFLICT");
    assert.deepEqual([...r.blockingConflictIds], [...r.conflictIds], "the relevant conflict is the blocking one");
    assert.equal(validateCognitiveContextReadiness(r, T).ok, true);
  });
});

/* ------- F74-U3 an explicitly OUT-OF-SCOPE conflict does NOT block -------- */
describe("F74-U3 an out-of-scope conflict is set aside for THIS objective only (§8 rule 2)", () => {
  test("a documents objective over a budget conflict => IRRELEVANT => READY (with evidence)", () => {
    const ctx = ctxWith(BUD);
    const view = scopeConflictsToObjective(ctx.conflicts, objOther());
    assert.equal(view.scopes[0].scope, "IRRELEVANT");
    assert.equal(view.scopes[0].reason, "OUT_OF_EXHAUSTIVE_SCOPE");
    assert.deepEqual(blockingConflictIds(view), [], "an irrelevant conflict blocks nothing");
    const r = evaluateCognitiveContextReadiness(ctx, objOther());
    assert.equal(r.state, "READY", "the only conflict is explicitly out of scope");
    assert.equal(r.conflictIds.length, 1, "the conflict is STILL DETECTED (not removed / not resolved)");
    assert.deepEqual([...r.blockingConflictIds], [], "and is NOT counted as blocking");
    assert.equal(validateCognitiveContextReadiness(r, T).ok, true);
  });
});

/* ---------- F74-U4 an INDETERMINATE / absent objective FAILS CLOSED -------- */
describe("F74-U4 an indeterminate scope blocks; an absent objective == pre-F74 (§8 rules 3/4)", () => {
  test("a non-exhaustive objective that does not cover the conflict slot => UNKNOWN => BLOCKED", () => {
    const ctx = ctxWith(BUD);
    const nonCovering = buildCognitiveObjective({ tenantId: T, taskType: "r", subject: "x", slots: [{ subject: "other", property: "p" }], scopeIsExhaustive: false });
    const view = scopeConflictsToObjective(ctx.conflicts, nonCovering);
    assert.equal(view.scopes[0].scope, "UNKNOWN");
    assert.equal(view.scopes[0].reason, "NON_EXHAUSTIVE_OBJECTIVE");
    assert.equal(evaluateCognitiveContextReadiness(ctx, nonCovering).state, "BLOCKED_CONFLICT", "an indeterminate scope blocks");
  });
  test("NO objective => NO_OBJECTIVE UNKNOWN, every conflict blocks (byte-identical to F73)", () => {
    const ctx = ctxWith(BUD);
    const view = scopeConflictsToObjective(ctx.conflicts, null);
    assert.equal(view.objectiveId, null, "no usable objective");
    assert.equal(view.scopes[0].scope, "UNKNOWN");
    assert.equal(view.scopes[0].reason, "NO_OBJECTIVE");
    const withNull = evaluateCognitiveContextReadiness(ctx, null);
    const legacy = evaluateCognitiveContextReadiness(ctx);
    assert.equal(withNull.readinessHash, legacy.readinessHash, "null objective is the exact pre-F74 path");
    assert.ok(!("objectiveId" in legacy), "the no-objective readiness carries NO objective field");
    assert.equal(withNull.state, "BLOCKED_CONFLICT");
  });
});

/* --------------- F74-U5 multiple conflicts, one relevant ------------------- */
describe("F74-U5 multiple conflicts with different scopes (§8/§9)", () => {
  test("a budget objective over a budget + a database conflict => the budget one blocks, the db one is out of scope", () => {
    const ctx = ctxWith([...DB, ...BUD]);
    assert.equal(ctx.conflicts.conflicts.length, 2, "two distinct slots detected");
    const view = scopeConflictsToObjective(ctx.conflicts, objBudget());
    const kinds = view.scopes.map((s) => s.scope).sort();
    assert.ok(kinds.includes("RELEVANT") && kinds.includes("IRRELEVANT"), "one budget conflict relevant, one database conflict out of scope");
    const r = evaluateCognitiveContextReadiness(ctx, objBudget());
    assert.equal(r.state, "BLOCKED_CONFLICT", "at least one relevant conflict blocks");
    assert.equal(r.conflictIds.length, 2, "both conflicts remain detected");
    assert.equal(r.blockingConflictIds.length, 1, "only the relevant one blocks");
    assert.equal(validateCognitiveContextReadiness(r, T).ok, true);
  });
});

/* ------------------------ F74-U6 determinism ------------------------------- */
describe("F74-U6 the scope + readiness are deterministic and order-independent (§13)", () => {
  test("repeated evaluation yields the same scopeHash + readinessHash", () => {
    const ctx = ctxWith([...DB, ...BUD]);
    const o = objBudget();
    const v1 = scopeConflictsToObjective(ctx.conflicts, o);
    const v2 = scopeConflictsToObjective(ctx.conflicts, o);
    assert.equal(v1.scopeHash, v2.scopeHash);
    const r1 = evaluateCognitiveContextReadiness(ctx, o);
    const r2 = evaluateCognitiveContextReadiness(ctx, o);
    assert.equal(r1.readinessHash, r2.readinessHash);
    // insertion order of assertions does not change the derived conflict set
    const ctxShuffled = ctxWith([...BUD, ...DB]);
    assert.equal(evaluateCognitiveContextReadiness(ctxShuffled, o).readinessHash, r1.readinessHash);
  });
});

/* ---------------- F74-U7 objective/hash identity integrity ----------------- */
describe("F74-U7 a result for objective A is never accepted for objective B (§10)", () => {
  test("modifying the objective (slots / exhaustive / tenant) changes the identity + hash", () => {
    const ctx = ctxWith(BUD);
    const a = objBudget();
    const b = objOther();
    const ra = evaluateCognitiveContextReadiness(ctx, a);
    const rb = evaluateCognitiveContextReadiness(ctx, b);
    assert.notEqual(a.objectiveId, b.objectiveId);
    assert.notEqual(ra.readinessHash, rb.readinessHash, "different objective => different readiness fingerprint");
    // readiness computed for A fails verification under B
    const v = verifyReadinessForObjective(ctx, ra, b);
    assert.equal(v.ok, false, "an A-scoped result is not valid for B");
    assert.ok(v.errors.some((e) => e.startsWith("READINESS_")));
  });
  test("a tampered scopeHash / readinessHash is caught", () => {
    const ctx = ctxWith(BUD);
    const view = scopeConflictsToObjective(ctx.conflicts, objBudget());
    const tampered = { ...view, scopeHash: "0".repeat(64) };
    assert.ok(validateCognitiveConflictScope(tampered, objBudget(), ctx.conflicts, T).errors.includes("SCOPE_HASH_MISMATCH: scopeHash does not match the recomputed canonical core"));
    const r = evaluateCognitiveContextReadiness(ctx, objBudget());
    assert.equal(validateCognitiveContextReadiness({ ...r, readinessHash: "f".repeat(64) }, T).ok, false);
  });
});

/* -------------------- F74-U8 forged scope fails closed --------------------- */
describe("F74-U8 a forged scope / forged READY is detectable (§8 rule 6, §11)", () => {
  test("claiming a RELEVANT conflict is IRRELEVANT is rejected by re-derivation", () => {
    const ctx = ctxWith(BUD);
    const o = objBudget();
    const honest = scopeConflictsToObjective(ctx.conflicts, o);
    const forged = { ...honest, scopes: honest.scopes.map((s) => ({ ...s, scope: "IRRELEVANT", reason: "OUT_OF_EXHAUSTIVE_SCOPE" })) };
    const v = validateCognitiveConflictScope(forged, o, ctx.conflicts, T);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.startsWith("SCOPE_RESULT_MISMATCH")), "a relevant conflict cannot be forged as irrelevant");
  });
  test("a forged READY that empties blockingConflictIds over a relevant conflict fails", () => {
    const ctx = ctxWith(BUD);
    const o = objBudget();
    const r = evaluateCognitiveContextReadiness(ctx, o);
    // A forger fabricates a READY that empties blockingConflictIds. Internally that is
    // SELF-CONSISTENT (READY over 0 blocking) — the plain validator cannot see the truth
    // without the objective + conflicts; it only catches the un-recomputed hash. This is
    // EXACTLY why verifyReadinessForObjective re-derives from the objective + conflicts.
    const forgedReady = { ...r, state: "READY", blockingConflictIds: [] };
    assert.ok(validateCognitiveContextReadiness(forgedReady, T).errors.some((e) => e.startsWith("READINESS_HASH_MISMATCH")), "an un-recomputed forgery fails on hash binding");
    assert.equal(verifyReadinessForObjective(ctx, forgedReady, o).ok, false, "objective re-derivation catches even a re-hashed forgery");
  });
});

/* ------------------- F74-U9 tenant isolation fail-closed ------------------- */
describe("F74-U9 a foreign objective / conflict never makes a tenant READY (§11)", () => {
  test("an objective from another tenant scopes every conflict UNKNOWN => still BLOCKED", () => {
    const ctx = ctxWith(BUD);
    const foreign = buildCognitiveObjective({ tenantId: OTHER, taskType: "report", subject: "budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
    const view = scopeConflictsToObjective(ctx.conflicts, foreign);
    assert.equal(view.scopes[0].scope, "UNKNOWN");
    assert.equal(view.scopes[0].reason, "TENANT_MISMATCH");
    const r = evaluateCognitiveContextReadiness(ctx, foreign);
    assert.equal(r.state, "BLOCKED_CONFLICT", "a foreign objective cannot unblock");
    assert.equal(validateCognitiveContextReadiness(r, OTHER).ok, false, "cross-tenant readiness fails closed");
  });
});
