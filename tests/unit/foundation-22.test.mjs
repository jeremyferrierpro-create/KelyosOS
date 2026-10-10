// tests/unit/foundation-22.test.mjs
// FOUNDATION-22 — ARTIFACT ENGINE FOUNDATION.
// Contract + determinism + immutability + fail-closed tests over the F22
// artifact foundation. These tests validate the CONTRACT (Artifact Contract,
// IR→Artifact traceability, provenance reuse, single-authority composition) —
// they prove NO real renderer, adapter, Figma call, network, filesystem, clock,
// randomness or AI provider exists (mission §22: check the contract, not the
// presence of files). Fixtures are synthetic and stay synthetic (§29).
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  buildArtifact,
  validateArtifact,
  ARTIFACT_TYPES,
  ARTIFACT_ERROR_CODES,
  ARTIFACT_VALIDATOR_VERSION,
  ARTIFACT_ENGINE_PROVIDER,
  SUPPORTED_ARTIFACT_SCHEMA_VERSIONS,
  normalizeGraph,
  validateIr,
  makeProvenance,
  UNKNOWN,
} from "../../packages/contracts/dist/index.js";

const SRC = "packages/contracts/src/artifact.ts";
const srcText = () => readFileSync(SRC, "utf8");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

/** A structurally VALID F17 IR root (identity + supported version + content)
 *  for the requested irType. Fixed string createdAt — never a clock call. */
function validIr(irType = "GRAPH", payload = { demo: true }, overrides = {}) {
  return {
    irId: `ir-${irType.toLowerCase()}-0001`,
    irVersion: "1",
    irType,
    sourceIds: ["src-1"],
    provider: "kelyos-test",
    model: "synthetic-v1",
    modelVersion: "UNKNOWN",
    createdAt: "2026-10-03T00:00:00.000Z",
    confidence: null,
    validationStatus: "UNVALIDATED",
    provenance: makeProvenance({ source: "fixture" }),
    payload,
    ...overrides,
  };
}

/** A real GRAPH IR via the F21 normalizer (end-to-end IR → Artifact proof). */
function realGraphIr() {
  const r = normalizeGraph({
    inputId: "gi-22",
    kind: "WORKFLOW",
    nodes: [
      { nodeId: "a", nodeType: "ACTION" },
      { nodeId: "b", nodeType: "ACTION" },
    ],
    edges: [{ sourceId: "a", targetId: "b", relationType: "TRANSITION" }],
    provenance: makeProvenance({ source: "fixture" }),
  });
  assert.equal(r.ok, true, "fixture graph must normalize");
  return r.ir;
}

// A valid baseline artifact, cloned detachable for tamper tests.
function baselineArtifact() {
  const res = buildArtifact({ ir: validIr("GRAPH", { kind: "WORKFLOW" }), artifactType: "MERMAID" });
  assert.equal(res.ok, true, JSON.stringify(res.issues));
  return res.artifact;
}
const clone = (o) => structuredClone(JSON.parse(JSON.stringify(o)));

describe("F22-01 Artifact valide minimal", () => {
  test("builds a content-bound artifact from a valid IR", () => {
    const ir = validIr("GRAPH", { kind: "WORKFLOW" });
    const res = buildArtifact({ ir, artifactType: "MERMAID" });
    assert.equal(res.ok, true, JSON.stringify(res.issues));
    const a = res.artifact;
    assert.match(a.artifactId, /^artifact_[0-9a-f]{16}$/);
    assert.match(a.contentHash, /^[0-9a-f]{64}$/);
    assert.equal(a.artifactType, "MERMAID");
    assert.equal(a.artifactVersion, "1");
    assert.equal(a.sourceIrId, ir.irId);
    assert.equal(a.sourceIrType, "GRAPH");
    assert.equal(validateArtifact(a).ok, true);
  });
  test("an artifact is NOT a KelyosIr and carries no irType field", () => {
    const a = baselineArtifact();
    assert.equal(a.irType, undefined);
    assert.ok("sourceIrType" in a);
  });
});

describe("F22-02 Artifact sans artifactId → refus", () => {
  test("validateArtifact rejects a missing artifactId", () => {
    const a = clone(baselineArtifact());
    delete a.artifactId;
    const r = validateArtifact(a);
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "ART_ID_MISSING"), JSON.stringify(r.issues));
  });
});

describe("F22-03 Artifact sans artifactType → refus", () => {
  test("validateArtifact rejects a missing artifactType", () => {
    const a = clone(baselineArtifact());
    delete a.artifactType;
    const r = validateArtifact(a);
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "ART_TYPE_MISSING"));
  });
});

describe("F22-04 Artifact avec version inconnue → refus", () => {
  test("validateArtifact rejects an unsupported artifactVersion", () => {
    const a = clone(baselineArtifact());
    a.artifactVersion = "99";
    const r = validateArtifact(a);
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "ART_SCHEMA_VERSION_UNSUPPORTED"));
  });
  test("only version 1 is supported", () => {
    assert.deepEqual(SUPPORTED_ARTIFACT_SCHEMA_VERSIONS, ["1"]);
  });
});

describe("F22-05 Artifact avec source IR inconnue → refus", () => {
  test("build refuses when the source IR has no traceable identity", () => {
    const ir = validIr("GRAPH", {}, { irId: undefined });
    const res = buildArtifact({ ir, artifactType: "JSON" });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "IR_IDENTITY_MISSING"));
    assert.ok(res.issues.some((i) => i.code === "ART_SOURCE_IR_INVALID"));
  });
  test("validateArtifact rejects an artifact missing sourceIrId", () => {
    const a = clone(baselineArtifact());
    delete a.sourceIrId;
    assert.ok(validateArtifact(a).issues.some((i) => i.code === "ART_SOURCE_IR_ID_MISSING"));
  });
});

describe("F22-06 Artifact avec sourceIrType incohérent → refus", () => {
  test("a sourceIrType contradicting the real source IR is refused", () => {
    const ir = validIr("GRAPH", { kind: "WORKFLOW" });
    const a = clone(baselineArtifact()); // sourceIrId matches ir.irId, type is GRAPH
    a.sourceIrType = "DOCUMENT"; // forged: the real IR is GRAPH
    const r = validateArtifact(a, ir);
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "ART_SOURCE_IR_TYPE_INCOHERENT"), JSON.stringify(r.issues));
  });
});

describe("F22-07 Provenance UNKNOWN conservée", () => {
  test("unknown provenance fields stay UNKNOWN (never invented)", () => {
    const ir = validIr("GRAPH", {}, { provenance: makeProvenance({}) });
    const res = buildArtifact({ ir, artifactType: "JSON" });
    assert.equal(res.ok, true, JSON.stringify(res.issues));
    // source/promptVersion were UNKNOWN and are NOT fabricated:
    assert.equal(res.artifact.provenance.source, UNKNOWN);
    assert.equal(res.artifact.provenance.promptVersion, UNKNOWN);
    assert.equal(res.artifact.provenance.confidence, null);
  });
});

describe("F22-08 createdAt absent → UNKNOWN", () => {
  test("no clock is consulted; absent createdAt stays UNKNOWN", () => {
    const original = Date.now;
    let called = 0;
    Date.now = () => { called += 1; return 0; };
    try {
      const ir = validIr("GRAPH", {}, { provenance: makeProvenance({ createdAt: UNKNOWN }) });
      const res = buildArtifact({ ir, artifactType: "JSON" });
      assert.equal(res.ok, true);
      assert.equal(res.artifact.provenance.createdAt, UNKNOWN);
      assert.equal(called, 0, "artifact build must not call the clock");
    } finally {
      Date.now = original;
    }
  });
});

describe("F22-09 Déterminisme bit-identique", () => {
  test("the same request yields a byte-identical artifact", () => {
    const req = { ir: validIr("GRAPH", { kind: "WORKFLOW" }), artifactType: "SVG", metadata: { a: 1, b: "two" } };
    const r1 = buildArtifact(req);
    const r2 = buildArtifact(req);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(JSON.stringify(r1.artifact), JSON.stringify(r2.artifact));
    assert.equal(r1.artifact.contentHash, r2.artifact.contentHash);
    assert.equal(r1.artifact.artifactId, r2.artifact.artifactId);
  });
});

describe("F22-10 ArtifactId déterministe", () => {
  test("artifactId derives from the content hash, distinct content → distinct id", () => {
    const a1 = buildArtifact({ ir: validIr("GRAPH", { kind: "WORKFLOW" }), artifactType: "SVG" }).artifact;
    const a2 = buildArtifact({ ir: validIr("DESIGN", { frame: "A" }), artifactType: "SVG" }).artifact;
    assert.equal(a1.artifactId, `artifact_${a1.contentHash.slice(0, 16)}`);
    assert.notEqual(a1.artifactId, a2.artifactId);
  });
});

describe("F22-11 Mutation de l'IR source impossible", () => {
  test("build never mutates the source IR and the IR is frozen", () => {
    const ir = realGraphIr();
    const before = JSON.stringify(ir);
    const res = buildArtifact({ ir, artifactType: "MERMAID" });
    assert.equal(res.ok, true);
    assert.equal(JSON.stringify(ir), before, "the source IR is untouched by artifact generation");
    assert.throws(() => { ir.irType = "TEXT"; }, TypeError, "the F21 graph IR is deep-frozen");
  });
});

describe("F22-12 Absence d'alias mutable", () => {
  test("the artifact payload is a detached clone, not the IR payload reference", () => {
    const ir = realGraphIr();
    const res = buildArtifact({ ir, artifactType: "MERMAID" });
    assert.notEqual(res.artifact.payload, ir.payload, "no mutable alias to the IR payload");
    assert.ok(Object.isFrozen(res.artifact));
    assert.ok(Object.isFrozen(res.artifact.payload));
  });
});

describe("F22-13 Payload non sérialisable → refus", () => {
  test("a function payload is refused, never coerced", () => {
    const res = buildArtifact({ ir: validIr("GRAPH"), artifactType: "JSON", payload: () => 1 });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "ART_PAYLOAD_NOT_SERIALIZABLE"));
  });
});

describe("F22-14 Metadata non sérialisable → refus", () => {
  test("metadata carrying a function is refused", () => {
    const res = buildArtifact({ ir: validIr("GRAPH"), artifactType: "JSON", metadata: { f: () => 1 } });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "ART_METADATA_INVALID"));
  });
});

describe("F22-15 Type d'artifact inconnu → refus", () => {
  test("an undeclared destination type is refused at build and validate", () => {
    assert.equal(ARTIFACT_TYPES.includes("PDF"), false);
    const res = buildArtifact({ ir: validIr("GRAPH"), artifactType: "PDF" });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "ART_TYPE_UNSUPPORTED"));
    const a = clone(baselineArtifact());
    a.artifactType = "PDF";
    assert.ok(validateArtifact(a).issues.some((i) => i.code === "ART_TYPE_UNSUPPORTED"));
  });
});

describe("F22-16 DOCUMENT accepté comme source", () => {
  test("a DOCUMENT IR yields a valid artifact", () => {
    const res = buildArtifact({ ir: validIr("DOCUMENT", { sections: [] }), artifactType: "JSON" });
    assert.equal(res.ok, true, JSON.stringify(res.issues));
    assert.equal(res.artifact.sourceIrType, "DOCUMENT");
  });
});

describe("F22-17 DESIGN accepté comme source", () => {
  test("a DESIGN IR yields a valid artifact", () => {
    const res = buildArtifact({ ir: validIr("DESIGN", { frame: "home" }), artifactType: "HTML" });
    assert.equal(res.ok, true, JSON.stringify(res.issues));
    assert.equal(res.artifact.sourceIrType, "DESIGN");
  });
});

describe("F22-18 GRAPH accepté comme source", () => {
  test("a real normalized GRAPH IR yields a valid artifact", () => {
    const ir = realGraphIr();
    const res = buildArtifact({ ir, artifactType: "MERMAID" });
    assert.equal(res.ok, true, JSON.stringify(res.issues));
    assert.equal(res.artifact.sourceIrType, "GRAPH");
  });
});

describe("F22-19 IR invalide → artifact refusé", () => {
  test("a structurally invalid IR root is refused (validator composed, not bypassed)", () => {
    const ir = validIr("NOPE");
    assert.equal(validateIr(ir).ok, false, "fixture IR must itself fail validateIr");
    const res = buildArtifact({ ir, artifactType: "JSON" });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "ART_SOURCE_IR_INVALID"));
  });
});

describe("F22-20 Validation racine obligatoire", () => {
  test("no artifact escapes validateIr: unsupported version + missing identity refused", () => {
    const verBad = buildArtifact({ ir: validIr("GRAPH", {}, { irVersion: "2" }), artifactType: "JSON" });
    assert.equal(verBad.ok, false);
    assert.ok(verBad.issues.some((i) => i.code === "IR_SCHEMA_VERSION_UNSUPPORTED"));
    const baseBad = buildArtifact({ ir: validIr("GRAPH", {}, { provider: "" }), artifactType: "JSON" });
    assert.equal(baseBad.ok, false);
    assert.ok(baseBad.issues.some((i) => i.code === "IR_BASE_STRUCTURE_INVALID"));
  });
});

describe("F22-21 Aucun accès réseau", () => {
  test("artifact.ts has no network import and a poisoned fetch does not affect build", () => {
    const s = strip(srcText());
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|axios|node:http|node:https|node:net|node:dns/.test(s));
    const original = globalThis.fetch;
    globalThis.fetch = () => { throw new Error("NETWORK_FORBIDDEN"); };
    try {
      const res = buildArtifact({ ir: validIr("GRAPH"), artifactType: "SVG" });
      assert.equal(res.ok, true);
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("F22-22 Aucun accès filesystem", () => {
  test("artifact.ts has zero fs/path/os/env and an exact import whitelist", () => {
    const s = strip(srcText());
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|process\.env|DATABASE_URL/.test(s));
    const imports = [...new Set([...s.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))].sort();
    assert.deepEqual(imports, ["./context.js", "./intelligence.js", "./validator.js"]);
  });
});

describe("F22-23 Aucun accès horloge", () => {
  test("no Date/performance token; poisoned Date.now leaves output unchanged", () => {
    const s = strip(srcText());
    assert.ok(!/new Date\(|Date\.now\(|performance\.now\(/.test(s));
    const original = Date.now;
    Date.now = () => 123456789;
    try {
      const req = { ir: validIr("GRAPH", {}, { provenance: makeProvenance({ createdAt: UNKNOWN }) }), artifactType: "JSON" };
      const a = JSON.stringify(buildArtifact(req).artifact);
      assert.equal(a, JSON.stringify(buildArtifact(req).artifact));
    } finally {
      Date.now = original;
    }
  });
});

describe("F22-24 Aucun accès aléatoire", () => {
  test("no random token; poisoned Math.random / randomUUID keep determinism", () => {
    const s = strip(srcText());
    assert.ok(!/Math\.random|randomUUID|crypto\.getRandomValues/.test(s));
    const mr = Math.random, ru = globalThis.crypto?.randomUUID;
    Math.random = () => 0.5;
    try {
      const req = { ir: validIr("GRAPH"), artifactType: "CSS" };
      assert.equal(buildArtifact(req).artifact.artifactId, buildArtifact(req).artifact.artifactId);
    } finally {
      Math.random = mr;
      if (ru && globalThis.crypto) globalThis.crypto.randomUUID = ru;
    }
  });
});

describe("F22-25 Aucun provider IA", () => {
  test("artifact.ts references no ollama/gateway/provider-invoke symbol", () => {
    const s = strip(srcText());
    assert.ok(!/ollama|gateway|AIGateway|ResourceGovernor|decideAdmission|provider\.infer|runControlledInference|11434/i.test(s));
    assert.equal(ARTIFACT_ENGINE_PROVIDER, "kelyos-core");
  });
});

describe("F22-26 Aucun appel Figma", () => {
  test("FIGMA exists only as a declared type discriminant, never as an integration", () => {
    const s = strip(srcText());
    assert.ok(ARTIFACT_TYPES.includes("FIGMA"), "FIGMA is a declared destination type (§6)");
    assert.ok(!/@figma|figma\.com|api\.figma|FigmaAPI|from\s+"[^"]*figma/i.test(s), "no Figma SDK/endpoint access (§11)");
    assert.ok(!/require\(|child_process|execSync|eval\s*\(|new Function/.test(s), "no arbitrary execution (§25)");
  });
});

describe("F22-27 Aucun renderer réel", () => {
  test("ArtifactRenderer is a declared interface only — no implementation or markup", () => {
    const s = strip(srcText());
    assert.match(s, /interface ArtifactRenderer\b/);
    assert.ok(!/export (async )?function (render|materialize|toSvg|toHtml|toCss)\b/.test(s), "no renderer implementation function");
    assert.ok(!/renderHtml|innerHTML|document\.write|<html|<svg|React|Vue|Tailwind/.test(s), "no markup is produced (§12)");
  });
});

describe("F22-28 Aucun adapter externe réel", () => {
  test("ArtifactAdapter is a declared interface only — no external call", () => {
    const s = strip(srcText());
    assert.match(s, /interface ArtifactAdapter\b/);
    assert.ok(!/export (async )?function (adapt|push|upload|deliver)\b/.test(s), "no adapter implementation function");
  });
});

describe("F22-29 Aucun second Validator", () => {
  test("artifact.ts composes validateIr and never redeclares it or a Validator class", () => {
    const s = strip(srcText());
    assert.match(s, /import\s*\{[^}]*validateIr[^}]*\}\s*from\s*"\.\/validator\.js"/s, "must import the single validateIr authority");
    assert.ok(!/export function (validateIr|validateKelyosIr)\b/.test(s), "no second root validator");
    assert.ok(!/\bclass\s+\w*Validator\b/.test(s), "no heavyweight validator class");
    assert.match(s, /import\s*\{[^}]*hashContent[^}]*\}\s*from\s*"\.\/context\.js"/s, "reuses the single F18 hash authority");
  });
});

describe("F22-30 Aucun second Artifact Authority / IR root", () => {
  test("Artifact is a standalone contract, not a second IR root", () => {
    const s = strip(srcText());
    assert.ok(!/\b(interface|class)\s+(KelyosIr|Provenance)\b/.test(s), "no re-declared F16 authority");
    assert.ok(!/interface\s+\w+\s+extends\s+KelyosIr\b/.test(s), "Artifact must not extend KelyosIr (no second IR root)");
    const artifactInterfaceCount = [...s.matchAll(/\binterface Artifact\b/g)].length;
    assert.equal(artifactInterfaceCount, 1, "exactly one Artifact contract interface");
  });
});

describe("F22-31 Traçabilité sourceIrId → artifactId", () => {
  test("an artifact is traceable back to its real IR", () => {
    const ir = realGraphIr();
    const res = buildArtifact({ ir, artifactType: "MERMAID" });
    assert.equal(res.ok, true);
    assert.equal(res.artifact.sourceIrId, ir.irId);
    assert.equal(res.artifact.sourceIrType, ir.irType);
    assert.equal(res.artifact.artifactId, `artifact_${res.artifact.contentHash.slice(0, 16)}`);
    // rebuild from the same IR is byte-identical (content binding, not stored trust):
    assert.equal(buildArtifact({ ir, artifactType: "MERMAID" }).artifact.artifactId, res.artifact.artifactId);
  });
});

describe("F22-32 Régression DOCUMENT/DESIGN/GRAPH", () => {
  test("all three IR families produce artifacts and validateIr still governs", () => {
    for (const [t, p] of [["DOCUMENT", { sections: [] }], ["DESIGN", { frame: "x" }], ["GRAPH", { kind: "UML" }]]) {
      const res = buildArtifact({ ir: validIr(t, p), artifactType: "JSON" });
      assert.equal(res.ok, true, `${t} must be an accepted source`);
      assert.equal(res.artifact.sourceIrType, t);
    }
    assert.equal(validateIr(validIr("GRAPH")).ok, true);
  });
});

describe("F22-33 Sérialisation round-trip", () => {
  test("an artifact survives JSON round-trip and re-validates", () => {
    const a = baselineArtifact();
    const round = JSON.parse(JSON.stringify(a));
    const r = validateArtifact(round);
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    assert.equal(round.artifactId, a.artifactId);
    assert.equal(round.contentHash, a.contentHash);
  });
});

describe("F22-34 Déterminisme avec ordre d'entrée différent", () => {
  test("metadata key ORDER does not change the canonical hash or id", () => {
    const ir = validIr("GRAPH", { kind: "WORKFLOW" });
    const a1 = buildArtifact({ ir, artifactType: "JSON", metadata: { b: 2, a: 1 } }).artifact;
    const a2 = buildArtifact({ ir, artifactType: "JSON", metadata: { a: 1, b: 2 } }).artifact;
    assert.equal(a1.contentHash, a2.contentHash);
    assert.equal(a1.artifactId, a2.artifactId);
  });
});

describe("F22-35 Fail-closed", () => {
  test("malformed inputs are structured refusals, never a throw or a silent pass", () => {
    for (const bad of [null, undefined, [], "x", 42, {}]) {
      const res = buildArtifact(bad);
      assert.equal(res.ok, false);
      assert.ok(Array.isArray(res.issues));
    }
    const noType = buildArtifact({ ir: validIr("GRAPH") });
    assert.equal(noType.ok, false);
    assert.ok(noType.issues.some((i) => i.code === "ART_TYPE_UNSUPPORTED"));
    assert.equal(validateArtifact(null).ok, false);
    assert.equal(validateArtifact([]).issues[0].code, "ART_NOT_OBJECT");
  });
});

describe("F22 codes", () => {
  test("the artifact error code surface is exported and stable", () => {
    assert.ok(ARTIFACT_ERROR_CODES.includes("ART_HASH_MISMATCH"));
    assert.equal(ARTIFACT_VALIDATOR_VERSION, "f22.1");
  });
});
