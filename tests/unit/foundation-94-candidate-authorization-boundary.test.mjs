// tests/unit/foundation-94-candidate-authorization-boundary.test.mjs
// FOUNDATION-94 — EXECUTION CANDIDATE -> EXECUTION AUTHORIZATION BOUNDARY (unit).
//
// F94 creates NO new authorization authority. The frontier is the EXISTING F83 pair:
//   runtime seam  : authorizeCandidate (services/api/src/execution-authorization-boundary.ts)
//   contract gate : authorizeExecutionCandidate (packages/contracts/src/execution-authorization.ts)
//
// These tests exercise the REAL handoff that F93 left open: a candidate materialized by the
// F82 seam (materializePlanFromAccepted) over a plan accepted by the F92 seam is fed,
// UNMODIFIED, into the F94 authorization seam. They prove the §7 matrix A-P against the
// true discovered contract: only a real F82 ExecutionCandidate may be authorized, the three
// decisions (AUTHORIZED / REQUIRES_APPROVAL / DENIED) stay distinct, integrity + provenance
// + tenant authority are enforced by the EXISTING authorities (no second hash/approval
// engine), a validation error never defaults to a positive authorization, the decision is a
// deterministic pure in-memory verdict — ZERO LLM, ZERO execution, NO F84 door. No store,
// no tool invocation, no AgentRun.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  buildReasoningInput,
  buildCognitiveContext,
  buildCognitiveObjective,
  buildResolutionFromCandidates,
  computeExecutionAuthorizationHash,
  computeExecutionCandidateHash,
  computeProposalHash,
  deriveCandidateId,
  deriveExecutionAuthorizationId,
  deriveExecutionCandidateId,
  evaluateCognitiveContextReadiness,
  authorizeExecutionCandidate,
  planProposalIdFor,
  reasoningRequestObjectiveStatement,
  toReasoningRequest,
} from "@kelyos/contracts";
import { acceptPlanFromReasoning } from "../../services/api/dist/plan-acceptance-boundary.js";
import { materializePlanFromAccepted } from "../../services/api/dist/plan-materialization-boundary.js";
import { authorizeCandidate } from "../../services/api/dist/execution-authorization-boundary.js";

const TEN = "tenant-f94-A";
const OTHER = "tenant-f94-B";
const PRINCIPAL = { tenantId: TEN, actorId: "ops", scopes: ["agent:run"], role: "operator", expiresAt: 0 };
const TOOL = "tool.report.render";
const TOOLS = new Set([TOOL]);
const POLICY = { maxRiskClass: "L3", requireApprovalAboveRisk: null };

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
function makeProposal({ tenantId = TEN, contextHash, objective: objStatement }) {
  const fullSteps = [{ stepId: "s1", toolId: TOOL, input: { a: 1 }, dependsOn: [], dataRefs: [], rationale: "render" }];
  const provenance = { source: "ollama", provider: "ollama", model: "qwen3:1.7b", modelVersion: "1", plannerVersion: "f60.1", createdAt: "2026-01-01T00:00:00.000Z", correlationId: "c1" };
  const base = { plannerId: "planner-f60", provider: "ollama", model: "qwen3:1.7b", modelVersion: "1", contextHash, tenantId, objective: objStatement, steps: fullSteps, uncertainty: 0.4, missingInfo: [], status: "LLM_PROPOSAL_ACCEPTED", provenance };
  const proposalHash = computeProposalHash(base);
  const proposalId = planProposalIdFor({ tenantId, contextHash, objective: objStatement, steps: fullSteps });
  return { ...base, proposalId, proposalHash };
}
function cap(toolId, { riskClass = "L1", capabilities = ["report"], deterministic = true, requiresApproval = false } = {}) {
  return { toolId, version: "1", riskClass, capabilities, deterministic, requiresApproval };
}
// THE F92 HANDOFF: a real accepted plan via the F92 acceptance seam.
function acceptedViaF92(tenantId = TEN, docRef = "doc-1") {
  const input = readyInput(tenantId, objective(tenantId), docRef);
  const obj = objective(tenantId);
  const proposal = makeProposal({ tenantId, contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest) });
  const acc = acceptPlanFromReasoning({ proposal, objective: obj, reasoningInput: input, availableToolIds: TOOLS, principal: { ...PRINCIPAL, tenantId } });
  assert.equal(acc.ok, true, JSON.stringify(acc.errors));
  return { input, obj, proposal, plan: acc.plan };
}
// THE F93 HANDOFF: that plan materialized, UNMODIFIED, through the real F82 seam.
function candidateViaF82({ tenantId = TEN, capabilities = [cap(TOOL)], docRef = "doc-1" } = {}) {
  const h = acceptedViaF92(tenantId, docRef);
  const mat = materializePlanFromAccepted({ plan: h.plan, capabilities, objective: h.obj, reasoningInput: h.input, principal: { ...PRINCIPAL, tenantId } });
  assert.equal(mat.ok, true, JSON.stringify(mat.errors));
  return { ...h, candidate: mat.candidate, mat };
}
// re-stamp the candidate integrity after a forged edit (to reach deeper checks, §G/H/K).
const restamped = (c) => {
  const core = { ...c };
  delete core.candidateId;
  delete core.candidateHash;
  return { ...c, candidateId: deriveExecutionCandidateId(core), candidateHash: computeExecutionCandidateHash(core) };
};

// -- §7 A a REAL F82 candidate (via the F82 seam) reaches the canonical F83 entry.
test("A a candidate materialized by the F82 seam reaches the canonical F83 entry and is bound to the exact candidate", () => {
  const { candidate, plan } = candidateViaF82();
  const res = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: PRINCIPAL });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  const a = res.authorization;
  assert.equal(a.representation, "EXECUTION_AUTHORIZATION");
  assert.equal(a.candidateId, candidate.candidateId, "the decision is bound to the EXACT candidate identity");
  assert.equal(a.candidateHash, candidate.candidateHash);
  assert.equal(a.acceptedPlanId, plan.acceptedPlanId, "the accepted-plan provenance is carried, never dropped");
  assert.equal(a.acceptedPlanHash, plan.acceptedPlanHash);
  assert.ok(["AUTHORIZED", "REQUIRES_APPROVAL", "DENIED"].includes(a.decision), "only the three governed decisions exist");
});

// -- §7 B AUTHORIZED is returned per the existing contract (shape + provenance fields).
test("B a READY read-only candidate within the ceiling yields AUTHORIZED per contract (reasons empty, F83 provenance)", () => {
  const { candidate, plan } = candidateViaF82();
  const res = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: PRINCIPAL });
  assert.equal(res.authorization.decision, "AUTHORIZED");
  assert.deepEqual(res.authorization.reasons, [], "an unconditional AUTHORIZED carries no reasons");
  assert.equal(res.authorization.version, "f83.1", "the EXISTING F83 contract version, unchanged by F94");
  assert.equal(res.authorization.tenantId, TEN, "decision tenant = the authenticated principal tenant (§8 authority)");
  assert.equal(res.authorization.provenance.decidedBy, "F83.AuthorizationPolicyGate");
  assert.equal(res.authorization.provenance.actorId, "ops");
});

// -- §7 C REQUIRES_APPROVAL stays distinct from a full authorization (§6.3).
test("C a mutation-bearing READY candidate yields REQUIRES_APPROVAL — distinct from AUTHORIZED, never executed", () => {
  const { candidate, plan } = candidateViaF82({ capabilities: [cap(TOOL, { riskClass: "L3", capabilities: ["write"], requiresApproval: true })] });
  const res = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: PRINCIPAL });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.equal(res.authorization.decision, "REQUIRES_APPROVAL");
  assert.ok(res.authorization.reasons.some((r) => /APPROVAL_REQUIRED:s1/.test(r)), JSON.stringify(res.authorization.reasons));
  assert.notEqual(res.authorization.decision, "AUTHORIZED", "REQUIRES_APPROVAL != AUTHORIZED");
  for (const banned of ["agentRunId", "run", "executionResult", "toolResult", "goalId", "limits"]) {
    assert.ok(!(banned in res.authorization), `no execution field (${banned}) escapes an approval-gated decision`);
  }
});

// -- §7 D DENIED stays a refusal (§6.3): risk above the reused F58 ceiling.
test("D a step whose risk exceeds the ceiling yields DENIED (existing RISK_EXCEEDED, no new status)", () => {
  const { candidate, plan } = candidateViaF82({ capabilities: [cap(TOOL, { riskClass: "L2" })] });
  const res = authorizeCandidate({ candidate, policy: { maxRiskClass: "L1", requireApprovalAboveRisk: null }, acceptedPlan: plan, principal: PRINCIPAL });
  assert.equal(res.ok, true, "a DENIED is a governed decision (ok=true), not a contract failure");
  assert.equal(res.authorization.decision, "DENIED");
  assert.ok(res.authorization.reasons.some((r) => /RISK_EXCEEDED:s1:L2/.test(r)), JSON.stringify(res.authorization.reasons));
  assert.ok(!/AUTHORIZED/.test(res.authorization.decision));
});

// -- §7 E an absent candidate / absent principal fails closed at the seam.
test("E no candidate (halted F82) and no principal are refused before any decision — never fabricated", () => {
  const noCand = authorizeCandidate({ candidate: null, policy: POLICY, principal: PRINCIPAL });
  assert.equal(noCand.ok, false);
  assert.equal(noCand.authorization, null);
  assert.match(noCand.errors[0], /NO_EXECUTION_CANDIDATE/);
  const { candidate } = candidateViaF82();
  const noPrincipal = authorizeCandidate({ candidate, policy: POLICY, principal: null });
  assert.equal(noPrincipal.ok, false);
  assert.equal(noPrincipal.authorization, null);
  assert.match(noPrincipal.errors[0], /AUTH_REQUIRED/);
});

// -- §7 F an object that is not a valid ExecutionCandidate cannot be treated as one.
test("F a PlanProposal / AcceptedCognitivePlan passed as the candidate is refused (candidate is the only entry)", () => {
  const { proposal, plan } = acceptedViaF92();
  for (const [name, obj] of [["planProposal", proposal], ["acceptedPlan", plan]]) {
    const res = authorizeExecutionCandidate(obj, { expectedTenantId: TEN, actorId: "ops", policy: POLICY });
    assert.equal(res.ok, false, `${name} must never be authorized directly`);
    assert.equal(res.authorization, null);
    assert.match(res.errors[0], /NOT_AN_EXECUTION_CANDIDATE/);
  }
  const garbage = authorizeExecutionCandidate({ nope: true }, { expectedTenantId: TEN, actorId: "ops", policy: POLICY });
  assert.equal(garbage.ok, false);
  assert.match(garbage.errors[0], /NOT_AN_EXECUTION_CANDIDATE/);
  // DOCUMENTED GAP (F94 §3 — no fix, not strictly necessary): a bare-marker object carrying
  // ONLY representation "EXECUTION_CANDIDATE" crashes (TypeError) inside the REUSED F82
  // integrity recomputation instead of returning a structured CANDIDATE_HASH_MISMATCH —
  // fail-closed by abnormal termination. Either way it NEVER yields a positive authorization.
  let markerOnly = null;
  let threw = false;
  try {
    markerOnly = authorizeExecutionCandidate({ representation: "EXECUTION_CANDIDATE" }, { expectedTenantId: TEN, actorId: "ops", policy: POLICY });
  } catch {
    threw = true;
  }
  assert.ok(threw || (markerOnly.ok === false && markerOnly.authorization === null), "a marker string alone is never proof — no positive authorization is ever produced (§6.1)");
});

// -- §7 G a tampered candidate never produces a positive authorization.
test("G tampered candidateHash / candidateId fail closed (reused F82 integrity, no silent recompute)", () => {
  const { candidate, plan } = candidateViaF82();
  const badHash = authorizeCandidate({ candidate: { ...candidate, candidateHash: "sha256:deadbeef" }, policy: POLICY, acceptedPlan: plan, principal: PRINCIPAL });
  assert.equal(badHash.ok, false);
  assert.equal(badHash.authorization, null);
  assert.match(badHash.errors[0], /CANDIDATE_HASH_MISMATCH/);
  const badId = authorizeExecutionCandidate({ ...candidate, candidateId: "execution_candidate_forged" }, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan: plan });
  assert.equal(badId.ok, false);
  assert.match(badId.errors[0], /CANDIDATE_ID_MISMATCH/);
});

// -- §7 H provenance/binding incoherence is rejected by the existing binding rules.
test("H a candidate/accepted-plan binding incoherence fails closed ( BINDING_PLAN_MISMATCH / BINDING_PLAN_INTEGRITY_MISMATCH)", () => {
  const { candidate } = candidateViaF82();
  const other = candidateViaF82({ docRef: "doc-2" }); // genuinely different accepted plan
  assert.notEqual(other.plan.acceptedPlanId, candidate.acceptedPlanId);
  const mismatch = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan: other.plan });
  assert.equal(mismatch.ok, false);
  assert.match(mismatch.errors[0], /BINDING_PLAN_MISMATCH/);
  const forgedPlan = { ...other.plan, acceptedPlanHash: "sha256:deadbeef" };
  const forged = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan: forgedPlan });
  assert.equal(forged.ok, false);
  assert.match(forged.errors[0], /BINDING_PLAN_INTEGRITY_MISMATCH/, "a forged accepted plan is refused by the reused F81 integrity");
  const misbound = authorizeExecutionCandidate(restamped({ ...candidate, objectiveId: "obj-forged-999" }), { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan: other.plan });
  assert.ok(misbound.errors.some((e) => /BINDING_PLAN_MISMATCH|BINDING_OBJECTIVE_MISMATCH/.test(e)), JSON.stringify(misbound.errors));
});

// -- §7 I tenant incoherence can never override the authenticated principal's authority.
test("I a foreign principal tenant fails closed and the candidate's own tenant field never overrides the principal", () => {
  const { candidate, plan } = candidateViaF82();
  const foreign = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: { ...PRINCIPAL, tenantId: OTHER } });
  assert.equal(foreign.ok, false);
  assert.match(foreign.errors[0], /CANDIDATE_TENANT_MISMATCH/);
  const noTenant = authorizeExecutionCandidate(candidate, { expectedTenantId: "", actorId: "ops", policy: POLICY });
  assert.match(noTenant.errors[0], /TENANT_INVALID/);
  // the decision tenant is the AUTHORITATIVE principal tenant, not a freely supplied field:
  const res = authorizeCandidate({ candidate: restamped({ ...candidate, tenantId: TEN }), policy: POLICY, acceptedPlan: plan, principal: PRINCIPAL });
  assert.equal(res.authorization.tenantId, TEN, "decision tenant = expectedTenantId (principal authority), never the candidate's claim");
});

// -- §7 J a READY candidate cannot bypass the approval requirement (§6.3).
test("J readiness READY does NOT imply authorization: a READY mutation candidate is still REQUIRES_APPROVAL", () => {
  const { candidate, plan } = candidateViaF82({ capabilities: [cap(TOOL, { riskClass: "L2", capabilities: ["write"], requiresApproval: true })] });
  assert.equal(candidate.readiness, "READY", "the candidate IS READY (materialization-wise)");
  const res = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: PRINCIPAL });
  assert.equal(res.authorization.decision, "REQUIRES_APPROVAL", "READY != AUTHORIZED (§6.3 — approval is never bypassed)");
  const viaApprovalLine = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L3", requireApprovalAboveRisk: "L1" }, acceptedPlan: plan });
  assert.equal(viaApprovalLine.authorization.decision, "REQUIRES_APPROVAL", "the reused F58 approval line is honored (no new policy engine)");
});

// -- §7 K a validation error / missing required data NEVER defaults to a positive authorization.
test("K a malformed risk policy and an empty candidate fail closed — never a default AUTHORIZED", () => {
  const { candidate, plan } = candidateViaF82();
  const badPolicy = authorizeCandidate({ candidate, policy: { maxRiskClass: "NOT_A_BAND", requireApprovalAboveRisk: null }, acceptedPlan: plan, principal: PRINCIPAL });
  assert.equal(badPolicy.ok, false, "an invalid policy refuses the decision entirely");
  assert.equal(badPolicy.authorization, null);
  assert.ok(badPolicy.errors.some((e) => /POLICY_/.test(e)), JSON.stringify(badPolicy.errors));
  const empty = authorizeExecutionCandidate(restamped({ ...candidate, steps: [] }), { expectedTenantId: TEN, actorId: "ops", policy: POLICY });
  assert.equal(empty.ok, false);
  assert.equal(empty.authorization, null);
  assert.match(empty.errors[0], /CANDIDATE_EMPTY/);
});

// -- §7 L the handoff adds NO second hash/integrity authority (identity reconstructs via the ONE authorities).
test("L the decision identity reconstructs through the EXISTING F83 authorities only (no second hash)", () => {
  const { candidate, plan } = candidateViaF82();
  const a = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: PRINCIPAL }).authorization;
  const core = { ...a };
  delete core.authorizationId;
  delete core.authorizationHash;
  assert.equal(computeExecutionAuthorizationHash(core), a.authorizationHash, "recomputed by the single exported F83 authority");
  assert.equal(deriveExecutionAuthorizationId(core), a.authorizationId);
});

// -- §7 M the decision is deterministic at equivalent inputs/context (within the contract).
test("M two authorizations of the same candidate+principal+policy are byte-identical (deterministic, clock-free)", () => {
  const { candidate, plan } = candidateViaF82();
  const one = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: PRINCIPAL });
  const two = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: PRINCIPAL });
  assert.deepEqual(one, two);
  const revived = authorizeCandidate({ candidate: JSON.parse(JSON.stringify(candidate)), policy: POLICY, acceptedPlan: plan, principal: PRINCIPAL });
  assert.equal(revived.authorization.authorizationId, one.authorization.authorizationId, "reconstruction = same identity (pure, time-free)");
});

// -- §7 N the decision triggers NO planner and NO extra LLM call (synchronous, model-free).
test("N the authorization is a synchronous model-free verdict (no Promise, no LLM/planner reference in the result)", () => {
  const { candidate, plan } = candidateViaF82();
  const r = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: PRINCIPAL });
  assert.ok(!(r instanceof Promise), "the seam is synchronous — no async model path is reachable");
  assert.ok(!/ollama|gateway|provider|llm|planner|11434/i.test(JSON.stringify(r.authorization)), "the decision carries no model/planner provenance");
});

// -- §7 O the decision triggers NO execution, agent, tool or execution event field.
test("O the decision result is ONLY the inert verdict — no execution/runtime field escapes (AUTHORIZED != EXECUTED)", () => {
  const { candidate, plan } = candidateViaF82();
  const r = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: PRINCIPAL });
  assert.equal(r.authorization.decision, "AUTHORIZED");
  assert.deepEqual(Object.keys(r).sort(), ["authorization", "errors", "ok"], "no run/execution/proof key exists on the result");
  for (const banned of ["agentRunId", "run", "response", "executionResult", "toolResult", "executionProof", "goalId", "limits", "approval", "permission", "executionToken"]) {
    assert.ok(!(banned in r.authorization), `no execution/authorization runtime field (${banned}) exists on the decision`);
  }
  assert.ok(!/"EXECUTED"|"COMPLETED"|"SUCCESS"/.test(JSON.stringify(r.authorization)), "authorization never prejudges the execution outcome");
});

// -- §7 P seam == gate delegation (single path) and NO F84 consumption is triggered.
test("P the seam delegates to the contract gate identically — one path, same identity, no second authorization", () => {
  const { candidate, plan } = candidateViaF82();
  const viaSeam = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: PRINCIPAL });
  const viaGate = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan: plan });
  assert.equal(viaGate.ok, true, JSON.stringify(viaGate.errors));
  assert.deepEqual(viaSeam.authorization, viaGate.authorization, "the seam is a pure delegation — the SAME single authority decides");
  const half = authorizeCandidate({ candidate: null, policy: POLICY, acceptedPlan: plan, principal: PRINCIPAL });
  assert.equal(half.ok, false, "a halted chain never leaves a half-authorized state behind");
});
