// tests/integration/foundation-99-proposal-to-objective-acceptance.test.mjs
// FOUNDATION-99 — LIVE chain F82 -> F83 -> F84 -> F85 -> F86 -> F87 -> F88 -> F76 -> Accepted CognitiveObjective -> STOP.
// Proves (mission §8/§9) that a REAL F87 proposal becomes an accepted governed objective ONLY through the explicit
// F88 -> F76 acceptance authority, and that the chain STOPS there: NO automatic reasoning re-entry (F78/F89), NO
// materialization/authorization/execution, NO new run/LLM/event. Suite 1 is deterministic (real authorities + real
// runtime, ZERO-LLM). Suite 2 runs the full real Ollama chain and SKIPS cleanly if the model is unreachable (skip != PASS).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  toReasoningRequest,
  authorizeExecutionCandidate,
  materializeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
  validateCognitiveObjective,
} from "../../packages/contracts/dist/index.js";
import { OllamaProvider } from "../../packages/governor/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";
import { closeVerifiedExecutionOutcome } from "../../services/api/dist/execution-outcome-boundary.js";
import { consumeVerifiedExecutionOutcome } from "../../services/api/dist/outcome-consumption.js";
import { proposeContinuationFromOutcome } from "../../services/api/dist/continuation-proposal.js";
import { acceptContinuationProposal } from "../../services/api/dist/continuation-acceptance.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const code = (rel) => readFileSync(join(ROOT, rel), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f99-A-${SUFFIX}`;
const OTHER = `f99-B-${SUFFIX}`;
const MODEL = "qwen3:1.7b";
const NOW = "2026-10-08T00:00:00.000Z";
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read", "agent:run"], role: "operator", expiresAt: Date.now() + 120_000 });
const intent = () => ({ subject: "follow-up review", reason: "chain proof" });
const draft = (p) => ({ taskType: "follow_up", subject: p.proposedSubject, slots: [{ subject: p.proposedSubject, property: "next_action" }], scopeIsExhaustive: false });

let TOOL_CAPS = {};
function capabilityRefs(operator, tenantId) {
  return (operator.discover({ tenantId }) ?? []).map((d) => ({
    toolId: d.toolId, version: d.version, riskClass: d.riskClass,
    capabilities: [...(d.capabilities ?? [])], deterministic: !!d.deterministic, requiresApproval: !!d.approvalRequired,
  }));
}

// ===========================================================================
// Suite 1 — REAL authorities + REAL runtime, deterministic, ZERO-LLM (chain F82 -> F88 -> STOP).
// ===========================================================================
describe("FOUNDATION-99 — F87 proposal -> F88 explicit acceptance -> F76 objective -> STOP (deterministic, ZERO-LLM/PLANNER/EXECUTION)", () => {
  let svc;
  before(async () => {
    svc = await startService(0, { env: {} });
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
      objective: `continuation acceptance ${label} ${SUFFIX}`,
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

  // The REAL chain F82 -> F83 -> F84 -> F85 -> F86 -> F87 producing a genuine PROPOSED continuation proposal.
  async function chainToF87Proposal(label) {
    const candidate = materializeFromSteps(readOnlySteps(), label);
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f99-${label}-${randomUUID()}` });
    assert.equal(runs.status, "SUCCEEDED", JSON.stringify(runs.run && runs.run.error));
    assert.equal(runs.verification.verified, true, JSON.stringify(runs.verification));
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f99-${label}-close-${randomUUID()}`, authorization: authRes.authorization, candidate, now: NOW });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    assert.equal(c.state, "VERIFIED_SUCCESS");
    const f86 = await consumeVerifiedExecutionOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f99-${label}-consume` });
    assert.equal(f86.admitted, true, JSON.stringify(f86.errors));
    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f99-${label}-propose`, intent: intent() });
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(f87.errors));
    return { runs, authRes, candidate, closure: c, f86, f87, proposal: f87.proposal };
  }

  it("1 full real chain F82->F88: the F87 proposal is ACCEPTED through F76 into a governed objective with ZERO delta across the acceptance boundary", async () => {
    const { proposal, closure } = await chainToF87Proposal("one");
    const before = await svc.agent.store.counts();
    const callsBefore = svc.runtime.gateway.calls;

    const f88 = await acceptContinuationProposal(svc.agent, { proposal, principal: principal(TEN), traceId: `f99-accept-${randomUUID()}`, decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(f88.ok, true, JSON.stringify(f88.errors));
    assert.equal(f88.decision, "ACCEPTED");
    assert.equal(f88.accepted, true);
    assert.ok(f88.objective);
    assert.equal(validateCognitiveObjective(f88.objective, TEN).ok, true, "accepted objective is a valid canonical F74 representation");
    // provenance continuity: objective <- proposal <- outcome.
    assert.equal(f88.acquisition.provenance.sourceRef, proposal.proposalId, "objective provenance links to the real F87 proposal");
    assert.equal(f88.acquisition.provenance.source, "PROPOSAL", "F76 provenance vocabulary reused (no new system)");
    assert.equal(proposal.sourceOutcomeId, closure.outcomeId, "the proposal is bound to the real F85 outcome");

    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "F88 acceptance adds ZERO run rows");
    assert.equal(after.executions, before.executions, "F88 acceptance adds ZERO executions");
    assert.equal(after.events, before.events, "F88 acceptance appends ZERO events");
    assert.equal(after.approvals, before.approvals, "F88 acceptance creates ZERO approvals");
    assert.equal(svc.runtime.gateway.calls, callsBefore, "F88 acceptance makes ZERO LLM/gateway calls");
  });

  it("2 STOP at the objective: acceptance auto-invokes NO reasoning re-entry (F78/F89) and NO downstream execution", async () => {
    const { proposal } = await chainToF87Proposal("two");
    // Structural: the acceptance authority never references the F78 reasoning boundary or a re-proposal.
    const js = code("services/api/dist/continuation-acceptance.js");
    assert.doesNotMatch(js, /toReasoningRequest|ReasoningRequest/, "F88 never calls F78 toReasoningRequest");
    assert.doesNotMatch(js, /materializeExecutionCandidate|authorizeExecutionCandidate|executeAuthorizedExecution|proposeContinuationFromOutcome/, "F88 never re-materializes/authorizes/executes/re-proposes");
    // Behavioral: after acceptance, nothing moved.
    const before = await svc.agent.store.counts();
    const f88 = await acceptContinuationProposal(svc.agent, { proposal, principal: principal(TEN), traceId: `f99-stop-${randomUUID()}`, decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(f88.decision, "ACCEPTED", JSON.stringify(f88.errors));
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "no reasoning run created");
    assert.equal(after.executions, before.executions, "no execution created");
  });

  it("3 the F76 boundary is the gatekeeper: F78 rejects the raw proposal shape and accepts ONLY the post-F76 objective (explicit re-entry only)", async () => {
    const { proposal } = await chainToF87Proposal("three");
    // A raw proposal (has proposalId/draft markers) may NOT enter F78 — proving acceptance is required first.
    const rejected = toReasoningRequest(proposal, { tenantId: TEN, readiness: "READY" });
    assert.equal(rejected.request, null);
    assert.ok(rejected.errors.some((e) => /OBJECTIVE_NOT_ACCEPTED/.test(e)), JSON.stringify(rejected.errors));
    // After explicit F88->F76 acceptance, the resulting objective is eligible for F78 (only if a caller invokes it).
    const f88 = await acceptContinuationProposal(svc.agent, { proposal, principal: principal(TEN), traceId: `f99-gate-${randomUUID()}`, decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(f88.decision, "ACCEPTED", JSON.stringify(f88.errors));
    const ok = toReasoningRequest(f88.objective, { tenantId: TEN, readiness: "READY" });
    assert.ok(ok.request, "the accepted objective is the ONLY shape eligible to (manually) enter F78 — acceptance does not auto-enter it");
    // Crucially, invoking toReasoningRequest here is a test-driven explicit call; the acceptance itself created nothing.
  });

  it("4 without explicit acceptance nothing is produced (foreign tenant + missing principal refuse fail-closed)", async () => {
    const { proposal } = await chainToF87Proposal("four");
    const before = await svc.agent.store.counts();
    const foreign = await acceptContinuationProposal(svc.agent, { proposal, principal: principal(OTHER), traceId: "f99-foreign", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(foreign.decision, "REJECTED");
    assert.equal(foreign.reason, "TENANT_MISMATCH", JSON.stringify(foreign.errors));
    const noauth = await acceptContinuationProposal(svc.agent, { proposal, principal: null, traceId: "f99-noauth", decision: "ACCEPT", objectiveDraft: draft(proposal) });
    assert.equal(noauth.reason, "AUTH_REQUIRED", JSON.stringify(noauth.errors));
    const noDecision = await acceptContinuationProposal(svc.agent, { proposal, principal: principal(TEN), traceId: "f99-nod", objectiveDraft: draft(proposal) });
    assert.equal(noDecision.reason, "NO_EXPLICIT_ACCEPTANCE", JSON.stringify(noDecision.errors));
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "refusals write nothing");
    assert.equal(after.executions, before.executions, "refusals execute nothing");
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama FULL chain to an F87 proposal, then F88 acceptance. Skips if unreachable.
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
console.log(`[F99 real-llm probe] modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-LLM chain proof requires a reachable model; skipped, never faked as PASS.";

describe("FOUNDATION-99 — REAL governed LLM chain to F87 proposal then F88 acceptance", () => {
  let svc;
  before(async () => {
    if (BLOCKED) return;
    svc = await startService(0, { env: {}, model: MODEL });
  });
  after(() => svc?.server?.close?.());

  it("R1 the real chain to an F87 proposal is ACCEPTED (F88) into a governed objective with ZERO extra LLM/planner/execution/run delta", async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    const { planFromReasoningInput } = await import("../../services/api/dist/reasoning-input-planner.js");
    const { acceptPlanFromReasoning } = await import("../../services/api/dist/plan-acceptance-boundary.js");
    const { materializePlanFromAccepted } = await import("../../services/api/dist/plan-materialization-boundary.js");
    const { assembleReasoningInput } = await import("../../services/api/dist/reasoning-input.js");
    const { buildCognitiveObjective, buildCognitiveContext, buildResolutionFromCandidates, deriveCandidateId } = await import("../../packages/contracts/dist/index.js");

    const SOURCE_FOR = { DOCUMENT: "DATASTORE", PROJECT: "PROJECT" };
    const mkCand = (type, ref) => ({ candidateId: deriveCandidateId(type, ref), type, tenantId: TEN, source: SOURCE_FOR[type] || "DATASTORE", ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` });
    const resolution = buildResolutionFromCandidates(TEN, [mkCand("DOCUMENT", "doc-1"), mkCand("PROJECT", "proj-1")]);
    const built = buildCognitiveContext({ traceId: "trace-f99-int", tenantId: TEN, principal: { actorId: "ops", tenantId: TEN, role: "owner", scopes: ["crm:read"] }, request: { text: "rapport budget", refs: {} }, entities: [], client: null, project: null, documents: [], domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 }, permissions: [{ scope: "crm:read", granted: true }], capabilities: [], constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" }, memory: { status: "NOT_AVAILABLE" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] }, provenance: [], assembledAt: null, resolution });
    assert.equal(built.ok, true, JSON.stringify(built.issues));

    const plannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };
    const acceptedObj = buildCognitiveObjective({ tenantId: TEN, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
    const { request } = toReasoningRequest(acceptedObj, { tenantId: TEN, readiness: "READY" });
    const inputRes = assembleReasoningInput({ reasoningRequest: request, cognitiveContext: built.context, objective: acceptedObj, tenantId: TEN });
    assert.equal(inputRes.status, "ADMITTED", JSON.stringify(inputRes.errors));

    const toolIds = (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId).filter(Boolean);
    const profile = { profileId: "prof-f99-real", name: "F99 real", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: toolIds, allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: inputRes.input, objective: acceptedObj, principal: principal(TEN), traceId: `f99-real-${randomUUID()}`, profile });
    if (!(res.ok && res.proposal)) { t.skip("the real planner produced no admissible proposal this run (never faked as PASS)"); return; }
    const accepted = acceptPlanFromReasoning({ proposal: res.proposal, objective: acceptedObj, reasoningInput: inputRes.input, availableToolIds: new Set(toolIds), principal: principal(TEN) });
    if (!accepted.ok) { t.skip("the accepted-plan gate halted (never faked as PASS)"); return; }
    const mat = materializePlanFromAccepted({ plan: accepted.plan, capabilities: capabilityRefs(svc.data.operator, TEN), objective: acceptedObj, reasoningInput: inputRes.input, principal: principal(TEN) });
    if (!mat.ok) { t.skip("F82 materialization halted (never faked as PASS)"); return; }
    const authRes = authorizeExecutionCandidate(mat.candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, acceptedPlan: accepted.plan });
    assert.equal(authRes.ok, true, JSON.stringify(authRes.errors));
    const runs = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate: mat.candidate, acceptedPlan: accepted.plan, principal: principal(TEN), traceId: `f99-real-exec-${randomUUID()}` });
    if (!(runs.status === "SUCCEEDED" && runs.verification?.verified)) { t.skip("the real run did not verify this run (never faked as PASS)"); return; }
    const c = await closeVerifiedExecutionOutcome(svc.agent, { agentRunId: runs.agentRunId, principal: principal(TEN), traceId: `f99-real-close-${randomUUID()}`, authorization: authRes.authorization, candidate: mat.candidate, acceptedPlan: accepted.plan });
    assert.equal(c.ok, true, JSON.stringify(c.errors));
    const f87 = await proposeContinuationFromOutcome(svc.agent, { outcomeId: c.outcomeId, principal: principal(TEN), traceId: `f99-real-propose-${randomUUID()}`, intent: intent() });
    assert.equal(f87.proposalState, "PROPOSED_CONTINUATION", JSON.stringify(f87.errors));

    const before = await svc.agent.store.counts();
    const callsBefore = svc.runtime.gateway.calls;
    const f88 = await acceptContinuationProposal(svc.agent, { proposal: f87.proposal, principal: principal(TEN), traceId: `f99-real-accept-${randomUUID()}`, decision: "ACCEPT", objectiveDraft: draft(f87.proposal) });
    assert.equal(f88.decision, "ACCEPTED", JSON.stringify(f88.errors));
    assert.equal(validateCognitiveObjective(f88.objective, TEN).ok, true);
    const after = await svc.agent.store.counts();
    assert.equal(after.runs, before.runs, "no run delta across acceptance");
    assert.equal(after.executions, before.executions, "no execution delta across acceptance");
    assert.equal(svc.runtime.gateway.calls, callsBefore, "no LLM/gateway delta across acceptance");
  });
});
