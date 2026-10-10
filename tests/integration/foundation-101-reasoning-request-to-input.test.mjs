// tests/integration/foundation-101-reasoning-request-to-input.test.mjs
// FOUNDATION-101 — ReasoningRequest (F78) → ReasoningInput (F90) → STOP (REAL governed runtime chain).
//
// The F90 integration suite already proves the real F82→…→F88→F89→F90 chain reaches a validated ReasoningInput with
// ZERO deltas and F90 == F79. FOUNDATION-101 must NOT duplicate that: it adds the genuinely-new frontier increments on a
// REAL chain-produced ReasoningInput:
//   (1) the produced input is RE-VERIFIED downstream by the EXISTING F79 companion validator `validateReasoningInput`
//       (representation integrity + F78 readback + F56 context + F73 readiness STATE reported — never upgraded);
//   (2) objectiveId / requestId / provenance.sourceRef coherence is re-checked on the REAL input;
//   (3) the boundary reaches NO planner stage (F90 → ReasoningInput → STOP, no F91) and writes NOTHING.
// Full real-LLM SOURCE chains are honestly gated: if Ollama is unreachable they SKIP (skip != PASS), never faked.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  buildCognitiveContext,
  buildResolutionFromCandidates,
  deriveCandidateId,
  authorizeExecutionCandidate,
  materializeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
  validateCognitiveObjective,
  validateReasoningInput,
} from "../../packages/contracts/dist/index.js";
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
const TEN = `f101-A-${SUFFIX}`;
const NOW = "2026-10-09T00:00:00.000Z";
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read", "agent:run"], role: "operator", expiresAt: Date.now() + 120_000 });
const intent = () => ({ subject: "follow-up review", reason: "F101 chain proof" });
const draft = (p) => ({ taskType: "follow_up", subject: p.proposedSubject, slots: [{ subject: p.proposedSubject, property: "next_action" }], scopeIsExhaustive: false });

let TOOL_CAPS = {};
const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DATASTORE", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function baseDraft(tenantId) {
  return {
    traceId: "trace-f101-int", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [], domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f101-int" },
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
    assembledAt: null,
  };
}
function ctxReady(tenantId) {
  const resolution = buildResolutionFromCandidates(tenantId, [cand("DOCUMENT", "doc-1", tenantId), cand("PROJECT", "proj-1", tenantId)]);
  const built = buildCognitiveContext({ ...baseDraft(tenantId), resolution });
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}
function capabilityRefs(operator, tenantId) {
  return (operator.discover({ tenantId }) ?? []).map((d) => ({
    toolId: d.toolId, version: d.version, riskClass: d.riskClass,
    capabilities: [...(d.capabilities ?? [])], deterministic: !!d.deterministic, requiresApproval: !!d.approvalRequired,
  }));
}
function materializeFromSteps(svc, steps, label) {
  const accepted = {
    acceptedPlanId: "", version: "f81.1", tenantId: TEN, proposalId: `prop_${SUFFIX}`, proposalHash: `proph_${SUFFIX}`,
    contextHash: `ctx_${label}`, objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
    objective: `reasoning input ${label} ${SUFFIX}`,
    steps: steps.map((s) => ({ stepId: s.stepId, toolId: s.requiredTool, input: s.inputs, dependsOn: s.dependencies, dataRefs: s.dataRefs, rationale: "boundary" })),
    uncertainty: null, missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", representation: "ACCEPTED_PLAN" }, representation: "ACCEPTED_PLAN", acceptedPlanHash: "",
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

describe("FOUNDATION-101 — REAL F89 ReasoningRequest → F90 → ReasoningInput, ATTESTED by validateReasoningInput, ZERO deltas + NO planner (chain F84→F90)", () => {
  let svc;
  before(async () => {
    svc = await startService(0, { env: {} });
    for (const d of svc.data.operator.discover({ tenantId: TEN }) ?? []) {
      if (d.toolId === "clock.now" || d.toolId === "system.health") TOOL_CAPS[d.toolId] = [...(d.capabilities ?? [])];
    }
    assert.ok(TOOL_CAPS["clock.now"] && TOOL_CAPS["system.health"], "the read-only execution tools must be discoverable");
  });
  after(() => svc?.server?.close?.());

  // The REAL deterministic chain to a genuine F89 ReasoningRequest (F82 → F83 → F84 → F85 → F86 → F87 → F88 → F89).
  async function chainToF89Request(label) {
    const candidate = materializeFromSteps(svc, readOnlySteps(), label);
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f101-${label}-${randomUUID()}` });
    assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f101-${label}-close-${randomUUID()}`, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f101-${label}-consume` });
    assert.equal(f86.admitted, true, JSON.stringify(f86.errors));
    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f101-${label}-propose`, intent: intent() });
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(f87.errors));
    const f88 = await acceptContinuationProposal(svc.agent, { proposal: f87.proposal, principal: principal(TEN), traceId: `f101-${label}-accept`, decision: "ACCEPT", objectiveDraft: draft(f87.proposal) });
    assert.equal(f88.decision, "ACCEPTED", JSON.stringify(f88.errors));
    assert.equal(validateCognitiveObjective(f88.objective, TEN).ok, true, "the accepted objective satisfies F74 before re-entry");
    const f89 = reenterAcceptedObjectiveForReasoning({ objective: f88.objective, principal: principal(TEN), traceId: `f101-${label}-reenter`, provenance: f88.acquisition.provenance, readiness: "READY" });
    assert.equal(f89.outcome, "REENTERED", JSON.stringify(f89.errors));
    return { objective: f88.objective, request: f89.request };
  }

  it("1 the REAL chain-produced ReasoningInput is ATTESTED downstream by the existing F79 validator with ZERO deltas and no planner", async () => {
    const { objective, request } = await chainToF89Request("attest");
    const before = await svc.agent.store.counts();
    const callsBefore = svc.runtime.gateway.calls;

    const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: `f101-input-${randomUUID()}` });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));
    assert.equal(f90.status, "ADMITTED");
    assert.ok(f90.input, "a real ReasoningInput is produced");

    // F101 increment (1): the ADMITTED real input is re-verified by the EXISTING F79 companion validator.
    const v = validateReasoningInput(f90.input, TEN);
    assert.equal(v.ok, true, JSON.stringify(v.errors));
    assert.equal(v.state, "READY", "the readiness state is REPORTED by the validator, never upgraded");

    // F101 increment (2): identity coherence on the REAL input.
    assert.equal(f90.input.reasoningRequest.requestId, request.requestId, "the F89 request is reused verbatim");
    assert.equal(f90.input.reasoningRequest.objectiveId, objective.objectiveId, "the accepted objective id survives the boundary");
    assert.equal(f90.input.tenantId, TEN, "tenant from the authenticated principal");

    // F101 increment (3): STOP at ReasoningInput — no downstream stage, and NOTHING written.
    assert.equal(f90.planProposalCreated, false);
    assert.equal(f90.executionCandidateCreated, false);
    assert.equal(f90.executionAuthorizationCreated, false);
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "F101 boundary adds ZERO run rows");
    assert.equal(after.executions, before.executions, "F101 boundary adds ZERO executions");
    assert.equal(after.events, before.events, "F101 boundary appends ZERO events");
    assert.equal(after.approvals, before.approvals, "F101 boundary creates ZERO approvals");
    assert.equal(svc.runtime.gateway.calls, callsBefore, "F101 boundary makes ZERO LLM/gateway calls");
  });

  it("2 the F90 real-chain input is byte-identical to a direct F79 assembly (thin compositor — NEW_AUTHORITY = 0)", async () => {
    const { objective, request } = await chainToF89Request("equivalence");
    const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: "f101-equiv" });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));
    const direct = assembleReasoningInput({ reasoningRequest: request, cognitiveContext: ctxReady(TEN), objective, tenantId: TEN });
    assert.equal(direct.status, "ADMITTED", JSON.stringify(direct.errors));
    assert.deepEqual(f90.input, direct.input, "F90 reuses the EXISTING F79 authority (identical ReasoningInput)");
  });

  it("3 an absent request on the real chain is REFUSED and the absent non-input fails the validator (fail-closed §Step G)", async () => {
    const { objective } = await chainToF89Request("refuse");
    const before = await svc.agent.store.counts();
    const noReq = materializeReentryReasoningInput({ reasoningRequest: null, objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: "f101-refuse" });
    assert.equal(noReq.outcome, "REJECTED");
    assert.equal(noReq.reason, "REQUEST_ABSENT", JSON.stringify(noReq.errors));
    assert.equal(noReq.input, null);
    const v = validateReasoningInput(noReq.input, TEN);
    assert.equal(v.ok, false, "a refused non-input is not a valid ReasoningInput");
    const after = await svc.agent.store.counts();
    assert.deepEqual(after, before, "the refusal writes nothing");
  });
});
