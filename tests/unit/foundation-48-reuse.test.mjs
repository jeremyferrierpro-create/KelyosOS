// FOUNDATION-48 — REUSE-BOUNDARY / GENERICITY ARCHITECTURE TEST.
//
// This test does NOT add a capability and does NOT build a fake second vertical
// slice (§13). It proves, by source inspection + the contract's own vocabulary,
// that the shared authorities behind the PROJECT slice are PROJECT-INDEPENDENT and
// therefore reusable — and that no authority leaks into the frontend or a second AI
// path. These are the exact properties FOUNDATION-48 must establish to answer the
// central question; none is already covered verbatim by guards 14af (PROJECT single
// authority) or 14z (single renderer consumer) — those prove SINGLENESS, this proves
// GENERICITY.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

import {
  IR_TYPES,
  ARTIFACT_TYPES,
  ARTIFACT_SOURCE_IR_TYPES,
} from "../../packages/contracts/dist/index.js";

const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const importModules = (src) => [...new Set([...src.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))];

describe("F48 — reuse boundaries: the shared authorities are PROJECT-independent", () => {
  it("R1. Artifact F22 does not depend on PROJECT (imports only the F16/F17/F18 authorities)", () => {
    const src = strip(readFileSync("packages/contracts/src/artifact.ts", "utf8"));
    const mods = importModules(src);
    assert.ok(!mods.some((m) => /project/.test(m)), `artifact.ts must not import project.ts (found: ${mods.join(", ")})`);
    for (const m of mods) {
      assert.ok(
        ["./intelligence.js", "./validator.js", "./context.js"].includes(m),
        `artifact.ts may depend only on the generic contract authorities, got ${m}`,
      );
    }
    assert.ok(!/\bProjectIr\b|\bProjectPayload\b|PROJECT_STATUSES/.test(src), "artifact.ts references no PROJECT symbol");
  });

  it("R2. Renderer F23 does not depend on PROJECT (imports only Artifact + generic authorities)", () => {
    const src = strip(readFileSync("packages/contracts/src/renderer.ts", "utf8"));
    const mods = importModules(src);
    assert.ok(!mods.some((m) => /project/.test(m)), `renderer.ts must not import project.ts (found: ${mods.join(", ")})`);
    for (const m of mods) {
      assert.ok(
        ["./artifact.js", "./intelligence.js", "./context.js"].includes(m),
        `renderer.ts may depend only on the Artifact + generic authorities, got ${m}`,
      );
    }
    assert.ok(!/\bProjectIr\b|\bProjectPayload\b|PROJECT_STATUSES/.test(src), "renderer.ts references no PROJECT symbol");
  });

  it("R3. the IR root is a multi-capability authority: PROJECT is ONE additive member (not the owner)", () => {
    for (const t of ["PROJECT", "DOCUMENT", "DESIGN", "GRAPH"]) {
      assert.ok(IR_TYPES.includes(t), `the single IR_TYPES root must include ${t} (PROJECT shares the root with other capabilities)`);
    }
    assert.ok(IR_TYPES.length > 4, "the root already spans many capabilities, proving PROJECT is additive, not the axis of the design");
  });

  it("R4. Artifact F22 already declares non-PROJECT source IR types -> REUSABLE NOW for those families", () => {
    for (const t of ["DOCUMENT", "DESIGN", "GRAPH", "PROJECT"]) {
      assert.ok(ARTIFACT_SOURCE_IR_TYPES.includes(t), `ARTIFACT_SOURCE_IR_TYPES must list ${t}`);
    }
    // PROJECT is one of several legitimate artifact sources, not a special case.
    assert.ok(ARTIFACT_SOURCE_IR_TYPES.length >= 4, "the artifact authority is multi-source");
  });

  it("R5. the Renderer target vocabulary is format-based, not capability-based (no PROJECT target)", () => {
    // `targetType` reuses ARTIFACT_TYPES (one discriminant). It carries output FORMATS,
    // never a source capability -> the same renderer can serve any future IR family.
    assert.ok(!ARTIFACT_TYPES.includes("PROJECT"), "no PROJECT-specific render target exists");
    assert.ok(!ARTIFACT_TYPES.includes("CRM") && !ARTIFACT_TYPES.includes("ERP"), "no business-capability target leaks in");
    for (const f of ["DOCUMENT", "HTML", "JSON"]) {
      assert.ok(ARTIFACT_TYPES.includes(f), `the generic target ${f} exists for reuse`);
    }
  });

  it("R6. the frontend builds NO authority: no contracts import, no artifact/render/proof construction", () => {
    const dir = "services/api/public";
    const files = readdirSync(dir).filter((f) => f.endsWith(".js"));
    assert.ok(files.length > 0, "frontend files exist to inspect");
    // NOTE: the UI defines a LOCAL function named renderArtifact() (a DOM painter);
    // the structural guarantee is that the frontend cannot reach the CONTRACT plane
    // at all, so it can never invoke the real buildArtifact/renderArtifact/validateIr.
    for (const f of files) {
      const src = strip(readFileSync(`${dir}/${f}`, "utf8"));
      assert.ok(!/@kelyos\/contracts/.test(src), `${f}: the frontend must not import the contracts authority plane`);
      assert.ok(!/from\s+"@kelyos\//.test(src), `${f}: the frontend imports no internal authority package`);
    }
    // The proof is READ BACK as a view-model; the UI never forges the ExecutionProof object.
    // STATE-09 consolidated the PROJECT operator view-model into cockpit-view-model.js.
    const op = readFileSync(`${dir}/cockpit-view-model.js`, "utf8");
    assert.match(op, /buildProofViewModel/, "the proof reaches the UI only through a read-back view-model");
  });

  it("R7. the HTTP layer has exactly ONE governed AI frontier (no direct provider/endpoint coupling)", () => {
    const src = strip(readFileSync("services/api/src/server.ts", "utf8"));
    assert.match(src, /runControlledInference/, "the server uses the single governed inference frontier");
    assert.ok(!/\bOllamaProvider\b/.test(src), "the server never imports/constructs a provider directly");
    assert.ok(!/new\s+AIGateway\b/.test(src), "the server never builds a second gateway");
    assert.ok(!/https?:\/\/(localhost|127\.0\.0\.1)/i.test(src), "no hard-coded model endpoint URL in the routes (all AI IO stays behind the governed frontier)");
  });
});
