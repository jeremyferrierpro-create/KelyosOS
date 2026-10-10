// tests/integration/foundation-102-input-to-planner.test.mjs
// FOUNDATION-102 — ReasoningInput (F90) -> EXPLICIT planner invocation (F91) -> STOP.
//
// REUSE audit at the REAL runtime. The frontier is the EXISTING F80 boundary
// `planFromReasoningInput` (-> the SINGLE planner core `proposeCognitivePlan`). The
// dedicated F91 integration suite already proves the happy handoff, the tenant/
// principal/tamper refusals and the reuse equivalence. This file adds ONLY the
// genuinely-missing increments against the REAL authorities + in-memory runtime:
//
//   D  the planner's OBJECTIVE-FIDELITY gate — a coherent READY F90 input produced by
//      the real chain, invoked with a DIFFERENT valid objective, is refused
//      OBJECTIVE_MISMATCH BEFORE the planner: ZERO provider inference and ZERO
//      run / execution / approval movement; while the SAME input with its OWN objective
//      is admissible (positive control) — exactly ONE governed inference and STILL zero
//      execution-side movement (the boundary STOPS at the proposal).
//   O  the real governed frontier is exercised honestly — if the local model is
//      unreachable the branch SKIPS (a skip is never a fabricated PASS).
//
// Suite 1 uses a labelled RECORDING provider (mock) to prove the deterministic gate +
// call counts WITHOUT a model; Suite 2 uses the real Ollama frontier, availability-gated.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  buildCognitiveObjective,
  toReasoningRequest,
  buildCognitiveContext,
  buildResolutionFromCandidates,
  deriveCandidateId,
  authorizeExecutionCandidate,
  materializeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
  validateCognitiveObjective,
  validatePlanProposal,
} from "../../packages/contracts/dist/index.js";
import { OllamaProvider } from "../../packages/governor/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { consumeVerifiedExecutionOutcome } from "../../services/api/dist/outcome-consumption.js";
import { proposeContinuationFromOutcome } from "../../services/api/dist/continuation-proposal.js";
import { acceptContinuationProposal } from "../../services/api/dist/continuation-acceptance.js";
import { reenterAcceptedObjectiveForReasoning } from "../../services/api/dist/reasoning-reentry.js";
import { materializeReentryReasoningInput } from "../../services/api/dist/reasoning-input-reentry.js";
import { planFromReasoningInput } from "../../services/api/dist/reasoning-input-planner.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f102-A-${SUFFIX}`;
const MODEL = "qwen3:1.7b";
const NOW = "2026-10-09T00:00:00.000Z";
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read", "agent:run"], role: "operator", expiresAt: Date.now() + 120_000 });
const intent = () => ({ subject: "follow-up review", reason: "chain proof" });
const draft = (p) => ({ taskType: "follow_up", subject: p.proposedSubject, slots: [{ subject: p.proposedSubject, property: "next_action" }], scopeIsExhaustive: false });

let TOOL_CAPS = {};
const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DATASTORE", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: "trace-f102-int", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [], domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f102-int" },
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
      { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: "n=2" },
    ],
    assembledAt: null, ...overrides,
  };
}
function ctxReady(tenantId) {
  const resolution = buildResolutionFromCandidates(tenantId, [cand("DOCUMENT", "doc-1", tenantId), cand("PROJECT", "proj-1", tenantId)]);
  const built = buildCognitiveContext(baseDraft(tenantId, { resolution }));
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}
function capabilityRefs(operator, tenantId) {
  return (operator.discover({ tenantId }) ?? []).map((d) => ({
    toolId: d.toolId, version: d.version, riskClass: d.riskClass,
    capabilities: [...(d.capabilities ?? [])], deterministic: !!d.deterministic, requiresApproval: !!d.approvalRequired,
  }));
}
function makeProvider() {
  const captured = [];
  const state = { reply: "" };
  return {
    id: "ollama", capabilities: ["chat", "plan"], captured,
    set: (reply) => { state.reply = reply; },
    async infer(req) { captured.push(req.prompt ?? ""); return { ok: true, outputRef: "ollama:rec", text: state.reply, usage: null }; },
    async discover() { return [MODEL]; },
    async status() { return { available: true, reason: "OK", installed: [MODEL] }; },
  };
}

// ===========================================================================
// Suite 1 — REAL authorities + REAL in-memory runtime + labelled recording provider.
// The FULL F88->F89->F90 chain, then the F91 objective-fidelity gate + STOP.
// ===========================================================================
describe("FOUNDATION-102 — F90 ReasoningInput -> existing F91 planner gate (real chain, objective fidelity + STOP)", () => {
  let svc, provider, plannerDeps;
  before(async () => {
    provider = makeProvider();
    svc = await startService(0, { env: {}, provider });
    plannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };
    for (const d of svc.data.operator.discover({ tenantId: TEN }) ?? []) {
      if (d.toolId === "clock.now" || d.toolId === "system.health") TOOL_CAPS[d.toolId] = [...(d.capabilities ?? [])];
    }
    assert.ok(TOOL_CAPS["clock.now"] && TOOL_CAPS["system.health"], "the read-only execution tools must be discoverable");
  });
  after(() => svc?.server?.close?.());

  function materializeFromSteps(steps, label) {
    const accepted = {
      acceptedPlanId: "", version: "f81.1", tenantId: TEN, proposalId: `prop_${SUFFIX}`, proposalHash: `proph_${SUFFIX}`,
      contextHash: `ctx_${label}`, objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
      objective: `reasoning input ${label} ${SUFFIX}`,
      steps: steps.map((s) => ({ stepId: s.stepId, toolId: s.requiredTool, input: s.inputs, dependsOn: s.dependencies, dataRefs: s.dataRefs, rationale: "boundary" })),
      uncertainty: null, missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null }, representation: "ACCEPTED_PLAN", acceptedPlanHash: "",
    };
    accepted.acceptedPlanHash = computeAcceptedPlanHash(accepted);
    accepted.acceptedPlanId = deriveAcceptedPlanId(accepted);
    const mat = materializeExecutionCandidate(accepted, { expectedTenantId: TEN, capabilities: capabilityRefs(svc.data.operator, TEN) });
    assert.equal(mat.ok, true, JSON.stringify(mat.errors));
    return mat.candidate;
  }
  const readOnlySteps = () => [
    { stepId: "s_clock", stepType: "COGNITIVE_PLAN_STEP", requiredTool: "clock.now", requiredCapabilities: TOOL_CAPS["clock.now"], inputs: {}, dependencies: [], dataRefs: [], riskClass: "L0", mutationPotential: "READ_ONLY", materializationStatus: "READY" },
    { stepId: "s_health", stepType: "COGNITIVE_PLAN_STEP", requiredTool: "system.health", requiredCapabilities: TOOL_CAPS["system.health"], inputs: {}, dependencies: [], dataRefs: [], riskClass: "L0", mutationPotential: "READ_ONLY", materializationStatus: "READY" },
  ];

  async function chainToF90(label) {
    const candidate = materializeFromSteps(readOnlySteps(), label);
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f102-${label}-${randomUUID()}` });
    assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f102-${label}-close-${randomUUID()}`, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f102-${label}-consume` });
    assert.equal(f86.admitted, true, JSON.stringify(f86.errors));
    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f102-${label}-propose`, intent: intent() });
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(f87.errors));
    const f88 = await acceptContinuationProposal(svc.agent, { proposal: f87.proposal, principal: principal(TEN), traceId: `f102-${label}-accept`, decision: "ACCEPT", objectiveDraft: draft(f87.proposal) });
    assert.equal(f88.decision, "ACCEPTED", JSON.stringify(f88.errors));
    assert.equal(validateCognitiveObjective(f88.objective, TEN).ok, true, "the accepted objective satisfies F74 before re-entry");
    const f89 = reenterAcceptedObjectiveForReasoning({ objective: f88.objective, principal: principal(TEN), traceId: `f102-${label}-reenter`, provenance: f88.acquisition.provenance, readiness: "READY" });
    assert.equal(f89.outcome, "REENTERED", JSON.stringify(f89.errors));
    const f90 = materializeReentryReasoningInput({ reasoningRequest: f89.request, objective: f88.objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: `f102-${label}-f90` });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));
    assert.equal(f90.input.readiness.state, "READY");
    return { objective: f88.objective, request: f89.request, input: f90.input };
  }

  const PROFILE = (toolIds) => ({ profileId: "prof-f102", name: "F102 real chain", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: toolIds, allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] });
  function discoverToolIds(t = TEN) { return (svc.data.operator.discover({ tenantId: t }) ?? []).map((d) => d.toolId).filter(Boolean); }

  // D — the objective-fidelity gate refuses a foreign valid objective BEFORE the planner.
  it("D a real F90 READY input invoked with a DIFFERENT valid objective is refused OBJECTIVE_MISMATCH (0 inference, 0 execution movement)", async () => {
    const { input } = await chainToF90("mismatch");
    const foreignObjective = buildCognitiveObjective({ tenantId: TEN, taskType: "invoice_report", subject: `beta.invoice.${SUFFIX}`, slots: [{ subject: `beta.invoice.${SUFFIX}`, property: "total" }], scopeIsExhaustive: true });
    assert.equal(validateCognitiveObjective(foreignObjective, TEN).ok, true, "the foreign objective is itself valid (F74)");
    assert.notEqual(foreignObjective.objectiveId, input.reasoningRequest.objectiveId, "precondition: distinct objective ids");

    const before = await svc.agent.store.counts();
    const llmBefore = provider.captured.length;
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: input, objective: foreignObjective, principal: principal(TEN), traceId: `f102-d-${randomUUID()}`, profile: PROFILE(discoverToolIds()) });

    assert.equal(res.ok, false);
    assert.equal(res.status, "REJECTED");
    assert.equal(res.proposal, null);
    assert.ok(res.errors.some((e) => /OBJECTIVE_MISMATCH/.test(e)), JSON.stringify(res.errors));
    assert.equal(provider.captured.length, llmBefore, "the planner/LLM was NEVER invoked for a mismatched objective");
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "ZERO run rows added");
    assert.equal(after.executions, before.executions, "ZERO tool executions");
    assert.equal(after.approvals, before.approvals, "ZERO approvals");
  });

  // A/O positive control + STOP — the SAME input with its OWN objective is admissible, one inference, still no execution movement.
  it("A/O the SAME input with its OWN objective is admissible: exactly one inference and the boundary STOPS at the proposal (0 execution movement)", async () => {
    const { objective, input } = await chainToF90("admit");
    const toolIds = discoverToolIds();
    provider.set(JSON.stringify({ steps: [{ stepId: "s1", toolId: toolIds[0], input: {}, dependsOn: [], dataRefs: [], rationale: "x" }], uncertainty: 0.4, missingInfo: [] }));

    const before = await svc.agent.store.counts();
    const llmBefore = provider.captured.length;
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: input, objective, principal: principal(TEN), traceId: `f102-a-${randomUUID()}`, profile: PROFILE(toolIds) });

    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(res.status, "LLM_PROPOSAL_ACCEPTED");
    assert.ok(res.proposal);
    assert.equal(res.proposal.tenantId, TEN, "the proposal is tenant-bound");
    assert.equal(res.proposal.contextHash, input.cognitiveContext.contextHash, "bound to the F90/F79 context");
    assert.equal(validatePlanProposal(res.proposal, new Set(toolIds), TEN).ok, true, "the reused F60 validator accepts the proposal");
    assert.equal(provider.captured.length, llmBefore + 1, "llm_calls_delta = 1 (exactly one governed inference)");
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "F91 adds ZERO run rows");
    assert.equal(after.executions, before.executions, "F91 adds ZERO tool executions");
    assert.equal(after.approvals, before.approvals, "F91 creates ZERO approvals");
    assert.ok(!("acceptedPlan" in res) && !("agentRunId" in res) && !("run" in res) && !("authorization" in res), "STOP at the proposal — no acceptance/authorization/execution door");
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama frontier. Skips if the model is unavailable;
// skip != PASS, never faked as PASS.
// ===========================================================================
const probe = new OllamaProvider();
let modelAvailable = false;
try {
  await probe.discover();
  const st = await probe.status(MODEL);
  modelAvailable = st?.available === true;
} catch {
  modelAvailable = false;
}
console.log(`[F102 real-llm probe] modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-model planner inference requires a reachable installed model; skipped, never faked as PASS.";

describe("FOUNDATION-102 — REAL governed LLM planner invocation (existing F91/F80 boundary)", () => {
  let svc, plannerDeps;
  before(async () => {
    if (BLOCKED) return;
    svc = await startService(0, { env: {}, model: MODEL }); // NO provider injected => real frontier
    plannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };
  });
  after(() => svc?.server?.close?.());

  it("R1 a REAL F90 ReasoningInput drives the REAL governed planner; F91 yields a validated proposal or a real fail-closed", async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    const acceptedObj = buildCognitiveObjective({ tenantId: TEN, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
    const { request } = toReasoningRequest(acceptedObj, { tenantId: TEN, readiness: "READY" });
    const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective: acceptedObj, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: `f102-real-f90-${randomUUID()}` });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));

    const callsBefore = svc.runtime.gateway.calls;
    const profile = { profileId: "prof-f102-real", name: "F102 real", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId), allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: f90.input, objective: acceptedObj, principal: principal(TEN), traceId: `f102-real-run-${randomUUID()}`, profile });

    assert.equal(svc.runtime.gateway.calls, callsBefore + 1, "exactly ONE real governed planner inference (no parallel path)");
    assert.ok(!("agentRunId" in res) && !("run" in res), "no AgentRun — F91 stops at the proposal");
    if (res.ok) {
      assert.equal(res.proposal.contextHash, f90.input.cognitiveContext.contextHash, "the real proposal is bound to the F90/F79 context");
      assert.equal(validatePlanProposal(res.proposal, new Set(profile.allowedTools), TEN).ok, true, "the reused F60 validator accepts the real proposal");
    } else {
      assert.equal(res.proposal, null, "a real unusable answer yields NO fabricated proposal");
      assert.ok(["LLM_INVALID_OUTPUT", "LLM_SCHEMA_REJECTED", "LLM_UNAVAILABLE", "LLM_TIMEOUT"].includes(res.status), `unexpected real halt status ${res.status}`);
    }
  });
});
