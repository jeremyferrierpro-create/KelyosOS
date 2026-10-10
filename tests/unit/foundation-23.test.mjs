// tests/unit/foundation-23.test.mjs
// FOUNDATION-23 — FIGMA / ARTIFACT RENDERER FOUNDATION.
// Contract + determinism + immutability + fail-closed tests over the F23
// Renderer / RenderedArtifact / Adapter socle. These tests validate the
// CONTRACT (Artifact -> RenderedArtifact, RenderedArtifact -> Adapter frontier,
// single-authority composition) — they prove NO real renderer, NO external
// adapter, NO Figma call/SDK/token, NO network, filesystem, clock, randomness
// or AI provider exists (mission §22). Fixtures are synthetic and stay
// synthetic (§25). A `targetType: "FIGMA"` here is a DECLARATIVE discriminant,
// never a claim of Figma integration.
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  renderArtifact,
  validateRenderedArtifact,
  describeTargetBinding,
  makeReferenceRenderer,
  RENDERED_VALIDATOR_VERSION,
  RENDERER_ENGINE_ID,
  RENDERER_ENGINE_VERSION,
  SUPPORTED_RENDERED_SCHEMA_VERSIONS,
  RENDERED_ERROR_CODES,
  ARTIFACT_TYPES,
  buildArtifact,
  validateArtifact,
  normalizeGraph,
  validateIr,
  hashContent,
  makeProvenance,
  UNKNOWN,
} from "../../packages/contracts/dist/index.js";

const SRC = "packages/contracts/src/renderer.ts";
const srcText = () => readFileSync(SRC, "utf8");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const clone = (o) => structuredClone(JSON.parse(JSON.stringify(o)));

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

/** A validated F22 artifact (via buildArtifact, the only validateIr-gated
 *  producer), so the renderer receives an ALREADY-VALIDATED artifact. */
function validArtifact(irType = "GRAPH", artifactType = "MERMAID", payload = { kind: "WORKFLOW" }) {
  const ir = validIr(irType, payload);
  const res = buildArtifact({ ir, artifactType });
  assert.equal(res.ok, true, JSON.stringify(res.issues));
  return { ir, artifact: res.artifact };
}

const defaultRenderOptions = { targetType: "FIGMA", targetVersion: "v2" };

function renderedFrom(artifact, options = defaultRenderOptions) {
  const res = renderArtifact(artifact, options);
  assert.equal(res.ok, true, JSON.stringify(res.issues));
  return res.rendered;
}

describe("F23-01 Artifact valide → Renderer contract accepté", () => {
  test("renderArtifact accepts a validated artifact", () => {
    const { artifact } = validArtifact();
    const res = renderArtifact(artifact, { targetType: "FIGMA" });
    assert.equal(res.ok, true, JSON.stringify(res.issues));
    assert.equal(validateRenderedArtifact(res.rendered).ok, true);
  });
  test("the reference renderer object satisfies the ArtifactRendererContract", () => {
    const { artifact } = validArtifact();
    const renderer = makeReferenceRenderer("FIGMA");
    assert.equal(renderer.targetType, "FIGMA");
    assert.equal(renderer.rendererId, RENDERER_ENGINE_ID);
    assert.equal(renderer.rendererVersion, RENDERER_ENGINE_VERSION);
    const res = renderer.render(artifact);
    assert.equal(res.ok, true, JSON.stringify(res.issues));
    assert.equal(res.rendered.targetType, "FIGMA");
  });
});

describe("F23-02 Artifact invalide → refus", () => {
  test("a non-artifact is refused", () => {
    const res = renderArtifact({ artifactId: "x" }, { targetType: "FIGMA" });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "RENDER_SOURCE_ARTIFACT_INVALID"));
    assert.equal(res.rendered, null);
  });
  test("a tampered artifact (hash broken) is refused via the artifact-layer gate", () => {
    const { artifact } = validArtifact();
    const bad = clone(artifact);
    bad.contentHash = "0".repeat(64);
    assert.equal(validateArtifact(bad).ok, false);
    const res = renderArtifact(bad, { targetType: "FIGMA" });
    assert.equal(res.ok, false);
    assert.ok(res.issues.every((i) => i.code === "RENDER_SOURCE_ARTIFACT_INVALID"));
  });
});

describe("F23-03 Renderer déterministe", () => {
  test("same artifact + same options => equal rendered content", () => {
    const { artifact } = validArtifact();
    const a = renderedFrom(artifact);
    const b = renderedFrom(artifact);
    assert.deepEqual(a, b);
  });
});

describe("F23-04 Deux exécutions identiques → byte-identical", () => {
  test("JSON serialization is byte-identical across runs", () => {
    const { artifact } = validArtifact();
    const s1 = JSON.stringify(renderedFrom(artifact));
    const s2 = JSON.stringify(renderedFrom(artifact));
    assert.equal(s1, s2);
  });
});

describe("F23-05 Hash stable", () => {
  test("contentHash is a 64-hex sha256 and stable across re-validation", () => {
    const { artifact } = validArtifact();
    const r = renderedFrom(artifact);
    assert.match(r.contentHash, /^[0-9a-f]{64}$/);
    assert.equal(validateRenderedArtifact(clone(r)).ok, true);
    // a tampered content is caught by hash mismatch.
    const bad = clone(r);
    bad.payload = { injected: true };
    const v = validateRenderedArtifact(bad);
    assert.equal(v.ok, false);
    assert.ok(v.issues.some((i) => i.code === "RENDER_HASH_MISMATCH"));
  });
});

describe("F23-06 Artifact source non muté", () => {
  test("render does not mutate the input artifact", () => {
    const { artifact } = validArtifact();
    const before = JSON.stringify(artifact);
    const r = renderedFrom(artifact);
    assert.equal(JSON.stringify(artifact), before);
    // the rendered payload is not an alias of the artifact payload.
    assert.notEqual(r.payload, artifact.payload);
  });
});

describe("F23-07 RenderedArtifact immuable", () => {
  test("the rendered artifact and its nested parts are deep-frozen", () => {
    const { artifact } = validArtifact();
    const r = renderedFrom(artifact);
    assert.ok(Object.isFrozen(r));
    assert.ok(Object.isFrozen(r.payload));
    assert.ok(Object.isFrozen(r.provenance));
    assert.ok(Object.isFrozen(r.metadata));
    assert.throws(() => { r.artifactId = "tampered"; }, TypeError);
    assert.throws(() => { r.payload.hacked = 1; }, TypeError);
  });
});

describe("F23-08 Provenance conservée", () => {
  test("the rendered provenance deep-equals the artifact provenance (conserved)", () => {
    const { artifact } = validArtifact();
    const r = renderedFrom(artifact);
    assert.deepEqual(r.provenance, artifact.provenance);
    assert.notEqual(r.provenance, artifact.provenance); // deep clone, not alias
  });
});

describe("F23-09 sourceIrId conservé", () => {
  test("the rendered sourceIrId equals the artifact sourceIrId", () => {
    const { ir, artifact } = validArtifact();
    const r = renderedFrom(artifact);
    assert.equal(r.sourceIrId, ir.irId);
    assert.equal(r.sourceIrId, artifact.sourceIrId);
  });
});

describe("F23-10 sourceIrType conservé", () => {
  test("the rendered sourceIrType equals the artifact sourceIrType", () => {
    const { artifact } = validArtifact("DOCUMENT", "HTML", { title: "T" });
    const r = renderedFrom(artifact);
    assert.equal(r.sourceIrType, "DOCUMENT");
    assert.equal(r.sourceIrType, artifact.sourceIrType);
  });
});

describe("F23-11 ArtifactId conservé", () => {
  test("the rendered artifactId equals the source artifact artifactId", () => {
    const { artifact } = validArtifact();
    const r = renderedFrom(artifact);
    assert.equal(r.artifactId, artifact.artifactId);
    assert.match(r.renderedArtifactId, /^rendered_[0-9a-f]{16}$/);
  });
});

describe("F23-12 targetType explicite", () => {
  test("defaults to the artifact type when not supplied", () => {
    const { artifact } = validArtifact("GRAPH", "MERMAID");
    const r = renderedFrom(artifact, {});
    assert.equal(r.targetType, "MERMAID");
  });
  test("an unknown target discriminant is refused", () => {
    const { artifact } = validArtifact();
    const res = renderArtifact(artifact, { targetType: "NOT_A_TARGET" });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "RENDER_TARGET_TYPE_UNSUPPORTED"));
  });
  test("every declared target discriminant is renderable", () => {
    const { artifact } = validArtifact();
    for (const t of ARTIFACT_TYPES) {
      assert.equal(renderArtifact(artifact, { targetType: t }).ok, true, `target ${t}`);
    }
  });
});

describe("F23-13 rendererId / rendererVersion explicites", () => {
  test("default self-identity + explicit override", () => {
    const { artifact } = validArtifact();
    const def = renderedFrom(artifact, { targetType: "SVG" });
    assert.equal(def.rendererId, RENDERER_ENGINE_ID);
    assert.equal(def.rendererVersion, RENDERED_VALIDATOR_VERSION);
    const over = renderedFrom(artifact, { targetType: "SVG", rendererId: "custom-renderer", rendererVersion: "9.9" });
    assert.equal(over.rendererId, "custom-renderer");
    assert.equal(over.rendererVersion, "9.9");
  });
});

describe("F23-14 absence de timestamp implicite", () => {
  test("no createdAt field is added and poisoning Date.now changes nothing", () => {
    const { artifact } = validArtifact();
    const r = renderedFrom(artifact);
    assert.ok(!("createdAt" in r), "a rendered artifact must not carry an implicit timestamp field");
    const before = JSON.stringify(r);
    const real = Date.now;
    Date.now = () => { throw new Error("clock must not be consulted by the renderer"); };
    try {
      const again = renderedFrom(artifact);
      assert.equal(JSON.stringify(again), before);
    } finally {
      Date.now = real;
    }
  });
});

describe("F23-15 absence de randomisation", () => {
  test("poisoning Math.random and crypto.randomUUID keeps output identical", () => {
    const { artifact } = validArtifact();
    const r = renderedFrom(artifact);
    const before = JSON.stringify(r);
    const realRandom = Math.random;
    const realUuid = globalThis.crypto && globalThis.crypto.randomUUID;
    Math.random = () => { throw new Error("randomness must not be used by the renderer"); };
    if (globalThis.crypto) globalThis.crypto.randomUUID = () => { throw new Error("uuid must not be used"); };
    try {
      assert.equal(JSON.stringify(renderedFrom(artifact)), before);
    } finally {
      Math.random = realRandom;
      if (globalThis.crypto && realUuid) globalThis.crypto.randomUUID = realUuid;
    }
  });
});

describe("F23-16 ordre des propriétés déterministe", () => {
  test("metadata key insertion order does not change the rendered output", () => {
    const { artifact } = validArtifact();
    const r1 = renderedFrom(artifact, { targetType: "JSON", metadata: { alpha: 1, beta: 2 } });
    const r2 = renderedFrom(artifact, { targetType: "JSON", metadata: { beta: 2, alpha: 1 } });
    assert.equal(r1.contentHash, r2.contentHash);
    assert.equal(r1.renderedArtifactId, r2.renderedArtifactId);
  });
});

describe("F23-17 hash indépendant de l'ordre (canonicalizer)", () => {
  test("payload key order does not change contentHash (reuses hashContent canonicalization)", () => {
    const { artifact } = validArtifact();
    const r1 = renderedFrom(artifact, { targetType: "JSON", payload: { a: 1, b: { c: 2, d: 3 } } });
    const r2 = renderedFrom(artifact, { targetType: "JSON", payload: { b: { d: 3, c: 2 }, a: 1 } });
    assert.equal(r1.contentHash, r2.contentHash);
  });
});

describe("F23-18 deep mutation test", () => {
  test("mutating a detached deep copy of the rendered output does not affect it", () => {
    const { artifact } = validArtifact("GRAPH", "MERMAID", { kind: "WORKFLOW", nested: { x: 1 } });
    const r = renderedFrom(artifact);
    const copy = clone(r);
    copy.payload.nested.x = 999;
    assert.equal(r.payload.nested.x, 1);
    assert.ok(Object.isFrozen(r.payload.nested));
  });
});

describe("F23-19 aliasing test", () => {
  test("rendered payload / provenance are clones, never aliases of the artifact", () => {
    const { artifact } = validArtifact();
    const r = renderedFrom(artifact);
    assert.notEqual(r.payload, artifact.payload);
    assert.notEqual(r.provenance, artifact.provenance);
    assert.notEqual(r.metadata, artifact.metadata);
  });
});

describe("F23-20 Adapter contract valide", () => {
  test("a pure inline ArtifactAdapterContract adapts a RenderedArtifact into a target binding", () => {
    const { artifact } = validArtifact();
    const r = renderedFrom(artifact, { targetType: "FIGMA" });
    // Inline PURE adapter implementing the contract — it performs NO IO; it only
    // describes the deterministic target binding. This proves the CONTRACT is
    // satisfiable; it is NOT a real Figma/external adapter (§10/§11/§25).
    const figmaLikeAdapter = {
      adapterId: "contract-adapter-example",
      adapterVersion: "0",
      targetType: "FIGMA",
      adapt: (rendered) => describeTargetBinding(rendered, { adapterId: "contract-adapter-example", adapterVersion: "0" }),
    };
    const res = figmaLikeAdapter.adapt(r);
    assert.equal(res.ok, true, JSON.stringify(res.issues));
    assert.equal(res.binding.targetType, "FIGMA");
    assert.equal(res.binding.renderedArtifactId, r.renderedArtifactId);
    assert.match(res.binding.bindingId, /^binding_[0-9a-f]{16}$/);
  });
  test("the adapter refuses a non-rendered input (fails closed)", () => {
    const res = describeTargetBinding({ renderedArtifactId: "bogus" }, { adapterId: "a" });
    assert.equal(res.ok, false);
    assert.equal(res.binding, null);
  });
});

describe("F23-21 Renderer et Adapter non confondus", () => {
  test("the renderer produces a representation; the adapter produces a binding descriptor", () => {
    const { artifact } = validArtifact();
    const r = renderedFrom(artifact, { targetType: "HTML" });
    const b = describeTargetBinding(r, { adapterId: "html-adapter", adapterVersion: "1" }).binding;
    // RenderedArtifact carries a payload + renderer identity, no adapter identity.
    assert.ok("payload" in r);
    assert.equal(r.rendererId, RENDERER_ENGINE_ID);
    assert.ok(!("adapterId" in r));
    // Adapter binding carries adapter identity + trace ids, NO payload / representation.
    assert.equal(b.adapterId, "html-adapter");
    assert.ok(!("payload" in b));
    // distinct id namespaces prove the two responsibilities are not merged.
    assert.match(r.renderedArtifactId, /^rendered_/);
    assert.match(b.bindingId, /^binding_/);
  });
});

describe("F23-22 aucun accès réseau", () => {
  test("renderer.ts source contains no network IO", () => {
    const code = strip(srcText());
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|axios|node:https?|node:net|node:dns/.test(code));
  });
  test("render succeeds with globalThis.fetch poisoned", () => {
    const { artifact } = validArtifact();
    const real = globalThis.fetch;
    globalThis.fetch = () => { throw new Error("network must not be used"); };
    try {
      assert.equal(renderArtifact(artifact, { targetType: "FIGMA" }).ok, true);
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe("F23-23 aucun accès filesystem", () => {
  test("renderer.ts source contains no filesystem/env access", () => {
    const code = strip(srcText());
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|require\(|process\.env/.test(code));
  });
});

describe("F23-24 aucun accès provider IA", () => {
  test("renderer.ts source references no AI provider/endpoint", () => {
    const code = strip(srcText());
    assert.ok(!/ollama|openai|anthropic|gemini|11434|LOCAL_MODEL_ENDPOINT|OllamaProvider|AIGateway|\/api\/(chat|completions|generate)/i.test(code));
  });
});

describe("F23-25 aucun appel Figma", () => {
  test("renderer.ts source performs no Figma call", () => {
    const code = strip(srcText());
    assert.ok(!/figma/i.test(code), "FIGMA is only a target discriminant, never a call in renderer.ts");
  });
  test("rendering toward FIGMA produces no bytes / no external object", () => {
    const { artifact } = validArtifact();
    const r = renderedFrom(artifact, { targetType: "FIGMA" });
    // representation is a deterministic descriptor echoing the artifact payload,
    // NOT serialized Figma markup.
    assert.deepEqual(r.payload, artifact.payload);
    assert.equal(typeof r.payload, "object");
  });
});

describe("F23-26 aucun SDK Figma", () => {
  test("renderer.ts imports no external SDK (only existing contract authorities)", () => {
    const code = strip(srcText());
    const imports = [...new Set([...code.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))].sort();
    assert.deepEqual(imports, ["./artifact.js", "./context.js", "./intelligence.js"]);
  });
});

describe("F23-27 aucun nouveau root IR", () => {
  test("renderer.ts declares no KelyosIr extension nor irType field", () => {
    const code = strip(srcText());
    assert.ok(!/\bKelyosIr\b/.test(code));
    assert.ok(!/interface\s+\w+\s+extends\s+KelyosIr\b/.test(code));
    assert.ok(!/\birType\s*:/.test(code));
  });
  test("a RenderedArtifact is NOT an IR (has no irType, keeps sourceIrType only)", () => {
    const { artifact } = validArtifact();
    const r = renderedFrom(artifact);
    assert.ok(!("irType" in r));
    assert.ok(!("irId" in r));
    assert.equal("sourceIrType" in r, true);
  });
});

describe("F23-28 aucun second validator", () => {
  test("renderer.ts does not import or re-declare validateIr", () => {
    const code = strip(srcText());
    assert.ok(!/from\s+"\.\/validator\.js"/.test(code), "renderer must gate on the artifact layer, not validateIr directly (no bypass)");
    assert.ok(!/export function (validateIr|validateKelyosIr)\b/.test(code));
    assert.ok(!/\bclass\s+\w*Validator\b/.test(code));
  });
  test("validateIr remains the single IR authority untouched by F23", () => {
    const ir = validIr("GRAPH", { kind: "WORKFLOW" });
    assert.equal(validateIr(ir).ok, true);
  });
});

describe("F23-29 aucun second Artifact authority", () => {
  test("renderer.ts reuses the F22 Artifact contract, never re-declares it", () => {
    const code = strip(srcText());
    assert.ok(!/export\s+interface\s+Artifact\b/.test(code), "no second Artifact interface");
    assert.ok(!/export\s+(const|function)\s+(ARTIFACT_TYPES|buildArtifact|validateArtifact)\b/.test(code), "no second artifact/hash authority");
    assert.match(code, /import\s*\{[^}]*validateArtifact[^}]*\}\s*from\s*"\.\/artifact\.js"/s, "composes the F22 artifact-layer validator");
  });
});

describe("F23-30 ARTIFACT → RENDERER → RENDERED_ARTIFACT traçable", () => {
  test("the full IR → validateIr → buildArtifact → render chain is traceable", () => {
    const { ir, artifact } = validArtifact("GRAPH", "MERMAID");
    assert.equal(validateIr(ir).ok, true);
    assert.equal(validateArtifact(artifact).ok, true);
    const r = renderedFrom(artifact, { targetType: "FIGMA" });
    assert.equal(r.artifactId, artifact.artifactId);
    assert.equal(r.sourceIrId, ir.irId);
    assert.equal(r.sourceIrType, ir.irType);
    assert.equal(validateRenderedArtifact(r).ok, true);
  });
});

describe("F23-31 RenderedArtifact → Adapter traçable", () => {
  test("the binding descriptor preserves the Rendered → Artifact → IR chain", () => {
    const { ir, artifact } = validArtifact("DOCUMENT", "HTML", { title: "T" });
    const r = renderedFrom(artifact, { targetType: "FIGMA" });
    const b = describeTargetBinding(r, { adapterId: "figma-adapter", adapterVersion: "1" }).binding;
    assert.equal(b.renderedArtifactId, r.renderedArtifactId);
    assert.equal(b.artifactId, artifact.artifactId);
    assert.equal(b.sourceIrId, ir.irId);
    assert.equal(b.targetType, r.targetType);
  });
});

describe("F23-32 target discriminants sérialisables", () => {
  test("rendered output + binding survive a JSON round-trip and re-validate", () => {
    const { artifact } = validArtifact();
    const r = renderedFrom(artifact, { targetType: "MERMAID" });
    const round = JSON.parse(JSON.stringify(r));
    assert.equal(validateRenderedArtifact(round).ok, true);
    const b = describeTargetBinding(round, { adapterId: "mermaid-adapter", adapterVersion: "1" });
    assert.equal(b.ok, true);
    assert.deepEqual(JSON.parse(JSON.stringify(b.binding)), b.binding);
  });
});

describe("F23-33 version inconnue refusée", () => {
  test("an unsupported rendered schema version is refused", () => {
    const { artifact } = validArtifact();
    const r = clone(renderedFrom(artifact));
    r.renderedArtifactVersion = "99";
    const v = validateRenderedArtifact(r);
    assert.equal(v.ok, false);
    assert.ok(v.issues.some((i) => i.code === "RENDERED_SCHEMA_VERSION_UNSUPPORTED"));
    assert.deepEqual([...SUPPORTED_RENDERED_SCHEMA_VERSIONS], ["1"]);
  });
});

describe("F23-34 entrée non sérialisable refusée", () => {
  test("a non-serializable payload is refused at render time", () => {
    const { artifact } = validArtifact();
    const res = renderArtifact(artifact, { targetType: "FIGMA", payload: { fn: () => {} } });
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "RENDER_PAYLOAD_NOT_SERIALIZABLE"));
  });
  test("a non-serializable rendered artifact is refused at validation time", () => {
    const { artifact } = validArtifact();
    const r = renderedFrom(artifact);
    const withFn = { ...clone(r), payload: () => {} };
    const v = validateRenderedArtifact(withFn);
    assert.equal(v.ok, false);
    assert.ok(v.issues.some((i) => i.code === "RENDER_NOT_SERIALIZABLE" || i.code === "RENDER_PAYLOAD_NOT_SERIALIZABLE"));
  });
});

describe("F23-35 poisoning fetch", () => {
  test("render is unaffected by an absent/throwing fetch", () => {
    const { artifact } = validArtifact();
    const real = globalThis.fetch;
    globalThis.fetch = () => { throw new Error("boom"); };
    try {
      assert.equal(renderArtifact(artifact, { targetType: "SVG" }).ok, true);
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe("F23-36 poisoning Date.now", () => {
  test("render is unaffected by an absent/throwing clock", () => {
    const { artifact } = validArtifact();
    const real = Date.now;
    Date.now = () => { throw new Error("boom"); };
    try {
      assert.equal(renderArtifact(artifact, { targetType: "SVG" }).ok, true);
    } finally {
      Date.now = real;
    }
  });
});

describe("F23-37 poisoning Math.random", () => {
  test("render is unaffected by an absent/throwing RNG", () => {
    const { artifact } = validArtifact();
    const real = Math.random;
    Math.random = () => { throw new Error("boom"); };
    try {
      assert.equal(renderArtifact(artifact, { targetType: "SVG" }).ok, true);
    } finally {
      Math.random = real;
    }
  });
});

describe("F23-38 régression des contrats F16 → F22", () => {
  test("F16/F17/F18/F19/F20/F21/F22 authorities remain intact and chainable", () => {
    // F16 provenance authority.
    const prov = makeProvenance({ source: "fixture" });
    assert.equal(typeof prov.provider, "string");
    // F18 hash authority is deterministic.
    assert.equal(hashContent({ a: 1, b: 2 }), hashContent({ b: 2, a: 1 }));
    // F21 graph normalizer still works and yields an IR.
    const g = normalizeGraph({
      inputId: "gi-23",
      kind: "WORKFLOW",
      nodes: [{ nodeId: "a", nodeType: "ACTION" }, { nodeId: "b", nodeType: "ACTION" }],
      edges: [{ sourceId: "a", targetId: "b", relationType: "TRANSITION" }],
      provenance: prov,
    });
    assert.equal(g.ok, true);
    assert.equal(validateIr(g.ir).ok, true);
    // F22 artifact authority: buildArtifact composes validateIr (invalid IR refused).
    assert.equal(buildArtifact({ ir: { irId: "bad" }, artifactType: "MERMAID" }).ok, false);
    const built = buildArtifact({ ir: g.ir, artifactType: "FIGJAM" });
    assert.equal(built.ok, true, JSON.stringify(built.issues));
    assert.equal(validateArtifact(built.artifact).ok, true);
    // F23 renderer on top of the untouched F22 artifact.
    const r = renderedFrom(built.artifact, { targetType: "FIGJAM" });
    assert.equal(r.sourceIrType, "GRAPH");
    // F23 declares the full error-code vocabulary it can emit.
    assert.ok(RENDERED_ERROR_CODES.includes("RENDER_SOURCE_ARTIFACT_INVALID"));
    assert.ok(RENDERED_ERROR_CODES.includes("RENDER_TARGET_TYPE_UNSUPPORTED"));
  });
});
