// tests/unit/foundation-76-objective-boundary.test.mjs
// FOUNDATION-76 — COGNITIVE OBJECTIVE ACQUISITION BOUNDARY & PROPOSAL (PURE CONTRACT).
// Deterministic, IO-free coverage of the mission §19 eighteen mandatory unit scenarios:
//   1 structured Turn -> proposal;  2 structured Turn -> accepted objective;
//   3 missing subject;  4 missing property/slot;  5 invalid task type;  6 invalid tenant;
//   7 invalid provenance;  8 malformed proposal;  9 proposal != accepted objective;
//   10 rejected proposal;  11 insufficient source;  12 unsupported source;
//   13 free text -> INSUFFICIENT;  14 forged hash;  15 modified source;  16 modified tenant;
//   17 deterministic acquisition;  18 deterministic acceptance.
// F76 is a PURE boundary over F75: it NEVER parses free text into an objective (§9),
// NEVER lets a PROPOSED candidate be consumed by F74 (only the Acceptance Gate emits an
// F75 acquisition), grants no authority, creates no store/hash/LLM call.
import test, { describe } from "node:test";
import assert from "node:assert/strict";

import {
  buildCognitiveContext, deriveCandidateId, buildResolutionFromCandidates, buildConflictView,
  // F73/F74/F75 surface ------------------------------------------------------------
  evaluateCognitiveContextReadiness, validateCognitiveContextReadiness,
  buildCognitiveObjective, scopeConflictsToObjective,
  acceptedObjectiveForScope, validateCognitiveObjectiveAcquisition, validateCognitiveObjectiveProposal,
  // FOUNDATION-76 surface ----------------------------------------------------------
  OBJECTIVE_ACQUISITION_SOURCES,
  OBJECTIVE_CANDIDATE_STATUSES,
  classifyObjectiveAcquisitionSource,
  proposeObjectiveCandidate,
  admitObjectiveCandidate,
  runObjectiveAcquisitionBoundary,
  validateCognitiveObjectiveCandidate,
  computeCandidateHash,
} from "../../packages/contracts/dist/index.js";

const T = "tenant-A";
const OTHER = "tenant-B";
const prov = (o = {}) => ({ actorId: o.actorId ?? "actor-1", tenantId: o.tenantId ?? T, contextTraceId: o.contextTraceId ?? "trace-76", source: o.source ?? "USER_INPUT", sourceRef: null, conversationId: o.conversationId ?? null, turnId: o.turnId ?? null });

const asTurn = (content, o = {}) => ({ turnId: o.turnId ?? "turn-1", conversationId: o.conversationId ?? "conv-1", tenantId: o.tenantId ?? T, actorId: o.actorId ?? "actor-1", sequence: 1, role: "USER", content, contentHash: "h", createdAt: "2026-01-01T00:00:00.000Z", provenance: { actorId: o.actorId ?? "actor-1", tenantId: o.tenantId ?? T, createdAt: "2026-01-01T00:00:00.000Z", source: "USER_INPUT", sourceRef: null, contextTraceId: "trace-76" } });

const explicitBudget = () => ({ tenantId: T, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
const cand = (type, ref, o = {}) => ({ candidateId: deriveCandidateId(type, ref), type, tenantId: o.tenantId ?? T, source: o.source ?? SOURCE_FOR[type], ref, dedupRef: o.dedupRef ?? ref, relevance: o.relevance ?? 0.5, lifecycle: o.lifecycle ?? null, provenance: o.provenance ?? `probe=${ref}`, ...(o.metadata ? { metadata: o.metadata } : {}) });
const assertion = (ref, subject, property, value, o = {}) => cand("MEMORY", ref, { ...o, dedupRef: o.dedupRef ?? ref, metadata: { kind: "FACT", subject, property, value } });
const BUD = [assertion("m3", "atlas.budget", "total", "100"), assertion("m4", "atlas.budget", "total", "200")];
const DB = [assertion("m1", "atlas.database", "vendor", "PostgreSQL"), assertion("m2", "atlas.database", "vendor", "MySQL")];

/* -------------------- F76-U-A vocabularies + source classifier ------------- */
describe("F76-A the source + candidate vocabularies are minimal and the classifier reads SHAPE only (§7/§8)", () => {
  test("exactly four source kinds + four candidate statuses (no accepted-in-candidate)", () => {
    assert.deepEqual([...OBJECTIVE_ACQUISITION_SOURCES], ["EXPLICIT_OBJECTIVE", "STRUCTURED_TURN", "FREE_TEXT", "NONE"]);
    assert.deepEqual([...OBJECTIVE_CANDIDATE_STATUSES], ["PROPOSED", "INSUFFICIENT", "UNSUPPORTED", "INVALID"]);
  });
  test("classify: explicit>turn>freeText; a structured {subject,property} turn vs a text turn", () => {
    assert.equal(classifyObjectiveAcquisitionSource({ explicit: explicitBudget() }), "EXPLICIT_OBJECTIVE");
    assert.equal(classifyObjectiveAcquisitionSource({ turn: asTurn({ subject: "atlas.budget", property: "total" }) }), "STRUCTURED_TURN");
    assert.equal(classifyObjectiveAcquisitionSource({ turn: asTurn("Analyse le projet Dupont") }), "FREE_TEXT");
    assert.equal(classifyObjectiveAcquisitionSource({ turn: asTurn({ property: "total" }) }), "FREE_TEXT", "missing subject is NOT structured");
    assert.equal(classifyObjectiveAcquisitionSource({ freeText: "hello" }), "FREE_TEXT");
    assert.equal(classifyObjectiveAcquisitionSource({}), "NONE");
  });
});

/* ---------------------- F76-1 / F76-2 structured Turn ---------------------- */
describe("F76-B a structured Turn becomes a PROPOSAL then, only at the gate, an accepted objective (§11/§19.1/19.2)", () => {
  const turn = asTurn({ subject: "atlas.budget", property: "total" });
  test("1: proposeObjectiveCandidate => PROPOSED carrying an inert proposal, NOT an objective", () => {
    const c = proposeObjectiveCandidate({ tenantId: T, provenance: prov({ conversationId: turn.conversationId, turnId: turn.turnId }), turn }, { taskType: "report", scopeIsExhaustive: true });
    assert.equal(c.source, "STRUCTURED_TURN");
    assert.equal(c.status, "PROPOSED");
    assert.ok(c.proposal, "a PROPOSED candidate carries the F75 proposal");
    assert.equal(validateCognitiveObjectiveProposal(c.proposal, T).ok, true);
    assert.equal(validateCognitiveObjectiveCandidate(c, T).ok, true);
  });
  test("2: admitObjectiveCandidate (the gate) => ACCEPTED acquisition with a canonical objective", () => {
    const c = proposeObjectiveCandidate({ tenantId: T, provenance: prov(), turn }, { taskType: "report", scopeIsExhaustive: true });
    const acq = admitObjectiveCandidate(c, T);
    assert.equal(acq.status, "ACCEPTED");
    assert.ok(acq.objective && acq.objectiveId);
    assert.equal(acceptedObjectiveForScope(acq)?.objectiveId, acq.objective.objectiveId);
    assert.equal(validateCognitiveObjectiveAcquisition(acq, T).ok, true);
  });
});

/* --------------------- F76-9 proposal != accepted objective ----------------- */
describe("F76-C PROPOSED is NOT ACCEPTED: a candidate is never consumable by F74 before the gate (§7/§19.9)", () => {
  test("a PROPOSED candidate has no accepted objective; the gate is the only producer", () => {
    const c = proposeObjectiveCandidate({ tenantId: T, provenance: prov(), explicit: explicitBudget() });
    assert.equal(c.status, "PROPOSED");
    assert.equal(Object.prototype.hasOwnProperty.call(c, "objective"), false, "a candidate is NOT an accepted objective");
    // F74 must NOT be fed from the candidate: only acceptedObjectiveForScope(gate output).
    const fedNull = acceptedObjectiveForScope(undefined);
    assert.equal(fedNull, null, "there is no way to feed F74 without admitting through the gate");
    // and admitting is what makes it usable:
    assert.equal(acceptedObjectiveForScope(admitObjectiveCandidate(c, T))?.objectiveId, buildCognitiveObjective(explicitBudget()).objectiveId);
  });
});

/* --------- F76-3/4/5/6/7 fail-closed candidates (missing / invalid) -------- */
describe("F76-D a missing/invalid source fails closed into UNSUPPORTED or INVALID (§8/§10/§19.3-7)", () => {
  test("3: a turn missing a subject is UNSUPPORTED (never an invented subject)", () => {
    const c = proposeObjectiveCandidate({ tenantId: T, provenance: prov(), turn: asTurn({ property: "total" }) }, { taskType: "report" });
    assert.equal(c.status, "UNSUPPORTED");
    assert.equal(c.proposal, null);
    assert.ok(c.reasons.some((r) => r.startsWith("OBJECTIVE_CANDIDATE_UNSUPPORTED")));
  });
  test("4: an explicit objective missing its required subject is INVALID (a present-but-unusable source)", () => {
    const c = proposeObjectiveCandidate({ tenantId: T, provenance: prov(), explicit: { tenantId: T, taskType: "report", subject: "", slots: [{ subject: "s", property: "p" }], scopeIsExhaustive: true } });
    assert.equal(c.status, "INVALID");
    assert.equal(c.proposal, null);
    assert.ok(c.reasons.some((r) => r.includes("subject")));
  });
  test("5: a structured turn with no task type is INVALID (a present-but-unusable source)", () => {
    const c = proposeObjectiveCandidate({ tenantId: T, provenance: prov(), turn: asTurn({ subject: "atlas.budget", property: "total" }) }, { taskType: "" });
    assert.equal(c.status, "INVALID");
    assert.ok(c.reasons.length > 0);
  });
  test("6: an empty tenant is INVALID", () => {
    const c = proposeObjectiveCandidate({ tenantId: "", provenance: prov({ tenantId: "" }), explicit: { tenantId: "", taskType: "r", subject: "s", slots: [{ subject: "s", property: "p" }], scopeIsExhaustive: true } });
    assert.equal(c.status, "INVALID");
  });
  test("7: an incoherent provenance (no actor) is INVALID", () => {
    const c = proposeObjectiveCandidate({ tenantId: T, provenance: { actorId: "", tenantId: T, contextTraceId: "t", source: "USER_INPUT", sourceRef: null, conversationId: null, turnId: null }, explicit: explicitBudget() });
    assert.equal(c.status, "INVALID");
    assert.ok(c.reasons.some((r) => r.startsWith("OBJECTIVE_ACQUISITION")));
  });
});

/* ------------------ F76-8 / F76-14 malformed & forged hash ----------------- */
describe("F76-E a malformed proposal or a forged candidate hash is rejected (§10/§14/§19.8/19.14)", () => {
  const good = () => proposeObjectiveCandidate({ tenantId: T, provenance: prov(), explicit: explicitBudget() });
  test("8: a PROPOSED candidate whose proposal is swapped for a foreign one fails validation", () => {
    const c = good();
    const bad = { ...c, proposal: { ...c.proposal, tenantId: OTHER }, reasons: [] };
    // rebinding is impossible by hand (hash no longer matches) AND the proposal tenant differs.
    const v = validateCognitiveObjectiveCandidate(bad, T);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.includes("proposal:") || e.startsWith("OBJECTIVE_PROPOSAL")));
  });
  test("14: a forged candidateHash is detected; the gate then fails closed (no objective)", () => {
    const c = good();
    const forged = { ...c, candidateHash: "candidate_deadbeef" };
    const v = validateCognitiveObjectiveCandidate(forged, T);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.startsWith("OBJECTIVE_CANDIDATE_HASH_MISMATCH")));
    const acq = admitObjectiveCandidate(forged, T);
    assert.equal(acceptedObjectiveForScope(acq), null, "a forged candidate can NEVER produce a consumable objective");
  });
});

/* --------------- F76-10 rejected proposal at the gate (state) -------------- */
describe("F76-F a rejected / state-inconsistent candidate yields no accepted objective (§11/§19.10)", () => {
  test("a PROPOSED status with no proposal is rejected by the gate (fail-closed)", () => {
    const c = proposeObjectiveCandidate({ tenantId: T, provenance: prov(), explicit: explicitBudget() });
    const inconsistent = { ...c, proposal: null };
    const acq = admitObjectiveCandidate(inconsistent, T);
    assert.equal(acceptedObjectiveForScope(acq), null);
    assert.equal(validateCognitiveObjectiveAcquisition(acq, T).ok, true, "the gate output is always a well-formed F75 acquisition");
    assert.equal(acq.status, "INVALID", "a structurally-inconsistent candidate is refused, never silently accepted");
  });
});

/* ------------------ F76-11/12/13 insufficient / unsupported / free text ---- */
describe("F76-G INSUFFICIENT / UNSUPPORTED / free text never feed F74 and keep it fail-closed (§9/§19.11-13)", () => {
  test("11: no source => INSUFFICIENT candidate => gate acquisition has no objective", () => {
    const c = proposeObjectiveCandidate({ tenantId: T, provenance: prov() });
    assert.equal(c.source, "NONE");
    assert.equal(c.status, "INSUFFICIENT");
    const acq = admitObjectiveCandidate(c, T);
    assert.equal(acq.status, "INSUFFICIENT");
    assert.equal(acceptedObjectiveForScope(acq), null);
  });
  test("12/13: free text => UNSUPPORTED candidate; the gate yields no objective (never a project:Dupont)", () => {
    const bnd = runObjectiveAcquisitionBoundary({ tenantId: T, provenance: prov(), turn: asTurn("Analyse le projet Dupont") }, { taskType: "report" }, T);
    assert.equal(bnd.candidate.status, "UNSUPPORTED");
    assert.equal(bnd.acquisition.status, "INSUFFICIENT", "free text does NOT bypass into an accepted state");
    assert.equal(bnd.objective, null, "no subject is invented from words");
    // and F74 stays byte-identical to the no-objective default:
    const resolution = buildResolutionFromCandidates(T, BUD);
    const conflicts = buildConflictView(T, BUD);
    const gated = evaluateCognitiveContextReadiness({ tenantId: T, resolution, conflicts }, bnd.objective);
    const legacy = evaluateCognitiveContextReadiness({ tenantId: T, resolution, conflicts });
    assert.equal(gated.readinessHash, legacy.readinessHash, "no objective => byte-identical to the pre-F74 (== F73) default");
  });
});

/* ------------------- F76-15/16 modified source / modified tenant ----------- */
describe("F76-H a modified source or tenant changes identity; cross-tenant fails closed (§8/§13/§19.15/16)", () => {
  test("15: a different durable subject => a different proposal + candidate identity", () => {
    const budget = proposeObjectiveCandidate({ tenantId: T, provenance: prov(), turn: asTurn({ subject: "atlas.budget", property: "total" }) }, { taskType: "report", scopeIsExhaustive: true });
    const capex = proposeObjectiveCandidate({ tenantId: T, provenance: prov(), turn: asTurn({ subject: "atlas.capex", property: "total" }, { turnId: "turn-2" }) }, { taskType: "report", scopeIsExhaustive: true });
    assert.notEqual(budget.proposal.proposalId, capex.proposal.proposalId);
    assert.notEqual(budget.candidateHash, capex.candidateHash);
  });
  test("16: a foreign-tenant turn / cross-tenant provenance is INVALID (never accepted)", () => {
    const foreignTurn = proposeObjectiveCandidate({ tenantId: T, provenance: prov(), turn: asTurn({ subject: "s", property: "p" }, { tenantId: OTHER }) }, { taskType: "report" }, );
    assert.equal(foreignTurn.status, "INVALID");
    assert.equal(acceptedObjectiveForScope(admitObjectiveCandidate(foreignTurn, T)), null);
    // cross-tenant expected on a valid A candidate:
    const a = proposeObjectiveCandidate({ tenantId: T, provenance: prov(), explicit: explicitBudget() });
    assert.equal(validateCognitiveObjectiveCandidate(a, OTHER).ok, false);
  });
});

/* --------------------- F76-17/18 determinism + F74 integration ------------ */
describe("F76-I acquisition + acceptance are deterministic; an accepted objective drives F74 (§6/§19.17/18)", () => {
  test("17: equal inputs => a byte-identical candidate hash (deterministic acquisition)", () => {
    const a = proposeObjectiveCandidate({ tenantId: T, provenance: prov(), turn: asTurn({ subject: "atlas.budget", property: "total" }) }, { taskType: "report", scopeIsExhaustive: true });
    const b = proposeObjectiveCandidate({ tenantId: T, provenance: prov(), turn: asTurn({ subject: "atlas.budget", property: "total" }) }, { taskType: "report", scopeIsExhaustive: true });
    assert.equal(a.candidateHash, b.candidateHash);
    const { candidateHash, ...coreA } = a;
    assert.equal(computeCandidateHash(coreA), candidateHash, "the ONE hash re-binds");
  });
  test("18: equal candidates => an identical accepted acquisition hash (deterministic acceptance)", () => {
    const a = admitObjectiveCandidate(proposeObjectiveCandidate({ tenantId: T, provenance: prov(), explicit: explicitBudget() }), T);
    const b = admitObjectiveCandidate(proposeObjectiveCandidate({ tenantId: T, provenance: prov(), explicit: explicitBudget() }), T);
    assert.equal(a.acquisitionHash, b.acquisitionHash);
  });
  test("an accepted objective from the boundary scopes a real F72 conflict (RELEVANT => BLOCKED)", () => {
    const bnd = runObjectiveAcquisitionBoundary({ tenantId: T, provenance: prov(), turn: asTurn({ subject: "atlas.budget", property: "total" }) }, { taskType: "report", scopeIsExhaustive: true }, T);
    const conflicts = buildConflictView(T, [...BUD, ...DB]);
    const view = scopeConflictsToObjective(conflicts, bnd.objective);
    assert.equal(view.scopes.find((s) => s.scope === "RELEVANT").reason, "SLOT_MATCH");
    const r = evaluateCognitiveContextReadiness({ tenantId: T, resolution: buildResolutionFromCandidates(T, [...BUD, ...DB]), conflicts }, bnd.objective);
    assert.equal(r.state, "BLOCKED_CONFLICT");
    assert.equal(validateCognitiveContextReadiness(r, T).ok, true);
  });
});
