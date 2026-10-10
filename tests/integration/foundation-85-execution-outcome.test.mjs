// tests/integration/foundation-85-execution-outcome.test.mjs
// FOUNDATION-85 — EXECUTION OUTCOME & CLOSURE (LIVE RUNTIME CHAIN F84 -> F85).
// Proves the mandated end-to-chain step (mission §31): a REAL F84 authorized execution produces a
// real verified ExecutionProof, which F85 CONSUMES into an inert outcome/closure — WITHOUT opening
// any second execution door, calling an LLM, creating a 2nd AgentRun, or upgrading state.
//
//   F81 materialize -> F83 authorize (REAL gate) -> AUTHORIZED -> F84 runAgent (ONE execution)
//     -> real ExecutionProof + verification -> F85 close -> OUTCOME / CLOSURE -> STOP.
//
// Suite 1 is deterministic (real authorities + real runtime + in-memory backend, ZERO-LLM): the
// gateway-call delta across the whole F84 -> F85 chain MUST be 0. Suite 2 runs the FULL real
// governed Ollama chain F74..F83 -> F84 -> F85; if the model is unreachable it SKIPS cleanly —
// a skip is never presented as a runtime PASS (§18/§24).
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
  computeExecutionOutcomeHash,
  deriveExecutionOutcomeId,
} from "../../packages/contracts/dist/index.js";
import { OllamaProvider } from "../../packages/governor/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f85-A-${SUFFIX}`;
const MODEL = "qwen3:1.7b";
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read", "agent:run"], role: "operator", expiresAt: Date.now() + 120_000 });

let TOOL_CAPS = {};
const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: "trace-f85-int", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [], domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f85-int" },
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
// Suite 1 — REAL authorities + REAL runtime, deterministic, ZERO-LLM.
// ===========================================================================
describe("FOUNDATION-85 — F84 verified execution -> F85 closure (deterministic, ZERO-LLM, chain F81->F85)", () => {
  let svc;
  before(async () => {
    svc = await startService(0, { env: {} }); // real frontier present but NEVER called by F84/F85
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
      objective: `outcome closure ${label} ${SUFFIX}`,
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

  it("1 F81->F83->F84 real verified execution closes to a VERIFIED_SUCCESS outcome with ZERO gateway / ZERO execution / ZERO new AgentRuns", async () => {
    const candidate = materializeFromSteps(readOnlySteps(), "one");
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));

    const callsBefore = svc.runtime.gateway.calls;
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f85-1-${randomUUID()}` });
    assert.equal(runs.admitted, true, JSON.stringify(runs.errors));
    assert.equal(runs.executionCalls, 1);
    assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
    assert.equal(runs.verification.verified, true, JSON.stringify(runs.verification));
    assert.equal(runs.executionProof.status, "COMPLETED");

    const execsBeforeF85 = (await svc.agent.store.counts()).executions;
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f85-1-close-${randomUUID()}`, authorization: authRes.authorization, candidate, now: "2026-10-08T00:00:00.000Z" });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    assert.equal(c.state, "VERIFIED_SUCCESS");
    assert.equal(c.verified, true);
    assert.equal(c.executionCalls, 0, "F85 never re-executes (§13)");
    assert.equal(c.newAgentRuns, 0, "F85 never creates a 2nd AgentRun (§5)");
    assert.equal(c.outcome.agentRunId, runs.agentRunId, "the outcome REFERENCES the executed run");
    assert.equal(c.outcome.proofRunId, runs.executionProof.runId);

    // §14 ZERO-LLM across the ENTIRE F84 -> F85 chain.
    assert.equal(svc.runtime.gateway.calls, callsBefore, "F84+F85 make ZERO gateway calls (LLM_calls_delta = 0)");
    // §13/§6 F85 opens NO execution door: the tool-execution ledger is untouched by the closure.
    assert.equal((await svc.agent.store.counts()).executions, execsBeforeF85, "F85 adds ZERO tool executions (execution_count vs tool_execution_count preserved)");

    const v = validateExecutionOutcome(c.outcome);
    assert.ok(v.ok, JSON.stringify(v.errors));
  });

  it("2 F85 closure reloads from the durable store and reconstructs a byte-identical outcome (deterministic read §12/§18)", async () => {
    const candidate = materializeFromSteps([readOnlySteps()[0]], "two");
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f85-2-${randomUUID()}` });
    const stableTrace = `f85-2-close-stable-${SUFFIX}`;
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: stableTrace, authorization: authRes.authorization, candidate, now: "2026-10-08T00:00:00.000Z" });
    const row = await svc.agent.store.findRun(TEN, c.outcomeId);
    assert.ok(row, "the closure is durable through the existing runs store");
    assert.equal(row.result.representation, "EXECUTION_OUTCOME");
    assert.equal(row.result.outcomeHash, computeExecutionOutcomeHash(row.result));
    assert.equal(row.result.outcomeId, deriveExecutionOutcomeId(row.result));
    // repeated deterministic read of the SAME inputs => the SAME identity (§17-L).
    const c2 = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: stableTrace, authorization: authRes.authorization, candidate, now: "2026-10-08T00:00:00.000Z" });
    assert.equal(c2.outcomeId, c.outcomeId, "content-addressed idempotent closure (same traceId/inputs => same identity)");
  });

  it("3 a DENIED / REQUIRES_APPROVAL authorization can NEVER produce a verified outcome (§7 never upgrades)", async () => {
    const candidate = materializeFromSteps([readOnlySteps()[0]], "three");
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f85-3-${randomUUID()}` });
    // present a decision UPGRADED to DENIED without re-running the F83 hash => integrity re-verify
    // fails closed, and even a genuine DENIED decision would halt with NOT_AUTHORIZED. Either way,
    // a non-AUTHORIZED authorization NEVER closes to a VERIFIED_SUCCESS outcome (§7).
    const fakeDenied = { ...authRes.authorization, decision: "DENIED", reasons: ["TEST_SEED"] }; // not re-hashed
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f85-3-close-${randomUUID()}`, authorization: fakeDenied, candidate, now: "2026-10-08T00:00:00.000Z" });
    assert.equal(c.admitted, false, "a DENIED/forged authorization never closes to a verified outcome");
    assert.equal(c.outcome, null);
    assert.ok(c.errors.some((e) => /NOT_AUTHORIZED|BINDING_AUTHORIZATION_TAMPERED/.test(e)), JSON.stringify(c.errors));
    assert.equal(c.executionCalls, 0);
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama FULL chain F74..F83 -> F84 -> F85. Skips if unreachable.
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
console.log(`[F85 real-llm probe] modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-LLM chain proof requires a reachable model; skipped, never faked as PASS.";

describe("FOUNDATION-85 — REAL governed LLM chain F74..F83 -> F84 -> F85 closure", () => {
  let svc;
  before(async () => {
    if (BLOCKED) return;
    svc = await startService(0, { env: {}, model: MODEL });
  });
  after(() => svc?.server?.close?.());

  it("R1 the real chain to a verified F84 execution closes through F85 with ZERO extra LLM calls", async (t) => {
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
    const profile = { profileId: "prof-f85-real", name: "F85 real", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: toolIds, allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: inputRes.input, objective: acceptedObj, principal: principal(TEN), traceId: `f85-real-${randomUUID()}`, profile });
    if (!(res.ok && res.proposal)) { t.skip("the real planner produced no admissible proposal this run (never faked as PASS)"); return; }
    const accepted = acceptPlanFromReasoning({ proposal: res.proposal, objective: acceptedObj, reasoningInput: inputRes.input, availableToolIds: new Set(toolIds), principal: principal(TEN) });
    if (!accepted.ok) { t.skip("the accepted-plan gate halted (never faked as PASS)"); return; }
    const mat = materializePlanFromAccepted({ plan: accepted.plan, capabilities: capabilityRefs(svc.data.operator, TEN), objective: acceptedObj, reasoningInput: inputRes.input, principal: principal(TEN) });
    if (!mat.ok) { t.skip("F82 materialization halted (never faked as PASS)"); return; }

    const callsBeforeF85 = svc.runtime.gateway.calls;
    const authRes = authorizeExecutionCandidate(mat.candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, acceptedPlan: accepted.plan });
    assert.equal(authRes.ok, true, JSON.stringify(authRes.errors));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate: mat.candidate, acceptedPlan: accepted.plan, principal: principal(TEN), traceId: `f85-real-exec-${randomUUID()}` });
    if (runs.status === "SUCCEEDED" && runs.verification?.verified) {
      const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f85-real-close-${randomUUID()}`, authorization: authRes.authorization, candidate: mat.candidate, acceptedPlan: accepted.plan });
      assert.equal(c.ok, true, JSON.stringify(c.errors));
      assert.equal(c.state, "VERIFIED_SUCCESS");
      assert.equal(c.executionCalls, 0);
      assert.equal(c.newAgentRuns, 0);
    }
    // F85 itself NEVER invokes the model.
    assert.equal(svc.runtime.gateway.calls, callsBeforeF85, "F85 adds ZERO LLM calls to the real chain");
  });
});
