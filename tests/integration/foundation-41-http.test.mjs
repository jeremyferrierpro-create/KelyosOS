// FOUNDATION-41 HTTP integration — the end-to-end demonstrable vertical slice
// over real routes on an ephemeral port (memory backend; no mocks, no model, no
// network to a provider). Proves §7 pipeline + §11 real ExecutionProof + §14
// SECURITY: an artifact is served ONLY after a REAL human validation transition;
// cross-tenant reads are refused; an unauthorized (no actor) validation is denied.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startService } from "../../services/api/dist/server.js";

let svc;
const base = () => `http://127.0.0.1:${svc.port}`;

async function get(path) {
  const res = await fetch(base() + path);
  const ct = res.headers.get("content-type") ?? "";
  return { status: res.status, ct, body: ct.includes("application/json") ? await res.json() : await res.text() };
}
async function post(path, payload) {
  const res = await fetch(base() + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json() };
}

const REQ = "Je veux un cahier des charges pour un petit CRM de suivi clients.";

describe("F41 — governed PROJECT vertical slice over HTTP", () => {
  before(async () => {
    svc = await startService(0);
  });
  after(() => {
    svc.server.close();
  });

  it("H1. create -> VALIDATION_REQUIRED, PENDING approval, NO artifact yet", async () => {
    const { status, body } = await post("/api/projects", { tenantId: "tenant-A", traceId: "t-h1", actorId: "user-1", requirement: REQ });
    assert.equal(status, 201, JSON.stringify(body));
    assert.equal(body.ok, true);
    const v = body.view;
    assert.equal(v.validationState, "VALIDATION_REQUIRED");
    assert.ok(v.projectId);
    assert.ok(v.approvalId, "a real approval (human gate) is requested");
    assert.equal(v.artifact, null, "no artifact before validation");
    assert.equal(v.projectIr.irType, "PROJECT");
  });

  it("H2. artifact is NOT served before a real validation transition (fail-closed)", async () => {
    const created = await post("/api/projects", { tenantId: "tenant-A", traceId: "t-h2", actorId: "user-1", requirement: REQ + " h2" });
    const pid = created.body.view.projectId;
    const notReady = await get(`/api/projects/${pid}/artifact?tenantId=tenant-A&format=markdown`);
    assert.equal(notReady.status, 409);
    assert.equal(notReady.body.error, "ARTIFACT_NOT_READY");
  });

  it("H3. approve -> EXECUTED + served Markdown/HTML + non-null ExecutionProof", async () => {
    const created = await post("/api/projects", { tenantId: "tenant-A", traceId: "t-h3", actorId: "user-1", requirement: REQ + " h3" });
    const pid = created.body.view.projectId;
    const appr = await post(`/api/projects/${pid}/validate`, { tenantId: "tenant-A", traceId: "t-h3", actorId: "user-1", decision: "APPROVED" });
    assert.equal(appr.status, 200, JSON.stringify(appr.body));
    const view = appr.body.view;
    assert.equal(view.validationState, "EXECUTED");
    assert.ok(view.artifact && view.artifact.artifactId, "artifact materialized");
    assert.ok(view.executionRunId, "a real execution run backs the materialization");
    // ExecutionProof is REAL: reconstructed from the run + append-only events.
    const proof = view.proof;
    assert.ok(proof, "ExecutionProof must be non-null");
    assert.equal(proof.runId, view.executionRunId);
    assert.equal(proof.tenantId, "tenant-A");
    assert.equal(proof.toolId, "project.materialize");
    assert.equal(proof.status, "COMPLETED");
    assert.equal(proof.finalized, true);
    assert.ok(Array.isArray(proof.eventTypes) && proof.eventTypes.length > 0);
    assert.ok(proof.eventTypes.includes("tool.completed"));
    // Serve the produced Markdown + HTML artifacts.
    const md = await get(`/api/projects/${pid}/artifact?tenantId=tenant-A&format=markdown`);
    assert.equal(md.status, 200);
    assert.ok(md.ct.includes("text/markdown"));
    assert.ok(md.body.includes("# Cahier des charges"));
    const html = await get(`/api/projects/${pid}/artifact?tenantId=tenant-A&format=html`);
    assert.equal(html.status, 200);
    assert.ok(html.ct.includes("text/html"));
    assert.ok(html.body.startsWith("<!DOCTYPE html>"));
    // The governed run itself is COMPLETED and readable.
    const read = await get(`/api/projects/${pid}?tenantId=tenant-A`);
    assert.equal(read.status, 200);
    assert.equal(read.body.view.validationState, "EXECUTED");
  });

  it("H4. deny -> DENIED, run FAILED, no artifact", async () => {
    const created = await post("/api/projects", { tenantId: "tenant-A", traceId: "t-h4", actorId: "user-1", requirement: REQ + " h4" });
    const pid = created.body.view.projectId;
    const denied = await post(`/api/projects/${pid}/validate`, { tenantId: "tenant-A", traceId: "t-h4", actorId: "user-1", decision: "DENIED" });
    assert.equal(denied.status, 200);
    assert.equal(denied.body.view.validationState, "DENIED");
    assert.equal(denied.body.view.artifact, null);
    const notReady = await get(`/api/projects/${pid}/artifact?tenantId=tenant-A`);
    assert.equal(notReady.status, 409);
  });

  it("SEC1. cross-tenant read is refused (tenant gate, 404 not-found)", async () => {
    const created = await post("/api/projects", { tenantId: "tenant-A", traceId: "t-s1", actorId: "user-1", requirement: REQ + " s1" });
    const pid = created.body.view.projectId;
    const other = await get(`/api/projects/${pid}?tenantId=tenant-B`);
    assert.equal(other.status, 404);
    assert.equal(other.body.error, "PROJECT_NOT_FOUND");
  });

  it("SEC2. validation without an actor is denied (403 ACTOR_MISSING)", async () => {
    const created = await post("/api/projects", { tenantId: "tenant-A", traceId: "t-s2", actorId: "user-1", requirement: REQ + " s2" });
    const pid = created.body.view.projectId;
    const noActor = await post(`/api/projects/${pid}/validate`, { tenantId: "tenant-A", traceId: "t-s2", decision: "APPROVED" });
    assert.equal(noActor.status, 403);
    assert.equal(noActor.body.error, "ACTOR_MISSING");
  });

  it("SEC3. missing tenant on create is denied (403)", async () => {
    const noTenant = await post("/api/projects", { requirement: REQ });
    assert.equal(noTenant.status, 403);
    assert.equal(noTenant.body.error, "TENANT_MISSING");
  });

  it("SEC4. an empty requirement is refused through the contract (400 PROJECT_IR_INVALID)", async () => {
    const bad = await post("/api/projects", { tenantId: "tenant-A", traceId: "t-s4", actorId: "user-1", requirement: "   " });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error, "PROJECT_IR_INVALID");
  });

  it("SEC5. a re-validation after EXECUTED is an illegal transition (400)", async () => {
    const created = await post("/api/projects", { tenantId: "tenant-A", traceId: "t-s5", actorId: "user-1", requirement: REQ + " s5" });
    const pid = created.body.view.projectId;
    await post(`/api/projects/${pid}/validate`, { tenantId: "tenant-A", traceId: "t-s5", actorId: "user-1", decision: "APPROVED" });
    const again = await post(`/api/projects/${pid}/validate`, { tenantId: "tenant-A", traceId: "t-s5", actorId: "user-1", decision: "APPROVED" });
    assert.equal(again.status, 400);
    assert.equal(again.body.error, "INVALID_TRANSITION");
  });

  it("H5. the governed project tool is discoverable through the single tool plane", async () => {
    const { status, body } = await get("/api/tools?tenantId=tenant-A");
    assert.equal(status, 200);
    const ids = body.tools.map((t) => t.id);
    assert.ok(ids.includes("project.materialize"));
    const tool = body.tools.find((t) => t.id === "project.materialize");
    assert.equal(tool.requiresApproval, true);
  });
});
