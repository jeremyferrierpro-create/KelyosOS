// tests/unit/foundation-92-plan-acceptance-boundary.test.mjs
// FOUNDATION-92 — PLAN PROPOSAL -> PLAN ACCEPTANCE BOUNDARY (isolated, matrix A-P).
//
// F92 creates NO new acceptance authority: the frontier is the EXISTING F81 pair
//   contract gate : acceptPlanProposal   (packages/contracts/src/plan-acceptance.ts)
//   runtime seam  : acceptPlanFromReasoning (services/api/src/plan-acceptance-boundary.ts)
// This suite proves the FOUNDATION-92 concern specifically: that a REAL PlanProposal
// produced THROUGH the existing F91/F80 planner boundary from a REAL F90/F79
// ReasoningInput can be turned into an inert AcceptedCognitivePlan by an EXPLICIT
// decision ONLY, with integrity / tenant / provenance / binding held fail-closed and
// ZERO authorization, ZERO execution, ZERO new LLM call.
//
// A RECORDING fake gateway stands in for the LLM so the proposal is produced without
// a model — explicitly labelled as a MOCK (mission §10/§13: mocks are allowed in
// isolated unit tests when identified). The real governed chain is exercised in the
// integration suite; an unavailable model is an honest SKIP, never a PASS.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  buildCognitiveObjective,
  toReasoningRequest,
  buildCognitiveContext,
  buildResolutionFromCandidates,
  deriveCandidateId,
  computeReasoningInputHash,
  deriveReasoningInputId,
  computeProposalHash,
  planProposalIdFor,
  reasoningRequestObjectiveStatement,
  validatePlanProposal,
  acceptPlanProposal,
  computeAcceptedPlanHash,
  deriveAcceptedPlanId,
} from "../../packages/contracts/dist/index.js";

import { materializeReentryReasoningInput } from "../../services/api/dist/reasoning-input-reentry.js";
import { planFromReasoningInput } from "../../services/api/dist/reasoning-input-planner.js";
import { acceptPlanFromReasoning } from "../../services/api/dist/plan-acceptance-boundary.js";

const T = "f92-tenant-A";
const OTHER = "f92-tenant-B";
const SOURCE_FOR = {
  PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT",
  CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY",
};
const ALLOWED_TOOLS = ["clock.now", "system.health"];
const TOOLS = new Set(ALLOWED_TOOLS);

function cand(type, ref, tenantId = T) {
  return {
    candidateId: deriveCandidateId(type, ref), type, tenantId,
    source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5,
    lifecycle: null, provenance: `probe=${ref}`,
  };
}
function baseDraft(tenantId, overrides = {}) {
  return {
    traceId: "trace-f92-1", tenantId,
    principal: { actorId: "actor-1", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "hello", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f92-1" },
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

// -- labelled MOCK gateway + discover door: the planner is driven without a model.
const DESCRIPTORS = [
  { toolId: "clock.now", description: "read clock", riskClass: "L0", capabilities: ["clock.read"], requiredPermissions: [], approvalRequired: false },
  { toolId: "system.health", description: "health", riskClass: "L0", capabilities: ["system.read"], requiredPermissions: [], approvalRequired: false },
];
const VALID_PLAN = JSON.stringify({ steps: [{ stepId: "s1", toolId: "clock.now", input: {}, dependsOn: [], dataRefs: [], rationale: "stamp start" }], uncertainty: 0.4, missingInfo: [] });

function makeDeps({ reply = VALID_PLAN } = {}) {
  const captured = [];
  const gateway = {
    providerId: "fake-provider",
    async request(req) {
      captured.push(req);
      return { ok: true, text: reply, record: { requestedModel: "fake-model" } };
    },
  };
  return { deps: { agent: { operator: { discover: () => DESCRIPTORS } }, gateway }, captured };
}
const PROFILE = {
  profileId: "prof-f92", name: "F92 chain", purpose: "produces the proposal under test",
  capabilities: ["clock.read", "system.read"], constraints: ["tenant-bound"],
  allowedTools: ALLOWED_TOOLS, allowedScopes: [],
  riskPolicy: { maxRiskClass: "L0", requireApprovalAboveRisk: null },
  autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [],
};

/** The REAL upstream chain, run through the existing authorities:
 *  F90 re-entry compositor -> F79 ReasoningInput -> F91/F80 planner -> PlanProposal. */
async function realChain(tenantId = T) {
  const objective = validObjective(tenantId);
  const { request } = toReasoningRequest(objective, { tenantId, readiness: "READY" });
  const cognitiveContext = groundedReadyContext(tenantId);
  const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective, cognitiveContext, principal: principal(tenantId), traceId: "f92-f90" });
  assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));
  const { deps, captured } = makeDeps();
  const res = await planFromReasoningInput(deps, { reasoningInput: f90.input, objective, principal: principal(tenantId), traceId: "f92-f91", profile: PROFILE });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.ok(res.proposal, "the existing planner produced a PlanProposal");
  return { objective, input: f90.input, proposal: res.proposal, deps, captured };
}

/** The EXPLICIT acceptance decision, through the existing F81 runtime seam. */
const decide = ({ proposal, objective, input, tenantId = T }) =>
  acceptPlanFromReasoning({ proposal, objective, reasoningInput: input, availableToolIds: TOOLS, principal: principal(tenantId) });

describe("FOUNDATION-92 — explicit acceptance of an F91 PlanProposal through the EXISTING F81 authority", () => {
  // A — valid proposal + explicit decision -> inert AcceptedCognitivePlan.
  it("A a valid F91 PlanProposal + an explicit decision is accepted into an inert AcceptedCognitivePlan bound to the same identities", async () => {
    const { objective, input, proposal } = await realChain();
    const r = decide({ proposal, objective, input });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    const plan = r.plan;
    assert.equal(plan.representation, "ACCEPTED_PLAN");
    assert.equal(plan.tenantId, T, "the tenant comes from the authenticated principal, never from the LLM");
    assert.equal(plan.proposalId, proposal.proposalId);
    assert.equal(plan.proposalHash, proposal.proposalHash);
    assert.equal(plan.contextHash, input.cognitiveContext.contextHash);
    assert.equal(plan.objectiveId, objective.objectiveId, "objective binding (F81 §11)");
    assert.equal(plan.reasoningInputId, input.inputId, "reasoning-input binding (F81 §12)");
    assert.equal(plan.requestId, input.reasoningRequest.requestId);
    assert.equal(computeAcceptedPlanHash({ ...plan, acceptedPlanId: undefined, acceptedPlanHash: undefined }), plan.acceptedPlanHash, "the fingerprint reconstructs from the carried fields");
    assert.equal(deriveAcceptedPlanId({ ...plan, acceptedPlanId: undefined, acceptedPlanHash: undefined }), plan.acceptedPlanId);
  });

  // B — a valid proposal WITHOUT an explicit decision is simply never accepted.
  it("B a valid proposal that is never submitted stays a proposal — nothing is accepted by default", async () => {
    const { proposal } = await realChain();
    assert.equal(proposal.status, "LLM_PROPOSAL_ACCEPTED", "the planner status is an ADMISSION status only");
    assert.ok(!("acceptedPlanId" in proposal) && !("acceptedPlanHash" in proposal), "a proposal never carries accepted-plan identity");
    assert.notEqual(proposal.representation, "ACCEPTED_PLAN", "the proposal is not an accepted representation");
    // absence of decision => absence of accepted plan (the gate is pure and un-invoked):
    const r = acceptPlanFromReasoning({ proposal: null, objective: null, reasoningInput: null, availableToolIds: TOOLS, principal: principal() });
    assert.equal(r.ok, false, "without a submitted proposal the decision yields nothing, never a default acceptance");
    assert.equal(r.plan, null);
    assert.match(r.errors[0], /PLAN_PROPOSAL_ABSENT|AUTH_REQUIRED|Cannot read/, "no fabricated accepted plan");
  });

  // C — an explicit refusal (the F81 contract expresses refusal as a fail-closed result).
  it("C an explicit refusal decision returns the canonical fail-closed result with plan=null", async () => {
    const { objective, input, proposal } = await realChain();
    const hallucinated = swapToolId(proposal, "evil.exfiltrate");
    const r = decide({ proposal: hallucinated, objective, input });
    assert.equal(r.ok, false, "a refusal is never reported as success");
    assert.equal(r.plan, null);
    assert.ok(r.errors.length > 0, JSON.stringify(r.errors));
    assert.ok(r.errors.some((e) => /PLANNER_UNKNOWN_TOOL/.test(e)), `canonical refusal code, got ${JSON.stringify(r.errors)}`);
  });

  // D — proposal absent.
  it("D an absent proposal is refused (PLAN_PROPOSAL_ABSENT), both at the seam and at the contract gate", async () => {
    const { objective, input } = await realChain();
    const seam = decide({ proposal: null, objective, input });
    assert.equal(seam.ok, false);
    assert.equal(seam.plan, null);
    assert.match(seam.errors[0], /PLAN_PROPOSAL_ABSENT/);
    const gate = acceptPlanProposal(null, { expectedTenantId: T, availableToolIds: TOOLS, objective, reasoningInput: input });
    assert.equal(gate.ok, false);
    assert.match(gate.errors[0], /PLAN_PROPOSAL_ABSENT/);
  });

  // E — malformed proposal.
  it("E a malformed proposal is refused by the reused F60 validator — no new validation authority", async () => {
    const { objective, input, proposal } = await realChain();
    const empty = rehash({ ...proposal, steps: [] });
    const r1 = decide({ proposal: empty, objective, input });
    assert.equal(r1.ok, false);
    assert.ok(r1.errors.some((e) => /PLANNER_EMPTY_PLAN/.test(e)), JSON.stringify(r1.errors));
    const badStep = rehash({ ...proposal, steps: [{ stepId: "", toolId: "clock.now", input: {}, dependsOn: [], dataRefs: [], rationale: "x" }] });
    const r2 = decide({ proposal: badStep, objective, input });
    assert.equal(r2.ok, false);
    assert.ok(r2.errors.some((e) => /PLANNER_INVALID_STEP/.test(e)), JSON.stringify(r2.errors));
    assert.equal(r2.plan, null, "a malformed proposal never yields an accepted plan");
  });

  // F — tampered proposal / broken integrity.
  it("F a tampered proposal fails closed on the reused F60 hash check and on the gate id recompute", async () => {
    const { objective, input, proposal } = await realChain();
    const badHash = decide({ proposal: { ...proposal, proposalHash: "sha256:deadbeef" }, objective, input });
    assert.equal(badHash.ok, false);
    assert.equal(badHash.plan, null);
    assert.ok(badHash.errors.some((e) => /PLANNER_HASH_INCONSISTENT/.test(e)), `the reused F60 validator catches the broken hash first, got ${JSON.stringify(badHash.errors)}`);
    const edited = { ...proposal, steps: [{ ...proposal.steps[0], input: { injected: true } }] };
    const badEdit = decide({ proposal: edited, objective, input });
    assert.equal(badEdit.ok, false, "a step edited after hashing is refused");
    assert.ok(badEdit.errors.some((e) => /PLANNER_HASH_INCONSISTENT/.test(e)), JSON.stringify(badEdit.errors));
    const badId = decide({ proposal: { ...proposal, proposalId: `prop_${"0".repeat(24)}` }, objective, input });
    assert.equal(badId.ok, false);
    assert.ok(badId.errors.some((e) => /PLAN_PROPOSAL_ID_MISMATCH/.test(e)), `the gate re-derives the proposal id, got ${JSON.stringify(badId.errors)}`);
  });

  // G — tenant control.
  it("G a foreign authoritative tenant or a forged proposal tenant is refused (tenant only from the principal)", async () => {
    const { objective, input, proposal } = await realChain();
    const foreign = decide({ proposal, objective, input, tenantId: OTHER });
    assert.equal(foreign.ok, false);
    assert.ok(foreign.errors.some((e) => /TENANT/.test(e)), JSON.stringify(foreign.errors));
    const forged = rehash({ ...proposal, tenantId: OTHER }, OTHER);
    const r2 = decide({ proposal: forged, objective, input });
    assert.equal(r2.ok, false, "a proposal minted for another tenant is never accepted under this tenant");
    const noTenant = acceptPlanProposal(proposal, { expectedTenantId: "", availableToolIds: TOOLS, objective, reasoningInput: input });
    assert.equal(noTenant.ok, false);
    assert.match(noTenant.errors[0], /TENANT_INVALID/);
  });

  // H — principal absent.
  it("H an absent principal halts the seam before the gate (AUTH_REQUIRED)", async () => {
    const { objective, input, proposal } = await realChain();
    const r = acceptPlanFromReasoning({ proposal, objective, reasoningInput: input, availableToolIds: TOOLS, principal: null });
    assert.equal(r.ok, false);
    assert.equal(r.plan, null);
    assert.match(r.errors[0], /AUTH_REQUIRED/);
  });

  // I — provenance / binding integrity of the upstream evidence.
  it("I an invalid provenance or a foreign/tampered reasoning input is refused", async () => {
    const { objective, input, proposal } = await realChain();
    const strippedProv = rehash({ ...proposal, provenance: { ...proposal.provenance, source: "UNKNOWN" } });
    const r1 = decide({ proposal: strippedProv, objective, input });
    assert.equal(r1.ok, false);
    assert.ok(r1.errors.some((e) => /PLANNER_MISSING_PROVENANCE/.test(e)), JSON.stringify(r1.errors));
    const tamperedInput = { ...input, reasoningInputHash: "0".repeat(64) };
    const r2 = decide({ proposal, objective, input: tamperedInput });
    assert.equal(r2.ok, false, "the reused F79 validator refuses a tampered reasoning input");
    assert.equal(r2.plan, null);
    const foreignInput = (await realChain(OTHER)).input;
    const r3 = acceptPlanProposal(proposal, { expectedTenantId: T, availableToolIds: TOOLS, objective, reasoningInput: foreignInput });
    assert.equal(r3.ok, false, "a reasoning input from another tenant never grounds an acceptance");
  });

  // J — fidelity between the proposal and the accepted result.
  it("J the accepted plan is faithful to the proposal (steps, objective, provenance carried verbatim)", async () => {
    const { objective, input, proposal } = await realChain();
    const plan = decide({ proposal, objective, input }).plan;
    assert.equal(plan.objective, proposal.objective, "the objective statement is carried through unchanged");
    assert.equal(plan.objective, reasoningRequestObjectiveStatement(input.reasoningRequest), "and stays bound to the request projection");
    assert.deepEqual(plan.steps, proposal.steps.map((s) => ({ ...s, dependsOn: [...s.dependsOn], dataRefs: s.dataRefs.map((r) => ({ param: r.param, ref: r.ref })) })), "INERT PlannerStep representation, unchanged");
    assert.deepEqual(plan.provenance, proposal.provenance, "the LLM_PROPOSED lineage is carried, never rewritten");
    assert.equal(plan.uncertainty, proposal.uncertainty);
    assert.deepEqual(plan.missingInfo, [...proposal.missingInfo]);
    assert.equal(validatePlanProposal(proposal, TOOLS, T).ok, true, "the proposal itself remains a valid F60 proposal");
  });

  // K — acceptance never mutates or retroactively marks the proposal.
  it("K acceptance is not implicit: the proposal object is untouched and cannot self-accept", async () => {
    const { objective, input, proposal } = await realChain();
    const snapshot = structuredClone(proposal);
    Object.freeze(proposal);
    Object.freeze(proposal.steps);
    const r = decide({ proposal, objective, input });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.deepEqual(proposal, snapshot, "the gate never mutates the proposal (no retroactive acceptance)");
    assert.ok(!("acceptedPlanId" in proposal) && !("representation" in proposal), "the proposal gains no accepted marker by being validated");
  });

  // L — no authorization escapes the acceptance boundary.
  it("L the accepted plan carries no authorization / approval / permission field", async () => {
    const { objective, input, proposal } = await realChain();
    const r = decide({ proposal, objective, input });
    assert.deepEqual(Object.keys(r).sort(), ["errors", "ok", "plan"], "the decision result is the accepted plan only");
    for (const banned of ["authorization", "authorizationId", "approval", "approvals", "permission", "scopeGrant", "grant", "executionToken", "goalId", "limits", "agentRunId", "run", "executionCandidate", "riskDecision"]) {
      assert.ok(!(banned in r) && !(banned in r.plan), `no ${banned} field escapes the acceptance boundary`);
    }
    assert.notEqual(r.plan.representation, "AUTHORIZED", "acceptance certifies structural admissibility only");
  });

  // M — no execution, no AgentRun, no ToolExecution, no materialization.
  it("M the accepted plan is inert: no ExecutionCandidate/AgentRun/ToolExecution is produced", async () => {
    const { objective, input, proposal } = await realChain();
    const plan = decide({ proposal, objective, input }).plan;
    for (const s of plan.steps) {
      for (const execField of ["requiredTool", "requiredCapabilities", "materializationStatus", "riskClass", "mutationPotential", "stepType"]) {
        assert.ok(!(execField in s), `steps stay un-materialized (no F82 field ${execField})`);
      }
    }
    assert.equal(plan.version, "f81.1", "the accepted representation is the F81 contract version");
    assert.ok(!Array.isArray(plan.steps) || plan.steps.every((s) => typeof s.rationale === "string"));
  });

  // N — determinism of identical decisions.
  it("N the same explicit decision on the same proposal is deterministic (and the identity is proposal-bound)", async () => {
    const { objective, input, proposal } = await realChain();
    const r1 = decide({ proposal, objective, input });
    const r2 = decide({ proposal: structuredClone(proposal), objective, input });
    assert.equal(r1.ok, true, JSON.stringify(r1.errors));
    assert.equal(r1.plan.acceptedPlanId, r2.plan.acceptedPlanId, "no clock/random is consulted by the acceptance gate");
    assert.equal(r1.plan.acceptedPlanHash, r2.plan.acceptedPlanHash);
    const bad1 = decide({ proposal: rehash({ ...proposal, steps: [] }), objective, input });
    const bad2 = decide({ proposal: rehash(structuredClone({ ...proposal, steps: [] })), objective, input });
    assert.deepEqual([...bad1.errors].sort(), [...bad2.errors].sort(), "refusals are deterministic too");
    // DECLARED LIMIT (not a defect): the accepted fingerprint carries the proposal's
    // provenance, which the planner stamps with createdAt + correlationId. Two
    // SEPARATELY produced proposals for the same input therefore differ in acceptedPlanId
    // while remaining identical in proposalId (content-only fingerprint).
    const other = await realChain();
    assert.equal(other.proposal.proposalId, proposal.proposalId, "the content fingerprint is stable across runs");
    assert.notEqual(other.proposal.provenance.correlationId, proposal.provenance.correlationId, "the planner stamps a fresh correlationId per inference");
    assert.notEqual(decide({ proposal: other.proposal, objective: other.objective, input: other.input }).plan.acceptedPlanId, r1.plan.acceptedPlanId, "acceptedPlanId is proposal-instance bound (documented, never used as a cross-run key)");
  });

  // O — no loop, no recursion, no extra planner/LLM call.
  it("O repeated acceptance never re-invokes the planner (planner/LLM calls stay at the single upstream call)", async () => {
    const { objective, input, proposal, captured } = await realChain();
    assert.equal(captured.length, 1, "the upstream chain made exactly ONE governed planner call");
    for (let i = 0; i < 5; i++) decide({ proposal, objective, input });
    assert.equal(captured.length, 1, "acceptance adds ZERO planner/LLM calls (no re-planning, no recursion)");
    const refusals = [
      decide({ proposal: null, objective, input }),
      decide({ proposal: { ...proposal, proposalHash: "sha256:deadbeef" }, objective, input }),
      decide({ proposal, objective, input, tenantId: OTHER }),
    ];
    for (const r of refusals) assert.equal(r.ok, false);
    assert.equal(captured.length, 1, "refusals never trigger a new planning cycle");
  });

  // P — validation errors are never fabricated into success, and no invented status appears.
  it("P every inadmissible case yields ok=false + plan=null with a canonical error code (no invented statuses)", async () => {
    const { objective, input, proposal } = await realChain();
    const KNOWN = /^(\w+:)/;
    const cases = {
      absent: null,
      emptyPlan: rehash({ ...proposal, steps: [] }),
      unknownTool: swapToolId(proposal, "evil.exfiltrate"),
      brokenHash: { ...proposal, proposalHash: "sha256:deadbeef" },
      brokenId: { ...proposal, proposalId: "prop_x" },
      foreignTenant: rehash({ ...proposal, tenantId: OTHER }, OTHER),
      cyclic: rehash({ ...proposal, steps: [
        { stepId: "s1", toolId: "clock.now", input: {}, dependsOn: ["s2"], dataRefs: [], rationale: "a" },
        { stepId: "s2", toolId: "clock.now", input: {}, dependsOn: ["s1"], dataRefs: [], rationale: "b" },
      ] }),
    };
    for (const [name, p] of Object.entries(cases)) {
      const r = acceptPlanFromReasoning({ proposal: p, objective, reasoningInput: input, availableToolIds: TOOLS, principal: principal() });
      assert.equal(r.ok, false, `${name}: must not be accepted`);
      assert.equal(r.plan, null, `${name}: no fabricated accepted plan`);
      assert.ok(r.errors.length > 0, `${name}: a refusal always carries reasons`);
      for (const e of r.errors) assert.ok(KNOWN.test(e), `${name}: error is a canonical CODE: message — got "${e}"`);
    }
  });
});

// -- helpers: rebuild a canonical proposal after a structural change so that the
//    failure surfaces at the intended gate (not merely at the hash check).
function rehash(proposal, tenantId = proposal.tenantId) {
  const next = { ...proposal };
  next.proposalHash = computeProposalHash(next);
  next.proposalId = planProposalIdFor({ tenantId, contextHash: next.contextHash, objective: next.objective, steps: next.steps });
  return next;
}
function swapToolId(proposal, toolId) {
  return rehash({ ...proposal, steps: proposal.steps.map((s, i) => (i === 0 ? { ...s, toolId } : s)) });
}
