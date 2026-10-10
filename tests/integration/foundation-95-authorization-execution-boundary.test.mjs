// tests/integration/foundation-95-authorization-execution-boundary.test.mjs
// FOUNDATION-95 — EXECUTION AUTHORIZATION -> F84 AUTHORIZED EXECUTION (REAL RUNTIME CHAIN).
//
// F95 creates NO new execution authority. It proves the frontier is the EXISTING F84
// compositor (executeAuthorizedExecution) fed by the EXISTING F83 seam (authorizeCandidate),
// over a candidate genuinely materialized through the FULL real seam chain:
//
//   F88 ACCEPT -> F89 -> F90 -> F91(recording provider) -> F92/F81 AcceptedCognitivePlan
//     -> F93/F82 ExecutionCandidate -> F95/F83 authorization (REAL seam) -> F84 -> real run -> STOP
//
// §9 SIDE-EFFECT DISTINCTION measured with REAL observables (svc.agent.store.counts +
// provider.captured + svc.runtime.gateway.calls):
//   * an AUTHORIZED execution legitimately MOVES runs / executions / events;
//   * a DENIED / REQUIRES_APPROVAL / tampered / foreign-tenant refusal moves NOTHING;
//   * F84 itself makes ZERO planner/LLM calls and opens NO second authorization / continuation.
//
// Suite 1 is DETERMINISTIC (real authorities + real in-memory governed runtime + a labelled
// RECORDING provider standing ONLY for the upstream F91 proposal — the F83 decision and the
// F84 execution are real and model-free). Suite 2 runs the real Ollama frontier; when the
// model is unavailable it SKIPS cleanly — a skip is never presented as a runtime PASS.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  toReasoningRequest,
  buildCognitiveContext,
  buildResolutionFromCandidates,
  deriveCandidateId,
  authorizeExecutionCandidate,
  materializeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
  validateCognitiveObjective,
  buildCognitiveObjective,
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
import { authorizeCandidate } from "../../services/api/dist/execution-authorization-boundary.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f95-A-${SUFFIX}`;
const OTHER = `f95-B-${SUFFIX}`;
const MODEL = "qwen3:1.7b";
const NOW = "2026-10-09T00:00:00.000Z";
const POLICY = { maxRiskClass: "L3", requireApprovalAboveRisk: null };
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read", "agent:run"], role: "operator", expiresAt: Date.now() + 120_000 });
const intent = () => ({ subject: "follow-up review", reason: "authorized execution chain proof" });
const draft = (p) => ({ taskType: "follow_up", subject: p.proposedSubject, slots: [{ subject: p.proposedSubject, property: "next_action" }], scopeIsExhaustive: false });

let TOOL_CAPS = {};
const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: "trace-f95-int", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [], domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f95-int" },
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
// Suite 1 — REAL seam chain + REAL F84 execution, deterministic, ZERO-LLM.
// ===========================================================================
describe("FOUNDATION-95 — F83 authorization (seam) -> F84 authorized execution -> STOP (deterministic seam chain)", () => {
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

  function seedMaterialize(label) {
    const accepted = {
      acceptedPlanId: "", version: "f81.1", tenantId: TEN, proposalId: `prop_${SUFFIX}`, proposalHash: `proph_${SUFFIX}`,
      contextHash: `ctx_${label}`, objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
      objective: `reasoning input ${label} ${SUFFIX}`,
      steps: [
        { stepId: "s_clock", stepType: "COGNITIVE_PLAN_STEP", requiredTool: "clock.now", requiredCapabilities: TOOL_CAPS["clock.now"], inputs: {}, dependencies: [], dataRefs: [], riskClass: "L0", mutationPotential: "READ_ONLY", materializationStatus: "READY" },
        { stepId: "s_health", stepType: "COGNITIVE_PLAN_STEP", requiredTool: "system.health", requiredCapabilities: TOOL_CAPS["system.health"], inputs: {}, dependencies: [], dataRefs: [], riskClass: "L0", mutationPotential: "READ_ONLY", materializationStatus: "READY" },
      ].map((s) => ({ stepId: s.stepId, toolId: s.requiredTool, input: s.inputs, dependsOn: s.dependencies, dataRefs: s.dataRefs, rationale: "seed" })),
      uncertainty: null, missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null }, representation: "ACCEPTED_PLAN", acceptedPlanHash: "",
    };
    accepted.acceptedPlanHash = computeAcceptedPlanHash(accepted);
    accepted.acceptedPlanId = deriveAcceptedPlanId(accepted);
    const mat = materializeExecutionCandidate(accepted, { expectedTenantId: TEN, capabilities: capabilityRefs(svc.data.operator, TEN) });
    assert.equal(mat.ok, true, JSON.stringify(mat.errors));
    return mat.candidate;
  }

  /** The FULL real seam chain F82..F92, then the F93/F82 materialization of a read-only
   *  clock.now step — an F82 candidate that the F83 seam authorizes to a genuine AUTHORIZED. */
  async function chainToReadOnlyCandidate(label) {
    const candidate = seedMaterialize(label);
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f95-${label}-${randomUUID()}`, now: NOW });
    assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f95-${label}-close`, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f95-${label}-consume` });
    assert.equal(f86.admitted, true, JSON.stringify(f86.errors));
    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f95-${label}-propose`, intent: intent() });
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(f87.errors));
    const f88 = await acceptContinuationProposal(svc.agent, { proposal: f87.proposal, principal: principal(TEN), traceId: `f95-${label}-accept`, decision: "ACCEPT", objectiveDraft: draft(f87.proposal) });
    assert.equal(f88.decision, "ACCEPTED", JSON.stringify(f88.errors));
    assert.equal(validateCognitiveObjective(f88.objective, TEN).ok, true, "the accepted objective satisfies F74 before re-entry");
    const f89 = reenterAcceptedObjectiveForReasoning({ objective: f88.objective, principal: principal(TEN), traceId: `f95-${label}-reenter`, provenance: f88.acquisition.provenance, readiness: "READY" });
    assert.equal(f89.outcome, "REENTERED", JSON.stringify(f89.errors));
    const f90 = materializeReentryReasoningInput({ reasoningRequest: f89.request, objective: f88.objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: `f95-${label}-f90` });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));

    const toolIds = (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId).filter(Boolean);
    const PROFILE = { profileId: "prof-f95", name: "F95 chain", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: toolIds, allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    // LABELLED RECORDING PROVIDER proposes a single read-only clock.now step (upstream only).
    provider.set(JSON.stringify({ steps: [{ stepId: "s1", toolId: "clock.now", input: {}, dependsOn: [], dataRefs: [], rationale: "authorized execution step" }], uncertainty: 0.4, missingInfo: [] }));
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: f90.input, objective: f88.objective, principal: principal(TEN), traceId: `f95-${label}-f91`, profile: PROFILE });
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    const acc = acceptPlanFromReasoning({ proposal: res.proposal, objective: f88.objective, reasoningInput: f90.input, availableToolIds: new Set(toolIds), principal: principal(TEN) });
    assert.equal(acc.ok, true, JSON.stringify(acc.errors));
    const mat = materializePlanFromAccepted({ plan: acc.plan, capabilities: capabilityRefs(svc.data.operator, TEN), objective: f88.objective, reasoningInput: f90.input, principal: principal(TEN) });
    assert.equal(mat.ok, true, JSON.stringify(mat.errors));
    return { plan: acc.plan, candidate: mat.candidate, objective: f88.objective, input: f90.input };
  }

  // A/B/M/N/O/P — the seam AUTHORIZED decision executes exactly once, moves the real counters,
  //   makes ZERO LLM in F84, and STOPs (no continuation / second authorization).
  it("A/B a real seam AUTHORIZED authorization executes EXACTLY once through F84 with a real verified ExecutionProof", async () => {
    const { plan, candidate, objective } = await chainToReadOnlyCandidate("authorized");
    const before = await svc.agent.store.counts();
    const llmBefore = provider.captured.length;
    const gatewayBefore = svc.runtime.gateway.calls;

    const auth = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: principal(TEN) });
    assert.equal(auth.ok, true, JSON.stringify(auth.errors));
    assert.equal(auth.authorization.decision, "AUTHORIZED");
    assert.equal(auth.authorization.candidateId, candidate.candidateId, "the authorization is bound to the real seam candidate");

    const r = await executeAuthorizedExecution(svc.agent, { authorization: auth.authorization, candidate, acceptedPlan: plan, principal: principal(TEN), traceId: `f95-exec-${randomUUID()}`, now: NOW });
    assert.equal(r.admitted, true, JSON.stringify(r.errors));
    assert.equal(r.executionCalls, 1, "one authorization => one F84 execution");
    assert.equal(r.authorizationId, auth.authorization.authorizationId);
    assert.equal(r.status, "SUCCEEDED", JSON.stringify(r.run && r.run.error));
    assert.equal(r.run.steps.length, candidate.steps.length, "the run executes exactly the contracted steps");
    assert.equal(r.verification.verified, true, "the EXISTING verification, never fabricated");
    assert.equal(r.executionProof.status, "COMPLETED");
    assert.equal(r.executionProof.tenantId, TEN);
    assert.equal(r.run.provenance.noLlmUsed, true);

    // N — F84 itself adds ZERO planner/LLM calls.
    assert.equal(svc.runtime.gateway.calls, gatewayBefore, "F84 gateway_calls_delta = 0 (N)");
    assert.equal(provider.captured.length, llmBefore, "provider_calls_delta = 0 during F84 (N)");
    // O — a valid governed execution MOVES runs/executions/events (never fabricated).
    const after = await svc.agent.store.counts();
    assert.ok(after.runs >= before.runs + 1, "the AgentRun persisted (§9 — an authorized execution is not zero-effect)");
    assert.ok(after.executions > before.executions, "tool executions recorded");
    assert.ok(after.events > before.events, "execution events recorded");
    assert.equal(after.approvals, before.approvals, "the read-only authorized path manufactures no approval");
    // P — STOP: the F84 result carries no continuation/second-authorization/outcome field.
    for (const banned of ["continuation", "nextAuthorization", "outcome", "requiresApproval"]) assert.ok(!(banned in r), `no ${banned} field escapes F84 (STOP §6.5)`);
  });

  // C/D — a DENIED (NOT_READY) or REQUIRES_APPROVAL seam decision never moves any counter.
  it("C/D a real seam DENIED or REQUIRES_APPROVAL never reaches F84 execution — all deltas zero", async () => {
    const { plan, candidate, objective, input } = await chainToReadOnlyCandidate("refusal");

    // DENIED: the SAME plan materialized WITHOUT capability refs -> NOT_READY -> DENIED.
    const nrMat = materializePlanFromAccepted({ plan, capabilities: [], objective, reasoningInput: input, principal: principal(TEN) });
    assert.equal(nrMat.ok, true, JSON.stringify(nrMat.errors));
    const denied = authorizeCandidate({ candidate: nrMat.candidate, policy: POLICY, acceptedPlan: plan, principal: principal(TEN) });
    assert.equal(denied.authorization.decision, "DENIED", JSON.stringify(denied.authorization.reasons));
    const before = await svc.agent.store.counts();
    const rd = await executeAuthorizedExecution(svc.agent, { authorization: denied.authorization, candidate: nrMat.candidate, acceptedPlan: plan, principal: principal(TEN), traceId: `f95-denied-${randomUUID()}`, now: NOW });
    assert.equal(rd.executionCalls, 0);
    assert.ok(rd.errors.some((e) => /NOT_AUTHORIZED/.test(e)), JSON.stringify(rd.errors));

    // REQUIRES_APPROVAL: re-materialize with a mutation-bearing ref on the step tool.
    const toolId = candidate.steps[0].requiredTool;
    const mutCaps = capabilityRefs(svc.data.operator, TEN).map((c) => (c.toolId === toolId ? { ...c, requiresApproval: true, capabilities: [...c.capabilities, "write"] } : c));
    const mutMat = materializePlanFromAccepted({ plan, capabilities: mutCaps, objective, reasoningInput: input, principal: principal(TEN) });
    assert.equal(mutMat.ok, true, JSON.stringify(mutMat.errors));
    const needs = authorizeCandidate({ candidate: mutMat.candidate, policy: POLICY, acceptedPlan: plan, principal: principal(TEN) });
    assert.equal(needs.authorization.decision, "REQUIRES_APPROVAL", JSON.stringify(needs.authorization.reasons));
    const ra = await executeAuthorizedExecution(svc.agent, { authorization: needs.authorization, candidate: mutMat.candidate, acceptedPlan: plan, principal: principal(TEN), traceId: `f95-approval-${randomUUID()}`, now: NOW });
    assert.equal(ra.executionCalls, 0);
    assert.notEqual(needs.authorization.decision, "AUTHORIZED", "REQUIRES_APPROVAL != AUTHORIZED (§6.3)");

    const after = await svc.agent.store.counts();
    assert.deepEqual(after, before, "a DENIED / REQUIRES_APPROVAL refusal moves NO counter (§9)");
  });

  // G/H/I — tampered / foreign-tenant / cross-candidate refusals at F84, zero movement.
  it("G/H/I a tampered candidate, a foreign principal, or a non-binding authorization is refused at F84 with zero counter movement", async () => {
    // build BOTH chains BEFORE snapshotting — each chain runs a legitimate seed execution.
    const { plan, candidate } = await chainToReadOnlyCandidate("security");
    const { candidate: c2 } = await chainToReadOnlyCandidate("security2");
    const auth = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: principal(TEN) });
    assert.equal(auth.authorization.decision, "AUTHORIZED");
    const before = await svc.agent.store.counts();

    const foreign = await executeAuthorizedExecution(svc.agent, { authorization: auth.authorization, candidate, acceptedPlan: plan, principal: principal(OTHER), traceId: `f95-i-${randomUUID()}`, now: NOW });
    assert.equal(foreign.executionCalls, 0);
    assert.ok(foreign.errors.some((e) => /TENANT_MISMATCH/.test(e)), JSON.stringify(foreign.errors));

    const tampered = await executeAuthorizedExecution(svc.agent, { authorization: auth.authorization, candidate: { ...candidate, candidateHash: "sha256:bad" }, principal: principal(TEN), traceId: `f95-g-${randomUUID()}`, now: NOW });
    assert.equal(tampered.executionCalls, 0);
    assert.ok(tampered.errors.some((e) => /CANDIDATE_INTEGRITY_MISMATCH/.test(e)), JSON.stringify(tampered.errors));

    const swap = await executeAuthorizedExecution(svc.agent, { authorization: auth.authorization, candidate: c2, acceptedPlan: plan, principal: principal(TEN), traceId: `f95-h-${randomUUID()}`, now: NOW });
    assert.equal(swap.executionCalls, 0);
    assert.ok(swap.errors.some((e) => /AUTHORIZATION_CANDIDATE_BINDING_MISMATCH/.test(e)), JSON.stringify(swap.errors));

    const after = await svc.agent.store.counts();
    assert.deepEqual(after, before, "every security refusal costs ZERO store movement");
  });

  // J — idempotence: the same seam authorization replays the SAME run (no invented expiry).
  it("J re-running the same seam authorization replays the SAME AgentRun (no second execution, no invented expiry)", async () => {
    const { plan, candidate } = await chainToReadOnlyCandidate("replay");
    const auth = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: principal(TEN) });
    for (const banned of ["expiresAt", "ttl", "validUntil"]) assert.ok(!(banned in auth.authorization), "no artificial expiration (§7.J)");
    const replay = `f95-replay-${randomUUID()}`;
    const x = await executeAuthorizedExecution(svc.agent, { authorization: auth.authorization, candidate, acceptedPlan: plan, principal: principal(TEN), traceId: replay, now: NOW });
    const y = await executeAuthorizedExecution(svc.agent, { authorization: auth.authorization, candidate, acceptedPlan: plan, principal: principal(TEN), traceId: replay, now: NOW });
    assert.equal(x.status, "SUCCEEDED");
    assert.equal(y.agentRunId, x.agentRunId, "same authorization + same context => one idempotent run");
  });

  // M/L/P — the seam and the contract gate produce an IDENTICAL authorization; F84 consumes either.
  it("M/L/P the seam authorization == the contract gate authorization (one path), and F84 replays it deterministically", async () => {
    const { plan, candidate } = await chainToReadOnlyCandidate("parity");
    const viaSeam = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: principal(TEN) });
    const viaGate = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan: plan });
    assert.deepEqual(viaGate.authorization, viaSeam.authorization, "seam == gate: ONE authorization, no second engine (§5)");
    const r1 = await executeAuthorizedExecution(svc.agent, { authorization: viaSeam.authorization, candidate, acceptedPlan: plan, principal: principal(TEN), traceId: "f95-parity", now: NOW });
    const r2 = await executeAuthorizedExecution(svc.agent, { authorization: JSON.parse(JSON.stringify(viaGate.authorization)), candidate: JSON.parse(JSON.stringify(candidate)), acceptedPlan: plan, principal: principal(TEN), traceId: "f95-parity", now: NOW });
    assert.equal(r2.agentRunId, r1.agentRunId, "M — a byte-identical authorization replays the same run");
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama continuity F91..F83 -> F84. Skips if unreachable.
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
console.log(`[F95 real-llm probe] backendReachable=${backendReachable}, modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-LLM continuity proof requires a reachable model; skipped, never faked as PASS.";

describe("FOUNDATION-95 — REAL governed LLM chain to F83 -> F84 (AUTHORIZED -> real execution)", () => {
  let svc;
  before(async () => {
    if (BLOCKED) return;
    svc = await startService(0, { env: {}, model: MODEL }); // NO provider injected => real frontier
  });
  after(() => svc?.server?.close?.());

  it("R1 the full real chain to F83 consumes ZERO extra LLM in F84; when AUTHORIZED it produces a real ExecutionProof", async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    const obj = buildCognitiveObjective({ tenantId: TEN, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
    const { request } = toReasoningRequest(obj, { tenantId: TEN, readiness: "READY" });
    const { buildReasoningInput, evaluateCognitiveContextReadiness } = await import("../../packages/contracts/dist/index.js");
    const context = ctxReady(TEN);
    const readiness = evaluateCognitiveContextReadiness(context, obj);
    const inputRes = buildReasoningInput({ reasoningRequest: request, cognitiveContext: context, readiness, objective: obj, tenantId: TEN });
    assert.equal(inputRes.status, "ADMITTED", JSON.stringify(inputRes.errors));
    const plannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };
    const toolIds = (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId).filter(Boolean);
    const profile = { profileId: "prof-f95-real", name: "F95 real", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: toolIds, allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    const callsBefore = svc.runtime.gateway.calls;
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: inputRes.input, objective: obj, principal: principal(TEN), traceId: `f95-real-${randomUUID()}`, profile });
    assert.equal(svc.runtime.gateway.calls, callsBefore + 1, "exactly ONE real governed planner inference (F91)");
    const acc = acceptPlanFromReasoning({ proposal: res.proposal, objective: obj, reasoningInput: inputRes.input, availableToolIds: new Set(toolIds), principal: principal(TEN) });
    if (!acc.ok) { t.skip("the accepted-plan gate halted (never faked as PASS)"); return; }
    const mat = materializePlanFromAccepted({ plan: acc.plan, capabilities: capabilityRefs(svc.data.operator, TEN), objective: obj, reasoningInput: inputRes.input, principal: principal(TEN) });
    if (!mat.ok) { t.skip("F82 materialization halted (never faked as PASS)"); return; }

    const beforeF84 = svc.runtime.gateway.calls;
    const auth = authorizeCandidate({ candidate: mat.candidate, policy: POLICY, acceptedPlan: acc.plan, principal: principal(TEN) });
    assert.equal(auth.ok, true, JSON.stringify(auth.errors));
    const decision = auth.authorization.decision;
    const r = await executeAuthorizedExecution(svc.agent, { authorization: auth.authorization, candidate: mat.candidate, acceptedPlan: acc.plan, principal: principal(TEN), traceId: `f95-real-exec-${randomUUID()}` });
    assert.equal(svc.runtime.gateway.calls, beforeF84, "F84 adds ZERO LLM calls regardless of the decision");
    if (decision === "AUTHORIZED") {
      assert.equal(r.admitted, true, JSON.stringify(r.errors));
      assert.equal(r.executionCalls, 1);
      if (r.status === "SUCCEEDED") { assert.equal(r.executionProof.status, "COMPLETED"); assert.equal(r.verification.verified, true); }
      else { assert.equal(r.executionProof, r.run?.executionProof ?? null, "the boundary surfaces the runtime's real outcome, never a fabricated proof"); }
    } else {
      assert.equal(r.executionCalls, 0, "a non-AUTHORIZED real decision never executes");
    }
  });
});
