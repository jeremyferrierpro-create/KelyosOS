// tests/unit/foundation-101-reasoning-request-to-input.test.mjs
// FOUNDATION-101 — ReasoningRequest (F78) → ReasoningInput (F90) → STOP  (deterministic, in-memory, ZERO-LLM/PLANNER/EXECUTION).
//
// The F90 suite (foundation-90-reasoning-input-reentry.test.mjs) already proves the §15 A–J behavioural matrix of the
// boundary. FOUNDATION-101 is an AUDIT of that frontier: it must NOT duplicate F90. This file adds ONLY the genuinely-new
// frontier-proof increments that the F90 unit suite does not exercise:
//   (1) DOWNSTREAM ATTESTATION — the produced ReasoningInput is re-verified by the EXISTING F79 companion validator
//       `validateReasoningInput` (representation integrity + F78 readback + F56 context + F73 readiness, state REPORTED).
//   (2) OBJECTIVE-ID / CONTEXT / CONSTRAINTS / READINESS PRESERVATION across ReasoningRequest → ReasoningInput (matrix B/D).
//   (3) A DISTINCT REFUSAL-LADDER TABLE proving each fail-closed cause is individually distinguishable (matrix G).
//   (4) STRUCTURAL frontier scans on the COMPILED F90 module: it reuses the single F79 compositor (no parallel converter),
//       opens no planner / execution / LLM / persistence surface (matrix I/J/K/L/M).
//   (5) DETERMINISM + INERTNESS re-attested at the F101 boundary (matrix, replay + counters).
// It uses the REAL production symbols (real F78 toReasoningRequest + real F90 materializeReentryReasoningInput + real F79
// assembleReasoningInput + real F79 validateReasoningInput). Nothing F78/F90 is mocked for the primary chain proof.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

import {
  buildCognitiveObjective,
  toReasoningRequest,
  buildCognitiveContext,
  buildResolutionFromCandidates,
  deriveCandidateId,
  validateReasoningInput,
} from "../../packages/contracts/dist/index.js";

import { materializeReentryReasoningInput } from "../../services/api/dist/reasoning-input-reentry.js";
import { assembleReasoningInput } from "../../services/api/dist/reasoning-input.js";

const T = "f101-A-tenant";
const OTHER = "f101-B-tenant";
const principal = (t = T) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read"], role: "operator", expiresAt: Date.now() + 120_000 });
const continuationProvenance = (t = T) => ({
  actorId: "ops", tenantId: t, contextTraceId: `trace-${t}`, source: "PROPOSAL",
  sourceRef: `prop_${randomUUID().slice(0, 8)}`, conversationId: null, turnId: null,
});

const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
function cand(type, ref, tenantId = T, o = {}) {
  return {
    candidateId: deriveCandidateId(type, ref), type, tenantId,
    source: o.source ?? SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}`,
    ...(o.metadata ? { metadata: o.metadata } : {}),
  };
}
function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: `trace-${tenantId}`, tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "hello", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [
      { kind: "client", id: null, resolved: false },
      { kind: "project", id: null, resolved: false },
      { kind: "document", id: null, resolved: false },
    ],
    client: null, project: null, documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" },
    knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: `trace-${tenantId}` },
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
/** A valid tenant context carrying surviving non-conflicting evidence (=> READY). */
function readyContext(tenantId = T) {
  const resolution = buildResolutionFromCandidates(tenantId, [cand("DOCUMENT", "doc-1", tenantId), cand("PROJECT", "proj-1", tenantId)]);
  const built = buildCognitiveContext(baseDraft(tenantId, {
    resolution,
    provenance: [...baseDraft(tenantId).provenance, { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: `n=${resolution.candidates.length}` }],
  }));
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}
function validObjective(tenantId = T) {
  return buildCognitiveObjective({
    tenantId, taskType: "budget_report", subject: "atlas.budget",
    slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true,
  });
}
/** A full re-entry stack: an F89-style ReasoningRequest + its accepted objective + a READY context + provenance. */
function reentryStack(tenantId = T) {
  const objective = validObjective(tenantId);
  const provenance = continuationProvenance(tenantId);
  const { request } = toReasoningRequest(objective, { tenantId, readiness: "READY", provenance });
  assert.ok(request, "the real F78 request projects");
  const cognitiveContext = readyContext(tenantId);
  return { objective, provenance, request, cognitiveContext, tenantId };
}

/* ── A. A valid ReasoningRequest produces a conforming ReasoningInput, ATTESTED by the F79 validator (§6 A). ── */
describe("F101-A a valid ReasoningRequest → a conforming ReasoningInput attested by validateReasoningInput", () => {
  it("the boundary ADMITS and the downstream F79 validator re-verifies the representation integrity (ok, state READY)", () => {
    const s = reentryStack();
    const f90 = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f101-a" });
    assert.equal(f90.ok, true, JSON.stringify(f90.errors));
    assert.equal(f90.outcome, "PRODUCED");
    assert.equal(f90.status, "ADMITTED");
    assert.equal(f90.admitted, true);
    assert.ok(f90.input, "a ReasoningInput is produced");

    // The genuinely-new F101 increment: attest the ADMITTED input through the EXISTING F79 companion validator.
    const v = validateReasoningInput(f90.input, T);
    assert.equal(v.ok, true, JSON.stringify(v.errors));
    assert.equal(v.state, "READY", "the readiness state is REPORTED (never upgraded) by the downstream validator");
    assert.deepEqual(v.errors, []);
  });
});

/* ── B. Objective identity stays coherent between the request and the input (§6 B). ── */
describe("F101-B objectiveId coherence across ReasoningRequest → ReasoningInput", () => {
  it("the input's request carries the SAME objectiveId as the accepted objective and the source request", () => {
    const s = reentryStack();
    const f90 = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f101-b" });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));
    assert.equal(f90.input.reasoningRequest.objectiveId, s.objective.objectiveId, "the accepted objective id is preserved (not re-derived)");
    assert.equal(f90.input.reasoningRequest.objectiveId, s.request.objectiveId, "the request↔input objective id is identical");
    assert.equal(f90.objectiveId, s.objective.objectiveId, "the DTO surfaces the preserved objective id");
    assert.equal(f90.input.reasoningRequest.objectiveHash, s.request.objectiveHash, "the objective hash link is reused verbatim");
  });
});

/* ── C. Provenance is conserved onto the constructed input (§6 C). ── */
describe("F101-C provenance conservation onto the ReasoningInput", () => {
  it("the request provenance (with the continuation sourceRef) survives verbatim", () => {
    const s = reentryStack();
    const f90 = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f101-c" });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));
    assert.deepEqual(f90.input.reasoningRequest.provenance, s.provenance, "no provenance field is silently dropped or invented");
    assert.equal(f90.input.reasoningRequest.provenance.sourceRef, s.provenance.sourceRef);
  });
});

/* ── D. Context, constraints and readiness are carried / transformed conformly (§6 D). ── */
describe("F101-D context + constraints + readiness preservation", () => {
  it("the supplied CognitiveContext (constraints included) is reused verbatim and readiness is carried (never upgraded)", () => {
    const s = reentryStack();
    const f90 = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f101-d" });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));
    assert.deepEqual(f90.input.cognitiveContext, s.cognitiveContext, "the F56 context is reused VERBATIM by F79 (no reconstruction)");
    assert.deepEqual(f90.input.cognitiveContext.constraints, s.cognitiveContext.constraints, "the context constraints are carried through");
    assert.equal(f90.input.readiness.state, "READY");
    assert.equal(f90.readinessState, "READY", "the DTO reports the readiness STATE (data, never a decision)");
  });
});

/* ── E. An invalid ReasoningRequest is refused (§6 E). ── */
describe("F101-E an invalid / tampered ReasoningRequest is refused fail-closed", () => {
  it("a request whose subject was edited after projection never becomes a ReasoningInput (F79 re-derives fingerprints)", () => {
    const s = reentryStack();
    const tampered = { ...s.request, subject: "hijacked.subject" };
    const f90 = materializeReentryReasoningInput({ reasoningRequest: tampered, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f101-e" });
    assert.equal(f90.outcome, "REJECTED");
    assert.equal(f90.input, null);
    assert.ok(f90.errors.some((e) => /REQUEST_ID_MISMATCH|REQUEST_HASH_MISMATCH|REQUEST_FIELDS_MISMATCH/.test(e)), JSON.stringify(f90.errors));
    // The refused non-input cannot be attested by the validator.
    const v = validateReasoningInput(f90.input, T);
    assert.equal(v.ok, false, "an absent input is not a valid ReasoningInput");
  });
});

/* ── F. An incomplete / malformed stack cannot continue reasoning (§6 F). ── */
describe("F101-F an incomplete reasoning input cannot be pursued", () => {
  it("a forged candidate-shaped objective is refused (canonical F76 bypass gate) — no fabricable ReasoningInput", () => {
    const s = reentryStack();
    const candidate = { ...s.objective, proposal: {}, candidateHash: "x", status: "PROPOSED" };
    const f90 = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: candidate, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f101-f" });
    assert.equal(f90.outcome, "REJECTED");
    assert.equal(f90.reasoningInputCreated, false);
    assert.ok(f90.errors.some((e) => e.startsWith("OBJECTIVE_NOT_ACCEPTED")), JSON.stringify(f90.errors));
  });
});

/* ── G. Refusals are explicit and distinguish their causes (§6 G). ── */
describe("F101-G the fail-closed ladder distinguishes each cause", () => {
  it("AUTH_REQUIRED / REQUEST_ABSENT / OBJECTIVE_ABSENT / CONTEXT_ABSENT produce DISTINCT reason codes", () => {
    const s = reentryStack();
    const base = { reasoningRequest: s.request, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T) };
    const r1 = materializeReentryReasoningInput({ ...base, principal: null, reasoningRequest: null, objective: null, cognitiveContext: null, traceId: "f101-g1" });
    assert.equal(r1.reason, "AUTH_REQUIRED", "no principal is the FIRST gate");
    const r2 = materializeReentryReasoningInput({ ...base, reasoningRequest: null, traceId: "f101-g2" });
    assert.equal(r2.reason, "REQUEST_ABSENT");
    const r3 = materializeReentryReasoningInput({ ...base, objective: null, traceId: "f101-g3" });
    assert.equal(r3.reason, "OBJECTIVE_ABSENT");
    const r4 = materializeReentryReasoningInput({ ...base, cognitiveContext: null, traceId: "f101-g4" });
    assert.equal(r4.reason, "CONTEXT_ABSENT");
    const codes = new Set([r1.reason, r2.reason, r3.reason, r4.reason]);
    assert.equal(codes.size, 4, "the ladder yields four DISTINCT refusal causes");
    for (const r of [r1, r2, r3, r4]) assert.equal(r.input, null, "every refusal produces NO ReasoningInput");
  });
});

/* ── H. The tenant authority comes from the principal, never from the request payload (§6 H). ── */
describe("F101-H tenant from the authenticated principal only", () => {
  it("a real foreign-tenant request+objective+context is refused under a local principal (tenant comes from the principal, not the payload)", () => {
    // A fully coherent stack for tenant OTHER (internally valid), submitted under a tenant-T principal.
    const foreign = reentryStack(OTHER);
    const f90 = materializeReentryReasoningInput({ reasoningRequest: foreign.request, objective: foreign.objective, cognitiveContext: foreign.cognitiveContext, principal: principal(T), traceId: "f101-h" });
    assert.equal(f90.outcome, "REJECTED");
    assert.equal(f90.input, null, "a foreign-tenant stack never yields an admissible input under a local principal");
    // The authoritative tenant (T, from the principal) is confronted with the request's own tenant (OTHER).
    assert.ok(f90.errors.some((e) => /TENANT/.test(e)), JSON.stringify(f90.errors));
  });
});

/* ── I/J/K/L/M. Structural frontier scans on the COMPILED F90 module (§6 I–M). ── */
describe("F101-I/J/K/L/M structural scan of the compiled F90 boundary — no parallel converter / planner / execution / LLM / persistence", () => {
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:]):\/\/.*$/gm, "$1");
  const src = strip(readFileSync("services/api/dist/reasoning-input-reentry.js", "utf8"));

  it("F90 transforms ONLY through the single F79 compositor and never calls the contract builder directly (no parallel converter §6 I)", () => {
    assert.match(src, /assembleReasoningInput/, "F90 delegates to the EXISTING F79 compositor");
    assert.match(src, /from\s+["']\.\/reasoning-input\.js["']/, "F90 imports the F79 compositor (reuse, not a second authority)");
    assert.ok(!/buildReasoningInput\s*\(/.test(src), "F90 never invokes the contract buildReasoningInput directly (single path §6 I)");
    assert.ok(!/createHash|crypto\.|hashContent\s*\(|sha256/.test(src), "F90 introduces no second hash authority");
  });

  it("F90 never reaches the planner / execution / LLM / persistence surfaces (STOP at ReasoningInput §6 J/K/L/M)", () => {
    assert.ok(!/planFromReasoningInput|proposeCognitivePlan|plannerInputFromReasoningInput|runCognitiveAgent/.test(src), "F90 never calls the planner (§6 J)");
    assert.ok(!/runAgent|runOrchestration|ToolExecutor|executeAuthorizedExecution|authorizeExecutionCandidate|materializeExecutionCandidate/.test(src), "F90 never authorizes / executes (§6 K)");
    assert.ok(!/\.gateway|AIGateway|new\s+OllamaProvider|LocalModelProvider|11434|\/api\/(chat|generate)|ollama/i.test(src), "F90 opens no LLM / gateway path (§6 L)");
    assert.ok(!/process\.env|DATABASE_URL|createServer|\.route\(|writeFileSync|node:fs|appendEvent|\.save\(/.test(src), "F90 persists nothing / opens no public or env surface (§6 M)");
    assert.match(src, /llmCalls:\s*0/, "the result DTO guarantees llmCalls === 0");
    assert.match(src, /plannerCalls:\s*0/, "the result DTO guarantees plannerCalls === 0");
    assert.match(src, /executionCalls:\s*0/, "the result DTO guarantees executionCalls === 0");
  });
});

/* ── N. Received data cannot bypass the canonical validations (§6 N). ── */
describe("F101-N caller data cannot bypass the canonical F79 gate", () => {
  it("a supplied readiness cannot UPGRADE a non-READY context (a BLOCKED/INSUFFICIENT stack is never admitted)", () => {
    const objective = validObjective();
    const emptyCtx = buildCognitiveContext(baseDraft(T));
    assert.equal(emptyCtx.ok, true, JSON.stringify(emptyCtx.issues));
    const { request } = toReasoningRequest(objective, { tenantId: T, readiness: "READY", provenance: continuationProvenance(T) });
    // A caller tries to force READY on an evidence-free (INSUFFICIENT) context.
    const forced = { state: "READY", objectiveId: objective.objectiveId, tenantId: T };
    const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective, cognitiveContext: emptyCtx.context, principal: principal(T), traceId: "f101-n", readiness: forced });
    assert.equal(f90.admitted, false, "a forged READY readiness cannot admit an INSUFFICIENT context");
    assert.equal(f90.input, null);
    assert.notEqual(f90.status, "ADMITTED");
  });
});

/* ── O. F78 → F90 remains compatible with F89 and the existing F79 authority (§6 O). ── */
describe("F101-O F78→F90 compatibility with the existing F79 authority (F90 == F79)", () => {
  it("the boundary output is deep-equal to a DIRECT assembleReasoningInput (thin compositor, no 2nd authority)", () => {
    const s = reentryStack();
    const f90 = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f101-o" });
    const direct = assembleReasoningInput({ reasoningRequest: s.request, cognitiveContext: s.cognitiveContext, objective: s.objective, tenantId: T });
    assert.equal(direct.status, "ADMITTED", JSON.stringify(direct.errors));
    assert.deepEqual(f90.input, direct.input, "F90 reuses the EXISTING F79 authority byte-for-byte (NEW_AUTHORITY = 0)");
  });
});

/* ── P + determinism/inertness at the F101 boundary (§6 P + §12). ── */
describe("F101-P determinism + inertness (regression-consistent with F90)", () => {
  it("replay ×2 gives an identical content-bound input and every counter stays 0", () => {
    const s = reentryStack();
    const a = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f101-p1" });
    const b = materializeReentryReasoningInput({ reasoningRequest: s.request, objective: s.objective, cognitiveContext: s.cognitiveContext, principal: principal(T), traceId: "f101-p2" });
    assert.equal(a.outcome, "PRODUCED", JSON.stringify(a.errors));
    assert.equal(a.inputId, b.inputId, "content-bound identity is stable");
    assert.deepEqual(a.input, b.input, "pure F79 delegation is deterministic");
    for (const r of [a, b]) {
      assert.equal(r.llmCalls, 0);
      assert.equal(r.plannerCalls, 0);
      assert.equal(r.executionCalls, 0);
      assert.equal(r.agentRuns, 0);
      assert.equal(r.toolExecutions, 0);
      assert.equal(r.outcomeDelta, 0);
      assert.equal(r.planProposalCreated, false);
      assert.equal(r.executionCandidateCreated, false);
      assert.equal(r.executionAuthorizationCreated, false);
    }
  });
});
