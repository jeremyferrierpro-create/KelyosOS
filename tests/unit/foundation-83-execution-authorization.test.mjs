// tests/unit/foundation-83-execution-authorization.test.mjs
// FOUNDATION-83 — EXECUTION AUTHORIZATION BOUNDARY (unit).
// Proves the deterministic, ZERO-LLM, ZERO-EXECUTION authorization DECISION over the F82
// inert ExecutionCandidate, reusing the existing F58 risk policy + F81/F82 integrity + F18
// hash. Covers the mandated §21 matrix (A-Q + the risk case) + determinism (§17).
// No execution, no AgentRun, no tool invocation, no LLM, no store.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  acceptPlanProposal,
  buildReasoningInput,
  buildCognitiveContext,
  buildCognitiveObjective,
  buildResolutionFromCandidates,
  computeAcceptedPlanHash,
  computeExecutionAuthorizationHash,
  computeExecutionCandidateHash,
  computeProposalHash,
  deriveAcceptedPlanId,
  deriveCandidateId,
  deriveExecutionAuthorizationId,
  deriveExecutionCandidateId,
  evaluateCognitiveContextReadiness,
  materializeExecutionCandidate,
  authorizeExecutionCandidate,
  planProposalIdFor,
  reasoningRequestObjectiveStatement,
  toReasoningRequest,
} from "@kelyos/contracts";
import { authorizeCandidate } from "../../services/api/dist/execution-authorization-boundary.js";

const TEN = "tenant-f83-A";
const OTHER = "tenant-f83-B";
const PRINCIPAL = { tenantId: TEN, actorId: "ops", scopes: ["agent:run"], role: "operator", expiresAt: 0 };
const TOOL = "tool.report.render";
const TOOLS = new Set([TOOL]);
const POLICY = { maxRiskClass: "L3", requireApprovalAboveRisk: null };

const SOURCE_FOR = { DOCUMENT: "DOCUMENT", PROJECT: "PROJECT", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function baseDraft(tenantId, overrides = {}) {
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
    assembledAt: null, ...overrides,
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
function makeProposal({ tenantId = TEN, contextHash, objective: objStatement, overrides = {} }) {
  const fullSteps = [{ stepId: "s1", toolId: TOOL, input: { a: 1 }, dependsOn: [], dataRefs: [], rationale: "render" }];
  const provenance = { source: "ollama", provider: "ollama", model: "qwen3:1.7b", modelVersion: "1", plannerVersion: "f60.1", createdAt: "2026-01-01T00:00:00.000Z", correlationId: "c1", ...overrides.provenance };
  const base = { plannerId: "planner-f60", provider: "ollama", model: "qwen3:1.7b", modelVersion: "1", contextHash, tenantId, objective: objStatement, steps: fullSteps, uncertainty: 0.4, missingInfo: [], status: "LLM_PROPOSAL_ACCEPTED", provenance, ...overrides.body };
  const proposalHash = computeProposalHash(base);
  const proposalId = planProposalIdFor({ tenantId, contextHash, objective: objStatement, steps: fullSteps });
  return { ...base, proposalId, proposalHash };
}
// Build a VALID F81 accepted plan + the F82 candidate over it (a READY candidate by default).
function chain({ tenantId = TEN, capabilities = [cap(TOOL)], docRef = "doc-1" } = {}) {
  const input = readyInput(tenantId, objective(tenantId), docRef);
  const obj = objective(tenantId);
  const proposal = makeProposal({ tenantId, contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest) });
  const accepted = acceptPlanProposal(proposal, { expectedTenantId: tenantId, availableToolIds: TOOLS, objective: obj, reasoningInput: input });
  assert.equal(accepted.ok, true, JSON.stringify(accepted.errors));
  const mat = materializeExecutionCandidate(accepted.plan, { expectedTenantId: tenantId, capabilities, objective: obj, reasoningInput: input });
  return { input, obj, proposal, acceptedPlan: accepted.plan, candidate: mat.candidate, mat };
}
function cap(toolId, { riskClass = "L1", capabilities = ["report"], deterministic = true, requiresApproval = false } = {}) {
  return { toolId, version: "1", riskClass, capabilities, deterministic, requiresApproval };
}
// Build a READY candidate once and reuse it for most cases.
function readyCandidate() {
  return chain();
}

// -- §21 A a valid READY candidate within the ceiling -> AUTHORIZED (no execution).
test("A a READY candidate within the risk ceiling with no mutation -> decision AUTHORIZED (never executed)", () => {
  const { candidate, acceptedPlan } = readyCandidate();
  const res = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.equal(res.authorization.decision, "AUTHORIZED");
  assert.deepEqual(res.authorization.reasons, []);
  assert.equal(res.authorization.representation, "EXECUTION_AUTHORIZATION");
  assert.equal(res.authorization.candidateId, candidate.candidateId);
  assert.equal(res.authorization.acceptedPlanId, acceptedPlan.acceptedPlanId);
});

// -- §21 B an invalid (tampered) candidate input is rejected — the gate never decides on garbage.
test("B a non-candidate object (invalid input) is rejected before any decision", () => {
  const res = authorizeExecutionCandidate({ nope: true }, { expectedTenantId: TEN, actorId: "ops", policy: POLICY });
  assert.equal(res.ok, false);
  assert.equal(res.authorization, null);
  assert.ok(res.errors.some((e) => /NOT_AN_EXECUTION_CANDIDATE|CANDIDATE_ABSENT/.test(e)), JSON.stringify(res.errors));
});

// -- §21 C a BLOCKED/NOT_READY candidate is DENIED, never promoted to AUTHORIZED.
test("C a NOT_READY candidate (tool with no capability reference) is DENIED, never AUTHORIZED", () => {
  const { candidate, acceptedPlan } = chain({ capabilities: [] }); // STEP_CAPABILITY_UNAVAILABLE -> NOT_READY
  assert.equal(candidate.readiness, "NOT_READY");
  const res = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan });
  assert.equal(res.ok, true);
  assert.equal(res.authorization.decision, "DENIED");
  assert.ok(res.authorization.reasons.some((r) => /READINESS_NOT_READY:NOT_READY/.test(r)), JSON.stringify(res.authorization.reasons));
});

// -- §21 D INSUFFICIENT (F82 produced no candidate) -> nothing to authorize, fail-closed.
test("D no candidate at all (F82 halted) yields NO_EXECUTION_CANDIDATE, never a fabricated authorization", () => {
  const r = authorizeCandidate({ candidate: null, policy: POLICY, principal: PRINCIPAL });
  assert.equal(r.ok, false);
  assert.equal(r.authorization, null);
  assert.match(r.errors[0], /NO_EXECUTION_CANDIDATE/);
  const noPrincipal = authorizeCandidate({ candidate: null, policy: POLICY, principal: null });
  assert.match(noPrincipal.errors[0], /AUTH_REQUIRED/);
});

// -- §21 E an UNKNOWN step (PARTIAL readiness) is DENIED — UNKNOWN is NEVER promoted.
test("E an UNKNOWN-readiness candidate (PARTIAL) is DENIED — UNKNOWN is never promoted to AUTHORIZED", () => {
  const { candidate, acceptedPlan } = chain({ capabilities: [cap(TOOL, { riskClass: "UNKNOWN", capabilities: [] })] });
  assert.equal(candidate.readiness, "PARTIAL");
  assert.equal(candidate.steps[0].materializationStatus, "UNKNOWN");
  const res = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan });
  assert.equal(res.ok, true);
  assert.equal(res.authorization.decision, "DENIED");
  assert.ok(res.authorization.reasons.some((r) => /STEP_NOT_READY:s1:UNKNOWN/.test(r)), JSON.stringify(res.authorization.reasons));
  assert.ok(!/AUTHORIZED/.test(res.authorization.decision), "an UNKNOWN step never becomes an AUTHORIZED decision");
});

// -- §21 F a foreign authoritative tenant fails closed (§8).
test("F a foreign authoritative tenant fails closed (candidate/tenant divergence)", () => {
  const { candidate, acceptedPlan } = readyCandidate();
  const res = authorizeExecutionCandidate(candidate, { expectedTenantId: OTHER, actorId: "ops", policy: POLICY, acceptedPlan });
  assert.equal(res.ok, false);
  assert.match(res.errors[0], /CANDIDATE_TENANT_MISMATCH/);
  assert.equal(authorizeExecutionCandidate(candidate, { expectedTenantId: "", actorId: "ops", policy: POLICY }).errors[0], "TENANT_INVALID: an authoritative runtime tenant is required");
});

// -- §21 G an objective binding mismatch (candidate vs supplied accepted plan) fails closed (§9).
test("G a broken objective binding against the accepted plan fails closed", () => {
  const { candidate, acceptedPlan } = readyCandidate();
  // forge the candidate's objective identity (re-stamp the candidate integrity so the
  // gate reaches the binding check): the accepted-plan id still matches, the objective does not.
  const misbound = { ...candidate, objectiveId: "obj-different-999", objectiveHash: "sha256:different" };
  const core = { ...misbound }; delete core.candidateId; delete core.candidateHash;
  const reforged = { ...misbound, candidateId: deriveExecutionCandidateId(core), candidateHash: computeExecutionCandidateHash(core) };
  const res = authorizeExecutionCandidate(reforged, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /BINDING_OBJECTIVE_MISMATCH/.test(e)), JSON.stringify(res.errors));
});

// -- §21 H a plan binding mismatch (candidate not bound to the supplied plan) fails closed (§9).
test("H a candidate bound to a different accepted plan is rejected (plan binding mismatch)", () => {
  const { candidate } = readyCandidate();
  const other = chain({ docRef: "doc-2" }); // a genuinely different accepted plan (same tenant)
  assert.notEqual(other.acceptedPlan.acceptedPlanId, candidate.acceptedPlanId, "the two chains must be distinct");
  const res = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan: other.acceptedPlan });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /BINDING_PLAN_MISMATCH/.test(e)), JSON.stringify(res.errors));
});

// -- §21 I a tampered candidate hash is rejected — no silent recompute (§18).
test("I a tampered candidateHash fails closed (integrity)", () => {
  const { candidate, acceptedPlan } = readyCandidate();
  const tampered = { ...candidate, candidateHash: "sha256:deadbeef" };
  const res = authorizeExecutionCandidate(tampered, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan });
  assert.equal(res.ok, false);
  assert.match(res.errors[0], /CANDIDATE_HASH_MISMATCH/);
});

// -- §21 J an unaccepted plan (a raw PlanProposal passed as the binding plan) is refused (§9/§10).
test("J a supplied plan that is not an AcceptedCognitivePlan (raw proposal) is refused at the binding", () => {
  const { candidate, proposal } = readyCandidate();
  const res = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan: proposal });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /BINDING_NOT_AN_ACCEPTED_PLAN/.test(e)), JSON.stringify(res.errors));
});

// -- §21 K a raw PlanProposal can NEVER be authorized directly — candidate is the ONLY entry (§10).
test("K a PlanProposal passed as the candidate is refused (no direct proposal authorization)", () => {
  const { proposal } = readyCandidate();
  const res = authorizeExecutionCandidate(proposal, { expectedTenantId: TEN, actorId: "ops", policy: POLICY });
  assert.equal(res.ok, false);
  assert.equal(res.authorization, null);
  assert.match(res.errors[0], /NOT_AN_EXECUTION_CANDIDATE/);
});

// -- §21 L a mutation-bearing / approval-above-risk candidate is REQUIRES_APPROVAL, NOT executed (§11/§19).
test("L a mutation-bearing step yields REQUIRES_APPROVAL (never AUTHORIZED, never EXECUTED)", () => {
  const { candidate, acceptedPlan } = chain({ capabilities: [cap(TOOL, { riskClass: "L3", capabilities: ["write"], requiresApproval: true })] });
  assert.equal(candidate.steps[0].mutationPotential, "MUTATION_BEARING");
  const res = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.equal(res.authorization.decision, "REQUIRES_APPROVAL");
  assert.ok(res.authorization.reasons.some((r) => /APPROVAL_REQUIRED:s1/.test(r)));
  assert.notEqual(res.authorization.decision, "AUTHORIZED", "REQUIRES_APPROVAL != AUTHORIZED");
  for (const banned of ["agentRunId", "run", "executionResult", "toolResult", "goalId", "limits"]) {
    assert.ok(!(banned in res.authorization), `no execution field (${banned}) escapes an authorization decision`);
  }
});

// -- §21 L2 risk above the ceiling is DENIED (§12), using the existing taxonomy only.
test("L2 a step whose risk exceeds the ceiling is DENIED (reuse of AGENT_RISK_BANDS/riskRank)", () => {
  const { candidate, acceptedPlan } = chain({ capabilities: [cap(TOOL, { riskClass: "L2" })] });
  const res = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: { maxRiskClass: "L1", requireApprovalAboveRisk: null }, acceptedPlan });
  assert.equal(res.ok, true);
  assert.equal(res.authorization.decision, "DENIED");
  assert.ok(res.authorization.reasons.some((r) => /RISK_EXCEEDED:s1:L2/.test(r)), JSON.stringify(res.authorization.reasons));
});

// -- §21 M an already-authorized candidate re-authorizes to the identical idempotent decision (§17).
test("M re-authorizing the same candidate+principal+policy is idempotent (same identity)", () => {
  const { candidate, acceptedPlan } = readyCandidate();
  const one = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan });
  const two = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan });
  assert.equal(one.authorization.authorizationId, two.authorization.authorizationId);
  assert.equal(one.authorization.authorizationHash, two.authorization.authorizationHash);
});

// -- §21 N restart determinism: a reconstructed (JSON round-trip) candidate yields the same decision (§17).
test("N a reconstructed candidate after a 'restart' yields the identical decision + identity", () => {
  const { candidate, acceptedPlan } = readyCandidate();
  const revived = JSON.parse(JSON.stringify(candidate));
  const res = authorizeExecutionCandidate(revived, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan });
  const base = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan });
  assert.equal(res.authorization.authorizationId, base.authorization.authorizationId, "durability = deterministic reconstruction, no store");
  assert.equal(res.authorization.decision, "AUTHORIZED");
  const core = { ...res.authorization }; delete core.authorizationId; delete core.authorizationHash;
  assert.equal(computeExecutionAuthorizationHash(core), res.authorization.authorizationHash);
  assert.equal(deriveExecutionAuthorizationId(core), res.authorization.authorizationId);
});

// -- §21 O zero execution: an AUTHORIZED decision carries NO AgentRun / run / execution field (§14/§22).
test("O an AUTHORIZED decision carries no execution/runtime field and returns no run (AUTHORIZED != EXECUTED)", () => {
  const { candidate, acceptedPlan } = readyCandidate();
  const res = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan });
  assert.equal(res.authorization.decision, "AUTHORIZED");
  assert.deepEqual(Object.keys(res).sort(), ["authorization", "errors", "ok"], "the result carries only the decision, never a run");
  for (const banned of ["agentRunId", "run", "response", "executionResult", "toolResult", "executionProof", "goalId", "limits", "approval", "permission"]) {
    assert.ok(!(banned in res.authorization), `no execution/authorization field (${banned}) exists on the decision`);
  }
});

// -- §21 P zero LLM: the decision is a synchronous pure function, no provider/gateway is reachable (§15).
test("P the authorization is a pure synchronous decision with no LLM/provider dependency (§15)", () => {
  const { candidate, acceptedPlan } = readyCandidate();
  const res = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan });
  assert.ok(typeof res === "object" && typeof res.then !== "function", "the gate is synchronous (no async model call)");
  assert.ok(!/LLM|ollama|provider|gateway|infer/i.test(JSON.stringify(res.authorization)), "the decision never references a model path");
});

// -- §21 Q cross-tenant: a foreign principal at the compositor fails closed (§8).
test("Q a cross-tenant principal at the compositor fails closed (fail-closed seam)", () => {
  const { candidate } = readyCandidate();
  const res = authorizeCandidate({ candidate, policy: POLICY, principal: { ...PRINCIPAL, tenantId: OTHER } });
  assert.equal(res.ok, false);
  assert.equal(res.authorization, null);
  assert.match(res.errors[0], /CANDIDATE_TENANT_MISMATCH/);
});

// -- §5/§6 the decision representation is distinct from the candidate and never an execution status.
test("R the ExecutionAuthorization is a distinct, non-executing representation", () => {
  const { candidate, acceptedPlan } = readyCandidate();
  const res = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY, acceptedPlan });
  assert.equal(candidate.representation, "EXECUTION_CANDIDATE");
  assert.equal(res.authorization.representation, "EXECUTION_AUTHORIZATION");
  assert.notEqual(res.authorization.representation, candidate.representation);
  assert.ok(["DENIED", "REQUIRES_APPROVAL", "AUTHORIZED"].includes(res.authorization.decision), "only the three governed decisions are emitted");
  assert.ok(!/EXECUTED|COMPLETED|SUCCESS/.test(JSON.stringify(res.authorization)), "no EXECUTED/COMPLETED/SUCCESS status ever appears");
});
