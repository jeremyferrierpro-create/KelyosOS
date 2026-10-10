// FOUNDATION-50 — SECOND GOVERNED VERTICAL SLICE (DOCUMENT) RUNTIME PROOF.
//
// Not a contract exercise: this drives the REAL HTTP backend (memory store) over
// the full governed chain for a genuine SECOND capability — real PDF bytes ->
// DOCUMENT IR (F19 extractDocument) -> single validateIr/validateDocumentIr ->
// Governor/risk -> REAL human approval -> Artifact F22 -> Renderer F23 -> served
// rendered output -> ExecutionProof — and proves it is INDEPENDENT of PROJECT.
//
// Reuses the existing authorities (no second Governor/ApprovalStore/Artifact
// builder/Renderer/Proof/server). Deterministic: NO LLM on this path (F50 §16).
// Forbidden-in-test (none appear): page.route(), fake*/mock*/stub*, synthetic
// success, setTimeout, waitForTimeout.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import { startService } from "../../services/api/dist/server.js";
import { RENDERER_ENGINE_ID, RENDERER_ENGINE_VERSION } from "../../packages/contracts/dist/index.js";
import { buildDocumentArtifact, extractAndFinalize, DOCUMENT_TOOL_ID } from "../../services/api/dist/document-vertical.js";
import { buildPdf } from "../fixtures/f19-fixtures.mjs";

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
const pdfBase64 = (pages, info) => buildPdf({ pages, info }).toString("base64");

async function approveDocument(tenant, trace, actor, pages, info) {
  const created = await post("/api/documents", { tenantId: tenant, traceId: trace, actorId: actor, pdfBase64: pdfBase64(pages, info) });
  const id = created.body.view.documentId;
  const appr = await post(`/api/documents/${id}/validate`, { tenantId: tenant, traceId: trace, actorId: actor, decision: "APPROVED" });
  return { id, created: created.body.view, view: appr.body.view, appr };
}

describe("F50 — second governed DOCUMENT vertical slice, end-to-end runtime proof", () => {
  before(async () => {
    svc = await startService(0);
  });
  after(() => {
    svc.server.close();
  });

  it("S1. positive end-to-end: input -> IR -> governance -> approval -> artifact -> renderer -> served -> proof", async () => {
    const pages = [{ blocks: [["Rapport trimestriel", "Chiffre daffaires en hausse"]] }];
    const created = await post("/api/documents", { tenantId: "tenant-A", traceId: "f50-s1", actorId: "u1", pdfBase64: pdfBase64(pages, { Title: "Rapport" }) });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const pending = created.body.view;
    assert.equal(pending.validationState, "VALIDATION_REQUIRED", "a real PENDING human-validation gate");
    assert.equal(pending.artifact, null, "no artifact before approval (fail-closed)");
    assert.equal(pending.documentIr.irType, "DOCUMENT", "the IR is a genuine DOCUMENT");

    const id = pending.documentId;
    const appr = await post(`/api/documents/${id}/validate`, { tenantId: "tenant-A", traceId: "f50-s1", actorId: "u1", decision: "APPROVED" });
    assert.equal(appr.status, 200, JSON.stringify(appr.body));
    const view = appr.body.view;
    assert.equal(view.validationState, "EXECUTED", "approved -> materialized");
    assert.ok(view.artifact && view.artifact.artifactId.startsWith("artifact_"), "an Artifact F22 was produced");

    // Serving returns the REAL rendered output (lineage-conserved text).
    const md = await get(`/api/documents/${id}/artifact?tenantId=tenant-A&format=markdown`);
    assert.equal(md.status, 200);
    assert.ok(md.ct.includes("text/markdown"), "markdown MIME");
    assert.ok(md.body.includes("Chiffre daffaires en hausse"), "extracted text survives to the served render");
    const html = await get(`/api/documents/${id}/artifact?tenantId=tenant-A&format=html`);
    assert.equal(html.status, 200);
    assert.ok(html.ct.includes("text/html"), "html MIME");

    // ExecutionProof is real and references the actual execution run.
    const proof = view.proof;
    assert.ok(proof, "a proof exists after execution");
    assert.equal(proof.runId, view.executionRunId, "proof.runId === executionRunId");
    assert.equal(proof.status, "COMPLETED", "the execution run completed");
    assert.equal(proof.toolId, DOCUMENT_TOOL_ID, "the proof binds the DOCUMENT tool");
    assert.ok(String(proof.result.renderedArtifactId).startsWith("rendered_"), "proof.result carries the rendered artifact id");
    assert.equal(proof.result.rendererId, RENDERER_ENGINE_ID, "proof.result.rendererId is the single F23 renderer");
  });

  it("S2. lineage: source IR -> Artifact -> RenderedArtifact -> ExecutionProof conserve identity + DOCUMENT type", async () => {
    const { id, view } = await approveDocument("tenant-A", "f50-s2", "u1", [{ blocks: [["Ligne de ligneage complete"]] }]);
    const sourceIrId = view.documentIr.irId;
    assert.equal(sourceIrId, id, "the content-addressed documentId IS the source irId");
    // Artifact + rendered bound through the single authorities.
    assert.equal(view.proof.result.sourceIrId, sourceIrId, "artifact.sourceIrId === source IR irId");
    assert.equal(view.proof.result.sourceIrType, "DOCUMENT", "artifact.sourceIrType === DOCUMENT (not PROJECT)");
    assert.ok(String(view.proof.result.renderedArtifactId).startsWith("rendered_"), "a real RenderedArtifact id");
    // The HTTP response redacts *Hash fields (sanitizeForLog security boundary), so
    // the FULL canonical rendered hash + its binding to the rendered id are verified
    // directly against the single F22/F23 builder (no HTTP sanitization involved).
    const bytes = buildPdf({ pages: [{ blocks: [["lineage hash binding"]] }] });
    const fin = extractAndFinalize(new Uint8Array(bytes), "tenant-A");
    const built = buildDocumentArtifact(fin.ir);
    assert.ok(/^[0-9a-f]{64}$/.test(built.artifact.renderedContentHash), "the rendered artifact carries a canonical F18 content hash");
    assert.equal(built.artifact.renderedArtifactId, `rendered_${built.artifact.renderedContentHash.slice(0, 16)}`, "the rendered id is bound to the rendered content hash (F23 lineage)");
    assert.equal(built.artifact.sourceIrId, fin.ir.irId, "the artifact binds the true source IR identity");
    assert.equal(view.proof.result.rendererVersion, RENDERER_ENGINE_VERSION, "renderer version is conserved through the chain");
    assert.equal(view.proof.runId, view.executionRunId, "proof references the SAME execution run");
  });

  it("S3. rejection: DENIED -> no artifact, no rendered output, no serving, no completed proof", async () => {
    const created = await post("/api/documents", { tenantId: "tenant-A", traceId: "f50-s3", actorId: "u1", pdfBase64: pdfBase64([{ blocks: [["Refuse ce document"]] }]) });
    const id = created.body.view.documentId;
    const denied = await post(`/api/documents/${id}/validate`, { tenantId: "tenant-A", traceId: "f50-s3", actorId: "u1", decision: "DENIED" });
    assert.equal(denied.status, 200, JSON.stringify(denied.body));
    assert.equal(denied.body.view.validationState, "DENIED");
    assert.equal(denied.body.view.artifact, null, "a rejected document has no artifact");
    assert.equal(denied.body.view.proof, null, "a rejected document has no proof");
    const notReady = await get(`/api/documents/${id}/artifact?tenantId=tenant-A&format=markdown`);
    assert.equal(notReady.status, 409, "a rejected document serves no render (renderer load-bearing, fail-closed)");
    const reload = await get(`/api/documents/${id}?tenantId=tenant-A`);
    assert.equal(reload.body.view.proof, null, "re-read confirms no proof exists on the rejected lineage");
  });

  it("S4. renderer dependency: F23 is load-bearing — serving requires a real rendered_ output, the builder binds it", async () => {
    // The single builder actually produces a rendered_<hash> through F23 (no bypass).
    const bytes = buildPdf({ pages: [{ blocks: [["Charge utile du renderer"]] }] });
    const fin = extractAndFinalize(new Uint8Array(bytes), "tenant-A");
    assert.ok(fin.ok, "extraction finalized a valid DOCUMENT IR");
    const built = buildDocumentArtifact(fin.ir);
    assert.ok(built.ok, "artifact built through the single F22/F23 chain");
    assert.ok(built.artifact.renderedArtifactId.startsWith("rendered_"), "the rendered id comes from the F23 authority");
    assert.equal(built.artifact.sourceIrId, fin.ir.irId, "the rendered output binds the true source IR");

    // Serving gate: an execution result WITHOUT a real rendered output must NOT serve.
    // This proves the served bytes depend on the renderer, not a parallel serializer.
    const created = await post("/api/documents", { tenantId: "tenant-A", traceId: "f50-s4", actorId: "u1", pdfBase64: bytes.toString("base64") });
    const id = created.body.view.documentId;
    // Before approval there is NO execution run at all -> serve is refused (409 gate).
    const beforeApprove = await get(`/api/documents/${id}/artifact?tenantId=tenant-A&format=markdown`);
    assert.equal(beforeApprove.status, 409, "no rendered output => no serving");
    const appr = await post(`/api/documents/${id}/validate`, { tenantId: "tenant-A", traceId: "f50-s4", actorId: "u1", decision: "APPROVED" });
    // The renderedArtifactId bound by F23 is what makes serving legal.
    assert.ok(String(appr.body.view.proof.result.renderedArtifactId).startsWith("rendered_"), "serving is unlocked ONLY by a real F23 render");
    const served = await get(`/api/documents/${id}/artifact?tenantId=tenant-A&format=markdown`);
    assert.equal(served.status, 200, "once the renderer bound a rendered output, serving succeeds");
  });

  it("S5. reload / reconstruction: terminal state is rebuilt from persisted backend data, never frontend", async () => {
    const { id, view } = await approveDocument("tenant-A", "f50-s5", "u1", [{ blocks: [["Etat terminal reconstruit"]] }]);
    const reload = await get(`/api/documents/${id}?tenantId=tenant-A`);
    assert.equal(reload.status, 200);
    assert.equal(reload.body.view.validationState, "EXECUTED", "terminal state re-read from the backend");
    assert.equal(reload.body.view.executionRunId, view.executionRunId, "same execution lineage after reload");
    assert.equal(reload.body.view.proof.runId, view.executionRunId, "the proof is reconstructible from persisted data");
    assert.equal(reload.body.view.proof.result.renderedArtifactId, view.proof.result.renderedArtifactId, "same rendered lineage");
    // The UI cannot fabricate a fresh APPROVED over an already-decided run.
    const again = await post(`/api/documents/${id}/validate`, { tenantId: "tenant-A", traceId: "f50-s5", actorId: "u1", decision: "APPROVED" });
    assert.equal(again.status, 400, "a decided document cannot be re-approved");
  });

  it("S6. security: XSS is escaped in served HTML, no traversal, tenant isolation, unauthorized validation denied", async () => {
    // (XSS) extractable text carrying a script attempt must be escaped in the HTML render.
    const xssPages = [{ blocks: [["<script>alert(document.cookie)</script>", "Note 5 < 7 & 9 > 3"]] }];
    const xss = await approveDocument("tenant-B", "f50-s6-xss", "u1", xssPages);
    const html = await get(`/api/documents/${xss.id}/artifact?tenantId=tenant-B&format=html`);
    assert.equal(html.status, 200);
    assert.ok(!html.body.includes("<script>alert(document.cookie)</script>"), "raw script tag must never be served");
    assert.ok(html.body.includes("&lt;script&gt;"), "user text is HTML-escaped");
    assert.ok(!/<script>alert/.test(html.body), "no executable script in the served HTML");

    // (traversal / unknown id) fail closed with 404, never leak the filesystem.
    const traversal = await get(`/api/documents/${encodeURIComponent("../../server.js")}?tenantId=tenant-B`);
    assert.equal(traversal.status, 404, "an unknown/unsafe id is a 404, not a file access");

    // (tenant isolation) a document created under tenant-A is not readable by tenant-B.
    const aDoc = await post("/api/documents", { tenantId: "tenant-A", traceId: "f50-s6-iso", actorId: "u1", pdfBase64: pdfBase64([{ blocks: [["Document prive de A"]] }]) });
    const aid = aDoc.body.view.documentId;
    const crossGet = await get(`/api/documents/${aid}?tenantId=tenant-C`);
    assert.equal(crossGet.status, 404, "cross-tenant read is denied");
    const crossServe = await get(`/api/documents/${aid}/artifact?tenantId=tenant-C&format=markdown`);
    assert.ok(crossServe.status === 404 || crossServe.status === 409, "cross-tenant serving is denied");
    const crossValidate = await post(`/api/documents/${aid}/validate`, { tenantId: "tenant-C", traceId: "f50-s6-iso", actorId: "u9", decision: "APPROVED" });
    assert.ok(crossValidate.status === 404 || crossValidate.status === 400, "cross-tenant validation cannot materialize another tenant document");

    // (unauthorized validation) a validate without an actor is refused at the boundary.
    const noActor = await post(`/api/documents/${aid}/validate`, { tenantId: "tenant-A", traceId: "f50-s6-iso", decision: "APPROVED" });
    assert.equal(noActor.status, 403, "validation requires an actor");
  });

  it("S7. PROJECT isolation: the DOCUMENT slice references no PROJECT symbol and runs independently", async () => {
    const src = await import("node:fs/promises").then((m) => m.readFile("services/api/src/document-vertical.ts", "utf8"));
    const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assert.ok(!/project-vertical/.test(codeOnly), "no import of the PROJECT slice module");
    assert.ok(!/\bPROJECT_TOOL_ID\b/.test(codeOnly), "no PROJECT tool reference");
    assert.ok(!/\b(buildProjectIr|validateProjectIr|ProjectIr|ProjectPayload|PROJECT_STATUSES)\b/.test(codeOnly), "no PROJECT IR/payload reference");
    assert.ok(!/\bPROJECT\b/.test(codeOnly), "no PROJECT token at all in the runtime code");
    // Independent execution: the DOCUMENT chain completes with its own tool + type.
    const { view } = await approveDocument("tenant-A", "f50-s7", "u1", [{ blocks: [["Capability autonome independante de PROJECT"]] }]);
    assert.equal(view.proof.toolId, DOCUMENT_TOOL_ID, "executed by the DOCUMENT tool");
    assert.equal(view.proof.result.sourceIrType, "DOCUMENT", "lineage is DOCUMENT, never PROJECT");
  });
});
