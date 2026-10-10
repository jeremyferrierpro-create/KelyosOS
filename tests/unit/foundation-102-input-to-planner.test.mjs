// tests/unit/foundation-102-input-to-planner.test.mjs
// FOUNDATION-102 — ReasoningInput (F90) -> EXPLICIT planner invocation (F91) -> Plan result -> STOP.
//
// F102 is a REUSE audit of the frontier already implemented by the EXISTING F80
// boundary `planFromReasoningInput` (-> the SINGLE planner core `proposeCognitivePlan`).
// The F91 dedicated suites (tests/unit|integration/foundation-91-planner-boundary.test.mjs)
// already prove the happy handoff, the pre-planner refusal gates (absent/tampered/
// foreign/no-principal), the BLOCKED_CONFLICT readiness gate, model unavailability,
// determinism, and the proposal-only DTO. This file adds ONLY the genuinely-missing
// fail-closed increments that F91 did not exercise:
//
//   D  the planner's OBJECTIVE-FIDELITY gate (planner.ts req.objectiveId <-> objective):
//      a coherent READY input referencing objective A, invoked with a DIFFERENT valid
//      objective B, is refused OBJECTIVE_MISMATCH BEFORE the planner (zero LLM calls),
//      while the SAME input with the CORRECT objective is admissible (positive control —
//      proving the refusal is objective-identity-specific, not a blanket halt).
//   C  the INSUFFICIENT_EVIDENCE readiness variant is reported as itself and never
//      upgraded (F91 only exercised BLOCKED_CONFLICT).
//   H  the two blocking readiness states stay DISTINCT (never collapsed), both stopping
//      before the planner with zero LLM calls and a null proposal.
//
// The REAL production authorities are used (F90 compositor + F91 boundary). A labelled
// RECORDING gateway stands in for the probabilistic LLM so the deterministic GATE logic
// and CALL COUNTS are proven without a model (never presented as real-model generation —
// the real governed frontier is exercised, honestly availability-gated, in the F91/F102
// integration suites and logs/p102_live_proof.json).
import test, { describe } from "node:test";
import assert from "node:assert/strict";

import {
  buildCognitiveObjective,
  computeObjectiveHash,
  toReasoningRequest,
  buildCognitiveContext,
  buildResolutionFromCandidates,
  buildConflictView,
  deriveCandidateId,
  evaluateCognitiveContextReadiness,
  computeReasoningInputHash,
  deriveReasoningInputId,
  validateReasoningInput,
  validatePlanProposal,
} from "../../packages/contracts/dist/index.js";

import { materializeReentryReasoningInput } from "../../services/api/dist/reasoning-input-reentry.js";
import { planFromReasoningInput } from "../../services/api/dist/reasoning-input-planner.js";

const T = "f102-tenant-A";
const SOURCE_FOR = {
  PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT",
  CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY",
};

function cand(type, ref, tenantId = T, o = {}) {
  return {
    candidateId: deriveCandidateId(type, ref), type, tenantId,
    source: o.source ?? SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5,
    lifecycle: null, provenance: `probe=${ref}`, ...(o.metadata ? { metadata: o.metadata } : {}),
  };
}
function assertion(ref, subject, property, value, tenantId = T) {
  return cand("MEMORY", ref, tenantId, { metadata: { kind: "FACT", subject, property, value } });
}
function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: "trace-f102-1", tenantId,
    principal: { actorId: "actor-1", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "hello", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f102-1" },
      { field: "tenantId", source: "AUTHENTICATED", kind: "FACT", ref: tenantId },
      { field: "principal", source: "AUTHENTICATED", kind: "FACT", ref: "actor-1" },
      { field: "request", source: "REQUEST", kind: "FACT", ref: "request.text" },
      { field: "client", source: "CRM", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "project", source: "PROJECT", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "documents", source: "DOCUMENT", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "permissions", source: "AUTHENTICATED", kind: "DERIVED", ref: "n=1" },
      { field: "capabilities", source: "DATASTORE", kind: "DERIVED", ref: "n=0" },
      { field: "memory", source: "MEMORY", kind: "UNKNOWN", ref: "no runtime" },
      { field: "knowledge", source: "KNOWLEDGE", kind: "UNKNOWN", ref: "none" },
      { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: "n=2" },
    ],
    assembledAt: null, ...overrides,
  };
}
function readyContext(tenantId = T) {
  const resolution = buildResolutionFromCandidates(tenantId, [cand("DOCUMENT", "doc-1", tenantId), cand("PROJECT", "proj-1", tenantId)]);
  const built = buildCognitiveContext(baseDraft(tenantId, { resolution }));
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}
// A context with NO surviving candidate and NO conflict => genuine INSUFFICIENT_EVIDENCE.
function insufficientContext(tenantId = T) {
  const resolution = buildResolutionFromCandidates(tenantId, []);
  const built = buildCognitiveContext(baseDraft(tenantId, { resolution, provenance: [...baseDraft(tenantId).provenance.filter((p) => p.field !== "resolution"), { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: "n=0" }] }));
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}
// A context carrying a genuine value-assertion conflict => BLOCKED_CONFLICT.
function blockedContext(tenantId = T) {
  const assertions = [assertion("m-1", "atlas.budget", "total", 100, tenantId), assertion("m-2", "atlas.budget", "total", 200, tenantId)];
  const conflicts = buildConflictView(tenantId, assertions);
  const built = buildCognitiveContext(baseDraft(tenantId, { resolution: buildResolutionFromCandidates(tenantId, assertions), conflicts, provenance: [...baseDraft(tenantId).provenance, { field: "conflicts", source: "DERIVED", kind: "DERIVED", ref: `k=${conflicts.conflicts.length}` }] }));
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}
function objective(subject = "atlas.budget", tenantId = T) {
  return buildCognitiveObjective({ tenantId, taskType: "budget_report", subject, slots: [{ subject, property: "total" }], scopeIsExhaustive: true });
}
const principal = (tenantId = T) => ({ tenantId, actorId: "ops", role: "operator", scopes: ["agent:run", "memory:read"] });

/** Produce a REAL READY ReasoningInput THROUGH the existing F90 compositor. */
function f90Ready(tenantId = T, obj = objective("atlas.budget", tenantId)) {
  const { request } = toReasoningRequest(obj, { tenantId, readiness: "READY" });
  assert.ok(request, "the F78 request projects");
  const cognitiveContext = readyContext(tenantId);
  const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective: obj, cognitiveContext, principal: principal(tenantId), traceId: "f102-f90" });
  assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));
  assert.equal(f90.input.readiness.state, "READY");
  return { objective: obj, request, cognitiveContext, input: f90.input };
}

/** Fold a valid ReasoningInput over an ARBITRARY (real, hash-consistent) readiness so
 *  the F91 readiness gate is exercised independently of the READY-only F79 producer. */
function craftInput(reasoningRequest, cognitiveContext, readiness, tenantId = T) {
  const core = { tenantId, reasoningRequest, cognitiveContext, readiness };
  return { ...core, inputId: deriveReasoningInputId(core), reasoningInputHash: computeReasoningInputHash(core) };
}

// -- minimal labelled RECORDING gateway (MOCK) + a discover door.
const ALLOWED_TOOLS = ["clock.now", "system.health"];
const DESCRIPTORS = [
  { toolId: "clock.now", description: "read clock", riskClass: "L0", capabilities: ["clock.read"], requiredPermissions: [], approvalRequired: false },
  { toolId: "system.health", description: "health", riskClass: "L0", capabilities: ["system.read"], requiredPermissions: [], approvalRequired: false },
];
const VALID_PLAN = JSON.stringify({ steps: [{ stepId: "s1", toolId: "clock.now", input: {}, dependsOn: [], dataRefs: [], rationale: "stamp" }], uncertainty: 0.4, missingInfo: [] });
function makeOkDeps({ reply = VALID_PLAN } = {}) {
  const captured = [];
  const gateway = {
    providerId: "fake-provider",
    async request(req) { captured.push(req); return { ok: true, text: reply, record: { requestedModel: "fake-model" } }; },
  };
  return { deps: { agent: { operator: { discover: () => DESCRIPTORS } }, gateway }, captured };
}
const PROFILE = { profileId: "prof-f102", name: "F102 Boundary", purpose: "proves the frontier", capabilities: ["clock.read", "system.read"], constraints: ["tenant-bound"], allowedTools: ALLOWED_TOOLS, allowedScopes: [], riskPolicy: { maxRiskClass: "L0", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 5, maxCycles: 5, maxToolCalls: 5, maxDurationMs: 60000 }, planTemplate: [] };

/* ---- positive control (A): the SAME input WITH the correct objective IS admissible ---- */
describe("F102-A positive control: a READY F90 input with its OWN objective reaches the planner exactly once", () => {
  test("the objective-fidelity gate passes when the supplied objective matches the input", async () => {
    const { objective: obj, input } = f90Ready();
    const { deps, captured } = makeOkDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: input, objective: obj, principal: principal(T), traceId: "f102-a", profile: PROFILE });
    assert.equal(captured.length, 1, "a matching objective is admissible — the planner was invoked exactly once");
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(res.status, "LLM_PROPOSAL_ACCEPTED");
    assert.equal(validatePlanProposal(res.proposal, new Set(ALLOWED_TOOLS), T).ok, true, "the reused F60 validator accepts the proposal");
  });
});

/* ---- D the OBJECTIVE-FIDELITY gate (genuinely missing from F91) ---- */
describe("F102-D a coherent READY input invoked with a DIFFERENT valid objective is refused OBJECTIVE_MISMATCH before the planner", () => {
  test("objective B (!= the input's objective A) halts with zero gateway calls", async () => {
    const { input } = f90Ready(T, objective("atlas.budget", T));
    const otherObjectiveB = objective("beta.invoice", T); // valid F74 objective, different identity
    assert.notEqual(otherObjectiveB.objectiveId, input.reasoningRequest.objectiveId, "precondition: distinct objective ids");
    assert.equal(validateReasoningInput(input, T).ok, true, "the input itself is valid — only the supplied objective is foreign");
    const { deps, captured } = makeOkDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: input, objective: otherObjectiveB, principal: principal(T), traceId: "f102-d", profile: PROFILE });
    assert.equal(captured.length, 0, "the planner/LLM is NOT called for a mismatched objective");
    assert.equal(res.ok, false);
    assert.equal(res.status, "REJECTED");
    assert.equal(res.proposal, null, "no proposal is invented for a mismatched objective");
    assert.ok(res.errors.some((e) => /OBJECTIVE_MISMATCH/.test(e)), JSON.stringify(res.errors));
    assert.equal(input.reasoningRequest.objectiveHash, computeObjectiveHash(objective("atlas.budget", T)), "the input still carries the ORIGINAL objective fingerprint (never rebound to B)");
  });
});

/* ---- C the INSUFFICIENT_EVIDENCE readiness variant (genuinely missing from F91) ---- */
describe("F102-C a genuine INSUFFICIENT_EVIDENCE F90-shape input never reaches the planner and is never upgraded", () => {
  test("INSUFFICIENT_EVIDENCE halts with zero gateway calls, reported as itself", async () => {
    const obj = objective("atlas.budget", T);
    const { request } = toReasoningRequest(obj, { tenantId: T, readiness: "READY" });
    const ctx = insufficientContext(T);
    const readiness = evaluateCognitiveContextReadiness(ctx, obj);
    assert.equal(readiness.state, "INSUFFICIENT_EVIDENCE", "precondition: a real zero-evidence context evaluates INSUFFICIENT_EVIDENCE");
    const input = craftInput(request, ctx, readiness, T);
    const v = validateReasoningInput(input, T);
    assert.equal(v.ok, true, JSON.stringify(v.errors));
    assert.equal(v.state, "INSUFFICIENT_EVIDENCE", "the validator reports the input's own state, never upgrading");
    const { deps, captured } = makeOkDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: input, objective: obj, principal: principal(T), traceId: "f102-c", profile: PROFILE });
    assert.equal(captured.length, 0, "the planner/LLM is NOT called for an insufficient input");
    assert.equal(res.status, "INSUFFICIENT_EVIDENCE", "the block is reported as itself (§5), never promoted to READY");
    assert.equal(res.proposal, null);
  });
});

/* ---- H the two blocking readiness states stay DISTINCT (never collapsed) ---- */
describe("F102-H BLOCKED_CONFLICT and INSUFFICIENT_EVIDENCE stay distinct, both stopping before the planner", () => {
  test("each blocking state maps to itself with zero calls and a null proposal", async () => {
    const obj = objective("atlas.budget", T);
    const { request } = toReasoningRequest(obj, { tenantId: T, readiness: "READY" });

    const blockedReadiness = evaluateCognitiveContextReadiness(blockedContext(T), obj);
    assert.equal(blockedReadiness.state, "BLOCKED_CONFLICT");
    const blockedInput = craftInput(request, blockedContext(T), blockedReadiness, T);

    const insuffReadiness = evaluateCognitiveContextReadiness(insufficientContext(T), obj);
    assert.equal(insuffReadiness.state, "INSUFFICIENT_EVIDENCE");
    const insuffInput = craftInput(request, insufficientContext(T), insuffReadiness, T);

    const a = makeOkDeps();
    const b = makeOkDeps();
    const rBlocked = await planFromReasoningInput(a.deps, { reasoningInput: blockedInput, objective: obj, principal: principal(T), traceId: "f102-h1", profile: PROFILE });
    const rInsuff = await planFromReasoningInput(b.deps, { reasoningInput: insuffInput, objective: obj, principal: principal(T), traceId: "f102-h2", profile: PROFILE });

    assert.equal(a.captured.length, 0, "BLOCKED_CONFLICT never reaches the planner");
    assert.equal(b.captured.length, 0, "INSUFFICIENT_EVIDENCE never reaches the planner");
    const states = new Set([rBlocked.status, rInsuff.status]);
    assert.equal(states.size, 2, `the two blocking states stay distinct, got ${JSON.stringify([...states])}`);
    assert.ok(states.has("BLOCKED_CONFLICT") && states.has("INSUFFICIENT_EVIDENCE"), JSON.stringify([...states]));
    assert.equal(rBlocked.proposal, null);
    assert.equal(rInsuff.proposal, null);
  });
});
