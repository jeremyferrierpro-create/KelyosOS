// tests/unit/foundation-103-proposal-to-acceptance.test.mjs
// FOUNDATION-103 — PlanProposal (F91) -> EXPLICIT decision -> accepted/refused plan (F92) -> STOP.
//
// F103 is a REUSE audit of the frontier already implemented by the EXISTING F81 pair:
//   contract gate : acceptPlanProposal      (packages/contracts/src/plan-acceptance.ts)
//   runtime seam  : acceptPlanFromReasoning (services/api/src/plan-acceptance-boundary.ts)
// The dedicated F81 unit suite (cases A-N) and the F92 boundary suites (unit A-P +
// integration real chain) already prove the happy bound handoff, the structural
// refusals (empty/unknown-tool/step/cyclic/provenance), tamper integrity, tenant
// isolation, the §11/§12 binding-mismatch gates, determinism, and the inert
// non-authorizing DTO. This file adds ONLY the genuinely-missing increments that
// NEITHER F81 nor F92 exercised, all inside the existing contract (no new behaviour):
//
//   (1) the UNBOUND acceptance branch — the contract gate called with NEITHER an
//       accepted objective NOR a reasoning input (both optional, §11/§12 "null when
//       none was supplied"). A structurally-valid F80 proposal is still accepted into
//       an inert AcceptedCognitivePlan whose binding identities are all null, while
//       still carrying NO authorization / execution surface and staying deterministic.
//   (2) the bound-vs-unbound identity delta — the §11/§12 identities participate in the
//       accepted-plan fingerprint, so the SAME proposal yields different acceptedPlanIds
//       bound vs unbound, yet the same proposalId + contextHash (binding ADDS identity,
//       never rewrites the proposal).
//   (3) acceptance is ONLY ever the explicit invocation — a foreign authoritative tenant
//       is a safe refusal (plan=null) and the proposal object is byte-identical before
//       and after, proving no automatic / self-acceptance path at the frontier.
//   (4) unbound determinism/replay — the same unbound decision reproduces an identical
//       acceptedPlanId + acceptedPlanHash (no clock / random consulted by the gate).
//
// PRIMARY-CHAIN NOTE: this file uses the real production contract gate + real builders
// directly (no mocks). The real F90->F91->F92 runtime chain is exercised in
// tests/integration/foundation-103-proposal-to-acceptance.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  acceptPlanProposal,
  buildReasoningInput,
  buildCognitiveContext,
  buildCognitiveObjective,
  buildResolutionFromCandidates,
  computeAcceptedPlanHash,
  computeProposalHash,
  deriveAcceptedPlanId,
  deriveCandidateId,
  evaluateCognitiveContextReadiness,
  planProposalIdFor,
  reasoningRequestObjectiveStatement,
  toReasoningRequest,
} from "@kelyos/contracts";

const TEN = "f103-tenant-A";
const OTHER = "f103-tenant-B";
const TOOL = "tool.report.render";
const TOOLS = new Set([TOOL]);

const SOURCE_FOR = { DOCUMENT: "DOCUMENT", PROJECT: "PROJECT", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function baseDraft(tenantId) {
  return {
    traceId: "t-f103", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [], client: null, project: null, documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "t-f103" },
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
  const built = buildCognitiveContext({ ...baseDraft(tenantId), resolution, provenance: [...baseDraft(tenantId).provenance, { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: `n=${resolution.candidates.length}` }] });
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}
function objective(tenantId = TEN) {
  return buildCognitiveObjective({ tenantId, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
}
// a READY ReasoningInput for the tenant + objective (the F91 pre-state).
function readyInput(tenantId = TEN, obj = objective(tenantId)) {
  const { request } = toReasoningRequest(obj, { tenantId, readiness: "READY" });
  const context = readyContext(tenantId);
  const readiness = evaluateCognitiveContextReadiness(context, obj);
  const res = buildReasoningInput({ reasoningRequest: request, cognitiveContext: context, readiness, objective: obj, tenantId });
  assert.equal(res.status, "ADMITTED", JSON.stringify(res.errors));
  return res.input;
}
// a canonical, F60-valid PlanProposal bound to contextHash + objective statement.
function makeProposal({ tenantId = TEN, contextHash, objective: objStatement, steps }) {
  const fullSteps = steps ?? [{ stepId: "s1", toolId: TOOL, input: { a: 1 }, dependsOn: [], dataRefs: [], rationale: "render" }];
  const provenance = { source: "ollama", provider: "ollama", model: "qwen3:1.7b", modelVersion: "1", plannerVersion: "f60.1", createdAt: "2026-01-01T00:00:00.000Z", correlationId: "c1" };
  const base = { plannerId: "planner-f60", provider: "ollama", model: "qwen3:1.7b", modelVersion: "1", contextHash, tenantId, objective: objStatement, steps: fullSteps, uncertainty: 0.4, missingInfo: [], status: "LLM_PROPOSAL_ACCEPTED", provenance };
  const proposalHash = computeProposalHash(base);
  const proposalId = planProposalIdFor({ tenantId, contextHash, objective: objStatement, steps: fullSteps });
  return { ...base, proposalId, proposalHash };
}
function boundProposal(input, tenantId = TEN) {
  return makeProposal({ tenantId, contextHash: input.cognitiveContext.contextHash, objective: reasoningRequestObjectiveStatement(input.reasoningRequest) });
}

test("1 (unbound) a structurally-valid proposal accepted with NO objective and NO reasoning input -> inert AcceptedCognitivePlan with all binding identities null and NO authorization surface", () => {
  const input = readyInput();
  const proposal = boundProposal(input);
  const res = acceptPlanProposal(proposal, { expectedTenantId: TEN, availableToolIds: TOOLS }); // §11/§12 both omitted
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  const plan = res.plan;
  assert.equal(plan.representation, "ACCEPTED_PLAN", "the accepted representation is still produced");
  assert.equal(plan.version, "f81.1", "the existing F81 contract version");
  assert.equal(plan.tenantId, TEN);
  assert.equal(plan.objectiveId, null, "no objective binding was supplied => null (§11)");
  assert.equal(plan.objectiveHash, null);
  assert.equal(plan.reasoningInputId, null, "no reasoning-input binding was supplied => null (§12)");
  assert.equal(plan.requestId, null);
  assert.equal(plan.proposalId, proposal.proposalId, "the proposal identity is still carried verbatim");
  assert.equal(plan.contextHash, input.cognitiveContext.contextHash, "the contextHash is the proposal's own field, not a binding");
  assert.deepEqual(Object.keys(res).sort(), ["errors", "ok", "plan"]);
  for (const banned of ["authorization", "authorizationId", "approval", "permission", "scopeGrant", "grant", "executionToken", "goalId", "limits", "agentRunId", "run", "executionCandidate", "riskDecision"]) {
    assert.ok(!(banned in res) && !(banned in plan), `no ${banned} field escapes the acceptance boundary even in the unbound branch`);
  }
  assert.ok(Array.isArray(plan.steps) && plan.steps.every((s) => typeof s.rationale === "string"), "steps stay the INERT PlannerStep representation");
});

test("2 (identity delta) the SAME proposal accepted bound vs unbound differ in acceptedPlanId (the §11/§12 identities feed the fingerprint) yet keep one proposalId + contextHash", () => {
  const input = readyInput();
  const obj = objective();
  const proposal = boundProposal(input);
  const bound = acceptPlanProposal(proposal, { expectedTenantId: TEN, availableToolIds: TOOLS, objective: obj, reasoningInput: input });
  const unbound = acceptPlanProposal(proposal, { expectedTenantId: TEN, availableToolIds: TOOLS });
  assert.equal(bound.ok, true, JSON.stringify(bound.errors));
  assert.equal(unbound.ok, true, JSON.stringify(unbound.errors));
  assert.equal(bound.plan.objectiveId, obj.objectiveId, "bound carries the accepted-objective identity");
  assert.equal(bound.plan.reasoningInputId, input.inputId, "bound carries the reasoning-input identity");
  assert.equal(unbound.plan.objectiveId, null, "unbound carries none");
  assert.notEqual(bound.plan.acceptedPlanId, unbound.plan.acceptedPlanId, "binding ADDS identity to the fingerprint");
  assert.equal(bound.plan.proposalId, unbound.plan.proposalId, "the proposal identity is never rewritten");
  assert.equal(bound.plan.contextHash, unbound.plan.contextHash, "the contextHash is identical");
});

test("3 (explicit-decision-only) the same valid proposal, submitted under a foreign authoritative tenant, is a safe refusal (plan=null); the proposal object is byte-identical before and after — acceptance is never automatic", () => {
  const input = readyInput();
  const obj = objective();
  const proposal = boundProposal(input);
  const snapshot = structuredClone(proposal);
  Object.freeze(proposal);
  Object.freeze(proposal.steps);
  // an explicit decision is a CALL to the gate; the ONLY decision under an authoritative
  // tenant here is the correct one. A foreign authoritative tenant is a safe refusal.
  const foreign = acceptPlanProposal(proposal, { expectedTenantId: OTHER, availableToolIds: TOOLS, objective: obj, reasoningInput: input });
  assert.equal(foreign.ok, false, "the authoritative tenant (from the caller) governs acceptance");
  assert.equal(foreign.plan, null, "a refusal never fabricates an accepted plan");
  assert.ok(foreign.errors.some((e) => /TENANT/.test(e)), JSON.stringify(foreign.errors));
  // and the correct decision, when explicitly made, accepts:
  const accepted = acceptPlanProposal(proposal, { expectedTenantId: TEN, availableToolIds: TOOLS, objective: obj, reasoningInput: input });
  assert.equal(accepted.ok, true, JSON.stringify(accepted.errors));
  // the gate never mutates the proposal (no retroactive / automatic acceptance):
  assert.deepEqual(proposal, snapshot, "the proposal is untouched by being validated/accepted");
  assert.ok(!("acceptedPlanId" in proposal) && !("representation" in proposal), "the proposal gains no accepted marker by itself");
});

test("4 (unbound determinism) the unbound decision replays to an identical acceptedPlanId + acceptedPlanHash (no clock / random consulted by the gate)", () => {
  const input = readyInput();
  const proposal = boundProposal(input);
  const a = acceptPlanProposal(proposal, { expectedTenantId: TEN, availableToolIds: TOOLS });
  const b = acceptPlanProposal(structuredClone(proposal), { expectedTenantId: TEN, availableToolIds: TOOLS });
  assert.equal(a.plan.acceptedPlanId, b.plan.acceptedPlanId);
  assert.equal(a.plan.acceptedPlanHash, b.plan.acceptedPlanHash);
  const core = { ...a.plan };
  delete core.acceptedPlanId;
  delete core.acceptedPlanHash;
  assert.equal(computeAcceptedPlanHash(core), a.plan.acceptedPlanHash, "the unbound fingerprint reconstructs from carried fields only (no new hash authority)");
  assert.equal(deriveAcceptedPlanId(core), a.plan.acceptedPlanId);
});
