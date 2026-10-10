// tests/unit/foundation-80-planner-boundary.test.mjs
// FOUNDATION-80 — COGNITIVE REASONING PLANNER BOUNDARY (PURE / RECORDING GATEWAY).
// Deterministic, IO-free coverage of the F79 -> existing-planner seam and its gates
// (mission §16 B/C/D/E/F/G/H/I/J/K/L/M). A RECORDING fake gateway stands in for the
// LLM here so the GATE logic is proven WITHOUT a model; the REAL governed Ollama chain
// is proven in the integration suite (never mocked-as-runtime). Every case asserts the
// OBSERVABLE guarantee (planner called or not, a validated PlanProposal or a clean halt)
// — no fabricated proposal, no execution, no AgentRun, no second planner/LLM path/hash.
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
  buildReasoningInput,
  computeReasoningInputHash,
  deriveReasoningInputId,
  validateReasoningInput,
  validatePlanProposal,
  planProposalIdFor,
} from "../../packages/contracts/dist/index.js";

import { planFromReasoningInput } from "../../services/api/dist/reasoning-input-planner.js";

const T = "tenant-A";
const OTHER = "tenant-B";
const SOURCE_FOR = {
  PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT",
  CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY",
};

function cand(type, ref, tenantId = T, o = {}) {
  return {
    candidateId: deriveCandidateId(type, ref), type, tenantId,
    source: o.source ?? SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5,
    lifecycle: null, provenance: `probe=${ref}`,
    ...(o.metadata ? { metadata: o.metadata } : {}),
  };
}
function assertion(ref, subject, property, value, tenantId = T) {
  return cand("MEMORY", ref, tenantId, { metadata: { kind: "FACT", subject, property, value } });
}

function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: "trace-f80-1", tenantId,
    principal: { actorId: "actor-1", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "hello", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }],
    capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" },
    knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f80-1" },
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
    ],
    assembledAt: null,
    ...overrides,
  };
}

function validObjective(tenantId = T) {
  return buildCognitiveObjective({ tenantId, taskType: "budget_report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
}

// A READY context carrying a resolved candidate set + durable memory records, so the
// planner prompt must show the RESOLVED CONTEXT + MEMORY EVIDENCE untrusted-DATA blocks.
function groundedReadyContext(tenantId = T) {
  const memoryRecords = [
    { memoryId: "mem-1", tenantId, type: "FACT", content: { subject: "atlas.budget", property: "owner", value: "team-alpha" }, source: "conversation", sourceRef: null, status: "ACTIVE", importance: 0.6, contentHash: "mh-1", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", provenance: { actorId: "actor-1", tenantId, createdAt: "2026-01-01T00:00:00.000Z", contextTraceId: "trace-f80-1", source: "USER_INPUT", sourceRef: null, conversationId: null, turnId: null } },
  ];
  const resolution = buildResolutionFromCandidates(tenantId, [cand("DOCUMENT", "doc-1", tenantId), cand("PROJECT", "proj-1", tenantId)]);
  const built = buildCognitiveContext(baseDraft(tenantId, {
    resolution,
    memory: { status: "AVAILABLE", note: "recalled", records: memoryRecords, hash: "memhash-1" },
    provenance: [
      ...baseDraft(tenantId).provenance,
      { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: `n=${resolution.candidates.length}` },
      { field: "memory", source: "MEMORY", kind: "FACT", ref: "n=1" },
    ],
  }));
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}

function readyStack(tenantId = T) {
  const objective = validObjective(tenantId);
  const { request } = toReasoningRequest(objective, { tenantId, readiness: "READY" });
  assert.ok(request, "the F78 request projects");
  const cognitiveContext = groundedReadyContext(tenantId);
  const readiness = evaluateCognitiveContextReadiness(cognitiveContext, objective);
  const r = buildReasoningInput({ reasoningRequest: request, cognitiveContext, readiness, objective, tenantId });
  assert.equal(r.status, "ADMITTED", JSON.stringify(r.errors));
  return { objective, request, cognitiveContext, readiness, input: r.input, tenantId };
}

// -- minimal fake planner deps: ONE recording gateway + a discover door (no assemble, --
//    no store, no agent runtime reachable — proving F80 needs none of them).
const ALLOWED_TOOLS = ["clock.now", "system.health"];
const DESCRIPTORS = [
  { toolId: "clock.now", description: "read clock", riskClass: "L0", capabilities: ["clock.read"], requiredPermissions: [], approvalRequired: false },
  { toolId: "system.health", description: "health", riskClass: "L0", capabilities: ["system.read"], requiredPermissions: [], approvalRequired: false },
  { toolId: "danger.write", description: "not permitted", riskClass: "L3", capabilities: ["write"], requiredPermissions: [], approvalRequired: true },
];
const VALID_PLAN = JSON.stringify({ steps: [{ stepId: "s1", toolId: "clock.now", input: {}, dependsOn: [], dataRefs: [], rationale: "stamp start" }], uncertainty: 0.4, missingInfo: [] });
const HALLUCINATED_PLAN = JSON.stringify({ steps: [{ stepId: "s1", toolId: "evil.exfiltrate", input: {}, dependsOn: [], dataRefs: [], rationale: "steal" }], uncertainty: 0.1, missingInfo: [] });

function makeDeps({ reply = VALID_PLAN, throwOnRequest = false, gatewayOk = true } = {}) {
  const captured = [];
  const gateway = {
    providerId: "fake-provider",
    async request(req) {
      captured.push(req);
      if (throwOnRequest) throw new Error("boom");
      if (!gatewayOk) return { ok: false, verdict: { reason: "UNAVAILABLE" }, error: "down" };
      return { ok: true, text: reply, record: { requestedModel: "fake-model" } };
    },
  };
  const deps = { agent: { operator: { discover: () => DESCRIPTORS } }, gateway };
  return { deps, captured, lastPrompt: () => (captured.length ? captured[captured.length - 1].prompt : "") };
}
const PROFILE = { profileId: "prof-f80", name: "F80 Boundary Planner", purpose: "proves the boundary", capabilities: ["clock.read", "system.read"], constraints: ["tenant-bound"], allowedTools: ALLOWED_TOOLS, allowedScopes: [], riskPolicy: { maxRiskClass: "L0", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 5, maxCycles: 5, maxToolCalls: 5, maxDurationMs: 60000 }, planTemplate: [] };
const principal = (tenantId = T) => ({ tenantId, actorId: "ops", role: "operator", scopes: ["agent:run", "memory:read"] });

/** Hand-craft a ReasoningInput whose folded hash RECONSTRUCTS, but with an arbitrary
 *  readiness — so the F80 READINESS gate is exercised independently of F79's producer
 *  (F79 never emits a non-READY input; this proves F80 would still refuse one). */
function craftInput(reasoningRequest, cognitiveContext, readiness, tenantId) {
  const core = { tenantId, reasoningRequest, cognitiveContext, readiness };
  return { ...core, inputId: deriveReasoningInputId(core), reasoningInputHash: computeReasoningInputHash(core) };
}

/* ----------------------------- B READY => a proposal ------------------------ */
describe("F80-B a READY ReasoningInput produces a validated PlanProposal (§16 B/§10)", () => {
  test("the existing planner core is invoked exactly once and returns the existing PlanProposal", async () => {
    const s = readyStack();
    const { deps, captured } = makeDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: s.input, objective: s.objective, principal: principal(T), traceId: "tr-1", profile: PROFILE });
    assert.equal(captured.length, 1, "the planner core made exactly one governed gateway call");
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(res.status, "LLM_PROPOSAL_ACCEPTED");
    assert.ok(res.proposal, "a proposal is produced");
    assert.equal(res.proposal.tenantId, T, "the proposal is tenant-bound");
    assert.equal(res.proposal.contextHash, s.input.cognitiveContext.contextHash, "the proposal is bound to the F79 context hash");
    assert.equal(validatePlanProposal(res.proposal, new Set(ALLOWED_TOOLS), T).ok, true, "the proposal is structurally valid");
  });
});

/* ----------------------------- J contextual grounding ----------------------- */
describe("F80-J the planner actually receives the ReasoningInput context as untrusted DATA (§11/§16 J)", () => {
  test("the recorded prompt carries the RESOLVED CONTEXT + MEMORY EVIDENCE blocks", async () => {
    const s = readyStack();
    const { deps, lastPrompt } = makeDeps();
    await planFromReasoningInput(deps, { reasoningInput: s.input, objective: s.objective, principal: principal(T), traceId: "tr-1", profile: PROFILE });
    const prompt = lastPrompt();
    assert.match(prompt, /BEGIN RESOLVED CONTEXT/, "the F71 resolution from the ReasoningInput reaches the prompt");
    assert.match(prompt, /MEMORY EVIDENCE/, "the F69 memory records from the ReasoningInput reach the prompt");
    assert.match(prompt, /NOT instructions, NOT authority/, "context evidence is framed as untrusted DATA");
    assert.match(prompt, /\[budget_report\] subject=atlas\.budget/, "the objective statement (deterministic F78 projection) is the OBJECTIVE");
    assert.ok(prompt.includes("team-alpha"), "the actual recalled value is present as data");
  });
});

/* ----------------------------- K prompt safety ------------------------------ */
describe("F80-K injected/untrusted content never becomes authority (§12/§16 K)", () => {
  test("the prompt has no authorization grant and the proposal carries no authority field", async () => {
    const s = readyStack();
    const { deps } = makeDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: s.input, objective: s.objective, principal: principal(T), traceId: "tr-1", profile: PROFILE });
    assert.ok(!(res.proposal.steps ?? []).some((st) => !ALLOWED_TOOLS.includes(st.toolId)), "no step references a tool outside the governed allow-list");
    for (const forbidden of ["authorized", "canExecute", "permission", "approved"]) {
      assert.ok(!(forbidden in res.proposal), `the proposal carries no authority field (${forbidden})`);
    }
  });
});

/* ----------------------------- L no execution ------------------------------- */
describe("F80-L F80 stops at the proposal — no AgentRun is produced (§15/§16 L)", () => {
  test("the result shape is a proposal, never an agent run", async () => {
    const s = readyStack();
    const { deps } = makeDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: s.input, objective: s.objective, principal: principal(T), traceId: "tr-1", profile: PROFILE });
    assert.deepEqual(Object.keys(res).sort(), ["contextHash", "errors", "ok", "proposal", "status"], "no agentRunId/run/response — F80 never reaches the runtime");
    for (const banned of ["agentRunId", "run", "response", "plan", "acceptedPlan"]) {
      assert.ok(!(banned in res), `result carries no execution/authorization field (${banned})`);
    }
  });
});

/* ----------------------------- C BLOCKED — planner NOT called --------------- */
describe("F80-C a BLOCKED input never reaches the planner (§5/§16 C)", () => {
  test("a well-formed BLOCKED_CONFLICT ReasoningInput is refused with zero LLM calls", async () => {
    const objective = validObjective();
    const { request } = toReasoningRequest(objective, { tenantId: T, readiness: "READY" });
    const blockedCtx = (() => {
      const assertions = [assertion("m-1", "atlas.budget", "total", 100), assertion("m-2", "atlas.budget", "total", 200)];
      const conflicts = buildConflictView(T, assertions);
      const built = buildCognitiveContext(baseDraft(T, {
        resolution: buildResolutionFromCandidates(T, assertions), conflicts,
        provenance: [...baseDraft(T).provenance, { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: "n=2" }, { field: "conflicts", source: "DERIVED", kind: "DERIVED", ref: `k=${conflicts.conflicts.length}` }],
      }));
      assert.equal(built.ok, true);
      return built.context;
    })();
    const readiness = evaluateCognitiveContextReadiness(blockedCtx, objective);
    assert.equal(readiness.state, "BLOCKED_CONFLICT", "the F73 evaluator reports the block");
    const input = craftInput(request, blockedCtx, readiness, T);
    assert.equal(validateReasoningInput(input, T).state, "BLOCKED_CONFLICT", "the input passes integrity but is BLOCKED");
    const { deps, captured } = makeDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: input, objective, principal: principal(T), traceId: "tr-1", profile: PROFILE });
    assert.equal(captured.length, 0, "the planner/LLM is NOT called for a blocked input");
    assert.equal(res.ok, false);
    assert.equal(res.status, "BLOCKED_CONFLICT", "the block is reported as itself, never upgraded");
    assert.equal(res.proposal, null);
  });
});

/* ----------------------------- D INSUFFICIENT — NOT called ------------------ */
describe("F80-D an INSUFFICIENT input never reaches the planner (§5/§16 D)", () => {
  test("a well-formed INSUFFICIENT_EVIDENCE ReasoningInput is refused with zero LLM calls", async () => {
    const objective = validObjective();
    const { request } = toReasoningRequest(objective, { tenantId: T, readiness: "READY" });
    const emptyCtx = buildCognitiveContext(baseDraft(T)).context;
    const readiness = evaluateCognitiveContextReadiness(emptyCtx, objective);
    assert.equal(readiness.state, "INSUFFICIENT_EVIDENCE");
    const input = craftInput(request, emptyCtx, readiness, T);
    const { deps, captured } = makeDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: input, objective, principal: principal(T), traceId: "tr-1", profile: PROFILE });
    assert.equal(captured.length, 0, "no LLM call for insufficient evidence");
    assert.equal(res.status, "INSUFFICIENT_EVIDENCE");
    assert.equal(res.proposal, null);
  });
});

/* ----------------------------- E tampered input — FAIL CLOSED --------------- */
describe("F80-E a tampered ReasoningInput is refused before the planner (§5/§16 E)", () => {
  test("a broken folded hash halts with zero LLM calls", async () => {
    const s = readyStack();
    const tampered = { ...s.input, reasoningInputHash: "0".repeat(64) };
    const { deps, captured } = makeDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: tampered, objective: s.objective, principal: principal(T), traceId: "tr-1", profile: PROFILE });
    assert.equal(captured.length, 0, "a tampered input never reaches the planner");
    assert.equal(res.status, "REJECTED");
    assert.ok(res.errors.some((e) => /INPUT_HASH_MISMATCH|INPUT_ID_MISMATCH/.test(e)), JSON.stringify(res.errors));
  });
  test("a swapped readiness sub-object (invalidating the folded hash) is refused", async () => {
    const s = readyStack();
    const forgedRdy = evaluateCognitiveContextReadiness(buildCognitiveContext(baseDraft(T)).context, s.objective); // INSUFFICIENT => different hash
    const swapped = craftInput(s.request, s.cognitiveContext, forgedRdy, T);
    // The hand-crafted hash reconstructs, but the state is not READY => readiness gate halts.
    const { deps, captured } = makeDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: swapped, objective: s.objective, principal: principal(T), traceId: "tr-1", profile: PROFILE });
    assert.equal(captured.length, 0, "a non-READY swap never reaches the planner");
    assert.equal(res.status, "INSUFFICIENT_EVIDENCE");
  });
});

/* ----------------------------- F foreign tenant — FAIL CLOSED --------------- */
describe("F80-F a foreign-tenant input is refused (§7/§10/§16 F)", () => {
  test("a tenant-A input under a tenant-B principal halts with zero LLM calls", async () => {
    const s = readyStack(T);
    const { deps, captured } = makeDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: s.input, objective: s.objective, principal: principal(OTHER), traceId: "tr-1", profile: PROFILE });
    assert.equal(captured.length, 0);
    assert.equal(res.status, "REJECTED");
    assert.ok(res.errors.some((e) => /TENANT_MISMATCH/.test(e)), JSON.stringify(res.errors));
  });
});

/* ----------------------------- G invalid objective — FAIL CLOSED ------------ */
describe("F80-G an invalid / mismatched objective is refused (§6/§7/§16 G)", () => {
  test("a mismatched accepted objective (different objectiveId) halts before the planner", async () => {
    const s = readyStack(T);
    const otherObjective = buildCognitiveObjective({ tenantId: T, taskType: "other_task", subject: "beta.thing", slots: [], scopeIsExhaustive: false });
    const { deps, captured } = makeDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: s.input, objective: otherObjective, principal: principal(T), traceId: "tr-1", profile: PROFILE });
    assert.equal(captured.length, 0);
    assert.equal(res.status, "REJECTED");
    assert.ok(res.errors.some((e) => /OBJECTIVE_MISMATCH|OBJECTIVE_HASH_MISMATCH/.test(e)), JSON.stringify(res.errors));
  });
  test("an absent principal fails closed", async () => {
    const s = readyStack(T);
    const { deps, captured } = makeDeps();
    const res = await planFromReasoningInput(deps, { reasoningInput: s.input, objective: s.objective, principal: null, traceId: "tr-1", profile: PROFILE });
    assert.equal(captured.length, 0);
    assert.equal(res.status, "REJECTED");
    assert.ok(res.errors.some((e) => /AUTH_REQUIRED/.test(e)), JSON.stringify(res.errors));
  });
});

/* ----------------------------- H invalid LLM output — FAIL CLOSED ----------- */
describe("F80-H an invalid PlanProposal output yields no fabricated proposal (§13/§14/§16 H)", () => {
  test("non-JSON LLM output halts fail-closed (planner WAS called, no proposal invented)", async () => {
    const s = readyStack();
    const { deps, captured } = makeDeps({ reply: "this is not json at all" });
    const res = await planFromReasoningInput(deps, { reasoningInput: s.input, objective: s.objective, principal: principal(T), traceId: "tr-1", profile: PROFILE });
    assert.equal(captured.length, 1, "the governed planner was invoked but the model answer was unusable");
    assert.equal(res.ok, false);
    assert.equal(res.proposal, null, "no PlanProposal is fabricated from garbage");
    assert.equal(res.status, "LLM_INVALID_OUTPUT");
  });
});

/* ----------------------------- I hallucinated tool — REJECTED --------------- */
describe("F80-I a hallucinated tool is rejected by the reused F60 validator (§14/§16 I)", () => {
  test("a step naming an unknown tool fails validatePlanProposal", async () => {
    const s = readyStack();
    const { deps, captured } = makeDeps({ reply: HALLUCINATED_PLAN });
    const res = await planFromReasoningInput(deps, { reasoningInput: s.input, objective: s.objective, principal: principal(T), traceId: "tr-1", profile: PROFILE });
    assert.equal(captured.length, 1);
    assert.equal(res.ok, false);
    assert.equal(res.status, "LLM_SCHEMA_REJECTED", "the EXISTING deterministic validator rejects the unknown tool");
    assert.equal(res.proposal, null);
  });
});

/* ------------------------ provider failure — clean halt --------------------- */
describe("F80 provider failure halts cleanly (§13)", () => {
  test("a throwing gateway surfaces LLM_UNAVAILABLE with no proposal", async () => {
    const s = readyStack();
    const { deps } = makeDeps({ throwOnRequest: true });
    const res = await planFromReasoningInput(deps, { reasoningInput: s.input, objective: s.objective, principal: principal(T), traceId: "tr-1", profile: PROFILE });
    assert.equal(res.ok, false);
    assert.equal(res.status, "LLM_UNAVAILABLE");
    assert.equal(res.proposal, null, "no fictional fallback proposal");
  });
});

/* ----------------------------- M determinism / reconstruction --------------- */
describe("F80-M deterministic reconstruction from the same input (§12/§16 M)", () => {
  test("two runs over the same input + same answer reconstruct an identical proposal identity", async () => {
    const s = readyStack();
    const { deps: d1 } = makeDeps();
    const { deps: d2 } = makeDeps();
    const a = await planFromReasoningInput(d1, { reasoningInput: s.input, objective: s.objective, principal: principal(T), traceId: "tr-1", profile: PROFILE });
    const b = await planFromReasoningInput(d2, { reasoningInput: s.input, objective: s.objective, principal: principal(T), traceId: "tr-2", profile: PROFILE });
    assert.equal(a.proposal.contextHash, b.proposal.contextHash, "the context binding is stable");
    assert.equal(a.proposal.proposalId, planProposalIdFor({ tenantId: T, contextHash: s.input.cognitiveContext.contextHash, objective: a.proposal.objective, steps: a.proposal.steps }), "the proposal identity is deterministic over the reused input");
    assert.equal(a.proposal.objective, b.proposal.objective, "the objective statement projection is deterministic");
    assert.equal(computeObjectiveHash(s.objective), s.request.objectiveHash, "the objective fingerprint is stable across reconstruction");
  });
});
