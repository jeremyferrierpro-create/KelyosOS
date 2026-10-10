// tests/unit/foundation-104-accepted-plan-to-candidate.test.mjs
// FOUNDATION-104 — ACCEPTED COGNITIVE PLAN -> EXPLICIT F82 INVOCATION -> ExecutionCandidate -> STOP.
//
// F104 audits the frontier F92 AcceptedCognitivePlan -> materialization -> inert ExecutionCandidate.
// That frontier IS the existing F82 pair (contract gate materializeExecutionCandidate + runtime seam
// materializePlanFromAccepted), already covered by FOUNDATION-82 (A-O) and FOUNDATION-93 (A-P) and
// guarded by architecture guards 14aq (F82 internals) + 14bb (F93 frontier link). F104 creates NO new
// authority and NO production change (decision = REUSE).
//
// This file adds ONLY the two genuinely-missing increments that the canonical suites never exercise:
//   (1) UNBOUND accepted plan -> candidate: FOUNDATION-103 proved acceptPlanProposal may accept a plan
//       WITHOUT an objective/reasoningInput (plan.objectiveId/reasoningInputId/requestId === null). F82
//       K/N only materialize a BOUND plan without passing the binding opts (the candidate then still
//       carries the plan's NON-null objectiveId). No existing test feeds a plan whose objectiveId is
//       ACTUALLY null and asserts the candidate's upstream binding identities are null (per contract
//       L348-351 `p.objectiveId ?? null`), while preserving acceptedPlan/proposal/context identity and
//       remaining inert/non-authorizing.
//   (2) UNRESOLVED-DEPENDENCY readiness fold: the materializer's per-step DAG check (L290) fail-closes
//       to NOT_READY + STEP_DEPENDENCY_UNRESOLVED even when the accepted-plan hash + per-step structural
//       validation pass. F82-H exercises only the empty-capability (STEP_CAPABILITY_UNAVAILABLE) and
//       unresolvable-risk (STEP_CAPABILITY_UNKNOWN) branches; the dependency branch is never asserted.
//
// No LLM, no execution, no store, no tool invocation, no F83 authorization, no F84 execution.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  acceptPlanProposal,
  buildReasoningInput,
  buildCognitiveContext,
  buildCognitiveObjective,
  buildResolutionFromCandidates,
  computeAcceptedPlanHash,
  computeProposalHash,
  deriveAcceptedPlanId,
  deriveCandidateId,
  evaluateCognitiveContextReadiness,
  materializeExecutionCandidate,
  planProposalIdFor,
  reasoningRequestObjectiveStatement,
  toReasoningRequest,
} from "@kelyos/contracts";
import { materializePlanFromAccepted } from "../../services/api/dist/plan-materialization-boundary.js";

const TEN = "tenant-f104-A";
const PRINCIPAL = { tenantId: TEN, actorId: "ops", scopes: ["memory:read"], role: "operator", expiresAt: 0 };
const TOOL = "tool.report.render";
const TOOLS = new Set([TOOL]);

const SOURCE_FOR = { DOCUMENT: "DOCUMENT", PROJECT: "PROJECT", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function baseDraft(tenantId) {
  return {
    traceId: "t", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [], client: null, project: null, documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "t" },
      { field: "tenantId", source: "AUTHENTICATED", kind: "FACT", ref: tenantId },
      { field: "principal", source: "AUTHENTICATED", kind: "FACT", ref: "ops" },
      { field: "request", source: "REQUEST", kind: "FACT", ref: "r" },
      { field: "client", source: "CRM", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "project", source: "PROJECT", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "documents", source: "DOCUMENT", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "permissions", source: "AUTHENTICATED", kind: "DERIVED", ref: "n=1" },
      { field: "capabilities", source: "DATASTORE", kind: "DERIVED", ref: "n=0" },
      { field: "memory", source: "MEMORY", kind: "UNKNOWN", ref: "none" },
      { field: "knowledge", source: "KNOWLEDGE", kind: "UNKNOWN", ref: "none" },
    ],
    assembledAt: null,
  };
}
function readyContext(tenantId, docRef = "doc-1") {
  const resolution = buildResolutionFromCandidates(tenantId, [cand("DOCUMENT", docRef, tenantId)]);
  const withRes = buildCognitiveContext({ ...baseDraft(tenantId), resolution, provenance: [...baseDraft(tenantId).provenance, { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: `n=${resolution.candidates.length}` }] });
  assert.equal(withRes.ok, true, JSON.stringify(withRes.issues));
  return withRes.context;
}
function objective(tenantId = TEN) {
  return buildCognitiveObjective({ tenantId, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
}
function readyInput(tenantId = TEN, obj = objective(tenantId), docRef = "doc-1") {
  const { request } = toReasoningRequest(obj, { tenantId, readiness: "READY" });
  const context = readyContext(tenantId, docRef);
  const readiness = evaluateCognitiveContextReadiness(context, obj);
  const res = buildReasoningInput({ reasoningRequest: request, cognitiveContext: context, readiness, objective: obj, tenantId });
  assert.equal(res.status, "ADMITTED", JSON.stringify(res.errors));
  return res.input;
}
function makeProposal({ tenantId = TEN, contextHash, objective: objStatement, steps, overrides = {} }) {
  const fullSteps = (steps ?? [{ stepId: "s1", toolId: TOOL, input: { a: 1 }, dependsOn: [], dataRefs: [], rationale: "render" }]);
  const provenance = { source: "ollama", provider: "ollama", model: "qwen3:1.7b", modelVersion: "1", plannerVersion: "f60.1", createdAt: "2026-01-01T00:00:00.000Z", correlationId: "c1", ...overrides.provenance };
  const base = {
    plannerId: "planner-f60", provider: "ollama", model: "qwen3:1.7b", modelVersion: "1",
    contextHash, tenantId, objective: objStatement, steps: fullSteps,
    uncertainty: 0.4, missingInfo: [], status: "LLM_PROPOSAL_ACCEPTED", provenance,
    ...overrides.body,
  };
  const proposalHash = computeProposalHash(base);
  const proposalId = planProposalIdFor({ tenantId, contextHash, objective: objStatement, steps: fullSteps });
  return { ...base, proposalId, proposalHash };
}
// A valid BOUND F81 accepted plan (the ordinary F82 input).
function acceptedPlan(tenantId = TEN) {
  const input = readyInput(tenantId);
  const obj = objective(tenantId);
  const proposal = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest) });
  const res = acceptPlanProposal(proposal, { expectedTenantId: tenantId, availableToolIds: TOOLS, objective: obj, reasoningInput: input });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  return { plan: res.plan, input, obj, proposal };
}
// A genuinely UNBOUND F81 accepted plan (the FOUNDATION-103 branch: no objective / no reasoning input).
function unboundAcceptedPlan(tenantId = TEN) {
  const context = readyContext(tenantId);
  const proposal = makeProposal({ contextHash: context.contextHash, objective: "unbound objective statement" });
  const res = acceptPlanProposal(proposal, { expectedTenantId: tenantId, availableToolIds: TOOLS });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  return { plan: res.plan, proposal };
}
function cap(toolId, { riskClass = "L1", capabilities = ["report"], deterministic = true, requiresApproval = false } = {}) {
  return { toolId, version: "1", riskClass, capabilities, deterministic, requiresApproval };
}
function matGate(plan, { tenantId = TEN, capabilities = [cap(TOOL)], objective: obj = null, reasoningInput = null } = {}) {
  return materializeExecutionCandidate(plan, { expectedTenantId: tenantId, capabilities, objective: obj, reasoningInput });
}

// ===========================================================================
// Increment (1): UNBOUND accepted plan -> candidate with null upstream binding identities.
// ===========================================================================

test("F104-1 an UNBOUND accepted plan (F103 branch) materializes via the explicit F82 seam to a candidate whose upstream binding identities are null — and stays inert", () => {
  const { plan } = unboundAcceptedPlan();
  assert.equal(plan.objectiveId, null, "precondition: the accepted plan is unbound (F103)");
  assert.equal(plan.reasoningInputId, null);
  assert.equal(plan.requestId, null);
  // EXPLICIT invocation of the canonical materialization entry (the runtime seam).
  const res = materializePlanFromAccepted({ plan, capabilities: [cap(TOOL)], principal: PRINCIPAL });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  const c = res.candidate;
  assert.equal(c.representation, "EXECUTION_CANDIDATE");
  assert.equal(c.tenantId, TEN);
  // accepted-plan identity + upstream proposal/context identity are PRESERVED...
  assert.equal(c.acceptedPlanId, plan.acceptedPlanId);
  assert.equal(c.acceptedPlanHash, plan.acceptedPlanHash);
  assert.equal(c.proposalId, plan.proposalId);
  assert.equal(c.proposalHash, plan.proposalHash);
  assert.equal(c.contextHash, plan.contextHash);
  // ...while the objective/reasoning binding identities are null (per contract `p.x ?? null`).
  assert.equal(c.objectiveId, null);
  assert.equal(c.objectiveHash, null);
  assert.equal(c.reasoningInputId, null);
  assert.equal(c.requestId, null);
  assert.equal(c.readiness, "READY");
  for (const banned of ["goalId", "limits", "authorization", "permission", "scopeGrant", "executionToken", "approval", "agentRunId", "run", "response"]) {
    assert.ok(!(banned in c), `an unbound candidate carries no authorization/execution field (${banned})`);
  }
  assert.ok(!/AUTHORIZED|ALLOWED/.test(JSON.stringify(c)));
});

test("F104-2 the seam and the contract gate agree on the UNBOUND plan — one authority, null binding identities preserved", () => {
  const { plan } = unboundAcceptedPlan();
  const viaSeam = materializePlanFromAccepted({ plan, capabilities: [cap(TOOL)], principal: PRINCIPAL });
  const viaGate = matGate(plan, { capabilities: [cap(TOOL)] });
  assert.equal(viaSeam.ok, true, JSON.stringify(viaSeam.errors));
  assert.equal(viaGate.ok, true, JSON.stringify(viaGate.errors));
  assert.equal(viaSeam.candidate.candidateId, viaGate.candidate.candidateId, "the seam adds no second logic — it delegates to the SAME gate");
  assert.equal(viaSeam.candidate.objectiveId, null);
  assert.equal(viaGate.candidate.reasoningInputId, null);
});

// ===========================================================================
// Increment (2): UNRESOLVED-DEPENDENCY readiness fold fail-closes to NOT_READY.
// ===========================================================================

test("F104-3 a step with an unresolved dependency fails closed to NOT_READY + STEP_DEPENDENCY_UNRESOLVED even when hash integrity and per-step validation pass — never promoted to READY", () => {
  const { plan } = acceptedPlan();
  // Add a second step whose dependsOn references a step id that does not exist in the plan.
  const s1 = { ...plan.steps[0] };
  const s2 = { stepId: "s2", toolId: TOOL, input: { b: 2 }, dependsOn: ["ghost-step"], dataRefs: [], rationale: "depends on a missing step" };
  const core = { ...plan, steps: [s1, s2] };
  delete core.acceptedPlanId; delete core.acceptedPlanHash;
  // Re-hash with the EXISTING F81 authorities so integrity gates pass and only the DAG fold is exercised.
  const forged = { ...plan, steps: [s1, s2], acceptedPlanHash: computeAcceptedPlanHash(core), acceptedPlanId: deriveAcceptedPlanId(core) };
  const res = matGate(forged, { capabilities: [cap(TOOL), cap(TOOL)] });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  const c = res.candidate;
  assert.equal(c.representation, "EXECUTION_CANDIDATE");
  assert.equal(c.readiness, "NOT_READY", "an unresolved dependency makes the whole candidate NOT_READY");
  const byId = Object.fromEntries(c.steps.map((s) => [s.stepId, s]));
  assert.equal(byId.s1.materializationStatus, "READY", "the well-formed step is still READY");
  assert.equal(byId.s2.materializationStatus, "NOT_READY", "the dangling-dep step is NOT_READY, never READY");
  assert.ok(c.blockers.some((b) => /STEP_DEPENDENCY_UNRESOLVED:s2/.test(b)), JSON.stringify(c.blockers));
  for (const banned of ["authorization", "permission", "scopeGrant", "executionToken", "approval", "agentRunId", "run"]) {
    assert.ok(!(banned in c), `a NOT_READY candidate still carries no authorization/execution field (${banned})`);
  }
  assert.notEqual(c.representation, "AUTHORIZED");
});
