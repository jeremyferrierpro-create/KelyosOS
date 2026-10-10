// tests/unit/foundation-91-planner-boundary.test.mjs
// FOUNDATION-91 — REASONING INPUT -> PLANNER BOUNDARY (isolated / recording gateway).
//
// F91 creates NO new planner boundary: the frontier is the EXISTING F80
// `planFromReasoningInput` (services/api/src/reasoning-input-planner.ts), which
// delegates to the SINGLE existing planner proposal core `proposeCognitivePlan`.
// This suite proves the FOUNDATION-91 concern specifically: that a REAL
// `ReasoningInput` produced by the F90 re-entry compositor
// (`materializeReentryReasoningInput` -> F79) is ADMISSIBLE to the existing
// boundary and drives it to a validated PlanProposal — with the readiness /
// tenant / principal / integrity gates held and ZERO execution / auto-acceptance.
//
// A RECORDING fake gateway stands in for the LLM here so the GATE logic + CALL
// COUNTS are proven WITHOUT a model — explicitly labelled as a mock (mission §11
// / §274: mocks are acceptable in ISOLATED unit tests when identified). The REAL
// governed Ollama chain is exercised in the integration suite; a skip there is
// never presented as a runtime PASS.
import test, { describe } from "node:test";
import assert from "node:assert/strict";

import {
  buildCognitiveObjective,
  computeObjectiveHash,
  toReasoningRequest,
  buildCognitiveContext,
  buildResolutionFromCandidates,
  buildConflictView,
  deriveCandidateId,
  evaluateCognitiveContextReadiness,
  computeReasoningInputHash,
  deriveReasoningInputId,
  validateReasoningInput,
  validatePlanProposal,
  planProposalIdFor,
  reasoningRequestObjectiveStatement,
} from "../../packages/contracts/dist/index.js";

import { materializeReentryReasoningInput } from "../../services/api/dist/reasoning-input-reentry.js";
import { planFromReasoningInput } from "../../services/api/dist/reasoning-input-planner.js";

const T = "f91-tenant-A";
const OTHER = "f91-tenant-B";
const SOURCE_FOR = {
  PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT",
  CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY",
};

function cand(type, ref, tenantId = T, o = {}) {
  return {
    candidateId: deriveCandidateId(type, ref), type, tenantId,
    source: o.source ?? SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5,
    lifecycle: null, provenance: `probe=${ref}`, ...(o.metadata ? { metadata: o.metadata } : {}),
  };
}
function assertion(ref, subject, property, value, tenantId = T) {
  return cand("MEMORY", ref, tenantId, { metadata: { kind: "FACT", subject, property, value } });
}
function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: "trace-f91-1", tenantId,
    principal: { actorId: "actor-1", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "hello", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f91-1" },
      { field: "tenantId", source: "AUTHENTICATED", kind: "FACT", ref: tenantId },
      { field: "principal", source: "AUTHENTICATED", kind: "FACT", ref: "actor-1" },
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
function groundedReadyContext(tenantId = T) {
  const resolution = buildResolutionFromCandidates(tenantId, [cand("DOCUMENT", "doc-1", tenantId), cand("PROJECT", "proj-1", tenantId)]);
  const built = buildCognitiveContext(baseDraft(tenantId, { resolution }));
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}
function validObjective(tenantId = T) {
  return buildCognitiveObjective({ tenantId, taskType: "budget_report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
}
const principal = (tenantId = T) => ({ tenantId, actorId: "ops", role: "operator", scopes: ["agent:run", "memory:read"] });

/** Produce a REAL ReasoningInput THROUGH the existing F90 re-entry compositor. */
function f90Input(tenantId = T) {
  const objective = validObjective(tenantId);
  const { request } = toReasoningRequest(objective, { tenantId, readiness: "READY" });
  assert.ok(request, "the F78 request projects");
  const cognitiveContext = groundedReadyContext(tenantId);
  const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective, cognitiveContext, principal: principal(tenantId), traceId: "f91-f90" });
  assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));
  assert.equal(f90.input.readiness.state, "READY", "the F90-produced input is READY (F79 admits only READY)");
  return { objective, request, cognitiveContext, input: f90.input, f90 };
}

/** Hand-craft a folded-hash-valid ReasoningInput with an arbitrary readiness so the
 *  F91 readiness gate is exercised independently of the F79 READY-only producer. */
function craftInput(reasoningRequest, cognitiveContext, readiness, tenantId) {
  const core = { tenantId, reasoningRequest, cognitiveContext, readiness };
  return { ...core, inputId: deriveReasoningInputId(core), reasoningInputHash: computeReasoningInputHash(core) };
}

// -- minimal fake planner deps: ONE recording gateway + a discover door (labelled MOCK).
const ALLOWED_TOOLS = ["clock.now", "system.health"];
const DESCRIPTORS = [
  { toolId: "clock.now", description: "read clock", riskClass: "L0", capabilities: ["clock.read"], requiredPermissions: [], approvalRequired: false },
  { toolId: "system.health", description: "health", riskClass: "L0", capabilities: ["system.read"], requiredPermissions: [], approvalRequired: false },
  { toolId: "danger.write", description: "not permitted", riskClass: "L3", capabilities: ["write"], requiredPermissions: [], approvalRequired: true },
];
const VALID_PLAN = JSON.stringify({ steps: [{ stepId: "s1", toolId: "clock.now", input: {}, dependsOn: [], dataRefs: [], rationale: "stamp start" }], uncertainty: 0.4, missingInfo: [] });
const HALLUCINATED_PLAN = JSON.stringify({ steps: [{ stepId: "s1", toolId: "evil.exfiltrate", input: {}, dependsOn: [], dataRefs: [], rationale: "steal" }], uncertainty: 0.1, missingInfo: [] });

function makeDeps({ reply = VALID_PLAN, throwOnRequest = false, gatewayOk = false } = {}) {
  const captured = [];
  const gateway = {
    providerId: "fake-provider",
    async request(req) {
      captured.push(req);
      if (throwOnRequest) throw new Error("boom");
      if (!gatewayOk) return { ok: false, verdict: { reason: "UNAVAILABLE" }, error: "model not installed" };
      return { ok: true, text: reply, record: { requestedModel: "fake-model" } };
    },
  };
  const deps = { agent: { operator: { discover: () => DESCRIPTORS } }, gateway };
  return { deps, captured };
}
const PROFILE = { profileId: "prof-f91", name: "F91 Boundary", purpose: "proves the boundary", capabilities: ["clock.read", "system.read"], constraints: ["tenant-bound"], allowedTools: ALLOWED_TOOLS, allowedScopes: [], riskPolicy: { maxRiskClass: "L0", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 5, maxCycles: 5, maxToolCalls: 5, maxDurationMs: 60000 }, planTemplate: [] };
// A gateway that SUCCEEDS (for the happy-path/guarding cases).
function makeOkDeps({ reply = VALID_PLAN } = {}) {
  const captured = [];
  const gateway = {
    providerId: "fake-provider",
    async request(req) { captured.push(req); return { ok: true, text: reply, record: { requestedModel: "fake-model" } }; },
  };
  return { deps: { agent: { operator: { discover: () => DESCRIPTORS } }, gateway }, captured };
}

/* ------------------------- A F90 -> F91 -> PlanProposal (§16 A) ------------- */
describe("F91-A a REAL F90-produced ReasoningInput drives the existing planner to a validated PlanProposal", () => {
  test("the F90 input is admissible; the boundary calls the core exactly once and returns the existing PlanProposal", async () => {
    const { objective, input } = f90Input();
    const { deps, captured } = makeOkDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: input, objective, principal: principal(T), traceId: "f91-a", profile: PROFILE });
    assert.equal(captured.length, 1, "the boundary made exactly ONE governed gateway call (planner_calls_delta = 1)");
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(res.status, "LLM_PROPOSAL_ACCEPTED");
    assert.ok(res.proposal, "a PlanProposal is produced by the existing contract");
    assert.equal(res.proposal.tenantId, T, "the proposal is tenant-bound to the principal");
    assert.equal(res.proposal.contextHash, input.cognitiveContext.contextHash, "the proposal is bound to the F90/F79 context hash");
    assert.equal(validatePlanProposal(res.proposal, new Set(ALLOWED_TOOLS), T).ok, true, "the reused F60 validator accepts the proposal (H)");
  });
});

/* ------------------------- G provenance preserved (§16 G) ------------------- */
describe("F91-G the F90 request/objective provenance survives into the planner binding", () => {
  test("the proposal objective is the deterministic F78 statement of the F90 input's request", async () => {
    const { objective, input } = f90Input();
    const { deps } = makeOkDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: input, objective, principal: principal(T), traceId: "f91-g", profile: PROFILE });
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(res.proposal.objective, reasoningRequestObjectiveStatement(input.reasoningRequest), "the planner objective is the reused F90 request projection (no rebuild)");
    assert.equal(input.reasoningRequest.objectiveHash, computeObjectiveHash(objective), "the F90 request still carries the F74 objective fingerprint");
  });
});

/* ------------------------- B absent / malformed input (§16 B) --------------- */
describe("F91-B an absent or malformed ReasoningInput is refused fail-closed (never calls the planner)", () => {
  test("a null input halts with zero gateway calls", async () => {
    const { objective } = f90Input();
    const { deps, captured } = makeOkDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: null, objective, principal: principal(T), traceId: "f91-b", profile: PROFILE });
    assert.equal(captured.length, 0, "the planner is NOT called for an absent input");
    assert.equal(res.ok, false);
    assert.equal(res.status, "REJECTED");
    assert.equal(res.proposal, null);
  });
  test("a non-object input halts fail-closed", async () => {
    const { objective } = f90Input();
    const { deps, captured } = makeOkDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: {}, objective, principal: principal(T), traceId: "f91-b2", profile: PROFILE });
    assert.equal(captured.length, 0);
    assert.equal(res.status, "REJECTED");
  });
});

/* ------------------------- C readiness gate before planning (§16 C) --------- */
describe("F91-C a non-READY F90-shape input never reaches the planner", () => {
  test("BLOCKED_CONFLICT is refused, never upgraded", async () => {
    const objective = validObjective();
    const { request } = toReasoningRequest(objective, { tenantId: T, readiness: "READY" });
    const assertions = [assertion("m-1", "atlas.budget", "total", 100), assertion("m-2", "atlas.budget", "total", 200)];
    const conflicts = buildConflictView(T, assertions);
    const built = buildCognitiveContext(baseDraft(T, { resolution: buildResolutionFromCandidates(T, assertions), conflicts, provenance: [...baseDraft(T).provenance, { field: "conflicts", source: "DERIVED", kind: "DERIVED", ref: `k=${conflicts.conflicts.length}` }] }));
    assert.equal(built.ok, true, JSON.stringify(built.issues));
    const readiness = evaluateCognitiveContextReadiness(built.context, objective);
    assert.equal(readiness.state, "BLOCKED_CONFLICT");
    const input = craftInput(request, built.context, readiness, T);
    const { deps, captured } = makeOkDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: input, objective, principal: principal(T), traceId: "f91-c", profile: PROFILE });
    assert.equal(captured.length, 0, "the planner/LLM is NOT called for a blocked input");
    assert.equal(res.status, "BLOCKED_CONFLICT", "the block is reported as itself, never upgraded (§5)");
    assert.equal(res.proposal, null);
  });
});

/* ------------------------- D foreign tenant (§16 D) ------------------------- */
describe("F91-D a foreign-tenant principal fails closed before the planner", () => {
  test("a tenant-A input under a tenant-B principal is REJECTED with zero calls", async () => {
    const { objective, input } = f90Input(T);
    const { deps, captured } = makeOkDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: input, objective, principal: principal(OTHER), traceId: "f91-d", profile: PROFILE });
    assert.equal(captured.length, 0);
    assert.equal(res.status, "REJECTED");
    assert.ok(res.errors.some((e) => /TENANT_MISMATCH/.test(e)), JSON.stringify(res.errors));
  });
});

/* ------------------------- E principal absent (§16 E) ----------------------- */
describe("F91-E an absent principal fails closed (AUTH_REQUIRED)", () => {
  test("no principal halts with zero gateway calls", async () => {
    const { objective, input } = f90Input();
    const { deps, captured } = makeOkDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: input, objective, principal: null, traceId: "f91-e", profile: PROFILE });
    assert.equal(captured.length, 0);
    assert.equal(res.status, "REJECTED");
    assert.ok(res.errors.some((e) => /AUTH_REQUIRED/.test(e)), JSON.stringify(res.errors));
  });
});

/* ------------------------- F integrity invalid (§16 F) ---------------------- */
describe("F91-F a tampered F90 input is refused before the planner", () => {
  test("a broken folded hash halts with zero gateway calls", async () => {
    const { objective, input } = f90Input();
    assert.equal(validateReasoningInput(input, T).ok, true, "the genuine F90 input validates first");
    const tampered = { ...input, reasoningInputHash: "0".repeat(64) };
    const { deps, captured } = makeOkDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: tampered, objective, principal: principal(T), traceId: "f91-f", profile: PROFILE });
    assert.equal(captured.length, 0, "a tampered input never reaches the planner");
    assert.equal(res.status, "REJECTED");
    assert.ok(res.errors.some((e) => /INPUT_HASH_MISMATCH|INPUT_ID_MISMATCH/.test(e)), JSON.stringify(res.errors));
  });
});

/* ------------------------- I invalid planner output (§16 I) ----------------- */
describe("F91-I an unusable or invalid planner result is refused, never a fabricated success", () => {
  test("a hallucinated tool is rejected by the reused F60 validator (no proposal invented)", async () => {
    const { objective, input } = f90Input();
    const { deps, captured } = makeOkDeps({ reply: HALLUCINATED_PLAN });
    const res = await planFromReasoningInput(deps, { reasoningInput: input, objective, principal: principal(T), traceId: "f91-i", profile: PROFILE });
    assert.equal(captured.length, 1, "the governed planner was invoked but its answer was invalid");
    assert.equal(res.ok, false);
    assert.equal(res.status, "LLM_SCHEMA_REJECTED");
    assert.equal(res.proposal, null, "an invalid proposal is never returned as a success");
  });
});

/* ------------------------- J/K no acceptance / no execution (§16 J/K) ------- */
describe("F91-J/K the boundary STOPS at the proposal — no auto-acceptance, no authorization, no execution", () => {
  test("the result shape is proposal-only — no acceptedPlan / plan / AgentRun / authorization field escapes", async () => {
    const { objective, input } = f90Input();
    const { deps } = makeOkDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: input, objective, principal: principal(T), traceId: "f91-jk", profile: PROFILE });
    assert.deepEqual(Object.keys(res).sort(), ["contextHash", "errors", "ok", "proposal", "status"], "the boundary returns a proposal DTO only");
    for (const banned of ["acceptedPlan", "plan", "agentRunId", "run", "response", "authorization", "candidate"]) {
      assert.ok(!(banned in res), `no acceptance/authorization/execution field (${banned}) escapes F91 (PLAN PROPOSAL != ACCEPTED PLAN §7)`);
    }
  });
});

/* ------------------------- L no loop / determinism (§16 L) ------------------ */
describe("F91-L no loop — one call per input and a deterministic reconstruction", () => {
  test("two boundary calls make exactly one gateway call each and reconstruct the same proposal identity", async () => {
    const { objective, input } = f90Input();
    const a = makeOkDeps();
    const b = makeOkDeps();
    const r1 = await planFromReasoningInput(a.deps, { reasoningInput: input, objective, principal: principal(T), traceId: "f91-l1", profile: PROFILE });
    const r2 = await planFromReasoningInput(b.deps, { reasoningInput: input, objective, principal: principal(T), traceId: "f91-l2", profile: PROFILE });
    assert.equal(a.captured.length, 1, "exactly one gateway call — no recursion / no retry loop (§10)");
    assert.equal(b.captured.length, 1);
    assert.equal(r1.proposal.contextHash, r2.proposal.contextHash, "the context binding is stable");
    assert.equal(r1.proposal.proposalId, planProposalIdFor({ tenantId: T, contextHash: input.cognitiveContext.contextHash, objective: r1.proposal.objective, steps: r1.proposal.steps }), "the proposal identity is deterministic over the reused input");
  });
});

/* ------------------------- M model unavailability (§16 M) ------------------- */
describe("F91-M model unavailability is treated explicitly, never as a fabricated proposal", () => {
  test("an unavailable gateway halts with LLM_UNAVAILABLE and null proposal", async () => {
    const { objective, input } = f90Input();
    const { deps, captured } = makeDeps({ gatewayOk: false });
    const res = await planFromReasoningInput(deps, { reasoningInput: input, objective, principal: principal(T), traceId: "f91-m", profile: PROFILE });
    assert.equal(captured.length, 1, "the governed planner was attempted (real frontier would be reached)");
    assert.equal(res.ok, false);
    assert.equal(res.status, "LLM_UNAVAILABLE", "unavailability is reported as itself (§169/§180)");
    assert.equal(res.proposal, null, "no fictional fallback proposal");
  });
});

/* ------------------------- N error handling (§16 N) ------------------------- */
describe("F91-N a planner/transport error halts fail-closed without bypassing governance", () => {
  test("a throwing gateway surfaces LLM_UNAVAILABLE with no proposal and no execution", async () => {
    const { objective, input } = f90Input();
    const { deps } = makeDeps({ throwOnRequest: true });
    const res = await planFromReasoningInput(deps, { reasoningInput: input, objective, principal: principal(T), traceId: "f91-n", profile: PROFILE });
    assert.equal(res.ok, false);
    assert.equal(res.status, "LLM_UNAVAILABLE");
    assert.equal(res.proposal, null);
    assert.ok(!("agentRunId" in res) && !("run" in res), "an error never opens an execution door (§9)");
  });
});

/* ------------------------- O planner/LLM call deltas (§16 O) ---------------- */
describe("F91-O the planner/LLM deltas are derived from the real path (admissible => 1, refused => 0)", () => {
  test("an admissible F90 input => 1 planner/LLM call; a refused input => 0", async () => {
    const { objective, input } = f90Input();
    const ok = makeOkDeps();
    await planFromReasoningInput(ok.deps, { reasoningInput: input, objective, principal: principal(T), traceId: "f91-o1", profile: PROFILE });
    assert.equal(ok.captured.length, 1, "llm_calls_delta = 1 for one admissible boundary call");
    const foreign = makeOkDeps();
    await planFromReasoningInput(foreign.deps, { reasoningInput: input, objective, principal: principal(OTHER), traceId: "f91-o2", profile: PROFILE });
    assert.equal(foreign.captured.length, 0, "llm_calls_delta = 0 when the gate refuses BEFORE the planner");
  });
});
