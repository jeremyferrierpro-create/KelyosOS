// FOUNDATION-51 — GENERIC GOVERNED VERTICAL EXECUTION SPINE (consolidation proof).
//
// This is NOT a new capability. It proves that, after FOUNDATION-50 gave the
// vertical plane a SECOND real consumer (DOCUMENT), the previously-duplicated
// ExecutionProof derivation (byte-identical `proofFrom` in PROJECT + DOCUMENT) is
// now consolidated into ONE generic door (execution-spine.ts :: deriveExecutionProof)
// with ZERO duplicated authority, ZERO capability leakage and ZERO behavioural
// regression. Both governed verticals are driven end-to-end over the REAL HTTP
// backend (memory store) and their proofs are shown to come from the SAME door.
//
// Deterministic: NO LLM on either path. Forbidden-in-test (none appear): page.route(),
// fake*/mock*/stub*, synthetic success, setTimeout, waitForTimeout.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { startService } from "../../services/api/dist/server.js";
import { RENDERER_ENGINE_ID } from "../../packages/contracts/dist/index.js";
import { deriveExecutionProof } from "../../services/api/dist/execution-spine.js";
import { PROJECT_TOOL_ID } from "../../services/api/dist/project-vertical.js";
import { DOCUMENT_TOOL_ID } from "../../services/api/dist/document-vertical.js";
import { buildPdf } from "../fixtures/f19-fixtures.mjs";

let svc;
const base = () => `http://127.0.0.1:${svc.port}`;
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

async function jpost(path, payload) {
  const res = await fetch(base() + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  return { status: res.status, body: await res.json() };
}
async function jget(path) {
  const res = await fetch(base() + path);
  return { status: res.status, body: await res.json() };
}
async function rawget(path) {
  const res = await fetch(base() + path);
  return { status: res.status, ct: res.headers.get("content-type") ?? "", text: await res.text() };
}
const pdfBase64 = (pages, info) => buildPdf({ pages, info }).toString("base64");

async function approveProject(tenant, trace, actor, requirement) {
  const c = await jpost("/api/projects", { tenantId: tenant, traceId: trace, actorId: actor, requirement });
  const id = c.body.view.projectId;
  const a = await jpost(`/api/projects/${id}/validate`, { tenantId: tenant, traceId: trace, actorId: actor, decision: "APPROVED" });
  return { id, created: c.body.view, view: a.body.view };
}
async function approveDocument(tenant, trace, actor, pages, info) {
  const c = await jpost("/api/documents", { tenantId: tenant, traceId: trace, actorId: actor, pdfBase64: pdfBase64(pages, info) });
  const id = c.body.view.documentId;
  const a = await jpost(`/api/documents/${id}/validate`, { tenantId: tenant, traceId: trace, actorId: actor, decision: "APPROVED" });
  return { id, created: c.body.view, view: a.body.view };
}

// The canonical ExecutionProof field set (contracts/index.ts). A proof produced by
// the ONE shared door always carries exactly these keys, for ANY capability.
const CANON_PROOF_KEYS = [
  "createdAt", "eventSeq", "eventTypes", "executionId", "finalized", "finishedAt",
  "idempotencyKey", "result", "runId", "startedAt", "status", "tenantId", "toolId", "traceId",
].sort();

describe("F51 — generic governed vertical execution spine (single proof authority)", () => {
  before(async () => { svc = await startService(0); });
  after(() => { svc.server.close(); });

  it("G1. shared proof authority: BOTH vertical slices derive proofs through the ONE door (live store read-back === HTTP view)", async () => {
    const store = svc.data.store;

    // PROJECT: approve, then read the proof via HTTP and via the shared door.
    const p = await approveProject("tenant-A", "f51-g1-proj", "u1", "Consolider la colonne vertébrale d'exécution");
    const ctxP = { tenantId: "tenant-A", traceId: "f51-g1-proj", actorId: "u1" };
    const directP = await deriveExecutionProof(store, ctxP, p.view.executionRunId, null);
    assert.ok(directP, "the door reads the executed run back from the persisted store");
    for (const f of ["runId", "status", "toolId", "finalized", "tenantId", "traceId"]) {
      assert.equal(directP[f], p.view.proof[f], `PROJECT door === vertical view.proof.${f}`);
    }
    assert.deepEqual(directP.eventSeq, p.view.proof.eventSeq, "PROJECT door === vertical view.proof.eventSeq");
    assert.deepEqual(directP.eventTypes, p.view.proof.eventTypes, "PROJECT door === vertical view.proof.eventTypes");

    // DOCUMENT: same door, same lineage semantics.
    const d = await approveDocument("tenant-A", "f51-g1-doc", "u1", [{ blocks: [["La colonne vertébrale partagée"]] }]);
    const ctxD = { tenantId: "tenant-A", traceId: "f51-g1-doc", actorId: "u1" };
    const directD = await deriveExecutionProof(store, ctxD, d.view.executionRunId, null);
    assert.ok(directD, "the door reads the executed DOCUMENT run back");
    for (const f of ["runId", "status", "toolId", "finalized", "tenantId", "traceId"]) {
      assert.equal(directD[f], d.view.proof[f], `DOCUMENT door === vertical view.proof.${f}`);
    }
    assert.deepEqual(directD.eventTypes, d.view.proof.eventTypes, "DOCUMENT door === vertical view.proof.eventTypes");

    // Both proofs have the SAME canonical shape -> the same authority produced them.
    assert.deepEqual(Object.keys(p.view.proof).sort(), CANON_PROOF_KEYS, "PROJECT proof is the canonical ExecutionProof shape");
    assert.deepEqual(Object.keys(d.view.proof).sort(), CANON_PROOF_KEYS, "DOCUMENT proof is the SAME canonical ExecutionProof shape");

    // Static proof of the single door: both verticals import + call it; neither keeps a private copy.
    for (const f of ["services/api/src/project-vertical.ts", "services/api/src/document-vertical.ts"]) {
      const src = strip(readFileSync(f, "utf8"));
      assert.match(src, /import\s*\{\s*deriveExecutionProof\s*\}\s*from\s*"\.\/execution-spine\.js"/, `${f} imports the shared door`);
      assert.match(src, /deriveExecutionProof\s*\(/, `${f} calls the shared door`);
      assert.ok(!/function\s+proofFrom\b/.test(src), `${f} keeps no private proofFrom (duplication removed)`);
    }
  });

  it("G2. PROJECT regression: the full PROJECT slice still runs end-to-end (approve -> artifact -> served render -> proof)", async () => {
    const { id, view } = await approveProject("tenant-A", "f51-g2", "u1", "Un projet de regression complet");
    assert.equal(view.validationState, "EXECUTED", "PROJECT still materializes");
    assert.ok(view.artifact && view.artifact.artifactId.startsWith("artifact_"), "PROJECT artifact F22 produced");
    assert.equal(view.proof.runId, view.executionRunId, "proof.runId === executionRunId");
    assert.equal(view.proof.toolId, PROJECT_TOOL_ID, "PROJECT proof binds the PROJECT tool");
    const served = await rawget(`/api/projects/${id}/artifact?tenantId=tenant-A&format=markdown`);
    assert.equal(served.status, 200, "PROJECT served render still works");
    assert.ok(served.ct.includes("text/markdown"), "markdown MIME preserved");
    const reload = await jget(`/api/projects/${id}?tenantId=tenant-A`);
    assert.equal(reload.body.view.validationState, "EXECUTED", "reload reconstructs terminal state");
  });

  it("G3. DOCUMENT regression: the full DOCUMENT slice still runs end-to-end (approve -> artifact -> served render -> proof)", async () => {
    const { id, view } = await approveDocument("tenant-A", "f51-g3", "u1", [{ blocks: [["Regression DOCUMENT complete"]] }]);
    assert.equal(view.validationState, "EXECUTED", "DOCUMENT still materializes");
    assert.ok(view.artifact && view.artifact.artifactId.startsWith("artifact_"), "DOCUMENT artifact F22 produced");
    assert.equal(view.proof.runId, view.executionRunId, "proof.runId === executionRunId");
    assert.equal(view.proof.toolId, DOCUMENT_TOOL_ID, "DOCUMENT proof binds the DOCUMENT tool");
    const served = await rawget(`/api/documents/${id}/artifact?tenantId=tenant-A&format=markdown`);
    assert.equal(served.status, 200, "DOCUMENT served render still works");
    assert.ok(served.text.includes("Regression DOCUMENT complete"), "extracted text still served through the render");
  });

  it("G4. lineage equivalence: both slices produce a consistent rendered lineage via the shared door", async () => {
    const p = await approveProject("tenant-A", "f51-g4-proj", "u1", "Lineage equivalence project");
    const d = await approveDocument("tenant-A", "f51-g4-doc", "u1", [{ blocks: [["Lineage equivalence document"]] }]);
    for (const [label, view, toolId] of [["PROJECT", p.view, PROJECT_TOOL_ID], ["DOCUMENT", d.view, DOCUMENT_TOOL_ID]]) {
      assert.equal(view.proof.toolId, toolId, `${label}: proof binds its own tool`);
      assert.equal(view.proof.runId, view.executionRunId, `${label}: proof references the execution run`);
      assert.ok(String(view.proof.result.renderedArtifactId).startsWith("rendered_"), `${label}: rendered lineage present`);
      assert.ok(String(view.proof.result.artifactId).startsWith("artifact_"), `${label}: artifact lineage present`);
      assert.equal(view.proof.result.rendererId, RENDERER_ENGINE_ID, `${label}: single F23 renderer id conserved`);
      assert.ok(Array.isArray(view.proof.eventTypes) && view.proof.eventTypes.includes("run.started"), `${label}: event lineage carried`);
    }
    // Same canonical shape for both -> the shared door loses no lineage detail (§9).
    assert.deepEqual(Object.keys(p.view.proof).sort(), Object.keys(d.view.proof).sort(), "both proofs share the identical canonical shape");
  });

  it("G5. rejection preserved: DENIED on BOTH slices yields no artifact, no proof and no serving (fail-closed)", async () => {
    // PROJECT deny.
    const pc = await jpost("/api/projects", { tenantId: "tenant-A", traceId: "f51-g5-proj", actorId: "u1", requirement: "Refuser ce projet" });
    const pid = pc.body.view.projectId;
    const pd = await jpost(`/api/projects/${pid}/validate`, { tenantId: "tenant-A", traceId: "f51-g5-proj", actorId: "u1", decision: "DENIED" });
    assert.equal(pd.body.view.validationState, "DENIED");
    assert.equal(pd.body.view.artifact, null, "rejected PROJECT has no artifact");
    assert.equal(pd.body.view.proof, null, "rejected PROJECT has no proof");
    const pServe = await rawget(`/api/projects/${pid}/artifact?tenantId=tenant-A&format=markdown`);
    assert.equal(pServe.status, 409, "rejected PROJECT serves no render");

    // DOCUMENT deny.
    const dc = await jpost("/api/documents", { tenantId: "tenant-A", traceId: "f51-g5-doc", actorId: "u1", pdfBase64: pdfBase64([{ blocks: [["Refuser ce document"]] }]) });
    const did = dc.body.view.documentId;
    const dd = await jpost(`/api/documents/${did}/validate`, { tenantId: "tenant-A", traceId: "f51-g5-doc", actorId: "u1", decision: "DENIED" });
    assert.equal(dd.body.view.validationState, "DENIED");
    assert.equal(dd.body.view.artifact, null, "rejected DOCUMENT has no artifact");
    assert.equal(dd.body.view.proof, null, "rejected DOCUMENT has no proof");
    const dServe = await rawget(`/api/documents/${did}/artifact?tenantId=tenant-A&format=markdown`);
    assert.equal(dServe.status, 409, "rejected DOCUMENT serves no render");
  });

  it("G6. capability isolation: the generic spine core references NO PROJECT/DOCUMENT/CRM/ERP concept", async () => {
    const spine = strip(readFileSync("services/api/src/execution-spine.ts", "utf8"));
    assert.ok(!/\bPROJECT\b|\bDOCUMENT\b|\bCRM\b|\bERP\b/.test(spine), "spine core names no capability");
    assert.ok(!/project\.materialize|document\.materialize/.test(spine), "spine core names no concrete tool id");
    const imports = [...new Set([...spine.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))].sort();
    assert.deepEqual(imports, ["@kelyos/contracts", "@kelyos/data"], "spine depends only on generic contracts + data (zero new dependency)");
  });

  it("G7. no authority duplication: exactly one derivation door and no parallel executor/governor/store/renderer/server introduced", async () => {
    // exactly one definition of the shared door in the API source tree.
    const { readdirSync } = await import("node:fs");
    const dir = "services/api/src";
    const defs = readdirSync(dir)
      .filter((f) => f.endsWith(".ts"))
      .filter((f) => /export\s+(?:async\s+)?function\s+deriveExecutionProof\b/.test(strip(readFileSync(`${dir}/${f}`, "utf8"))));
    assert.deepEqual(defs, ["execution-spine.ts"], `exactly one derivation door (found: ${defs.join(", ")})`);

    // the single server authority set is still exactly one of each (no second authority).
    const server = strip(readFileSync("services/api/src/server.ts", "utf8"));
    assert.ok((server.match(/new\s+ToolRegistry\(/g) || []).length === 1, "one ToolRegistry");
    assert.ok((server.match(/new\s+ToolPlaneOperator\(/g) || []).length === 1, "one ToolPlaneOperator");
    assert.ok((server.match(/new\s+ToolExecutor\(/g) || []).length === 1, "one ToolExecutor");
    assert.ok((server.match(/createServer\s*\(/g) || []).length === 1, "one HTTP server");

    // the spine constructs no parallel authority and reuses the single datastore read surface.
    const spine = strip(readFileSync("services/api/src/execution-spine.ts", "utf8"));
    assert.ok(!/new\s+(DataStore|RunRegistry|EventStore|ApprovalStore|ToolRegistry|ToolExecutor|ToolPlaneOperator|ResourceGovernor)\b/.test(spine), "spine constructs no parallel authority");
    assert.match(spine, /\.getRun\s*\(/, "spine reads through the single DataStorePort getRun");
  });
});
