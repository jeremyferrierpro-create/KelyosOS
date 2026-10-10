// FOUNDATION-47 — END-TO-END PROJECT VERTICAL SLICE RECONCILIATION.
//
// This is NOT a new capability. It is an INDEPENDENT proof that the whole governed
// chain — real Requirement -> PROJECT IR -> human VALIDATION -> Artifact F22 ->
// Renderer F23 -> served rendered output -> ExecutionProof — is one coherent,
// CONTINUOUS, TRACEABLE, REPRODUCIBLE execution lineage, observed over the REAL
// HTTP backend on the memory store, with NO mock of any link in the tested chain.
//
// It reuses the existing authorities (no second Governor/ApprovalStore/Artifact
// builder/Renderer/Proof/server) and asserts ONLY structural relations that must
// already hold. Deterministic slice path (no LLM call needed — §5.C: the model is
// never an authority; the governed-LLM proposal path itself is proven in F45).
//
// Forbidden-in-test (none appear here): page.route(), fake*, mock*, stub*,
// synthetic success, setTimeout, waitForTimeout.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import { startService } from "../../services/api/dist/server.js";
import { RENDERER_ENGINE_ID, RENDERER_ENGINE_VERSION } from "../../packages/contracts/dist/index.js";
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

// A verbatim, accented requirement — the exact input text must survive to the render.
const REQ = "Cahier des charges : portail de gestion des congés pour une équipe de 8 personnes, avec approbation hiérarchique.";

describe("F47 — one complete governed PROJECT execution, end-to-end lineage reconciliation", () => {
  before(async () => {
    svc = await startService(0);
  });
  after(() => {
    svc.server.close();
  });

  it("E2E-1. the FULL chain is one attributable execution lineage (Requirement -> IR -> Approval -> Artifact -> Render -> Serve -> Proof)", async () => {
    // -- A. Requirement -> PROJECT proposal (PENDING human validation, no artifact)
    const created = await post("/api/projects", { tenantId: "tenant-A", traceId: "f47-e2e-1", actorId: "user-1", requirement: REQ });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const c = created.body.view;
    assert.equal(c.validationState, "VALIDATION_REQUIRED");
    assert.equal(c.projectIr.irType, "PROJECT");
    assert.equal(c.projectIr.payload.requirement, REQ, "the verbatim requirement is conserved in the IR");
    assert.match(c.projectId, /^run_/, "the requirement deterministically binds a project run id");
    assert.ok(c.approvalId, "a real human-validation approval is opened");
    assert.equal(c.artifact, null, "no artifact materializes before approval");

    // -- D/E. Human VALIDATION: APPROVE is a real backend state transition.
    const appr = await post(`/api/projects/${c.projectId}/validate`, { tenantId: "tenant-A", traceId: "f47-e2e-1", actorId: "user-1", decision: "APPROVED" });
    assert.equal(appr.status, 200, JSON.stringify(appr.body));
    const v = appr.body.view;
    assert.equal(v.validationState, "EXECUTED");

    // -- F. Artifact F22 identity.
    assert.match(v.artifact.artifactId, /^artifact_[0-9a-f]{16}$/, "single F22 artifact id");

    // -- I. ExecutionProof represents EXACTLY the materialization execution.
    const p = v.proof;
    assert.ok(p, "a real ExecutionProof is returned");
    assert.equal(p.runId, v.executionRunId, "proof.runId === executionRunId (same execution)");
    assert.equal(p.tenantId, "tenant-A");
    assert.equal(p.toolId, "project.materialize", "the proof is bound to the approval-gated tool");
    assert.equal(p.status, "COMPLETED");
    assert.equal(p.finalized, true);
    assert.ok(p.eventTypes.includes("tool.completed"), "the proof event trace includes the completion");

    // -- The proof result carries the WHOLE lineage, in one run, from the SAME execution.
    const r = p.result;
    assert.equal(r.projectId, c.projectId, "proof -> the originating project run");
    assert.equal(r.sourceIrId, v.projectIr.irId, "proof -> the PROJECT IR");
    assert.equal(r.sourceIrType, "PROJECT");
    assert.equal(r.artifactId, v.artifact.artifactId, "proof -> the F22 artifact");
    // -- G. Renderer F23 bound identity, on the SAME artifact.
    assert.match(r.renderedArtifactId, /^rendered_[0-9a-f]{16}$/, "proof -> the F23 RenderedArtifact");
    assert.equal(r.rendererId, RENDERER_ENGINE_ID, "the single sanctioned renderer authored the render");
    assert.equal(r.rendererVersion, RENDERER_ENGINE_VERSION);
    // renderedContentHash may be wire-redacted (sanitizeForLog); presence only.
    assert.ok(typeof r.renderedContentHash === "string" && r.renderedContentHash.length > 0, "rendered content hash is carried");

    // -- H. Serving: the bytes served ARE the F23-bound representation + contain the verbatim requirement.
    const md = await get(`/api/projects/${c.projectId}/artifact?tenantId=tenant-A&format=markdown`);
    assert.equal(md.status, 200);
    assert.ok(md.ct.includes("text/markdown"));
    assert.equal(md.body, renderSpecMarkdown(v.projectIr), "served markdown === the deterministic render of the IR");
    assert.ok(md.body.includes(REQ), "the served render conserves the verbatim requirement (end-to-end text lineage)");
    const html = await get(`/api/projects/${c.projectId}/artifact?tenantId=tenant-A&format=html`);
    assert.equal(html.status, 200);
    assert.ok(html.ct.includes("text/html"));
    assert.ok(html.body.startsWith("<!DOCTYPE html>"), "served html is a real document");
  });

  it("E2E-2. state authority: the proof is RECONSTRUCTIBLE from persisted backend state on reload (never UI/localStorage)", async () => {
    const created = await post("/api/projects", { tenantId: "tenant-A", traceId: "f47-e2e-2", actorId: "user-1", requirement: REQ + " [reload]" });
    const pid = created.body.view.projectId;
    const appr = await post(`/api/projects/${pid}/validate`, { tenantId: "tenant-A", traceId: "f47-e2e-2", actorId: "user-1", decision: "APPROVED" });
    const first = appr.body.view;

    // A fresh GET re-reads ONLY through the DataStorePort and rebuilds the same proof.
    const reload = await get(`/api/projects/${pid}?tenantId=tenant-A`);
    assert.equal(reload.status, 200);
    const rv = reload.body.view;
    assert.equal(rv.validationState, "EXECUTED", "the backend — not the client — holds the state");
    assert.equal(rv.artifact.artifactId, first.artifact.artifactId, "artifact identity is stable across reload");
    assert.equal(rv.executionRunId, first.executionRunId, "the execution run is stable across reload");
    assert.ok(rv.proof, "the ExecutionProof is reconstructible from persisted run + events");
    assert.equal(rv.proof.runId, rv.executionRunId, "reconstructed proof still binds the same execution");
    assert.equal(rv.proof.result.renderedArtifactId, first.proof.result.renderedArtifactId, "reconstructed render identity is identical");

    // The UI cannot fabricate a fresh APPROVED over an already-decided run.
    const again = await post(`/api/projects/${pid}/validate`, { tenantId: "tenant-A", traceId: "f47-e2e-2", actorId: "user-1", decision: "APPROVED" });
    assert.equal(again.status, 400);
    assert.equal(again.body.error, "INVALID_TRANSITION", "a completed execution cannot be re-approved to fake state");
  });

  it("E2E-3. REJECT path proves NO false chain (no artifact, no render, no serving, no COMPLETED proof)", async () => {
    const created = await post("/api/projects", { tenantId: "tenant-A", traceId: "f47-e2e-3", actorId: "user-1", requirement: REQ + " [reject]" });
    const pid = created.body.view.projectId;
    const denied = await post(`/api/projects/${pid}/validate`, { tenantId: "tenant-A", traceId: "f47-e2e-3", actorId: "user-1", decision: "DENIED" });
    assert.equal(denied.status, 200);
    const v = denied.body.view;
    assert.equal(v.validationState, "DENIED");
    assert.equal(v.artifact, null, "a rejection materializes no artifact");
    assert.equal(v.executionRunId, null, "a rejection performs no execution run");
    assert.equal(v.proof, null, "a rejection yields no ExecutionProof (never a fabricated COMPLETED)");

    const notReady = await get(`/api/projects/${pid}/artifact?tenantId=tenant-A&format=markdown`);
    assert.equal(notReady.status, 409, "a rejected project serves no render (renderer load-bearing fail-closed)");
    const reload = await get(`/api/projects/${pid}?tenantId=tenant-A`);
    assert.equal(reload.body.view.proof, null, "re-read confirms no proof exists on the rejected lineage");
  });

  it("E2E-4. tenant isolation holds on the served render across the whole chain", async () => {
    const created = await post("/api/projects", { tenantId: "tenant-A", traceId: "f47-e2e-4", actorId: "user-1", requirement: REQ + " [tenant]" });
    const pid = created.body.view.projectId;
    await post(`/api/projects/${pid}/validate`, { tenantId: "tenant-A", traceId: "f47-e2e-4", actorId: "user-1", decision: "APPROVED" });
    const foreign = await get(`/api/projects/${pid}/artifact?tenantId=tenant-B&format=markdown`);
    assert.ok(foreign.status === 404 || foreign.status === 409, `cross-tenant served render refused (got ${foreign.status})`);
    const foreignRead = await get(`/api/projects/${pid}?tenantId=tenant-B`);
    assert.equal(foreignRead.status, 404, "cross-tenant lineage read refused");
  });
});
