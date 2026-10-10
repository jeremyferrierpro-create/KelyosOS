// tests/unit/foundation-90-reasoning-input-reentry.test.mjs
// FOUNDATION-90 — REASONING REQUEST → REASONING INPUT BOUNDARY (deterministic, in-memory, ZERO-LLM/PLANNER/EXECUTION).
// Proves the §15 matrix (A happy path / B invalid request / C non-accepted objective / D tenant isolation /
// E provenance preserved / F integrity tamper / G determinism / H ZERO-LLM / I ZERO-EXECUTION / J NO LOOP).
// F90 is a THIN F79 compositor: it transforms an F89-style re-entry ReasoningRequest into a validated ReasoningInput
// by DELEGATING to the EXISTING F79 assembleReasoningInput (-> buildReasoningInput). The produced ReasoningInput is
// deep-equal to a DIRECT assembleReasoningInput call (F90 == F79 — NEW_AUTHORITY = 0). No LLM, no planner, no execution,
// no AgentRun, no tool, no loop, no persistence. A ReasoningInput is never a plan / authorization / execution (§26).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  buildCognitiveObjective,
  toReasoningRequest,
  buildCognitiveContext,
  buildResolutionFromCandidates,
  buildConflictView,
  deriveCandidateId,
  evaluateCognitiveContextReadiness,
} from "../../packages/contracts/dist/index.js";

import { materializeReentryReasoningInput } from "../../services/api/dist/reasoning-input-reentry.js";
import { assembleReasoningInput } from "../../services/api/dist/reasoning-input.js";

const T = "f90-A-tenant";
const OTHER = "f90-B-tenant";
const principal = (t = T) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read"], role: "operator", expiresAt: Date.now() + 120_000 });
const continuationProvenance = (t = T) => ({
  actorId: "ops", tenantId: t, contextTraceId: `trace-${t}`, source: "PROPOSAL",
  sourceRef: `prop_${randomUUID().slice(0, 8)}`, conversationId: null, turnId: null,
});

const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
function cand(type, ref, tenantId = T, o = {}) {
  return {
    candidateId: deriveCandidateId(type, ref), type, tenantId,
    source: o.source ?? SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}`,
    ...(o.metadata ? { metadata: o.metadata } : {}),
  };
}
function assertion(ref, subject, property, value, tenantId = T) {
  return cand("MEMORY", ref, tenantId, { metadata: { kind: "FACT", subject, property, value } });
}
function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: `trace-${tenantId}`, tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "hello", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [
      { kind: "client", id: null, resolved: false },
      { kind: "project", id: null, resolved: false },
      { kind: "document", id: null, resolved: false },
    ],
    client: null, project: null, documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" },
    knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: `trace-${tenantId}` },
      { field: "tenantId", source: "AUTHENTICATED", kind: "FACT", ref: tenantId },
      { field: "principal", source: "AUTHENTICATED", kind: "FACT", ref: "ops" },
      { field: "request", source: "REQUEST", kind: "FACT", ref: "request.text" },
      { field: "client", source: "CRM", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "project", source: "PROJECT", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "documents", source: "DOCUMENT", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "permissions", source: "AUTHENTICATED", kind: "DERIVED", ref: "n=1" },
      { field: "capabilities", source: "DATASTORE", kind: "DERIVED", ref: "n=0" },
      { field: "memory", source: "MEMORY", kind: "UNKNOWN", ref: "no runtime" },
      { field: "knowledge", source: "KNOWLEDGE", kind: "UNKNOWN", ref: "none" },
    ],
    assembledAt: null, ...overrides,
  };
}
/** A valid tenant context carrying surviving non-conflicting evidence (=> READY). */
function readyContext(tenantId = T) {
  const resolution = buildResolutionFromCandidates(tenantId, [cand("DOCUMENT", "doc-1", tenantId), cand("PROJECT", "proj-1", tenantId)]);
  const built = buildCognitiveContext(baseDraft(tenantId, {
    resolution,
    provenance: [...baseDraft(tenantId).provenance, { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: `n=${resolution.candidates.length}` }],
  }));
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}
/** A valid context carrying a conflict relevant to the objective (=> BLOCKED_CONFLICT). */
function blockedContext() {
  const assertions = [assertion("m-1", "atlas.budget", "total", 100), assertion("m-2", "atlas.budget", "total", 200)];
  const conflicts = buildConflictView(T, assertions);
  const built = buildCognitiveContext(baseDraft(T, {
    resolution: buildResolutionFromCandidates(T, assertions),
    conflicts,
    provenance: [
      ...baseDraft(T).provenance,
      { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: `n=${assertions.length}` },
      { field: "conflicts", source: "DERIVED", kind: "DERIVED", ref: `k=${conflicts.conflicts.length}` },
    ],
  }));
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}
/** A valid context with NO evidence (=> INSUFFICIENT_EVIDENCE). */
function emptyContext() {
  const built = buildCognitiveContext(baseDraft(T));
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}

function validObjective(tenantId = T) {
  return buildCognitiveObjective({
    tenantId, taskType: "budget_report", subject: "atlas.budget",
    slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true,
  });
}

/** A full re-entry stack: an F89-style ReasoningRequest + its accepted objective + a READY context + provenance. */
function reentryStack(tenantId = T) {
  const objective = validObjective(tenantId);
  const provenance = continuationProvenance(tenantId);
  const { request } = toReasoningRequest(objective, { tenantId, readiness: "READY", provenance });
  assert.ok(request, "the F78 request projects");
  const cognitiveContext = readyContext(tenantId);
  return { objective, provenance, request, cognitiveContext, tenantId };
}

/* ------------------------- A happy path (§15 A / §16 reuse) ----------------- */
describe("F90-A a valid re-entry ReasoningRequest becomes a valid ReasoningInput via F79 (§15 A / §16)", () => {
  it("valid request + READY context => PRODUCED / admitted, and deep-equals a DIRECT assembleReasoningInput (F90 == F79)", () => {
    const s = reentryStack();
    const f90 = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f90-a" });
    assert.equal(f90.ok, true, JSON.stringify(f90.errors));
    assert.equal(f90.outcome, "PRODUCED");
    assert.equal(f90.status, "ADMITTED");
    assert.equal(f90.admitted, true);
    assert.equal(f90.reasoningInputCreated, true);
    assert.ok(f90.input, "a ReasoningInput is produced");
    assert.equal(f90.input.tenantId, T);
    assert.equal(f90.input.reasoningRequest.requestId, s.request.requestId, "the F78/F89 request is reused verbatim");
    assert.equal(f90.inputId, `reasoning_input_${f90.reasoningInputHash}`, "the input identity is the F79 content-bound id");

    // §16 — F90 REUSES F79: the produced ReasoningInput is byte-identical to a direct assembleReasoningInput call.
    const direct = assembleReasoningInput({ reasoningRequest: s.request, cognitiveContext: s.cognitiveContext, objective: s.objective, tenantId: T });
    assert.equal(direct.status, "ADMITTED", JSON.stringify(direct.errors));
    assert.deepEqual(f90.input, direct.input, "F90 delegates wholly to F79 (NEW_AUTHORITY = 0)");
  });

  it("the input carries NO authority/execution field and is never a plan / authorization / execution (§26)", () => {
    const s = reentryStack();
    const f90 = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f90-a2" });
    const allowed = ["inputId", "tenantId", "reasoningRequest", "cognitiveContext", "readiness", "reasoningInputHash"];
    assert.deepEqual(Object.keys(f90.input).sort(), [...allowed].sort(), "exactly the minimal F79 ReasoningInput fields");
    assert.equal(f90.provenance.reasoningInputNotPlan, true);
    assert.equal(f90.provenance.reasoningInputNotAuthorization, true);
    assert.equal(f90.provenance.reasoningInputNotExecution, true);
  });
});

/* ------------------------- B invalid request (§15 B) ------------------------ */
describe("F90-B an invalid ReasoningRequest is refused fail-closed (§15 B)", () => {
  it("an absent request => REJECTED REQUEST_ABSENT, no input", () => {
    const s = reentryStack();
    const f90 = materializeReentryReasoningInput({ reasoningRequest: null, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f90-b" });
    assert.equal(f90.outcome, "REJECTED");
    assert.equal(f90.reasoningInputCreated, false);
    assert.equal(f90.input, null);
    assert.equal(f90.reason, "REQUEST_ABSENT", JSON.stringify(f90.errors));
  });
  it("an absent objective => REJECTED OBJECTIVE_ABSENT", () => {
    const s = reentryStack();
    const f90 = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: null, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f90-b2" });
    assert.equal(f90.outcome, "REJECTED");
    assert.equal(f90.reason, "OBJECTIVE_ABSENT", JSON.stringify(f90.errors));
  });
  it("an absent context => REJECTED CONTEXT_ABSENT", () => {
    const s = reentryStack();
    const f90 = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: s.objective, cognitiveContext: null, principal: principal(T), traceId: "f90-b3" });
    assert.equal(f90.outcome, "REJECTED");
    assert.equal(f90.reason, "CONTEXT_ABSENT", JSON.stringify(f90.errors));
  });
});

/* ------------------------- C non-accepted objective (§15 C) ----------------- */
describe("F90-C a non-accepted objective never becomes a ReasoningInput (§15 C — F76 bypass refused by F79)", () => {
  it("a candidate-shaped objective => REJECTED OBJECTIVE_NOT_ACCEPTED", () => {
    const s = reentryStack();
    const candidate = { ...s.objective, proposal: {}, candidateHash: "x", status: "PROPOSED" };
    const f90 = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: candidate, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f90-c" });
    assert.equal(f90.outcome, "REJECTED");
    assert.equal(f90.input, null);
    assert.ok(f90.errors.some((e) => e.startsWith("OBJECTIVE_NOT_ACCEPTED")), JSON.stringify(f90.errors));
  });
});

/* ------------------------- D tenant isolation (§10 / §15 D) ----------------- */
describe("F90-D tenant isolation — a foreign principal is refused, tenant comes ONLY from the principal (§10)", () => {
  it("tenant A principal + tenant A request => ACCEPT", () => {
    const s = reentryStack(T);
    const f90 = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f90-d-ok" });
    assert.equal(f90.outcome, "PRODUCED");
    assert.equal(f90.input.tenantId, T);
  });
  it("tenant A request under tenant B principal => DENY (F79 cross-tenant check)", () => {
    const s = reentryStack(T);
    const f90 = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(OTHER), traceId: "f90-d-foreign" });
    assert.equal(f90.outcome, "REJECTED");
    assert.equal(f90.input, null, "a tenant-A request never yields an admissible input under a tenant-B principal");
    assert.ok(f90.errors.some((e) => e.startsWith("REQUEST_TENANT_MISMATCH")), JSON.stringify(f90.errors));
  });
  it("a missing principal => AUTH_REQUIRED (fail-closed)", () => {
    const s = reentryStack();
    const f90 = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: null, traceId: "f90-d-noauth" });
    assert.equal(f90.outcome, "REJECTED");
    assert.equal(f90.reason, "AUTH_REQUIRED", JSON.stringify(f90.errors));
  });
});

/* ------------------------- E provenance preserved (§11 / §15 E) ------------- */
describe("F90-E provenance is never lost across ReasoningRequest → ReasoningInput (§11)", () => {
  it("the request provenance is carried VERBATIM onto the input", () => {
    const s = reentryStack();
    const f90 = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f90-e" });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));
    assert.ok(f90.input.reasoningRequest.provenance, "the input's request keeps a provenance");
    assert.equal(f90.input.reasoningRequest.provenance.sourceRef, s.provenance.sourceRef, "the continuation sourceRef is preserved (no invented F90 provenance)");
    assert.deepEqual(f90.input.reasoningRequest.provenance, s.provenance, "the provenance object is reused verbatim by F79");
  });
});

/* ------------------------- F integrity tamper (§8 / §15 F) ------------------ */
describe("F90-F a tampered request is refused — F79 re-derives the fingerprints (§8 / §15 F)", () => {
  it("a request whose subject was edited after projection fails the hash re-derivation", () => {
    const s = reentryStack();
    const tampered = { ...s.request, subject: "hijacked.subject" };
    const f90 = materializeReentryReasoningInput({ reasoningRequest: tampered, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f90-f" });
    assert.equal(f90.outcome, "REJECTED");
    assert.equal(f90.input, null, "a tampered request NEVER becomes a ReasoningInput");
    assert.ok(f90.errors.some((e) => /REQUEST_ID_MISMATCH|REQUEST_HASH_MISMATCH|REQUEST_FIELDS_MISMATCH/.test(e)), JSON.stringify(f90.errors));
  });
});

/* ------------------------- G determinism (§12 / §15 G) ---------------------- */
describe("F90-G the same valid input yields an identical ReasoningInput (§12 / §15 G)", () => {
  it("replay ×2 => deepEqual input, stable reasoningInputHash / inputId", () => {
    const s = reentryStack();
    const a = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f90-g1" });
    const b = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f90-g2" });
    assert.equal(a.outcome, "PRODUCED", JSON.stringify(a.errors));
    assert.equal(a.inputId, b.inputId, "the input identity is content-bound and stable");
    assert.equal(a.reasoningInputHash, b.reasoningInputHash);
    assert.deepEqual(a.input, b.input, "same input => identical ReasoningInput (pure F79 delegation)");
  });
});

/* ------------------------- H / I zero-LLM / zero-execution (§7 / §15 H,I) --- */
describe("F90-H/I the boundary is inert — ZERO LLM / planner / execution / agent-run / tool / outcome (§7 / §15 H,I)", () => {
  it("every counter is structurally 0 on the happy path AND on a refusal", () => {
    const s = reentryStack();
    const ok = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f90-hi-ok" });
    for (const r of [ok, materializeReentryReasoningInput({ reasoningRequest: null, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f90-hi-no" })]) {
      assert.equal(r.llmCalls, 0);
      assert.equal(r.plannerCalls, 0);
      assert.equal(r.executionCalls, 0);
      assert.equal(r.agentRuns, 0);
      assert.equal(r.toolExecutions, 0);
      assert.equal(r.outcomeDelta, 0);
    }
  });
});

/* ------------------------- J no loop (§14 / §15 J) -------------------------- */
describe("F90-J the chain STOPS at ReasoningInput — never a plan / downstream / recall (§14 / §15 J)", () => {
  it("no downstream stage is created and the result is subordinate to F79", () => {
    const s = reentryStack();
    const f90 = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f90-j" });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));
    assert.equal(f90.planProposalCreated, false, "F90 never creates a PlanProposal (F80)");
    assert.equal(f90.executionCandidateCreated, false, "F90 never creates an ExecutionCandidate (F82)");
    assert.equal(f90.executionAuthorizationCreated, false, "F90 never creates an ExecutionAuthorization (F83)");
    assert.equal(f90.provenance.neverCallsPlanner, true);
    assert.equal(f90.provenance.noAutomaticLoop, true);
    assert.equal(f90.provenance.f79Canonical, true);
    assert.equal(f90.provenance.notASourceOfTruth, true);
  });
});

/* ------------------------- readiness gate never upgraded (§6/§9) ------------ */
describe("F90 readiness gate — BLOCKED / INSUFFICIENT never become an admissible input (§9/§12)", () => {
  it("a BLOCKED_CONFLICT context => BLOCKED_CONFLICT, no input, never upgraded", () => {
    const objective = validObjective();
    const cognitiveContext = blockedContext();
    const { request } = toReasoningRequest(objective, { tenantId: T, readiness: "READY" });
    const readiness = evaluateCognitiveContextReadiness(cognitiveContext, objective);
    assert.equal(readiness.state, "BLOCKED_CONFLICT");
    const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective, cognitiveContext, principal: principal(T), traceId: "f90-blocked", readiness });
    assert.equal(f90.outcome, "BLOCKED_CONFLICT");
    assert.equal(f90.admitted, false);
    assert.equal(f90.input, null);
  });
  it("an INSUFFICIENT_EVIDENCE context => INSUFFICIENT_EVIDENCE, no input", () => {
    const objective = validObjective();
    const cognitiveContext = emptyContext();
    const { request } = toReasoningRequest(objective, { tenantId: T, readiness: "READY" });
    const readiness = evaluateCognitiveContextReadiness(cognitiveContext, objective);
    assert.equal(readiness.state, "INSUFFICIENT_EVIDENCE");
    const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective, cognitiveContext, principal: principal(T), traceId: "f90-insufficient", readiness });
    assert.equal(f90.outcome, "INSUFFICIENT_EVIDENCE");
    assert.equal(f90.input, null);
  });
});
