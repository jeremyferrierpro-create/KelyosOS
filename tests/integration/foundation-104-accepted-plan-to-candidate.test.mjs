// tests/integration/foundation-104-accepted-plan-to-candidate.test.mjs
// FOUNDATION-104 — ACCEPTED PLAN -> EXPLICIT F82 INVOCATION -> inert ExecutionCandidate (REAL RUNTIME).
//
// Frontier: AcceptedCognitivePlan -> materialization -> ExecutionCandidate -> STOP. The frontier is
// the EXISTING F82 pair (seam materializePlanFromAccepted + gate materializeExecutionCandidate), already
// covered by FOUNDATION-82/93 integration chains. F104 adds NO authority; it measures the REAL runtime
// service to prove that an EXPLICIT materialization call moves ZERO downstream counters and that the
// produced candidate carries NO F83-authorization / F84-execution shape — and it links the FOUNDATION-103
// UNBOUND accepted-plan branch into F82.
//
//   F92 acceptPlanFromReasoning -> AcceptedCognitivePlan
//     -> F104 EXPLICIT F82 seam call -> inert ExecutionCandidate
//     -> STOP (authorizeExecutionCandidate / executeAuthorizedExecution are NEVER invoked here).
//
// The suite is DETERMINISTIC: a labelled RECORDING provider stands in for the LLM and is NEVER invoked
// by the materializer (which takes no gateway/provider/agent argument at all). A skip is never a PASS.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  buildReasoningInput,
  buildCognitiveContext,
  buildCognitiveObjective,
  buildResolutionFromCandidates,
  deriveCandidateId,
  evaluateCognitiveContextReadiness,
  planProposalIdFor,
  computeProposalHash,
  reasoningRequestObjectiveStatement,
  toReasoningRequest,
  materializeExecutionCandidate,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { acceptPlanFromReasoning } from "../../services/api/dist/plan-acceptance-boundary.js";
import { acceptPlanProposal } from "../../packages/contracts/dist/index.js";
import { materializePlanFromAccepted } from "../../services/api/dist/plan-materialization-boundary.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f104-A-${SUFFIX}`;
const MODEL = "qwen3:1.7b";
const TOOL = "tool.report.render";
const TOOLS = new Set([TOOL]);
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read"], role: "operator", expiresAt: Date.now() + 120_000 });

const SOURCE_FOR = { DOCUMENT: "DOCUMENT", PROJECT: "PROJECT", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function baseDraft(tenantId) {
  return {
    traceId: "trace-f104", tenantId,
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
function makeProposal({ tenantId = TEN, contextHash, objective: objStatement, steps }) {
  const fullSteps = (steps ?? [{ stepId: "s1", toolId: TOOL, input: { a: 1 }, dependsOn: [], dataRefs: [], rationale: "render" }]);
  const provenance = { source: "ollama", provider: "ollama", model: MODEL, modelVersion: "1", plannerVersion: "f60.1", createdAt: "2026-01-01T00:00:00.000Z", correlationId: "c1" };
  const base = {
    plannerId: "planner-f60", provider: "ollama", model: MODEL, modelVersion: "1",
    contextHash, tenantId, objective: objStatement, steps: fullSteps,
    uncertainty: 0.4, missingInfo: [], status: "LLM_PROPOSAL_ACCEPTED", provenance,
  };
  const proposalHash = computeProposalHash(base);
  const proposalId = planProposalIdFor({ tenantId, contextHash, objective: objStatement, steps: fullSteps });
  return { ...base, proposalId, proposalHash };
}
const cap = (toolId) => ({ toolId, version: "1", riskClass: "L1", capabilities: ["report"], deterministic: true, requiresApproval: false });

// The labelled recording provider is wired ONLY so its call count can be measured; F82 never receives it.
let state;
const provider = {
  id: "ollama", capabilities: ["chat", "plan"], captured: [],
  async infer() { provider.captured.push("INFER"); return { ok: true, outputRef: "ollama:rec", text: "{}", usage: null }; },
};

function acceptedBoundPlan() {
  const input = readyInput(TEN);
  const obj = objective(TEN);
  const proposal = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest) });
  const acc = acceptPlanFromReasoning({ proposal, objective: obj, reasoningInput: input, availableToolIds: TOOLS, principal: principal(TEN) });
  assert.equal(acc.ok, true, JSON.stringify(acc.errors));
  return { plan: acc.plan, obj, input };
}
function acceptedUnboundPlan() {
  const context = readyContext(TEN);
  const proposal = makeProposal({ contextHash: context.contextHash, objective: "unbound objective statement" });
  const acc = acceptPlanProposal(proposal, { expectedTenantId: TEN, availableToolIds: TOOLS });
  assert.equal(acc.ok, true, JSON.stringify(acc.errors));
  return { plan: acc.plan };
}

describe("FOUNDATION-104 - AcceptedCognitivePlan -> explicit F82 invocation -> inert ExecutionCandidate -> STOP", () => {
  before(async () => {
    state = await startService(0, { env: {}, provider });
  });
  after(() => state?.server?.close?.());

  it("B1 an EXPLICIT F82 seam call on a real accepted plan yields an inert candidate and moves ZERO downstream counters (no F83 / no F84)", async () => {
    const { plan, obj, input } = acceptedBoundPlan();
    const before = await state.agent.store.counts();
    const llmBefore = provider.captured.length;
    const gatewayBefore = state.runtime.gateway.calls;

    // THE ONLY invocation under audit: explicit materialization. STOP immediately after.
    const res = materializePlanFromAccepted({ plan, capabilities: [cap(TOOL)], objective: obj, reasoningInput: input, principal: principal(TEN) });
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    const cand = res.candidate;
    assert.equal(cand.representation, "EXECUTION_CANDIDATE");
    assert.equal(cand.acceptedPlanId, plan.acceptedPlanId);
    assert.equal(cand.tenantId, TEN);

    // ZERO downstream movement.
    assert.equal(provider.captured.length, llmBefore, "llm_calls_delta = 0 during materialization");
    assert.equal(state.runtime.gateway.calls, gatewayBefore, "planner_calls_delta = 0 during materialization");
    const after = await state.agent.store.counts();
    assert.deepEqual(after, before, "F82 is pure — no store counter moves (runs/events/approvals/executions/tenants)");

    // Nothing authorization/execution-shaped escapes the candidate.
    for (const banned of ["agentRunId", "authorization", "decision", "approval", "executionToken", "goalId", "limits", "permission", "scopeGrant", "run", "response"]) {
      assert.ok(!(banned in cand), `no authorization/execution field (${banned}) escapes the candidate`);
    }
    assert.ok(!/AUTHORIZED|ALLOWED/.test(JSON.stringify(cand)));
  });

  it("B2 the FOUNDATION-103 UNBOUND accepted plan materializes via F82 to a candidate with null upstream identities — still inert, still ZERO downstream", async () => {
    const { plan } = acceptedUnboundPlan();
    assert.equal(plan.objectiveId, null);
    const before = await state.agent.store.counts();
    const llmBefore = provider.captured.length;
    const gatewayBefore = state.runtime.gateway.calls;

    const res = materializePlanFromAccepted({ plan, capabilities: [cap(TOOL)], principal: principal(TEN) });
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    const cand = res.candidate;
    assert.equal(cand.representation, "EXECUTION_CANDIDATE");
    assert.equal(cand.acceptedPlanId, plan.acceptedPlanId);
    assert.equal(cand.objectiveId, null, "the unbound plan carries no objective binding into the candidate");
    assert.equal(cand.reasoningInputId, null);
    assert.equal(cand.requestId, null);
    assert.equal(provider.captured.length, llmBefore, "llm_calls_delta = 0");
    assert.equal(state.runtime.gateway.calls, gatewayBefore, "planner_calls_delta = 0");
    assert.deepEqual(await state.agent.store.counts(), before, "no store counter moves");
  });

  it("B3 an INADMISSIBLE input is refused with no usable candidate and ZERO downstream movement (fail-closed frontier)", async () => {
    const before = await state.agent.store.counts();
    const llmBefore = provider.captured.length;
    const { plan, obj, input } = acceptedBoundPlan();
    const tampered = { ...plan, acceptedPlanHash: "sha256:deadbeef" };

    const refusal = materializeExecutionCandidate(tampered, { expectedTenantId: TEN, capabilities: [cap(TOOL)], objective: obj, reasoningInput: input });
    assert.equal(refusal.ok, false);
    assert.equal(refusal.candidate, null, "a tampered accepted plan produces NO usable candidate");
    assert.ok(refusal.errors.some((e) => /ACCEPTED_PLAN_HASH_MISMATCH/.test(e)), JSON.stringify(refusal.errors));

    // No-principal / null-plan are refused at the seam before any materialization.
    assert.match(materializePlanFromAccepted({ plan, capabilities: [cap(TOOL)], principal: null }).errors[0], /AUTH_REQUIRED/);
    assert.match(materializePlanFromAccepted({ plan: null, capabilities: [cap(TOOL)], principal: principal(TEN) }).errors[0], /NO_ACCEPTED_PLAN/);

    assert.equal(provider.captured.length, llmBefore, "llm_calls_delta = 0 during refusals");
    assert.deepEqual(await state.agent.store.counts(), before, "no store counter moves during refusals");
  });
});
