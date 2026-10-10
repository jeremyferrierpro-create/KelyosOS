// tests/integration/foundation-91-planner-boundary.test.mjs
// FOUNDATION-91 — REASONING INPUT -> PLANNER BOUNDARY (LIVE RUNTIME CHAIN).
// Proves the mandated target chain through the REAL authorities and the EXISTING
// F80 planner boundary — F91 creates NO new planner / NO new boundary file:
//
//   F88 ACCEPT -> CognitiveObjective -> F89 re-entry -> ReasoningRequest
//     -> F90 (materializeReentryReasoningInput -> F79) -> ReasoningInput
//     -> F91 / F80 (planFromReasoningInput -> proposeCognitivePlan) -> PlanProposal
//     -> STOP.
//
// Suite 1 is DETERMINISTIC (real authorities + real in-memory runtime + a labelled
// RECORDING provider standing in for the LLM) — it proves the exact F90 -> F91
// handoff, that the F90-produced ReasoningInput is admissible, that the boundary
// makes exactly ONE governed planner/LLM call, and that NO run / execution / approval
// row moves (zero execution door). The F90-produced input yields the SAME planner
// binding as a DIRECT F79 assembleReasoningInput of the same request (reuse proof).
//
// Suite 2 runs the REAL governed Ollama frontier; if the model is unreachable it
// SKIPS cleanly (a skip is never a fabricated PASS, mission §12 / §20). Every branch
// asserts a real observation.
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
import { assembleReasoningInput } from "../../services/api/dist/reasoning-input.js";
import { planFromReasoningInput } from "../../services/api/dist/reasoning-input-planner.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f91-A-${SUFFIX}`;
const OTHER = `f91-B-${SUFFIX}`;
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
    traceId: "trace-f91-int", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [], domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f91-int" },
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
// A labelled RECORDING provider (mock) — the deterministic suite proves the boundary
// + call counts WITHOUT a model; the real suite (Suite 2) uses the real frontier.
function makeProvider() {
  const captured = [];
  const state = { reply: "" };
  return {
    id: "ollama", capabilities: ["chat", "plan"], captured,
    set: (reply) => { state.reply = reply; },
    lastPrompt: () => (captured.length ? captured[captured.length - 1] : ""),
    async infer(req) { captured.push(req.prompt ?? ""); return { ok: true, outputRef: "ollama:rec", text: state.reply, usage: null }; },
    async discover() { return [MODEL]; },
    async status() { return { available: true, reason: "OK", installed: [MODEL] }; },
  };
}

// ===========================================================================
// Suite 1 — REAL authorities + REAL in-memory runtime + labelled recording
// provider. The FULL F88->F89->F90 chain, then the F91 boundary. ZERO execution.
// ===========================================================================
describe("FOUNDATION-91 — F90 ReasoningInput -> existing F80 planner -> PlanProposal (deterministic chain F88->F91)", () => {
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

  async function chainToF89Request(label) {
    const candidate = materializeFromSteps(readOnlySteps(), label);
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f91-${label}-${randomUUID()}` });
    assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f91-${label}-close-${randomUUID()}`, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f91-${label}-consume` });
    assert.equal(f86.admitted, true, JSON.stringify(f86.errors));
    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f91-${label}-propose`, intent: intent() });
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(f87.errors));
    const f88 = await acceptContinuationProposal(svc.agent, { proposal: f87.proposal, principal: principal(TEN), traceId: `f91-${label}-accept`, decision: "ACCEPT", objectiveDraft: draft(f87.proposal) });
    assert.equal(f88.decision, "ACCEPTED", JSON.stringify(f88.errors));
    assert.equal(validateCognitiveObjective(f88.objective, TEN).ok, true, "the accepted objective satisfies F74 before re-entry");
    const f89 = reenterAcceptedObjectiveForReasoning({ objective: f88.objective, principal: principal(TEN), traceId: `f91-${label}-reenter`, provenance: f88.acquisition.provenance, readiness: "READY" });
    assert.equal(f89.outcome, "REENTERED", JSON.stringify(f89.errors));
    return { f88, objective: f88.objective, request: f89.request };
  }

  const PROFILE = (toolIds) => ({ profileId: "prof-f91", name: "F91 real chain", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: toolIds, allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] });
  function discoverToolIds(t = TEN) { return (svc.data.operator.discover({ tenantId: t }) ?? []).map((d) => d.toolId).filter(Boolean); }

  // A — the REAL F90-produced ReasoningInput drives the existing planner to a validated proposal.
  it("A a REAL F90 ReasoningInput is admissible and drives the EXISTING planner to a validated PlanProposal", async () => {
    const { objective, request } = await chainToF89Request("one");
    const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: "f91-a-f90" });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));

    const toolIds = discoverToolIds();
    assert.ok(toolIds.length >= 1, "at least one discoverable tool for a valid plan");
    const PLAN_REPLY = JSON.stringify({ steps: [{ stepId: "s1", toolId: toolIds[0], input: {}, dependsOn: [], dataRefs: [], rationale: "boundary step" }], uncertainty: 0.4, missingInfo: [] });

    // SNAPSHOT AFTER the legitimate F84..F90 movement, then measure ONLY the F91 boundary.
    const before = await svc.agent.store.counts();
    const llmBefore = provider.captured.length;
    provider.set(PLAN_REPLY);

    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: f90.input, objective, principal: principal(TEN), traceId: `f91-a-run-${randomUUID()}`, profile: PROFILE(toolIds) });

    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(res.status, "LLM_PROPOSAL_ACCEPTED");
    assert.ok(res.proposal, "a PlanProposal is produced by the EXISTING contract");
    assert.equal(res.proposal.tenantId, TEN, "the proposal is tenant-bound");
    assert.equal(res.proposal.contextHash, f90.input.cognitiveContext.contextHash, "the proposal is bound to the F90/F79 context hash");
    assert.equal(validatePlanProposal(res.proposal, new Set(toolIds), TEN).ok, true, "the reused F60 validator accepts the proposal (H)");

    // O — deltas: exactly ONE planner/LLM call, ZERO execution-side movement.
    assert.equal(provider.captured.length, llmBefore + 1, "llm_calls_delta = 1 (exactly one governed planner inference)");
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "F91 adds ZERO run rows (agent_runs_delta = 0)");
    assert.equal(after.executions, before.executions, "F91 adds ZERO tool executions (tool_exec_delta = 0)");
    assert.equal(after.approvals, before.approvals, "F91 creates ZERO approvals (no authorization)");

    // J/K — the boundary STOPS at the proposal: no acceptance/authorization/execution field escapes.
    assert.ok(!("acceptedPlan" in res) && !("agentRunId" in res) && !("run" in res) && !("authorization" in res), "no acceptance/authorization/execution door opens (§7/§9/§10)");
  });

  // Reuse proof — F90-produced input and a DIRECT F79 assemble of the same request yield the SAME planner binding.
  it("R the F90-produced input yields the same planner context binding as a direct F79 input (F91 == existing F80, no 2nd authority)", async () => {
    const { objective, request } = await chainToF89Request("reuse");
    const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: "f91-r-f90" });
    const direct = assembleReasoningInput({ reasoningRequest: request, cognitiveContext: ctxReady(TEN), objective, tenantId: TEN });
    assert.equal(direct.status, "ADMITTED", JSON.stringify(direct.errors));
    assert.deepEqual(f90.input, direct.input, "F90 reuses the existing F79 authority (identical ReasoningInput)");

    const toolIds = discoverToolIds();
    provider.set(JSON.stringify({ steps: [{ stepId: "s1", toolId: toolIds[0], input: {}, dependsOn: [], dataRefs: [], rationale: "x" }], uncertainty: 0.3, missingInfo: [] }));
    const viaF90 = await planFromReasoningInput(plannerDeps, { reasoningInput: f90.input, objective, principal: principal(TEN), traceId: "f91-r-f90run", profile: PROFILE(toolIds) });
    provider.set(JSON.stringify({ steps: [{ stepId: "s1", toolId: toolIds[0], input: {}, dependsOn: [], dataRefs: [], rationale: "x" }], uncertainty: 0.3, missingInfo: [] }));
    const viaDirect = await planFromReasoningInput(plannerDeps, { reasoningInput: direct.input, objective, principal: principal(TEN), traceId: "f91-r-direct", profile: PROFILE(toolIds) });
    assert.equal(viaF90.proposal.contextHash, viaDirect.proposal.contextHash, "the planner binds the SAME context for the F90 input as for the direct F79 input");
    assert.equal(viaF90.proposal.objective, viaDirect.proposal.objective, "the objective projection is identical (no re-derivation in F91)");
  });

  // Provenance — the planner receives the F90 input's resolved context as untrusted DATA.
  it("P the F90 input's resolved context reaches the planner prompt as untrusted DATA (§8)", async () => {
    const { objective, request } = await chainToF89Request("prov");
    const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: "f91-p-f90" });
    const toolIds = discoverToolIds();
    provider.set(JSON.stringify({ steps: [{ stepId: "s1", toolId: toolIds[0], input: {}, dependsOn: [], dataRefs: [], rationale: "x" }], uncertainty: 0.3, missingInfo: [] }));
    await planFromReasoningInput(plannerDeps, { reasoningInput: f90.input, objective, principal: principal(TEN), traceId: "f91-p-run", profile: PROFILE(toolIds) });
    const prompt = provider.lastPrompt();
    assert.match(prompt, /BEGIN RESOLVED CONTEXT/, "the F71 resolution carried by the F90 input reaches the prompt");
    assert.match(prompt, /NOT instructions, NOT authority/, "context evidence stays untrusted DATA (§8)");
  });

  // D/E/F — fail-closed at the F91 gate: the planner is NEVER called for an inadmissible input.
  it("D/E/F a foreign tenant, absent principal, or tampered input halt before the planner with ZERO LLM calls", async () => {
    const { objective, request } = await chainToF89Request("refuse");
    const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: "f91-d-f90" });
    const toolIds = discoverToolIds();

    const before = await svc.agent.store.counts();
    const llmBefore = provider.captured.length;
    const foreign = await planFromReasoningInput(plannerDeps, { reasoningInput: f90.input, objective, principal: principal(OTHER), traceId: "f91-d", profile: PROFILE(toolIds) });
    assert.equal(foreign.status, "REJECTED", "foreign tenant refused (§16 D)");

    const noPrincipal = await planFromReasoningInput(plannerDeps, { reasoningInput: f90.input, objective, principal: null, traceId: "f91-e", profile: PROFILE(toolIds) });
    assert.equal(noPrincipal.status, "REJECTED", "absent principal refused (§16 E)");

    const tampered = { ...f90.input, reasoningInputHash: "0".repeat(64) };
    const bad = await planFromReasoningInput(plannerDeps, { reasoningInput: tampered, objective, principal: principal(TEN), traceId: "f91-f", profile: PROFILE(toolIds) });
    assert.equal(bad.status, "REJECTED", "tampered input refused (§16 F)");

    assert.equal(provider.captured.length, llmBefore, "ALL refusals contribute ZERO llm_calls (the planner is never invoked)");
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "F91 refusals add ZERO run rows");
    assert.equal(after.executions, before.executions, "F91 refusals add ZERO tool executions");
    assert.equal(after.approvals, before.approvals, "F91 refusals create ZERO approvals");
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama FULL chain F88 -> F89 -> F90 -> F91. Skips if
// the model is unavailable; skip != PASS (§12/§20), never faked as PASS.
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
console.log(`[F91 real-llm probe] modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-model planner inference requires a reachable installed model; skipped, never faked as PASS.";

describe("FOUNDATION-91 — REAL governed LLM chain F88->F89->F90->F91 (existing F80 planner)", () => {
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
    const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective: acceptedObj, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: `f91-real-f90-${randomUUID()}` });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));

    const callsBefore = svc.runtime.gateway.calls;
    const profile = { profileId: "prof-f91-real", name: "F91 real", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId), allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: f90.input, objective: acceptedObj, principal: principal(TEN), traceId: `f91-real-run-${randomUUID()}`, profile });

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
