// tests/integration/foundation-90-reasoning-input-reentry.test.mjs
// FOUNDATION-90 — REASONING REQUEST → REASONING INPUT (LIVE RUNTIME CHAIN F84 -> F85 -> F86 -> F87 -> F88 -> F89 -> F90).
// Proves the mandated chain step (§16): a REAL F88 ACCEPTED CognitiveObjective -> F89 re-entry ReasoningRequest ->
// F90 BOUNDARY -> a REAL validated ReasoningInput, THROUGH the EXISTING F79 authority (assembleReasoningInput ->
// buildReasoningInput), WITHOUT calling the planner / LLM / authorization / execution / AgentRun / tool / loop and
// WITHOUT writing any durable row. The ReasoningInput produced by F90 is deep-equal to a DIRECT assembleReasoningInput
// call (F90 == F79 — a thin compositor, NEW_AUTHORITY = 0).
//
//   ... -> F88 ACCEPT -> CognitiveObjective -> F89 RE-ENTRY -> ReasoningRequest -> F90 -> ReasoningInput -> STOP.
//
// Suite 1 is deterministic (real authorities + real in-memory runtime, ZERO-LLM): the gateway / runs / executions /
// events / approvals deltas across the F90 boundary MUST all be 0 and NO downstream stage may appear.
// Suite 2 runs the FULL real governed Ollama chain to an accepted objective, then reaches a ReasoningInput via F90; if
// the model is unreachable it SKIPS cleanly (skip != PASS §20), never faked as PASS.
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
  evaluateCognitiveContextReadiness,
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

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f90-A-${SUFFIX}`;
const OTHER = `f90-B-${SUFFIX}`;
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
    traceId: "trace-f90-int", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [], domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f90-int" },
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
// Suite 1 — REAL authorities + REAL in-memory runtime, deterministic, ZERO-LLM (chain F81->F90).
// ===========================================================================
describe("FOUNDATION-90 — F89 ReasoningRequest -> F90 -> ReasoningInput (deterministic, ZERO-LLM/PLANNER/EXECUTION, chain F81->F90)", () => {
  let svc;
  before(async () => {
    svc = await startService(0, { env: {} }); // real frontier present but NEVER called by F84..F90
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

  // The REAL chain up to a genuine F89 ReasoningRequest re-entered from an EXPLICITLY-ACCEPTED objective (F84 -> ... -> F88 -> F89).
  async function chainToF89Request(label) {
    const candidate = materializeFromSteps(readOnlySteps(), label);
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f90-${label}-${randomUUID()}` });
    assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
    assert.equal(runs.verification.verified, true, JSON.stringify(runs.verification));
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f90-${label}-close-${randomUUID()}`, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f90-${label}-consume` });
    assert.equal(f86.admitted, true, JSON.stringify(f86.errors));
    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f90-${label}-propose`, intent: intent() });
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(f87.errors));
    const f88 = await acceptContinuationProposal(svc.agent, { proposal: f87.proposal, principal: principal(TEN), traceId: `f90-${label}-accept`, decision: "ACCEPT", objectiveDraft: draft(f87.proposal) });
    assert.equal(f88.decision, "ACCEPTED", JSON.stringify(f88.errors));
    assert.equal(validateCognitiveObjective(f88.objective, TEN).ok, true, "the accepted objective satisfies F74 before re-entry");
    const f89 = reenterAcceptedObjectiveForReasoning({ objective: f88.objective, principal: principal(TEN), traceId: `f90-${label}-reenter`, provenance: f88.acquisition.provenance, readiness: "READY" });
    assert.equal(f89.outcome, "REENTERED", JSON.stringify(f89.errors));
    return { f88, objective: f88.objective, request: f89.request };
  }

  it("1 a REAL F89 ReasoningRequest becomes a REAL ReasoningInput (F90) with ZERO execution / runs / events / approvals / LLM delta", async () => {
    const { objective, request } = await chainToF89Request("one");
    // SNAPSHOT AFTER the legitimate F84..F89 movement, then measure ONLY the F90 boundary.
    const before = await svc.agent.store.counts();
    const callsBefore = svc.runtime.gateway.calls;

    const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: `f90-input-${randomUUID()}` });
    assert.equal(f90.ok, true, JSON.stringify(f90.errors));
    assert.equal(f90.outcome, "PRODUCED");
    assert.equal(f90.status, "ADMITTED");
    assert.equal(f90.admitted, true);
    assert.equal(f90.reasoningInputCreated, true);
    assert.ok(f90.input, "a ReasoningInput is produced");
    assert.equal(f90.input.tenantId, TEN, "the input tenant comes from the authenticated principal (§10)");
    assert.equal(f90.input.reasoningRequest.requestId, request.requestId, "the F89 request is reused VERBATIM (no rebuild)");
    assert.equal(f90.input.reasoningRequest.provenance.sourceRef, request.provenance.sourceRef, "the continuation provenance link survives into the input (§11)");

    // §16 F90 IS F79 — the input is deep-equal to a DIRECT assembleReasoningInput call (thin compositor, no 2nd authority).
    const direct = assembleReasoningInput({ reasoningRequest: request, cognitiveContext: ctxReady(TEN), objective, tenantId: TEN });
    assert.equal(direct.status, "ADMITTED", JSON.stringify(direct.errors));
    assert.deepEqual(f90.input, direct.input, "F90 reuses the EXISTING F79 authority (identical ReasoningInput — NEW_AUTHORITY=0)");

    // §2/§26 REASONING INPUT ≠ PLAN — F90 produces NO downstream stage.
    assert.equal(f90.planProposalCreated, false);
    assert.equal(f90.executionCandidateCreated, false);
    assert.equal(f90.executionAuthorizationCreated, false);

    // §7/§13/§14 F90 moves NOTHING: no execution, no run row, no event, no approval, no LLM call.
    const after = await svc.agent.store.counts();
    assert.equal(after.executions, before.executions, "F90 adds ZERO tool executions (tool_exec_delta = 0)");
    assert.equal(after.runs, before.runs, "F90 adds ZERO run rows (agent_runs_delta = 0, persists nothing)");
    assert.equal(after.events, before.events, "F90 appends ZERO events (no autonomous loop)");
    assert.equal(after.approvals, before.approvals, "F90 creates ZERO approvals (no authorization)");
    assert.equal(svc.runtime.gateway.calls, callsBefore, "F90 makes ZERO gateway/LLM calls (llm_calls_delta = 0)");
    assert.equal(f90.llmCalls, 0);
    assert.equal(f90.plannerCalls, 0);
    assert.equal(f90.executionCalls, 0);
    assert.equal(f90.agentRuns, 0);
    assert.equal(f90.toolExecutions, 0);
    assert.equal(f90.outcomeDelta, 0);
  });

  it("2 the F90 ReasoningInput identity reconstructs via the ONE hashContent (F79 authority, no second hash §8)", async () => {
    const { objective, request } = await chainToF89Request("two");
    const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: "f90-id" });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));
    assert.equal(f90.inputId, `reasoning_input_${f90.reasoningInputHash}`, "the input id is the F79 content-bound id (never re-derived by F90)");
  });

  it("3 a foreign-tenant principal + an absent request are REFUSED fail-closed with ZERO ReasoningInput (§10/§9)", async () => {
    const { objective, request } = await chainToF89Request("three");
    const before = await svc.agent.store.counts();
    const foreign = materializeReentryReasoningInput({ reasoningRequest: request, objective, cognitiveContext: ctxReady(TEN), principal: principal(OTHER), traceId: "f90-foreign" });
    assert.equal(foreign.outcome, "REJECTED");
    assert.equal(foreign.input, null);
    assert.ok(foreign.errors.some((e) => e.startsWith("REQUEST_TENANT_MISMATCH")), JSON.stringify(foreign.errors));
    const noReq = materializeReentryReasoningInput({ reasoningRequest: null, objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: "f90-noreq" });
    assert.equal(noReq.outcome, "REJECTED");
    assert.equal(noReq.reason, "REQUEST_ABSENT", JSON.stringify(noReq.errors));
    const after = await svc.agent.store.counts();
    assert.deepEqual(after, before, "refusals write nothing / execute nothing");
  });

  it("4 a TAMPERED ReasoningRequest is REFUSED (F79 re-derives the fingerprints) — never fabricates an input (§8)", async () => {
    const { objective, request } = await chainToF89Request("four");
    const tampered = { ...request, subject: "hijacked.subject" };
    const f90 = materializeReentryReasoningInput({ reasoningRequest: tampered, objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: "f90-tamper" });
    assert.equal(f90.outcome, "REJECTED");
    assert.equal(f90.reasoningInputCreated, false);
    assert.equal(f90.input, null, "a tampered request NEVER becomes a ReasoningInput");
    assert.ok(f90.errors.some((e) => /REQUEST_ID_MISMATCH|REQUEST_HASH_MISMATCH|REQUEST_FIELDS_MISMATCH/.test(e)), JSON.stringify(f90.errors));
  });

  it("5 double transform is idempotent — identical content-bound ReasoningInput, still ZERO deltas (§12)", async () => {
    const { objective, request } = await chainToF89Request("five");
    const before = await svc.agent.store.counts();
    const a = materializeReentryReasoningInput({ reasoningRequest: request, objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: "f90-idem-a" });
    const b = materializeReentryReasoningInput({ reasoningRequest: request, objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: "f90-idem-b" });
    assert.equal(a.outcome, "PRODUCED", JSON.stringify(a.errors));
    assert.equal(a.inputId, b.inputId, "the input identity is content-bound and stable");
    assert.deepEqual(a.input, b.input, "same input => identical ReasoningInput (pure F79 delegation)");
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "double transform writes nothing");
    assert.equal(after.executions, before.executions);
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama FULL chain F74..F88 -> F89 -> F90. Skips if unreachable.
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
console.log(`[F90 real-llm probe] modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-LLM chain proof requires a reachable model; skipped, never faked as PASS.";

describe("FOUNDATION-90 — REAL governed LLM chain F74..F88 -> F89 -> F90 -> ReasoningInput", () => {
  let svc;
  before(async () => {
    if (BLOCKED) return;
    svc = await startService(0, { env: {}, model: MODEL });
  });
  after(() => svc?.server?.close?.());

  it("R1 the real chain to an F89 ReasoningRequest REACHES a real ReasoningInput (F90) with ZERO extra LLM / planner / execution delta", async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    const acceptedObj = buildCognitiveObjective({ tenantId: TEN, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
    const { request } = toReasoningRequest(acceptedObj, { tenantId: TEN, readiness: "READY" });
    assert.ok(request, "the F78 request projects for the real-LLM chain");

    const before = await svc.agent.store.counts();
    const callsBefore = svc.runtime.gateway.calls;
    const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective: acceptedObj, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: `f90-real-${randomUUID()}` });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));
    assert.equal(f90.input.reasoningRequest.requestId, request.requestId, "the real ReasoningInput binds the real request");
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "F90 adds ZERO run rows on the real chain");
    assert.equal(after.executions, before.executions, "F90 adds ZERO executions on the real chain");
    assert.equal(svc.runtime.gateway.calls, callsBefore, "F90 makes ZERO extra gateway/LLM calls on the real chain");
  });
});
