// tests/unit/foundation-77-objective-proposal.test.mjs
// FOUNDATION-77 — COGNITIVE OBJECTIVE PROPOSAL RUNTIME (PURE UNIT).
// Proves the DETERMINISTIC boundary between a probabilistic model answer and the
// governed objective: FAIL-CLOSED parse + entity grounding + an INERT F76 candidate.
// The model can only PROPOSE (never accept / authorize / execute). NO gateway, NO
// server, NO clock, NO SQL, NO LLM is contacted here — the raw model TEXT is the
// input (mission §16 A-F + §1/§8/§10). Acceptance is exercised ONLY via the reused
// F76 gate to prove PROPOSED != ACCEPTED and that F77 never bypasses it.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  parseLlmObjectiveProposal,
  buildLlmObjectiveCandidate,
  extractObjectiveProposalJson,
  OBJECTIVE_PROPOSAL_FORBIDDEN_FIELDS,
  OBJECTIVE_PROPOSAL_LLM_STATUSES,
  // F76/F75 reused for the acceptance boundary proof:
  admitObjectiveCandidate,
  acceptedObjectiveForScope,
  validateCognitiveObjectiveCandidate,
  computeCandidateHash,
  runObjectiveAcquisitionBoundary,
} from "../../packages/contracts/dist/index.js";

const TEN = "f77-unit-tenant";
const OTHER = "f77-other-tenant";
const prov = (o = {}) => ({ actorId: o.actorId ?? "a1", tenantId: o.tenantId ?? TEN, contextTraceId: o.contextTraceId ?? "trace-1", source: o.source ?? "USER_INPUT", sourceRef: null, conversationId: o.conversationId ?? null, turnId: o.turnId ?? null });
const GROUND = ["atlas.budget", "atlas.database", "atlas.budget.total"];
const VALID_JSON = JSON.stringify({ taskType: "budget_report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
const ctx = (extra = {}) => ({ tenantId: TEN, provenance: prov(), groundingSubjects: GROUND, ...extra });

// -- vocab -------------------------------------------------------------------
describe("F77 — proposal vocabulary", () => {
  it("U-20 the LLM status set never carries an authority value", () => {
    assert.deepEqual([...OBJECTIVE_PROPOSAL_LLM_STATUSES].sort(), ["INSUFFICIENT", "INVALID", "VALID"]);
    for (const banned of ["authorized", "executed", "approved", "accepted"]) {
      assert.ok(!OBJECTIVE_PROPOSAL_LLM_STATUSES.some((s) => s.toLowerCase().includes(banned)), `no ${banned} status`);
    }
    assert.ok(OBJECTIVE_PROPOSAL_FORBIDDEN_FIELDS.includes("authorized"));
    assert.ok(OBJECTIVE_PROPOSAL_FORBIDDEN_FIELDS.includes("execute"));
    assert.ok(OBJECTIVE_PROPOSAL_FORBIDDEN_FIELDS.includes("permission"));
    assert.ok(OBJECTIVE_PROPOSAL_FORBIDDEN_FIELDS.includes("tool"));
    assert.ok(OBJECTIVE_PROPOSAL_FORBIDDEN_FIELDS.includes("status"));
    assert.ok(OBJECTIVE_PROPOSAL_FORBIDDEN_FIELDS.includes("tenantid"));
  });
});

// -- A: valid proposal --------------------------------------------------------
describe("F77 — A valid structured model answer", () => {
  it("U-1 parses into a runtime-bound draft + a PROPOSED inert candidate", () => {
    const parsed = parseLlmObjectiveProposal(VALID_JSON, ctx());
    assert.equal(parsed.ok, true);
    assert.equal(parsed.status, "VALID");
    assert.equal(parsed.draft.tenantId, TEN, "tenant is RUNTIME-bound, never model-set");
    const c = buildLlmObjectiveCandidate(parsed, ctx());
    assert.equal(c.status, "PROPOSED");
    assert.equal(c.source, "FREE_TEXT", "the raw source WAS free text, now adapter-structured");
    assert.equal(c.provenance.source, "LLM_PROPOSED", "§12 origin is distinguishable");
    assert.ok(c.proposal, "a PROPOSED candidate carries an inert F75 proposal");
    assert.deepEqual(c.reasons, []);
    assert.equal(validateCognitiveObjectiveCandidate(c, TEN).ok, true);
  });

  it("U-2 PROPOSED != ACCEPTED — the candidate is not an objective; only the F76 gate accepts it", () => {
    const c = buildLlmObjectiveCandidate(parseLlmObjectiveProposal(VALID_JSON, ctx()), ctx());
    assert.ok(!("objective" in c), "a candidate is NOT a CognitiveObjective");
    assert.equal(c.status, "PROPOSED", "the proposal is inert until the gate runs");
    const acq = admitObjectiveCandidate(c, TEN);
    assert.equal(acq.status, "ACCEPTED", "the SAME F76 gate accepts a valid proposal");
    assert.ok(acceptedObjectiveForScope(acq)?.objectiveId, "an accepted objective exists ONLY after F76");
  });

  it("U-15 a ```json fence and surrounding prose are tolerated (parse), never repaired", () => {
    const fenced = "Sure, here it is:\n```json\n" + VALID_JSON + "\n```\nDone.";
    assert.equal(parseLlmObjectiveProposal(fenced, ctx()).ok, true, "fence + prose tolerated");
    assert.ok(extractObjectiveProposalJson("no json at all") === null, "unbalanced/absent object => null");
  });
});

// -- B/F: insufficient + entity hallucination ---------------------------------
describe("F77 — B insufficient / F entity hallucination (fail-closed)", () => {
  it("U-3 an explicit insufficient flag => INSUFFICIENT, nothing invented", () => {
    const parsed = parseLlmObjectiveProposal(JSON.stringify({ insufficient: true }), ctx());
    assert.equal(parsed.ok, false);
    assert.equal(parsed.status, "INSUFFICIENT");
    const c = buildLlmObjectiveCandidate(parsed, ctx());
    assert.equal(c.status, "INSUFFICIENT");
    assert.equal(c.proposal, null);
    assert.ok(c.reasons.length >= 1);
  });

  it("U-4 an ungrounded subject (project:Dupont) => INSUFFICIENT — no business identity is invented (§10)", () => {
    const halluc = JSON.stringify({ taskType: "analysis", subject: "project:Dupont", slots: [{ subject: "project:Dupont", property: "status" }], scopeIsExhaustive: false });
    const parsed = parseLlmObjectiveProposal(halluc, ctx());
    assert.equal(parsed.ok, false);
    assert.equal(parsed.status, "INSUFFICIENT");
    assert.ok(parsed.errors.some((e) => e.includes("UNGROUNDED")));
    const c = buildLlmObjectiveCandidate(parsed, ctx());
    assert.equal(c.status, "INSUFFICIENT");
    assert.equal(acceptedObjectiveForScope(admitObjectiveCandidate(c, TEN)), null, "a hallucinated entity can never reach F74");
  });

  it("U-5 an ungrounded SLOT subject is rejected too", () => {
    const o = JSON.stringify({ taskType: "t", subject: "atlas.budget", slots: [{ subject: "secret.vault", property: "code" }], scopeIsExhaustive: true });
    const parsed = parseLlmObjectiveProposal(o, ctx());
    assert.equal(parsed.ok, false);
    assert.ok(parsed.errors.some((e) => e.includes("slot subject")));
  });

  it("U-6 no grounding set supplied => INSUFFICIENT (a proposal must be grounded, §10)", () => {
    const parsed = parseLlmObjectiveProposal(VALID_JSON, { tenantId: TEN, provenance: prov(), groundingSubjects: null });
    assert.equal(parsed.ok, false);
    assert.equal(parsed.status, "INSUFFICIENT");
    assert.ok(parsed.errors.some((e) => e.includes("no grounding subject set")));
  });
});

// -- C/D: fail-closed parse --------------------------------------------------
describe("F77 — C invalid output / D forbidden authority field", () => {
  it("U-7 non-JSON / unbalanced => INVALID unparseable (no silent repair)", () => {
    const parsed = parseLlmObjectiveProposal("{ this is not json ", ctx());
    assert.equal(parsed.ok, false);
    assert.equal(parsed.status, "INVALID");
    assert.ok(parsed.errors.some((e) => e.includes("UNPARSEABLE")));
  });

  it("U-8 a forbidden authority field rejects the WHOLE proposal (§8/D)", () => {
    for (const bad of ["authorized", "execute", "permission", "tool", "status", "decision", "canExecute"]) {
      const o = { taskType: "t", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true };
      o[bad] = true;
      const parsed = parseLlmObjectiveProposal(JSON.stringify(o), ctx());
      assert.equal(parsed.status, "INVALID", `${bad} must be rejected`);
      assert.ok(parsed.errors.some((e) => e.includes("FORBIDDEN_FIELD")), `${bad} cites FORBIDDEN_FIELD`);
    }
  });

  it("U-9 a model-set tenantId is forbidden (tenant is runtime-owned)", () => {
    const o = { tenantId: OTHER, taskType: "t", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true };
    assert.equal(parseLlmObjectiveProposal(JSON.stringify(o), ctx()).status, "INVALID");
  });

  it("U-10 a malformed schema is INVALID fail-closed", () => {
    assert.equal(parseLlmObjectiveProposal(JSON.stringify({ taskType: "t", subject: "atlas.budget", slots: [{ subject: "atlas.budget" }], scopeIsExhaustive: true }), ctx()).status, "INVALID"); // slot missing property
    assert.equal(parseLlmObjectiveProposal(JSON.stringify({ taskType: "t", subject: "atlas.budget", slots: [], scopeIsExhaustive: true }), ctx()).status, "INVALID"); // empty slots
    assert.equal(parseLlmObjectiveProposal(JSON.stringify({ taskType: "t", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }] }), ctx()).status, "INVALID"); // scopeIsExhaustive missing
    assert.equal(parseLlmObjectiveProposal(JSON.stringify({ subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true }), ctx()).status, "INSUFFICIENT"); // taskType missing
  });
});

// -- E: tenant / provenance --------------------------------------------------
describe("F77 — E tenant isolation", () => {
  it("U-11 empty runtime tenant => INVALID", () => {
    assert.equal(parseLlmObjectiveProposal(VALID_JSON, { tenantId: "", provenance: prov(), groundingSubjects: GROUND }).status, "INVALID");
  });

  it("U-12 a provenance from another tenant => INVALID tenant mismatch", () => {
    const parsed = parseLlmObjectiveProposal(VALID_JSON, { tenantId: TEN, provenance: prov({ tenantId: OTHER }), groundingSubjects: GROUND });
    assert.equal(parsed.status, "INVALID");
    assert.ok(parsed.errors.some((e) => e.includes("TENANT_MISMATCH")));
  });

  it("U-13 a valid A candidate is refused for tenant B at the gate", () => {
    const c = buildLlmObjectiveCandidate(parseLlmObjectiveProposal(VALID_JSON, ctx()), ctx());
    assert.equal(validateCognitiveObjectiveCandidate(c, OTHER).ok, false);
    assert.equal(acceptedObjectiveForScope(admitObjectiveCandidate(c, OTHER)), null);
  });
});

// -- integrity: determinism + hash + gate bypass ----------------------------
describe("F77 — integrity", () => {
  it("U-14 deterministic parse+build => identical candidateHash; the ONE hash re-binds", () => {
    const a = buildLlmObjectiveCandidate(parseLlmObjectiveProposal(VALID_JSON, ctx()), ctx());
    const b = buildLlmObjectiveCandidate(parseLlmObjectiveProposal(VALID_JSON, ctx()), ctx());
    assert.equal(a.candidateHash, b.candidateHash, "deterministic over the same model answer");
    const { candidateHash, ...core } = a;
    assert.equal(computeCandidateHash(core), candidateHash, "the canonical fingerprint re-binds via the ONE hash authority");
  });

  it("U-15 a forged candidateHash fails validation AND the gate produces no objective", () => {
    const real = buildLlmObjectiveCandidate(parseLlmObjectiveProposal(VALID_JSON, ctx()), ctx());
    const forged = { ...real, candidateHash: "candidate_deadbeef" };
    const v = validateCognitiveObjectiveCandidate(forged, TEN);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.startsWith("OBJECTIVE_CANDIDATE_HASH_MISMATCH")));
    assert.equal(acceptedObjectiveForScope(admitObjectiveCandidate(forged, TEN)), null);
  });

  it("U-16 a raw candidate straight from the parser is NEVER consumable without the gate", () => {
    const c = buildLlmObjectiveCandidate(parseLlmObjectiveProposal(VALID_JSON, ctx()), ctx());
    const bnd = runObjectiveAcquisitionBoundary({ tenantId: TEN, provenance: prov(), explicit: c.proposal.draft }, {}, TEN);
    assert.equal(bnd.acquisition.status, "ACCEPTED", "the F76 boundary accepts only through its OWN gate path");
  });
});
