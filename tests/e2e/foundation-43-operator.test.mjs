// FOUNDATION-43 — PROJECT flow over REAL HTTP (backend authority, §23).
//
// STATE-09 consolidated the operator PAGE into the cockpit (the F43-E asset/
// static-source audit of the retired operator.js / project-operator.js moved to
// tests/integration/state09-surface-consolidation.test.mjs + the cockpit browser
// tests). This file retains the page-INDEPENDENT backend proof: it drives the SAME
// real F41 routes the cockpit PROJECT drive now calls (submit -> pending ->
// approve/reject -> artifact -> proof) so every transition genuinely comes from
// the backend, and asserts a served HTML artifact escapes user input (§18) and
// tenant isolation holds.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import { startService } from "../../services/api/dist/server.js";
import { deterministicEnv } from "../helpers/e2e-env.mjs";

let svc;
before(async () => {
  svc = await startService(0, { env: deterministicEnv() });
});
after(() => {
  svc.data.shutdown();
  svc.server.close();
});
const base = () => `http://127.0.0.1:${svc.port}`;

async function getRaw(path) {
  const res = await fetch(base() + path);
  return { status: res.status, type: res.headers.get("content-type") || "", text: await res.text() };
}
async function post(path, payload) {
  const res = await fetch(base() + path, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json() };
}

const FORBIDDEN = ["postgresql://", "postgres://", "DATABASE_URL", "sslmode=", "channel_binding", "npg_"];
function assertNoSecret(text, where) {
  const lower = text.toLowerCase();
  for (const f of FORBIDDEN) assert.ok(!lower.includes(f.toLowerCase()), `${where} must not contain "${f}"`);
}

describe("F43-F — project flow drives the real backend (no frontend authority)", () => {
  it("submit -> VALIDATION_REQUIRED; artifact refused before a real human decision", async () => {
    const created = await post("/api/projects", { tenantId: "tenant-A", traceId: "t-op1", actorId: "user-1", requirement: "Cahier des charges boutique artisanale" });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const v = created.body.view;
    assert.equal(v.validationState, "VALIDATION_REQUIRED");
    assert.ok(v.approvalId, "a real approval gate exists");
    assert.equal(v.artifact, null);
    const notReady = await getRaw(`/api/projects/${encodeURIComponent(v.projectId)}/artifact?tenantId=tenant-A&format=markdown`);
    assert.equal(notReady.status, 409, "an artifact is never served before validation");
  });

  it("approve -> EXECUTED + served Markdown + a REAL ExecutionProof (the exact reads operator.js performs)", async () => {
    const created = await post("/api/projects", { tenantId: "tenant-A", traceId: "t-op2", actorId: "user-1", requirement: "Spec CRM" });
    const pid = created.body.view.projectId;
    const appr = await post(`/api/projects/${encodeURIComponent(pid)}/validate`, { tenantId: "tenant-A", traceId: "t-op2", actorId: "user-1", decision: "APPROVED" });
    assert.equal(appr.status, 200);
    const view = appr.body.view;
    assert.equal(view.validationState, "EXECUTED");
    assert.ok(view.artifact && view.artifact.artifactId);
    assert.ok(view.proof, "ExecutionProof must be present for the UI to render real fields");
    assert.equal(view.proof.status, "COMPLETED");
    assert.equal(view.proof.toolId, "project.materialize");
    const md = await getRaw(`/api/projects/${encodeURIComponent(pid)}/artifact?tenantId=tenant-A&format=markdown`);
    assert.equal(md.status, 200);
    assert.ok(md.text.includes("# Cahier des charges"));
    assertNoSecret(md.text, "artifact markdown");
  });

  it("reject -> DENIED with no artifact and no proof (the UI shows an honest rejection)", async () => {
    const created = await post("/api/projects", { tenantId: "tenant-A", traceId: "t-op3", actorId: "user-1", requirement: "Spec à rejeter" });
    const pid = created.body.view.projectId;
    const denied = await post(`/api/projects/${encodeURIComponent(pid)}/validate`, { tenantId: "tenant-A", traceId: "t-op3", actorId: "user-1", decision: "DENIED" });
    assert.equal(denied.status, 200);
    assert.equal(denied.body.view.validationState, "DENIED");
    assert.equal(denied.body.view.artifact, null);
  });

  it("a decision without an actor is denied (the UI must forward a real operator)", async () => {
    const created = await post("/api/projects", { tenantId: "tenant-A", traceId: "t-op4", actorId: "user-1", requirement: "Spec sans actor" });
    const pid = created.body.view.projectId;
    const noActor = await post(`/api/projects/${encodeURIComponent(pid)}/validate`, { tenantId: "tenant-A", traceId: "t-op4", decision: "APPROVED" });
    assert.equal(noActor.status, 403);
    assert.equal(noActor.body.error, "ACTOR_MISSING");
  });

  it("XSS: user input in the requirement is HTML-escaped in the served artifact view", async () => {
    const evil = 'Spec <script>alert(1)</script> xss';
    const created = await post("/api/projects", { tenantId: "tenant-A", traceId: "t-xss", actorId: "user-1", requirement: evil });
    const pid = created.body.view.projectId;
    await post(`/api/projects/${encodeURIComponent(pid)}/validate`, { tenantId: "tenant-A", traceId: "t-xss", actorId: "user-1", decision: "APPROVED" });
    const html = await getRaw(`/api/projects/${encodeURIComponent(pid)}/artifact?tenantId=tenant-A&format=html`);
    assert.equal(html.status, 200);
    assert.ok(!html.text.includes("<script>alert(1)</script>"), "raw script tag must not appear in the HTML artifact");
    assert.ok(/&lt;script&gt;/.test(html.text), "the input must be escaped as text");
  });

  it("multi-tenant: tenant-B cannot read tenant-A's project through the same route", async () => {
    const created = await post("/api/projects", { tenantId: "tenant-A", traceId: "t-mt", actorId: "user-1", requirement: "Spec isolation" });
    const pid = created.body.view.projectId;
    const other = await getRaw(`/api/projects/${encodeURIComponent(pid)}?tenantId=tenant-B`);
    assert.equal(other.status, 404, "tenant-B must not read tenant-A's project");
    assert.equal(JSON.parse(other.text).error, "PROJECT_NOT_FOUND");
  });
});
