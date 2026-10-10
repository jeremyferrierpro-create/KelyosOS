// tests/integration/foundation-92-plan-acceptance-boundary.test.mjs
// FOUNDATION-92 — PLAN PROPOSAL -> PLAN ACCEPTANCE BOUNDARY (REAL RUNTIME CHAIN).
//
// Proves the mandated target chain through the REAL authorities. F92 creates NO new
// acceptance authority: the frontier is the EXISTING F81 pair
//   runtime seam  : acceptPlanFromReasoning (services/api/src/plan-acceptance-boundary.ts)
//   contract gate : acceptPlanProposal      (packages/contracts/src/plan-acceptance.ts)
//
//   F84 execution -> F85 outcome -> F86 consumption -> F87 continuation proposal
//     -> F88 ACCEPT -> CognitiveObjective
//     -> F89 re-entry -> ReasoningRequest
//     -> F90 (materializeReentryReasoningInput -> F79) -> ReasoningInput
//     -> F91 / F80 (planFromReasoningInput -> proposeCognitivePlan) -> PlanProposal
//     -> F92 / F81 EXPLICIT DECISION -> AcceptedCognitivePlan (or canonical refusal)
//     -> STOP.
//
// Suite 1 is DETERMINISTIC: real authorities + real in-memory runtime + a labelled
// RECORDING provider standing in for the LLM. It measures the §11 side effects: the
// acceptance operation consumes an ALREADY PRODUCED proposal, so planner_calls_delta
// and llm_calls_delta must be ZERO, and every execution counter must stay flat
// (no AgentRun, no ExecutionCandidate, no ToolExecution, no approval).
//
// Suite 2 runs the REAL governed Ollama frontier. If the model is unavailable the
// suite SKIPS cleanly — a skip is never presented as a runtime PASS (§10/§13/§16).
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
  acceptPlanProposal,
  reasoningRequestObjectiveStatement,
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
import { acceptPlanFromReasoning } from "../../services/api/dist/plan-acceptance-boundary.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f92-A-${SUFFIX}`;
const OTHER = `f92-B-${SUFFIX}`;
const MODEL = "qwen3:1.7b";
const NOW = "2026-10-09T00:00:00.000Z";
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read", "agent:run"], role: "operator", expiresAt: Date.now() + 120_000 });
const intent = () => ({ subject: "follow-up review", reason: "acceptance chain proof" });
const draft = (p) => ({ taskType: "follow_up", subject: p.proposedSubject, slots: [{ subject: p.proposedSubject, property: "next_action" }], scopeIsExhaustive: false });

let TOOL_CAPS = {};
const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: "trace-f92-int", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [], domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f92-int" },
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
// A labelled RECORDING provider (MOCK) — Suite 1 proves the boundary + call counts
// WITHOUT a model; Suite 2 uses the real frontier.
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
// Suite 1 — REAL authorities + REAL runtime + labelled recording provider.
// The FULL F84..F91 chain runs first (its own legitimate movement), then ONLY the
// F92 acceptance decision is measured.
// ===========================================================================
describe("FOUNDATION-92 — F91 PlanProposal -> explicit decision -> EXISTING F81 acceptance (deterministic chain F88->F92)", () => {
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

  /** The REAL upstream chain: F82 -> F83 -> F84 -> F85 -> F86 -> F87 -> F88 -> F89 -> F90 -> F91. */
  async function chainToF91Proposal(label) {
    const candidate = materializeFromSteps(readOnlySteps(), label);
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f92-${label}-${randomUUID()}` });
    assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f92-${label}-close`, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f92-${label}-consume` });
    assert.equal(f86.admitted, true, JSON.stringify(f86.errors));
    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f92-${label}-propose`, intent: intent() });
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(f87.errors));
    const f88 = await acceptContinuationProposal(svc.agent, { proposal: f87.proposal, principal: principal(TEN), traceId: `f92-${label}-accept`, decision: "ACCEPT", objectiveDraft: draft(f87.proposal) });
    assert.equal(f88.decision, "ACCEPTED", JSON.stringify(f88.errors));
    assert.equal(validateCognitiveObjective(f88.objective, TEN).ok, true, "the accepted objective satisfies F74 before re-entry");
    const f89 = reenterAcceptedObjectiveForReasoning({ objective: f88.objective, principal: principal(TEN), traceId: `f92-${label}-reenter`, provenance: f88.acquisition.provenance, readiness: "READY" });
    assert.equal(f89.outcome, "REENTERED", JSON.stringify(f89.errors));
    const f90 = materializeReentryReasoningInput({ reasoningRequest: f89.request, objective: f88.objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: `f92-${label}-f90` });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));

    const toolIds = (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId).filter(Boolean);
    const PROFILE = { profileId: "prof-f92", name: "F92 chain", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: toolIds, allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    provider.set(JSON.stringify({ steps: [{ stepId: "s1", toolId: toolIds[0], input: {}, dependsOn: [], dataRefs: [], rationale: "acceptance boundary step" }], uncertainty: 0.4, missingInfo: [] }));
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: f90.input, objective: f88.objective, principal: principal(TEN), traceId: `f92-${label}-f91`, profile: PROFILE });
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    return { objective: f88.objective, input: f90.input, proposal: res.proposal, toolIds };
  }

  // A — the REAL F91 proposal is accepted by an EXPLICIT decision through the existing F81 seam.
  it("A an explicit decision accepts the real F91 PlanProposal into an inert AcceptedCognitivePlan (all deltas measured after the chain)", async () => {
    const { objective, input, proposal, toolIds } = await chainToF91Proposal("accept");
    assert.equal(validatePlanProposal(proposal, new Set(toolIds), TEN).ok, true, "the upstream proposal is a valid F60 proposal");

    // SNAPSHOT AFTER the whole upstream chain — only the acceptance is measured now.
    const before = await svc.agent.store.counts();
    const llmBefore = provider.captured.length;
    const callsBefore = svc.runtime.gateway.calls;

    const r = acceptPlanFromReasoning({ proposal, objective, reasoningInput: input, availableToolIds: new Set(toolIds), principal: principal(TEN) });

    assert.equal(r.ok, true, JSON.stringify(r.errors));
    const plan = r.plan;
    assert.equal(plan.representation, "ACCEPTED_PLAN");
    assert.equal(plan.tenantId, TEN);
    assert.equal(plan.proposalId, proposal.proposalId, "the accepted plan is bound to the EXACT F91 proposal");
    assert.equal(plan.proposalHash, proposal.proposalHash);
    assert.equal(plan.contextHash, input.cognitiveContext.contextHash, "bound to the F90/F79 validated context");
    assert.equal(plan.objectiveId, objective.objectiveId, "bound to the F88 accepted objective (§11)");
    assert.equal(plan.reasoningInputId, input.inputId, "bound to the F90 reasoning input (§12)");
    assert.equal(plan.requestId, input.reasoningRequest.requestId, "bound to the F89 re-entry request");
    assert.equal(plan.objective, reasoningRequestObjectiveStatement(input.reasoningRequest));

    // §11 — acceptance consumes an ALREADY PRODUCED proposal: ZERO new calls.
    assert.equal(provider.captured.length, llmBefore, "llm_calls_delta = 0 during acceptance");
    assert.equal(svc.runtime.gateway.calls, callsBefore, "planner_calls_delta = 0 during acceptance");
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "agent_runs_delta = 0");
    assert.equal(after.executions, before.executions, "tool_exec_delta = 0");
    assert.equal(after.approvals, before.approvals, "approvals_delta = 0 (acceptance is NOT an approval)");
    assert.equal(after.tenants, before.tenants, "no new persistence/tenant row (NEW_TABLES=0)");

    // §8 — the frontier stops at the accepted plan.
    for (const banned of ["agentRunId", "authorization", "executionCandidate", "approval", "executionToken", "goalId", "limits"]) {
      assert.ok(!(banned in r) && !(banned in plan), `no ${banned} escapes the acceptance boundary`);
    }
  });

  // V — the seam and the contract gate are the SAME single authority (reuse proof).
  it("V the runtime seam and the contract gate produce one identical accepted plan (one authority, no second engine)", async () => {
    const { objective, input, proposal, toolIds } = await chainToF91Proposal("authority");
    const viaSeam = acceptPlanFromReasoning({ proposal, objective, reasoningInput: input, availableToolIds: new Set(toolIds), principal: principal(TEN) });
    const viaGate = acceptPlanProposal(proposal, { expectedTenantId: TEN, availableToolIds: new Set(toolIds), objective, reasoningInput: input });
    assert.equal(viaSeam.ok, true, JSON.stringify(viaSeam.errors));
    assert.equal(viaGate.ok, true, JSON.stringify(viaGate.errors));
    assert.equal(viaSeam.plan.acceptedPlanId, viaGate.plan.acceptedPlanId, "the seam adds no second decision logic — it delegates");
    assert.equal(viaSeam.plan.acceptedPlanHash, viaGate.plan.acceptedPlanHash);
    const core = { ...viaSeam.plan };
    delete core.acceptedPlanId;
    delete core.acceptedPlanHash;
    assert.equal(computeAcceptedPlanHash(core), viaSeam.plan.acceptedPlanHash, "the fingerprint reconstructs from existing identities only (no new hash authority)");
  });

  // B — no decision, no acceptance: a produced proposal alone moves nothing.
  it("B a produced-but-unsubmitted proposal changes nothing (no implicit acceptance anywhere)", async () => {
    const { proposal, input } = await chainToF91Proposal("noDecision");
    // snapshot AFTER the legitimate upstream movement (F84 creates its own runs/events):
    const afterChain = await svc.agent.store.counts();
    const llmAfterChain = provider.captured.length;
    const gatewayAfterChain = svc.runtime.gateway.calls;

    assert.ok(!("acceptedPlanId" in proposal) && !("acceptedPlanHash" in proposal), "the proposal never carries accepted-plan identity");
    assert.notEqual(proposal.representation, "ACCEPTED_PLAN", "a proposal is not an accepted representation");
    assert.equal(proposal.status, "LLM_PROPOSAL_ACCEPTED", "the status is the planner ADMISSION verdict, not an acceptance decision");
    assert.equal(Object.getPrototypeOf(proposal), Object.prototype, "the proposal is plain data — no getter/behaviour that could auto-submit itself");

    // Nothing is invoked here: the runtime must be exactly as it was after the chain.
    const idle = await svc.agent.store.counts();
    assert.deepEqual(idle, afterChain, "an unsubmitted proposal moves NO store counter (no implicit acceptance)");
    assert.equal(provider.captured.length, llmAfterChain, "no inference happens without an explicit step");
    assert.equal(svc.runtime.gateway.calls, gatewayAfterChain, "no governed gateway call happens on its own");
    assert.equal(input.readiness.state, "READY", "the upstream input stays a validated representation, unchanged by the passage of time");
  });

  // C/D/E/F/G/H — the real chain refuses every inadmissible decision, at ZERO cost.
  it("C/F/G/H an absent, tampered, foreign-tenant or principal-less decision is refused with zero side effects", async () => {
    const { objective, input, proposal, toolIds } = await chainToF91Proposal("refuse");
    const availableToolIds = new Set(toolIds);
    const before = await svc.agent.store.counts();
    const llmBefore = provider.captured.length;
    const gatewayBefore = svc.runtime.gateway.calls;

    const absent = acceptPlanFromReasoning({ proposal: null, objective, reasoningInput: input, availableToolIds, principal: principal(TEN) });
    assert.equal(absent.ok, false);
    assert.match(absent.errors[0], /PLAN_PROPOSAL_ABSENT/, "a halted F91 yields nothing to accept");

    const tampered = acceptPlanFromReasoning({ proposal: { ...proposal, proposalHash: "sha256:deadbeef" }, objective, reasoningInput: input, availableToolIds, principal: principal(TEN) });
    assert.equal(tampered.ok, false);
    assert.equal(tampered.plan, null, "a tampered proposal never yields an accepted plan");

    const foreign = acceptPlanFromReasoning({ proposal, objective, reasoningInput: input, availableToolIds, principal: principal(OTHER) });
    assert.equal(foreign.ok, false, "the authoritative tenant comes from the principal only");

    const noPrincipal = acceptPlanFromReasoning({ proposal, objective, reasoningInput: input, availableToolIds, principal: null });
    assert.equal(noPrincipal.ok, false);
    assert.match(noPrincipal.errors[0], /AUTH_REQUIRED/);

    const hallucinated = acceptPlanFromReasoning({ proposal: { ...proposal, steps: [{ ...proposal.steps[0], toolId: "evil.exfiltrate" }] }, objective, reasoningInput: input, availableToolIds, principal: principal(TEN) });
    assert.equal(hallucinated.ok, false, "a proposal naming an unavailable tool is refused");

    assert.equal(provider.captured.length, llmBefore, "ALL refusals add ZERO llm_calls");
    assert.equal(svc.runtime.gateway.calls, gatewayBefore, "refusals add ZERO governed gateway calls (no re-planning, no retry loop)");
    const after = await svc.agent.store.counts();
    assert.deepEqual(
      { runs: after.runs, executions: after.executions, approvals: after.approvals, tenants: after.tenants },
      { runs: before.runs, executions: before.executions, approvals: before.approvals, tenants: before.tenants },
      "refusals move NO store counter (no run, no execution, no approval)",
    );
  });

  // N — the same explicit decision on the same proposal is deterministic in-process.
  it("N two explicit decisions on the same proposal produce one identical accepted plan (deterministic, no clock)", async () => {
    const { objective, input, proposal, toolIds } = await chainToF91Proposal("determinism");
    const a = acceptPlanFromReasoning({ proposal, objective, reasoningInput: input, availableToolIds: new Set(toolIds), principal: principal(TEN) });
    const b = acceptPlanFromReasoning({ proposal: structuredClone(proposal), objective, reasoningInput: input, availableToolIds: new Set(toolIds), principal: principal(TEN) });
    assert.equal(a.plan.acceptedPlanId, b.plan.acceptedPlanId);
    assert.equal(a.plan.acceptedPlanHash, b.plan.acceptedPlanHash);
    assert.deepEqual(a.plan.steps, b.plan.steps, "the inert step representation is reproduced exactly");
  });

  // O — acceptance never re-plans, never loops back into F87..F91.
  it("O five acceptances of one proposal trigger ZERO planner calls (no recursion, no new planning cycle)", async () => {
    const { objective, input, proposal, toolIds } = await chainToF91Proposal("loop");
    const llmBefore = provider.captured.length;
    const callsBefore = svc.runtime.gateway.calls;
    for (let i = 0; i < 5; i++) {
      const r = acceptPlanFromReasoning({ proposal, objective, reasoningInput: input, availableToolIds: new Set(toolIds), principal: principal(TEN) });
      assert.equal(r.ok, true, JSON.stringify(r.errors));
    }
    assert.equal(provider.captured.length, llmBefore, "llm_calls_delta = 0 across repeated acceptance");
    assert.equal(svc.runtime.gateway.calls, callsBefore, "planner_calls_delta = 0 across repeated acceptance");
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama: F90 -> real F80 planner -> F92 acceptance.
// Skips cleanly when the model is unavailable; skip != PASS (§10/§16).
// ===========================================================================
const probe = new OllamaProvider();
let backendReachable = false;
let modelAvailable = false;
try {
  await probe.discover();
  backendReachable = true;
  const st = await probe.status(MODEL);
  modelAvailable = st?.available === true;
} catch {
  backendReachable = false;
  modelAvailable = false;
}
console.log(`[F92 real-llm probe] backendReachable=${backendReachable}, modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-model proposal -> acceptance proof requires a reachable installed model; skipped, never faked as PASS.";

describe("FOUNDATION-92 — REAL governed LLM proposal accepted by the existing F81 authority", () => {
  let svc, plannerDeps;
  before(async () => {
    if (BLOCKED) return;
    svc = await startService(0, { env: {}, model: MODEL }); // NO provider injected => real frontier
    plannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };
  });
  after(() => svc?.server?.close?.());

  it("R1 a REAL planner proposal is accepted with ZERO additional inference; a halted planner is refused, never fabricated", async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    const objective = buildCognitiveObjective({ tenantId: TEN, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
    const { request } = toReasoningRequest(objective, { tenantId: TEN, readiness: "READY" });
    const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: `f92-real-f90-${randomUUID()}` });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));
    const toolIds = (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId);
    const PROFILE = { profileId: "prof-f92-real", name: "F92 real", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: toolIds, allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };

    const callsBefore = svc.runtime.gateway.calls;
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: f90.input, objective, principal: principal(TEN), traceId: `f92-real-f91-${randomUUID()}`, profile: PROFILE });
    assert.equal(svc.runtime.gateway.calls, callsBefore + 1, "exactly ONE real governed planner inference");

    const afterPlanner = svc.runtime.gateway.calls;
    const storeBefore = await svc.agent.store.counts();
    const r = acceptPlanFromReasoning({ proposal: res.proposal, objective, reasoningInput: f90.input, availableToolIds: new Set(toolIds), principal: principal(TEN) });
    assert.equal(svc.runtime.gateway.calls, afterPlanner, "real acceptance makes ZERO additional inference");
    const storeAfter = await svc.agent.store.counts();
    assert.equal(storeAfter.runs, storeBefore.runs, "real acceptance creates no AgentRun");
    assert.equal(storeAfter.executions, storeBefore.executions, "real acceptance executes nothing");

    if (res.ok && res.proposal) {
      assert.equal(r.ok, true, JSON.stringify(r.errors));
      assert.equal(r.plan.representation, "ACCEPTED_PLAN");
      assert.equal(r.plan.proposalId, res.proposal.proposalId, "the REAL proposal is bound, not rewritten");
      assert.equal(r.plan.contextHash, f90.input.cognitiveContext.contextHash);
    } else {
      assert.equal(r.ok, false, "a halted real planner yields nothing to accept");
      assert.match(r.errors[0], /PLAN_PROPOSAL_ABSENT/);
    }
  });
});
