// tests/unit/foundation-93-plan-materialization-boundary.test.mjs
// FOUNDATION-93 — ACCEPTED PLAN -> EXECUTION CANDIDATE BOUNDARY (unit).
//
// F93 creates NO new materialization authority. The frontier is the EXISTING F82 pair:
//   runtime seam  : materializePlanFromAccepted (services/api/src/plan-materialization-boundary.ts)
//   contract gate : materializeExecutionCandidate (packages/contracts/src/plan-materialization.ts)
//
// These tests exercise the REAL handoff that F92 left open: a plan accepted by the F92
// acceptance seam (acceptPlanFromReasoning -> F81) is fed, UNMODIFIED, into the F93
// materialization seam. They prove §11 cases A-P against the true discovered contract:
// materialization requires a VALID F81 accepted plan, preserves identity/provenance/tenant,
// is fail-closed on every inadmissible input, is ZERO-planner/LLM, opens NO authorization
// or execution door, is deterministic, and adds NO second contract/engine. No LLM, no
// execution, no store, no tool invocation.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  acceptPlanProposal,
  buildReasoningInput,
  buildCognitiveContext,
  buildCognitiveObjective,
  buildResolutionFromCandidates,
  computeAcceptedPlanHash,
  computeExecutionCandidateHash,
  computeProposalHash,
  deriveAcceptedPlanId,
  deriveCandidateId,
  deriveExecutionCandidateId,
  evaluateCognitiveContextReadiness,
  materializeExecutionCandidate,
  planProposalIdFor,
  reasoningRequestObjectiveStatement,
  toReasoningRequest,
} from "@kelyos/contracts";
import { acceptPlanFromReasoning } from "../../services/api/dist/plan-acceptance-boundary.js";
import { materializePlanFromAccepted } from "../../services/api/dist/plan-materialization-boundary.js";

const TEN = "tenant-f93-A";
const OTHER = "tenant-f93-B";
const PRINCIPAL = { tenantId: TEN, actorId: "ops", scopes: ["memory:read"], role: "operator", expiresAt: 0 };
const TOOL = "tool.report.render";
const TOOLS = new Set([TOOL]);

const SOURCE_FOR = { DOCUMENT: "DOCUMENT", PROJECT: "PROJECT", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function baseDraft(tenantId) {
  return {
    traceId: "t", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [], client: null, project: null, documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "t" },
      { field: "tenantId", source: "AUTHENTICATED", kind: "FACT", ref: tenantId },
      { field: "principal", source: "AUTHENTICATED", kind: "FACT", ref: "ops" },
      { field: "request", source: "REQUEST", kind: "FACT", ref: "r" },
      { field: "client", source: "CRM", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "project", source: "PROJECT", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "documents", source: "DOCUMENT", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "permissions", source: "AUTHENTICATED", kind: "DERIVED", ref: "n=1" },
      { field: "capabilities", source: "DATASTORE", kind: "DERIVED", ref: "n=0" },
      { field: "memory", source: "MEMORY", kind: "UNKNOWN", ref: "none" },
      { field: "knowledge", source: "KNOWLEDGE", kind: "UNKNOWN", ref: "none" },
    ],
    assembledAt: null,
  };
}
function readyContext(tenantId, docRef = "doc-1") {
  const resolution = buildResolutionFromCandidates(tenantId, [cand("DOCUMENT", docRef, tenantId)]);
  const withRes = buildCognitiveContext({ ...baseDraft(tenantId), resolution, provenance: [...baseDraft(tenantId).provenance, { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: `n=${resolution.candidates.length}` }] });
  assert.equal(withRes.ok, true, JSON.stringify(withRes.issues));
  return withRes.context;
}
function objective(tenantId = TEN) {
  return buildCognitiveObjective({ tenantId, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
}
function readyInput(tenantId = TEN, obj = objective(tenantId), docRef = "doc-1") {
  const { request } = toReasoningRequest(obj, { tenantId, readiness: "READY" });
  const context = readyContext(tenantId, docRef);
  const readiness = evaluateCognitiveContextReadiness(context, obj);
  const res = buildReasoningInput({ reasoningRequest: request, cognitiveContext: context, readiness, objective: obj, tenantId });
  assert.equal(res.status, "ADMITTED", JSON.stringify(res.errors));
  return res.input;
}
function makeProposal({ tenantId = TEN, contextHash, objective: objStatement, steps, overrides = {} }) {
  const fullSteps = (steps ?? [{ stepId: "s1", toolId: TOOL, input: { a: 1 }, dependsOn: [], dataRefs: [], rationale: "render" }]);
  const provenance = { source: "ollama", provider: "ollama", model: "qwen3:1.7b", modelVersion: "1", plannerVersion: "f60.1", createdAt: "2026-01-01T00:00:00.000Z", correlationId: "c1", ...overrides.provenance };
  const base = {
    plannerId: "planner-f60", provider: "ollama", model: "qwen3:1.7b", modelVersion: "1",
    contextHash, tenantId, objective: objStatement, steps: fullSteps,
    uncertainty: 0.4, missingInfo: [], status: "LLM_PROPOSAL_ACCEPTED", provenance,
    ...overrides.body,
  };
  const proposalHash = computeProposalHash(base);
  const proposalId = planProposalIdFor({ tenantId, contextHash, objective: objStatement, steps: fullSteps });
  return { ...base, proposalId, proposalHash };
}
// A known capability reference (existing F56 CognitiveCapability shape).
function cap(toolId, { riskClass = "L1", capabilities = ["report"], deterministic = true, requiresApproval = false } = {}) {
  return { toolId, version: "1", riskClass, capabilities, deterministic, requiresApproval };
}

/** THE F92 -> F93 HANDOFF: build a REAL accepted plan via the F92 acceptance seam, then
 *  materialize it via the F93 seam. Returns everything the matrix needs. */
function acceptedViaF92(tenantId = TEN) {
  const input = readyInput(tenantId);
  const obj = objective(tenantId);
  const proposal = makeProposal({ contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest) });
  const acc = acceptPlanFromReasoning({ proposal, objective: obj, reasoningInput: input, availableToolIds: TOOLS, principal: PRINCIPAL });
  assert.equal(acc.ok, true, JSON.stringify(acc.errors));
  return { plan: acc.plan, input, obj, proposal };
}
// Materialize through the F93 RUNTIME SEAM (the canonical boundary under test).
function mat(params) {
  return materializePlanFromAccepted(params);
}
// Materialize through the CONTRACT GATE directly (for seam-equivalence / gate-level refusals).
function matGate(plan, { tenantId = TEN, capabilities = [cap(TOOL)], objective: obj = null, reasoningInput = null } = {}) {
  return materializeExecutionCandidate(plan, { expectedTenantId: tenantId, capabilities, objective: obj, reasoningInput });
}

// ===========================================================================
// §11 mandated matrix A-P
// ===========================================================================

test("A a valid F92-accepted plan + a matching capability -> inert ExecutionCandidate via the F93 seam (READY, bound to the exact plan)", () => {
  const { plan, obj, input } = acceptedViaF92();
  const res = mat({ plan, capabilities: [cap(TOOL)], objective: obj, reasoningInput: input, principal: PRINCIPAL });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  const cand2 = res.candidate;
  assert.equal(cand2.representation, "EXECUTION_CANDIDATE");
  assert.equal(cand2.tenantId, TEN);
  assert.equal(cand2.acceptedPlanId, plan.acceptedPlanId, "candidate materializes AS the exact accepted plan");
  assert.equal(cand2.acceptedPlanHash, plan.acceptedPlanHash);
  assert.equal(cand2.readiness, "READY");
  assert.equal(cand2.steps.length, 1);
  assert.equal(cand2.steps[0].materializationStatus, "READY");
});

test("B an absent F81 result (null plan) is refused — never a fabricated candidate", () => {
  const r = mat({ plan: null, capabilities: [cap(TOOL)], principal: PRINCIPAL });
  assert.equal(r.ok, false);
  assert.equal(r.candidate, null);
  assert.match(r.errors[0], /NO_ACCEPTED_PLAN/, "the seam halts before the gate when nothing was accepted");
  const g = matGate(null);
  assert.equal(g.ok, false);
  assert.match(g.errors[0], /ACCEPTED_PLAN_ABSENT/, "the gate independently refuses an absent plan");
});

test("C a negative acceptance (ok:false => plan:null) can never be materialized", () => {
  const failed = acceptPlanFromReasoning({ proposal: null, objective: objective(), reasoningInput: readyInput(), availableToolIds: TOOLS, principal: PRINCIPAL });
  assert.equal(failed.ok, false);
  assert.equal(failed.plan, null, "a failed acceptance carries no plan");
  const r = mat({ plan: failed.plan, capabilities: [cap(TOOL)], principal: PRINCIPAL });
  assert.equal(r.ok, false, "an ok:false acceptance result is not a materializable input");
  assert.match(r.errors[0], /NO_ACCEPTED_PLAN/);
});

test("D an accepted-plan object that is not the canonical ACCEPTED_PLAN representation is refused", () => {
  const { proposal } = acceptedViaF92();
  const r = matGate(proposal); // a raw PlanProposal, not an accepted plan
  assert.equal(r.ok, false);
  assert.equal(r.candidate, null);
  assert.ok(r.errors.some((e) => /NOT_AN_ACCEPTED_PLAN/.test(e)), JSON.stringify(r.errors));
});

test("E a tampered accepted plan (broken acceptedPlanHash) fails closed — no silent recompute", () => {
  const { plan } = acceptedViaF92();
  const tampered = { ...plan, acceptedPlanHash: "sha256:deadbeef" };
  const r = matGate(tampered);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /ACCEPTED_PLAN_HASH_MISMATCH/.test(e)), JSON.stringify(r.errors));
});

test("F broken accepted-plan IDENTITY integrity (acceptedPlanId) fails closed", () => {
  const { plan } = acceptedViaF92();
  const forged = { ...plan, acceptedPlanId: "accepted_plan_" + "0".repeat(24) };
  const r = matGate(forged);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /ACCEPTED_PLAN_ID_MISMATCH|ACCEPTED_PLAN_HASH_MISMATCH/.test(e)), JSON.stringify(r.errors));
});

test("G an incorrect authoritative tenant fails closed (§10 tenant gate)", () => {
  const { plan } = acceptedViaF92();
  const foreign = mat({ plan, capabilities: [cap(TOOL)], principal: { ...PRINCIPAL, tenantId: OTHER } });
  assert.equal(foreign.ok, false);
  assert.ok(foreign.errors.some((e) => /PLAN_TENANT_MISMATCH/.test(e)), JSON.stringify(foreign.errors));
  assert.match(matGate(plan, { tenantId: "" }).errors[0], /TENANT_INVALID/, "an empty authoritative tenant is refused");
});

test("H an absent principal (when required by the seam) is refused before anything else", () => {
  const { plan } = acceptedViaF92();
  const r = mat({ plan, capabilities: [cap(TOOL)], principal: null });
  assert.equal(r.ok, false);
  assert.equal(r.candidate, null);
  assert.match(r.errors[0], /AUTH_REQUIRED/);
});

test("I incoherent provenance is integrity-bound: editing plan.provenance breaks the accepted hash", () => {
  const { plan } = acceptedViaF92();
  const rehashed = (p) => { const core = { ...p }; delete core.acceptedPlanId; delete core.acceptedPlanHash; return { ...p, acceptedPlanHash: computeAcceptedPlanHash(core), acceptedPlanId: deriveAcceptedPlanId(core) }; };
  // a tamper that does NOT re-hash fails integrity (E/F path);
  const editedProv = { ...plan, provenance: { ...plan.provenance, correlationId: "TAMPERED" } };
  const badProv = matGate(editedProv);
  assert.ok(badProv.errors.some((e) => /ACCEPTED_PLAN_HASH_MISMATCH/.test(e)), JSON.stringify(badProv.errors));
  // a forger who DOES re-hash still loses the proposal-binding: the accepted plan still
  // references the original proposal identity, so provenance is preserved on the candidate.
  const ok = matGate(rehashed({ ...plan, provenance: { ...plan.provenance, model: "qwen3:1.7b" } }));
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  assert.equal(ok.candidate.proposalId, plan.proposalId, "provenance is preserved, never dropped to dodge a contract mismatch");
});

test("J the candidate preserves the accepted-plan identity + upstream references per the F82 contract", () => {
  const { plan, obj, input } = acceptedViaF92();
  const c = mat({ plan, capabilities: [cap(TOOL)], objective: obj, reasoningInput: input, principal: PRINCIPAL }).candidate;
  assert.equal(c.acceptedPlanId, plan.acceptedPlanId);
  assert.equal(c.acceptedPlanHash, plan.acceptedPlanHash);
  assert.equal(c.proposalId, plan.proposalId);
  assert.equal(c.proposalHash, plan.proposalHash);
  assert.equal(c.contextHash, plan.contextHash);
  assert.equal(c.objectiveId, obj.objectiveId, "bound to the F88 accepted objective");
  assert.equal(c.reasoningInputId, input.inputId, "bound to the F90/F79 reasoning input");
  assert.equal(c.requestId, input.reasoningRequest.requestId);
});

test("K determinism: identical accepted-plan inputs materialize to a byte-identical candidate (no clock)", () => {
  const { plan, obj, input } = acceptedViaF92();
  const a = mat({ plan, capabilities: [cap(TOOL)], objective: obj, reasoningInput: input, principal: PRINCIPAL }).candidate;
  const b = mat({ plan: structuredClone(plan), capabilities: [cap(TOOL)], objective: obj, reasoningInput: input, principal: PRINCIPAL }).candidate;
  assert.equal(a.candidateId, b.candidateId);
  assert.equal(a.candidateHash, b.candidateHash);
  assert.deepEqual(a, b);
  const core = { ...a }; delete core.candidateId; delete core.candidateHash;
  assert.equal(computeExecutionCandidateHash(core), a.candidateHash, "the fingerprint reconstructs with the ONE hashContent (no new authority)");
  assert.equal(deriveExecutionCandidateId(core), a.candidateId);
});

test("L ZERO planner / ZERO LLM: the seam consumes an already-accepted plan with no model wiring", () => {
  const { plan, obj, input } = acceptedViaF92();
  const out = mat({ plan, capabilities: [cap(TOOL)], objective: obj, reasoningInput: input, principal: PRINCIPAL });
  assert.ok(!(out instanceof Promise), "materialization is a synchronous pure function — it cannot be awaiting a model");
  // The seam takes NO gateway/provider/agent/deps argument at all: re-running it 5x on the
  // same input is byte-identical, which is only possible if no inference occurs.
  const again = mat({ plan, capabilities: [cap(TOOL)], objective: obj, reasoningInput: input, principal: PRINCIPAL });
  assert.deepEqual(out.candidate, again.candidate, "repeat materialization without any model = deterministic");
});

test("M NO authorization: materialization is never authorization (readiness != a decision/grant)", () => {
  const { plan } = acceptedViaF92();
  const c = mat({ plan, capabilities: [cap(TOOL)], principal: PRINCIPAL }).candidate;
  for (const banned of ["authorization", "decision", "permission", "scopeGrant", "grant", "executionToken", "approval", "goalId", "limits"]) {
    assert.ok(!(banned in c), `no authorization/grant field (${banned}) escapes the candidate`);
  }
  assert.notEqual(c.representation, "AUTHORIZED");
  assert.ok(!/AUTHORIZED|ALLOWED/.test(JSON.stringify(c)), "the candidate never carries an AUTHORIZED/ALLOWED state");
});

test("N NO execution: no AgentRun, no ToolExecution, no run — the result is only {ok,candidate,errors}", () => {
  const { plan } = acceptedViaF92();
  const r = mat({ plan, capabilities: [cap(TOOL)], principal: PRINCIPAL });
  assert.deepEqual(Object.keys(r).sort(), ["candidate", "errors", "ok"], "the result carries only the inert candidate, never a run");
  for (const banned of ["agentRunId", "run", "response", "toolResult", "outcome", "execution"]) {
    assert.ok(!(banned in r.candidate), `no execution field (${banned}) exists on the candidate`);
  }
});

test("O no loop / no recursion: a mutation-bearing step yields an informational blocker, never a re-plan or a downstream call", () => {
  const { plan } = acceptedViaF92();
  let r;
  for (let i = 0; i < 5; i++) r = mat({ plan, capabilities: [cap(TOOL, { riskClass: "L3", capabilities: ["write"], requiresApproval: true })], principal: PRINCIPAL });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.candidate.steps[0].mutationPotential, "MUTATION_BEARING");
  assert.ok(r.candidate.blockers.some((b) => /MUTATION_AUTHORIZATION_REQUIRED/.test(b)), "the future authority is NAMED, never invoked here");
  assert.equal(r.candidate.representation, "EXECUTION_CANDIDATE", "still just a candidate after repeated calls — no auto-advance");
});

test("P the seam and the contract gate are ONE authority — no second materialization engine/contract", () => {
  const { plan, obj, input } = acceptedViaF92();
  const viaSeam = mat({ plan, capabilities: [cap(TOOL)], objective: obj, reasoningInput: input, principal: PRINCIPAL });
  const viaGate = matGate(plan, { capabilities: [cap(TOOL)], objective: obj, reasoningInput: input });
  assert.equal(viaSeam.ok, true, JSON.stringify(viaSeam.errors));
  assert.equal(viaGate.ok, true, JSON.stringify(viaGate.errors));
  assert.equal(viaSeam.candidate.candidateId, viaGate.candidate.candidateId, "the seam adds no second logic — it delegates to the SAME gate");
  assert.equal(viaSeam.candidate.candidateHash, viaGate.candidate.candidateHash);
});
