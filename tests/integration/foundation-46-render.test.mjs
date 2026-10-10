// FOUNDATION-46 integration — the wired F23 RENDERER proven over REAL HTTP on an
// ephemeral port (memory backend; no model, no mocks). Proves §15 D (real
// integration PROJECT -> Artifact -> Renderer -> Serve), §15 E (approval boundary:
// nothing is rendered/served before a real human APPROVE), §15 F (reject -> no
// render/serve), §15 H (the served result + MIME are real), and §11/§12 (the
// ExecutionProof legitimately carries the sanctioned render identity because it IS
// the executed run's real output — never a cosmetic field).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startService } from "../../services/api/dist/server.js";
import { RENDERER_ENGINE_ID } from "../../packages/contracts/dist/index.js";
import { renderSpecMarkdown } from "../../services/api/dist/project-vertical.js";

let svc;
const base = () => `http://127.0.0.1:${svc.port}`;

async function get(path) {
  const res = await fetch(base() + path);
  const ct = res.headers.get("content-type") ?? "";
  return { status: res.status, ct, body: ct.includes("application/json") ? await res.json() : await res.text() };
}
async function post(path, payload) {
  const res = await fetch(base() + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  return { status: res.status, body: await res.json() };
}

async function approve(tenant, trace, actor, requirement) {
  const created = await post("/api/projects", { tenantId: tenant, traceId: trace, actorId: actor, requirement });
  const pid = created.body.view.projectId;
  const appr = await post(`/api/projects/${pid}/validate`, { tenantId: tenant, traceId: trace, actorId: actor, decision: "APPROVED" });
  return { pid, created: created.body.view, view: appr.body.view };
}

describe("F46 — the wired F23 renderer over the real Artifact -> Render -> Serve path", () => {
  before(async () => {
    svc = await startService(0);
  });
  after(() => {
    svc.server.close();
  });

  it("S1. before a human APPROVE nothing is rendered or served (fail-closed)", async () => {
    const created = await post("/api/projects", { tenantId: "tenant-A", traceId: "s1", actorId: "u1", requirement: "Portail de support client." });
    const pid = created.body.view.projectId;
    assert.equal(created.body.view.artifact, null, "no artifact before approval");
    const notReady = await get(`/api/projects/${pid}/artifact?tenantId=tenant-A&format=markdown`);
    assert.equal(notReady.status, 409, "an unrendered project must not serve");
    assert.equal(notReady.body.error, "ARTIFACT_NOT_READY");
  });

  it("S2. approve -> EXECUTED; the ExecutionProof carries the sanctioned render identity", async () => {
    const { view } = await approve("tenant-A", "s2", "u1", "Application web de gestion des congés.");
    assert.equal(view.validationState, "EXECUTED");
    assert.ok(view.artifact && view.artifact.artifactId, "artifact materialized");
    assert.ok(view.proof, "real ExecutionProof");
    assert.equal(view.proof.runId, view.executionRunId);
    assert.equal(view.proof.toolId, "project.materialize");
    assert.equal(view.proof.status, "COMPLETED");
    // §12: the render appears in the proof because it is the executed run's OUTPUT.
    const result = view.proof.result;
    assert.ok(result && typeof result === "object", "the proof result is the real tool output");
    assert.match(String(result.renderedArtifactId), /^rendered_[0-9a-f]{16}$/, "the run produced a F23 RenderedArtifact");
    assert.equal(result.rendererId, RENDERER_ENGINE_ID, "the single sanctioned renderer is the recorded author");
    assert.ok(typeof result.renderedContentHash === "string" && result.renderedContentHash.length > 0, "the rendered content hash is carried (value may be wire-redacted by sanitizeForLog)");
    assert.equal(result.artifactId, view.artifact.artifactId, "render lineage points at the materialized artifact");
    assert.equal(result.sourceIrId, view.projectIr.irId, "render lineage traces to the PROJECT IR");
  });

  it("S3. the served Markdown/HTML IS the renderer's bound representation (byte-exact, correct MIME)", async () => {
    const { pid, view } = await approve("tenant-A", "s3", "u1", "Tableau de bord de facturation.");
    const md = await get(`/api/projects/${pid}/artifact?tenantId=tenant-A&format=markdown`);
    assert.equal(md.status, 200);
    assert.ok(md.ct.includes("text/markdown"), "markdown MIME");
    assert.equal(md.body, renderSpecMarkdown(view.projectIr), "served markdown is the deterministic rendered content");
    const html = await get(`/api/projects/${pid}/artifact?tenantId=tenant-A&format=html`);
    assert.equal(html.status, 200);
    assert.ok(html.ct.includes("text/html"), "html MIME");
    assert.ok(html.body.startsWith("<!DOCTYPE html>"), "served html is a real document");
  });

  it("S4. reject -> DENIED, no artifact, no render, no served output", async () => {
    const created = await post("/api/projects", { tenantId: "tenant-A", traceId: "s4", actorId: "u1", requirement: "À rejeter avant rendu." });
    const pid = created.body.view.projectId;
    const denied = await post(`/api/projects/${pid}/validate`, { tenantId: "tenant-A", traceId: "s4", actorId: "u1", decision: "DENIED" });
    assert.equal(denied.body.view.validationState, "DENIED");
    assert.equal(denied.body.view.artifact, null, "a rejection materializes nothing");
    const notReady = await get(`/api/projects/${pid}/artifact?tenantId=tenant-A`);
    assert.equal(notReady.status, 409, "a rejected project serves no render");
  });

  it("S5. XSS: a hostile requirement is served ESCAPED, never as executable markup", async () => {
    const { pid } = await approve("tenant-A", "s5", "u1", "<script>alert(1)</script> tableau de bord");
    const html = await get(`/api/projects/${pid}/artifact?tenantId=tenant-A&format=html`);
    assert.equal(html.status, 200);
    assert.ok(!html.body.includes("<script>alert(1)</script>"), "no raw script survives the rendered representation");
    assert.ok(html.body.includes("&lt;script&gt;"), "hostile content is escaped, not dropped");
  });

  it("S6. tenant gate: another tenant cannot read the served render", async () => {
    const { pid } = await approve("tenant-A", "s6", "u1", "Rendu confiné au locataire.");
    const other = await get(`/api/projects/${pid}/artifact?tenantId=tenant-B&format=markdown`);
    assert.ok(other.status === 404 || other.status === 409, `cross-tenant render must not be served (got ${other.status})`);
  });
});
