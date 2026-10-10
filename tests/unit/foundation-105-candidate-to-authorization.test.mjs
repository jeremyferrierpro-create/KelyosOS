// tests/unit/foundation-105-candidate-to-authorization.test.mjs
// FOUNDATION-105 — EXECUTION CANDIDATE -> EXPLICIT F83 INVOCATION -> AuthorizationDecision -> STOP.
//
// F105 audits the frontier F82 ExecutionCandidate -> authorization -> inert ExecutionAuthorization.
// That frontier IS the existing F83 pair (contract gate authorizeExecutionCandidate + runtime seam
// authorizeCandidate), already covered by FOUNDATION-83 (unit §21 A-R + integration) and FOUNDATION-94
// (the F82->F83 boundary, unit A-P + integration) and guarded by architecture guards 14ar (F83 internals)
// + 14bc (F94 frontier link). F105 creates NO new authority and NO production change (decision = REUSE).
// It NEVER imports or invokes the F84 execution authority (executeAuthorizedExecution / runAgent /
// ToolExecutor); the whole point is that an AUTHORIZED decision triggers NOTHING.
//
// This file adds ONLY the genuinely-missing increments that the canonical suites never exercise:
//   (1) UNBOUND candidate (the FOUNDATION-104 branch: an accepted plan with NO objective materializes
//       to a candidate whose objectiveId/objectiveHash are null). F83/F94 only ever authorize BOUND
//       candidates with a matching acceptedPlan. No test authorizes an UNBOUND candidate — neither
//       WITHOUT an acceptedPlan (the optional binding is skipped) nor WITH a matching unbound plan
//       (both objectiveId null) — and asserts the decision stays AUTHORIZED, carries the null objective
//       identity, and remains inert/non-executing.
//   (2) CONTEXT-BINDING / NON-REUSABILITY (§5.D, test case 9). F83-M only re-authorizes the SAME
//       candidate (idempotency). No test proves that DISTINCT candidates yield DISTINCT authorization
//       identities and that each ExecutionAuthorization is bound to its OWN candidateHash — i.e. an
//       authorization is not a token reusable for another candidate.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  acceptPlanProposal,
  buildCognitiveContext,
  buildResolutionFromCandidates,
  computeProposalHash,
  deriveCandidateId,
  materializeExecutionCandidate,
  planProposalIdFor,
  authorizeExecutionCandidate,
} from "@kelyos/contracts";
import { authorizeCandidate } from "../../services/api/dist/execution-authorization-boundary.js";

const TEN = "tenant-f105-A";
const PRINCIPAL = { tenantId: TEN, actorId: "ops", scopes: ["agent:run"], role: "operator", expiresAt: 0 };
const TOOL = "tool.report.render";
const TOOLS = new Set([TOOL]);
const POLICY = { maxRiskClass: "L3", requireApprovalAboveRisk: null };

const SOURCE_FOR = { DOCUMENT: "DOCUMENT", PROJECT: "PROJECT", MEMORY: "MEMORY" };
const cand = (type, ref, tenantId) => ({ candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` });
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
function makeProposal({ tenantId = TEN, contextHash, objective: objStatement }) {
  const steps = [{ stepId: "s1", toolId: TOOL, input: { a: 1 }, dependsOn: [], dataRefs: [], rationale: "render" }];
  const provenance = { source: "ollama", provider: "ollama", model: "qwen3:1.7b", modelVersion: "1", plannerVersion: "f60.1", createdAt: "2026-01-01T00:00:00.000Z", correlationId: "c1" };
  const base = { plannerId: "planner-f60", provider: "ollama", model: "qwen3:1.7b", modelVersion: "1", contextHash, tenantId, objective: objStatement, steps, uncertainty: 0.4, missingInfo: [], status: "LLM_PROPOSAL_ACCEPTED", provenance };
  const proposalHash = computeProposalHash(base);
  const proposalId = planProposalIdFor({ tenantId, contextHash, objective: objStatement, steps });
  return { ...base, proposalId, proposalHash };
}
const cap = (toolId, { riskClass = "L1", capabilities = ["report"], deterministic = true, requiresApproval = false } = {}) => ({ toolId, version: "1", riskClass, capabilities, deterministic, requiresApproval });

/** THE F104 -> F105 HANDOFF: a genuinely UNBOUND accepted plan (no objective / no reasoning input),
 *  materialized through the F82 gate into a READY candidate whose objectiveId is null. */
function unboundCandidate(tenantId = TEN, docRef = "doc-1") {
  const context = readyContext(tenantId, docRef);
  const proposal = makeProposal({ tenantId, contextHash: context.contextHash, objective: "unbound objective statement" });
  const acc = acceptPlanProposal(proposal, { expectedTenantId: tenantId, availableToolIds: TOOLS });
  assert.equal(acc.ok, true, JSON.stringify(acc.errors));
  assert.equal(acc.plan.objectiveId, null, "precondition: the accepted plan is unbound (F103/F104)");
  const mat = materializeExecutionCandidate(acc.plan, { expectedTenantId: tenantId, capabilities: [cap(TOOL)] });
  assert.equal(mat.ok, true, JSON.stringify(mat.errors));
  return { plan: acc.plan, candidate: mat.candidate };
}

// ===========================================================================
// Increment (1): UNBOUND candidate -> authorization with null objective identity.
// ===========================================================================

test("F105-1 an UNBOUND READY candidate (F104 branch) is authorized WITHOUT an acceptedPlan into an AUTHORIZED decision that carries null objective identity — and stays inert (AUTHORIZED != EXECUTED, no F84)", () => {
  const { candidate } = unboundCandidate();
  assert.equal(candidate.representation, "EXECUTION_CANDIDATE");
  assert.equal(candidate.objectiveId, null);
  assert.equal(candidate.readiness, "READY");
  const res = authorizeExecutionCandidate(candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  const a = res.authorization;
  assert.equal(a.representation, "EXECUTION_AUTHORIZATION");
  assert.equal(a.decision, "AUTHORIZED");
  assert.deepEqual(a.reasons, []);
  // the null objective identity is carried through, never fabricated.
  assert.equal(a.objectiveId, null);
  assert.equal(a.objectiveHash, null);
  // the candidate + accepted-plan identity linkage is preserved.
  assert.equal(a.candidateId, candidate.candidateId);
  assert.equal(a.candidateHash, candidate.candidateHash);
  assert.equal(a.acceptedPlanId, candidate.acceptedPlanId);
  // STOP: an AUTHORIZED decision is a pure verdict — NO execution/authorization-runtime field, NO F84 surface.
  assert.deepEqual(Object.keys(res).sort(), ["authorization", "errors", "ok"], "the result carries only the decision, never a run");
  for (const banned of ["agentRunId", "run", "response", "executionResult", "toolResult", "executionProof", "goalId", "limits", "execution"]) {
    assert.ok(!(banned in a), `no execution field (${banned}) exists on the decision`);
  }
  assert.ok(!/EXECUTED|COMPLETED|SUCCESS/.test(JSON.stringify(a)), "authorization never prejudges the execution outcome");
});

test("F105-2 an UNBOUND candidate authorized WITH its matching unbound accepted plan passes the null==null binding and yields AUTHORIZED (the objective-binding branch honors absent identity)", () => {
  const { plan, candidate } = unboundCandidate();
  const res = authorizeCandidate({ candidate, policy: POLICY, acceptedPlan: plan, principal: PRINCIPAL });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.equal(res.authorization.decision, "AUTHORIZED");
  assert.equal(res.authorization.objectiveId, null);
  assert.equal(res.authorization.acceptedPlanId, plan.acceptedPlanId, "the unbound accepted-plan binding is honored (null objective on both sides)");
});

// ===========================================================================
// Increment (2): context-binding / non-reusability across distinct candidates.
// ===========================================================================

test("F105-3 an authorization is CONTEXT-BOUND: two distinct candidates yield distinct authorizationIds and each decision binds to its own candidateHash — never a token reusable for another candidate", () => {
  const a = unboundCandidate(TEN, "doc-1");
  const b = unboundCandidate(TEN, "doc-2");
  // two genuinely different candidates (different contextHash -> different proposal -> different candidateHash)
  assert.notEqual(a.candidate.candidateHash, b.candidate.candidateHash, "precondition: the two candidates differ");
  const authA = authorizeExecutionCandidate(a.candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY }).authorization;
  const authB = authorizeExecutionCandidate(b.candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY }).authorization;
  assert.equal(authA.decision, "AUTHORIZED");
  assert.equal(authB.decision, "AUTHORIZED");
  // the decision identity is content-bound to the specific candidate.
  assert.notEqual(authA.authorizationId, authB.authorizationId, "distinct candidates produce distinct authorization identities");
  assert.notEqual(authA.authorizationHash, authB.authorizationHash);
  assert.equal(authA.candidateId, a.candidate.candidateId, "auth A binds to candidate A only");
  assert.equal(authA.candidateHash, a.candidate.candidateHash);
  assert.equal(authB.candidateId, b.candidate.candidateId, "auth B binds to candidate B only");
  assert.equal(authB.candidateHash, b.candidate.candidateHash);
  // an authorization for candidate A is NOT valid for candidate B: re-authorizing B reproduces
  // auth B's identity, not auth A's — there is no cross-candidate reuse path.
  const againB = authorizeExecutionCandidate(b.candidate, { expectedTenantId: TEN, actorId: "ops", policy: POLICY }).authorization;
  assert.equal(againB.authorizationId, authB.authorizationId);
  assert.notEqual(againB.authorizationId, authA.authorizationId);
});
