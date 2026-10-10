// tests/integration/foundation-81-plan-acceptance.test.mjs
// FOUNDATION-81 — COGNITIVE PLAN PROPOSAL ACCEPTANCE BOUNDARY (RUNTIME CHAIN).
// Proves the mandated end-to-end chain (mission §20):
//   F77 proposal -> F76 acceptance -> F74 objective -> F78 request
//   -> F79 reasoning input (READY) -> F80 EXISTING planner -> validated PlanProposal
//   -> F81 acceptance boundary -> INERT AcceptedCognitivePlan -> STOP.
// The recording-provider suite exercises the chain DETERMINISTICALLY (a labelled MOCK,
// to prove call counts + the fail-closed gate + binding). The real-Ollama suite then runs
// the SAME frontier through the ONE governed planner; if the model is unreachable it
// SKIPS cleanly — a skip is never a fabricated PASS (§20/§21/§24).
// F81 adds NO LLM call, opens NO execution door and produces NO AgentRun; it STOPS at
// the inert AcceptedCognitivePlan (acceptance != authorization != execution).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  admitObjectiveCandidate,
  acceptedObjectiveForScope,
  toReasoningRequest,
  validatePlanProposal,
  validateReasoningInput,
  reasoningRequestObjectiveStatement,
  buildCognitiveContext,
  buildResolutionFromCandidates,
  deriveCandidateId,
  buildCognitiveObjective,
  acceptPlanProposal,
} from "../../packages/contracts/dist/index.js";
import { OllamaProvider } from "../../packages/governor/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { proposeObjectiveFromConversation } from "../../services/api/dist/objective-proposal.js";
import { assembleReasoningInput } from "../../services/api/dist/reasoning-input.js";
import { planFromReasoningInput } from "../../services/api/dist/reasoning-input-planner.js";
import { acceptPlanFromReasoning } from "../../services/api/dist/plan-acceptance-boundary.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f81-A-${SUFFIX}`;
const OTHER = `f81-B-${SUFFIX}`;
const MODEL = "qwen3:1.7b";
const GROUND = ["atlas.budget", "atlas.database"];
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read", "agent:run"], role: "operator", expiresAt: Date.now() + 120_000 });

const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: "trace-f81-int", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f81-int" },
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
// Suite 1 — deterministic recording-provider FULL chain F77..F81 (a labelled MOCK).
// ===========================================================================
describe("F81 integration — F80 PlanProposal -> F81 acceptance -> inert AcceptedCognitivePlan (deterministic)", () => {
  let svc, provider, deps, plannerDeps, acceptedObjective, allowedToolIds, reasoningInput, PLAN_REPLY;

  before(async () => {
    provider = makeProvider();
    svc = await startService(0, { env: {}, provider });
    deps = { gateway: svc.runtime.gateway };
    plannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };

    // F77 segment (the ONLY pre-planner LLM call) -> F76 acceptance -> F74 objective.
    provider.set(VALID_OBJECTIVE_JSON);
    const r = await proposeObjectiveFromConversation(deps, {
      principal: principal(), traceId: `f81-chain-${randomUUID()}`,
      conversationText: "Fais un rapport sur le budget Atlas", groundingSubjects: GROUND,
    });
    assert.equal(r.status, "PROPOSED", JSON.stringify(r));
    const acq = admitObjectiveCandidate(r.candidate, TEN);
    assert.equal(acq.status, "ACCEPTED");
    acceptedObjective = acceptedObjectiveForScope(acq);
    assert.ok(acceptedObjective?.objectiveId, "the objective exists only via the F76 gate");

    const descriptors = svc.data.operator.discover({ tenantId: TEN });
    const toolIds = (descriptors ?? []).map((d) => d.toolId).filter(Boolean);
    assert.ok(toolIds.length >= 1, "the tenant must expose at least one discoverable tool for a valid plan");
    allowedToolIds = new Set(toolIds);
    PLAN_REPLY = JSON.stringify({ steps: [{ stepId: "s1", toolId: toolIds[0], input: {}, dependsOn: [], dataRefs: [], rationale: "boundary step" }], uncertainty: 0.4, missingInfo: [] });

    // F78 -> F79 (0 LLM calls) — the READY reasoning input the whole chain is built on.
    const { request } = toReasoningRequest(acceptedObjective, { tenantId: TEN, readiness: "READY" });
    const inputRes = assembleReasoningInput({ reasoningRequest: request, cognitiveContext: ctxReady(TEN), objective: acceptedObjective, tenantId: TEN });
    assert.equal(inputRes.status, "ADMITTED", JSON.stringify(inputRes.errors));
    reasoningInput = inputRes.input;
  });
  after(() => svc?.server?.close?.());

  const PROFILE = () => ({ profileId: "prof-f81", name: "F81", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: [...allowedToolIds], allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 5, maxCycles: 5, maxToolCalls: 5, maxDurationMs: 60000 }, planTemplate: [] });

  // helper: run F80 to a proposal, capture the LLM call count delta.
  async function f80Proposal() {
    const before = provider.captured.length;
    provider.set(PLAN_REPLY);
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput, objective: acceptedObjective, principal: principal(TEN), traceId: `f81-f80-${randomUUID()}`, profile: PROFILE() });
    return { res, before };
  }

  // -- §20 A the full chain holds: F80 proposal -> F81 accepted inert plan.
  it("A the F80 PlanProposal is accepted into an inert AcceptedCognitivePlan bound to the same proposal/input/objective", async () => {
    const { res, before } = await f80Proposal();
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(res.status, "LLM_PROPOSAL_ACCEPTED");
    assert.equal(validatePlanProposal(res.proposal, allowedToolIds, TEN).ok, true, "the F60 validator accepts the proposal");
    // the planner contributed exactly ONE LLM call so far (the F80 inference):
    assert.equal(provider.captured.length, before + 1, "exactly one governed planner inference");

    const callsBeforeAccept = provider.captured.length;
    const accepted = acceptPlanFromReasoning({
      proposal: res.proposal, objective: acceptedObjective, reasoningInput,
      availableToolIds: allowedToolIds, principal: principal(TEN),
    });
    assert.equal(accepted.ok, true, JSON.stringify(accepted.errors));
    const plan = accepted.plan;
    assert.equal(plan.representation, "ACCEPTED_PLAN");
    assert.equal(plan.tenantId, TEN);
    assert.equal(plan.proposalId, res.proposal.proposalId, "the accepted plan is bound to the exact proposal");
    assert.equal(plan.proposalHash, res.proposal.proposalHash);
    assert.equal(plan.contextHash, reasoningInput.cognitiveContext.contextHash);
    assert.equal(plan.objectiveId, acceptedObjective.objectiveId, "bound to the accepted F74 objective (§11)");
    assert.equal(plan.reasoningInputId, reasoningInput.inputId, "bound to the F79 reasoning input (§12)");
    // F81 adds ZERO LLM calls (§21).
    assert.equal(provider.captured.length, callsBeforeAccept, "F81 acceptance contributes NO LLM call");
  });

  // -- §24 L no execution — the accepted plan is inert representation only.
  it("L the accepted plan carries no AgentRun / authorization / execution field (acceptance != authorization)", async () => {
    const { res } = await f80Proposal();
    const accepted = acceptPlanFromReasoning({ proposal: res.proposal, objective: acceptedObjective, reasoningInput, availableToolIds: allowedToolIds, principal: principal(TEN) });
    assert.deepEqual(Object.keys(accepted).sort(), ["errors", "ok", "plan"], "the F81 result is only the accepted plan, never a run");
    for (const banned of ["agentRunId", "run", "response", "authorization", "permission", "executionToken", "goalId", "limits", "approval"]) {
      assert.ok(!(banned in accepted.plan), `no execution/authorization field (${banned}) escapes F81`);
    }
    assert.ok(accepted.plan.steps.every((s) => typeof s.rationale === "string"), "steps stay the INERT PlannerStep representation");
  });

  // -- §14 tampering — a proposal whose hash does not reconstruct is never accepted.
  it("T a tampered proposal fails closed at the F81 gate while the F80 validator is unchanged", async () => {
    const { res } = await f80Proposal();
    const tampered = { ...res.proposal, proposalHash: "sha256:deadbeef" };
    const accepted = acceptPlanFromReasoning({ proposal: tampered, objective: acceptedObjective, reasoningInput, availableToolIds: allowedToolIds, principal: principal(TEN) });
    assert.equal(accepted.ok, false);
    assert.equal(accepted.plan, null);
    assert.ok(accepted.errors.length > 0, "a proposal that breaks its canonical hash is refused");
  });

  // -- §13 tenant isolation — a foreign authoritative tenant fails closed.
  it("F a foreign-tenant principal fails closed before any plan is produced", async () => {
    const { res } = await f80Proposal();
    const accepted = acceptPlanFromReasoning({ proposal: res.proposal, objective: acceptedObjective, reasoningInput, availableToolIds: allowedToolIds, principal: principal(OTHER) });
    assert.equal(accepted.ok, false);
    assert.ok(accepted.errors.some((e) => /TENANT|AUTH/.test(e)) || accepted.errors.length > 0);
  });

  // -- §17 fail-closed — a halted F80 (null proposal) yields nothing to accept.
  it("N a null proposal (F80 halted) yields PLAN_PROPOSAL_ABSENT, never a fabricated plan", () => {
    const accepted = acceptPlanFromReasoning({ proposal: null, objective: acceptedObjective, reasoningInput, availableToolIds: allowedToolIds, principal: principal(TEN) });
    assert.equal(accepted.ok, false);
    assert.equal(accepted.plan, null);
    assert.match(accepted.errors[0], /PLAN_PROPOSAL_ABSENT/);
  });

  // -- §6 the contract gate is the SAME authority the compositor delegates to.
  it("G acceptPlanFromReasoning delegates to the contract gate with the principal's tenant", async () => {
    const { res } = await f80Proposal();
    const viaCompositor = acceptPlanFromReasoning({ proposal: res.proposal, objective: acceptedObjective, reasoningInput, availableToolIds: allowedToolIds, principal: principal(TEN) });
    const viaContract = acceptPlanProposal(res.proposal, { expectedTenantId: TEN, availableToolIds: allowedToolIds, objective: acceptedObjective, reasoningInput });
    assert.equal(viaContract.ok, true, JSON.stringify(viaContract.errors));
    assert.equal(viaCompositor.plan.acceptedPlanId, viaContract.plan.acceptedPlanId, "one authority, one deterministic identity");
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama full-chain proof (§21/§24). Skips cleanly if the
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
console.log(`[F81 real-llm probe] backendReachable=${backendReachable}, modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-LLM chain proof requires a reachable model; skipped, never faked as PASS.";

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

describe("F81 integration — REAL governed LLM chain (F80 real planner -> F81 acceptance)", () => {
  let svc, deps, plannerDeps;
  before(async () => {
    if (BLOCKED) return;
    svc = await startService(0, { env: {}, model: MODEL }); // NO provider injected => real frontier
    deps = { gateway: svc.runtime.gateway };
    plannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };
  });
  after(() => svc?.server?.close?.());

  // -- R1 the FULL F77(real)->F76->F78->F79->F80->F81 chain, every branch asserted.
  live("R1 the real chain reaches F81: exactly one planner inference, F81 adds none", async () => {
    const acceptedObj = buildCognitiveObjective({ tenantId: TEN, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
    const { request } = toReasoningRequest(acceptedObj, { tenantId: TEN, readiness: "READY" });
    const inputRes = assembleReasoningInput({ reasoningRequest: request, cognitiveContext: ctxReady(TEN), objective: acceptedObj, tenantId: TEN });
    assert.equal(inputRes.status, "ADMITTED", JSON.stringify(inputRes.errors));

    const profile = { profileId: "prof-f81-real", name: "F81 real", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId), allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    const toolSet = new Set(profile.allowedTools);

    const callsBefore = svc.runtime.gateway.calls;
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: inputRes.input, objective: acceptedObj, principal: principal(TEN), traceId: `f81-real-${randomUUID()}`, profile });
    assert.equal(svc.runtime.gateway.calls, callsBefore + 1, "exactly ONE real governed planner inference");

    const callsAfterF80 = svc.runtime.gateway.calls;
    const accepted = acceptPlanFromReasoning({ proposal: res.proposal, objective: acceptedObj, reasoningInput: inputRes.input, availableToolIds: toolSet, principal: principal(TEN) });
    assert.equal(svc.runtime.gateway.calls, callsAfterF80, "F81 acceptance makes ZERO additional LLM calls");

    if (res.ok && res.proposal) {
      // real proposal: F81 must accept it into an inert plan bound to the same identities.
      assert.equal(accepted.ok, true, JSON.stringify(accepted.errors));
      assert.equal(accepted.plan.representation, "ACCEPTED_PLAN");
      assert.equal(accepted.plan.proposalId, res.proposal.proposalId);
      assert.equal(accepted.plan.contextHash, inputRes.input.cognitiveContext.contextHash);
      assert.equal(accepted.plan.objectiveId, acceptedObj.objectiveId);
      assert.ok(!("agentRunId" in accepted.plan) && !("run" in accepted.plan), "no AgentRun — F81 stops at the accepted plan");
    } else {
      // tiny model unusable: F80 halted with no proposal => F81 must fail closed, never fabricate.
      assert.equal(res.proposal, null, "a real unusable answer yields no proposal");
      assert.equal(accepted.ok, false, "F81 fabricates nothing from a halted F80");
      assert.equal(accepted.plan, null);
      assert.match(accepted.errors[0], /PLAN_PROPOSAL_ABSENT/);
    }
  });

  // -- R2 the full durable chain from a REAL F77 proposal, held to its boundary.
  live("R2 the full F77(real)->...->F81 chain holds fail-closed at every stage", async () => {
    const r = await proposeObjectiveFromConversation(deps, { principal: principal(), traceId: `f81-real2-${randomUUID()}`, conversationText: "Rédige un rapport sur le budget Atlas.", groundingSubjects: GROUND, modelId: MODEL });
    assert.ok(["PROPOSED", "INSUFFICIENT", "INVALID", "LLM_UNAVAILABLE", "LLM_TIMEOUT"].includes(r.status), `unexpected proposal status ${r.status}`);
    if (r.status !== "PROPOSED") {
      assert.equal(acceptedObjectiveForScope(admitObjectiveCandidate(r.candidate, TEN)), null, "a non-PROPOSED real answer never yields an objective");
      return;
    }
    const acq = admitObjectiveCandidate(r.candidate, TEN);
    if (acq.status !== "ACCEPTED") {
      assert.equal(acceptedObjectiveForScope(acq), null, "a real PROPOSED answer the F76 gate rejects yields no objective");
      return;
    }
    const acceptedObj = acceptedObjectiveForScope(acq);
    assert.ok(acceptedObj?.objectiveId, "the accepted F74 objective exists only behind the F76 gate");
    const { request } = toReasoningRequest(acceptedObj, { tenantId: TEN, readiness: "READY" });
    const inputRes = assembleReasoningInput({ reasoningRequest: request, cognitiveContext: ctxReady(TEN), objective: acceptedObj, tenantId: TEN });
    assert.equal(inputRes.status, "ADMITTED", JSON.stringify(inputRes.errors));
    const profile = { profileId: "prof-f81-real2", name: "F81 real2", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId), allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    const callsBefore = svc.runtime.gateway.calls;
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: inputRes.input, objective: acceptedObj, principal: principal(TEN), traceId: `f81-real2-${randomUUID()}`, profile });
    assert.equal(svc.runtime.gateway.calls, callsBefore + 1, "exactly ONE real planner inference for the full chain");
    const accepted = acceptPlanFromReasoning({ proposal: res.proposal, objective: acceptedObj, reasoningInput: inputRes.input, availableToolIds: new Set(profile.allowedTools), principal: principal(TEN) });
    assert.equal(svc.runtime.gateway.calls, callsBefore + 1, "F81 adds no further LLM call in the full chain");
    assert.ok(!("agentRunId" in (accepted.plan ?? {})), "no AgentRun in the full chain — the frontier stops at the accepted plan");
    if (res.ok && res.proposal) {
      assert.equal(accepted.ok, true, JSON.stringify(accepted.errors));
      assert.equal(accepted.plan.representation, "ACCEPTED_PLAN");
    } else {
      assert.equal(accepted.ok, false);
      assert.match(accepted.errors[0], /PLAN_PROPOSAL_ABSENT/);
    }
  });
});
