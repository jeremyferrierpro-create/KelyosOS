// FOUNDATION-41 unit suite — the FIRST KELYOS VERTICAL SLICE (contract plane).
// Covers mission §14: PROJECT IR (additive, single authority), GOVERNANCE (risk
// classification via the reused classifyRisk), ARTIFACT (single F22 builder),
// RENDERING (deterministic Markdown + XSS-safe HTML), and SECURITY (invalid IR,
// forged tenant/hash, no provider). No mocks, no model, no network, no db.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildProjectIr,
  validateProjectIr,
  validateIr,
  IR_TYPES,
  PROJECT_STATUSES,
  buildArtifact,
} from "../../packages/contracts/dist/index.js";
import { classifyRisk, ToolRegistry } from "../../packages/tools/dist/index.js";
import {
  registerProjectTool,
  renderSpecMarkdown,
  markdownToHtml,
  buildSpecArtifact,
  specFingerprint,
  PROJECT_TOOL_ID,
} from "../../services/api/dist/project-vertical.js";

const baseInput = {
  projectId: "proj-1",
  tenantId: "tenant-A",
  requirement: "Je veux un CRM léger pour suivre les clients.",
  deliverables: ["Cahier des charges"],
};

describe("F41 — PROJECT IR is an additive payload on the single authority", () => {
  it("IR1. PROJECT joins the one IR_TYPES enum (no second root)", () => {
    assert.ok(IR_TYPES.includes("PROJECT"));
    assert.equal(new Set(IR_TYPES).size, IR_TYPES.length);
  });

  it("IR2. buildProjectIr derives a deterministic content hash + content-bound irId", () => {
    const a = buildProjectIr(baseInput);
    const b = buildProjectIr(baseInput);
    assert.equal(a.ok, true);
    assert.equal(b.ok, true);
    assert.equal(a.ir.payload.contentHash, b.ir.payload.contentHash);
    assert.equal(a.ir.irId, b.ir.irId);
    assert.match(a.ir.irId, /^project_[0-9a-f]{16}$/);
    assert.equal(a.ir.irType, "PROJECT");
    assert.equal(a.ir.payload.status, "PROPOSED");
  });

  it("IR3. a built PROJECT IR validates THROUGH the single validateIr (composed, not bypassed)", () => {
    const { ir } = buildProjectIr(baseInput);
    assert.equal(validateIr(ir).ok, true, "root authority must accept the PROJECT payload");
    assert.equal(validateProjectIr(ir).ok, true);
  });

  it("IR4. missing tenant is refused (fail-closed, tenant invariant)", () => {
    const r = buildProjectIr({ ...baseInput, tenantId: "" });
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "PROJECT_TENANT_INVALID"));
  });

  it("IR5. missing requirement (the verbatim source) is refused", () => {
    const r = buildProjectIr({ ...baseInput, requirement: "" });
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "PROJECT_REQUIREMENT_MISSING"));
  });

  it("IR6. an unsupported status is refused (closed lifecycle vocabulary)", () => {
    assert.deepEqual([...PROJECT_STATUSES], ["PROPOSED", "VALIDATION_REQUIRED", "APPROVED", "DENIED", "EXECUTED"]);
    const forged = buildProjectIr(baseInput);
    const tampered = { ...forged.ir, payload: { ...forged.ir.payload, status: "AUTO_APPROVED" } };
    const r = validateProjectIr(tampered);
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "PROJECT_STATUS_UNSUPPORTED"));
  });

  it("IR7. a tampered payload content is caught by the content-hash recompute", () => {
    const { ir } = buildProjectIr(baseInput);
    const tampered = { ...ir, payload: { ...ir.payload, goal: "goal changed after hashing" } };
    const r = validateProjectIr(tampered);
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "PROJECT_HASH_MISMATCH"));
  });

  it("IR8. the irType mismatch guard rejects a non-PROJECT root through validateProjectIr", () => {
    const { ir } = buildProjectIr(baseInput);
    const wrong = { ...ir, irType: "TEXT" };
    const r = validateProjectIr(wrong);
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "PROJECT_TYPE_MISMATCH"));
  });
});

describe("F41 — GOVERNANCE reuses the single risk/approval plane", () => {
  it("GOV1. the project tool is registered on the standard registry (no second plane)", () => {
    const registry = new ToolRegistry();
    registerProjectTool(registry);
    assert.ok(registry.has(PROJECT_TOOL_ID));
    const def = registry.resolve({ tenantId: "tenant-A" }, PROJECT_TOOL_ID).def;
    assert.equal(def.requiresApproval, true, "human validation IS the approval gate");
    assert.equal(def.riskLevel, "SENSITIVE");
    assert.equal(def.deterministic, true);
    assert.equal(def.networkAccess, false);
    assert.equal(def.filesystemAccess, false);
    assert.equal(def.idempotencyPolicy, "required");
  });

  it("GOV2. classifyRisk bands the governed project tool deterministically (SENSITIVE+approval => L3)", () => {
    const registry = new ToolRegistry();
    registerProjectTool(registry);
    const def = registry.resolve({ tenantId: "tenant-A" }, PROJECT_TOOL_ID).def;
    assert.equal(classifyRisk(def), "L3");
  });
});

describe("F41 — ARTIFACT + RENDER use the single F22 authority", () => {
  it("ART1. buildSpecArtifact yields a DOCUMENT artifact sourced from the PROJECT IR", () => {
    const { ir } = buildProjectIr(baseInput);
    const built = buildSpecArtifact(ir);
    assert.equal(built.ok, true);
    const a = built.artifact;
    assert.equal(a.sourceIrType, "PROJECT");
    assert.equal(a.sourceIrId, ir.irId);
    assert.match(a.artifactId, /^artifact_[0-9a-f]{16}$/);
    // the produced artifact re-validates through the ONE artifact authority.
    const v = buildArtifact({ ir, artifactType: "DOCUMENT", payload: a.markdown ? { format: "markdown", markdown: a.markdown } : undefined });
    assert.equal(v.ok, true);
  });

  it("ART2. an invalid PROJECT IR never yields an artifact (fail-closed)", () => {
    const forged = { ...buildProjectIr(baseInput).ir, payload: { ...buildProjectIr(baseInput).ir.payload, goal: "tamper" } };
    const built = buildSpecArtifact(forged);
    assert.equal(built.ok, false);
    assert.ok(built.issues.length > 0);
  });

  it("ART3. Markdown rendering is deterministic (byte-stable, no clock/random)", () => {
    const { ir } = buildProjectIr(baseInput);
    const m1 = renderSpecMarkdown(ir);
    const m2 = renderSpecMarkdown(ir);
    assert.equal(m1, m2);
    assert.ok(m1.includes("# Cahier des charges"));
    assert.ok(m1.includes(baseInput.requirement));
    assert.equal(specFingerprint(ir), specFingerprint(ir));
  });

  it("SEC1. HTML projection escapes injected markup (no raw XSS in served artifact)", () => {
    const evil = { ...baseInput, requirement: "<script>alert(1)</script>", projectId: "proj-xss" };
    const { ir } = buildProjectIr(evil);
    const html = markdownToHtml(renderSpecMarkdown(ir), ir.payload.goal);
    assert.ok(html.startsWith("<!DOCTYPE html>"));
    assert.ok(!html.includes("<script>"), "raw <script> must never reach the HTML");
    assert.ok(html.includes("&lt;script&gt;"), "the requirement is escaped, not dropped");
  });
});
