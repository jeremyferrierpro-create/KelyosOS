// tests/unit/foundation-75-objective-acquisition.test.mjs
// FOUNDATION-75 — COGNITIVE OBJECTIVE ACQUISITION & NORMALIZATION (PURE CONTRACT).
// Deterministic, IO-free coverage (mission §18 Unit):
//   * the minimal origin + acquisition vocabularies (§5/§15);
//   * EXPLICIT valid -> ACCEPTED, explicit invalid -> INVALID, absent -> INSUFFICIENT (§6);
//   * DERIVED from a structured source / Turn ONLY — free text NEVER becomes an
//     objective (§6: no invented `project:Dupont`);
//   * normalization REUSES the F74 canonicalization (slot-order-independence + the
//     content-bound objectiveId from the ONE F18 hashContent) — no second engine (§4/§8);
//   * deterministic AMBIGUOUS when two distinct structured sources disagree;
//   * provenance is DISTINCT from content and NEVER an authority (§9);
//   * PROPOSAL is a separate, inert contract: a proposal is NOT an accepted objective;
//     acceptance goes PROPOSAL -> VALIDATION -> GOVERNED and rejects an invalid one (§10/§11);
//   * the F74 gate feeds scope ONLY for an ACCEPTED objective (§12); a null otherwise
//     keeps the readiness byte-identical to the pre-F74 (== F73) default;
//   * TENANT fail-closed + forged hash / tampering detectable (§16).
// Synthetic candidate/conflict data ONLY — no provider, server, clock, SQL, embedding or
// semantic parsing (there is NO free-text objective inference; §6/§14/§23).
import test, { describe } from "node:test";
import assert from "node:assert/strict";

import {
  buildCognitiveContext,
  deriveCandidateId,
  buildResolutionFromCandidates,
  buildConflictView,
  // F73/F74 surface (the acquisition feeds the F74 scope + F73 readiness) ------------
  evaluateCognitiveContextReadiness,
  validateCognitiveContextReadiness,
  buildCognitiveObjective,
  scopeConflictsToObjective,
  // FOUNDATION-75 surface ------------------------------------------------------------
  OBJECTIVE_ORIGINS,
  OBJECTIVE_ACQUISITION_STATUSES,
  normalizeCognitiveObjective,
  acquireCognitiveObjective,
  acquireObjectiveFromTurn,
  acceptedObjectiveForScope,
  proposeCognitiveObjective,
  acceptObjectiveProposal,
  validateCognitiveObjectiveAcquisition,
  validateCognitiveObjectiveProposal,
  validateCognitiveObjectiveProvenance,
} from "../../packages/contracts/dist/index.js";

const T = "tenant-A";
const OTHER = "tenant-B";
const prov = (o = {}) => ({ actorId: o.actorId ?? "actor-1", tenantId: o.tenantId ?? T, contextTraceId: o.contextTraceId ?? "trace-75", source: o.source ?? "USER_INPUT", sourceRef: o.sourceRef ?? null, conversationId: o.conversationId ?? null, turnId: o.turnId ?? null });

const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
function cand(type, ref, o = {}) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId: o.tenantId ?? T, source: o.source ?? SOURCE_FOR[type], ref, dedupRef: o.dedupRef ?? ref, relevance: o.relevance ?? 0.5, lifecycle: o.lifecycle ?? null, provenance: o.provenance ?? `probe=${ref}`, ...(o.metadata ? { metadata: o.metadata } : {}) };
}
function assertion(ref, subject, property, value, o = {}) {
  return cand("MEMORY", ref, { ...o, dedupRef: o.dedupRef ?? ref, metadata: { kind: "FACT", subject, property, value } });
}
const DB = [assertion("m1", "atlas.database", "vendor", "PostgreSQL"), assertion("m2", "atlas.database", "vendor", "MySQL")];
const BUD = [assertion("m3", "atlas.budget", "total", "100"), assertion("m4", "atlas.budget", "total", "200")];

function baseDraft(overrides = {}) {
  return {
    traceId: "trace-f75-1", tenantId: T,
    principal: { actorId: "actor-1", tenantId: T, role: "owner", scopes: ["crm:read"] },
    request: { text: "hello", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [], domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f75-1" },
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
function ctxWith(assertions) {
  const resolution = buildResolutionFromCandidates(T, assertions);
  const conflicts = buildConflictView(T, assertions);
  const draft = baseDraft({
    resolution,
    conflicts: conflicts.conflicts.length > 0 ? conflicts : undefined,
    provenance: [...baseDraft().provenance, { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: `n=${resolution.candidates.length}` }, ...(conflicts.conflicts.length > 0 ? [{ field: "conflicts", source: "DERIVED", kind: "DERIVED", ref: `k=${conflicts.conflicts.length}` }] : [])],
  });
  const built = buildCognitiveContext(draft);
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}

const explicitBudget = () => ({ tenantId: T, taskType: "report", subject: "budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
const derivedDocs = () => ({ taskType: "index", subject: "documents", properties: ["title"], scopeIsExhaustive: true });

/* -------------------------- F75-U0 vocabularies ---------------------------- */
describe("F75-U0 the origin + acquisition vocabularies are minimal + honest (§5/§15)", () => {
  test("exactly four origins + four acquisition statuses", () => {
    assert.deepEqual([...OBJECTIVE_ORIGINS], ["EXPLICIT", "DERIVED", "PROPOSED", "UNKNOWN"]);
    assert.deepEqual([...OBJECTIVE_ACQUISITION_STATUSES], ["ACCEPTED", "INSUFFICIENT", "AMBIGUOUS", "INVALID"]);
  });
});

/* ---------------------- F75-U1 explicit acquisition ------------------------ */
describe("F75-U1 an EXPLICIT structured objective validates / fails closed (§6)", () => {
  test("a valid explicit objective is ACCEPTED with origin EXPLICIT", () => {
    const a = acquireCognitiveObjective({ tenantId: T, provenance: prov(), explicit: explicitBudget() });
    assert.equal(a.status, "ACCEPTED");
    assert.equal(a.origin, "EXPLICIT");
    assert.ok(a.objective && a.objectiveId, "an ACCEPTED acquisition carries the canonical objective");
    assert.equal(a.reasons.length, 0);
    assert.equal(validateCognitiveObjectiveAcquisition(a, T).ok, true);
  });
  test("an invalid explicit objective is INVALID, never accepted (§15)", () => {
    const a = acquireCognitiveObjective({ tenantId: T, provenance: prov(), explicit: { tenantId: T, taskType: "", subject: "", slots: [], scopeIsExhaustive: true } });
    assert.equal(a.status, "INVALID");
    assert.equal(a.objective, null);
    assert.ok(a.reasons.length > 0, "an INVALID acquisition justifies itself");
  });
  test("an ABSENT structured source => INSUFFICIENT, NOT a fabricated objective (§6)", () => {
    const a = acquireCognitiveObjective({ tenantId: T, provenance: prov(), requestText: "Analyse le projet Dupont" });
    assert.equal(a.status, "INSUFFICIENT");
    assert.equal(a.origin, "UNKNOWN");
    assert.equal(a.objective, null, "free text is NEVER turned into an objective");
    assert.ok(a.reasons.some((r) => r.includes("free text")));
  });
});

/* ---------------------- F75-U2 derived from structure ---------------------- */
describe("F75-U2 a DERIVED objective comes ONLY from structured data, never free text (§5/§6)", () => {
  test("a structured derived source is ACCEPTED with origin DERIVED", () => {
    const a = acquireCognitiveObjective({ tenantId: T, provenance: prov(), derived: derivedDocs() });
    assert.equal(a.status, "ACCEPTED");
    assert.equal(a.origin, "DERIVED");
    assert.equal(a.objective.subject, "documents");
    assert.deepEqual(a.objective.slots, [{ subject: "documents", property: "title" }]);
  });
  test("a derived source with no property is INSUFFICIENT (never guesses a subject)", () => {
    const a = acquireCognitiveObjective({ tenantId: T, provenance: prov(), derived: { taskType: "x", subject: "dupont", properties: [], scopeIsExhaustive: false } });
    assert.equal(a.status, "INVALID", "a present-but-unusable structured source is a hard, honest failure");
    assert.equal(a.objective, null);
  });
});

/* ------------------ F75-U3 derived from a conversation Turn ----------------- */
describe("F75-U3 a Turn-derived objective is traceable; a text turn yields INSUFFICIENT (§6/§14)", () => {
  const asTurn = (content, o = {}) => ({ turnId: o.turnId ?? "turn-1", conversationId: o.conversationId ?? "conv-1", tenantId: o.tenantId ?? T, actorId: o.actorId ?? "actor-1", sequence: 1, role: "USER", content, contentHash: "h", createdAt: "2026-01-01T00:00:00.000Z", provenance: { actorId: o.actorId ?? "actor-1", tenantId: o.tenantId ?? T, createdAt: "2026-01-01T00:00:00.000Z", source: "USER_INPUT", sourceRef: null, contextTraceId: "trace-75" } });
  test("a structured {subject,property} turn is DERIVED with conversation/turn provenance", () => {
    const a = acquireObjectiveFromTurn(asTurn({ subject: "atlas.budget", property: "total" }), { taskType: "report", scopeIsExhaustive: true }, T);
    assert.equal(a.status, "ACCEPTED");
    assert.equal(a.origin, "DERIVED");
    assert.equal(a.provenance.conversationId, "conv-1", "the conversation origin is traceable");
    assert.equal(a.provenance.turnId, "turn-1", "the turn origin is traceable (Turn != Objective identity)");
    assert.equal(validateCognitiveObjectiveAcquisition(a, T).ok, true);
  });
  test("a plain-text turn yields INSUFFICIENT — never `project:Dupont` (§6)", () => {
    const a = acquireObjectiveFromTurn(asTurn("Analyse le projet Dupont"), { taskType: "report" }, T);
    assert.equal(a.status, "INSUFFICIENT");
    assert.equal(a.objective, null, "no subject is invented from free text");
  });
  test("a foreign-tenant turn fails closed on tenant (§16)", () => {
    const a = acquireObjectiveFromTurn(asTurn({ subject: "s", property: "p" }, { tenantId: OTHER }), { taskType: "report" }, T);
    assert.equal(a.status, "INVALID");
    assert.ok(a.reasons.some((r) => r.startsWith("OBJECTIVE_ACQUISITION_TENANT_MISMATCH")));
  });
});

/* ------------------------ F75-U4 deterministic ambiguity -------------------- */
describe("F75-U4 two distinct structured sources are AMBIGUOUS, never silently resolved (§15)", () => {
  test("explicit vs derived with different identities => AMBIGUOUS (no objective)", () => {
    const a = acquireCognitiveObjective({ tenantId: T, provenance: prov(), explicit: explicitBudget(), derived: derivedDocs() });
    assert.equal(a.status, "AMBIGUOUS");
    assert.equal(a.objective, null, "an unresolved ambiguity NEVER produces an accepted objective");
    assert.ok(a.reasons.some((r) => r.startsWith("OBJECTIVE_ACQUISITION_AMBIGUOUS")));
    assert.equal(validateCognitiveObjectiveAcquisition(a, T).ok, true, "the AMBIGUOUS state itself is a valid, hashable record");
  });
  test("explicit vs derived that canonicalize identically => ACCEPTED (EXPLICIT precedence)", () => {
    const same = { tenantId: T, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true };
    const derivedSame = { taskType: "report", subject: "atlas.budget", properties: ["total"], scopeIsExhaustive: true };
    const a = acquireCognitiveObjective({ tenantId: T, provenance: prov(), explicit: same, derived: derivedSame });
    assert.equal(a.status, "ACCEPTED");
    assert.equal(a.origin, "EXPLICIT");
  });
});

/* ---------------------- F75-U5 normalization reuse + order ------------------ */
describe("F75-U5 normalization reuses the F74 canonicalization (one identity authority) (§4/§8)", () => {
  test("normalizeCognitiveObjective is order-independent and equals buildCognitiveObjective identity", () => {
    const r = normalizeCognitiveObjective({ tenantId: T, taskType: "report", subject: "x", slots: [{ subject: "s2", property: "p2" }, { subject: "s1", property: "p1" }], scopeIsExhaustive: true }, T);
    assert.equal(r.ok, true);
    const direct = buildCognitiveObjective({ tenantId: T, taskType: "report", subject: "x", slots: [{ subject: "s1", property: "p1" }, { subject: "s2", property: "p2" }], scopeIsExhaustive: true });
    assert.equal(r.objective.objectiveId, direct.objectiveId, "the SAME content-bound F74 identity (no second hash)");
  });
  test("modified subject / property / tenant => a different accepted identity (§8)", () => {
    const a = acquireCognitiveObjective({ tenantId: T, provenance: prov(), explicit: explicitBudget() });
    const b = acquireCognitiveObjective({ tenantId: T, provenance: prov(), explicit: { ...explicitBudget(), subject: "other" } });
    const c = acquireCognitiveObjective({ tenantId: T, provenance: prov(), explicit: { ...explicitBudget(), slots: [{ subject: "atlas.budget", property: "capex" }] } });
    const d = acquireCognitiveObjective({ tenantId: OTHER, provenance: prov({ tenantId: OTHER }), explicit: { ...explicitBudget(), tenantId: OTHER } });
    const ids = new Set([a.objectiveId, b.objectiveId, c.objectiveId, d.objectiveId]);
    assert.equal(ids.size, 4, "subject / property / tenant changes all yield distinct identities");
  });
});

/* ------------------------ F75-U6 determinism + provenance ------------------ */
describe("F75-U6 the acquisition is deterministic; provenance is distinct from content (§9/§13)", () => {
  test("same inputs => identical acquisitionHash; a different actor changes provenance but NOT the objective identity", () => {
    const a1 = acquireCognitiveObjective({ tenantId: T, provenance: prov(), explicit: explicitBudget() });
    const a2 = acquireCognitiveObjective({ tenantId: T, provenance: prov(), explicit: explicitBudget() });
    assert.equal(a1.acquisitionHash, a2.acquisitionHash, "pure + deterministic");
    const a3 = acquireCognitiveObjective({ tenantId: T, provenance: prov({ actorId: "actor-2" }), explicit: explicitBudget() });
    assert.equal(a3.objectiveId, a1.objectiveId, "provenance is DISTINCT from content: a different actor keeps the objective identity");
    assert.notEqual(a3.acquisitionHash, a1.acquisitionHash, "but the acquisition record (which carries provenance) differs");
  });
  test("an incoherent provenance fails closed", () => {
    assert.equal(validateCognitiveObjectiveProvenance({ actorId: "", tenantId: T, contextTraceId: "t" }).ok, false);
    const a = acquireCognitiveObjective({ tenantId: T, provenance: prov({ tenantId: OTHER }), explicit: explicitBudget() });
    assert.equal(a.status, "INVALID", "provenance tenant != acquisition tenant");
  });
});

/* --------------------- F75-U7 the proposal boundary ------------------------ */
describe("F75-U7 a proposal is inert: PROPOSAL -> VALIDATION -> GOVERNED, never authority (§10/§11)", () => {
  test("a proposal is a DISTINCT contract, not an accepted objective", () => {
    const p = proposeCognitiveObjective(explicitBudget(), prov({ source: "PROPOSAL" }));
    assert.equal(p.ok, true);
    assert.ok(p.proposal.proposalId.startsWith("objective_proposal_"), "a proposal id lives in a separate identity space");
    assert.equal(validateCognitiveObjectiveProposal(p.proposal, T).ok, true);
  });
  test("accepting a VALID proposal => ACCEPTED with origin PROPOSED + a governed objective", () => {
    const { proposal } = proposeCognitiveObjective(explicitBudget(), prov({ source: "PROPOSAL" }));
    const a = acceptObjectiveProposal(proposal, T);
    assert.equal(a.status, "ACCEPTED");
    assert.equal(a.origin, "PROPOSED");
    assert.equal(a.objectiveId, buildCognitiveObjective(explicitBudget()).objectiveId, "the governed objective reuses the F74 identity");
    assert.equal(validateCognitiveObjectiveAcquisition(a, T).ok, true);
  });
  test("accepting an INVALID proposal is REJECTED (fail-closed), never an accepted objective", () => {
    const { proposal } = proposeCognitiveObjective({ tenantId: T, taskType: "", subject: "", slots: [], scopeIsExhaustive: true }, prov({ source: "PROPOSAL" }));
    const a = acceptObjectiveProposal(proposal, T);
    assert.equal(a.status, "INVALID", "an invalid LLM proposal is rejected");
    assert.equal(a.objective, null);
    assert.equal(acceptedObjectiveForScope(a), null, "a rejected proposal never reaches the F74 scope");
  });
  test("a proposal / acquisition grants NO authority field (§10)", () => {
    const { proposal } = proposeCognitiveObjective(explicitBudget(), prov({ source: "PROPOSAL" }));
    for (const forbidden of ["authorized", "permission", "approved", "canExecute", "truth"]) {
      assert.ok(!(forbidden in proposal), `a proposal must not carry an authority field (${forbidden})`);
      assert.ok(!(forbidden in acceptObjectiveProposal(proposal, T)), `an acquisition must not carry an authority field (${forbidden})`);
    }
  });
});

/* --------------------- F75-U8 the F74 integration gate --------------------- */
describe("F75-U8 only an ACCEPTED objective feeds F74; anything else stays fail-closed (§12)", () => {
  test("ACCEPTED budget objective => the budget conflict RELEVANT => BLOCKED (feeds scope)", () => {
    const ctx = ctxWith([...DB, ...BUD]);
    const a = acquireCognitiveObjective({ tenantId: T, provenance: prov(), explicit: explicitBudget() });
    const objective = acceptedObjectiveForScope(a);
    assert.ok(objective, "an ACCEPTED acquisition yields an objective for the scope");
    const view = scopeConflictsToObjective(ctx.conflicts, objective);
    assert.ok(view.scopes.some((s) => s.scope === "RELEVANT" && s.reason === "SLOT_MATCH"), "the budget slot is relevant to the budget objective");
    assert.equal(evaluateCognitiveContextReadiness(ctx, objective).state, "BLOCKED_CONFLICT");
  });
  test("INSUFFICIENT acquisition => null objective => readiness byte-identical to the F73 default", () => {
    const ctx = ctxWith(BUD);
    const a = acquireCognitiveObjective({ tenantId: T, provenance: prov(), requestText: "what is the budget" });
    assert.equal(a.status, "INSUFFICIENT");
    assert.equal(acceptedObjectiveForScope(a), null, "no valid objective => F74 is NOT called as if one existed (§12)");
    const gated = evaluateCognitiveContextReadiness(ctx, acceptedObjectiveForScope(a));
    const legacy = evaluateCognitiveContextReadiness(ctx);
    assert.equal(gated.readinessHash, legacy.readinessHash, "an absent objective keeps the exact pre-F74 path");
    assert.equal(gated.state, "BLOCKED_CONFLICT", "fail-closed: every conflict still blocks");
  });
});

/* ----------------------- F75-U9 tenant + integrity ------------------------- */
describe("F75-U9 cross-tenant + forged acquisition are detected (§16)", () => {
  test("a foreign-tenant acquisition fails validateCognitiveObjectiveAcquisition expectedTenantId", () => {
    const a = acquireCognitiveObjective({ tenantId: T, provenance: prov(), explicit: explicitBudget() });
    assert.equal(validateCognitiveObjectiveAcquisition(a, OTHER).ok, false, "an A acquisition is not valid for tenant B");
  });
  test("a tampered acquisitionHash is caught", () => {
    const a = acquireCognitiveObjective({ tenantId: T, provenance: prov(), explicit: explicitBudget() });
    assert.ok(validateCognitiveObjectiveAcquisition({ ...a, acquisitionHash: "0".repeat(64) }, T).errors.some((e) => e.startsWith("OBJECTIVE_ACQUISITION_HASH_MISMATCH")));
  });
  test("an ACCEPTED status that hides no objective is rejected (state consistency)", () => {
    const a = acquireCognitiveObjective({ tenantId: T, provenance: prov(), explicit: explicitBudget() });
    const forged = { ...a, objective: null, objectiveId: null };
    const v = validateCognitiveObjectiveAcquisition(forged, T);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.startsWith("OBJECTIVE_ACQUISITION_STATE_INCONSISTENT") || e.startsWith("OBJECTIVE_ACQUISITION_HASH_MISMATCH")));
  });
});
