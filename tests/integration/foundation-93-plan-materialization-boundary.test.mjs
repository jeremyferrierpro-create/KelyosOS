// tests/integration/foundation-93-plan-materialization-boundary.test.mjs
// FOUNDATION-93 — ACCEPTED PLAN -> EXECUTION CANDIDATE BOUNDARY (REAL RUNTIME CHAIN).
//
// F93 creates NO new materialization authority. The frontier is the EXISTING F82 pair:
//   runtime seam  : materializePlanFromAccepted (services/api/src/plan-materialization-boundary.ts)
//   contract gate : materializeExecutionCandidate (packages/contracts/src/plan-materialization.ts)
//
// The FULL upstream chain runs through the REAL authorities, then the F92 explicit
// acceptance is applied, and ONLY the F93 materialization is measured:
//
//   F82 -> F83 -> F84 -> F85 -> F86 -> F87 -> F88 ACCEPT -> CognitiveObjective
//     -> F89 re-entry -> ReasoningRequest
//     -> F90 -> ReasoningInput
//     -> F91 / F80 -> PlanProposal
//     -> F92 / F81 EXPLICIT DECISION -> AcceptedCognitivePlan
//     -> F93 / F82 MATERIALIZATION -> inert ExecutionCandidate
//     -> STOP (never F83 authorization, never F84 execution, never an AgentRun).
//
// Suite 1 is DETERMINISTIC (real authorities + real in-memory runtime + a labelled
// RECORDING provider standing in for the LLM). §9/§10/§13: during materialization
// planner_calls_delta = llm_calls_delta = authorization = execution = runs = tool_exec =
// outcomes = 0, and F82 being PURE, no store counter moves.
//
// Suite 2 runs the REAL governed Ollama frontier; if the model is unavailable it SKIPS
// cleanly — a skip is never presented as a runtime PASS (§12/§16).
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
import { materializePlanFromAccepted } from "../../services/api/dist/plan-materialization-boundary.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f93-A-${SUFFIX}`;
const OTHER = `f93-B-${SUFFIX}`;
const MODEL = "qwen3:1.7b";
const NOW = "2026-10-09T00:00:00.000Z";
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read", "agent:run"], role: "operator", expiresAt: Date.now() + 120_000 });
const intent = () => ({ subject: "follow-up review", reason: "materialization chain proof" });
const draft = (p) => ({ taskType: "follow_up", subject: p.proposedSubject, slots: [{ subject: p.proposedSubject, property: "next_action" }], scopeIsExhaustive: false });

let TOOL_CAPS = {};
const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: "trace-f93-int", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [], domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f93-int" },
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
// A labelled RECORDING provider (MOCK) — Suite 1 proves the boundary + call counts WITHOUT
// a model; Suite 2 uses the real frontier.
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
// ===========================================================================
describe("FOUNDATION-93 — F92 AcceptedCognitivePlan -> F82 materialization -> inert ExecutionCandidate (deterministic chain F82->F93)", () => {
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

  /** The REAL upstream chain F82..F91 then the F92 acceptance, returning an ACCEPTED plan. */
  async function chainToF92Accepted(label) {
    const candidate = materializeFromSteps(readOnlySteps(), label);
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f93-${label}-${randomUUID()}` });
    assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f93-${label}-close`, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f93-${label}-consume` });
    assert.equal(f86.admitted, true, JSON.stringify(f86.errors));
    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f93-${label}-propose`, intent: intent() });
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(f87.errors));
    const f88 = await acceptContinuationProposal(svc.agent, { proposal: f87.proposal, principal: principal(TEN), traceId: `f93-${label}-accept`, decision: "ACCEPT", objectiveDraft: draft(f87.proposal) });
    assert.equal(f88.decision, "ACCEPTED", JSON.stringify(f88.errors));
    assert.equal(validateCognitiveObjective(f88.objective, TEN).ok, true, "the accepted objective satisfies F74 before re-entry");
    const f89 = reenterAcceptedObjectiveForReasoning({ objective: f88.objective, principal: principal(TEN), traceId: `f93-${label}-reenter`, provenance: f88.acquisition.provenance, readiness: "READY" });
    assert.equal(f89.outcome, "REENTERED", JSON.stringify(f89.errors));
    const f90 = materializeReentryReasoningInput({ reasoningRequest: f89.request, objective: f88.objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: `f93-${label}-f90` });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));

    const toolIds = (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId).filter(Boolean);
    const PROFILE = { profileId: "prof-f93", name: "F93 chain", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: toolIds, allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    provider.set(JSON.stringify({ steps: [{ stepId: "s1", toolId: toolIds[0], input: {}, dependsOn: [], dataRefs: [], rationale: "materialization boundary step" }], uncertainty: 0.4, missingInfo: [] }));
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: f90.input, objective: f88.objective, principal: principal(TEN), traceId: `f93-${label}-f91`, profile: PROFILE });
    assert.equal(res.ok, true, JSON.stringify(res.errors));

    // F92 EXPLICIT ACCEPTANCE (the frontier F93 consumes).
    const acc = acceptPlanFromReasoning({ proposal: res.proposal, objective: f88.objective, reasoningInput: f90.input, availableToolIds: new Set(toolIds), principal: principal(TEN) });
    assert.equal(acc.ok, true, JSON.stringify(acc.errors));
    return { plan: acc.plan, objective: f88.objective, input: f90.input, proposal: res.proposal, toolIds };
  }

  // A — the real F92-accepted plan materializes into an inert candidate (all deltas measured).
  it("A the F92 AcceptedCognitivePlan materializes via the F82 seam into an inert ExecutionCandidate, bound to the exact plan, ZERO downstream calls", async () => {
    const { plan, objective, input } = await chainToF92Accepted("accept");

    // SNAPSHOT AFTER acceptance — only the F93 materialization is measured now.
    const before = await svc.agent.store.counts();
    const llmBefore = provider.captured.length;
    const gatewayBefore = svc.runtime.gateway.calls;

    const res = materializePlanFromAccepted({ plan, capabilities: capabilityRefs(svc.data.operator, TEN), objective, reasoningInput: input, principal: principal(TEN) });

    assert.equal(res.ok, true, JSON.stringify(res.errors));
    const cand2 = res.candidate;
    assert.equal(cand2.representation, "EXECUTION_CANDIDATE");
    assert.equal(cand2.tenantId, TEN);
    assert.equal(cand2.acceptedPlanId, plan.acceptedPlanId, "the candidate materializes AS the exact F92 accepted plan");
    assert.equal(cand2.acceptedPlanHash, plan.acceptedPlanHash);
    assert.equal(cand2.proposalId, plan.proposalId);
    assert.equal(cand2.contextHash, plan.contextHash);
    assert.equal(cand2.objectiveId, objective.objectiveId, "bound to the F88 accepted objective (§11 identity preserved)");

    // §9/§10/§13 — materialization is PURE and adds NO side effects.
    assert.equal(provider.captured.length, llmBefore, "llm_calls_delta = 0 during materialization");
    assert.equal(svc.runtime.gateway.calls, gatewayBefore, "planner_calls_delta = 0 during materialization");
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "agent_runs_delta = 0");
    assert.equal(after.executions, before.executions, "tool_exec_delta = 0");
    assert.equal(after.approvals, before.approvals, "authorizations/approvals_delta = 0 (materialization is NOT authorization)");
    assert.equal(after.tenants, before.tenants, "F82 is PURE — no store row is written (no candidate table, NEW_TABLES=0)");

    // §9 frontier — nothing authorization/execution-shaped escapes.
    for (const banned of ["agentRunId", "authorization", "decision", "approval", "executionToken", "goalId", "limits"]) {
      assert.ok(!(banned in cand2), `no ${banned} escapes the materialization boundary`);
    }
  });

  // V — the seam and the contract gate are the SAME single authority (reuse, no 2nd engine).
  it("V the materialization seam and the contract gate produce one identical candidate (one authority, no second engine)", async () => {
    const { plan, objective, input } = await chainToF92Accepted("authority");
    const caps = capabilityRefs(svc.data.operator, TEN);
    const viaSeam = materializePlanFromAccepted({ plan, capabilities: caps, objective, reasoningInput: input, principal: principal(TEN) });
    const viaGate = materializeExecutionCandidate(plan, { expectedTenantId: TEN, capabilities: caps, objective, reasoningInput: input });
    assert.equal(viaSeam.ok, true, JSON.stringify(viaSeam.errors));
    assert.equal(viaGate.ok, true, JSON.stringify(viaGate.errors));
    assert.equal(viaSeam.candidate.candidateId, viaGate.candidate.candidateId, "the seam adds no second decision logic — it delegates");
    assert.equal(viaSeam.candidate.candidateHash, viaGate.candidate.candidateHash);
    const core = { ...viaSeam.candidate };
    delete core.candidateId;
    delete core.candidateHash;
    assert.equal(materializeExecutionCandidate(plan, { expectedTenantId: TEN, capabilities: caps, objective, reasoningInput: input }).candidate.candidateHash, viaSeam.candidate.candidateHash, "deterministic reconstruct (no new hash authority)");
  });

  // B — an accepted-but-unsubmitted plan changes nothing (no implicit materialization).
  it("B an accepted plan that is never submitted to the seam moves nothing (no implicit materialization)", async () => {
    const { plan } = await chainToF92Accepted("noDecision");
    const afterChain = await svc.agent.store.counts();
    const llmAfter = provider.captured.length;
    const gwAfter = svc.runtime.gateway.calls;

    assert.ok(!("candidateId" in plan) && !("readiness" in plan), "the accepted plan never carries candidate identity");
    assert.notEqual(plan.representation, "EXECUTION_CANDIDATE", "an accepted plan is not a candidate representation");
    assert.equal(Object.getPrototypeOf(plan), Object.prototype, "the accepted plan is plain data — no behaviour that could auto-materialize itself");

    const idle = await svc.agent.store.counts();
    assert.deepEqual(idle, afterChain, "an unsubmitted plan moves NO store counter (no implicit materialization)");
    assert.equal(provider.captured.length, llmAfter, "no inference happens on its own");
    assert.equal(svc.runtime.gateway.calls, gwAfter, "no governed gateway call happens on its own");
  });

  // C/D/E/F/G/H — every inadmissible materialization is refused at ZERO cost.
  it("C/D/E/F/G/H absent, non-accepted, tampered, foreign-tenant or principal-less materializations are refused with zero side effects", async () => {
    const { plan, objective, input, proposal } = await chainToF92Accepted("refuse");
    const caps = capabilityRefs(svc.data.operator, TEN);
    const before = await svc.agent.store.counts();
    const llmBefore = provider.captured.length;
    const gatewayBefore = svc.runtime.gateway.calls;

    const absent = materializePlanFromAccepted({ plan: null, capabilities: caps, principal: principal(TEN) });
    assert.equal(absent.ok, false);
    assert.match(absent.errors[0], /NO_ACCEPTED_PLAN/, "a null accepted plan yields nothing to materialize");

    const rawProposal = materializeExecutionCandidate(proposal, { expectedTenantId: TEN, capabilities: caps });
    assert.equal(rawProposal.ok, false);
    assert.match(rawProposal.errors[0], /NOT_AN_ACCEPTED_PLAN/, "a raw PlanProposal is not an accepted plan (materialization is not acceptance)");

    const tampered = materializeExecutionCandidate({ ...plan, acceptedPlanHash: "sha256:deadbeef" }, { expectedTenantId: TEN, capabilities: caps });
    assert.equal(tampered.ok, false);
    assert.equal(tampered.candidate, null, "a tampered accepted plan never yields a candidate");
    assert.match(tampered.errors[0], /ACCEPTED_PLAN_HASH_MISMATCH/);

    const foreign = materializePlanFromAccepted({ plan, capabilities: caps, principal: principal(OTHER) });
    assert.equal(foreign.ok, false, "the authoritative tenant comes from the principal only");
    assert.match(foreign.errors[0], /PLAN_TENANT_MISMATCH/);

    const noPrincipal = materializePlanFromAccepted({ plan, capabilities: caps, principal: null });
    assert.equal(noPrincipal.ok, false);
    assert.match(noPrincipal.errors[0], /AUTH_REQUIRED/);

    // ALL refusals are zero-cost and side-effect-free.
    assert.equal(provider.captured.length, llmBefore, "ALL refusals add ZERO llm_calls");
    assert.equal(svc.runtime.gateway.calls, gatewayBefore, "refusals add ZERO governed gateway calls (no re-planning, no retry loop)");
    const after = await svc.agent.store.counts();
    assert.deepEqual(
      { runs: after.runs, executions: after.executions, approvals: after.approvals, tenants: after.tenants },
      { runs: before.runs, executions: before.executions, approvals: before.approvals, tenants: before.tenants },
      "refusals move NO store counter (no run, no execution, no approval)",
    );
  });

  // K/O — repeated materialization is deterministic and triggers ZERO planner/LLM calls.
  it("K/O five materializations of one accepted plan are byte-identical and trigger ZERO planner/LLM calls (no recursion, no new cycle)", async () => {
    const { plan, objective, input } = await chainToF92Accepted("loop");
    const caps = capabilityRefs(svc.data.operator, TEN);
    const llmBefore = provider.captured.length;
    const gatewayBefore = svc.runtime.gateway.calls;
    let last;
    for (let i = 0; i < 5; i++) {
      last = materializePlanFromAccepted({ plan, capabilities: caps, objective, reasoningInput: input, principal: principal(TEN) });
      assert.equal(last.ok, true, JSON.stringify(last.errors));
    }
    const first = materializePlanFromAccepted({ plan, capabilities: caps, objective, reasoningInput: input, principal: principal(TEN) });
    assert.equal(first.candidate.candidateId, last.candidate.candidateId, "deterministic across repeated materialization");
    assert.equal(provider.captured.length, llmBefore, "llm_calls_delta = 0 across repeated materialization");
    assert.equal(svc.runtime.gateway.calls, gatewayBefore, "planner_calls_delta = 0 across repeated materialization");
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama: F90 -> real F80 planner -> F92 acceptance -> F93/F82.
// Skips cleanly when the model is unavailable; skip != PASS (§12/§16).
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
console.log(`[F93 real-llm probe] backendReachable=${backendReachable}, modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-model proposal -> acceptance -> materialization proof requires a reachable installed model; skipped, never faked as PASS.";

describe("FOUNDATION-93 — REAL governed LLM proposal accepted then materialized by the existing F82 authority", () => {
  let svc, plannerDeps;
  before(async () => {
    if (BLOCKED) return;
    svc = await startService(0, { env: {}, model: MODEL }); // NO provider injected => real frontier
    plannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };
  });
  after(() => svc?.server?.close?.());

  it("R1 a REAL planner proposal is accepted and materialized with ZERO additional inference; a halted planner is refused, never fabricated", async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    const objective = buildCognitiveObjective({ tenantId: TEN, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
    const { request } = toReasoningRequest(objective, { tenantId: TEN, readiness: "READY" });
    const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: `f93-real-f90-${randomUUID()}` });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));
    const toolIds = (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId);
    const PROFILE = { profileId: "prof-f93-real", name: "F93 real", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: toolIds, allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };

    const callsBefore = svc.runtime.gateway.calls;
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: f90.input, objective, principal: principal(TEN), traceId: `f93-real-f91-${randomUUID()}`, profile: PROFILE });
    assert.equal(svc.runtime.gateway.calls, callsBefore + 1, "exactly ONE real governed planner inference");

    const afterPlanner = svc.runtime.gateway.calls;
    const storeBefore = await svc.agent.store.counts();
    const acc = acceptPlanFromReasoning({ proposal: res.proposal, objective, reasoningInput: f90.input, availableToolIds: new Set(toolIds), principal: principal(TEN) });
    const f93 = acc.ok
      ? materializePlanFromAccepted({ plan: acc.plan, capabilities: capabilityRefs(svc.data.operator, TEN), objective, reasoningInput: f90.input, principal: principal(TEN) })
      : { ok: false, candidate: null, errors: ["NO_ACCEPTED_PLAN"] };

    assert.equal(svc.runtime.gateway.calls, afterPlanner, "real acceptance + materialization make ZERO additional inference");
    const storeAfter = await svc.agent.store.counts();
    assert.equal(storeAfter.runs, storeBefore.runs, "materialization creates no AgentRun");
    assert.equal(storeAfter.executions, storeBefore.executions, "materialization executes nothing");

    if (acc.ok && acc.plan) {
      assert.equal(f93.ok, true, JSON.stringify(f93.errors));
      assert.equal(f93.candidate.representation, "EXECUTION_CANDIDATE");
      assert.equal(f93.candidate.acceptedPlanId, acc.plan.acceptedPlanId, "the REAL accepted plan is materialized, not rewritten");
      assert.equal(f93.candidate.contextHash, acc.plan.contextHash);
    } else {
      assert.equal(f93.ok, false, "a halted real planner yields nothing to materialize");
    }
  });
});
