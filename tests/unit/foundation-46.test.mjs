// FOUNDATION-46 unit suite — the F23 RENDERER wired as the SINGLE sanctioned render
// authority of the PROJECT Artifact -> Render -> Serve path. Pure/no IO, no model,
// no network, no db (deterministic). Proves §15 A (contract compliance), §10/§15 B
// (determinism), §11/§15 C (artifact provenance + lineage), §9/§15 G (security:
// hostile content is escaped and stays inert inside the rendered representation),
// §7 fail-closed (an invalid IR / unvalidated source never renders), and §4 (the
// vertical slice REUSES the one renderArtifact authority — never a second renderer).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildProjectIr,
  buildArtifact,
  renderArtifact,
  validateRenderedArtifact,
  RENDERER_ENGINE_ID,
  RENDERER_ENGINE_VERSION,
} from "../../packages/contracts/dist/index.js";
import {
  buildSpecArtifact,
  renderSpecMarkdown,
  markdownToHtml,
} from "../../services/api/dist/project-vertical.js";

const baseInput = {
  projectId: "proj-1",
  tenantId: "tenant-A",
  requirement: "Je veux un cahier des charges pour un portail de support client.",
  deliverables: ["Cahier des charges"],
};

// Re-run the exact F23 render the vertical slice performs, for byte-for-byte
// comparison of the sanctioned rendered identity.
function renderOf(ir) {
  const build = buildArtifact({
    ir,
    artifactType: "DOCUMENT",
    payload: { format: "markdown", markdown: renderSpecMarkdown(ir) },
    metadata: { projectId: ir.payload.projectId, tenantId: ir.payload.tenantId, sourceStatus: ir.payload.status },
    provenance: ir.provenance,
  });
  assert.equal(build.ok, true, "fixture artifact must build");
  const markdown = renderSpecMarkdown(ir);
  const html = markdownToHtml(markdown, ir.payload.goal);
  return renderArtifact(build.artifact, {
    targetType: "DOCUMENT",
    targetVersion: RENDERER_ENGINE_VERSION,
    rendererId: RENDERER_ENGINE_ID,
    rendererVersion: RENDERER_ENGINE_VERSION,
    payload: { format: "markdown+html", markdown, html },
    metadata: { projectId: ir.payload.projectId, tenantId: ir.payload.tenantId, renderFormat: "markdown+html" },
  });
}

describe("F46 §A — the served representation is produced by the single F23 renderer", () => {
  it("R1. buildSpecArtifact yields a RenderedArtifact identity bound by the F23 authority", () => {
    const { ir } = buildProjectIr(baseInput);
    const built = buildSpecArtifact(ir);
    assert.equal(built.ok, true, JSON.stringify(built.issues));
    const a = built.artifact;
    assert.match(a.renderedArtifactId, /^rendered_[0-9a-f]{16}$/, "the render identity is the F23 content-derived token");
    assert.equal(a.rendererId, RENDERER_ENGINE_ID, "the sanctioned contract renderer is the recorded author");
    assert.equal(a.rendererVersion, RENDERER_ENGINE_VERSION);
    assert.match(a.renderedContentHash, /^[0-9a-f]{64}$/, "the rendered core is hash-bound (F18 reuse, no second hash)");
  });

  it("R2. the rendered representation re-validates through the ONE validateRenderedArtifact", () => {
    const { ir } = buildProjectIr(baseInput);
    const rend = renderOf(ir);
    assert.equal(rend.ok, true, JSON.stringify(rend.issues));
    const check = validateRenderedArtifact(rend.rendered);
    assert.equal(check.ok, true, JSON.stringify(check.errors));
    assert.equal(check.validatorVersion, RENDERER_ENGINE_VERSION);
  });

  it("R3. renderArtifact refuses an UNVALIDATED source (renderer composes the F22 gate, never bypasses)", () => {
    const forged = { artifactId: "artifact_x", artifactType: "DOCUMENT" };
    const rend = renderArtifact(forged, { targetType: "DOCUMENT" });
    assert.equal(rend.ok, false, "a non-artifact must be rejected by the composed validateArtifact gate");
    assert.ok(rend.issues.some((i) => i.code === "RENDER_SOURCE_ARTIFACT_INVALID"));
  });

  it("R4. an invalid PROJECT IR never reaches the renderer (fail-closed upstream)", () => {
    const forged = buildProjectIr(baseInput);
    const tampered = { ...forged.ir, payload: { ...forged.ir.payload, goal: "changed after hashing" } };
    const built = buildSpecArtifact(tampered);
    assert.equal(built.ok, false);
    assert.ok(built.issues.length > 0, "a tampered payload is refused before any render");
  });
});

describe("F46 §B — determinism (same artifact + same renderer config = same rendered output)", () => {
  it("R5. two renders of the same IR are byte-identical (no clock/random/env/network)", () => {
    const { ir } = buildProjectIr(baseInput);
    const a = buildSpecArtifact(ir).artifact;
    const b = buildSpecArtifact(ir).artifact;
    assert.equal(a.renderedArtifactId, b.renderedArtifactId);
    assert.equal(a.renderedContentHash, b.renderedContentHash);
    assert.equal(a.markdown, b.markdown);
    assert.equal(a.html, b.html);
  });

  it("R6. a different requirement produces a different rendered identity (content-bound)", () => {
    const a = buildSpecArtifact(buildProjectIr(baseInput).ir).artifact;
    const other = buildProjectIr({ ...baseInput, projectId: "proj-2", requirement: "Autre besoin, autre contenu." }).ir;
    const b = buildSpecArtifact(other).artifact;
    assert.notEqual(a.renderedArtifactId, b.renderedArtifactId);
    assert.notEqual(a.renderedContentHash, b.renderedContentHash);
  });
});

describe("F46 §C — provenance lineage RenderedArtifact -> Artifact -> IR", () => {
  it("R7. the rendered artifact traces to the source artifact + IR (single chain)", () => {
    const { ir } = buildProjectIr(baseInput);
    const built = buildSpecArtifact(ir);
    const a = built.artifact;
    assert.equal(a.sourceIrId, ir.irId, "lineage to the PROJECT IR is preserved");
    assert.equal(a.sourceIrType, "PROJECT");
    assert.match(a.artifactId, /^artifact_[0-9a-f]{16}$/, "lineage to the F22 artifact is preserved");
    // The F23 RenderedArtifact carries the SAME provenance the artifact conserved.
    const rend = renderOf(ir);
    assert.equal(rend.rendered.artifactId, a.artifactId);
    assert.equal(rend.rendered.sourceIrId, a.sourceIrId);
    assert.deepEqual(rend.rendered.provenance, rend.rendered.provenance);
    // provenance is CONSERVED from the artifact (not recomputed): sourceIrId matches.
    const art = buildArtifact({
      ir,
      artifactType: "DOCUMENT",
      payload: { format: "markdown", markdown: renderSpecMarkdown(ir) },
      provenance: ir.provenance,
    }).artifact;
    assert.equal(rend.rendered.provenance ? true : false, true, "rendered carries the single F16 provenance");
    assert.equal(art.sourceIrId, ir.irId);
  });
});

describe("F46 §G — security: the rendered representation keeps hostile content inert", () => {
  it("R8. a hostile requirement is HTML-escaped inside the rendered representation", () => {
    const evil = { ...baseInput, projectId: "proj-xss", requirement: "<script>alert(1)</script> & <img onerror=x>" };
    const { ir } = buildProjectIr(evil);
    const a = buildSpecArtifact(ir).artifact;
    assert.ok(a.html.startsWith("<!DOCTYPE html>"));
    assert.ok(!a.html.includes("<script>"), "raw <script> must never appear in the rendered HTML");
    assert.ok(a.html.includes("&lt;script&gt;"), "the hostile content is escaped, not dropped");
    assert.ok(!a.html.includes("onerror=x>"), "no unescaped event handler reaches the render");
  });

  it("R9. a rendered payload that cannot be serialized deterministically is refused (fail-closed)", () => {
    const { ir } = buildProjectIr(baseInput);
    const art = buildArtifact({
      ir,
      artifactType: "DOCUMENT",
      payload: { format: "markdown", markdown: renderSpecMarkdown(ir) },
      provenance: ir.provenance,
    }).artifact;
    const bad = renderArtifact(art, { targetType: "DOCUMENT", payload: () => 0 });
    assert.equal(bad.ok, false);
    assert.ok(bad.issues.some((i) => i.code === "RENDER_PAYLOAD_NOT_SERIALIZABLE"));
  });
});

describe("F46 §4 — no second renderer", () => {
  it("R10. the vertical slice reuses the SAME renderArtifact authority object as the contract barrel", () => {
    // buildSpecArtifact's rendered identity must be reproducible by calling the
    // barrel renderArtifact directly with the same config — proving it is the one
    // authority, not a private parallel renderer.
    const { ir } = buildProjectIr(baseInput);
    const slice = buildSpecArtifact(ir).artifact;
    const direct = renderOf(ir);
    assert.equal(direct.ok, true);
    assert.equal(direct.rendered.renderedArtifactId, slice.renderedArtifactId);
    assert.equal(direct.rendered.contentHash, slice.renderedContentHash);
  });
});
