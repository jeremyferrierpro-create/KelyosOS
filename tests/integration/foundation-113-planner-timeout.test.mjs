// tests/integration/foundation-113-planner-timeout.test.mjs
// FOUNDATION-113 — Configurable planner inference timeout (KELYOS_PLANNER_TIMEOUT_MS).
//
// Deterministic proof against the REAL authorities + in-memory runtime, using a
// labelled MOCK recording provider that captures the exact AIRequest.timeoutMs
// handed to the SINGLE governed AIGateway frontier. The frontier is the EXISTING
// F80 boundary `planFromReasoningInput` -> the shared core `proposeCognitivePlan`
// (services/api/src/cognitive-planner.ts), which now builds
// `timeoutMs: params.timeoutMs ?? DEFAULT_PLANNER_TIMEOUT_MS`.
//
// Proven (no model, no Ollama):
//   1 default 60_000 in effect when NO timeoutMs is supplied (backward compatible);
//   2 a configured value is TRANSMITTED through ReasoningPlanParams -> plannerParams
//     -> the outgoing AIRequest (the env reads at the composition root feed this same
//     param; the value itself is what the core must forward);
//   3/4 values outside the contract range 1000..300000 are refused FAIL-CLOSED by
//     validateAIRequest at the gateway: the provider is NEVER invoked and NO proposal
//     is fabricated (never a silent unlimited timeout, never a synthetic success);
//   5 a failed/timeout inference stays fail-closed (no proposal) and adds ZERO
//     execution-side movement (no auto-acceptance, no unauthorized execution).
//
// The mock NEVER satisfies the real-model criterion (that is proven separately in the
// FOUNDATION-113 real suite / live proof).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  buildCognitiveObjective,
  buildCognitiveContext,
  buildResolutionFromCandidates,
  deriveCandidateId,
  authorizeExecutionCandidate,
  materializeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
  validateCognitiveObjective,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { consumeVerifiedExecutionOutcome } from "../../services/api/dist/outcome-consumption.js";
import { proposeContinuationFromOutcome } from "../../services/api/dist/continuation-proposal.js";
import { acceptContinuationProposal } from "../../services/api/dist/continuation-acceptance.js";
import { reenterAcceptedObjectiveForReasoning } from "../../services/api/dist/reasoning-reentry.js";
import { materializeReentryReasoningInput } from "../../services/api/dist/reasoning-input-reentry.js";
import { planFromReasoningInput } from "../../services/api/dist/reasoning-input-planner.js";
import { DEFAULT_PLANNER_TIMEOUT_MS } from "../../services/api/dist/cognitive-planner.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f113-A-${SUFFIX}`;
const NOW = "2026-10-10T00:00:00.000Z";
const principal = () => ({ tenantId: TEN, actorId: "ops", scopes: ["memory:read", "agent:run"], role: "operator", expiresAt: Date.now() + 120_000 });
const intent = () => ({ subject: "follow-up review", reason: "timeout proof" });
const draft = (p) => ({ taskType: "follow_up", subject: p.proposedSubject, slots: [{ subject: p.proposedSubject, property: "next_action" }], scopeIsExhaustive: false });

let TOOL_CAPS = {};
const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DATASTORE", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
const cand = (type, ref) => ({ candidateId: deriveCandidateId(type, ref), type, tenantId: TEN, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` });

function baseDraft(overrides = {}) {
  return {
    traceId: "trace-f113", tenantId: TEN,
    principal: { actorId: "ops", tenantId: TEN, role: "owner", scopes: ["crm:read"] },
    request: { text: "timeout config proof", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [], domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f113" },
      { field: "tenantId", source: "AUTHENTICATED", kind: "FACT", ref: TEN },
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
function ctxReady() {
  const resolution = buildResolutionFromCandidates(TEN, [cand("DOCUMENT", "doc-1"), cand("PROJECT", "proj-1")]);
  const built = buildCognitiveContext(baseDraft({ resolution }));
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}
const capabilityRefs = () => (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => ({ toolId: d.toolId, version: d.version, riskClass: d.riskClass, capabilities: [...(d.capabilities ?? [])], deterministic: !!d.deterministic, requiresApproval: !!d.approvalRequired }));

// MOCK recording provider — captures the EXACT AIRequest.timeoutMs handed to the
// governed gateway. Optional `fail` mode simulates a failed/timeout inference.
let provider, svc, plannerDeps;
function makeProvider() {
  const requests = [];
  const state = { reply: "", fail: null };
  return {
    id: "ollama", capabilities: ["chat", "plan"], requests,
    set: (reply) => { state.reply = reply; },
    setFail: (err) => { state.fail = err; },
    clearFail: () => { state.fail = null; },
    async infer(req) {
      requests.push({ timeoutMs: req.timeoutMs, prompt: req.prompt ?? "" });
      if (state.fail) return { ok: false, error: state.fail };
      return { ok: true, outputRef: "ollama:rec", text: state.reply, usage: null };
    },
    async discover() { return ["qwen3:1.7b"]; },
    async status() { return { available: true, reason: "MOCK", installed: ["qwen3:1.7b"] }; },
  };
}
const lastTimeout = () => (provider.requests.length ? provider.requests[provider.requests.length - 1].timeoutMs : null);

function materializeFromSteps(steps, label) {
  const accepted = {
    acceptedPlanId: "", version: "f81.1", tenantId: TEN, proposalId: `prop_${SUFFIX}`, proposalHash: `proph_${SUFFIX}`,
    contextHash: `ctx_${label}`, objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
    objective: `reasoning input ${label} ${SUFFIX}`,
    steps: steps.map((s) => ({ stepId: s.stepId, toolId: s.requiredTool, input: s.inputs, dependsOn: s.dependencies, dataRefs: s.dataRefs, rationale: "timeout" })),
    uncertainty: null, missingInfo: [], provenance: { provider: "NONE", model: "NONE", modelVersion: "NONE", correlationId: "none", createdAt: null }, representation: "ACCEPTED_PLAN", acceptedPlanHash: "",
  };
  accepted.acceptedPlanHash = computeAcceptedPlanHash(accepted);
  accepted.acceptedPlanId = deriveAcceptedPlanId(accepted);
  const mat = materializeExecutionCandidate(accepted, { expectedTenantId: TEN, capabilities: capabilityRefs() });
  assert.equal(mat.ok, true, JSON.stringify(mat.errors));
  return mat.candidate;
}
const readOnlySteps = () => [
  { stepId: "s_clock", requiredTool: "clock.now", inputs: {}, dependencies: [], dataRefs: [] },
  { stepId: "s_health", requiredTool: "system.health", inputs: {}, dependencies: [], dataRefs: [] },
];

// a real F88->F89->F90 READY input (same proven chain as F102) to reach the planner.
async function chainToF90(label) {
  const candidate = materializeFromSteps(readOnlySteps(), label);
  const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
  assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
  const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(), traceId: `f113-${label}-${randomUUID()}` });
  assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
  const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(), traceId: `f113-${label}-close-${randomUUID()}`, authorization: authRes.authorization, candidate, now: NOW });
  assert.equal(c.ok, true, JSON.stringify(c.errors));
  const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(), traceId: `f113-${label}-consume` });
  assert.equal(f86.admitted, true, JSON.stringify(f86.errors));
  const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(), traceId: `f113-${label}-propose`, intent: intent() });
  assert.equal(f87.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(f87.errors));
  const f88 = await acceptContinuationProposal(svc.agent, { proposal: f87.proposal, principal: principal(), traceId: `f113-${label}-accept`, decision: "ACCEPT", objectiveDraft: draft(f87.proposal) });
  assert.equal(f88.decision, "ACCEPTED", JSON.stringify(f88.errors));
  assert.equal(validateCognitiveObjective(f88.objective, TEN).ok, true);
  const f89 = reenterAcceptedObjectiveForReasoning({ objective: f88.objective, principal: principal(), traceId: `f113-${label}-reenter`, provenance: f88.acquisition.provenance, readiness: "READY" });
  assert.equal(f89.outcome, "REENTERED", JSON.stringify(f89.errors));
  const f90 = materializeReentryReasoningInput({ reasoningRequest: f89.request, objective: f88.objective, cognitiveContext: ctxReady(), principal: principal(), traceId: `f113-${label}-f90` });
  assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));
  assert.equal(f90.input.readiness.state, "READY");
  return { objective: f88.objective, input: f90.input };
}

const PROFILE = () => ({ profileId: "prof-f113", name: "F113 timeout", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: discoverToolIds(), allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] });
function discoverToolIds() { return (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId).filter(Boolean); }
const readOnlyReply = () => JSON.stringify({ steps: [{ stepId: "s1", toolId: "clock.now", input: {}, dependsOn: [], dataRefs: [], rationale: "ro" }], uncertainty: 0.3, missingInfo: [] });

describe("FOUNDATION-113 — configurable planner timeout (transmission + bounds + fail-closed, deterministic)", () => {
  before(async () => {
    provider = makeProvider();
    svc = await startService(0, { env: {}, provider });
    plannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };
    for (const d of svc.data.operator.discover({ tenantId: TEN }) ?? []) {
      if (d.toolId === "clock.now" || d.toolId === "system.health") TOOL_CAPS[d.toolId] = [...(d.capabilities ?? [])];
    }
    assert.ok(TOOL_CAPS["clock.now"] && TOOL_CAPS["system.health"], "the read-only execution tools must be discoverable");
    assert.equal(DEFAULT_PLANNER_TIMEOUT_MS, 60_000, "the exported code default is unchanged at 60_000");
  });
  after(() => svc?.server?.close?.());

  it("1 NO timeoutMs supplied => the outgoing AIRequest uses the unchanged 60_000 default", async () => {
    const { objective, input } = await chainToF90("default");
    provider.set(readOnlyReply());
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: input, objective, principal: principal(), traceId: `f113-1-${randomUUID()}`, profile: PROFILE() });
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(lastTimeout(), 60_000, "default 60_000 forwarded to the governed request when unconfigured");
  });

  it("2 a configured timeoutMs is transmitted through the F80 boundary into the AIRequest", async () => {
    const { objective, input } = await chainToF90("override");
    provider.set(readOnlyReply());
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: input, objective, principal: principal(), traceId: `f113-2-${randomUUID()}`, profile: PROFILE(), timeoutMs: 120_000 });
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(lastTimeout(), 120_000, "the composition-root value reaches the governed request");
  });

  it("3 below-bound timeoutMs (999) is refused FAIL-CLOSED at the gateway: provider NOT called, no proposal", async () => {
    const { objective, input } = await chainToF90("lowbound");
    provider.set(readOnlyReply());
    const nBefore = provider.requests.length;
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: input, objective, principal: principal(), traceId: `f113-3-${randomUUID()}`, profile: PROFILE(), timeoutMs: 999 });
    assert.equal(res.ok, false, "an out-of-range timeout is never admitted");
    assert.equal(res.proposal, null, "no fabricated proposal");
    assert.equal(provider.requests.length, nBefore, "validateAIRequest rejected BEFORE any provider inference (fail-closed, not unlimited)");
    assert.ok(["LLM_UNAVAILABLE", "LLM_TIMEOUT", "REJECTED"].includes(res.status), `unexpected halt status ${res.status}`);
  });

  it("4 above-bound timeoutMs (300001) is refused FAIL-CLOSED at the gateway", async () => {
    const { objective, input } = await chainToF90("highbound");
    provider.set(readOnlyReply());
    const nBefore = provider.requests.length;
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: input, objective, principal: principal(), traceId: `f113-4-${randomUUID()}`, profile: PROFILE(), timeoutMs: 300_001 });
    assert.equal(res.ok, false);
    assert.equal(res.proposal, null);
    assert.equal(provider.requests.length, nBefore, "never a silent unlimited timeout");
    assert.ok(["LLM_UNAVAILABLE", "LLM_TIMEOUT", "REJECTED"].includes(res.status), `unexpected halt status ${res.status}`);
  });

  it("5 a failed/timeout inference stays fail-closed: no proposal + ZERO execution-side movement", async () => {
    const { objective, input } = await chainToF90("fail");
    provider.set(readOnlyReply());
    provider.setFail("OLLAMA_TIMEOUT");
    const before = await svc.agent.store.counts();
    const gwBefore = svc.runtime.gateway.calls;
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: input, objective, principal: principal(), traceId: `f113-5-${randomUUID()}`, profile: PROFILE(), timeoutMs: 120_000 });
    provider.clearFail();

    assert.equal(res.ok, false);
    assert.equal(res.proposal, null, "a timeout never yields a proposal, never auto-accepted");
    assert.equal(svc.runtime.gateway.calls, gwBefore + 1, "exactly ONE governed inference attempted");
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "ZERO run movement after a halted inference");
    assert.equal(after.executions, before.executions, "ZERO tool execution — never an unauthorized execution");
    assert.equal(after.approvals, before.approvals, "ZERO approvals — governance intact");
  });
});
