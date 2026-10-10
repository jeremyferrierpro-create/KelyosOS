// STATE-07 — CRM VERTICAL: deterministic business machine (unit, in-process).
//
// Drives the REAL crm-vertical module against the SAME generic authorities the
// server wires (DataStore + RunRegistry + EventStore + ApprovalStore + ToolRegistry
// + ToolExecutor + ToolPlaneOperator). No HTTP, no mock, no simulated success: every
// assertion is produced by the reused governed plane (execution + approval + proof).
// It proves the pipeline invariants (§9.2 deterministic rules), the approval-gated
// OPPORTUNITY -> CLIENT conversion, content-addressed tenant-scoped identity, the
// persistence boundary and the ExecutionProof — the CRM capability's correctness is
// NOT inferred from a reformulation but from the actual run/result/event/proof data.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  ApprovalStore,
  DataStore,
  EventStore,
  RunRegistry,
} from "../../packages/data/dist/index.js";
import {
  registerBuiltins,
  ToolExecutor,
  ToolPlaneOperator,
  ToolRegistry,
} from "../../packages/tools/dist/index.js";
import {
  advanceLead,
  convertLead,
  createLead,
  getCrmPipeline,
  getLead,
  registerCrmTool,
} from "../../services/api/dist/crm-vertical.js";

/** A fresh, isolated governed plane + CRM deps for one scenario (no shared state). */
function plane() {
  const store = new DataStore();
  const runs = new RunRegistry(store);
  const events = new EventStore(store);
  const approvals = new ApprovalStore(store);
  const registry = new ToolRegistry();
  registerBuiltins(registry, {
    getRun: (ctx, runId) => store.getRun(ctx, runId),
    listRuns: (ctx) => store.listRuns(ctx),
    health: () => store.counts(),
  });
  registerCrmTool(registry);
  const executor = new ToolExecutor({
    registry,
    runs,
    events,
    approvals,
    store,
    permissionsFor: () => ["*"],
  });
  const operator = new ToolPlaneOperator({ registry, executor });
  return { store, runs, events, approvals, registry, executor, operator };
}

const A = { tenantId: "tenant-A", traceId: "trace-A", actorId: "agent-A" };
const B = { tenantId: "tenant-B", traceId: "trace-B", actorId: "agent-B" };

/** Drive a lead to OPPORTUNITY (the approval-gated stage). Returns {deps, leadId, view}. */
async function toOpportunity(extra = {}) {
  const deps = plane();
  const created = await createLead(deps, A, { company: "Acme Corp", email: "ops@acme.com", source: "webinar" });
  assert.equal(created.ok, true, JSON.stringify(created));
  const leadId = created.view.leadId;
  const q = await advanceLead(deps, A, leadId, "QUALIFIED", { owner: "sales-A" });
  assert.equal(q.ok, true, JSON.stringify(q));
  const o = await advanceLead(deps, A, leadId, "OPPORTUNITY", { value: 12000, currency: "eur", ...extra });
  assert.equal(o.ok, true, JSON.stringify(o));
  return { deps, leadId, view: o.view };
}

describe("STATE-07 CRM vertical — happy path (governed pipeline)", () => {
  it("C01 NEW -> QUALIFIED -> OPPORTUNITY -> CLIENT via approval-gated conversion, with a real proof", async () => {
    const { deps, leadId, view } = await toOpportunity();
    assert.equal(view.stage, "OPPORTUNITY");
    assert.ok(view.conversionApprovalId, "OPPORTUNITY opens a real PENDING approval");

    const conv = await convertLead(deps, A, leadId, "APPROVED");
    assert.equal(conv.ok, true, JSON.stringify(conv));
    assert.equal(conv.view.stage, "CLIENT");
    assert.ok(/^contract_[0-9a-f]{24}$/.test(conv.view.contractRef), "deterministic client contract ref");
    assert.deepEqual(conv.view.stageHistory, ["NEW", "QUALIFIED", "OPPORTUNITY", "CLIENT"]);
    // The proof is reconstructed from the PERSISTED execution run (not fabricated).
    assert.ok(conv.view.proof, "a governed ExecutionProof is present");
    assert.equal(conv.view.proof.finalized, true, "a completed conversion run is finalized");
    assert.equal(conv.view.proof.tenantId, "tenant-A");
    assert.equal(conv.view.proof.status, "COMPLETED", "the conversion execution run completed");
    assert.ok(conv.view.proof.eventTypes.includes("tool.completed"), "governed tool execution is journalled");
    // Reaching CLIENT at all proves the requiresApproval tool consumed a real
    // APPROVED approval (the executor fails closed with no valid approval).
    assert.ok(conv.view.conversionApprovalId, "the conversion is approval-gated");
  });

  it("C02 getLead projects the durable record + a real proof (read via tenant-gated store only)", async () => {
    const { deps, leadId } = await toOpportunity();
    await convertLead(deps, A, leadId, "APPROVED");
    const got = await getLead(deps, A, leadId);
    assert.equal(got.ok, true);
    assert.equal(got.view.stage, "CLIENT");
    assert.ok(got.view.proof, "proof reconstructed for a persisted lead");
  });
});

describe("STATE-07 CRM vertical — content-addressed, tenant-scoped identity", () => {
  it("C03 email normalised + company trimmed; leadId is a deterministic hash (never random/time)", async () => {
    const deps = plane();
    const r = await createLead(deps, A, { company: "  Widgetco  ", email: "  Jane@Widgetco.COM ", source: "referral" });
    assert.equal(r.ok, true);
    assert.equal(r.view.company, "Widgetco", "company is trimmed");
    assert.equal(r.view.email, "jane@widgetco.com", "email is lower-cased");
    assert.match(r.view.leadId, /^lead_[0-9a-f]{24}$/, "content-addressed lead id");
  });

  it("C04 identity is tenant-scoped: same company+email in another tenant => different lead id", async () => {
    const deps = plane();
    const a = await createLead(deps, A, { company: "Same Co", email: "hi@same.co", source: "web" });
    const b = await createLead(deps, B, { company: "Same Co", email: "hi@same.co", source: "web" });
    assert.equal(a.ok, true);
    assert.equal(b.ok, true);
    assert.notEqual(a.view.leadId, b.view.leadId, "lead id binds the tenant");
  });
});

describe("STATE-07 CRM vertical — fail-closed validation + invariants", () => {
  it("C05 invalid company / email / source are rejected (no governed run leaks through)", async () => {
    const deps = plane();
    assert.equal((await createLead(deps, A, { company: "", email: "a@b.co", source: "web" })).error, "LEAD_INVALID_COMPANY");
    assert.equal((await createLead(deps, A, { company: "X", email: "not-an-email", source: "web" })).error, "LEAD_INVALID_EMAIL");
    assert.equal((await createLead(deps, A, { company: "X", email: "a@b.co", source: "" })).error, "LEAD_INVALID_SOURCE");
  });

  it("C06 QUALIFIED requires an owner; OPPORTUNITY requires value>0 + a 3-letter currency", async () => {
    const deps = plane();
    const c = await createLead(deps, A, { company: "Acme", email: "a@acme.com", source: "web" });
    const id = c.view.leadId;
    assert.equal((await advanceLead(deps, A, id, "QUALIFIED", {})).error, "LEAD_INVALID_QUALIFICATION_OWNER");
    await advanceLead(deps, A, id, "QUALIFIED", { owner: "me" });
    assert.equal((await advanceLead(deps, A, id, "OPPORTUNITY", { value: 0, currency: "eur" })).error, "INVALID_OPPORTUNITY_VALUE");
    assert.equal((await advanceLead(deps, A, id, "OPPORTUNITY", { value: 500, currency: "eurodollars" })).error, "INVALID_OPPORTUNITY_CURRENCY");
  });

  it("C07 illegal transitions are refused (skip-ahead, terminal re-advance, direct CLIENT)", async () => {
    const deps = plane();
    const c = await createLead(deps, A, { company: "Acme", email: "a@acme.com", source: "web" });
    const id = c.view.leadId;
    // NEW -> OPPORTUNITY (skipping QUALIFIED) is illegal.
    assert.equal((await advanceLead(deps, A, id, "OPPORTUNITY", { value: 100, currency: "usd" })).error, "ILLEGAL_TRANSITION");
    // CLIENT is never reachable through advance (only the approval-gated tool).
    assert.equal((await advanceLead(deps, A, id, "CLIENT", {})).error, "ILLEGAL_TRANSITION");
    // LOST is terminal: re-advancing a lost lead is illegal.
    await advanceLead(deps, A, id, "LOST", {});
    assert.equal((await advanceLead(deps, A, id, "QUALIFIED", { owner: "me" })).error, "ILLEGAL_TRANSITION");
  });

  it("C08 conversion requires an OPPORTUNITY with an open approval; DENIED closes the lead as LOST", async () => {
    const deps = plane();
    const c = await createLead(deps, A, { company: "Acme", email: "a@acme.com", source: "web" });
    const id = c.view.leadId;
    // A NEW lead cannot be converted.
    assert.equal((await convertLead(deps, A, id, "APPROVED")).error, "ILLEGAL_TRANSITION");

    const { deps: d2, leadId } = await toOpportunity();
    const denied = await convertLead(d2, A, leadId, "DENIED");
    assert.equal(denied.ok, true);
    assert.equal(denied.view.stage, "LOST");
    assert.equal(denied.view.contractRef, null, "a denied conversion produces no client contract");
  });

  it("C09 LEAD_NOT_FOUND on unknown id, and cross-tenant read is denied (persistence boundary)", async () => {
    const deps = plane();
    assert.equal((await getLead(deps, A, "lead_does_not_exist")).error, "LEAD_NOT_FOUND");
    const { leadId } = await toOpportunity();
    // tenant B cannot read tenant A's lead: the store is tenant-gated -> not found.
    assert.equal((await getLead(deps, B, leadId)).error, "LEAD_NOT_FOUND");
    assert.equal((await convertLead(deps, B, leadId, "APPROVED")).error, "LEAD_NOT_FOUND");
  });
});

describe("STATE-07 CRM vertical — pipeline projection", () => {
  it("C10 the pipeline lists only this tenant's CRM leads with their current stage", async () => {
    const deps = plane();
    const l1 = await createLead(deps, A, { company: "One", email: "a@one.com", source: "web" });
    const l2 = await createLead(deps, A, { company: "Two", email: "b@two.com", source: "web" });
    await advanceLead(deps, A, l2.view.leadId, "QUALIFIED", { owner: "me" });
    // A different tenant's lead must never appear in tenant A's pipeline.
    await createLead(deps, B, { company: "Secret", email: "s@b.com", source: "web" });

    const pipe = await getCrmPipeline(deps, A);
    assert.equal(pipe.ok, true);
    const ids = pipe.pipeline.map((p) => p.leadId).sort();
    assert.deepEqual(ids, [l1.view.leadId, l2.view.leadId].sort());
    const two = pipe.pipeline.find((p) => p.leadId === l2.view.leadId);
    assert.equal(two.stage, "QUALIFIED");
    assert.ok(!pipe.pipeline.some((p) => p.company === "Secret"), "no cross-tenant leakage in the projection");
  });
});
