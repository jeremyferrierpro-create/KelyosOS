// tests/integration/foundation-79-reasoning-input.test.mjs
// FOUNDATION-79 — COGNITIVE REASONING INPUT ASSEMBLY & READINESS GATE (integration).
// Demonstrates the FULL mandated chain (mission §18):
//     F77 LLM proposal -> F76 acceptance -> F74 objective -> F78 reasoning request
//     -> F79 reasoning input (validated F56 context + F73 readiness gate)
//     -> existing planner boundary — WITHOUT any execution.
// The LLM is used ONLY in the F77 segment; F79 makes ZERO LLM calls (§13) and opens NO
// execution door. A recording fixture provider (explicitly a mock) proves the call count
// attributable to F79 is zero. A BLOCKED / INSUFFICIENT context NEVER reaches an
// admissible reasoning input (§6). No object is accepted until it passes the reused F76 gate.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  admitObjectiveCandidate,
  acceptedObjectiveForScope,
  toReasoningRequest,
  validateCognitiveObjective,
  reasoningRequestObjectiveStatement,
  buildCognitiveContext,
  buildResolutionFromCandidates,
  buildConflictView,
  deriveCandidateId,
  evaluateCognitiveContextReadiness,
  buildReasoningInput,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { proposeObjectiveFromConversation } from "../../services/api/dist/objective-proposal.js";
import {
  assembleReasoningInput,
  plannerInputFromReasoningInput,
} from "../../services/api/dist/reasoning-input.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f79-A-${SUFFIX}`;
const OTHER = `f79-B-${SUFFIX}`;
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read"], role: "viewer", expiresAt: Date.now() + 60_000 });
const GROUND = ["atlas.budget", "atlas.database"];
const VALID_JSON = JSON.stringify({ taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });

const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function assertion(ref, subject, property, value, tenantId) {
  return { ...cand("MEMORY", ref, tenantId), metadata: { kind: "FACT", subject, property, value } };
}
function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: "trace-f79-int", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f79-int" },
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

function makeProvider() {
  const captured = [];
  const state = { reply: "" };
  return {
    id: "ollama", capabilities: ["chat", "plan"], captured,
    set: (reply) => { state.reply = reply; },
    async infer(req) { captured.push(req.prompt ?? ""); return { ok: true, outputRef: "ollama:rec", text: state.reply, usage: null }; },
    async discover() { return ["qwen3:1.7b"]; },
    async status() { return { available: true, reason: "OK", installed: ["qwen3:1.7b"] }; },
  };
}

describe("F79 integration — accepted objective -> reasoning request -> reasoning input -> planner boundary (no execution)", () => {
  let svc, provider, deps;
  let acceptedObjective; // produced ONLY through F77(LLM)->F76(acceptance)->F74

  before(async () => {
    provider = makeProvider();
    svc = await startService(0, { env: {}, provider });
    deps = { gateway: svc.runtime.gateway };
    provider.set(VALID_JSON);
    const r = await proposeObjectiveFromConversation(deps, {
      principal: principal(), traceId: `f79-chain-${randomUUID()}`,
      conversationText: "Fais un rapport sur le budget Atlas", groundingSubjects: GROUND,
    });
    assert.equal(r.status, "PROPOSED", JSON.stringify(r));
    const acq = admitObjectiveCandidate(r.candidate, TEN);
    assert.equal(acq.status, "ACCEPTED");
    acceptedObjective = acceptedObjectiveForScope(acq);
    assert.ok(acceptedObjective?.objectiveId, "the accepted F74 objective exists only via the F76 gate");
  });
  after(() => svc?.server?.close?.());

  // -- §18 the full chain READY -> admitted input, 0 F79 LLM calls --------------------
  it("F78 request + validated READY context -> F79 admitted reasoning input, with 0 new LLM calls", () => {
    const callsBefore = provider.captured.length; // exactly 1: the F77 proposal
    assert.equal(callsBefore, 1, "only the F77 segment reached the LLM");

    const { request, errors } = toReasoningRequest(acceptedObjective, { tenantId: TEN, readiness: "READY" });
    assert.deepEqual(errors, [], "the accepted objective projects into a valid F78 request");

    const cognitiveContext = ctxReady(TEN);
    const res = assembleReasoningInput({ reasoningRequest: request, cognitiveContext, objective: acceptedObjective, tenantId: TEN });
    assert.equal(res.status, "ADMITTED", JSON.stringify(res.errors));
    assert.equal(res.input.tenantId, TEN);
    assert.equal(res.input.reasoningRequest.requestId, request.requestId, "F79 reuses the F78 request verbatim");
    assert.equal(res.input.cognitiveContext.contextHash, cognitiveContext.contextHash, "F79 reuses the F56 context verbatim");
    assert.equal(res.input.readiness.state, "READY", "the F73 readiness gate admitted READY");
    assert.equal(res.input.reasoningRequest.objectiveId, acceptedObjective.objectiveId, "the input is bound to the F74 accepted objective identity");
    assert.equal(validateCognitiveObjective(acceptedObjective, TEN).ok, true, "the objective stays tenant-valid");

    // transmit to the existing planner boundary (unchanged planner semantics)
    const plannerInput = plannerInputFromReasoningInput(res.input, acceptedObjective);
    assert.equal(plannerInput.objective, reasoningRequestObjectiveStatement(request), "planner gets the deterministic WHAT-to-solve statement");
    assert.equal(plannerInput.cognitiveObjective, acceptedObjective, "the accepted objective is re-attached as scope data");

    // F79 contributed ZERO LLM calls (§13).
    assert.equal(provider.captured.length, callsBefore, "F79 made no model call (NEW_LLM_CALLS=0)");
  });

  // -- §6 BLOCKED_CONFLICT never reaches an admissible reasoning input ----------------
  it("§6 a F73 BLOCKED_CONFLICT context is never admitted (readiness gate holds)", () => {
    const { request } = toReasoningRequest(acceptedObjective, { tenantId: TEN, readiness: "READY" });
    const blocked = ctxBlocked(TEN);
    const readiness = evaluateCognitiveContextReadiness(blocked, acceptedObjective);
    assert.equal(readiness.state, "BLOCKED_CONFLICT");
    const res = buildReasoningInput({ reasoningRequest: request, cognitiveContext: blocked, readiness, objective: acceptedObjective, tenantId: TEN });
    assert.equal(res.status, "BLOCKED_CONFLICT", "a relevant conflict blocks; never upgraded");
    assert.equal(res.input, null, "no admissible reasoning input for a blocked context");
  });

  // -- §10 a foreign-tenant reasoning input is impossible -----------------------------
  it("§10 a tenant-A request cannot be assembled with a tenant-B context / authority", () => {
    const { request } = toReasoningRequest(acceptedObjective, { tenantId: TEN, readiness: "READY" });
    const ctxB = ctxReady(OTHER);
    const rdyB = evaluateCognitiveContextReadiness(ctxB, acceptedObjective);
    const res = buildReasoningInput({ reasoningRequest: request, cognitiveContext: ctxB, readiness: rdyB, objective: acceptedObjective, tenantId: TEN });
    assert.equal(res.status, "REJECTED", "cross-tenant fusion is refused (§10)");
    assert.equal(res.input, null);
  });

  // -- §11 deterministic reconstruction, no new store ---------------------------------
  it("§11 the same reasoning input reconstructs a byte-identical reasoningInputHash (no new store)", () => {
    const { request } = toReasoningRequest(acceptedObjective, { tenantId: TEN, readiness: "READY" });
    const ctx = ctxReady(TEN);
    const rdy = evaluateCognitiveContextReadiness(ctx, acceptedObjective);
    const a = buildReasoningInput({ reasoningRequest: request, cognitiveContext: ctx, readiness: rdy, objective: acceptedObjective, tenantId: TEN }).input;
    const b = buildReasoningInput({ reasoningRequest: request, cognitiveContext: ctx, readiness: rdy, objective: acceptedObjective, tenantId: TEN }).input;
    assert.equal(a.reasoningInputHash, b.reasoningInputHash, "deterministic, time-independent identity");
    assert.equal(a.inputId, b.inputId);
  });
});
