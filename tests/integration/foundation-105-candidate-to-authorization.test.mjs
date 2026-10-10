// tests/integration/foundation-105-candidate-to-authorization.test.mjs
// FOUNDATION-105 — ExecutionCandidate -> EXPLICIT F83 invocation -> AuthorizationDecision (REAL RUNTIME).
//
// Frontier: F82 ExecutionCandidate -> authorizeExecutionCandidate (gate) / authorizeCandidate (seam)
// -> inert ExecutionAuthorization -> STOP. The frontier is the EXISTING F83 pair, already covered by
// FOUNDATION-83/94 integration chains. F105 adds NO authority; it measures the REAL runtime service to
// prove that an EXPLICIT authorization call moves ZERO downstream counters (F83 is a pure in-memory
// verdict) and that neither an AUTHORIZED decision nor any refusal engages the F84 execution authority
// (executeAuthorizedExecution is NEVER imported or invoked here).
//
//   F92 accept -> AcceptedCognitivePlan -> F82 materialize -> ExecutionCandidate
//     -> F105 EXPLICIT F83 seam call -> ExecutionAuthorization (AUTHORIZED / DENIED / refusal)
//     -> STOP (authorizeExecutionCandidate never chains into executeAuthorizedExecution).
//
// DETERMINISTIC: a labelled RECORDING provider stands in for the LLM and is NEVER invoked by F83 (which
// takes no gateway/provider/agent argument). A skip is never a PASS.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  buildReasoningInput, buildCognitiveContext, buildCognitiveObjective, buildResolutionFromCandidates,
  deriveCandidateId, evaluateCognitiveContextReadiness, planProposalIdFor, computeProposalHash,
  reasoningRequestObjectiveStatement, toReasoningRequest, acceptPlanProposal, materializeExecutionCandidate,
  authorizeExecutionCandidate,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { acceptPlanFromReasoning } from "../../services/api/dist/plan-acceptance-boundary.js";
import { materializePlanFromAccepted } from "../../services/api/dist/plan-materialization-boundary.js";
import { authorizeCandidate } from "../../services/api/dist/execution-authorization-boundary.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f105-A-${SUFFIX}`;
const OTHER = `f105-B-${SUFFIX}`;
const TOOL = "tool.report.render";
const TOOLS = new Set([TOOL]);
const POLICY = { maxRiskClass: "L3", requireApprovalAboveRisk: null };
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["agent:run"], role: "operator", expiresAt: Date.now() + 120_000 });

const SOURCE_FOR = { DOCUMENT: "DOCUMENT", PROJECT: "PROJECT", MEMORY: "MEMORY" };
const cand = (type, ref, tenantId) => ({ candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` });
function baseDraft(tenantId) {
  return {
    traceId: "trace-f105", tenantId, principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [], client: null, project: null, documents: [], domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "t" }, { field: "tenantId", source: "AUTHENTICATED", kind: "FACT", ref: tenantId },
      { field: "principal", source: "AUTHENTICATED", kind: "FACT", ref: "ops" }, { field: "request", source: "REQUEST", kind: "FACT", ref: "r" },
      { field: "client", source: "CRM", kind: "UNKNOWN", ref: "UNKNOWN" }, { field: "project", source: "PROJECT", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "documents", source: "DOCUMENT", kind: "UNKNOWN", ref: "UNKNOWN" }, { field: "permissions", source: "AUTHENTICATED", kind: "DERIVED", ref: "n=1" },
      { field: "capabilities", source: "DATASTORE", kind: "DERIVED", ref: "n=0" }, { field: "memory", source: "MEMORY", kind: "UNKNOWN", ref: "none" },
      { field: "knowledge", source: "KNOWLEDGE", kind: "UNKNOWN", ref: "none" },
    ],
    assembledAt: null,
  };
}
function readyContext(tenantId, docRef = "doc-1") {
  const resolution = buildResolutionFromCandidates(tenantId, [cand("DOCUMENT", docRef, tenantId)]);
  const w = buildCognitiveContext({ ...baseDraft(tenantId), resolution, provenance: [...baseDraft(tenantId).provenance, { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: `n=${resolution.candidates.length}` }] });
  assert.equal(w.ok, true, JSON.stringify(w.issues));
  return w.context;
}
const objective = (tenantId = TEN) => buildCognitiveObjective({ tenantId, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
function readyInput(tenantId = TEN, obj = objective(tenantId)) {
  const { request } = toReasoningRequest(obj, { tenantId, readiness: "READY" });
  const context = readyContext(tenantId);
  const readiness = evaluateCognitiveContextReadiness(context, obj);
  const res = buildReasoningInput({ reasoningRequest: request, cognitiveContext: context, readiness, objective: obj, tenantId });
  assert.equal(res.status, "ADMITTED", JSON.stringify(res.errors));
  return res.input;
}
function makeProposal({ tenantId = TEN, contextHash, objective: st }) {
  const steps = [{ stepId: "s1", toolId: TOOL, input: { a: 1 }, dependsOn: [], dataRefs: [], rationale: "render" }];
  const provenance = { source: "ollama", provider: "ollama", model: "qwen3:1.7b", modelVersion: "1", plannerVersion: "f60.1", createdAt: "2026-01-01T00:00:00.000Z", correlationId: "c1" };
  const base = { plannerId: "planner-f60", provider: "ollama", model: "qwen3:1.7b", modelVersion: "1", contextHash, tenantId, objective: st, steps, uncertainty: 0.4, missingInfo: [], status: "LLM_PROPOSAL_ACCEPTED", provenance };
  const proposalHash = computeProposalHash(base);
  const proposalId = planProposalIdFor({ tenantId, contextHash, objective: st, steps });
  return { ...base, proposalId, proposalHash };
}
const cap = (toolId) => ({ toolId, version: "1", riskClass: "L1", capabilities: ["report"], deterministic: true, requiresApproval: false });

const provider = { id: "ollama", capabilities: ["chat", "plan"], captured: [], async infer() { provider.captured.push("INFER"); return { ok: true, outputRef: "x", text: "{}", usage: null }; } };

// Bound: accepted via the F92 seam -> materialized via the F82 seam.
function boundCandidateViaF82() {
  const input = readyInput(TEN);
  const obj = objective(TEN);
  const proposal = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest) });
  const acc = acceptPlanFromReasoning({ proposal, objective: obj, reasoningInput: input, availableToolIds: TOOLS, principal: principal(TEN) });
  assert.equal(acc.ok, true, JSON.stringify(acc.errors));
  const mat = materializePlanFromAccepted({ plan: acc.plan, capabilities: [cap(TOOL)], objective: obj, reasoningInput: input, principal: principal(TEN) });
  assert.equal(mat.ok, true, JSON.stringify(mat.errors));
  return { plan: acc.plan, candidate: mat.candidate };
}
// Unbound (F104 branch): accepted without objective/reasoning -> materialized unbound.
function unboundCandidateViaF82() {
  const context = readyContext(TEN);
  const proposal = makeProposal({ contextHash: context.contextHash, objective: "unbound objective statement" });
  const acc = acceptPlanProposal(proposal, { expectedTenantId: TEN, availableToolIds: TOOLS });
  assert.equal(acc.ok, true, JSON.stringify(acc.errors));
  const mat = materializeExecutionCandidate(acc.plan, { expectedTenantId: TEN, capabilities: [cap(TOOL)] });
  assert.equal(mat.ok, true, JSON.stringify(mat.errors));
  return { plan: acc.plan, candidate: mat.candidate };
}

let svc;

describe("FOUNDATION-105 - ExecutionCandidate -> explicit F83 invocation -> AuthorizationDecision -> STOP", () => {
  before(async () => { svc = await startService(0, { env: {}, provider }); });
  after(() => svc?.server?.close?.());

  it("B1 an EXPLICIT F83 seam call on a real F82 candidate yields an inert AUTHORIZED decision and moves ZERO downstream counters (no F84)", async () => {
    const { plan, candidate } = boundCandidateViaF82();
    const before = await svc.agent.store.counts();
    const llmBefore = provider.captured.length;
    const gwBefore = svc.runtime.gateway.calls;

    // THE ONLY invocation under audit: explicit authorization. STOP immediately after.
    const res = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: principal(TEN) });
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    const a = res.authorization;
    assert.equal(a.representation, "EXECUTION_AUTHORIZATION");
    assert.equal(a.decision, "AUTHORIZED");
    assert.equal(a.candidateHash, candidate.candidateHash);
    assert.equal(a.acceptedPlanId, plan.acceptedPlanId);

    assert.equal(provider.captured.length, llmBefore, "llm_calls_delta = 0 during authorization");
    assert.equal(svc.runtime.gateway.calls, gwBefore, "planner_calls_delta = 0 during authorization");
    const after = await svc.agent.store.counts();
    assert.deepEqual(after, before, "F83 is pure in-memory — no store counter moves (runs/events/approvals/executions/tenants)");

    // Authorization != execution: nothing execution-shaped escapes; F84 is never engaged.
    for (const banned of ["agentRunId", "run", "response", "executionResult", "toolResult", "executionProof", "goalId", "limits", "execution"]) {
      assert.ok(!(banned in a), `no execution field (${banned}) exists on the decision`);
    }
    assert.ok(!/EXECUTED|COMPLETED|SUCCESS/.test(JSON.stringify(a)), "AUTHORIZED != EXECUTED");
  });

  it("B2 the UNBOUND candidate (F104 branch) authorizes to a decision carrying null objective identity — still ZERO downstream, still no F84", async () => {
    const { candidate } = unboundCandidateViaF82();
    assert.equal(candidate.objectiveId, null);
    const before = await svc.agent.store.counts();
    const llmBefore = provider.captured.length;
    const gwBefore = svc.runtime.gateway.calls;

    const res = authorizeCandidate({ candidate, policy: POLICY, principal: principal(TEN) });
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(res.authorization.decision, "AUTHORIZED");
    assert.equal(res.authorization.objectiveId, null);
    assert.equal(res.authorization.objectiveHash, null);
    assert.equal(provider.captured.length, llmBefore, "llm_calls_delta = 0");
    assert.equal(svc.runtime.gateway.calls, gwBefore, "planner_calls_delta = 0");
    assert.deepEqual(await svc.agent.store.counts(), before, "no store counter moves");
  });

  it("B3 a refusal (foreign tenant / tampered candidate) yields NO authorization and ZERO downstream movement; a halted chain (null candidate) is refused", async () => {
    const before = await svc.agent.store.counts();
    const llmBefore = provider.captured.length;
    const { plan, candidate } = boundCandidateViaF82();

    const foreign = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: principal(OTHER) });
    assert.equal(foreign.ok, false);
    assert.equal(foreign.authorization, null);
    assert.match(foreign.errors[0], /CANDIDATE_TENANT_MISMATCH/);

    const tampered = authorizeExecutionCandidate({ ...candidate, candidateHash: "sha256:deadbeef" }, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan: plan });
    assert.equal(tampered.ok, false);
    assert.equal(tampered.authorization, null);
    assert.match(tampered.errors[0], /CANDIDATE_HASH_MISMATCH/);

    assert.match(authorizeCandidate({ candidate: null, policy: POLICY, principal: principal(TEN) }).errors[0], /NO_EXECUTION_CANDIDATE/, "a halted F82 is refused — nothing authorized from absence");

    assert.equal(provider.captured.length, llmBefore, "llm_calls_delta = 0 during refusals");
    assert.deepEqual(await svc.agent.store.counts(), before, "no store counter moves during refusals");
  });
});
