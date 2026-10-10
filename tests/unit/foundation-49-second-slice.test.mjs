// FOUNDATION-49 — SECOND-SLICE READINESS / GENERICITY PROOF TEST.
//
// This test does NOT add a capability, does NOT build a fake second slice, and
// does NOT invent state (§3/§6). It proves, by (a) DRIVING the real shared
// authorities with an ALREADY-SHIPPED non-PROJECT capability (DOCUMENT, F19) and
// (b) structural source inspection of the generic runtime plane, that the KelyOS
// foundation can host a SECOND governed vertical capability WITHOUT a new
// authority, without duplicating the mechanism, and without PROJECT concepts
// leaking into the generic contracts/runtime.
//
// Guards 14af/14z prove PROJECT SINGLENESS; FOUNDATION-48 R1-R7 prove artifact/
// renderer/proof are PROJECT-INDEPENDENT. This test goes one step further: it
// actually EXERCISES the generic chain with a different capability and asserts
// the generic runtime plane carries no PROJECT symbol at all.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

import {
  IR_TYPES,
  ARTIFACT_TYPES,
  ARTIFACT_SOURCE_IR_TYPES,
  validateIr,
  validateDocumentIr,
  buildArtifact,
  renderArtifact,
  validateRenderedArtifact,
} from "../../packages/contracts/dist/index.js";

const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const importModules = (src) => [...new Set([...src.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))];
const srcFile = (p) => strip(readFileSync(p, "utf8"));

// A minimal, VALID, deterministic DocumentIR (F19 concrete payload). It carries
// no PROJECT concept; it is a real second capability that already ships.
function makeDocumentIr() {
  return {
    irId: "ir_doc_f49_1",
    irVersion: "1",
    irType: "DOCUMENT",
    sourceIds: ["src_f49_1"],
    provider: "kelyos-core",
    model: "pdf-text-extract-v1",
    modelVersion: "1",
    createdAt: "2026-01-01T00:00:00Z",
    validationStatus: "VALIDATED",
    confidence: null,
    payload: {
      sourceFormat: "PDF",
      sourceHash: "ab".repeat(32), // 64 hex chars, fixed => deterministic
      sourceSizeBytes: 12,
      pageCount: 1,
      pages: [
        {
          pageNumber: 1,
          blocks: [{ blockIndex: 0, elements: [{ kind: "TEXT", text: "hello f49", elementIndex: 0 }] }],
        },
      ],
      metadata: { title: "F49 demo document" },
      extractionWarnings: [],
    },
  };
}

describe("F49 — a second capability (DOCUMENT) fits the generic authorities with no new authority", () => {
  it("S1. the single validateIr accepts the non-PROJECT DOCUMENT root (no per-capability root validator)", () => {
    const doc = makeDocumentIr();
    const root = validateIr(doc);
    assert.equal(root.ok, true, `validateIr must accept a valid DOCUMENT root: ${root.errors.join("; ")}`);
    // DOCUMENT is one additive irType of the SAME root that carries PROJECT.
    assert.ok(IR_TYPES.includes("DOCUMENT") && IR_TYPES.includes("PROJECT"));
    assert.notEqual(doc.irType, "PROJECT", "this walkthrough is deliberately PROJECT-free");
  });

  it("S2. the DOCUMENT specialized validator COMPOSES validateIr (a layer, never a parallel authority)", () => {
    const doc = makeDocumentIr();
    const res = validateDocumentIr(doc);
    assert.equal(res.ok, true, `validateDocumentIr should pass: ${res.errors.join("; ")}`);
    // The document layer delegates to the F17 foundation (compose), never re-declares the root.
    const dsrc = srcFile("packages/contracts/src/document.ts");
    assert.match(dsrc, /from\s+"\.\/validator\.js"/, "document.ts composes the single validator authority");
    assert.match(dsrc, /validateIr\(/, "document.ts calls validateIr (never a second root validator)");
    assert.ok(!importModules(dsrc).some((m) => /project/.test(m)), "document.ts imports no PROJECT module");
  });

  it("S3. buildArtifact -> renderArtifact serves the non-PROJECT capability and conserves sourceIrType=DOCUMENT", () => {
    const doc = makeDocumentIr();
    const built = buildArtifact({ artifactType: "JSON", ir: doc });
    assert.equal(built.ok, true, `buildArtifact(DOCUMENT) failed: ${built.issues.map((i) => i.code).join(",")}`);
    assert.equal(built.artifact.sourceIrType, "DOCUMENT", "the generic artifact reads sourceIrType straight from the IR");
    assert.notEqual(built.artifact.sourceIrType, "PROJECT");
    assert.match(built.artifact.artifactId, /^artifact_[0-9a-f]{16}$/);

    const rendered = renderArtifact(built.artifact);
    assert.equal(rendered.ok, true, `renderArtifact failed: ${rendered.issues.map((i) => i.code).join(",")}`);
    assert.equal(rendered.rendered.sourceIrType, "DOCUMENT", "the renderer conserves the non-PROJECT source type");
    assert.match(rendered.rendered.renderedArtifactId, /^rendered_[0-9a-f]{16}$/);
    const rv = validateRenderedArtifact(rendered.rendered);
    assert.equal(rv.ok, true, "the RenderedArtifact validates against the generic contract");

    // Determinism: the SAME inputs through the SAME authorities yield the SAME ids.
    const again = renderArtifact(buildArtifact({ artifactType: "JSON", ir: makeDocumentIr() }).artifact);
    assert.equal(again.rendered.renderedArtifactId, rendered.rendered.renderedArtifactId, "content-bound ids are deterministic");
  });

  it("S4. the generic ARTIFACT authority already declares DOCUMENT/DESIGN/GRAPH as source types (multi-capability today)", () => {
    for (const t of ["DOCUMENT", "DESIGN", "GRAPH", "PROJECT"]) {
      assert.ok(ARTIFACT_SOURCE_IR_TYPES.includes(t), `artifact authority must already accept ${t} as a source`);
    }
    // So DOCUMENT needs NO contract extension to become an artifact source.
    assert.ok(ARTIFACT_SOURCE_IR_TYPES.filter((t) => t !== "PROJECT").length >= 3, "three non-PROJECT sources already exist");
    // The renderer target vocabulary is format-based, never a PROJECT/CRM/ERP target.
    assert.ok(!ARTIFACT_TYPES.includes("PROJECT") && !ARTIFACT_TYPES.includes("CRM") && !ARTIFACT_TYPES.includes("ERP"));
  });

  it("S5. the generic RUNTIME plane (core/data/governor/runtime/security/tools) carries ZERO PROJECT symbol", () => {
    // Word-boundary scan: "projection"/"project-level" prose must NOT count as a
    // PROJECT coupling — only real capability symbols (PROJECT, ProjectIr,
    // ProjectPayload, PROJECT_TOOL_ID, project-vertical, PROJECT_STATUSES).
    const PAT = /\bPROJECT\b|ProjectIr|ProjectPayload|PROJECT_TOOL_ID|project-vertical|PROJECT_STATUSES|normalizeSpec|renderSpecMarkdown/;
    const dirs = ["core", "data", "governor", "runtime", "security", "tools"];
    for (const d of dirs) {
      const src = `packages/${d}/src`;
      let files = [];
      try {
        files = readdirSync(src).filter((f) => f.endsWith(".ts"));
      } catch {
        files = [];
      }
      for (const f of files) {
        const body = srcFile(`${src}/${f}`);
        assert.ok(!PAT.test(body), `packages/${d}/src/${f} must be PROJECT-free (found a PROJECT symbol)`);
      }
    }
  });

  it("S6. tool execution is registration-based, so a 2nd capability only adds a register() call", () => {
    const reg = srcFile("packages/tools/src/registry.ts");
    assert.match(reg, /register\(\s*def:\s*ToolDefinition/, "the registry is generic: register(def, handler)");
    assert.match(reg, /resolve\(/, "tools resolve by tenant+toolId, not by a hardcoded capability");
    const exec = srcFile("packages/tools/src/executor.ts");
    assert.ok(!/\bPROJECT\b|project-vertical|PROJECT_TOOL_ID/.test(exec), "the executor never references a specific capability");
    const types = srcFile("packages/tools/src/types.ts");
    assert.match(types, /classifyRisk/, "risk classification is generic over ToolDefinition");
  });

  it("S7. ExecutionProof + DataStorePort are the generic authorities; proof derivation composes them (no PROJECT type)", () => {
    const idx = srcFile("packages/contracts/src/index.ts");
    const block = idx.slice(idx.indexOf("interface ExecutionProof"), idx.indexOf("interface ExecutionProof") + 900);
    assert.match(block, /runId/, "the proof is run-bound");
    assert.match(block, /result\?:\s*unknown/, "proof.result is capability-agnostic (unknown), not a Project type");
    assert.ok(!/ProjectIr|ProjectPayload|PROJECT_STATUSES/.test(block), "ExecutionProof carries no PROJECT type");
    // The proof derivation composes the generic authorities through a capability-
    // agnostic mapping that reads only generic run/event fields. FOUNDATION-51
    // consolidated that mapping out of the PROJECT slice into the SINGLE generic
    // derivation door (execution-spine.ts :: deriveExecutionProof) once a second real
    // consumer existed; the invariant (generic port, no PROJECT/DOCUMENT type) is
    // unchanged, only its home is now shared.
    const spine = srcFile("services/api/src/execution-spine.ts");
    assert.match(spine, /deriveExecutionProof/, "the single generic derivation door exists");
    assert.match(spine, /\.getRun\(/, "proof derivation reads the generic DataStorePort");
    assert.match(spine, /\.listEvents\(/, "proof derivation reads generic events");
    assert.ok(!/ProjectIr|ProjectPayload|renderSpecMarkdown|\bPROJECT\b|\bDOCUMENT\b/.test(spine), "the derivation mapping is capability-agnostic glue");
    // The PROJECT slice now consumes that shared door and keeps no private proof copy.
    const pv = srcFile("services/api/src/project-vertical.ts");
    assert.match(pv, /deriveExecutionProof\s*\(/, "the PROJECT slice derives its proof through the shared generic door");
    assert.ok(!/function proofFrom\b/.test(pv), "the PROJECT slice keeps no private proofFrom (single authority)");
  });

  it("S8. PROJECT-specific surface stays inside an identifiable boundary (the generic contracts import no project)", () => {
    for (const f of ["artifact.ts", "renderer.ts", "intelligence.ts", "validator.ts", "document.ts", "design.ts", "graph.ts"]) {
      const mods = importModules(srcFile(`packages/contracts/src/${f}`));
      assert.ok(!mods.some((m) => /project/.test(m)), `generic contract ${f} must not import project.ts`);
    }
    // The PROJECT payload + slice are the only PROJECT-named authority files.
    assert.ok(readFileSync("packages/contracts/src/project.ts", "utf8").includes("ProjectPayload"));
    assert.ok(readFileSync("services/api/src/project-vertical.ts", "utf8").includes("PROJECT_TOOL_ID"));
  });
});
