// tests/integration/foundation-84-authorized-execution.test.mjs
// FOUNDATION-84 — AUTHORIZED EXECUTION BOUNDARY (LIVE RUNTIME CHAIN).
// Proves the mandated end-to-chain step (mission §21): a valid F83 AUTHORIZED execution
// authorization is consumed by the EXISTING governed Agent Runtime to produce ONE real
// execution and a REAL, verifiable ExecutionProof — WITHOUT a second runtime, authority,
// autonomous loop, or business capability.
//
//   F81 accepted plan -> F82 materialize -> F83 authorize (REAL contract gate) -> AUTHORIZED
//     -> F84 authorized-execution boundary -> EXISTING runAgent -> real ExecutionProof -> STOP.
//
// Suite 1 is deterministic (real authorities + real runtime + in-memory backend, ZERO LLM):
// it builds a read-only READY candidate over real discoverable tools, authorizes it through
// the REAL F83 contract gate, then executes it through F84 -> the real governed runtime, and
// asserts a real COMPLETED ExecutionProof + verified outcome and a ZERO gateway-call delta.
// Suite 2 runs the FULL real governed Ollama chain F74..F83; if the model is unreachable it
// SKIPS cleanly — a skip is never presented as a runtime PASS (§24/§27).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  admitObjectiveCandidate,
  acceptedObjectiveForScope,
  toReasoningRequest,
  buildCognitiveContext,
  buildResolutionFromCandidates,
  deriveCandidateId,
  buildCognitiveObjective,
  authorizeExecutionCandidate,
  materializeExecutionCandidate,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
} from "../../packages/contracts/dist/index.js";
import { OllamaProvider } from "../../packages/governor/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { executeAuthorizedExecution } from "../../services/api/dist/authorized-execution-boundary.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f84-A-${SUFFIX}`;
const MODEL = "qwen3:1.7b";
const GROUND = ["atlas.budget", "atlas.database"];
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read", "agent:run"], role: "operator", expiresAt: Date.now() + 120_000 });

// ---- real discoverable read-only tool facts for a deterministic AUTHORIZED candidate ----
let TOOL_CAPS = {};
let TOOL_PERMS = [];

const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: "trace-f84-int", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f84-int" },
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
    capabilities: [...(d.capabilities ?? [])], deterministic: !!d.deterministic,
    requiresApproval: !!d.approvalRequired,
  }));
}

// ===========================================================================
// Suite 1 — REAL authorities + REAL runtime, deterministic, ZERO-LLM.
// ===========================================================================
describe("FOUNDATION-84 — F83 AUTHORIZED -> EXISTING runtime -> real ExecutionProof (deterministic, ZERO-LLM)", () => {
  let svc;
  before(async () => {
    svc = await startService(0, { env: {} }); // real frontier present but NEVER called by F84
    for (const d of svc.data.operator.discover({ tenantId: TEN }) ?? []) {
      if (d.toolId === "clock.now" || d.toolId === "system.health") {
        TOOL_CAPS[d.toolId] = [...(d.capabilities ?? [])];
        for (const p of d.requiredPermissions ?? []) if (!TOOL_PERMS.includes(p)) TOOL_PERMS.push(p);
      }
    }
    assert.ok(TOOL_CAPS["clock.now"] && TOOL_CAPS["system.health"], "the read-only execution tools must be discoverable");
  });
  after(() => svc?.server?.close?.());

  // Build a REAL inert F81 accepted plan over the read-only steps, then materialize it
  // through the REAL F82 authority (so the candidate + its integrity are genuinely derived).
  function materializeFromSteps(steps) {
    const accepted = {
      acceptedPlanId: "", version: "f81.1", tenantId: TEN, proposalId: `prop_${SUFFIX}`, proposalHash: `proph_${SUFFIX}`,
      contextHash: `ctx_${SUFFIX}`, objectiveId: null, objectiveHash: null, reasoningInputId: null, requestId: null,
      objective: `authorized execution ${SUFFIX}`,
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

  it("1 an AUTHORIZED F83 decision executes EXACTLY once through the real runtime with a real verified ExecutionProof and ZERO gateway calls", async () => {
    const candidate = materializeFromSteps(readOnlySteps());
    const authRes = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    assert.equal(authRes.ok, true, JSON.stringify(authRes.errors));
    assert.equal(authRes.authorization.decision, "AUTHORIZED", JSON.stringify(authRes.authorization.reasons));

    const callsBefore = svc.runtime.gateway.calls;
    const r = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate, principal: principal(TEN), traceId: `f84-1-${randomUUID()}` });
    const callsAfter = svc.runtime.gateway.calls;

    assert.equal(r.admitted, true, JSON.stringify(r.errors));
    assert.equal(r.executionCalls, 1);
    assert.equal(r.authorizationId, authRes.authorization.authorizationId);
    assert.equal(r.status, "SUCCEEDED", JSON.stringify(r.run && r.run.error));
    assert.equal(r.run.steps.length, 2);
    assert.ok(r.run.steps.every((s) => s.state === "COMPLETED"), "the real governed runtime really executed both steps");
    assert.equal(r.verification.verified, true, JSON.stringify(r.verification));
    assert.equal(r.executionProof.status, "COMPLETED");
    assert.equal(r.executionProof.tenantId, TEN);
    assert.equal(r.executionProof.finalized, true);
    assert.equal(r.run.provenance.noLlmUsed, true);
    // §19/§22 the authorized execution consumes ZERO LLM.
    assert.equal(callsAfter, callsBefore, "F84 makes ZERO gateway calls (LLM_calls_delta_F84 = 0)");
  });

  it("2 a DENIED decision from the REAL gate never reaches the runtime (executionCalls === 0)", async () => {
    // billing.void_draft is a real L4 tool; against an L2 ceiling the REAL F83 gate DENIES it.
    const step = [{ stepId: "s_void", stepType: "COGNITIVE_PLAN_STEP", requiredTool: "billing.void_draft", requiredCapabilities: TOOL_CAPS["billing.void_draft"] ?? ["billing.void"], inputs: { draftId: "d1" }, dependencies: [], dataRefs: [], riskClass: "L4", mutationPotential: "MUTATION_BEARING", materializationStatus: "READY" }];
    const candidate = materializeFromSteps(step);
    const denied = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L2", requireApprovalAboveRisk: null } });
    assert.equal(denied.authorization.decision, "DENIED", JSON.stringify(denied.authorization.reasons));
    const callsBefore = svc.runtime.gateway.calls;
    const r = await executeAuthorizedExecution(svc.agent, { authorization: denied.authorization, candidate, principal: principal(TEN), traceId: `f84-2-${randomUUID()}` });
    assert.equal(r.executionCalls, 0, "DENIED => NO EXECUTION");
    assert.equal(r.admitted, false);
    assert.equal(svc.runtime.gateway.calls, callsBefore, "a refusal never calls the LLM either");
  });

  it("3 re-running the same AUTHORIZED decision replays the SAME real AgentRun (idempotence, no re-execution)", async () => {
    const candidate = materializeFromSteps([readOnlySteps()[0]]);
    const a2 = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L0", requireApprovalAboveRisk: null } });
    const replayTrace = `f84-3-replay-${randomUUID()}`; // a STABLE traceId => a stable contextHash => one run
    const a = await executeAuthorizedExecution(svc.agent, { authorization: a2.authorization, candidate, principal: principal(TEN), traceId: replayTrace });
    const b = await executeAuthorizedExecution(svc.agent, { authorization: a2.authorization, candidate, principal: principal(TEN), traceId: replayTrace });
    assert.equal(a.status, "SUCCEEDED");
    assert.equal(b.agentRunId, a.agentRunId, "same authorization + same context => same content-addressed idempotent run");
    assert.equal(b.status, "SUCCEEDED");
  });
});

// ===========================================================================
// Suite 2 — REAL governed Ollama FULL chain F74..F83 -> F84. Skips if unreachable.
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
console.log(`[F84 real-llm probe] backendReachable=${backendReachable}, modelAvailable=${modelAvailable}`);
const BLOCKED = modelAvailable ? null : "BLOCKED — live Ollama/qwen3:1.7b unavailable; the real-LLM chain proof requires a reachable model; skipped, never faked as PASS.";

describe("FOUNDATION-84 — REAL governed LLM chain F74..F83 then F84 (AUTHORIZED -> real execution)", () => {
  let svc;
  before(async () => {
    if (BLOCKED) return;
    svc = await startService(0, { env: {}, model: MODEL });
  });
  after(() => svc?.server?.close?.());

  it("R1 the full real chain to F83 consumes ZERO extra LLM in F84; when AUTHORIZED it produces a real ExecutionProof", async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    const { proposeObjectiveFromConversation } = await import("../../services/api/dist/objective-proposal.js");
    const { assembleReasoningInput } = await import("../../services/api/dist/reasoning-input.js");
    const { planFromReasoningInput } = await import("../../services/api/dist/reasoning-input-planner.js");
    const { acceptPlanFromReasoning } = await import("../../services/api/dist/plan-acceptance-boundary.js");
    const { materializePlanFromAccepted } = await import("../../services/api/dist/plan-materialization-boundary.js");

    const deps = { gateway: svc.runtime.gateway };
    const plannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };
    const acceptedObj = buildCognitiveObjective({ tenantId: TEN, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
    const { request } = toReasoningRequest(acceptedObj, { tenantId: TEN, readiness: "READY" });
    const inputRes = assembleReasoningInput({ reasoningRequest: request, cognitiveContext: ctxReady(TEN), objective: acceptedObj, tenantId: TEN });
    assert.equal(inputRes.status, "ADMITTED", JSON.stringify(inputRes.errors));

    const descriptors = svc.data.operator.discover({ tenantId: TEN }) ?? [];
    const toolIds = descriptors.map((d) => d.toolId).filter(Boolean);
    const profile = { profileId: "prof-f84-real", name: "F84 real", purpose: "chain", capabilities: [], constraints: ["tenant-bound"], allowedTools: toolIds, allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: inputRes.input, objective: acceptedObj, principal: principal(TEN), traceId: `f84-real-${randomUUID()}`, profile });
    if (!(res.ok && res.proposal)) { t.skip("the real planner produced no admissible proposal this run (never faked as PASS)"); return; }
    const accepted = acceptPlanFromReasoning({ proposal: res.proposal, objective: acceptedObj, reasoningInput: inputRes.input, availableToolIds: new Set(toolIds), principal: principal(TEN) });
    if (!accepted.ok) { t.skip("the accepted-plan gate halted (never faked as PASS)"); return; }
    const mat = materializePlanFromAccepted({ plan: accepted.plan, capabilities: capabilityRefs(svc.data.operator, TEN), objective: acceptedObj, reasoningInput: inputRes.input, principal: principal(TEN) });
    if (!mat.ok) { t.skip("F82 materialization halted (never faked as PASS)"); return; }

    const callsBeforeF84 = svc.runtime.gateway.calls;
    const authRes = authorizeExecutionCandidate(mat.candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, acceptedPlan: accepted.plan });
    assert.equal(authRes.ok, true, JSON.stringify(authRes.errors));
    const decision = authRes.authorization.decision;
    const r = await executeAuthorizedExecution(svc.agent, { authorization: authRes.authorization, candidate: mat.candidate, acceptedPlan: accepted.plan, principal: principal(TEN), traceId: `f84-real-exec-${randomUUID()}` });
    assert.equal(svc.runtime.gateway.calls, callsBeforeF84, "F84 adds ZERO LLM calls regardless of the decision");
    if (decision === "AUTHORIZED") {
      assert.equal(r.admitted, true, JSON.stringify(r.errors));
      assert.equal(r.executionCalls, 1);
      // the real governed runtime may still fail-close a proposal (TOOL_NOT_AVAILABLE etc) — that is
      // honest; F84 never fabricates success. A SUCCEEDED run carries a real verified proof.
      if (r.status === "SUCCEEDED") {
        assert.equal(r.executionProof.status, "COMPLETED");
        assert.equal(r.verification.verified, true);
      } else {
        assert.equal(r.executionProof, r.run?.executionProof ?? null, "the boundary surfaces the runtime's real outcome, never a fabricated proof");
      }
    } else {
      assert.equal(r.executionCalls, 0, "a non-AUTHORIZED decision from the real gate never executes");
    }
  });
});
