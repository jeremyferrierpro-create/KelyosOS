// tests/unit/foundation-79-reasoning-input.test.mjs
// FOUNDATION-79 — COGNITIVE REASONING INPUT ASSEMBLY & READINESS GATE (PURE CONTRACT).
// Deterministic, IO-free coverage (mission §17 A–N):
//   A valid request + validated READY context => ADMITTED;
//   B non-accepted objective shape (candidate) => REJECTED (F76 bypass refused);
//   C forged objective / request-field tamper => REJECTED;
//   D authoritative tenant mismatch => REJECTED;
//   E context hash mismatch (tampered context) => REJECTED;
//   F foreign-tenant context => REJECTED (no cross-tenant fusion);
//   G fully foreign (tenant-B) evidence stack refused under tenant-A authority;
//   H readiness READY => ADMITTED (compositor assembleReasoningInput);
//   I readiness BLOCKED_CONFLICT => status BLOCKED_CONFLICT, input null (never upgraded);
//   J readiness INSUFFICIENT_EVIDENCE => status INSUFFICIENT_EVIDENCE, input null;
//   K same input => same reasoningInputHash (deterministic);
//   M change a significant element => different reasoningInputHash;
//   N absent objective => REJECTED; planner-input composition unchanged (historical).
// Synthetic candidate data ONLY — no provider, no server, no clock, no PostgreSQL,
// NO LLM. A ReasoningInput is never a plan, an authorization, or an execution (§2).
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
  // FOUNDATION-79 surface -----------------------------------------------------
  buildReasoningInput,
  computeReasoningInputHash,
  deriveReasoningInputId,
  REASONING_INPUT_VERSION,
} from "../../packages/contracts/dist/index.js";

import {
  assembleReasoningInput,
  plannerInputFromReasoningInput,
} from "../../services/api/dist/reasoning-input.js";

const T = "tenant-A";
const OTHER = "tenant-B";
const SOURCE_FOR = {
  PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT",
  CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY",
};

function cand(type, ref, tenantId = T, o = {}) {
  return {
    candidateId: deriveCandidateId(type, ref),
    type,
    tenantId,
    source: o.source ?? SOURCE_FOR[type],
    ref,
    dedupRef: ref,
    relevance: 0.5,
    lifecycle: null,
    provenance: `probe=${ref}`,
    ...(o.metadata ? { metadata: o.metadata } : {}),
  };
}
function assertion(ref, subject, property, value, tenantId = T) {
  return cand("MEMORY", ref, tenantId, { metadata: { kind: "FACT", subject, property, value } });
}

function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: "trace-f79-1",
    tenantId,
    principal: { actorId: "actor-1", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "hello", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [
      { kind: "client", id: null, resolved: false },
      { kind: "project", id: null, resolved: false },
      { kind: "document", id: null, resolved: false },
    ],
    client: null,
    project: null,
    documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }],
    capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" },
    knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f79-1" },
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
  return buildCognitiveObjective({
    tenantId,
    taskType: "budget_report",
    subject: "atlas.budget",
    slots: [{ subject: "atlas.budget", property: "total" }],
    scopeIsExhaustive: true,
  });
}

/** A valid tenant-context carrying surviving non-conflicting evidence (=> READY). */
function readyContext(tenantId = T) {
  const resolution = buildResolutionFromCandidates(tenantId, [cand("DOCUMENT", "doc-1", tenantId), cand("PROJECT", "proj-1", tenantId)]);
  const built = buildCognitiveContext(baseDraft(tenantId, {
    resolution,
    provenance: [...baseDraft(tenantId).provenance, { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: `n=${resolution.candidates.length}` }],
  }));
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}
/** A valid context carrying a conflict relevant to the objective (=> BLOCKED). */
function blockedContext() {
  const assertions = [assertion("m-1", "atlas.budget", "total", 100), assertion("m-2", "atlas.budget", "total", 200)];
  const conflicts = buildConflictView(T, assertions);
  const built = buildCognitiveContext(baseDraft(T, {
    resolution: buildResolutionFromCandidates(T, assertions),
    conflicts,
    provenance: [
      ...baseDraft(T).provenance,
      { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: `n=${assertions.length}` },
      { field: "conflicts", source: "DERIVED", kind: "DERIVED", ref: `k=${conflicts.conflicts.length}` },
    ],
  }));
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}
/** A valid context with NO evidence (=> INSUFFICIENT_EVIDENCE). */
function emptyContext() {
  const built = buildCognitiveContext(baseDraft(T));
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}

function readyStack(tenantId = T) {
  const objective = validObjective(tenantId);
  const { request } = toReasoningRequest(objective, { tenantId, readiness: "READY" });
  assert.ok(request, "the F78 request projects");
  const cognitiveContext = readyContext(tenantId);
  const readiness = evaluateCognitiveContextReadiness(cognitiveContext, objective);
  return { objective, request, cognitiveContext, readiness, tenantId };
}

const ALLOWED_KEYS = ["inputId", "tenantId", "reasoningRequest", "cognitiveContext", "readiness", "reasoningInputHash"];

/* ------------------------- A / H the happy path (§4/§6) -------------------- */
describe("F79-A the READY assembly is admitted and inert (§4/§6)", () => {
  test("valid request + validated READY context => ADMITTED with a minimal, non-authority shape", () => {
    const s = readyStack();
    const r = buildReasoningInput({ reasoningRequest: s.request, cognitiveContext: s.cognitiveContext, readiness: s.readiness, objective: s.objective, tenantId: s.tenantId });
    assert.equal(r.status, "ADMITTED", JSON.stringify(r.errors));
    assert.ok(r.input, "an input is produced for READY");
    assert.deepEqual(Object.keys(r.input).sort(), [...ALLOWED_KEYS].sort(), "exactly the minimal ReasoningInput fields");
    assert.equal(r.input.tenantId, T);
    assert.equal(r.input.reasoningRequest.requestId, s.request.requestId, "the F78 request is reused verbatim");
    assert.equal(r.input.cognitiveContext.contextHash, s.cognitiveContext.contextHash, "the F56 context is reused verbatim");
    assert.equal(r.input.readiness.readinessHash, s.readiness.readinessHash, "the F73 readiness is reused verbatim");
    assert.equal(r.input.inputId, `reasoning_input_${r.input.reasoningInputHash}`);
    // The BOUNDARY objects themselves (ReasoningInput + ReasoningRequest) carry no
    // authority/execution field NAME. The reused F56 CognitiveContext legitimately
    // carries a permissions/knowledge VIEW as DATA — that is not a ReasoningInput field.
    const ownFieldNames = [...Object.keys(r.input), ...Object.keys(r.input.reasoningRequest)].map((k) => k.toLowerCase());
    for (const banned of ["tool", "permission", "authoriz", "execut", "credential", "apikey", "action"]) {
      assert.ok(!ownFieldNames.some((k) => k.includes(banned)), `ReasoningInput/ReasoningRequest carry no "${banned}" authority/execution field`);
    }
  });
});

/* ------------------------- B non-accepted objective (§7/§4) ----------------- */
describe("F79-B a non-accepted objective never enters (§4/§7)", () => {
  test("an ObjectiveCandidate-shaped input is refused (no F76 bypass)", () => {
    const s = readyStack();
    const candidate = { ...s.objective, proposal: {}, candidateHash: "x", status: "PROPOSED" };
    const r = buildReasoningInput({ reasoningRequest: s.request, cognitiveContext: s.cognitiveContext, readiness: s.readiness, objective: candidate, tenantId: T });
    assert.equal(r.status, "REJECTED");
    assert.ok(r.errors.some((e) => e.startsWith("OBJECTIVE_NOT_ACCEPTED")), JSON.stringify(r.errors));
    assert.equal(r.input, null);
  });
});

/* ------------------------- C forged objective / tamper (§7) ----------------- */
describe("F79-C a forged objective or a tampered request is refused (§7)", () => {
  test("a silently modified objective fails the F74 validator (id mismatch)", () => {
    const s = readyStack();
    const forged = { ...s.objective, taskType: "silently_changed" };
    const r = buildReasoningInput({ reasoningRequest: s.request, cognitiveContext: s.cognitiveContext, readiness: s.readiness, objective: forged, tenantId: T });
    assert.equal(r.status, "REJECTED");
    assert.ok(r.errors.some((e) => e.startsWith("OBJECTIVE_ID_MISMATCH")), JSON.stringify(r.errors));
  });
  test("a request pointing at a different accepted objective is refused", () => {
    const s = readyStack();
    const other = buildCognitiveObjective({ tenantId: T, taskType: "other_task", subject: "beta.thing", slots: [], scopeIsExhaustive: false });
    const r = buildReasoningInput({ reasoningRequest: s.request, cognitiveContext: s.cognitiveContext, readiness: s.readiness, objective: other, tenantId: T });
    assert.equal(r.status, "REJECTED");
    assert.ok(r.errors.some((e) => e.startsWith("REQUEST_OBJECTIVE_MISMATCH") || e.startsWith("OBJECTIVE_HASH_MISMATCH")), JSON.stringify(r.errors));
  });
  test("a request whose own hash no longer reconstructs is refused (tamper-evidence)", () => {
    const s = readyStack();
    const tampered = { ...s.request, subject: "hijacked.subject" };
    const r = buildReasoningInput({ reasoningRequest: tampered, cognitiveContext: s.cognitiveContext, readiness: s.readiness, objective: s.objective, tenantId: T });
    assert.equal(r.status, "REJECTED");
    assert.ok(r.errors.some((e) => e.startsWith("REQUEST_ID_MISMATCH") || e.startsWith("REQUEST_HASH_MISMATCH") || e.startsWith("REQUEST_FIELDS_MISMATCH")), JSON.stringify(r.errors));
  });
});

/* ------------------------- D tenant mismatch (§10) -------------------------- */
describe("F79-D the authoritative tenant governs — a mismatch is refused (§10)", () => {
  test("a valid tenant-A stack is refused under tenant-B authority", () => {
    const s = readyStack(T);
    const r = buildReasoningInput({ reasoningRequest: s.request, cognitiveContext: s.cognitiveContext, readiness: s.readiness, objective: s.objective, tenantId: OTHER });
    assert.equal(r.status, "REJECTED");
    assert.ok(r.errors.some((e) => e.startsWith("REQUEST_TENANT_MISMATCH")), JSON.stringify(r.errors));
  });
  test("an absent authoritative tenant fails closed", () => {
    const s = readyStack(T);
    const r = buildReasoningInput({ reasoningRequest: s.request, cognitiveContext: s.cognitiveContext, readiness: s.readiness, objective: s.objective, tenantId: "" });
    assert.equal(r.status, "REJECTED");
    assert.ok(r.errors.some((e) => e.startsWith("TENANT_INVALID")), JSON.stringify(r.errors));
  });
});

/* ------------------------- E context integrity (§8) ------------------------- */
describe("F79-E a tampered context hash is refused (§8)", () => {
  test("modifying the context without its contextHash fails validation", () => {
    const s = readyStack();
    const tamperedCtx = { ...s.cognitiveContext, domainContext: { clientsTotal: 99, projectsTotal: 0, documentsTotal: 0 } };
    const r = buildReasoningInput({ reasoningRequest: s.request, cognitiveContext: tamperedCtx, readiness: s.readiness, objective: s.objective, tenantId: T });
    assert.equal(r.status, "REJECTED");
    assert.ok(r.errors.some((e) => /CONTEXT_HASH_MISMATCH|HASH/.test(e)), JSON.stringify(r.errors));
  });
});

/* ------------------------- F foreign context refused (§10) ------------------ */
describe("F79-F a foreign-tenant context is refused — no cross-tenant fusion (§10)", () => {
  test("a tenant-A request assembled with a tenant-B context is refused", () => {
    const s = readyStack(T);
    const ctxB = readyContext(OTHER);
    const r = buildReasoningInput({ reasoningRequest: s.request, cognitiveContext: ctxB, readiness: s.readiness, objective: s.objective, tenantId: T });
    assert.equal(r.status, "REJECTED");
    assert.ok(r.errors.some((e) => e.startsWith("CONTEXT_TENANT_MISMATCH") || e.startsWith("CONTEXT_")), JSON.stringify(r.errors));
  });
});

/* ------------------------- G foreign evidence stack refused (§10) ------------ */
describe("F79-G a fully foreign evidence stack never becomes admissible under local authority (§10)", () => {
  test("tenant-B request/context/objective refused under tenant-A authority", () => {
    const s = readyStack(OTHER);
    const r = buildReasoningInput({ reasoningRequest: s.request, cognitiveContext: s.cognitiveContext, readiness: s.readiness, objective: s.objective, tenantId: T });
    assert.equal(r.status, "REJECTED");
    assert.equal(r.input, null, "no admissible ReasoningInput crosses tenants");
  });
});

/* ------------------------- I BLOCKED_CONFLICT stays blocked (§6) ------------- */
describe("F79-I BLOCKED_CONFLICT is never upgraded to READY (§6/§12)", () => {
  test("a relevant conflict blocks: no admissible input", () => {
    const objective = validObjective();
    const cognitiveContext = blockedContext();
    const { request } = toReasoningRequest(objective, { tenantId: T, readiness: "READY" });
    const readiness = evaluateCognitiveContextReadiness(cognitiveContext, objective);
    assert.equal(readiness.state, "BLOCKED_CONFLICT", "the F73 evaluator reports the block");
    const r = buildReasoningInput({ reasoningRequest: request, cognitiveContext, readiness, objective, tenantId: T });
    assert.equal(r.status, "BLOCKED_CONFLICT");
    assert.equal(r.input, null);
  });
});

/* ------------------------- J INSUFFICIENT stays blocked (§6) ---------------- */
describe("F79-J INSUFFICIENT_EVIDENCE is never upgraded to READY (§6/§12)", () => {
  test("no surviving evidence blocks: no admissible input", () => {
    const objective = validObjective();
    const cognitiveContext = emptyContext();
    const { request } = toReasoningRequest(objective, { tenantId: T, readiness: "READY" });
    const readiness = evaluateCognitiveContextReadiness(cognitiveContext, objective);
    assert.equal(readiness.state, "INSUFFICIENT_EVIDENCE");
    const r = buildReasoningInput({ reasoningRequest: request, cognitiveContext, readiness, objective, tenantId: T });
    assert.equal(r.status, "INSUFFICIENT_EVIDENCE");
    assert.equal(r.input, null);
  });
});

/* ------------------------- K / L / M determinism (§11) ---------------------- */
describe("F79-K same input => same reasoningInputHash; a significant change differs (§11)", () => {
  test("the hash + id are deterministic and reconstructible", () => {
    const s = readyStack();
    const a = buildReasoningInput({ reasoningRequest: s.request, cognitiveContext: s.cognitiveContext, readiness: s.readiness, objective: s.objective, tenantId: T }).input;
    const b = buildReasoningInput({ reasoningRequest: s.request, cognitiveContext: s.cognitiveContext, readiness: s.readiness, objective: s.objective, tenantId: T }).input;
    assert.equal(a.reasoningInputHash, b.reasoningInputHash);
    assert.equal(a.inputId, b.inputId);
    const core = { tenantId: T, reasoningRequest: a.reasoningRequest, cognitiveContext: a.cognitiveContext, readiness: a.readiness };
    assert.equal(a.reasoningInputHash, computeReasoningInputHash(core), "the input hash reconstructs over existing sub-hashes");
    assert.equal(a.inputId, deriveReasoningInputId(core));
  });
  test("a different context (different contextHash) yields a different input hash", () => {
    const s = readyStack();
    const base = buildReasoningInput({ reasoningRequest: s.request, cognitiveContext: s.cognitiveContext, readiness: s.readiness, objective: s.objective, tenantId: T }).input;
    const otherObjective = validObjective(T); // same identity
    const otherCtx = readyContext(T); // byte-identical context (same content)
    const sameHash = buildReasoningInput({ reasoningRequest: s.request, cognitiveContext: otherCtx, readiness: evaluateCognitiveContextReadiness(otherCtx, otherObjective), objective: otherObjective, tenantId: T }).input.reasoningInputHash;
    assert.equal(base.reasoningInputHash, sameHash, "an identical reconstruction keeps the hash");
    const bCtx = (() => {
      const resolution = buildResolutionFromCandidates(T, [cand("DOCUMENT", "doc-ZZZ", T)]);
      const built = buildCognitiveContext(baseDraft(T, { resolution, provenance: [...baseDraft(T).provenance, { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: "n=1" }] }));
      return built.context;
    })();
    const changed = buildReasoningInput({ reasoningRequest: s.request, cognitiveContext: bCtx, readiness: evaluateCognitiveContextReadiness(bCtx, s.objective), objective: s.objective, tenantId: T }).input;
    assert.notEqual(base.reasoningInputHash, changed.reasoningInputHash, "a significant evidence change flips the input hash");
  });
  test("REASONING_INPUT_VERSION is a distinct, stable tag", () => {
    assert.equal(REASONING_INPUT_VERSION, "f79.1");
  });
});

/* ------------------------- N absence + planner composition (§15) ------------- */
describe("F79-N absent reasoning input refused; planner composition unchanged (§15/§17 N)", () => {
  test("an absent objective / context / request fails closed", () => {
    const s = readyStack();
    assert.equal(buildReasoningInput({ reasoningRequest: s.request, cognitiveContext: s.cognitiveContext, readiness: s.readiness, objective: null, tenantId: T }).status, "REJECTED");
    assert.equal(buildReasoningInput({ reasoningRequest: null, cognitiveContext: s.cognitiveContext, readiness: s.readiness, objective: s.objective, tenantId: T }).status, "REJECTED");
    assert.equal(buildReasoningInput({ reasoningRequest: s.request, cognitiveContext: null, readiness: s.readiness, objective: s.objective, tenantId: T }).status, "REJECTED");
  });
  test("the compositor derives readiness via F73 and the planner input is the deterministic statement", () => {
    const s = readyStack();
    const r = assembleReasoningInput({ reasoningRequest: s.request, cognitiveContext: s.cognitiveContext, objective: s.objective, tenantId: T });
    assert.equal(r.status, "ADMITTED", JSON.stringify(r.errors));
    const plannerInput = plannerInputFromReasoningInput(r.input, s.objective);
    assert.equal(plannerInput.cognitiveObjective, s.objective, "the accepted objective is re-attached verbatim (historical planner behavior preserved)");
    assert.match(plannerInput.objective, /^\[budget_report\] subject=atlas\.budget/, "the objective statement is the deterministic F78 projection");
  });
});
