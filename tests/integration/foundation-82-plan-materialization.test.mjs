// tests/integration/foundation-82-plan-materialization.test.mjs
// FOUNDATION-82 — COGNITIVE PLAN MATERIALIZATION & EXECUTION READINESS BOUNDARY (RUNTIME CHAIN).
// Proves the mandated end-to-chain step (mission §17):
//   F77 proposal -> F76 acceptance -> F74 objective -> F78 request
//   -> F79 reasoning input (READY) -> F80 EXISTING planner -> validated PlanProposal
//   -> F81 acceptance boundary -> inert AcceptedCognitivePlan
//   -> F82 materialization/readiness -> INERT ExecutionCandidate -> STOP.
// The recording-provider suite exercises the chain DETERMINISTICALLY (a labelled MOCK, to
// prove call counts + the fail-closed gate + binding). The real-Ollama suite then runs the
// SAME frontier through the ONE governed planner; if the model is unreachable it SKIPS
// cleanly — a skip is never a fabricated PASS (§18/§21/§23).
// F82 adds NO LLM call, opens NO execution door, starts NO AgentRun, grants NO authorization;
// it STOPS at the inert ExecutionCandidate (materialization != readiness != authorization).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  admitObjectiveCandidate,
  acceptedObjectiveForScope,
  toReasoningRequest,
  validatePlanProposal,
  reasoningRequestObjectiveStatement,
  buildCognitiveContext,
  buildResolutionFromCandidates,
  deriveCandidateId,
  buildCognitiveObjective,
  acceptPlanProposal,
  materializeExecutionCandidate,
  computeExecutionCandidateHash,
  deriveExecutionCandidateId,
} from "../../packages/contracts/dist/index.js";
import { OllamaProvider } from "../../packages/governor/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { proposeObjectiveFromConversation } from "../../services/api/dist/objective-proposal.js";
import { assembleReasoningInput } from "../../services/api/dist/reasoning-input.js";
import { planFromReasoningInput } from "../../services/api/dist/reasoning-input-planner.js";
import { acceptPlanFromReasoning } from "../../services/api/dist/plan-acceptance-boundary.js";
import { materializePlanFromAccepted } from "../../services/api/dist/plan-materialization-boundary.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f82-A-${SUFFIX}`;
const OTHER = `f82-B-${SUFFIX}`;
const MODEL = "qwen3:1.7b";
const GROUND = ["atlas.budget", "atlas.database"];
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read", "agent:run"], role: "operator", expiresAt: Date.now() + 120_000 });

const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: "trace-f82-int", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f82-int" },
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
// The EXISTING capability model, projected into the caller-supplied references the F82
// gate consumes. This is NOT dynamic discovery-to-execute: F82 only verifies the step
// representation against references the caller already holds (§8).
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
// Suite 1 — deterministic recording-provider FULL chain F77..F82 (a labelled MOCK).
// ===========================================================================
describe("F82 integration — F81 AcceptedCognitivePlan -> F82 materialization -> inert ExecutionCandidate (deterministic)", () => {
  let svc, provider, deps, plannerDeps, acceptedObjective, allowedToolIds, reasoningInput, capabilities, PLAN_REPLY;

  before(async () => {
    provider = makeProvider();
    svc = await startService(0, { env: {}, provider });
    deps = { gateway: svc.runtime.gateway };
    plannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };

    // F77 segment (the ONLY pre-planner LLM call) -> F76 acceptance -> F74 objective.
    provider.set(VALID_OBJECTIVE_JSON);
    const r = await proposeObjectiveFromConversation(deps, {
      principal: principal(), traceId: `f82-chain-${randomUUID()}`,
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
    capabilities = capabilityRefs(svc.data.operator, TEN);
    PLAN_REPLY = JSON.stringify({ steps: [{ stepId: "s1", toolId: toolIds[0], input: {}, dependsOn: [], dataRefs: [], rationale: "boundary step" }], uncertainty: 0.4, missingInfo: [] });

    // F78 -> F79 (0 LLM calls) — the READY reasoning input the whole chain is built on.
    const { request } = toReasoningRequest(acceptedObjective, { tenantId: TEN, readiness: "READY" });
    const inputRes = assembleReasoningInput({ reasoningRequest: request, cognitiveContext: ctxReady(TEN), objective: acceptedObjective, tenantId: TEN });
    assert.equal(inputRes.status, "ADMITTED", JSON.stringify(inputRes.errors));
    reasoningInput = inputRes.input;
  });
  after(() => svc?.server?.close?.());

  const PROFILE = () => ({ profileId: "prof-f82", name: "F82", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: [...allowedToolIds], allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 5, maxCycles: 5, maxToolCalls: 5, maxDurationMs: 60000 }, planTemplate: [] });

  // helper: run F80 -> F81 to a valid accepted plan, capture the LLM call count.
  async function f81AcceptedPlan() {
    const before = provider.captured.length;
    provider.set(PLAN_REPLY);
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput, objective: acceptedObjective, principal: principal(TEN), traceId: `f82-f80-${randomUUID()}`, profile: PROFILE() });
    const accepted = acceptPlanFromReasoning({ proposal: res.proposal, objective: acceptedObjective, reasoningInput, availableToolIds: allowedToolIds, principal: principal(TEN) });
    return { res, accepted, before };
  }

  // -- §17 A the full chain holds: F81 accepted plan -> F82 inert ExecutionCandidate.
  it("A the F81 AcceptedCognitivePlan materializes into an inert ExecutionCandidate bound to the exact plan", async () => {
    const { res, accepted, before } = await f81AcceptedPlan();
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(accepted.ok, true, JSON.stringify(accepted.errors));
    assert.equal(provider.captured.length, before + 1, "exactly one governed planner inference up to F81");

    const callsBeforeF82 = provider.captured.length;
    const mat = materializePlanFromAccepted({ plan: accepted.plan, capabilities, objective: acceptedObjective, reasoningInput, principal: principal(TEN) });
    assert.equal(mat.ok, true, JSON.stringify(mat.errors));
    const candidate = mat.candidate;
    assert.equal(candidate.representation, "EXECUTION_CANDIDATE");
    assert.equal(candidate.tenantId, TEN);
    assert.equal(candidate.acceptedPlanId, accepted.plan.acceptedPlanId, "the candidate is bound to the exact accepted plan");
    assert.equal(candidate.acceptedPlanHash, accepted.plan.acceptedPlanHash);
    assert.equal(candidate.proposalId, accepted.plan.proposalId);
    assert.equal(candidate.contextHash, reasoningInput.cognitiveContext.contextHash);
    assert.equal(candidate.objectiveId, acceptedObjective.objectiveId);
    assert.ok(["READY", "PARTIAL", "NOT_READY"].includes(candidate.readiness), "readiness is a structural state, never an authorization");
    assert.ok(!/AUTHORIZED|ALLOWED/.test(JSON.stringify(candidate)), "materialization never emits an AUTHORIZED/ALLOWED state");
    // F82 adds ZERO LLM calls (§14/§18).
    assert.equal(provider.captured.length, callsBeforeF82, "F82 materialization contributes NO LLM call");
  });

  // -- §13/§22 L no execution — the candidate is inert representation only.
  it("L the ExecutionCandidate carries no AgentRun / authorization / execution field (materialization != authorization)", async () => {
    const { accepted } = await f81AcceptedPlan();
    const mat = materializePlanFromAccepted({ plan: accepted.plan, capabilities, objective: acceptedObjective, reasoningInput, principal: principal(TEN) });
    assert.deepEqual(Object.keys(mat).sort(), ["candidate", "errors", "ok"], "the F82 result is only the candidate, never a run");
    for (const banned of ["agentRunId", "run", "response", "authorization", "permission", "executionToken", "goalId", "limits", "approval", "scopeGrant", "grant"]) {
      assert.ok(!(banned in mat.candidate), `no execution/authorization field (${banned}) escapes F82`);
    }
    assert.ok(mat.candidate.steps.every((s) => typeof s.stepId === "string"), "steps stay the INERT MaterializedStep representation");
  });

  // -- §10 tenant isolation — a foreign authoritative tenant fails closed at the seam.
  it("F a foreign-tenant principal fails closed before any candidate is produced", async () => {
    const { accepted } = await f81AcceptedPlan();
    const mat = materializePlanFromAccepted({ plan: accepted.plan, capabilities, objective: acceptedObjective, reasoningInput, principal: principal(OTHER) });
    assert.equal(mat.ok, false);
    assert.equal(mat.candidate, null);
    assert.ok(mat.errors.some((e) => /TENANT/.test(e)) || mat.errors.length > 0);
  });

  // -- §15 fail-closed — a halted F81 (null accepted plan) yields nothing to materialize.
  it("N a null accepted plan (F81 halted) yields NO_ACCEPTED_PLAN, never a fabricated candidate", () => {
    const mat = materializePlanFromAccepted({ plan: null, capabilities, objective: acceptedObjective, reasoningInput, principal: principal(TEN) });
    assert.equal(mat.ok, false);
    assert.equal(mat.candidate, null);
    assert.match(mat.errors[0], /NO_ACCEPTED_PLAN/);
    const noPrincipal = materializePlanFromAccepted({ plan: null, capabilities, objective: acceptedObjective, reasoningInput, principal: null });
    assert.match(noPrincipal.errors[0], /AUTH_REQUIRED/);
  });

  // -- §11 tampering — a broken accepted-plan hash fails closed at the gate.
  it("T a tampered accepted plan fails closed at the F82 gate; the reused F81 integrity is unchanged", async () => {
    const { accepted } = await f81AcceptedPlan();
    const tampered = { ...accepted.plan, acceptedPlanHash: "sha256:deadbeef" };
    const mat = materializePlanFromAccepted({ plan: tampered, capabilities, objective: acceptedObjective, reasoningInput, principal: principal(TEN) });
    assert.equal(mat.ok, false);
    assert.equal(mat.candidate, null);
    assert.ok(mat.errors.some((e) => /ACCEPTED_PLAN_HASH_MISMATCH/.test(e)), JSON.stringify(mat.errors));
  });

  // -- §6 the contract gate is the SAME authority the compositor delegates to, deterministic identity.
  it("G materializePlanFromAccepted delegates to the contract gate with the principal's tenant (deterministic identity)", async () => {
    const { accepted } = await f81AcceptedPlan();
    const viaCompositor = materializePlanFromAccepted({ plan: accepted.plan, capabilities, objective: acceptedObjective, reasoningInput, principal: principal(TEN) });
    const viaContract = materializeExecutionCandidate(accepted.plan, { expectedTenantId: TEN, capabilities, objective: acceptedObjective, reasoningInput });
    assert.equal(viaContract.ok, true, JSON.stringify(viaContract.errors));
    assert.equal(viaCompositor.candidate.candidateId, viaContract.candidate.candidateId, "one authority, one deterministic identity");
    assert.equal(viaCompositor.candidate.candidateHash, viaContract.candidate.candidateHash);
    // recompute confirms no second hash authority: candidateHash/id reconstruct from the core.
    const core = { ...viaContract.candidate };
    delete core.candidateId; delete core.candidateHash;
    assert.equal(computeExecutionCandidateHash(core), viaContract.candidate.candidateHash);
    assert.equal(deriveExecutionCandidateId(core), viaContract.candidate.candidateId);
  });

  // -- §19 durability — deterministic reconstruction from the accepted plan alone.
  it("D a second materialization of the same accepted plan reconstructs the identical candidate (no store)", async () => {
    const { accepted } = await f81AcceptedPlan();
    const one = materializeExecutionCandidate(accepted.plan, { expectedTenantId: TEN, capabilities, objective: acceptedObjective, reasoningInput });
    const two = materializeExecutionCandidate(accepted.plan, { expectedTenantId: TEN, capabilities, objective: acceptedObjective, reasoningInput });
    assert.deepEqual(one.candidate, two.candidate, "durability = deterministic reconstruction, byte-identical");
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama full-chain proof (§18/§21). Skips cleanly if the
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
console.log(`[F82 real-llm probe] backendReachable=${backendReachable}, modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-LLM chain proof requires a reachable model; skipped, never faked as PASS.";

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

describe("F82 integration — REAL governed LLM chain (F80 real planner -> F81 -> F82 ExecutionCandidate)", () => {
  let svc, deps, plannerDeps;
  before(async () => {
    if (BLOCKED) return;
    svc = await startService(0, { env: {}, model: MODEL }); // NO provider injected => real frontier
    deps = { gateway: svc.runtime.gateway };
    plannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };
  });
  after(() => svc?.server?.close?.());

  // -- R1 the FULL F77(real)->...->F81->F82 chain: exactly one planner inference, F82 adds none.
  live("R1 the real chain reaches F82: exactly one planner inference, F82 materialization adds none", async () => {
    const acceptedObj = buildCognitiveObjective({ tenantId: TEN, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
    const { request } = toReasoningRequest(acceptedObj, { tenantId: TEN, readiness: "READY" });
    const inputRes = assembleReasoningInput({ reasoningRequest: request, cognitiveContext: ctxReady(TEN), objective: acceptedObj, tenantId: TEN });
    assert.equal(inputRes.status, "ADMITTED", JSON.stringify(inputRes.errors));

    const profile = { profileId: "prof-f82-real", name: "F82 real", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId), allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    const toolSet = new Set(profile.allowedTools);
    const caps = capabilityRefs(svc.data.operator, TEN);

    const callsBefore = svc.runtime.gateway.calls;
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: inputRes.input, objective: acceptedObj, principal: principal(TEN), traceId: `f82-real-${randomUUID()}`, profile });
    assert.equal(svc.runtime.gateway.calls, callsBefore + 1, "exactly ONE real governed planner inference");

    const callsAfterF80 = svc.runtime.gateway.calls;
    const accepted = acceptPlanFromReasoning({ proposal: res.proposal, objective: acceptedObj, reasoningInput: inputRes.input, availableToolIds: toolSet, principal: principal(TEN) });
    const mat = materializePlanFromAccepted({ plan: accepted.plan, capabilities: caps, objective: acceptedObj, reasoningInput: inputRes.input, principal: principal(TEN) });
    assert.equal(svc.runtime.gateway.calls, callsAfterF80, "F81 + F82 make ZERO additional LLM calls");

    if (res.ok && res.proposal && accepted.ok) {
      // real accepted plan: F82 must materialize it into an inert candidate bound to the same identities.
      assert.equal(mat.ok, true, JSON.stringify(mat.errors));
      assert.equal(mat.candidate.representation, "EXECUTION_CANDIDATE");
      assert.equal(mat.candidate.acceptedPlanId, accepted.plan.acceptedPlanId);
      assert.equal(mat.candidate.contextHash, inputRes.input.cognitiveContext.contextHash);
      assert.ok(!("agentRunId" in mat.candidate) && !("run" in mat.candidate) && !("authorization" in mat.candidate), "no AgentRun/authorization — F82 stops at the inert candidate");
      assert.ok(["READY", "PARTIAL", "NOT_READY"].includes(mat.candidate.readiness));
    } else {
      // tiny model unusable / F81 halted: F82 must fail closed, never fabricate.
      assert.equal(mat.candidate, null, "a halted chain yields no candidate");
      assert.equal(mat.ok, false, "F82 fabricates nothing from a halted F81");
    }
  });

  // -- R2 the full durable chain from a REAL F77 proposal, held to its boundary.
  live("R2 the full F77(real)->...->F81->F82 chain holds fail-closed at every stage", async () => {
    const r = await proposeObjectiveFromConversation(deps, { principal: principal(), traceId: `f82-real2-${randomUUID()}`, conversationText: "Rédige un rapport sur le budget Atlas.", groundingSubjects: GROUND, modelId: MODEL });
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
    const profile = { profileId: "prof-f82-real2", name: "F82 real2", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId), allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    const callsBefore = svc.runtime.gateway.calls;
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: inputRes.input, objective: acceptedObj, principal: principal(TEN), traceId: `f82-real2-${randomUUID()}`, profile });
    assert.equal(svc.runtime.gateway.calls, callsBefore + 1, "exactly ONE real planner inference for the full chain");
    const accepted = acceptPlanFromReasoning({ proposal: res.proposal, objective: acceptedObj, reasoningInput: inputRes.input, availableToolIds: new Set(profile.allowedTools), principal: principal(TEN) });
    const mat = materializePlanFromAccepted({ plan: accepted.plan, capabilities: capabilityRefs(svc.data.operator, TEN), objective: acceptedObj, reasoningInput: inputRes.input, principal: principal(TEN) });
    assert.equal(svc.runtime.gateway.calls, callsBefore + 1, "F81 + F82 add no further LLM call in the full chain");
    assert.ok(!("agentRunId" in (mat.candidate ?? {})) && !("authorization" in (mat.candidate ?? {})), "no AgentRun/authorization — the frontier stops at the inert candidate");
    if (res.ok && res.proposal && accepted.ok) {
      assert.equal(mat.ok, true, JSON.stringify(mat.errors));
      assert.equal(mat.candidate.representation, "EXECUTION_CANDIDATE");
    } else {
      assert.equal(mat.ok, false);
      assert.match(mat.errors[0], /NO_ACCEPTED_PLAN/);
    }
  });
});
