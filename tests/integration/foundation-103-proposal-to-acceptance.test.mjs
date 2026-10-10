// tests/integration/foundation-103-proposal-to-acceptance.test.mjs
// FOUNDATION-103 — PlanProposal (F91) -> EXPLICIT decision -> accepted/refused plan (F92) -> STOP.
//
// REUSE audit at the REAL runtime. The frontier is the EXISTING F81 pair
//   runtime seam  : acceptPlanFromReasoning (services/api/dist/plan-acceptance-boundary.js)
//   contract gate : acceptPlanProposal      (@kelyos/contracts)
// The dedicated F92 integration suite already proves the FULL F84..F91 chain acceptance
// with all §11 side-effect deltas. This file adds ONLY the genuinely-missing F103
// increments against the REAL authorities + a REAL produced proposal:
//
//   (1) a REAL F91 proposal (produced through F90 -> F80/F91) accepted via the runtime
//       SEAM (bound) and, for the SAME proposal, via the contract gate UNBOUND (no
//       objective / no reasoning input) -> an inert AcceptedCognitivePlan whose binding
//       identities are null. Acceptance-only deltas (store + governed gateway) are ZERO;
//       the frontier STOPS at the accepted plan (no authorization / materialization /
//       execution field escapes).
//   (2) acceptance is ONLY ever an explicit call: a foreign authoritative tenant is a
//       safe refusal (plan=null, ZERO new inference, ZERO store movement), and simply
//       NOT submitting the proposal changes nothing (the proposal stays a proposal).
//
// A labelled RECORDING provider stands in for the LLM (mock, explicitly identified) so
// the proposal is produced without a model; the real governed Ollama branch is honestly
// gated by availability (skip != PASS).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  buildCognitiveObjective,
  toReasoningRequest,
  buildCognitiveContext,
  buildResolutionFromCandidates,
  deriveCandidateId,
  acceptPlanProposal,
} from "../../packages/contracts/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { materializeReentryReasoningInput } from "../../services/api/dist/reasoning-input-reentry.js";
import { planFromReasoningInput } from "../../services/api/dist/reasoning-input-planner.js";
import { acceptPlanFromReasoning } from "../../services/api/dist/plan-acceptance-boundary.js";

const SUFFIX = randomUUID().slice(0, 8);
const TEN = `f103-A-${SUFFIX}`;
const OTHER = `f103-B-${SUFFIX}`;
const MODEL = "qwen3:1.7b";
const principal = (t = TEN) => ({ tenantId: t, actorId: "ops", scopes: ["memory:read", "agent:run"], role: "operator", expiresAt: Date.now() + 120_000 });

const SOURCE_FOR = { PROJECT: "PROJECT", CLIENT: "CRM", DOCUMENT: "DOCUMENT", CONVERSATION: "DATASTORE", GRAPH: "GRAPH", KNOWLEDGE: "KNOWLEDGE", MEMORY: "MEMORY" };
function cand(type, ref, tenantId) {
  return { candidateId: deriveCandidateId(type, ref), type, tenantId, source: SOURCE_FOR[type], ref, dedupRef: ref, relevance: 0.5, lifecycle: null, provenance: `probe=${ref}` };
}
function baseDraft(tenantId) {
  return {
    traceId: "trace-f103", tenantId,
    principal: { actorId: "ops", tenantId, role: "owner", scopes: ["crm:read"] },
    request: { text: "rapport budget", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [{ kind: "client", id: null, resolved: false }, { kind: "project", id: null, resolved: false }, { kind: "document", id: null, resolved: false }],
    client: null, project: null, documents: [], domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }], capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" }, knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f103" },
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
      { field: "resolution", source: "DERIVED", kind: "DERIVED", ref: "n=2" },
    ],
    assembledAt: null,
  };
}
function ctxReady(tenantId) {
  const resolution = buildResolutionFromCandidates(tenantId, [cand("DOCUMENT", "doc-1", tenantId), cand("PROJECT", "proj-1", tenantId)]);
  const built = buildCognitiveContext({ ...baseDraft(tenantId), resolution });
  assert.equal(built.ok, true, JSON.stringify(built.issues));
  return built.context;
}
// a labelled RECORDING provider (MOCK) so the proposal is produced without a model.
function makeProvider() {
  const captured = [];
  const state = { reply: "" };
  return {
    id: "ollama", capabilities: ["chat", "plan"], captured,
    set: (reply) => { state.reply = reply; },
    async infer(req) { captured.push(req.prompt ?? ""); return { ok: true, outputRef: "ollama:rec", text: state.reply, usage: null }; },
    async discover() { return [MODEL]; },
    async status() { return { available: true, reason: "OK", installed: [MODEL] }; },
  };
}

describe("FOUNDATION-103 — explicit decision on a REAL F91 proposal through the EXISTING F81 authority (STOP at the accepted plan)", () => {
  let svc, provider, plannerDeps, toolIds, PROFILE;
  before(async () => {
    provider = makeProvider();
    svc = await startService(0, { env: {}, provider });
    plannerDeps = { agent: { operator: svc.data.operator }, gateway: svc.runtime.gateway };
    toolIds = (svc.data.operator.discover({ tenantId: TEN }) ?? []).map((d) => d.toolId).filter(Boolean);
    PROFILE = { profileId: "prof-f103", name: "F103 chain", purpose: "produces the proposal", capabilities: [], constraints: ["tenant-bound"], allowedTools: toolIds, allowedScopes: [], riskPolicy: { maxRiskClass: "L3", requireApprovalAboveRisk: null }, autonomy: "BOUNDED", limits: { maxSteps: 10, maxCycles: 10, maxToolCalls: 10, maxDurationMs: 60000 }, planTemplate: [] };
    assert.ok(toolIds.length > 0, "at least one tool must be discoverable");
  });
  after(() => svc?.server?.close?.());

  /** Real upstream through the existing authorities: F90 -> F79 ReasoningInput -> F91/F80 planner -> PlanProposal. */
  async function realProposal(label, tenantId = TEN) {
    const objective = buildCognitiveObjective({ tenantId, taskType: "report", subject: "atlas.budget", slots: [{ subject: "atlas.budget", property: "total" }], scopeIsExhaustive: true });
    const { request } = toReasoningRequest(objective, { tenantId, readiness: "READY" });
    const f90 = materializeReentryReasoningInput({ reasoningRequest: request, objective, cognitiveContext: ctxReady(tenantId), principal: principal(tenantId), traceId: `f103-${label}-f90` });
    assert.equal(f90.outcome, "PRODUCED", JSON.stringify(f90.errors));
    provider.set(JSON.stringify({ steps: [{ stepId: "s1", toolId: toolIds[0], input: {}, dependsOn: [], dataRefs: [], rationale: "acceptance boundary step" }], uncertainty: 0.4, missingInfo: [] }));
    const res = await planFromReasoningInput(plannerDeps, { reasoningInput: f90.input, objective, principal: principal(tenantId), traceId: `f103-${label}-f91`, profile: PROFILE });
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    return { objective, input: f90.input, proposal: res.proposal };
  }

  // (1) real proposal: bounded acceptance via the SEAM + unbounded acceptance via the GATE, both STOP with ZERO acceptance deltas.
  it("1 a REAL F91 proposal is accepted explicitly (bound via seam; unbound via gate -> null binding identities) with ZERO acceptance deltas and no execution surface", async () => {
    const { objective, input, proposal } = await realProposal("accept");

    const storeBefore = await svc.agent.store.counts();
    const llmBefore = provider.captured.length;
    const gatewayBefore = svc.runtime.gateway.calls;

    // BOUND — the runtime seam, tenant from the principal.
    const bound = acceptPlanFromReasoning({ proposal, objective, reasoningInput: input, availableToolIds: new Set(toolIds), principal: principal(TEN) });
    assert.equal(bound.ok, true, JSON.stringify(bound.errors));
    assert.equal(bound.plan.representation, "ACCEPTED_PLAN");
    assert.equal(bound.plan.tenantId, TEN);
    assert.equal(bound.plan.proposalId, proposal.proposalId, "bound to the EXACT real F91 proposal");
    assert.equal(bound.plan.contextHash, input.cognitiveContext.contextHash);
    assert.equal(bound.plan.objectiveId, objective.objectiveId, "§11 objective binding");
    assert.equal(bound.plan.reasoningInputId, input.inputId, "§12 reasoning-input binding");

    // UNBOUND — the same proposal through the contract gate with no bindings (F103 increment).
    const unbound = acceptPlanProposal(proposal, { expectedTenantId: TEN, availableToolIds: new Set(toolIds) });
    assert.equal(unbound.ok, true, JSON.stringify(unbound.errors));
    assert.equal(unbound.plan.objectiveId, null, "no objective binding => null");
    assert.equal(unbound.plan.reasoningInputId, null, "no reasoning-input binding => null");
    assert.equal(unbound.plan.requestId, null);
    assert.equal(unbound.plan.proposalId, bound.plan.proposalId, "the proposal identity is identical bound vs unbound");
    assert.notEqual(unbound.plan.acceptedPlanId, bound.plan.acceptedPlanId, "binding adds identity to the accepted fingerprint");

    // acceptance-only deltas measured AFTER the (already produced) proposal: ZERO.
    assert.equal(provider.captured.length, llmBefore, "llm_calls_delta = 0 (acceptance adds no inference)");
    assert.equal(svc.runtime.gateway.calls, gatewayBefore, "planner_calls_delta = 0 (acceptance never re-plans)");
    const storeAfter = await svc.agent.store.counts();
    assert.equal(storeAfter.runs, storeBefore.runs, "agent_runs_delta = 0");
    assert.equal(storeAfter.executions, storeBefore.executions, "tool_exec_delta = 0");
    assert.equal(storeAfter.approvals, storeBefore.approvals, "approvals_delta = 0 (acceptance is NOT an approval)");
    assert.equal(storeAfter.tenants, storeBefore.tenants, "no new tenant row / persistence (NEW_TABLES = 0)");

    // STOP — no authorization / materialization / execution surface escapes either branch.
    for (const r of [bound, unbound]) {
      for (const banned of ["agentRunId", "authorization", "executionCandidate", "approval", "executionToken", "goalId", "limits"]) {
        assert.ok(!(banned in r) && !(banned in r.plan), `no ${banned} escapes the acceptance boundary`);
      }
      assert.notEqual(r.plan.representation, "AUTHORIZED", "acceptance certifies structural admissibility only");
    }
  });

  // (2) explicit-decision-only: foreign tenant safe refusal + unsubmitted proposal moves nothing.
  it("2 acceptance is only an explicit call — a foreign tenant is a safe refusal and an unsubmitted proposal changes nothing (zero side effects)", async () => {
    const { objective, input, proposal } = await realProposal("refuse");
    const storeBefore = await svc.agent.store.counts();
    const llmBefore = provider.captured.length;
    const gatewayBefore = svc.runtime.gateway.calls;

    const foreign = acceptPlanFromReasoning({ proposal, objective, reasoningInput: input, availableToolIds: new Set(toolIds), principal: principal(OTHER) });
    assert.equal(foreign.ok, false, "the authoritative tenant comes from the principal only");
    assert.equal(foreign.plan, null);
    assert.ok(foreign.errors.some((e) => /TENANT/.test(e)), JSON.stringify(foreign.errors));

    const noPrincipal = acceptPlanFromReasoning({ proposal, objective, reasoningInput: input, availableToolIds: new Set(toolIds), principal: null });
    assert.equal(noPrincipal.ok, false);
    assert.match(noPrincipal.errors[0], /AUTH_REQUIRED/);

    // NOT submitting the proposal at all changes nothing (the gate is pure and un-invoked):
    assert.ok(!("acceptedPlanId" in proposal) && !("representation" in proposal), "a proposal never carries accepted-plan identity by itself");

    assert.equal(provider.captured.length, llmBefore, "refusals add ZERO llm_calls");
    assert.equal(svc.runtime.gateway.calls, gatewayBefore, "refusals add ZERO governed gateway calls (no retry loop)");
    const storeAfter = await svc.agent.store.counts();
    assert.deepEqual(
      { runs: storeAfter.runs, executions: storeAfter.executions, approvals: storeAfter.approvals, tenants: storeAfter.tenants },
      { runs: storeBefore.runs, executions: storeBefore.executions, approvals: storeBefore.approvals, tenants: storeBefore.tenants },
      "refusals move NO store counter",
    );
  });
});
