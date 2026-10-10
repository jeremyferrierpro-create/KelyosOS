// tests/integration/foundation-89-reasoning-reentry.test.mjs
// FOUNDATION-89 — ACCEPTED OBJECTIVE -> REASONING RE-ENTRY (LIVE RUNTIME CHAIN F84 -> F85 -> F86 -> F87 -> F88 -> F89).
// Proves the mandated chain step (mission §19): a REAL F84 verified execution -> F85 closure -> F86 consumption ->
// F87 continuation PROPOSAL -> F88 EXPLICIT ACCEPTANCE -> a governed CognitiveObjective -> F89 RE-ENTRY -> a REAL
// ReasoningRequest (through the EXISTING, generic F78 toReasoningRequest), WITHOUT planning, assembling a ReasoningInput
// (F79), calling the planner (F80), authorizing, executing, calling an LLM, creating an AgentRun, or writing any durable row.
// The ReasoningRequest produced by F89 is byte-identical to what F78 produces directly (F89 is a thin compositor — NEW_AUTHORITY=0).
//
//   ... -> F88 ACCEPT -> CognitiveObjective -> F89 RE-ENTRY -> ReasoningRequest -> STOP.
//
// Suite 1 is deterministic (real authorities + real runtime, ZERO-LLM): the gateway / runs / executions / events deltas
// across the F89 re-entry boundary MUST all be 0 and NO planner/ReasoningInput/authorization may appear.
// Suite 2 runs the FULL real governed Ollama chain to an accepted objective, then re-enters with F89; if the model is
// unreachable it SKIPS cleanly (skip != PASS §23).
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
  deriveReasoningRequestId,
  computeReasoningRequestHash,
} from "../../packages/contracts/dist/index.js";
import { OllamaProvider } from "../../packages/governor/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { consumeVerifiedExecutionOutcome } from "../../services/api/dist/outcome-consumption.js";
import { proposeContinuationFromOutcome } from "../../services/api/dist/continuation-proposal.js";
import { acceptContinuationProposal } from "../../services/api/dist/continuation-acceptance.js";
import { reenterAcceptedObjectiveForReasoning } from "../../services/api/dist/reasoning-reentry.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f89-A-${SUFFIX}`;
const OTHER = `f89-B-${SUFFIX}`;
const MODEL = "qwen3:1.7b";
const NOW = "2026-10-08T00:00:00.000Z";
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
    traceId: "trace-f89-int", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [], domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f89-int" },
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

// ===========================================================================
// Suite 1 — REAL authorities + REAL runtime, deterministic, ZERO-LLM (chain F81->F88->F89).
// ===========================================================================
describe("FOUNDATION-89 — F88 accepted objective -> F89 re-entry -> ReasoningRequest (deterministic, ZERO-LLM/PLANNER/EXECUTION, chain F81->F89)", () => {
  let svc;
  before(async () => {
    svc = await startService(0, { env: {} }); // real frontier present but NEVER called by F84..F89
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
      objective: `reasoning reentry ${label} ${SUFFIX}`,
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

  // The REAL chain up to a genuine, EXPLICITLY-ACCEPTED governed objective (F84 -> F85 -> F86 -> F87 -> F88).
  async function chainToF88Objective(label) {
    const candidate = materializeFromSteps(readOnlySteps(), label);
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f89-${label}-${randomUUID()}` });
    assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
    assert.equal(runs.verification.verified, true, JSON.stringify(runs.verification));
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f89-${label}-close-${randomUUID()}`, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    assert.equal(c.state, "VERIFIED_SUCCESS");
    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f89-${label}-consume` });
    assert.equal(f86.admitted, true, JSON.stringify(f86.errors));
    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f89-${label}-propose`, intent: intent() });
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(f87.errors));
    const f88 = await acceptContinuationProposal(svc.agent, { proposal: f87.proposal, principal: principal(TEN), traceId: `f89-${label}-accept`, decision: "ACCEPT", objectiveDraft: draft(f87.proposal) });
    assert.equal(f88.decision, "ACCEPTED", JSON.stringify(f88.errors));
    assert.equal(validateCognitiveObjective(f88.objective, TEN).ok, true, "the accepted objective satisfies F74 before re-entry");
    return { candidate, closure: c, f87, f88, objective: f88.objective, provenance: f88.acquisition.provenance };
  }

  it("1 a REAL F88 accepted objective re-enters (F89) through the EXISTING F78 into a ReasoningRequest with ZERO execution / runs / events / LLM delta", async () => {
    const { objective, provenance } = await chainToF88Objective("one");
    // SNAPSHOT AFTER the legitimate F84..F88 movement, then measure ONLY the F89 re-entry boundary.
    const before = await svc.agent.store.counts();
    const callsBefore = svc.runtime.gateway.calls;

    const f89 = reenterAcceptedObjectiveForReasoning({ objective, principal: principal(TEN), traceId: `f89-reenter-${randomUUID()}`, provenance, readiness: "READY" });
    assert.equal(f89.ok, true, JSON.stringify(f89.errors));
    assert.equal(f89.outcome, "REENTERED");
    assert.equal(f89.reentered, true);
    assert.ok(f89.request, "a ReasoningRequest is produced");
    assert.equal(f89.request.tenantId, TEN, "the request tenant comes from the authenticated principal (§13)");
    assert.equal(f89.request.objectiveId, objective.objectiveId, "the request binds the accepted objective identity (no rebuild §12)");

    // §5/§6 F89 IS F78 — the request is byte-identical to a DIRECT F78 toReasoningRequest (thin compositor, no 2nd authority).
    const direct = toReasoningRequest(objective, { tenantId: TEN, provenance, readiness: "READY" });
    assert.deepEqual(f89.request, direct.request, "F89 reuses the EXISTING F78 authority (identical ReasoningRequest — NEW_AUTHORITY=0)");

    // §7 RE-ENTRY != PLANNING — F89 produces NO downstream stage.
    assert.equal(f89.reasoningInputCreated, false);
    assert.equal(f89.planProposalCreated, false);
    assert.equal(f89.executionCandidateCreated, false);
    assert.equal(f89.executionAuthorizationCreated, false);

    // §8/§9/§10/§11/§17 — F89 moves NOTHING: no execution, no run row, no event, no approval, no LLM call.
    const after = await svc.agent.store.counts();
    assert.equal(after.executions, before.executions, "F89 adds ZERO tool executions (tool_execution_delta = 0)");
    assert.equal(after.runs, before.runs, "F89 adds ZERO run rows (agent_run_delta = 0, persists nothing)");
    assert.equal(after.events, before.events, "F89 appends ZERO events (no autonomous loop)");
    assert.equal(after.approvals, before.approvals, "F89 creates ZERO approvals (no authorization)");
    assert.equal(svc.runtime.gateway.calls, callsBefore, "F89 makes ZERO gateway/LLM calls (llm_calls_delta = 0)");
    assert.equal(f89.llmCalls, 0);
    assert.equal(f89.plannerCalls, 0);
    assert.equal(f89.executionCalls, 0);
    assert.equal(f89.agentRuns, 0);
    assert.equal(f89.toolExecutions, 0);
    assert.equal(f89.outcomeDelta, 0);
  });

  it("2 the F89 request identity reconstructs from its own core via the ONE hashContent (no second hash authority §15)", async () => {
    const { objective, provenance } = await chainToF88Objective("two");
    const f89 = reenterAcceptedObjectiveForReasoning({ objective, principal: principal(TEN), traceId: "f89-id", provenance, readiness: "READY" });
    assert.equal(f89.outcome, "REENTERED", JSON.stringify(f89.errors));
    const { requestId, requestHash, ...reqCore } = f89.request;
    assert.equal(deriveReasoningRequestId(reqCore), requestId, "requestId re-derives from the canonical core (F78 identity)");
    assert.equal(computeReasoningRequestHash(reqCore), requestHash, "requestHash re-derives from the canonical core (F78 fingerprint)");
    assert.equal(f89.objectiveHash, f89.request.objectiveHash, "the objective hash is the EXISTING F74 fingerprint, never re-hashed");
  });

  it("3 foreign tenant + missing principal are REFUSED fail-closed with ZERO ReasoningRequest (§13)", async () => {
    const { objective, provenance } = await chainToF88Objective("three");
    const before = await svc.agent.store.counts();
    const foreign = reenterAcceptedObjectiveForReasoning({ objective, principal: principal(OTHER), traceId: "f89-foreign", provenance });
    assert.equal(foreign.outcome, "REJECTED");
    assert.equal(foreign.request, null);
    assert.equal(foreign.reason, "OBJECTIVE_TENANT_MISMATCH", JSON.stringify(foreign.errors));
    const noauth = reenterAcceptedObjectiveForReasoning({ objective, principal: null, traceId: "f89-noauth", provenance });
    assert.equal(noauth.outcome, "REJECTED");
    assert.equal(noauth.reason, "AUTH_REQUIRED", JSON.stringify(noauth.errors));
    const after = await svc.agent.store.counts();
    assert.deepEqual(after, before, "refusals write nothing / execute nothing");
  });

  it("4 a TAMPERED accepted objective is REFUSED (re-derived F74 identity fails) — never fabricates a request (§12)", async () => {
    const { objective, provenance } = await chainToF88Objective("four");
    const tampered = { ...objective, subject: objective.subject + "-tampered" };
    const f89 = reenterAcceptedObjectiveForReasoning({ objective: tampered, principal: principal(TEN), traceId: "f89-tamper", provenance });
    assert.equal(f89.outcome, "REJECTED");
    assert.equal(f89.reentered, false);
    assert.equal(f89.request, null, "a tampered objective NEVER becomes a ReasoningRequest");
    assert.equal(f89.reason, "OBJECTIVE_ID_MISMATCH", JSON.stringify(f89.errors));
  });

  it("5 double re-entry is idempotent — identical content-bound ReasoningRequest, still ZERO deltas (§16)", async () => {
    const { objective, provenance } = await chainToF88Objective("five");
    const before = await svc.agent.store.counts();
    const a = reenterAcceptedObjectiveForReasoning({ objective, principal: principal(TEN), traceId: "f89-idem", provenance, readiness: "READY" });
    const b = reenterAcceptedObjectiveForReasoning({ objective, principal: principal(TEN), traceId: "f89-idem", provenance, readiness: "READY" });
    assert.equal(a.outcome, "REENTERED", JSON.stringify(a.errors));
    assert.equal(a.requestId, b.requestId, "the request identity is content-bound and stable (§16)");
    assert.deepEqual(a.request, b.request, "same input => identical ReasoningRequest (pure F78 projection)");
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "double re-entry writes nothing");
    assert.equal(after.executions, before.executions);
  });

  it("6 the F88 accepted objective is UNCHANGED by re-entry and the F89 result is NOT a second source of truth (§11/§14)", async () => {
    const { objective, provenance, f88 } = await chainToF88Objective("six");
    const beforeJson = JSON.stringify(objective);
    const f89 = reenterAcceptedObjectiveForReasoning({ objective, principal: principal(TEN), traceId: "f89-sot", provenance, readiness: "READY" });
    assert.equal(JSON.stringify(objective), beforeJson, "re-entry mutates nothing on the accepted objective");
    assert.equal(f89.request.provenance.sourceRef, f88.acquisition.provenance.sourceRef, "the continuation provenance link is preserved on the request (§14)");
    assert.ok(f89.provenance.notASourceOfTruth && f89.provenance.f78Canonical && f89.provenance.neverCallsF79F80, "the request authority stays F78; F89 is a derived DTO");
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama FULL chain F74..F85 -> F86 -> F87 -> F88 -> F89. Skips if unreachable.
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
console.log(`[F89 real-llm probe] modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-LLM chain proof requires a reachable model; skipped, never faked as PASS.";

describe("FOUNDATION-89 — REAL governed LLM chain F74..F88 -> F89 re-entry -> ReasoningRequest", () => {
  let svc;
  before(async () => {
    if (BLOCKED) return;
    svc = await startService(0, { env: {}, model: MODEL });
  });
  after(() => svc?.server?.close?.());

  it("R1 the real chain to an F88 accepted objective RE-ENTERS (F89) into a real ReasoningRequest with ZERO extra LLM / planner / execution delta", async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    const { planFromReasoningInput } = await import("../../services/api/dist/reasoning-input-planner.js");
    const { acceptPlanFromReasoning } = await import("../../services/api/dist/plan-acceptance-boundary.js");
    const { materializePlanFromAccepted } = await import("../../services/api/dist/plan-materialization-boundary.js");
    const { assembleReasoningInput } = await import("../../services/api/dist/reasoning-input.js");

    const plannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };
    const acceptedObj = buildCognitiveObjective({ tenantId: TEN, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
    const { request } = toReasoningRequest(acceptedObj, { tenantId: TEN, readiness: "READY" });
    const inputRes = assembleReasoningInput({ reasoningRequest: request, cognitiveContext: ctxReady(TEN), objective: acceptedObj, tenantId: TEN });
    assert.equal(inputRes.status, "ADMITTED", JSON.stringify(inputRes.errors));

    const descriptors = svc.data.operator.discover({ tenantId: TEN }) ?? [];
    const toolIds = descriptors.map((d) => d.toolId).filter(Boolean);
    const profile = { profileId: "prof-f89-real", name: "F89 real", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: toolIds, allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: inputRes.input, objective: acceptedObj, principal: principal(TEN), traceId: `f89-real-${randomUUID()}`, profile });
    if (!(res.ok && res.proposal)) { t.skip("the real planner produced no admissible proposal this run (never faked as PASS)"); return; }
    const accepted = acceptPlanFromReasoning({ proposal: res.proposal, objective: acceptedObj, reasoningInput: inputRes.input, availableToolIds: new Set(toolIds), principal: principal(TEN) });
    if (!accepted.ok) { t.skip("the accepted-plan gate halted (never faked as PASS)"); return; }
    const mat = materializePlanFromAccepted({ plan: accepted.plan, capabilities: capabilityRefs(svc.data.operator, TEN), objective: acceptedObj, reasoningInput: inputRes.input, principal: principal(TEN) });
    if (!mat.ok) { t.skip("F82 materialization halted (never faked as PASS)"); return; }

    const authRes = authorizeExecutionCandidate(mat.candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, acceptedPlan: accepted.plan });
    assert.equal(authRes.ok, true, JSON.stringify(authRes.errors));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate: mat.candidate, acceptedPlan: accepted.plan, principal: principal(TEN), traceId: `f89-real-exec-${randomUUID()}` });
    if (!(runs.status === "SUCCEEDED" && runs.verification?.verified)) { t.skip("the real run did not verify this run (never faked as PASS)"); return; }
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f89-real-close-${randomUUID()}`, authorization: authRes.authorization, candidate: mat.candidate, acceptedPlan: accepted.plan });
    assert.equal(c.ok, true, JSON.stringify(c.errors));

    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f89-real-propose-${randomUUID()}`, intent: intent() });
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(f87.errors));
    const f88 = await acceptContinuationProposal(svc.agent, { proposal: f87.proposal, principal: principal(TEN), traceId: `f89-real-accept-${randomUUID()}`, decision: "ACCEPT", objectiveDraft: draft(f87.proposal) });
    assert.equal(f88.decision, "ACCEPTED", JSON.stringify(f88.errors));

    // F89 re-enters the REAL accepted objective into a REAL ReasoningRequest with ZERO further model / planner / execution movement.
    const before = await svc.agent.store.counts();
    const callsBefore = svc.runtime.gateway.calls;
    const f89 = reenterAcceptedObjectiveForReasoning({ objective: f88.objective, principal: principal(TEN), traceId: `f89-real-reenter-${randomUUID()}`, provenance: f88.acquisition.provenance, readiness: "READY" });
    assert.equal(f89.outcome, "REENTERED", JSON.stringify(f89.errors));
    assert.equal(f89.request.objectiveId, f88.objective.objectiveId, "the real ReasoningRequest binds the real accepted objective");
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "F89 adds ZERO run rows on the real chain");
    assert.equal(after.executions, before.executions, "F89 adds ZERO executions on the real chain");
    assert.equal(svc.runtime.gateway.calls, callsBefore, "F89 makes ZERO extra gateway/LLM calls on the real chain");
  });
});
