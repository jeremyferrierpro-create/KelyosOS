// tests/integration/foundation-58-agent-runtime.test.mjs
// FOUNDATION-58 — GOVERNED AGENT RUNTIME over the REAL HTTP server (§28). These
// checks prove the pipeline authenticated-user -> AgentRun -> CognitiveContext ->
// plan proposal -> governance -> (approval) -> governed execution (via the SINGLE
// runOrchestration loop) -> observation -> ExecutionProof -> verification -> SUCCEEDED,
// WITHOUT a new authority and WITHOUT any LLM. They run on the in-memory backend
// (durability of the AgentRun is proven in the PG-gated sibling suite).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import { startService } from "../../services/api/dist/server.js";
import { hashCredential } from "../../services/api/dist/identity.js";
import { validateAgentResponse } from "../../packages/contracts/dist/index.js";

const SECRET = "f58-agent-integration-secret";
const USERS = [
  // an operator that may run agents but holds NO billing permission (for SCOPE_DENIED).
  { tenantId: "tenant-A", actorId: "opsA", passwordHash: hashCredential("pw-A"), scopes: ["agent:run", "memory:read", "project:read"] },
  // an operator that also holds billing.void (for a governance-allowed sensitive path).
  { tenantId: "tenant-A", actorId: "financeA", passwordHash: hashCredential("pw-F"), scopes: ["agent:run", "billing.void"] },
  { tenantId: "tenant-B", actorId: "opsB", passwordHash: hashCredential("pw-B"), scopes: ["agent:run"] },
  // authenticated in tenant-A but WITHOUT the agent:run scope (-> SCOPE_DENIED at the edge).
  { tenantId: "tenant-A", actorId: "plainA", passwordHash: hashCredential("pw-P"), scopes: ["memory:read"] },
];

const bearer = (t) => ({ authorization: `Bearer ${t}` });
const jsonHdr = { "content-type": "application/json" };

function mk(svc) {
  const base = () => `http://127.0.0.1:${svc.port}`;
  const send = async (method, path, payload, headers = {}, query = "") => {
    const res = await fetch(base() + path + query, { method, headers: { ...jsonHdr, ...headers }, body: payload === undefined ? undefined : JSON.stringify(payload) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  const post = (p, payload, headers = {}) => send("POST", p, payload, headers);
  const get = (p, headers = {}, query = "") => send("GET", p, undefined, headers, query);
  const token = async (tenant, actor, pw) => (await post("/api/auth/token", { tenantId: tenant, actorId: actor, password: pw })).body.token;
  return { post, get, token };
}

const baseProfile = (over = {}) => ({
  profileId: "prof-ops",
  name: "Operator",
  purpose: "inspect the governed plane",
  capabilities: ["clock.read", "system.read", "system.echo", "math.evaluate", "billing.void"],
  constraints: ["tenant-bound", "no-llm"],
  allowedTools: ["clock.now", "system.health", "system.echo", "math.evaluate"],
  allowedScopes: ["billing.void"],
  riskPolicy: { maxRiskClass: "L0", requireApprovalAboveRisk: null },
  autonomy: "BOUNDED",
  limits: { maxSteps: 5, maxCycles: 5, maxToolCalls: 5, maxDurationMs: 30000 },
  planTemplate: [{ toolId: "clock.now", input: {} }, { toolId: "system.health", input: {} }],
  ...over,
});

describe("FOUNDATION-58 — Governed Agent Runtime over real HTTP (in-memory backend)", () => {
  let svc, h, tOpsA, tFinA, tOpsB, tPlain;
  let nonce = 0;
  const obj = (label) => `${label} · f58-int #${++nonce}`;

  before(async () => {
    svc = await startService(0, { auth: { secret: SECRET, users: USERS }, env: {} });
    h = mk(svc);
    tOpsA = await h.token("tenant-A", "opsA", "pw-A");
    tFinA = await h.token("tenant-A", "financeA", "pw-F");
    tOpsB = await h.token("tenant-B", "opsB", "pw-B");
    tPlain = await h.token("tenant-A", "plainA", "pw-P");
    assert.ok(tOpsA && tFinA && tOpsB && tPlain, "real bearer tokens issued");
  });
  after(() => svc.server.close());

  it("A1 — BOUNDED happy path executes the real tools and SUCCEEDS with a verified ExecutionProof", async () => {
    const r = await h.post("/api/agents/runs", { profile: baseProfile(), objective: obj("bounded"), traceId: "trace-a1" }, bearer(tOpsA));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const b = r.body;
    assert.equal(b.status, "SUCCEEDED");
    assert.match(b.agentRunId, /^ar_[0-9a-f]{24}$/);
    assert.ok(b.contextHash && b.contextHash.length > 0, "bound to a real CognitiveContext hash");
    // real governed execution: two steps COMPLETED through runOrchestration.
    assert.equal(b.run.steps.length, 2);
    assert.ok(b.run.steps.every((s) => s.state === "COMPLETED"), "each plan step really executed");
    // §14 evidence-based verification (never "the model says so").
    assert.equal(b.run.verification.verified, true, JSON.stringify(b.run.verification));
    assert.equal(b.run.executionProof.status, "COMPLETED");
    assert.equal(b.run.executionProof.tenantId, "tenant-A");
    assert.equal(b.run.executionProof.finalized, true);
    assert.equal(b.run.terminationReason, "SUCCESS");
    // NO-LLM authority.
    assert.equal(b.run.provenance.noLlmUsed, true);
    // §16 conversation-shaped response envelope is valid.
    assert.equal(validateAgentResponse(b.response).ok, true);
    assert.equal(b.response.status, "SUCCEEDED");
    assert.equal(b.response.requiredApproval.required, false);
    assert.equal(b.response.proposedActions.length, 2);
  });

  it("A2 — determinism + idempotence: the same objective+context+key replays one run (no re-execution, no duplicate)", async () => {
    const body = { profile: baseProfile(), objective: obj("replay"), traceId: "trace-a2", idempotencyKey: "idem-a2" };
    const a = await h.post("/api/agents/runs", body, bearer(tOpsA));
    const b = await h.post("/api/agents/runs", body, bearer(tOpsA));
    assert.equal(a.status, 200);
    assert.equal(b.body.agentRunId, a.body.agentRunId, "content-addressed run id is stable");
    assert.equal(b.body.status, "SUCCEEDED");
    // the replayed run still reports the persisted COMPLETED steps (nothing re-mutated).
    assert.ok(b.body.run.steps.every((s) => s.state === "COMPLETED"));
  });

  it("A3 — APPROVED autonomy: first call WAITS for a human approval, approve resumes the SAME frozen plan to SUCCEEDED", async () => {
    const c = await h.post("/api/agents/runs", { profile: baseProfile({ autonomy: "APPROVED" }), objective: obj("approved"), traceId: "trace-a3" }, bearer(tOpsA));
    assert.equal(c.status, 202, JSON.stringify(c.body));
    assert.equal(c.body.status, "WAITING_APPROVAL");
    const approvalId = c.body.response.requiredApproval.approvalId;
    assert.equal(c.body.response.requiredApproval.required, true);
    assert.ok(approvalId && approvalId.length > 0, "a real approval was requested");
    // not yet executed
    assert.equal(c.body.run.steps.length, 0);
    const ap = await h.post(`/api/agents/runs/${encodeURIComponent(c.body.agentRunId)}/approve`, { decision: "APPROVED", traceId: "trace-a3-ap" }, bearer(tOpsA));
    assert.equal(ap.status, 200, JSON.stringify(ap.body));
    assert.equal(ap.body.status, "SUCCEEDED");
    assert.ok(ap.body.run.steps.every((s) => s.state === "COMPLETED"));
    assert.equal(ap.body.run.verification.verified, true);
  });

  it("A4 — a rejected approval terminates the run FAILED and executes nothing", async () => {
    const c = await h.post("/api/agents/runs", { profile: baseProfile({ autonomy: "APPROVED" }), objective: obj("rejected"), traceId: "trace-a4" }, bearer(tOpsA));
    assert.equal(c.status, 202);
    const ap = await h.post(`/api/agents/runs/${encodeURIComponent(c.body.agentRunId)}/approve`, { decision: "REJECTED", traceId: "trace-a4-ap" }, bearer(tOpsA));
    assert.equal(ap.status, 422, JSON.stringify(ap.body));
    assert.equal(ap.body.status, "FAILED");
    assert.equal(ap.body.run.error, "APPROVAL_REJECTED");
    assert.equal(ap.body.run.steps.length, 0, "a rejected approval never executes the plan");
  });

  it("A5 — governance REFUSES a proposal the runtime may not act on (tool outside allowedTools) -> BLOCKED, never executed", async () => {
    const p = baseProfile({ allowedTools: ["clock.now"], planTemplate: [{ toolId: "clock.now", input: {} }, { toolId: "system.health", input: {} }] });
    const r = await h.post("/api/agents/runs", { profile: p, objective: obj("not-allowed"), traceId: "trace-a5" }, bearer(tOpsA));
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.status, "BLOCKED");
    assert.equal(r.body.run.terminationReason, "DENIED");
    assert.equal(r.body.run.error, "TOOL_NOT_ALLOWED");
    assert.equal(r.body.run.steps.length, 0, "a refused proposal is never executed");
  });

  it("A6 — governance enforces the risk ceiling (RISK_EXCEEDED) and the permission ceiling (SCOPE_DENIED)", async () => {
    // billing.void_draft is L4; a ceiling of L2 refuses it even though the tool is allowed.
    const risk = baseProfile({ allowedTools: ["billing.void_draft"], riskPolicy: { maxRiskClass: "L2", requireApprovalAboveRisk: null }, planTemplate: [{ toolId: "billing.void_draft", input: { draftId: "d1" } }] });
    const rr = await h.post("/api/agents/runs", { profile: risk, objective: obj("risk"), traceId: "trace-a6a" }, bearer(tFinA));
    assert.equal(rr.status, 409, JSON.stringify(rr.body));
    assert.equal(rr.body.run.error, "RISK_EXCEEDED");

    // finance principal holds billing.void, but opsA does NOT -> SCOPE_DENIED for the same plan.
    const scope = baseProfile({ allowedTools: ["billing.void_draft"], riskPolicy: { maxRiskClass: "L4", requireApprovalAboveRisk: null }, planTemplate: [{ toolId: "billing.void_draft", input: { draftId: "d1" } }] });
    const sr = await h.post("/api/agents/runs", { profile: scope, objective: obj("scope"), traceId: "trace-a6b" }, bearer(tOpsA));
    assert.equal(sr.status, 409);
    assert.equal(sr.body.run.error, "SCOPE_DENIED");
    assert.equal(sr.body.run.steps.length, 0);
  });

  it("A7 — a tool not discoverable for the tenant is refused (TOOL_NOT_AVAILABLE), never executed", async () => {
    const p = baseProfile({ allowedTools: ["ghost.tool"], planTemplate: [{ toolId: "ghost.tool", input: {} }] });
    const r = await h.post("/api/agents/runs", { profile: p, objective: obj("ghost"), traceId: "trace-a7" }, bearer(tOpsA));
    assert.equal(r.status, 409);
    assert.equal(r.body.run.error, "TOOL_NOT_AVAILABLE");
  });

  it("A8 — autonomy PROPOSE / NONE never execute and halt with USER_REQUIRED", async () => {
    for (const autonomy of ["PROPOSE", "NONE"]) {
      const r = await h.post("/api/agents/runs", { profile: baseProfile({ autonomy }), objective: obj(`propose-${autonomy}`), traceId: `trace-a8-${autonomy}` }, bearer(tOpsA));
      assert.equal(r.status, 409, JSON.stringify(r.body));
      assert.equal(r.body.status, "BLOCKED");
      assert.equal(r.body.run.terminationReason, "USER_REQUIRED");
      assert.equal(r.body.run.steps.length, 0, `${autonomy} must not execute`);
      // the proposal is still visible as proposed actions (nothing is lost).
      assert.equal(r.body.response.proposedActions.length, 2);
    }
  });

  it("A9 — authentication + scope fail closed: no bearer 401; missing agent:run scope 403 SCOPE_DENIED", async () => {
    const noAuth = await h.post("/api/agents/runs", { profile: baseProfile(), objective: obj("noauth") });
    assert.equal(noAuth.status, 401, JSON.stringify(noAuth.body));
    const wrongScope = await h.post("/api/agents/runs", { profile: baseProfile(), objective: obj("scope") }, bearer(tPlain));
    assert.equal(wrongScope.status, 403, JSON.stringify(wrongScope.body));
    assert.equal(wrongScope.body.error, "SCOPE_DENIED");
  });

  it("A10 — tenant isolation: B cannot read A's agent run (404) and a cross-tenant approve is denied", async () => {
    const c = await h.post("/api/agents/runs", { profile: baseProfile(), objective: obj("iso"), traceId: "trace-a10" }, bearer(tOpsA));
    const id = c.body.agentRunId;
    const g = await h.get(`/api/agents/runs/${encodeURIComponent(id)}`, bearer(tOpsB), "?tenantId=tenant-B");
    assert.equal(g.status, 404, JSON.stringify(g.body));
    assert.equal(g.body.error, "AGENT_RUN_NOT_FOUND");
    // B approving A's run does not touch it (tenant-gated load yields nothing).
    const ap = await h.post(`/api/agents/runs/${encodeURIComponent(id)}/approve`, { decision: "APPROVED" }, bearer(tOpsB));
    assert.equal(ap.body.error, "AGENT_RUN_NOT_FOUND");
  });

  it("A11 — a declared tenant that disagrees with the verified identity is rejected (TENANT_MISMATCH)", async () => {
    const r = await h.post("/api/agents/runs", { profile: baseProfile(), objective: obj("mismatch"), tenantId: "tenant-B", traceId: "trace-a11" }, bearer(tOpsA));
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal(r.body.error, "TENANT_MISMATCH");
  });

  it("A12 — cancel halts an unsettled run through the authority path; a terminal run is never resurrected", async () => {
    // an APPROVED run left WAITING can be cancelled.
    const c = await h.post("/api/agents/runs", { profile: baseProfile({ autonomy: "APPROVED" }), objective: obj("cancel"), traceId: "trace-a12" }, bearer(tOpsA));
    assert.equal(c.status, 202);
    const cx = await h.post(`/api/agents/runs/${encodeURIComponent(c.body.agentRunId)}/cancel`, {}, bearer(tOpsA));
    assert.equal(cx.status, 200, JSON.stringify(cx.body));
    assert.equal(cx.body.status, "CANCELLED");
    assert.equal(cx.body.run.terminationReason, "CANCELLED");
    // cancelling again returns the terminal CANCELLED (no re-mutation).
    const cx2 = await h.post(`/api/agents/runs/${encodeURIComponent(c.body.agentRunId)}/cancel`, {}, bearer(tOpsA));
    assert.equal(cx2.body.status, "CANCELLED");
  });

  it("A13 — a malformed profile is refused fail-closed (400) and never runs", async () => {
    const bad = { ...baseProfile(), allowedTools: [] };
    const r = await h.post("/api/agents/runs", { profile: bad, objective: obj("bad"), traceId: "trace-a13" }, bearer(tOpsA));
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.ok, false);
    assert.match(r.body.error, /INVALID_PROFILE/);
  });

  it("A14 — the AgentRun is a governed run: it is persisted with recordType 'agentRun' and read back via GET", async () => {
    const c = await h.post("/api/agents/runs", { profile: baseProfile(), objective: obj("persist"), traceId: "trace-a14" }, bearer(tOpsA));
    assert.equal(c.status, 200);
    const g = await h.get(`/api/agents/runs/${encodeURIComponent(c.body.agentRunId)}`, bearer(tOpsA), "?tenantId=tenant-A");
    assert.equal(g.status, 200);
    assert.equal(g.body.run.recordType, "agentRun");
    assert.equal(g.body.run.status, "SUCCEEDED");
    assert.equal(g.body.run.provenance.source, "AgentRuntime");
  });
});
