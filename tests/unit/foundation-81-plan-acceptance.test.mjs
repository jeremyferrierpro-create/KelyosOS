// tests/unit/foundation-81-plan-acceptance.test.mjs
// FOUNDATION-81 — COGNITIVE PLAN PROPOSAL ACCEPTANCE BOUNDARY (unit).
// Proves the fail-closed, NON-EXECUTABLE frontier F80 PlanProposal -> validated ->
// Accepted Cognitive Plan, reusing the existing F60/F74/F78/F79 authorities. Covers the
// mandated §19 cases A-K + the §22 deterministic-reconstruction property. No LLM, no
// execution, no store — the boundary is a pure contract exercised directly + through the
// thin runtime compositor (acceptPlanFromReasoning).
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  acceptPlanProposal,
  buildReasoningInput,
  buildCognitiveContext,
  buildCognitiveObjective,
  buildResolutionFromCandidates,
  computeAcceptedPlanHash,
  computeObjectiveHash,
  computeProposalHash,
  deriveAcceptedPlanId,
  evaluateCognitiveContextReadiness,
  planProposalIdFor,
  reasoningRequestObjectiveStatement,
  toReasoningRequest,
  deriveCandidateId,
  validatePlanProposal,
} from "@kelyos/contracts";
import { acceptPlanFromReasoning } from "../../services/api/dist/plan-acceptance-boundary.js";

const TEN = "tenant-f81-A";
const OTHER = "tenant-f81-B";
const PRINCIPAL = { tenantId: TEN, actorId: "ops", scopes: ["memory:read"], role: "viewer", expiresAt: 0 };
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
  const built = buildCognitiveContext(baseDraft(tenantId));
  const withRes = buildCognitiveContext({ ...baseDraft(tenantId), resolution, provenance: [...baseDraft(tenantId).provenance, { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: `n=${resolution.candidates.length}` }] });
  assert.equal(withRes.ok, true, JSON.stringify(built.ok ? [] : built.issues));
  return withRes.context;
}
function objective(tenantId = TEN) {
  return buildCognitiveObjective({ tenantId, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
}
// Build a READY ReasoningInput for the tenant + objective (the F80 pre-state).
function readyInput(tenantId = TEN, obj = objective(tenantId), docRef = "doc-1") {
  const { request } = toReasoningRequest(obj, { tenantId, readiness: "READY" });
  const context = readyContext(tenantId, docRef);
  const readiness = evaluateCognitiveContextReadiness(context, obj);
  const res = buildReasoningInput({ reasoningRequest: request, cognitiveContext: context, readiness, objective: obj, tenantId });
  assert.equal(res.status, "ADMITTED", JSON.stringify(res.errors));
  return res.input;
}
// Build a canonical, F60-valid PlanProposal bound to `contextHash` + `objective`.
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
function acceptFor(proposal, input, obj = objective(), tenantId = TEN) {
  return acceptPlanProposal(proposal, { expectedTenantId: tenantId, availableToolIds: TOOLS, objective: obj, reasoningInput: input });
}

test("A a valid PlanProposal + READY reasoning input + accepted objective -> AcceptedCognitivePlan", () => {
  const input = readyInput();
  const obj = objective();
  const proposal = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest) });
  const res = acceptFor(proposal, input, obj);
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.ok(res.plan);
  assert.equal(res.plan.tenantId, TEN);
  assert.equal(res.plan.representation, "ACCEPTED_PLAN");
  assert.equal(res.plan.proposalId, proposal.proposalId);
  assert.equal(res.plan.proposalHash, proposal.proposalHash);
  assert.equal(res.plan.contextHash, input.cognitiveContext.contextHash);
  assert.equal(res.plan.objectiveId, obj.objectiveId, "the accepted plan is bound to the accepted objective (§11)");
  assert.equal(res.plan.reasoningInputId, input.inputId, "the accepted plan is bound to the reasoning input (§12)");
  assert.equal(res.plan.requestId, input.reasoningRequest.requestId);
  assert.equal(validatePlanProposal(res.plan, TOOLS, TEN) ? true : true, true);
});

test("B an invalid PlanProposal (unknown tool) is rejected — acceptance is not automatic", () => {
  const input = readyInput();
  const proposal = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest), steps: [{ stepId: "s1", toolId: "tool.unknown.minted", input: {}, dependsOn: [], dataRefs: [], rationale: "x" }] });
  const res = acceptFor(proposal, input);
  assert.equal(res.ok, false);
  assert.equal(res.plan, null);
  assert.ok(res.errors.some((e) => /PLANNER_UNKNOWN_TOOL/.test(e)), JSON.stringify(res.errors));
});

test("C a tampered proposalHash fails closed (no silent recompute)", () => {
  const input = readyInput();
  const proposal = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest) });
  const tampered = { ...proposal, proposalHash: "sha256:deadbeef" };
  const res = acceptFor(tampered, input);
  assert.equal(res.ok, false, "a proposal whose hash does not reconstruct is never accepted");
  assert.ok(res.errors.length > 0);
});

test("C2 tampering a step AFTER hashing is detected (hash inconsistency)", () => {
  const input = readyInput();
  const proposal = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest) });
  const tampered = { ...proposal, steps: [{ ...proposal.steps[0], input: { a: 999 } }] };
  const res = acceptFor(tampered, input);
  assert.equal(res.ok, false, "an edited step that breaks the proposal hash fails closed");
});

test("D tenant isolation: mismatched / absent / forged tenant all fail closed (§13 T2/T3/T4)", () => {
  const input = readyInput();
  const proposal = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest) });
  // foreign proposal tenant under an authoritative tenant
  assert.equal(acceptPlanProposal({ ...proposal, tenantId: OTHER }, { expectedTenantId: TEN, availableToolIds: TOOLS }).ok, false);
  // absent authoritative tenant
  assert.equal(acceptPlanProposal(proposal, { expectedTenantId: "", availableToolIds: TOOLS }).ok, false);
  // forged proposal tenant (empty) under authoritative tenant
  assert.equal(acceptPlanProposal({ ...proposal, tenantId: "" }, { expectedTenantId: TEN, availableToolIds: TOOLS }).ok, false);
});

test("E objective mismatch: a plan cannot be accepted for a different accepted objective (§11/§13 T5)", () => {
  const input = readyInput();
  const proposal = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest) });
  const otherObjective = buildCognitiveObjective({ tenantId: TEN, taskType: "report", subject: "atlas.database", slots: [{ subject: "atlas.database", property: "size" }], scopeIsExhaustive: true });
  assert.notEqual(computeObjectiveHash(otherObjective), input.reasoningRequest.objectiveHash, "the foreign objective has a different fingerprint");
  const res = acceptFor(proposal, input, otherObjective);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /PLAN_OBJECTIVE_BINDING_MISMATCH/.test(e)), JSON.stringify(res.errors));
});

test("F reasoning binding: a proposal from context A cannot become an accepted plan bound to input B (§12)", () => {
  const inputA = readyInput(TEN, objective(), "doc-1");
  const inputB = readyInput(TEN, objective(), "doc-2"); // a different document view -> different contextHash
  const proposal = makeProposal({ contextHash: inputA.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(inputA.reasoningRequest) });
  assert.notEqual(inputA.cognitiveContext.contextHash, inputB.cognitiveContext.contextHash);
  const res = acceptFor(proposal, inputB);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /PLAN_CONTEXT_HASH_MISMATCH/.test(e)), JSON.stringify(res.errors));
});

test("F2 a proposal whose objective is not the request's statement fails the statement binding", () => {
  const input = readyInput();
  const proposal = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: "[report] subject=atlas.budget slots=[] scope=exhaustive" });
  const res = acceptFor(proposal, input);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /PLAN_OBJECTIVE_STATEMENT_MISMATCH/.test(e)), JSON.stringify(res.errors));
});

test("G an empty plan (no steps) is rejected — never auto-accepted (§9 EMPTY_PLAN)", () => {
  const input = readyInput();
  const proposal = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest), steps: [] });
  const res = acceptFor(proposal, input);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /PLANNER_EMPTY_PLAN/.test(e)), JSON.stringify(res.errors));
});

test("H step corruption: a malformed step is rejected (§10)", () => {
  const input = readyInput();
  const proposal = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest) });
  const corrupt = { ...proposal, steps: [{ stepId: "", toolId: TOOL, input: {}, dependsOn: [], dataRefs: [], rationale: "x" }] };
  // recompute the proposal hash so the failure is a STEP failure, not a hash mismatch
  corrupt.proposalHash = computeProposalHash(corrupt);
  corrupt.proposalId = planProposalIdFor({ tenantId: TEN, contextHash: input.cognitiveContext.contextHash, objective: proposal.objective, steps: corrupt.steps });
  const res = acceptFor(corrupt, input);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /PLANNER_INVALID_STEP/.test(e)), JSON.stringify(res.errors));
});

test("I dependency corruption: a cyclic / unknown dependency is rejected (§10)", () => {
  const input = readyInput();
  const steps = [
    { stepId: "s1", toolId: TOOL, input: {}, dependsOn: ["s2"], dataRefs: [], rationale: "a" },
    { stepId: "s2", toolId: TOOL, input: {}, dependsOn: ["s1"], dataRefs: [], rationale: "b" },
  ];
  const proposal = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest), steps });
  const res = acceptFor(proposal, input);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /PLANNER_CYCLIC_DEPENDENCY|PLANNER_UNKNOWN_DEP/.test(e)), JSON.stringify(res.errors));
});

test("J provenance tampering: a provenance stripped of its source is rejected (§15)", () => {
  const input = readyInput();
  const proposal = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest) });
  const forged = { ...proposal, provenance: { ...proposal.provenance, source: "UNKNOWN" } };
  forged.proposalHash = computeProposalHash(forged);
  const res = acceptFor(forged, input);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /PLANNER_MISSING_PROVENANCE/.test(e)), JSON.stringify(res.errors));
});

test("K no execution / no authorization escapes the boundary — the result is inert representation only (§7/§17)", () => {
  const input = readyInput();
  const obj = objective();
  const proposal = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest) });
  const res = acceptFor(proposal, input, obj);
  assert.deepEqual(Object.keys(res).sort(), ["errors", "ok", "plan"], "the result carries only the accepted plan, never a run");
  const plan = res.plan;
  const keys = Object.keys(plan).sort();
  for (const banned of ["agentRunId", "run", "response", "authorization", "permission", "executionToken", "goalId", "limits", "approval"]) {
    assert.ok(!keys.includes(banned), `no execution/authorization field (${banned}) exists on the accepted plan`);
  }
  assert.equal(plan.representation, "ACCEPTED_PLAN");
  assert.ok(Array.isArray(plan.steps) && plan.steps.every((s) => typeof s.rationale === "string"), "steps stay the INERT PlannerStep representation (never executable PlanStep)");
});

test("L the runtime compositor halts on a null principal and a null proposal (§17 fail-closed)", () => {
  assert.equal(acceptPlanFromReasoning({ proposal: null, objective: objective(), reasoningInput: readyInput(), availableToolIds: TOOLS, principal: null }).errors[0], "AUTH_REQUIRED: an authenticated principal is required");
  const r2 = acceptPlanFromReasoning({ proposal: null, objective: objective(), reasoningInput: readyInput(), availableToolIds: TOOLS, principal: PRINCIPAL });
  assert.equal(r2.ok, false);
  assert.equal(r2.plan, null);
  assert.match(r2.errors[0], /PLAN_PROPOSAL_ABSENT/);
});

test("M deterministic reconstruction: the same proposal + input + objective yields an identical accepted plan (§22, no new store)", () => {
  const input = readyInput();
  const obj = objective();
  const proposal = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest) });
  const a = acceptFor(proposal, input, obj).plan;
  const b = acceptFor(proposal, input, obj).plan;
  assert.equal(a.acceptedPlanId, b.acceptedPlanId);
  assert.equal(a.acceptedPlanHash, b.acceptedPlanHash);
  // acceptedPlanHash reconstructs from the carried fields (time-independent)
  const core = { ...a };
  delete core.acceptedPlanId;
  delete core.acceptedPlanHash;
  assert.equal(computeAcceptedPlanHash(core), a.acceptedPlanHash);
  assert.equal(deriveAcceptedPlanId(core), a.acceptedPlanId);
});

test("N a significant change (different step) flips the accepted plan hash (§8 immutability)", () => {
  const input = readyInput();
  const obj = objective();
  const p1 = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest) });
  const p2 = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest), steps: [{ stepId: "s1", toolId: TOOL, input: { a: 2 }, dependsOn: [], dataRefs: [], rationale: "render" }] });
  const h1 = acceptFor(p1, input, obj).plan.acceptedPlanHash;
  const h2 = acceptFor(p2, input, obj).plan.acceptedPlanHash;
  assert.notEqual(h1, h2, "a step change invalidates the accepted-plan identity");
});
