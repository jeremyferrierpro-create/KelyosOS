// tests/integration/foundation-83-execution-authorization.test.mjs
// FOUNDATION-83 — EXECUTION AUTHORIZATION BOUNDARY (RUNTIME CHAIN).
// Proves the mandated end-to-chain step (mission §21.R):
//   F77 proposal -> F76 acceptance -> F74 objective -> F78 request
//   -> F79 reasoning input (READY) -> F80 EXISTING planner -> validated PlanProposal
//   -> F81 acceptance -> inert AcceptedCognitivePlan -> F82 materialization -> inert
//   ExecutionCandidate -> F83 authorization DECISION (DENIED / REQUIRES_APPROVAL / AUTHORIZED)
//   -> STOP. Authorization NEVER executes, NEVER creates an AgentRun, NEVER calls a tool.
// The recording-provider suite exercises the chain DETERMINISTICALLY (a labelled MOCK, to
// prove call counts + the fail-closed gate + binding). The real-Ollama suite then runs the
// SAME frontier through the ONE governed planner; if the model is unreachable it SKIPS
// cleanly — a skip is never a fabricated PASS (§24/§27).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  admitObjectiveCandidate,
  acceptedObjectiveForScope,
  toReasoningRequest,
  validatePlanProposal,
  buildCognitiveContext,
  buildResolutionFromCandidates,
  deriveCandidateId,
  buildCognitiveObjective,
  acceptPlanProposal,
  materializeExecutionCandidate,
  authorizeExecutionCandidate,
  computeExecutionAuthorizationHash,
  deriveExecutionAuthorizationId,
} from "../../packages/contracts/dist/index.js";
import { OllamaProvider } from "../../packages/governor/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { proposeObjectiveFromConversation } from "../../services/api/dist/objective-proposal.js";
import { assembleReasoningInput } from "../../services/api/dist/reasoning-input.js";
import { planFromReasoningInput } from "../../services/api/dist/reasoning-input-planner.js";
import { acceptPlanFromReasoning } from "../../services/api/dist/plan-acceptance-boundary.js";
import { materializePlanFromAccepted } from "../../services/api/dist/plan-materialization-boundary.js";
import { authorizeCandidate } from "../../services/api/dist/execution-authorization-boundary.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f83-A-${SUFFIX}`;
const OTHER = `f83-B-${SUFFIX}`;
const MODEL = "qwen3:1.7b";
const GROUND = ["atlas.budget", "atlas.database"];
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read", "agent:run"], role: "operator", expiresAt: Date.now() + 120_000 });
const POLICY = { maxRiskClass: "L3", requireApprovalAboveRisk: null };

const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: "trace-f83-int", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f83-int" },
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
    ],
    assembledAt: null, ...overrides,
  };
}
function ctxReady(tenantId) {
  const resolution = buildResolutionFromCandidates(tenantId, [cand("DOCUMENT", "doc-1", tenantId), cand("PROJECT", "proj-1", tenantId)]);
  const built = buildCognitiveContext(baseDraft(tenantId, { resolution, provenance: [...baseDraft(tenantId).provenance, { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: `n=${resolution.candidates.length}` }] }));
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}
// The EXISTING capability model, projected into the caller-supplied references the F82/F83
// gates consume. NOT dynamic discovery-to-execute.
function capabilityRefs(operator, tenantId) {
  return (operator.discover({ tenantId }) ?? []).map((d) => ({
    toolId: d.toolId, version: d.version, riskClass: d.riskClass,
    capabilities: [...(d.capabilities ?? [])], deterministic: !!d.deterministic,
    requiresApproval: !!d.approvalRequired,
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
const VALID_OBJECTIVE_JSON = JSON.stringify({ taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });

// ===========================================================================
// Suite 1 — deterministic recording-provider FULL chain F77..F83 (a labelled MOCK).
// ===========================================================================
describe("F83 integration — F82 ExecutionCandidate -> F83 authorization DECISION (deterministic)", () => {
  let svc, provider, deps, plannerDeps, acceptedObjective, allowedToolIds, reasoningInput, capabilities, PLAN_REPLY;

  before(async () => {
    provider = makeProvider();
    svc = await startService(0, { env: {}, provider });
    deps = { gateway: svc.runtime.gateway };
    plannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };

    provider.set(VALID_OBJECTIVE_JSON);
    const r = await proposeObjectiveFromConversation(deps, { principal: principal(), traceId: `f83-chain-${randomUUID()}`, conversationText: "Fais un rapport sur le budget Atlas", groundingSubjects: GROUND });
    assert.equal(r.status, "PROPOSED", JSON.stringify(r));
    const acq = admitObjectiveCandidate(r.candidate, TEN);
    assert.equal(acq.status, "ACCEPTED");
    acceptedObjective = acceptedObjectiveForScope(acq);
    assert.ok(acceptedObjective?.objectiveId);

    const descriptors = svc.data.operator.discover({ tenantId: TEN });
    const toolIds = (descriptors ?? []).map((d) => d.toolId).filter(Boolean);
    assert.ok(toolIds.length >= 1, "the tenant must expose at least one discoverable tool");
    allowedToolIds = new Set(toolIds);
    capabilities = capabilityRefs(svc.data.operator, TEN);
    PLAN_REPLY = JSON.stringify({ steps: [{ stepId: "s1", toolId: toolIds[0], input: {}, dependsOn: [], dataRefs: [], rationale: "boundary step" }], uncertainty: 0.4, missingInfo: [] });

    const { request } = toReasoningRequest(acceptedObjective, { tenantId: TEN, readiness: "READY" });
    const inputRes = assembleReasoningInput({ reasoningRequest: request, cognitiveContext: ctxReady(TEN), objective: acceptedObjective, tenantId: TEN });
    assert.equal(inputRes.status, "ADMITTED", JSON.stringify(inputRes.errors));
    reasoningInput = inputRes.input;
  });
  after(() => svc?.server?.close?.());

  const PROFILE = () => ({ profileId: "prof-f83", name: "F83", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: [...allowedToolIds], allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 5, maxCycles: 5, maxToolCalls: 5, maxDurationMs: 60000 }, planTemplate: [] });

  // helper: run F80 -> F81 -> F82 to a materialized candidate, capture the LLM call count.
  async function f82Candidate() {
    const before = provider.captured.length;
    provider.set(PLAN_REPLY);
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput, objective: acceptedObjective, principal: principal(TEN), traceId: `f83-f80-${randomUUID()}`, profile: PROFILE() });
    const accepted = acceptPlanFromReasoning({ proposal: res.proposal, objective: acceptedObjective, reasoningInput, availableToolIds: allowedToolIds, principal: principal(TEN) });
    const mat = materializePlanFromAccepted({ plan: accepted.plan, capabilities, objective: acceptedObjective, reasoningInput, principal: principal(TEN) });
    return { res, accepted, mat, before };
  }

  // -- §21 A the full chain holds: F82 candidate -> F83 authorization decision, F83 adds NO LLM call.
  it("A the F82 ExecutionCandidate reaches a governed F83 authorization decision bound to the exact candidate (ZERO extra LLM)", async () => {
    const { res, accepted, mat, before } = await f82Candidate();
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(accepted.ok, true, JSON.stringify(accepted.errors));
    assert.equal(mat.ok, true, JSON.stringify(mat.errors));
    assert.equal(provider.captured.length, before + 1, "exactly one governed planner inference up to F82");

    const callsBeforeF83 = provider.captured.length;
    const auth = authorizeCandidate({ candidate: mat.candidate, policy: POLICY, acceptedPlan: accepted.plan, principal: principal(TEN) });
    assert.equal(auth.ok, true, JSON.stringify(auth.errors));
    const decision = auth.authorization;
    assert.equal(decision.representation, "EXECUTION_AUTHORIZATION");
    assert.ok(["DENIED", "REQUIRES_APPROVAL", "AUTHORIZED"].includes(decision.decision));
    assert.equal(decision.candidateId, mat.candidate.candidateId, "the decision is bound to the exact candidate");
    assert.equal(decision.candidateHash, mat.candidate.candidateHash);
    assert.equal(decision.acceptedPlanId, accepted.plan.acceptedPlanId);
    assert.equal(decision.tenantId, TEN);
    // F83 adds ZERO LLM calls (§15).
    assert.equal(provider.captured.length, callsBeforeF83, "F83 authorization contributes NO LLM call");
    // never an execution status.
    assert.ok(!/EXECUTED|COMPLETED|SUCCESS/.test(JSON.stringify(decision)), "authorization never prejudges execution");
  });

  // -- §21 O zero execution — the decision is inert representation only.
  it("O the F83 decision carries no AgentRun / execution / business-mutation field (AUTHORIZED != EXECUTED)", async () => {
    const { accepted, mat } = await f82Candidate();
    const auth = authorizeCandidate({ candidate: mat.candidate, policy: POLICY, acceptedPlan: accepted.plan, principal: principal(TEN) });
    assert.deepEqual(Object.keys(auth).sort(), ["authorization", "errors", "ok"], "the F83 result is only the decision, never a run");
    for (const banned of ["agentRunId", "run", "response", "executionResult", "toolResult", "executionProof", "goalId", "limits", "approval", "permission"]) {
      assert.ok(!(banned in auth.authorization), `no execution/authorization field (${banned}) escapes F83`);
    }
  });

  // -- §21 F/Q tenant isolation — a foreign authoritative tenant fails closed.
  it("F a foreign-tenant principal fails closed before any decision is produced", async () => {
    const { accepted, mat } = await f82Candidate();
    const auth = authorizeCandidate({ candidate: mat.candidate, policy: POLICY, acceptedPlan: accepted.plan, principal: principal(OTHER) });
    assert.equal(auth.ok, false);
    assert.equal(auth.authorization, null);
    assert.ok(auth.errors.some((e) => /TENANT/.test(e)), JSON.stringify(auth.errors));
  });

  // -- §21 I tampering — a broken candidate hash fails closed at the gate.
  it("I a tampered candidate fails closed at the F83 gate (integrity)", async () => {
    const { accepted, mat } = await f82Candidate();
    const tampered = { ...mat.candidate, candidateHash: "sha256:deadbeef" };
    const auth = authorizeCandidate({ candidate: tampered, policy: POLICY, acceptedPlan: accepted.plan, principal: principal(TEN) });
    assert.equal(auth.ok, false);
    assert.equal(auth.authorization, null);
    assert.match(auth.errors[0], /CANDIDATE_HASH_MISMATCH/);
  });

  // -- §21 D fail-closed — a halted F82 (null candidate) yields nothing to authorize.
  it("D a null candidate (F82 halted) yields NO_EXECUTION_CANDIDATE, never a fabricated decision", () => {
    const auth = authorizeCandidate({ candidate: null, policy: POLICY, principal: principal(TEN) });
    assert.equal(auth.ok, false);
    assert.equal(auth.authorization, null);
    assert.match(auth.errors[0], /NO_EXECUTION_CANDIDATE/);
  });

  // -- §10 K a raw PlanProposal can NEVER be authorized directly — candidate is the only entry.
  it("K a raw PlanProposal is refused at the gate (no direct proposal authorization)", async () => {
    const { res } = await f82Candidate();
    const auth = authorizeExecutionCandidate(res.proposal, { expectedTenantId: TEN, actorId: "ops", policy: POLICY });
    assert.equal(auth.ok, false);
    assert.equal(auth.authorization, null);
    assert.match(auth.errors[0], /NOT_AN_EXECUTION_CANDIDATE/);
  });

  // -- §6 the contract gate is the SAME authority the compositor delegates to, deterministic identity.
  it("G authorizeCandidate delegates to the contract gate (deterministic identity, no 2nd hash)", async () => {
    const { accepted, mat } = await f82Candidate();
    const viaCompositor = authorizeCandidate({ candidate: mat.candidate, policy: POLICY, acceptedPlan: accepted.plan, principal: principal(TEN) });
    const viaContract = authorizeExecutionCandidate(mat.candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan: accepted.plan });
    assert.equal(viaContract.ok, true, JSON.stringify(viaContract.errors));
    assert.equal(viaCompositor.authorization.authorizationId, viaContract.authorization.authorizationId, "one authority, one deterministic identity");
    const core = { ...viaContract.authorization };
    delete core.authorizationId; delete core.authorizationHash;
    assert.equal(computeExecutionAuthorizationHash(core), viaContract.authorization.authorizationHash);
    assert.equal(deriveExecutionAuthorizationId(core), viaContract.authorization.authorizationId);
  });

  // -- §22 durability — deterministic reconstruction of the decision (no store).
  it("R a second authorization of the same candidate reconstructs the identical decision (no store)", async () => {
    const { accepted, mat } = await f82Candidate();
    const one = authorizeExecutionCandidate(mat.candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan: accepted.plan });
    const two = authorizeExecutionCandidate(JSON.parse(JSON.stringify(mat.candidate)), { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan: accepted.plan });
    assert.deepEqual(one.authorization, two.authorization, "durability = deterministic reconstruction, byte-identical");
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama full-chain proof (§24/§27). Skips cleanly if the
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
console.log(`[F83 real-llm probe] backendReachable=${backendReachable}, modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-LLM chain proof requires a reachable model; skipped, never faked as PASS.";
function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

describe("F83 integration — REAL governed LLM chain (F80 real planner -> F81 -> F82 -> F83 decision)", () => {
  let svc, deps, plannerDeps;
  before(async () => {
    if (BLOCKED) return;
    svc = await startService(0, { env: {}, model: MODEL }); // NO provider injected => real frontier
    deps = { gateway: svc.runtime.gateway };
    plannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };
  });
  after(() => svc?.server?.close?.());

  live("R1 the real chain reaches F83: exactly one planner inference, F83 adds none, no AgentRun", async () => {
    const acceptedObj = buildCognitiveObjective({ tenantId: TEN, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
    const { request } = toReasoningRequest(acceptedObj, { tenantId: TEN, readiness: "READY" });
    const inputRes = assembleReasoningInput({ reasoningRequest: request, cognitiveContext: ctxReady(TEN), objective: acceptedObj, tenantId: TEN });
    assert.equal(inputRes.status, "ADMITTED", JSON.stringify(inputRes.errors));
    const profile = { profileId: "prof-f83-real", name: "F83 real", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId), allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    const toolSet = new Set(profile.allowedTools);
    const caps = capabilityRefs(svc.data.operator, TEN);

    const callsBefore = svc.runtime.gateway.calls;
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: inputRes.input, objective: acceptedObj, principal: principal(TEN), traceId: `f83-real-${randomUUID()}`, profile });
    assert.equal(svc.runtime.gateway.calls, callsBefore + 1, "exactly ONE real governed planner inference");

    const accepted = acceptPlanFromReasoning({ proposal: res.proposal, objective: acceptedObj, reasoningInput: inputRes.input, availableToolIds: toolSet, principal: principal(TEN) });
    const mat = materializePlanFromAccepted({ plan: accepted.plan, capabilities: caps, objective: acceptedObj, reasoningInput: inputRes.input, principal: principal(TEN) });
    const callsAfterF82 = svc.runtime.gateway.calls;
    const auth = authorizeCandidate({ candidate: mat.candidate, policy: POLICY, acceptedPlan: accepted.plan, principal: principal(TEN) });
    assert.equal(svc.runtime.gateway.calls, callsAfterF82, "F81 + F82 + F83 make ZERO additional LLM calls");

    if (res.ok && res.proposal && accepted.ok && mat.ok) {
      assert.equal(auth.ok, true, JSON.stringify(auth.errors));
      assert.equal(auth.authorization.representation, "EXECUTION_AUTHORIZATION");
      assert.equal(auth.authorization.candidateId, mat.candidate.candidateId);
      assert.ok(["DENIED", "REQUIRES_APPROVAL", "AUTHORIZED"].includes(auth.authorization.decision));
      assert.ok(!("agentRunId" in auth.authorization) && !("run" in auth.authorization) && !("executionResult" in auth.authorization), "no AgentRun/execution — F83 stops at the decision");
    } else {
      assert.equal(auth.authorization, null, "a halted chain yields no decision");
      assert.equal(auth.ok, false, "F83 fabricates nothing from a halted F82");
    }
  });
});
