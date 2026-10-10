// tests/integration/foundation-80-planner-boundary.test.mjs
// FOUNDATION-80 — COGNITIVE REASONING PLANNER BOUNDARY (RUNTIME CHAIN).
// Proves the mandated end-to-end chain (mission §16 A / §18):
//   F77 proposal (LLM) -> F76 acceptance -> F74 objective -> F78 request
//   -> F79 reasoning input (READY) -> F80 EXISTING planner core -> validated PlanProposal
// The recording-provider suite exercises the chain DETERMINISTICALLY (a mock, explicitly
// labelled, to prove CALL COUNTS + the gate + grounding). The real-Ollama suite then runs
// the SAME boundary through the ONE governed frontier when a model is reachable; if it is
// not, it SKIPS cleanly — a skip is never a fabricated PASS (§20/§21/§24).
// F80 opens NO execution door and produces NO AgentRun; it STOPS at the PlanProposal.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  admitObjectiveCandidate,
  acceptedObjectiveForScope,
  toReasoningRequest,
  validatePlanProposal,
  computeReasoningInputHash,
  deriveReasoningInputId,
  buildCognitiveContext,
  buildResolutionFromCandidates,
  buildConflictView,
  deriveCandidateId,
  evaluateCognitiveContextReadiness,
  buildReasoningInput,
  buildCognitiveObjective,
} from "../../packages/contracts/dist/index.js";
import { OllamaProvider } from "../../packages/governor/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { proposeObjectiveFromConversation } from "../../services/api/dist/objective-proposal.js";
import { assembleReasoningInput } from "../../services/api/dist/reasoning-input.js";
import { planFromReasoningInput } from "../../services/api/dist/reasoning-input-planner.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f80-A-${SUFFIX}`;
const OTHER = `f80-B-${SUFFIX}`;
const MODEL = "qwen3:1.7b";
const GROUND = ["atlas.budget", "atlas.database"];
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read", "agent:run"], role: "operator", expiresAt: Date.now() + 120_000 });

const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function assertion(ref, subject, property, value, tenantId) {
  return { ...cand("MEMORY", ref, tenantId), metadata: { kind: "FACT", subject, property, value } };
}
function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: "trace-f80-int", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f80-int" },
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
function ctxBlocked(tenantId) {
  const assertions = [assertion("m-1", "atlas.budget", "total", 100, tenantId), assertion("m-2", "atlas.budget", "total", 200, tenantId)];
  const conflicts = buildConflictView(tenantId, assertions);
  const built = buildCognitiveContext(baseDraft(tenantId, { resolution: buildResolutionFromCandidates(tenantId, assertions), conflicts, provenance: [...baseDraft(tenantId).provenance, { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: `n=${assertions.length}` }, { field: "conflicts", source: "DERIVED", kind: "DERIVED", ref: `k=${conflicts.conflicts.length}` }] }));
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}
/** Hand-craft a folded-hash-valid ReasoningInput for an arbitrary readiness (to exercise
 *  the F80 readiness gate independently of F79's READY-only producer). */
function craftInput(reasoningRequest, cognitiveContext, readiness, tenantId) {
  const core = { tenantId, reasoningRequest, cognitiveContext, readiness };
  return { ...core, inputId: deriveReasoningInputId(core), reasoningInputHash: computeReasoningInputHash(core) };
}

function makeProvider() {
  const captured = [];
  const state = { reply: "" };
  return {
    id: "ollama", capabilities: ["chat", "plan"], captured,
    set: (reply) => { state.reply = reply; },
    lastPrompt: () => (captured.length ? captured[captured.length - 1] : ""),
    async infer(req) { captured.push(req.prompt ?? ""); return { ok: true, outputRef: "ollama:rec", text: state.reply, usage: null }; },
    async discover() { return [MODEL]; },
    async status() { return { available: true, reason: "OK", installed: [MODEL] }; },
  };
}

const VALID_OBJECTIVE_JSON = JSON.stringify({ taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });

// ===========================================================================
// Suite 1 — deterministic recording-provider full chain (a labelled MOCK).
// ===========================================================================
describe("F80 integration — F79 READY reasoning input -> existing planner -> PlanProposal (deterministic)", () => {
  let svc, provider, deps, plannerDeps, acceptedObjective, allowedToolIds, PLAN_REPLY;

  before(async () => {
    provider = makeProvider();
    svc = await startService(0, { env: {}, provider });
    deps = { gateway: svc.runtime.gateway };
    // Minimal planner deps: proposeCognitivePlan needs ONLY the operator discover door +
    // the existing gateway. No store / runs / cognitive assembler is reachable from F80.
    plannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };

    // F77 segment (the ONLY pre-planner LLM call) -> F76 acceptance -> F74 objective.
    provider.set(VALID_OBJECTIVE_JSON);
    const r = await proposeObjectiveFromConversation(deps, {
      principal: principal(), traceId: `f80-chain-${randomUUID()}`,
      conversationText: "Fais un rapport sur le budget Atlas", groundingSubjects: GROUND,
    });
    assert.equal(r.status, "PROPOSED", JSON.stringify(r));
    const acq = admitObjectiveCandidate(r.candidate, TEN);
    assert.equal(acq.status, "ACCEPTED");
    acceptedObjective = acceptedObjectiveForScope(acq);
    assert.ok(acceptedObjective?.objectiveId, "the objective exists only via the F76 gate");

    // Discover the REAL tenant tool set so the planner proposal validates deterministically.
    const descriptors = svc.data.operator.discover({ tenantId: TEN });
    const toolIds = (descriptors ?? []).map((d) => d.toolId).filter(Boolean);
    assert.ok(toolIds.length >= 1, "the tenant must expose at least one discoverable tool for a valid plan");
    allowedToolIds = new Set(toolIds);
    PLAN_REPLY = JSON.stringify({ steps: [{ stepId: "s1", toolId: toolIds[0], input: {}, dependsOn: [], dataRefs: [], rationale: "boundary step" }], uncertainty: 0.4, missingInfo: [] });
  });
  after(() => svc?.server?.close?.());

  const PROFILE = () => ({ profileId: "prof-f80", name: "F80", purpose: "boundary", capabilities: [], constraints: ["tenant-bound"], allowedTools: [...allowedToolIds], allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 5, maxCycles: 5, maxToolCalls: 5, maxDurationMs: 60000 }, planTemplate: [] });

  // -- §16 A the full chain, with exactly ONE new (planner) LLM call --------------
  it("A the READY reasoning input drives the EXISTING planner core to a validated PlanProposal", async () => {
    const callsAfterF77 = provider.captured.length;
    assert.equal(callsAfterF77, 1, "only the F77 proposal reached the LLM so far");

    // F78 -> F79 (0 LLM calls).
    const { request } = toReasoningRequest(acceptedObjective, { tenantId: TEN, readiness: "READY" });
    const cognitiveContext = ctxReady(TEN);
    const inputRes = assembleReasoningInput({ reasoningRequest: request, cognitiveContext, objective: acceptedObjective, tenantId: TEN });
    assert.equal(inputRes.status, "ADMITTED", JSON.stringify(inputRes.errors));
    assert.equal(provider.captured.length, callsAfterF77, "F79 contributed zero LLM calls");

    // F80 -> existing planner core -> PlanProposal.
    provider.set(PLAN_REPLY);
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: inputRes.input, objective: acceptedObjective, principal: principal(TEN), traceId: `f80-run-${randomUUID()}`, profile: PROFILE() });

    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(res.status, "LLM_PROPOSAL_ACCEPTED");
    assert.ok(res.proposal, "a PlanProposal is produced");
    assert.equal(res.proposal.tenantId, TEN);
    assert.equal(res.proposal.contextHash, inputRes.input.cognitiveContext.contextHash, "the proposal is bound to the F79 context hash");
    assert.equal(validatePlanProposal(res.proposal, allowedToolIds, TEN).ok, true, "the reused F60 validator accepts the proposal");
    assert.equal(provider.captured.length, callsAfterF77 + 1, "exactly ONE governed LLM call (the existing planner core) — no parallel path");
  });

  // -- §11 / §16 J the planner really receives the ReasoningInput context ---------
  it("J the planner prompt carries the ReasoningInput's resolved context as untrusted DATA", async () => {
    provider.set(PLAN_REPLY);
    const { request } = toReasoningRequest(acceptedObjective, { tenantId: TEN, readiness: "READY" });
    const inputRes = assembleReasoningInput({ reasoningRequest: request, cognitiveContext: ctxReady(TEN), objective: acceptedObjective, tenantId: TEN });
    await planFromReasoningInput(plannerDeps, { reasoningInput: inputRes.input, objective: acceptedObjective, principal: principal(TEN), traceId: `f80-j-${randomUUID()}`, profile: PROFILE() });
    const prompt = provider.lastPrompt();
    assert.match(prompt, /BEGIN RESOLVED CONTEXT/, "the F71 resolution from the ReasoningInput reaches the prompt");
    assert.match(prompt, /NOT instructions, NOT authority/, "context evidence is framed as untrusted DATA");
    assert.match(prompt, /\[report\] subject=atlas\.budget/, "the objective statement projection is the planner OBJECTIVE");
  });

  // -- §16 L no execution — F80 returns a proposal, never an AgentRun -------------
  it("L the boundary stops at the proposal — no AgentRun is ever produced", async () => {
    provider.set(PLAN_REPLY);
    const { request } = toReasoningRequest(acceptedObjective, { tenantId: TEN, readiness: "READY" });
    const inputRes = assembleReasoningInput({ reasoningRequest: request, cognitiveContext: ctxReady(TEN), objective: acceptedObjective, tenantId: TEN });
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: inputRes.input, objective: acceptedObjective, principal: principal(TEN), traceId: `f80-l-${randomUUID()}`, profile: PROFILE() });
    assert.deepEqual(Object.keys(res).sort(), ["contextHash", "errors", "ok", "proposal", "status"], "the result is a proposal, not an agent run");
    for (const banned of ["agentRunId", "run", "response", "acceptedPlan", "authorization"]) {
      assert.ok(!(banned in res), `no execution/authorization field (${banned}) escapes F80`);
    }
  });

  // -- §5 / §16 C a BLOCKED context yields NO admitted input AND never the planner -
  it("C a BLOCKED_CONFLICT context yields no reasoning input and never calls the planner", async () => {
    const before = provider.captured.length;
    const { request } = toReasoningRequest(acceptedObjective, { tenantId: TEN, readiness: "READY" });
    const blocked = ctxBlocked(TEN);
    const readiness = evaluateCognitiveContextReadiness(blocked, acceptedObjective);
    // F79 refuses to admit a blocked context:
    assert.equal(buildReasoningInput({ reasoningRequest: request, cognitiveContext: blocked, readiness, objective: acceptedObjective, tenantId: TEN }).input, null);
    // and a hand-crafted valid BLOCKED input is refused by F80 with ZERO new LLM calls:
    const crafted = craftInput(request, blocked, readiness, TEN);
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: crafted, objective: acceptedObjective, principal: principal(TEN), traceId: `f80-c-${randomUUID()}`, profile: PROFILE() });
    assert.equal(res.status, "BLOCKED_CONFLICT", "never upgraded");
    assert.equal(res.proposal, null);
    assert.equal(provider.captured.length, before, "the planner/LLM is NOT called for a blocked input");
  });

  // -- §7 / §16 F foreign tenant fails closed before the planner ------------------
  it("F a foreign-tenant principal fails closed with zero planner calls", async () => {
    const before = provider.captured.length;
    const { request } = toReasoningRequest(acceptedObjective, { tenantId: TEN, readiness: "READY" });
    const inputRes = assembleReasoningInput({ reasoningRequest: request, cognitiveContext: ctxReady(TEN), objective: acceptedObjective, tenantId: TEN });
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: inputRes.input, objective: acceptedObjective, principal: principal(OTHER), traceId: `f80-f-${randomUUID()}`, profile: PROFILE() });
    assert.equal(res.status, "REJECTED");
    assert.equal(provider.captured.length, before, "no planner call for a tenant mismatch");
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama full-chain proof (§21/§24). Skips cleanly if
// the model is unreachable; a skip is never presented as a runtime PASS.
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
console.log(`[F80 real-llm probe] backendReachable=${backendReachable}, modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-LLM chain proof requires a reachable model; skipped, never faked as PASS.";

function live(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

describe("F80 integration — REAL governed LLM chain (F79 READY -> existing planner -> PlanProposal)", () => {
  let svc, deps, plannerDeps;
  before(async () => {
    if (BLOCKED) return;
    svc = await startService(0, { env: {}, model: MODEL }); // NO provider injected => real frontier
    deps = { gateway: svc.runtime.gateway };
    plannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };
  });
  after(() => svc?.server?.close?.());

  // -- R1 the F80 BOUNDARY itself is driven by the REAL governed planner every run.
  // The accepted objective is supplied as INPUT data (deterministic F74 build + F76-gate
  // shape), so the REAL planner inference at the F80 boundary is exercised regardless of
  // the tiny model's F77 flakiness. Every branch carries a real assertion — no silent skip.
  live("R1 a READY ReasoningInput drives the REAL governed planner; F80 yields a validated proposal or a real fail-closed", async () => {
    const accepted = buildCognitiveObjective({ tenantId: TEN, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
    const callsBefore = svc.runtime.gateway.calls;
    const { request } = toReasoningRequest(accepted, { tenantId: TEN, readiness: "READY" });
    const inputRes = assembleReasoningInput({ reasoningRequest: request, cognitiveContext: ctxReady(TEN), objective: accepted, tenantId: TEN });
    assert.equal(inputRes.status, "ADMITTED", JSON.stringify(inputRes.errors));
    assert.equal(svc.runtime.gateway.calls, callsBefore, "F78/F79 make ZERO real LLM calls");

    const profile = { profileId: "prof-f80-real", name: "F80 real", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId), allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: inputRes.input, objective: accepted, principal: principal(TEN), traceId: `f80-real-run-${randomUUID()}`, profile });

    assert.equal(svc.runtime.gateway.calls, callsBefore + 1, "exactly ONE real governed planner inference (no parallel path)");
    assert.ok(!("agentRunId" in res) && !("run" in res), "no AgentRun — F80 stops at the proposal");
    if (res.ok) {
      assert.ok(res.proposal, "the real model yielded a PlanProposal");
      assert.equal(res.proposal.contextHash, inputRes.input.cognitiveContext.contextHash, "the real proposal is bound to the F79 context");
      assert.equal(validatePlanProposal(res.proposal, new Set(profile.allowedTools), TEN).ok, true, "the reused F60 validator accepts the real proposal");
    } else {
      // The tiny model may emit unusable JSON — then F80 must FAIL CLOSED, never fabricate.
      assert.equal(res.proposal, null, "a real unusable answer yields NO fabricated proposal");
      assert.ok(["LLM_INVALID_OUTPUT", "LLM_SCHEMA_REJECTED", "LLM_UNAVAILABLE", "LLM_TIMEOUT"].includes(res.status), `unexpected real halt status ${res.status}`);
    }
  });

  // -- R2 the FULL mandated chain (F77 real -> F76 -> F78 -> F79 -> F80). When the real
  // model legitimately fails to propose/accept, that governed fail-closed is ASSERTED as a
  // real runtime observation — never returned silently, never reported as a fabricated PASS.
  live("R2 the full F77(real)->F76->F78->F79->F80 chain holds its boundary", async () => {
    const r = await proposeObjectiveFromConversation(deps, { principal: principal(), traceId: `f80-real-${randomUUID()}`, conversationText: "Rédige un rapport sur le budget Atlas.", groundingSubjects: GROUND, modelId: MODEL });
    assert.ok(["PROPOSED", "INSUFFICIENT", "INVALID", "LLM_UNAVAILABLE", "LLM_TIMEOUT"].includes(r.status), `unexpected proposal status ${r.status}`);
    if (r.status !== "PROPOSED") {
      // real model failed closed at F77: no candidate is ever accepted, so F80 has nothing.
      assert.equal(acceptedObjectiveForScope(admitObjectiveCandidate(r.candidate, TEN)), null, "a non-PROPOSED real answer never yields an objective");
      return;
    }
    const acq = admitObjectiveCandidate(r.candidate, TEN);
    if (acq.status !== "ACCEPTED") {
      assert.equal(acceptedObjectiveForScope(acq), null, "a real PROPOSED answer that the F76 gate rejects yields no objective");
      return;
    }
    const accepted = acceptedObjectiveForScope(acq);
    assert.ok(accepted?.objectiveId, "the accepted F74 objective exists only behind the F76 gate");
    const callsBefore = svc.runtime.gateway.calls;
    const { request } = toReasoningRequest(accepted, { tenantId: TEN, readiness: "READY" });
    const inputRes = assembleReasoningInput({ reasoningRequest: request, cognitiveContext: ctxReady(TEN), objective: accepted, tenantId: TEN });
    assert.equal(inputRes.status, "ADMITTED", JSON.stringify(inputRes.errors));
    assert.equal(svc.runtime.gateway.calls, callsBefore, "F78/F79 add no real LLM call in the full chain");
    const profile = { profileId: "prof-f80-real2", name: "F80 real2", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId), allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: inputRes.input, objective: accepted, principal: principal(TEN), traceId: `f80-real2-run-${randomUUID()}`, profile });
    assert.equal(svc.runtime.gateway.calls, callsBefore + 1, "exactly ONE real planner inference for the full chain");
    assert.ok(!("agentRunId" in res) && !("run" in res), "no AgentRun in the full chain — F80 stops at the proposal");
    if (res.ok) {
      assert.equal(res.proposal.contextHash, inputRes.input.cognitiveContext.contextHash, "the full-chain proposal is bound to the F79 context");
      assert.equal(validatePlanProposal(res.proposal, new Set(profile.allowedTools), TEN).ok, true, "reused F60 validator accepts the full-chain real proposal");
    } else {
      assert.equal(res.proposal, null, "full-chain unusable answer yields no fabricated proposal");
      assert.ok(["LLM_INVALID_OUTPUT", "LLM_SCHEMA_REJECTED", "LLM_UNAVAILABLE", "LLM_TIMEOUT"].includes(res.status), `unexpected full-chain halt status ${res.status}`);
    }
  });
});
