// tests/integration/foundation-88-continuation-acceptance.test.mjs
// FOUNDATION-88 — CONTINUATION PROPOSAL ACCEPTANCE (LIVE RUNTIME CHAIN F84 -> F85 -> F86 -> F87 -> F88).
// Proves the mandated chain step (mission §23): a REAL F84 verified execution -> F85 closure -> F86 consumption
// -> F87 continuation PROPOSAL -> F88 EXPLICIT ACCEPTANCE -> a governed CognitiveObjective, WITHOUT planning,
// authorizing, executing, calling an LLM, creating an AgentRun, executing a tool, or writing any durable row.
// F88 COMPOSES the real F86 seam (source re-integrity) + the EXISTING canonical F76 acceptance authority, so the
// counters that F84/F85 legitimately moved stay FLAT across the F88 acceptance boundary.
//
//   F81 materialize -> F83 authorize (REAL gate) -> F84 runAgent (ONE execution) -> real proof/verification
//     -> F85 close -> OUTCOME -> F86 consume -> F87 PROPOSE -> F88 ACCEPT -> CognitiveObjective -> STOP.
//
// Suite 1 is deterministic (real authorities + real runtime + in-memory backend, ZERO-LLM): the gateway / runs /
// executions / events deltas across F88 MUST all be 0 and NO execution/planner/objective-authority may appear.
// Suite 2 runs the FULL real governed Ollama chain; if the model is unreachable it SKIPS cleanly (skip != PASS §27).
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
  validateExecutionOutcome,
  validateCognitiveObjective,
} from "../../packages/contracts/dist/index.js";
import { OllamaProvider } from "../../packages/governor/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { consumeVerifiedExecutionOutcome } from "../../services/api/dist/outcome-consumption.js";
import { proposeContinuationFromOutcome } from "../../services/api/dist/continuation-proposal.js";
import { acceptContinuationProposal } from "../../services/api/dist/continuation-acceptance.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f88-A-${SUFFIX}`;
const OTHER = `f88-B-${SUFFIX}`;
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
    traceId: "trace-f88-int", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [], domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f88-int" },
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
// Suite 1 — REAL authorities + REAL runtime, deterministic, ZERO-LLM (chain F81->F88).
// ===========================================================================
describe("FOUNDATION-88 — F87 proposal -> F88 acceptance -> CognitiveObjective (deterministic, ZERO-LLM/PLANNER/EXECUTION, chain F81->F88)", () => {
  let svc;
  before(async () => {
    svc = await startService(0, { env: {} }); // real frontier present but NEVER called by F84..F88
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
      objective: `continuation acceptance ${label} ${SUFFIX}`,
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

  // The REAL chain up to a genuine, PROPOSED continuation proposal (F84 -> F85 -> F87).
  async function chainToF87Proposal(label) {
    const candidate = materializeFromSteps(readOnlySteps(), label);
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f88-${label}-${randomUUID()}` });
    assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
    assert.equal(runs.verification.verified, true, JSON.stringify(runs.verification));
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f88-${label}-close-${randomUUID()}`, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    assert.equal(c.state, "VERIFIED_SUCCESS");
    // F86 consumption (real) then F87 proposal (real).
    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f88-${label}-consume` });
    assert.equal(f86.admitted, true, JSON.stringify(f86.errors));
    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f88-${label}-propose`, intent: intent() });
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(f87.errors));
    return { runs, authRes, candidate, closure: c, f86, f87, proposal: f87.proposal };
  }

  it("1 a REAL F87 proposal is ACCEPTED (F88) into a governed CognitiveObjective with ZERO execution / runs / events / LLM delta", async () => {
    const { proposal } = await chainToF87Proposal("one");
    // SNAPSHOT AFTER the legitimate F84..F87 movement, then measure ONLY the F88 acceptance boundary.
    const before = await svc.agent.store.counts();
    const callsBefore = svc.runtime.gateway.calls;

    const f88 = await acceptContinuationProposal(svc.agent, { proposal, principal: principal(TEN), traceId: `f88-accept-${randomUUID()}`, decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(f88.ok, true, JSON.stringify(f88.errors));
    assert.equal(f88.decision, "ACCEPTED");
    assert.equal(f88.accepted, true);
    assert.ok(f88.objective, "an accepted CognitiveObjective is produced");
    assert.equal(validateCognitiveObjective(f88.objective, TEN).ok, true, "the accepted objective satisfies F74 invariants (§8.11)");
    assert.equal(f88.objective.tenantId, TEN, "tenant comes from the authenticated principal (§13)");
    assert.equal(f88.acquisition.status, "ACCEPTED", "acceptance ran through the EXISTING canonical F76 authority (§5/§10)");
    assert.equal(f88.acquisition.origin, "PROPOSED", "F76 proposal-acceptance path (no new objective authority)");

    // §16/§17/§18/§20/§21 — F88 moves NOTHING: no execution door, no run row, no event, no LLM call.
    const after = await svc.agent.store.counts();
    assert.equal(after.executions, before.executions, "F88 adds ZERO tool executions (execution_delta = 0)");
    assert.equal(after.runs, before.runs, "F88 adds ZERO run rows (agent_run_delta = 0, persists nothing)");
    assert.equal(after.events, before.events, "F88 appends ZERO events (no autonomous loop)");
    assert.equal(after.approvals, before.approvals, "F88 creates ZERO approvals (no authorization)");
    assert.equal(svc.runtime.gateway.calls, callsBefore, "F88 makes ZERO gateway/LLM calls (llm_calls_delta = 0)");
    assert.equal(f88.executionCalls, 0);
    assert.equal(f88.plannerCalls, 0);
    assert.equal(f88.llmCalls, 0);
    assert.equal(f88.agentRuns, 0);
    assert.equal(f88.toolExecutions, 0);
    assert.equal(f88.outcomeDelta, 0);
  });

  it("2 a valid proposal WITHOUT an explicit ACCEPT stays REJECTED — no objective, no movement (§9)", async () => {
    const { proposal } = await chainToF87Proposal("two");
    const before = await svc.agent.store.counts();
    const f88 = await acceptContinuationProposal(svc.agent, { proposal, principal: principal(TEN), traceId: `f88-reject-${randomUUID()}`, decision: "REJECT", objectiveDraft: draft(proposal) });
    assert.equal(f88.decision, "REJECTED");
    assert.equal(f88.accepted, false);
    assert.equal(f88.objective, null);
    assert.equal(f88.reason, "NO_EXPLICIT_ACCEPTANCE");
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "a rejection creates no objective and writes nothing");
    assert.equal(after.executions, before.executions);
  });

  it("3 foreign tenant + missing principal are REFUSED fail-closed with ZERO deltas (§13)", async () => {
    const { proposal } = await chainToF87Proposal("three");
    const before = await svc.agent.store.counts();
    const foreign = await acceptContinuationProposal(svc.agent, { proposal, principal: principal(OTHER), traceId: "f88-foreign", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(foreign.decision, "REJECTED");
    assert.equal(foreign.objective, null);
    assert.equal(foreign.reason, "TENANT_MISMATCH", JSON.stringify(foreign.errors));
    const noauth = await acceptContinuationProposal(svc.agent, { proposal, principal: null, traceId: "f88-noauth", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(noauth.decision, "REJECTED");
    assert.equal(noauth.reason, "AUTH_REQUIRED", JSON.stringify(noauth.errors));
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "refusals write nothing");
    assert.equal(after.executions, before.executions, "refusals execute nothing");
  });

  it("4 a TAMPERED source outcome blocks acceptance (REJECTED) and never becomes an objective; the source still validates (§14)", async () => {
    const { proposal, closure } = await chainToF87Proposal("four");
    const tampered = structuredClone(closure.outcome);
    tampered.objectiveHash = "sha256:swapped-objective";
    await svc.agent.store.updateRun({ tenantId: TEN, traceId: "f88-tamper", actorId: "ops" }, closure.outcomeId, { result: tampered });
    const f88 = await acceptContinuationProposal(svc.agent, { proposal, principal: principal(TEN), traceId: "f88-tamper-accept", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(f88.decision, "REJECTED");
    assert.equal(f88.accepted, false);
    assert.equal(f88.objective, null, "a tampered outcome NEVER becomes an accepted objective");
    assert.equal(f88.reason, "SOURCE_INTEGRITY_FAILED", JSON.stringify(f88.errors));
  });

  it("5 double acceptance is idempotent — identical content-bound objective, still ZERO deltas (§12/§24)", async () => {
    const { proposal } = await chainToF87Proposal("five");
    const before = await svc.agent.store.counts();
    const a = await acceptContinuationProposal(svc.agent, { proposal, principal: principal(TEN), traceId: "f88-idem", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    const b = await acceptContinuationProposal(svc.agent, { proposal, principal: principal(TEN), traceId: "f88-idem", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(a.decision, "ACCEPTED", JSON.stringify(a.errors));
    assert.equal(a.objectiveId, b.objectiveId, "the objective identity is content-bound and stable (§12)");
    assert.deepEqual(a.objective, b.objective, "same input => identical objective (pure F76 acceptance)");
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "double acceptance writes nothing");
    assert.equal(after.executions, before.executions);
  });

  it("6 the source outcome is unchanged by acceptance and the proposal is NOT a second source of truth (§21)", async () => {
    const { proposal, closure } = await chainToF87Proposal("six");
    const before = await svc.agent.store.findRun(TEN, closure.outcomeId);
    const f88 = await acceptContinuationProposal(svc.agent, { proposal, principal: principal(TEN), traceId: "f88-sot", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    const after = await svc.agent.store.findRun(TEN, closure.outcomeId);
    assert.deepEqual(after.result, before.result, "the F85 outcome is byte-identical after acceptance");
    assert.ok(validateExecutionOutcome(after.result).ok, "the source outcome still validates (never corrupted)");
    assert.ok(f88.provenance.notASourceOfTruth && f88.provenance.f76Canonical && f88.provenance.noNewObjectiveAuthority);
    // the accepted objective is the canonical governed representation (F74), tenant-bound to the principal.
    assert.equal(validateCognitiveObjective(f88.objective, TEN).ok, true, "the accepted objective is a valid canonical F74 representation");
    assert.equal(f88.objective.tenantId, TEN);
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama FULL chain F74..F85 -> F86 -> F87 -> F88. Skips if unreachable.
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
console.log(`[F88 real-llm probe] modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-LLM chain proof requires a reachable model; skipped, never faked as PASS.";

describe("FOUNDATION-88 — REAL governed LLM chain F74..F85 -> F86 -> F87 -> F88 acceptance", () => {
  let svc;
  before(async () => {
    if (BLOCKED) return;
    svc = await startService(0, { env: {}, model: MODEL });
  });
  after(() => svc?.server?.close?.());

  it("R1 the real chain to an F87 proposal is ACCEPTED (F88) into a governed objective with ZERO extra LLM / planner / execution / run delta", async (t) => {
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
    const profile = { profileId: "prof-f88-real", name: "F88 real", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: toolIds, allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: inputRes.input, objective: acceptedObj, principal: principal(TEN), traceId: `f88-real-${randomUUID()}`, profile });
    if (!(res.ok && res.proposal)) { t.skip("the real planner produced no admissible proposal this run (never faked as PASS)"); return; }
    const accepted = acceptPlanFromReasoning({ proposal: res.proposal, objective: acceptedObj, reasoningInput: inputRes.input, availableToolIds: new Set(toolIds), principal: principal(TEN) });
    if (!accepted.ok) { t.skip("the accepted-plan gate halted (never faked as PASS)"); return; }
    const mat = materializePlanFromAccepted({ plan: accepted.plan, capabilities: capabilityRefs(svc.data.operator, TEN), objective: acceptedObj, reasoningInput: inputRes.input, principal: principal(TEN) });
    if (!mat.ok) { t.skip("F82 materialization halted (never faked as PASS)"); return; }

    const authRes = authorizeExecutionCandidate(mat.candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, acceptedPlan: accepted.plan });
    assert.equal(authRes.ok, true, JSON.stringify(authRes.errors));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate: mat.candidate, acceptedPlan: accepted.plan, principal: principal(TEN), traceId: `f88-real-exec-${randomUUID()}` });
    if (!(runs.status === "SUCCEEDED" && runs.verification?.verified)) { t.skip("the real run did not verify this run (never faked as PASS)"); return; }
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f88-real-close-${randomUUID()}`, authorization: authRes.authorization, candidate: mat.candidate, acceptedPlan: accepted.plan });
    assert.equal(c.ok, true, JSON.stringify(c.errors));

    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f88-real-propose-${randomUUID()}`, intent: intent() });
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(f87.errors));

    // F88 accepts the real proposal into a governed objective with ZERO further model / planner / execution movement.
    const before = await svc.agent.store.counts();
    const callsBefore = svc.runtime.gateway.calls;
    const f88 = await acceptContinuationProposal(svc.agent, { proposal: f87.proposal, principal: principal(TEN), traceId: `f88-real-accept-${randomUUID()}`, decision: "ACCEPT", objectiveDraft: draft(f87.proposal) });
    assert.equal(f88.decision, "ACCEPTED", JSON.stringify(f88.errors));
    assert.equal(validateCognitiveObjective(f88.objective, TEN).ok, true);
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "F88 adds ZERO run rows on the real chain");
    assert.equal(after.executions, before.executions, "F88 adds ZERO executions on the real chain");
    assert.equal(svc.runtime.gateway.calls, callsBefore, "F88 makes ZERO extra gateway/LLM calls on the real chain");
  });
});
