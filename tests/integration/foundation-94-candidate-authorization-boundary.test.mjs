// tests/integration/foundation-94-candidate-authorization-boundary.test.mjs
// FOUNDATION-94 — EXECUTION CANDIDATE -> EXECUTION AUTHORIZATION BOUNDARY (REAL RUNTIME CHAIN).
//
// F94 creates NO new authorization authority. The frontier is the EXISTING F83 pair:
//   runtime seam  : authorizeCandidate (services/api/src/execution-authorization-boundary.ts)
//   contract gate : authorizeExecutionCandidate (packages/contracts/src/execution-authorization.ts)
//
// The FULL upstream chain runs through the REAL authorities (F82..F92, exactly as proven by
// F93), the candidate is materialized by the F93/F82 seam, and ONLY the F94 authorization
// decision is measured:
//
//   F82 -> F83 -> F84 -> F85 -> F86 -> F87 -> F88 ACCEPT -> CognitiveObjective
//     -> F89 re-entry -> F90 -> F91/F80 PlanProposal -> F92/F81 AcceptedCognitivePlan
//     -> F93/F82 ExecutionCandidate (inert)
//     -> F94 / F83 AUTHORIZATION DECISION -> STOP
//     (NEVER F84, NEVER an AgentRun beyond the legitimate upstream chain, NEVER a tool).
//
// §8 side-effect distinction, verified here: (1) the decision is computed IN MEMORY;
// (2) F83 PERSISTS NOTHING (the store counts — including approvals — never move during
// authorization); (3) no execution ever starts, even when the decision is AUTHORIZED.
//
// Suite 1 is DETERMINISTIC (real authorities + real in-memory runtime + a labelled
// RECORDING provider standing in for the LLM upstream only — the F83 decision itself is
// model-free and really executed). Suite 2 runs the REAL governed Ollama frontier; if the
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
  computeExecutionAuthorizationHash,
  computeExecutionCandidateHash,
  deriveAcceptedPlanId,
  deriveExecutionAuthorizationId,
  validateCognitiveObjective,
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
const TEN = `f94-A-${SUFFIX}`;
const OTHER = `f94-B-${SUFFIX}`;
const MODEL = "qwen3:1.7b";
const NOW = "2026-10-09T00:00:00.000Z";
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read", "agent:run"], role: "operator", expiresAt: Date.now() + 120_000 });
const intent = () => ({ subject: "follow-up review", reason: "authorization chain proof" });
const draft = (p) => ({ taskType: "follow_up", subject: p.proposedSubject, slots: [{ subject: p.proposedSubject, property: "next_action" }], scopeIsExhaustive: false });
const POLICY = { maxRiskClass: "L3", requireApprovalAboveRisk: null };

let TOOL_CAPS = {};
const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: "trace-f94-int", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [], domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f94-int" },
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
// A labelled RECORDING provider (MOCK) — upstream proposal only; the F83 decision is model-free.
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
describe("FOUNDATION-94 — F82 ExecutionCandidate -> F83 authorization DECISION -> STOP (deterministic chain F82->F94)", () => {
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

  /** The REAL upstream chain F82..F92, then the F93/F82 materialization: an F82 candidate. */
  async function chainToF82Candidate(label) {
    const candidate = materializeFromSteps(readOnlySteps(), label);
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f94-${label}-${randomUUID()}` });
    assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f94-${label}-close`, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f94-${label}-consume` });
    assert.equal(f86.admitted, true, JSON.stringify(f86.errors));
    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f94-${label}-propose`, intent: intent() });
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(f87.errors));
    const f88 = await acceptContinuationProposal(svc.agent, { proposal: f87.proposal, principal: principal(TEN), traceId: `f94-${label}-accept`, decision: "ACCEPT", objectiveDraft: draft(f87.proposal) });
    assert.equal(f88.decision, "ACCEPTED", JSON.stringify(f88.errors));
    assert.equal(validateCognitiveObjective(f88.objective, TEN).ok, true, "the accepted objective satisfies F74 before re-entry");
    const f89 = reenterAcceptedObjectiveForReasoning({ objective: f88.objective, principal: principal(TEN), traceId: `f94-${label}-reenter`, provenance: f88.acquisition.provenance, readiness: "READY" });
    assert.equal(f89.outcome, "REENTERED", JSON.stringify(f89.errors));
    const f90 = materializeReentryReasoningInput({ reasoningRequest: f89.request, objective: f88.objective, cognitiveContext: ctxReady(TEN), principal: principal(TEN), traceId: `f94-${label}-f90` });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));

    const toolIds = (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId).filter(Boolean);
    const PROFILE = { profileId: "prof-f94", name: "F94 chain", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: toolIds, allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    provider.set(JSON.stringify({ steps: [{ stepId: "s1", toolId: toolIds[0], input: {}, dependsOn: [], dataRefs: [], rationale: "authorization boundary step" }], uncertainty: 0.4, missingInfo: [] }));
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: f90.input, objective: f88.objective, principal: principal(TEN), traceId: `f94-${label}-f91`, profile: PROFILE });
    assert.equal(res.ok, true, JSON.stringify(res.errors));

    // F92 EXPLICIT ACCEPTANCE.
    const acc = acceptPlanFromReasoning({ proposal: res.proposal, objective: f88.objective, reasoningInput: f90.input, availableToolIds: new Set(toolIds), principal: principal(TEN) });
    assert.equal(acc.ok, true, JSON.stringify(acc.errors));

    // F93/F82 MATERIALIZATION (the legitimate frontier feeding F94).
    const mat = materializePlanFromAccepted({ plan: acc.plan, capabilities: capabilityRefs(svc.data.operator, TEN), objective: f88.objective, reasoningInput: f90.input, principal: principal(TEN) });
    assert.equal(mat.ok, true, JSON.stringify(mat.errors));
    return { plan: acc.plan, candidate: mat.candidate, objective: f88.objective, input: f90.input, proposal: res.proposal, toolIds };
  }

  // A — the real F82 candidate reaches the canonical F83 entry; the decision is bound and
  //     NOTHING else moves (the core F94 proof, AUTHORIZED included).
  it("A the F82 ExecutionCandidate reaches F83 through the canonical seam: bound AUTHORIZED decision, ALL deltas 0, NO F84 start", async () => {
    const { plan, candidate, objective } = await chainToF82Candidate("authorized");

    // SNAPSHOT AFTER materialization — only the F94 authorization decision is measured now.
    const before = await svc.agent.store.counts();
    const llmBefore = provider.captured.length;
    const gatewayBefore = svc.runtime.gateway.calls;

    const res = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: principal(TEN) });

    assert.equal(res.ok, true, JSON.stringify(res.errors));
    const a = res.authorization;
    assert.equal(a.representation, "EXECUTION_AUTHORIZATION");
    assert.equal(a.decision, "AUTHORIZED", "a READY read-only chain within the ceiling is AUTHORIZED");
    assert.deepEqual(a.reasons, []);
    assert.equal(a.candidateId, candidate.candidateId, "the decision is bound to the EXACT F82 candidate");
    assert.equal(a.candidateHash, candidate.candidateHash);
    assert.equal(a.acceptedPlanId, plan.acceptedPlanId, "the F92 accepted-plan provenance is carried into the decision");
    assert.equal(a.acceptedPlanHash, plan.acceptedPlanHash);
    assert.equal(a.objectiveId, objective.objectiveId, "the F88 objective binding is preserved through F82 -> F83");
    assert.equal(a.tenantId, TEN, "the decision tenant is the authenticated principal tenant (§8 authority)");

    // §8 — the decision is computed IN MEMORY and PERSISTS NOTHING (approvals never move).
    assert.equal(provider.captured.length, llmBefore, "llm_calls_delta = 0 during authorization (N)");
    assert.equal(svc.runtime.gateway.calls, gatewayBefore, "planner_calls_delta = 0 during authorization (N)");
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "agent_runs_delta = 0 — AUTHORIZED did NOT start F84 (O)");
    assert.equal(after.executions, before.executions, "tool_exec_delta = 0 (O)");
    assert.equal(after.approvals, before.approvals, "approvals_delta = 0 — F83 persists no approval/authorization row (§8.2)");
    assert.equal(after.events, before.events, "execution_events_delta = 0 — no execution event is emitted (O)");
    assert.equal(after.tenants, before.tenants, "F83 is PURE — nothing is persisted (distinction §8.1 vs §8.2)");

    // the decision never prejudges execution and carries no runtime field.
    assert.ok(!/EXECUTED|COMPLETED|SUCCESS/.test(JSON.stringify(a)), "authorization never prejudges the outcome");
    for (const banned of ["agentRunId", "run", "executionResult", "toolResult", "executionProof", "goalId", "limits", "executionToken"]) {
      assert.ok(!(banned in a), `no execution field (${banned}) escapes the decision`);
    }
  });

  // C/D — the three decisions stay DISTINCT over real F82 candidates of the SAME accepted plan.
  it("C/D REQUIRES_APPROVAL and DENIED remain distinct decisions over genuine F82 candidates (readiness/READY never bypasses)", async () => {
    const { plan, candidate, objective, input } = await chainToF82Candidate("decisions");
    const before = await svc.agent.store.counts();
    const llmBefore = provider.captured.length;

    // REQUIRES_APPROVAL: re-materialize the SAME accepted plan with a mutation-bearing ref.
    const toolId = candidate.steps[0].requiredTool;
    const mutCaps = capabilityRefs(svc.data.operator, TEN).map((c) => (c.toolId === toolId ? { ...c, requiresApproval: true, capabilities: [...c.capabilities, "write"] } : c));
    const mutMat = materializePlanFromAccepted({ plan, capabilities: mutCaps, objective, reasoningInput: input, principal: principal(TEN) });
    assert.equal(mutMat.ok, true, JSON.stringify(mutMat.errors));
    assert.equal(mutMat.candidate.readiness, "READY", "the mutation candidate materializes READY — READY != AUTHORIZED (§6.3)");
    const mutAuth = authorizeCandidate({ candidate: mutMat.candidate, policy: POLICY, acceptedPlan: plan, principal: principal(TEN) });
    assert.equal(mutAuth.ok, true, JSON.stringify(mutAuth.errors));
    assert.equal(mutAuth.authorization.decision, "REQUIRES_APPROVAL");
    assert.ok(mutAuth.authorization.reasons.some((r) => /APPROVAL_REQUIRED:s1/.test(r)), JSON.stringify(mutAuth.authorization.reasons));
    assert.notEqual(mutAuth.authorization.decision, "AUTHORIZED", "REQUIRES_APPROVAL != AUTHORIZED (C)");

    // DENIED: the SAME accepted plan materialized WITHOUT capability references produces a
    // genuine NOT_READY candidate — F83 DENIES it (NOT_READY/UNKNOWN is never promoted, §6.3).
    // (a ceiling-based DENIED over a real L2 step is proven at unit level, test D.)
    const nrMat = materializePlanFromAccepted({ plan, capabilities: [], objective, reasoningInput: input, principal: principal(TEN) });
    assert.equal(nrMat.ok, true, JSON.stringify(nrMat.errors));
    assert.equal(nrMat.candidate.readiness, "NOT_READY", "F82 records the unmaterializable step honestly");
    const denied = authorizeCandidate({ candidate: nrMat.candidate, policy: POLICY, acceptedPlan: plan, principal: principal(TEN) });
    assert.equal(denied.ok, true, "DENIED is a governed decision, not a contract failure");
    assert.equal(denied.authorization.decision, "DENIED");
    assert.ok(denied.authorization.reasons.some((r) => /READINESS_NOT_READY:NOT_READY/.test(r)), JSON.stringify(denied.authorization.reasons));
    assert.ok(denied.authorization.reasons.some((r) => /STEP_NOT_READY:s1:NOT_READY/.test(r)), JSON.stringify(denied.authorization.reasons));

    // the two extra materializations + three decisions remain side-effect free.
    assert.equal(provider.captured.length, llmBefore, "llm_calls_delta = 0 across the decision matrix");
    const after = await svc.agent.store.counts();
    assert.deepEqual(after, before, "no store row moves while deciding (AUTHORIZED/REQUIRES_APPROVAL/DENIED)");
  });

  // fail-closed refusals at the real runtime — at ZERO cost (E/F/G/H/I/K).
  it("fail-closed refusals at the F83 seam: foreign tenant, tampered candidate, non-candidate inputs — zero counter movement", async () => {
    const { plan, candidate, proposal } = await chainToF82Candidate("refusals");
    const before = await svc.agent.store.counts();
    const llmBefore = provider.captured.length;
    const gatewayBefore = svc.runtime.gateway.calls;

    const foreign = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: principal(OTHER) });
    assert.equal(foreign.ok, false);
    assert.equal(foreign.authorization, null);
    assert.match(foreign.errors[0], /CANDIDATE_TENANT_MISMATCH/, "I — a foreign principal tenant cannot authorize (no override §8)");

    const tampered = authorizeCandidate({ candidate: { ...candidate, candidateHash: "sha256:deadbeef" }, policy: POLICY, acceptedPlan: plan, principal: principal(TEN) });
    assert.equal(tampered.ok, false);
    assert.match(tampered.errors[0], /CANDIDATE_HASH_MISMATCH/, "G — a tampered candidate is refused by the REUSED F82 integrity");

    const asPlan = authorizeExecutionCandidate(plan, { expectedTenantId: TEN, actorId: "ops", policy: POLICY });
    assert.equal(asPlan.ok, false);
    assert.match(asPlan.errors[0], /NOT_AN_EXECUTION_CANDIDATE/, "F — the accepted plan itself is never authorizable directly");
    const asProposal = authorizeExecutionCandidate(proposal, { expectedTenantId: TEN, actorId: "ops", policy: POLICY });
    assert.equal(asProposal.ok, false);
    assert.match(asProposal.errors[0], /NOT_AN_EXECUTION_CANDIDATE/, "F — the raw PlanProposal is never authorizable directly (§6.1)");

    const noCand = authorizeCandidate({ candidate: null, policy: POLICY, principal: principal(TEN) });
    assert.equal(noCand.ok, false);
    assert.match(noCand.errors[0], /NO_EXECUTION_CANDIDATE/, "E — a halted chain authorizes nothing from absence");

    const badPolicy = authorizeCandidate({ candidate, policy: { maxRiskClass: "NOT_A_BAND", requireApprovalAboveRisk: null }, acceptedPlan: plan, principal: principal(TEN) });
    assert.equal(badPolicy.ok, false);
    assert.equal(badPolicy.authorization, null);
    assert.ok(badPolicy.errors.some((e) => /POLICY_INVALID_PROFILE/.test(e)), "K — a validation error never defaults to AUTHORIZED (reused F58 validator)");

    const after = await svc.agent.store.counts();
    assert.deepEqual(after, before, "every refusal costs ZERO store movement");
    assert.equal(provider.captured.length, llmBefore, "zero LLM calls during refusals");
    assert.equal(svc.runtime.gateway.calls, gatewayBefore, "zero planner calls during refusals");
  });

  // M/L/P — determinism, single authority, seam == gate, no second hash.
  it("M/L/P the decision is deterministic, reconstructs via the EXISTING F83 authorities, and the seam delegates identically to the contract gate", async () => {
    const { plan, candidate } = await chainToF82Candidate("determinism");
    const one = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: principal(TEN) });
    const two = authorizeCandidate({ candidate: JSON.parse(JSON.stringify(candidate)), policy: POLICY, acceptedPlan: plan, principal: principal(TEN) });
    assert.deepEqual(one.authorization, two.authorization, "M — byte-identical reconstruction (pure, clock-free)");
    const viaGate = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan: plan });
    assert.deepEqual(viaGate.authorization, one.authorization, "P — seam == gate: ONE authorization path, no second engine");
    const core = { ...one.authorization };
    delete core.authorizationId;
    delete core.authorizationHash;
    assert.equal(computeExecutionAuthorizationHash(core), one.authorization.authorizationHash, "L — identity reconstructs via the ONE F83 authority");
    assert.equal(deriveExecutionAuthorizationId(core), one.authorization.authorizationId);
    assert.equal(computeExecutionCandidateHash(candidate), candidate.candidateHash, "L — the F82 candidate integrity still reconstructs (no re-stamping anywhere)");
  });

  // H — provenance coherence between candidate and accepted plan is enforced.
  it("H a candidate bound to a different accepted plan is refused at the binding (provenance never incoherent)", async () => {
    const a = await chainToF82Candidate("prov-a");
    const b = await chainToF82Candidate("prov-b");
    assert.notEqual(a.plan.acceptedPlanId, b.plan.acceptedPlanId, "the two chains produce distinct accepted plans");
    const res = authorizeCandidate({ candidate: a.candidate, policy: POLICY, acceptedPlan: b.plan, principal: principal(TEN) });
    assert.equal(res.ok, false);
    assert.equal(res.authorization, null);
    assert.match(res.errors[0], /BINDING_PLAN_MISMATCH/);
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama full-chain continuity (§8). Skips cleanly if the
// model is unreachable; a skip is never presented as a runtime PASS.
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
console.log(`[F94 real-llm probe] backendReachable=${backendReachable}, modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-LLM continuity proof requires a reachable model; skipped, never faked as PASS.";
function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

describe("F94 integration — REAL governed LLM continuity F91 -> F92 -> F82 -> F94/F83 -> STOP", () => {
  let svc, realPlannerDeps;
  before(async () => {
    if (BLOCKED) return;
    svc = await startService(0, { env: {}, model: MODEL }); // NO provider injected => real frontier
    realPlannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };
  });
  after(() => svc?.server?.close?.());

  live("R1 the real-model proposal, accepted by F92 and materialized by F82, reaches a real F83 decision that adds ZERO LLM and starts NO execution", async () => {
    const acceptedObj = { tenantId: TEN, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true };
    const { buildCognitiveObjective } = await import("../../packages/contracts/dist/index.js");
    const obj = buildCognitiveObjective(acceptedObj);
    const { request } = toReasoningRequest(obj, { tenantId: TEN, readiness: "READY" });
    const { buildReasoningInput, evaluateCognitiveContextReadiness } = await import("../../packages/contracts/dist/index.js");
    const context = ctxReady(TEN);
    const readiness = evaluateCognitiveContextReadiness(context, obj);
    const inputRes = buildReasoningInput({ reasoningRequest: request, cognitiveContext: context, readiness, objective: obj, tenantId: TEN });
    assert.equal(inputRes.status, "ADMITTED", JSON.stringify(inputRes.errors));
    const toolIds = (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId).filter(Boolean);
    const profile = { profileId: "prof-f94-real", name: "F94 real", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: toolIds, allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };

    const callsBefore = svc.runtime.gateway.calls;
    const res = await planFromReasoningInput(realPlannerDeps, { reasoningInput: inputRes.input, objective: obj, principal: principal(TEN), traceId: `f94-real-${randomUUID()}`, profile });
    assert.equal(svc.runtime.gateway.calls, callsBefore + 1, "exactly ONE real governed planner inference (F91)");

    const acc = acceptPlanFromReasoning({ proposal: res.proposal, objective: obj, reasoningInput: inputRes.input, availableToolIds: new Set(toolIds), principal: principal(TEN) });
    const mat = materializePlanFromAccepted({ plan: acc.plan, capabilities: capabilityRefs(svc.data.operator, TEN), objective: obj, reasoningInput: inputRes.input, principal: principal(TEN) });

    // SNAPSHOT — only the F94 authorization decision is measured.
    const afterPlanner = svc.runtime.gateway.calls;
    const before = await svc.agent.store.counts();
    if (acc.ok && mat.ok) {
      const auth = authorizeCandidate({ candidate: mat.candidate, policy: POLICY, acceptedPlan: acc.plan, principal: principal(TEN) });
      assert.equal(svc.runtime.gateway.calls, afterPlanner, "F92 + F82 + F94 make ZERO additional LLM/planner calls");
      assert.equal(auth.ok, true, JSON.stringify(auth.errors));
      assert.ok(["AUTHORIZED", "REQUIRES_APPROVAL", "DENIED"].includes(auth.authorization.decision), "a real governed decision from a real model proposal");
      assert.equal(auth.authorization.candidateId, mat.candidate.candidateId);
      const after = await svc.agent.store.counts();
      assert.deepEqual(after, before, "the decision starts NO execution, NO AgentRun, NO event, persists NOTHING");
    } else {
      assert.equal(svc.runtime.gateway.calls, afterPlanner, "a halted acceptance/materialization still adds zero further LLM calls");
      const auth = authorizeCandidate({ candidate: mat.candidate ?? null, policy: POLICY, acceptedPlan: acc.plan ?? null, principal: principal(TEN) });
      assert.equal(auth.authorization, null, "F94 fabricates nothing from a halted upstream chain (fail-closed)");
    }
  });
});
