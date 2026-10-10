// tests/unit/foundation-82-plan-materialization.test.mjs
// FOUNDATION-82 — COGNITIVE PLAN MATERIALIZATION & EXECUTION READINESS BOUNDARY (unit).
// Proves the fail-closed, NON-EXECUTABLE, NON-AUTHORIZING frontier F81 AcceptedCognitivePlan
// -> materialization/readiness -> inert ExecutionCandidate, reusing the existing
// F56/F58/F60/F74/F79/F81 authorities. Covers the mandated §16 cases A-L + the deterministic
// identity/repeat properties (§6). No LLM, no execution, no store, no tool invocation.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  acceptPlanProposal,
  buildReasoningInput,
  buildCognitiveContext,
  buildCognitiveObjective,
  buildResolutionFromCandidates,
  computeAcceptedPlanHash,
  computeExecutionCandidateHash,
  computeObjectiveHash,
  computeProposalHash,
  deriveAcceptedPlanId,
  deriveCandidateId,
  deriveExecutionCandidateId,
  evaluateCognitiveContextReadiness,
  materializeExecutionCandidate,
  planProposalIdFor,
  reasoningRequestObjectiveStatement,
  toReasoningRequest,
} from "@kelyos/contracts";
import { materializePlanFromAccepted } from "../../services/api/dist/plan-materialization-boundary.js";

const TEN = "tenant-f82-A";
const OTHER = "tenant-f82-B";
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
// Build a VALID F81 accepted cognitive plan (the F82 input).
function acceptedPlan(tenantId = TEN) {
  const input = readyInput(tenantId);
  const obj = objective(tenantId);
  const proposal = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest) });
  const res = acceptPlanProposal(proposal, { expectedTenantId: tenantId, availableToolIds: TOOLS, objective: obj, reasoningInput: input });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  return { plan: res.plan, input, obj, proposal };
}
// A known capability reference (existing F56 CognitiveCapability shape).
function cap(toolId, { riskClass = "L1", capabilities = ["report"], deterministic = true, requiresApproval = false } = {}) {
  return { toolId, version: "1", riskClass, capabilities, deterministic, requiresApproval };
}
function matFor(plan, { tenantId = TEN, capabilities = [cap(TOOL)], objective: obj = null, reasoningInput = null } = {}) {
  return materializeExecutionCandidate(plan, { expectedTenantId: tenantId, capabilities, objective: obj, reasoningInput });
}

test("A a valid AcceptedCognitivePlan + a matching capability -> inert ExecutionCandidate (READY), bound to the exact plan", () => {
  const { plan, obj, input } = acceptedPlan();
  const res = matFor(plan, { capabilities: [cap(TOOL)], objective: obj, reasoningInput: input });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  const cand = res.candidate;
  assert.equal(cand.representation, "EXECUTION_CANDIDATE");
  assert.equal(cand.tenantId, TEN);
  assert.equal(cand.acceptedPlanId, plan.acceptedPlanId);
  assert.equal(cand.acceptedPlanHash, plan.acceptedPlanHash);
  assert.equal(cand.proposalId, plan.proposalId);
  assert.equal(cand.proposalHash, plan.proposalHash);
  assert.equal(cand.contextHash, plan.contextHash);
  assert.equal(cand.objectiveId, obj.objectiveId, "the candidate is bound to the accepted objective");
  assert.equal(cand.reasoningInputId, input.inputId, "the candidate is bound to the reasoning input");
  assert.equal(cand.readiness, "READY");
  assert.equal(cand.steps.length, 1);
  assert.equal(cand.steps[0].materializationStatus, "READY");
});

test("B a non-accepted plan (a raw PlanProposal) is rejected — materialization is not acceptance", () => {
  const { proposal } = acceptedPlan();
  const res = matFor(proposal);
  assert.equal(res.ok, false);
  assert.equal(res.candidate, null);
  assert.ok(res.errors.some((e) => /NOT_AN_ACCEPTED_PLAN/.test(e)), JSON.stringify(res.errors));
});

test("C a plan bound to a DIFFERENT accepted objective fails the objective binding (§11)", () => {
  const { plan, input } = acceptedPlan();
  const foreign = buildCognitiveObjective({ tenantId: TEN, taskType: "report", subject: "atlas.database", slots: [{ subject: "atlas.database", property: "size" }], scopeIsExhaustive: true });
  const res = matFor(plan, { capabilities: [cap(TOOL)], objective: foreign, reasoningInput: input });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /OBJECTIVE_BINDING_MISMATCH/.test(e)), JSON.stringify(res.errors));
});

test("D a plan whose reasoning input is not the one it references fails the reasoning binding (§12)", () => {
  const { plan, obj } = acceptedPlan();
  const inputB = readyInput(TEN, objective(), "doc-2"); // different contextHash than the plan's
  assert.notEqual(plan.contextHash, inputB.cognitiveContext.contextHash);
  const res = matFor(plan, { capabilities: [cap(TOOL)], objective: obj, reasoningInput: inputB });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /CONTEXT_HASH_MISMATCH/.test(e)), JSON.stringify(res.errors));
});

test("E a tampered accepted plan (broken acceptedPlanHash) fails closed — no silent recompute", () => {
  const { plan } = acceptedPlan();
  const tampered = { ...plan, acceptedPlanHash: "sha256:deadbeef" };
  const res = matFor(tampered);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /ACCEPTED_PLAN_HASH_MISMATCH/.test(e)), JSON.stringify(res.errors));
});

test("F tenant isolation: a foreign authoritative tenant fails closed (§10)", () => {
  const { plan } = acceptedPlan();
  assert.equal(matFor(plan, { tenantId: OTHER }).ok, false);
  assert.match(matFor(plan, { tenantId: OTHER }).errors[0], /PLAN_TENANT_MISMATCH/);
  assert.match(matFor(plan, { tenantId: "" }).errors[0], /TENANT_INVALID/);
});

test("G a malformed step in an otherwise-integrity-valid plan is rejected (§7)", () => {
  const { plan } = acceptedPlan();
  const corruptSteps = [{ ...plan.steps[0], stepId: "" }];
  const core = { ...plan, steps: corruptSteps };
  delete core.acceptedPlanId; delete core.acceptedPlanHash;
  const forged = { ...plan, steps: corruptSteps, acceptedPlanHash: computeAcceptedPlanHash(core), acceptedPlanId: deriveAcceptedPlanId(core) };
  const res = matFor(forged);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /STEP_MALFORMED/.test(e)), JSON.stringify(res.errors));
});

test("H an unknown capability stays UNKNOWN/PARTIAL (never promoted to a permission), an unavailable tool stays NOT_READY (§7/§8)", () => {
  const { plan } = acceptedPlan();
  // capability present but risk/capability unresolvable => UNKNOWN, never READY/ALLOWED.
  const unknown = matFor(plan, { capabilities: [cap(TOOL, { riskClass: "UNKNOWN", capabilities: [] })] });
  assert.equal(unknown.ok, true, JSON.stringify(unknown.errors));
  assert.equal(unknown.candidate.readiness, "PARTIAL");
  assert.equal(unknown.candidate.steps[0].materializationStatus, "UNKNOWN");
  assert.ok(unknown.candidate.blockers.some((b) => /STEP_CAPABILITY_UNKNOWN/.test(b)));
  assert.ok(!/ALLOWED|AUTHORIZED/.test(JSON.stringify(unknown.candidate)));
  // tool with NO reference at all => NOT_READY.
  const none = matFor(plan, { capabilities: [] });
  assert.equal(none.candidate.readiness, "NOT_READY");
  assert.equal(none.candidate.steps[0].materializationStatus, "NOT_READY");
});

test("I a mutation/approval-bearing step is materialized with an informational blocker, never authorized (§9/§12)", () => {
  const { plan } = acceptedPlan();
  const res = matFor(plan, { capabilities: [cap(TOOL, { riskClass: "L3", capabilities: ["write"], requiresApproval: true })] });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.equal(res.candidate.steps[0].mutationPotential, "MUTATION_BEARING");
  assert.ok(res.candidate.blockers.some((b) => /MUTATION_AUTHORIZATION_REQUIRED/.test(b)), "the future execution authority is named, not granted");
  assert.ok(!("authorization" in res.candidate) && !("agentRunId" in res.candidate), "materialization creates no authorization / no AgentRun");
});

test("J a tool-bearing step is validated structurally against the capability model, but no tool is invoked (§8)", () => {
  const { plan } = acceptedPlan();
  const res = matFor(plan, { capabilities: [cap(TOOL, { capabilities: ["report"] })] });
  assert.equal(res.ok, true);
  assert.equal(res.candidate.steps[0].requiredTool, TOOL, "the tool is referenced by string id only");
  assert.deepEqual(res.candidate.steps[0].requiredCapabilities, ["report"]);
  assert.equal(res.candidate.readiness, "READY");
});

test("K deterministic identity: the same candidate reconstructs the same id/hash; no new authority (§6)", () => {
  const { plan } = acceptedPlan();
  const a = matFor(plan).candidate;
  const b = matFor(plan).candidate;
  assert.equal(a.candidateId, b.candidateId);
  assert.equal(a.candidateHash, b.candidateHash);
  const core = { ...a }; delete core.candidateId; delete core.candidateHash;
  assert.equal(computeExecutionCandidateHash(core), a.candidateHash);
  assert.equal(deriveExecutionCandidateId(core), a.candidateId);
});

test("L repeated materialization of the same accepted plan is byte-identical (§6)", () => {
  const { plan, obj, input } = acceptedPlan();
  const one = matFor(plan, { capabilities: [cap(TOOL)], objective: obj, reasoningInput: input });
  const two = matFor(plan, { capabilities: [cap(TOOL)], objective: obj, reasoningInput: input });
  assert.deepEqual(one.candidate, two.candidate);
});

test("M the accepted plan is NOT an execution candidate — the two representations are distinct (§1)", () => {
  const { plan } = acceptedPlan();
  const res = matFor(plan);
  assert.notEqual(res.candidate.representation, plan.representation);
  assert.equal(plan.representation, "ACCEPTED_PLAN");
  assert.equal(res.candidate.representation, "EXECUTION_CANDIDATE");
  assert.deepEqual(Object.keys(res).sort(), ["candidate", "errors", "ok"], "the result carries only the candidate, never a run");
  for (const banned of ["goalId", "limits", "authorization", "permission", "executionToken", "approval", "agentRunId", "run", "response"]) {
    assert.ok(!(banned in res.candidate), `no execution/authorization field (${banned}) exists on the candidate`);
  }
});

test("N the runtime compositor halts on a null principal and a null accepted plan (§15 fail-closed)", () => {
  assert.equal(materializePlanFromAccepted({ plan: null, capabilities: [cap(TOOL)], principal: null }).errors[0], "AUTH_REQUIRED: an authenticated principal is required");
  const r2 = materializePlanFromAccepted({ plan: null, capabilities: [cap(TOOL)], principal: PRINCIPAL });
  assert.equal(r2.ok, false);
  assert.equal(r2.candidate, null);
  assert.match(r2.errors[0], /NO_ACCEPTED_PLAN/);
  const { plan } = acceptedPlan();
  const r3 = materializePlanFromAccepted({ plan, capabilities: [cap(TOOL)], principal: PRINCIPAL });
  assert.equal(r3.ok, true, JSON.stringify(r3.errors));
});

test("O a significant change to the plan (step input) flips the deterministic candidate identity (§11 integrity)", () => {
  const { plan } = acceptedPlan();
  const changedSteps = [{ ...plan.steps[0], input: { a: 999 } }];
  const core = { ...plan, steps: changedSteps };
  delete core.acceptedPlanId; delete core.acceptedPlanHash;
  const changed = { ...plan, steps: changedSteps, acceptedPlanHash: computeAcceptedPlanHash(core), acceptedPlanId: deriveAcceptedPlanId(core) };
  const h1 = matFor(plan).candidate.candidateHash;
  const h2 = matFor(changed).candidate.candidateHash;
  assert.notEqual(h1, h2, "a step change invalidates the candidate identity");
});
