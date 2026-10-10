// tests/integration/foundation-87-continuation-proposal.test.mjs
// FOUNDATION-87 — OUTCOME → CONTINUATION PROPOSAL (LIVE RUNTIME CHAIN F84 -> F85 -> F86 -> F87).
// Proves the mandated chain step (mission §22/§32): a REAL F84 verified execution -> F85 closure ->
// F86 consumption -> F87 continuation PROPOSAL, WITHOUT accepting an objective, calling the planner,
// calling an LLM, creating an AgentRun, opening an execution door, executing a tool, or writing any
// durable row. F87 COMPOSES the real F86 consumption seam, so the counters that F84/F85 legitimately
// moved stay FLAT across the F87 proposal boundary.
//
//   F81 materialize -> F83 authorize (REAL gate) -> F84 runAgent (ONE execution) -> real proof/verification
//     -> F85 close -> OUTCOME -> F86 consume -> projection -> F87 PROPOSE -> STOP.
//
// Suite 1 is deterministic (real authorities + real runtime + in-memory backend, ZERO-LLM): the gateway /
// runs / executions / events deltas across F87 MUST all be 0 and NO accepted objective may appear. Suite 2
// runs the FULL real governed Ollama chain; if the model is unreachable it SKIPS cleanly (skip != PASS §26).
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
} from "../../packages/contracts/dist/index.js";
import { OllamaProvider } from "../../packages/governor/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { consumeVerifiedExecutionOutcome } from "../../services/api/dist/outcome-consumption.js";
import { proposeContinuationFromOutcome } from "../../services/api/dist/continuation-proposal.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f87-A-${SUFFIX}`;
const OTHER = `f87-B-${SUFFIX}`;
const MODEL = "qwen3:1.7b";
const NOW = "2026-10-08T00:00:00.000Z";
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read", "agent:run"], role: "operator", expiresAt: Date.now() + 120_000 });
const intent = () => ({ subject: "follow-up review", reason: "chain proof" });

let TOOL_CAPS = {};
const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DATASTORE", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: "trace-f87-int", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [], domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f87-int" },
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
// Suite 1 — REAL authorities + REAL runtime, deterministic, ZERO-LLM (chain F81->F87).
// ===========================================================================
describe("FOUNDATION-87 — F86 consumption -> F87 continuation proposal (deterministic, ZERO-LLM/PLANNER/EXECUTION, chain F81->F87)", () => {
  let svc;
  before(async () => {
    svc = await startService(0, { env: {} }); // real frontier present but NEVER called by F84/F85/F86/F87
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
      objective: `continuation proposal ${label} ${SUFFIX}`,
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

  async function chainToF85Closure(label) {
    const candidate = materializeFromSteps(readOnlySteps(), label);
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f87-${label}-${randomUUID()}` });
    assert.equal(runs.admitted, true, JSON.stringify(runs.errors));
    assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
    assert.equal(runs.verification.verified, true, JSON.stringify(runs.verification));
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f87-${label}-close-${randomUUID()}`, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    assert.equal(c.state, "VERIFIED_SUCCESS");
    return { runs, authRes, candidate, closure: c };
  }

  it("1 a REAL F85 closure is CONSUMED (F86) then PROPOSED as a continuation (F87) with ZERO execution / runs / events / LLM delta", async () => {
    const { closure } = await chainToF85Closure("one");
    // SNAPSHOT AFTER the legitimate F84 execution + F85 closure, then measure the F87 boundary ONLY.
    const before = await svc.agent.store.counts();
    const callsBefore = svc.runtime.gateway.calls;

    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: `f87-propose-${randomUUID()}`, intent: intent() });
    assert.equal(f87.ok, true, JSON.stringify(f87.errors));
    assert.equal(f87.admitted, true);
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION");
    assert.ok(f87.proposal, "a continuation proposal is produced");
    assert.equal(f87.proposal.proposalState, "PROPOSED", "the proposal is PROPOSED, never accepted (§14)");
    assert.equal(f87.proposal.accepted, false);
    assert.equal(f87.proposal.sourceState, "VERIFIED_SUCCESS");
    assert.equal(f87.proposal.provenance.notASourceOfTruth, true);

    // §10/§11/§15/§17/§22 — F87 moves NOTHING: no execution door, no run row, no event, no LLM call, no objective.
    const after = await svc.agent.store.counts();
    assert.equal(after.executions, before.executions, "F87 adds ZERO tool executions (execution_delta = 0)");
    assert.equal(after.runs, before.runs, "F87 adds ZERO run rows (agent_run_delta = 0, persists nothing)");
    assert.equal(after.events, before.events, "F87 appends ZERO events (no autonomous loop)");
    assert.equal(svc.runtime.gateway.calls, callsBefore, "F87 makes ZERO gateway/LLM calls (llm_calls_delta = 0)");
    assert.equal(f87.executionCalls, 0);
    assert.equal(f87.plannerCalls, 0);
    assert.equal(f87.llmCalls, 0);
    assert.equal(f87.agentRuns, 0);
    assert.equal(f87.toolExecutions, 0);
    assert.equal(f87.outcomeDelta, 0);
  });

  it("2 double proposal is idempotent — identical derived proposal, still ZERO deltas (§12/§17)", async () => {
    const { closure } = await chainToF85Closure("two");
    const before = await svc.agent.store.counts();
    const a = await proposeContinuationFromOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: "f87-idem", intent: intent() });
    const b = await proposeContinuationFromOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: "f87-idem", intent: intent() });
    assert.deepEqual(a.proposal, b.proposal, "same input => byte-identical derived proposal (pure, deterministic)");
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "double proposal writes nothing");
    assert.equal(after.executions, before.executions);
  });

  it("3 foreign tenant + missing outcome are REFUSED fail-closed with ZERO deltas (§19)", async () => {
    const { closure } = await chainToF85Closure("three");
    const before = await svc.agent.store.counts();
    const foreign = await proposeContinuationFromOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(OTHER), traceId: "f87-foreign", intent: intent() });
    assert.equal(foreign.admitted, false, "a foreign principal never proposes from another tenant's outcome (§19)");
    assert.ok(foreign.errors.some((e) => /OUTCOME_NOT_FOUND/.test(e)), JSON.stringify(foreign.errors));
    const missing = await proposeContinuationFromOutcome(svc.agent, { outcomeId: `nope-${randomUUID()}`, principal: principal(TEN), traceId: "f87-missing", intent: intent() });
    assert.equal(missing.admitted, false);
    assert.ok(missing.errors.some((e) => /OUTCOME_NOT_FOUND/.test(e)), JSON.stringify(missing.errors));
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "refusals write nothing");
    assert.equal(after.executions, before.executions, "refusals execute nothing");
  });

  it("4 proposing does NOT mutate the source outcome and produces NO accepted objective (single source of truth §6/§16/§9)", async () => {
    const { closure } = await chainToF85Closure("four");
    const before = await svc.agent.store.findRun(TEN, closure.outcomeId);
    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: "f87-sot", intent: intent() });
    const after = await svc.agent.store.findRun(TEN, closure.outcomeId);
    assert.deepEqual(after.result, before.result, "the F85 outcome is byte-identical after proposing");
    assert.ok(validateExecutionOutcome(after.result).ok, "the source outcome still validates (never corrupted by its consumer)");
    // the proposal is a distinct, non-objective artifact and never carries an accepted objective identity.
    assert.equal(f87.proposal.representation, "CONTINUATION_PROPOSAL");
    assert.ok(!("objectiveId" in f87.proposal) && !("acceptedObjective" in f87.proposal), "the proposal is not an accepted objective (§9/§14)");
    // the proposal is RECONSTRUCTIBLE: consuming the same outcome via F86 yields a projection whose hash the proposal reuses.
    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: closure.outcomeId, principal: principal(TEN), traceId: "f86-recon" });
    assert.equal(f87.proposal.integrity.sourceOutcomeHash, f86.projection.integrity.outcomeHash, "the proposal reuses the F86/F85 canonical hash (no 2nd hash authority §18)");
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama FULL chain F74..F85 -> F86 -> F87. Skips if unreachable.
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
console.log(`[F87 real-llm probe] modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-LLM chain proof requires a reachable model; skipped, never faked as PASS.";

describe("FOUNDATION-87 — REAL governed LLM chain F74..F85 -> F86 -> F87 proposal", () => {
  let svc;
  before(async () => {
    if (BLOCKED) return;
    svc = await startService(0, { env: {}, model: MODEL });
  });
  after(() => svc?.server?.close?.());

  it("R1 the real chain to an F85 closure is CONSUMED then PROPOSED by F87 with ZERO extra LLM / planner / execution / run delta", async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    const { planFromReasoningInput } = await import("../../services/api/dist/reasoning-input-planner.js");
    const { acceptPlanFromReasoning } = await import("../../services/api/dist/plan-acceptance-boundary.js");
    const { materializePlanFromAccepted } = await import("../../services/api/dist/plan-materialization-boundary.js");

    const plannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };
    const acceptedObj = buildCognitiveObjective({ tenantId: TEN, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
    const { request } = toReasoningRequest(acceptedObj, { tenantId: TEN, readiness: "READY" });
    const { assembleReasoningInput } = await import("../../services/api/dist/reasoning-input.js");
    const inputRes = assembleReasoningInput({ reasoningRequest: request, cognitiveContext: ctxReady(TEN), objective: acceptedObj, tenantId: TEN });
    assert.equal(inputRes.status, "ADMITTED", JSON.stringify(inputRes.errors));

    const descriptors = svc.data.operator.discover({ tenantId: TEN }) ?? [];
    const toolIds = descriptors.map((d) => d.toolId).filter(Boolean);
    const profile = { profileId: "prof-f87-real", name: "F87 real", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: toolIds, allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: inputRes.input, objective: acceptedObj, principal: principal(TEN), traceId: `f87-real-${randomUUID()}`, profile });
    if (!(res.ok && res.proposal)) { t.skip("the real planner produced no admissible proposal this run (never faked as PASS)"); return; }
    const accepted = acceptPlanFromReasoning({ proposal: res.proposal, objective: acceptedObj, reasoningInput: inputRes.input, availableToolIds: new Set(toolIds), principal: principal(TEN) });
    if (!accepted.ok) { t.skip("the accepted-plan gate halted (never faked as PASS)"); return; }
    const mat = materializePlanFromAccepted({ plan: accepted.plan, capabilities: capabilityRefs(svc.data.operator, TEN), objective: acceptedObj, reasoningInput: inputRes.input, principal: principal(TEN) });
    if (!mat.ok) { t.skip("F82 materialization halted (never faked as PASS)"); return; }

    const authRes = authorizeExecutionCandidate(mat.candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, acceptedPlan: accepted.plan });
    assert.equal(authRes.ok, true, JSON.stringify(authRes.errors));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate: mat.candidate, acceptedPlan: accepted.plan, principal: principal(TEN), traceId: `f87-real-exec-${randomUUID()}` });
    if (!(runs.status === "SUCCEEDED" && runs.verification?.verified)) { t.skip("the real run did not verify this run (never faked as PASS)"); return; }
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f87-real-close-${randomUUID()}`, authorization: authRes.authorization, candidate: mat.candidate, acceptedPlan: accepted.plan });
    assert.equal(c.ok, true, JSON.stringify(c.errors));

    // F87 consumes the real closure (via F86) and proposes a continuation with ZERO further model / planner / execution movement.
    const before = await svc.agent.store.counts();
    const callsBefore = svc.runtime.gateway.calls;
    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f87-real-propose-${randomUUID()}`, intent: intent() });
    assert.equal(f87.ok, true, JSON.stringify(f87.errors));
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION");
    const after = await svc.agent.store.counts();
    assert.equal(after.executions, before.executions, "F87 adds ZERO executions to the real chain");
    assert.equal(after.runs, before.runs, "F87 adds ZERO run rows to the real chain");
    assert.equal(svc.runtime.gateway.calls, callsBefore, "F87 adds ZERO LLM/planner calls to the real chain");
  });
});
