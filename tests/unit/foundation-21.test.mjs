// FOUNDATION-21 — Graph / Diagram Engine Foundation tests.
// Mission §21: F21-01..F21-27, adapted to what the audit and the implementation
// actually demonstrate — never padded.
// Everything proven here is CONTRACT-PROVEN / PROVEN at unit level ONLY: a
// synthetic GraphInput fixture proves the contract and the deterministic
// normalizer; it does NOT prove that any model generates a real diagram, nor
// renderer fidelity (§24 — the classification is honest in FOUNDATION-21-REPORT.md).

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import * as C from "../../packages/contracts/dist/index.js";

const SRC = fileURLToPath(new URL("../../packages/", import.meta.url));
const GRAPH_SRC = readFileSync(SRC + "contracts/src/graph.ts", "utf8");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const GRAPH_PURE = strip(GRAPH_SRC);

function tsFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (e === "node_modules" || e === "dist") continue;
      out.push(...tsFiles(p));
    } else if (e.endsWith(".ts")) out.push(p);
  }
  return out;
}

// Provenance de référence : provider déclaré, model/modelVersion UNKNOWN — le
// normalizer fait l'écho (§12 : rien n'est inventé).
const prov = (over = {}) =>
  C.makeProvenance({
    source: "unit-fixture",
    provider: "graph-author",
    model: C.UNKNOWN,
    modelVersion: C.UNKNOWN,
    promptVersion: C.UNKNOWN,
    createdAt: "2026-01-01T00:00:00Z",
    confidence: null,
    ...over,
  });

const NODE_A = { nodeId: "a", nodeType: "ENTITY", label: "Alpha" };
const NODE_B = { nodeId: "b", nodeType: "ACTION" };
const NODE_C = { nodeId: "c", nodeType: "STATE" };

// Graphe valide minimal (WORKFLOW : les cycles ne sont PAS testés ici).
const INPUT = {
  inputId: "gin-001",
  kind: "WORKFLOW",
  nodes: [NODE_A, NODE_B, NODE_C],
  edges: [
    { sourceId: "a", targetId: "b", relationType: "DEPENDENCY" },
    { sourceId: "b", targetId: "c", relationType: "TRANSITION" },
  ],
  provenance: prov(),
  createdAt: "2026-01-01T00:00:00Z",
};

const clone = (v) => structuredClone(v);
const input = (over = {}) => ({ ...clone(INPUT), ...over });
const normalize = (i = INPUT, opts = {}) => C.normalizeGraph(i, opts);
const hasCode = (res, code) => res.issues.some((i) => i.code === code);

/** Canonical JSON indépendant (clés triées) pour re-hasher sans faire confiance
 *  à l'autorité F18 — preuve croisée de déterminisme du hash (§10/§11). */
function canonicalJson(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(canonicalJson).join(",") + "]";
  return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canonicalJson(v[k])).join(",") + "}";
}

/** Enveloppe GraphIR construite À LA MAIN (F21-02) : le hash est recalculé via
 *  la SEULE autorité canonique F18 (réutilisation démontrée). */
function minimalGraphRoot(payloadOver = {}, rootOver = {}) {
  const kind = payloadOver.kind ?? "WORKFLOW";
  const nodes = payloadOver.nodes ?? [
    { nodeId: "a", nodeType: "ENTITY" },
    { nodeId: "b", nodeType: "ACTION" },
  ];
  const edges = payloadOver.edges ?? [{ edgeId: "e1", sourceId: "a", targetId: "b", relationType: "DEPENDENCY" }];
  // contentHash fourni explicitement pour les tests non-sérialisables (sinon
  // hashContent lèverait sur la valeur fautive) ; sinon recalcul canonique.
  const contentHash = payloadOver.contentHash ?? C.hashContent({ kind, nodes, edges });
  const payload = { kind, nodes, edges, contentHash, ...payloadOver };
  const provenance = rootOver.provenance ?? prov();
  const base = {
    irVersion: "1",
    irType: "GRAPH",
    irId: "graph-test-1",
    payload,
    sourceIds: ["gin-hand-1"],
    provider: provenance.provider,
    model: provenance.model,
    modelVersion: provenance.modelVersion,
    confidence: null,
    provenance,
    validationStatus: "UNVALIDATED",
    createdAt: "2026-01-01T00:00:00Z",
  };
  return { ...base, ...rootOver };
}

test.describe("F21-01 minimal valid GraphIR construction", () => {
  test("normalizeGraph produces a valid nested GRAPH root", () => {
    const r = normalize();
    assert.equal(r.ok, true);
    assert.equal(r.ir.irType, "GRAPH");
    assert.equal(r.ir.payload.kind, "WORKFLOW");
    assert.equal(r.ir.payload.nodes.length, 3);
    assert.match(r.ir.payload.contentHash, /^[0-9a-f]{64}$/);
    assert.match(r.ir.irId, /^graph_/);
    assert.ok(C.IR_TYPES.includes("GRAPH"));
  });
  test("a graph with zero nodes is refused, never fabricated", () => {
    const r = normalize(input({ nodes: [] }));
    assert.equal(r.ok, false);
    assert.ok(hasCode(r, "GRAPH_NORMALIZE_NO_NODES"));
  });
  test("GRAPH is an additive irType on the SINGLE root, not a new root", () => {
    assert.ok(C.IR_TYPES.includes("GRAPH"));
    // graph.ts ne déclare AUCUNE seconde racine : le type racine est importé.
    assert.ok(!/\binterface\s+KelyosIr\b/.test(GRAPH_PURE), "graph.ts must not redeclare KelyosIr");
    assert.match(GRAPH_PURE, /Omit<KelyosIr/, "GraphIr narrows the single root via Omit");
  });
});

test.describe("F21-02 validation of a valid GraphIR", () => {
  test("a hand-built valid root passes the composed chain", () => {
    const r = C.validateGraphIr(minimalGraphRoot());
    assert.equal(r.ok, true);
    assert.equal(r.validatorVersion, "f21.1");
  });
  test("round-trip: normalized IR re-validates; the F17 root authority also passes", () => {
    const n = normalize();
    assert.equal(n.ok, true);
    assert.equal(C.validateGraphIr(n.ir).ok, true);
    assert.equal(C.validateIr(n.ir).ok, true);
  });
});

test.describe("F21-03 invalid node is rejected", () => {
  test("input node without nodeId", () => {
    const r = normalize(input({ nodes: [{ nodeType: "ENTITY" }] }));
    assert.equal(r.ok, false);
    assert.ok(hasCode(r, "GI_NODE_INVALID"));
  });
  test("input node not an object", () => {
    const r = normalize(input({ nodes: ["nope"] }));
    assert.equal(r.ok, false);
    assert.ok(hasCode(r, "GI_NODE_INVALID"));
  });
  test("IR-layer node with empty nodeId", () => {
    const r = C.validateGraphIr(minimalGraphRoot({ nodes: [{ nodeId: "", nodeType: "ENTITY" }], edges: [] }));
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "GRAPH_NODE_INVALID"));
  });
});

test.describe("F21-04 duplicate node id is rejected", () => {
  test("normalization refuses a repeated nodeId", () => {
    const r = normalize(input({ nodes: [{ nodeId: "a", nodeType: "ENTITY" }, { nodeId: "a", nodeType: "STATE" }], edges: [] }));
    assert.equal(r.ok, false);
    assert.ok(hasCode(r, "GRAPH_NORMALIZE_DUPLICATE_NODE"));
  });
  test("validator refuses a repeated nodeId (independent copies)", () => {
    const nodes = [{ nodeId: "a", nodeType: "ENTITY" }, structuredClone({ nodeId: "a", nodeType: "STATE" })];
    const r = C.validateGraphIr(minimalGraphRoot({ nodes, edges: [] }));
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "GRAPH_DUPLICATE_NODE_ID"));
  });
});

test.describe("F21-05 invalid edge is rejected", () => {
  test("input edge without relationType", () => {
    const r = normalize(input({ edges: [{ sourceId: "a", targetId: "b" }] }));
    assert.equal(r.ok, false);
    assert.ok(hasCode(r, "GI_EDGE_INVALID"));
  });
  test("input edge not an object", () => {
    const r = normalize(input({ edges: ["nope"] }));
    assert.equal(r.ok, false);
    assert.ok(hasCode(r, "GI_EDGE_INVALID"));
  });
});

test.describe("F21-06 unknown source is rejected", () => {
  test("normalization refuses an edge to a missing source node", () => {
    const r = normalize(input({ edges: [{ sourceId: "zz", targetId: "b", relationType: "DEPENDENCY" }] }));
    assert.equal(r.ok, false);
    assert.ok(hasCode(r, "GRAPH_NORMALIZE_SOURCE_UNKNOWN"));
  });
  test("validator refuses an unknown sourceId", () => {
    const r = C.validateGraphIr(minimalGraphRoot({ edges: [{ edgeId: "e1", sourceId: "zz", targetId: "b", relationType: "DEPENDENCY" }] }));
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "GRAPH_SOURCE_UNKNOWN"));
  });
});

test.describe("F21-07 unknown target is rejected", () => {
  test("normalization refuses an edge to a missing target node", () => {
    const r = normalize(input({ edges: [{ sourceId: "a", targetId: "yy", relationType: "DEPENDENCY" }] }));
    assert.equal(r.ok, false);
    assert.ok(hasCode(r, "GRAPH_NORMALIZE_TARGET_UNKNOWN"));
  });
  test("validator refuses an unknown targetId", () => {
    const r = C.validateGraphIr(minimalGraphRoot({ edges: [{ edgeId: "e1", sourceId: "a", targetId: "yy", relationType: "DEPENDENCY" }] }));
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "GRAPH_TARGET_UNKNOWN"));
  });
});

test.describe("F21-08 unknown node type is rejected", () => {
  test("input node with a type outside the taxonomy", () => {
    const r = normalize(input({ nodes: [{ nodeId: "a", nodeType: "WIDGET" }], edges: [] }));
    assert.equal(r.ok, false);
    assert.ok(hasCode(r, "GI_NODE_INVALID"));
  });
  test("validator rejects an unknown nodeType", () => {
    const r = C.validateGraphIr(minimalGraphRoot({ nodes: [{ nodeId: "a", nodeType: "WIDGET" }], edges: [] }));
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "GRAPH_NODE_TYPE_UNKNOWN"));
  });
});

test.describe("F21-09 unknown relation type is rejected", () => {
  test("input edge with a relation outside the vocabulary", () => {
    const r = normalize(input({ edges: [{ sourceId: "a", targetId: "b", relationType: "LOVES" }] }));
    assert.equal(r.ok, false);
    assert.ok(hasCode(r, "GI_EDGE_INVALID"));
  });
  test("validator rejects an unknown relationType", () => {
    const r = C.validateGraphIr(minimalGraphRoot({ edges: [{ edgeId: "e1", sourceId: "a", targetId: "b", relationType: "LOVES" }] }));
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "GRAPH_RELATION_TYPE_UNKNOWN"));
  });
});

test.describe("F21-10 non-serializable structure is rejected", () => {
  test("a function value inside the input is refused", () => {
    const i = input({ nodes: [{ nodeId: "a", nodeType: "ENTITY", extra: () => {} }], edges: [] });
    const r = normalize(i);
    assert.equal(r.ok, false);
    assert.ok(hasCode(r, "GI_NOT_SERIALIZABLE"));
  });
  test("a function value inside the payload is refused", () => {
    const r = C.validateGraphIr(minimalGraphRoot({ nodes: [{ nodeId: "a", nodeType: "ENTITY", fn: () => {} }], edges: [], contentHash: "0".repeat(64) }));
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "GRAPH_NOT_SERIALIZABLE"));
  });
});

test.describe("F21-11 normalization determinism", () => {
  test("same input → byte-identical IR", () => {
    const r1 = normalize();
    const r2 = normalize();
    assert.equal(JSON.stringify(r1.ir), JSON.stringify(r2.ir));
    assert.deepStrictEqual(r1.ir, r2.ir);
  });
});

test.describe("F21-12 identical canonical structure → identical hash", () => {
  test("the contentHash equals an independent canonical sha256", () => {
    const r = normalize();
    const independent = createHash("sha256")
      .update(canonicalJson({ kind: r.ir.payload.kind, nodes: r.ir.payload.nodes, edges: r.ir.payload.edges }))
      .digest("hex");
    assert.equal(independent, r.ir.payload.contentHash);
  });
});

test.describe("F21-13 canonical order independent of input order", () => {
  test("reversed input arrays normalize to the same sorted IR + hash", () => {
    const base = normalize();
    const rev = input({ nodes: [...INPUT.nodes].reverse(), edges: [...INPUT.edges].reverse() });
    const r = normalize(rev);
    assert.deepStrictEqual(r.ir.payload.nodes, base.ir.payload.nodes);
    assert.deepStrictEqual(r.ir.payload.edges, base.ir.payload.edges);
    assert.equal(r.ir.payload.contentHash, base.ir.payload.contentHash);
    assert.equal(r.ir.irId, base.ir.irId);
  });
  test("attribute key order does not affect the hash", () => {
    const p1 = input({ nodes: [{ nodeId: "a", nodeType: "ENTITY", attributes: { x: 1, y: 2 } }], edges: [] });
    const p2 = input({ nodes: [{ nodeId: "a", nodeType: "ENTITY", attributes: { y: 2, x: 1 } }], edges: [] });
    assert.equal(normalize(p1).ir.payload.contentHash, normalize(p2).ir.payload.contentHash);
  });
});

test.describe("F21-14 input is not mutated", () => {
  test("normalization leaves the input byte-identical", () => {
    const i = clone(INPUT);
    const snapshot = JSON.stringify(i);
    normalize(i);
    assert.equal(JSON.stringify(i), snapshot);
  });
  test("the output does not alias the input provenance object", () => {
    const i = clone(INPUT);
    const r = normalize(i);
    assert.notEqual(r.ir.provenance, i.provenance);
    assert.deepStrictEqual(r.ir.provenance, i.provenance);
  });
});

test.describe("F21-15 external mutation after construction has no retroactive effect", () => {
  test("the returned IR is deep-frozen", () => {
    const r = normalize();
    assert.throws(() => {
      r.ir.payload.nodes[0].nodeId = "hacked";
    }, TypeError);
  });
  test("a detached clone tampered at the content level is caught by the hash", () => {
    const r = normalize();
    const t = structuredClone(r.ir);
    t.payload.nodes[0].nodeId = "zz-tampered";
    const v = C.validateGraphIr(t);
    assert.equal(v.ok, false);
    assert.ok(v.issues.some((i) => i.code === "GRAPH_HASH_MISMATCH"));
  });
});

test.describe("F21-16 provenance is conserved", () => {
  test("the IR carries the caller provenance (deep-equal, cloned)", () => {
    const r = normalize();
    assert.deepStrictEqual(r.ir.provenance, INPUT.provenance);
    assert.notEqual(r.ir.provenance, INPUT.provenance);
  });
  test("missing provenance is refused (F16 single authority)", () => {
    const i = clone(INPUT);
    delete i.provenance;
    const r = normalize(i);
    assert.equal(r.ok, false);
    assert.ok(hasCode(r, "GI_PROVENANCE_INVALID"));
  });
});

test.describe("F21-17 UNKNOWN is preserved, never invented", () => {
  test("an UNKNOWN-provenance root self-identifies the normalizer", () => {
    const i = input({ provenance: prov({ provider: C.UNKNOWN, model: C.UNKNOWN, modelVersion: C.UNKNOWN }) });
    const r = normalize(i);
    assert.equal(r.ir.provider, C.GRAPH_ENGINE_PROVIDER);
    assert.equal(r.ir.model, C.GRAPH_ENGINE_MODEL);
    assert.equal(r.ir.modelVersion, C.GRAPH_VALIDATOR_VERSION);
  });
  test("a declared provider is echoed verbatim (no overwrite, no invention)", () => {
    const r = normalize();
    assert.equal(r.ir.provider, "graph-author");
  });
  test("absent createdAt → UNKNOWN and no clock is touched", () => {
    const i = clone(INPUT);
    delete i.createdAt;
    const realNow = Date.now;
    let called = 0;
    Date.now = () => {
      called += 1;
      return realNow();
    };
    try {
      const r = normalize(i);
      assert.equal(r.ir.createdAt, C.UNKNOWN);
    } finally {
      Date.now = realNow;
    }
    assert.equal(called, 0);
  });
  test("root confidence stays null (never aggregated/invented)", () => {
    assert.equal(normalize().ir.confidence, null);
  });
});

test.describe("F21-18 supported version", () => {
  test("irVersion '1' validates", () => {
    assert.equal(C.validateGraphIr(minimalGraphRoot({}, { irVersion: "1" })).ok, true);
  });
});

test.describe("F21-19 unknown version is rejected", () => {
  test("an unsupported irVersion fails closed via the F17 authority", () => {
    const r = C.validateGraphIr(minimalGraphRoot({}, { irVersion: "2" }));
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.includes("IR_SCHEMA_VERSION_UNSUPPORTED")));
  });
});

test.describe("F21-20 validation without network", () => {
  test("graph.ts performs no network IO (static)", () => {
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|axios|node:http|node:https|node:net|node:dns/.test(GRAPH_PURE));
  });
  test("a poisoned fetch cannot alter normalization or validation", () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = () => {
      throw new Error("network must never be used by the graph plane");
    };
    try {
      const r = normalize();
      assert.equal(r.ok, true);
      assert.equal(C.validateGraphIr(r.ir).ok, true);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

test.describe("F21-21 validation without filesystem", () => {
  test("graph.ts touches no fs/path/os/env (static)", () => {
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|process\.env|DATABASE_URL/.test(GRAPH_PURE));
  });
  test("import surface is exactly the existing contract authorities", () => {
    const imports = [...new Set([...GRAPH_PURE.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))].sort();
    assert.deepStrictEqual(imports, ["./context.js", "./intelligence.js", "./validator.js"]);
  });
});

test.describe("F21-22 validation without clock or randomness", () => {
  test("graph.ts uses no clock/random source (static)", () => {
    assert.ok(!/Math\.random|randomUUID|new Date\(|Date\.now\(|performance\.now\(/.test(GRAPH_PURE));
  });
  test("a poisoned Date.now cannot change the byte-identical output", () => {
    const base = normalize();
    const realNow = Date.now;
    Date.now = () => 123456789;
    try {
      const r = normalize();
      assert.equal(JSON.stringify(r.ir), JSON.stringify(base.ir));
    } finally {
      Date.now = realNow;
    }
  });
});

test.describe("F21-23 validation without an AI provider", () => {
  test("graph.ts references no provider/gateway/ollama symbol (static)", () => {
    assert.ok(!/OllamaProvider|AIGateway|ResourceGovernor|decideAdmission|runControlledInference|11434|ollama|gateway/i.test(GRAPH_PURE));
  });
  test("a caller-declared provider name is inert echoed data, not an invocation", () => {
    const r = normalize(input({ provenance: prov({ provider: "some-vision-model" }) }));
    assert.equal(r.ir.provider, "some-vision-model");
    assert.equal(r.ok, true);
  });
});

test.describe("F21-24 cycle accepted when the kind allows it", () => {
  test("a cyclic WORKFLOW graph normalizes and validates", () => {
    const cyc = input({
      kind: "WORKFLOW",
      nodes: [{ nodeId: "a", nodeType: "STATE" }, { nodeId: "b", nodeType: "STATE" }],
      edges: [
        { sourceId: "a", targetId: "b", relationType: "TRANSITION" },
        { sourceId: "b", targetId: "a", relationType: "TRANSITION" },
      ],
    });
    const r = normalize(cyc);
    assert.equal(r.ok, true);
    assert.equal(C.validateGraphIr(r.ir).ok, true);
  });
  test("a cyclic STATE graph is legitimate, not refused", () => {
    const cyc = input({
      kind: "STATE",
      nodes: [{ nodeId: "s1", nodeType: "STATE" }, { nodeId: "s2", nodeType: "STATE" }],
      edges: [
        { sourceId: "s1", targetId: "s2", relationType: "TRANSITION" },
        { sourceId: "s2", targetId: "s1", relationType: "TRANSITION" },
      ],
    });
    assert.equal(normalize(cyc).ok, true);
  });
});

test.describe("F21-25 cycle refused when a specific constraint forbids it", () => {
  test("a cyclic GANTT graph is refused at normalization", () => {
    const gantt = input({
      kind: "GANTT",
      nodes: [{ nodeId: "a", nodeType: "ACTION" }, { nodeId: "b", nodeType: "ACTION" }],
      edges: [
        { sourceId: "a", targetId: "b", relationType: "DEPENDENCY" },
        { sourceId: "b", targetId: "a", relationType: "DEPENDENCY" },
      ],
    });
    const r = normalize(gantt);
    assert.equal(r.ok, false);
    assert.ok(hasCode(r, "GRAPH_CYCLE_FORBIDDEN"));
  });
  test("the validator also refuses a cyclic GANTT payload", () => {
    const nodes = [{ nodeId: "a", nodeType: "ACTION" }, { nodeId: "b", nodeType: "ACTION" }];
    const edges = [
      { edgeId: "e1", sourceId: "a", targetId: "b", relationType: "DEPENDENCY" },
      { edgeId: "e2", sourceId: "b", targetId: "a", relationType: "DEPENDENCY" },
    ];
    const r = C.validateGraphIr(minimalGraphRoot({ kind: "GANTT", nodes, edges, contentHash: C.hashContent({ kind: "GANTT", nodes, edges }) }));
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "GRAPH_CYCLE_FORBIDDEN"));
  });
  test("an ACYCLIC GANTT graph is accepted (policy is not a blanket ban)", () => {
    const gantt = input({
      kind: "GANTT",
      nodes: [{ nodeId: "a", nodeType: "ACTION" }, { nodeId: "b", nodeType: "ACTION" }],
      edges: [{ sourceId: "a", targetId: "b", relationType: "DEPENDENCY" }],
    });
    assert.equal(normalize(gantt).ok, true);
  });
});

test.describe("F21-26 no second IR authority", () => {
  test("exactly one KelyosIr definition across the whole vNext tree", () => {
    const definers = tsFiles(SRC).filter((f) => /interface\s+KelyosIr\b/.test(readFileSync(f, "utf8")));
    assert.equal(definers.length, 1);
    assert.ok(definers[0].replace(/\\/g, "/").endsWith("contracts/src/intelligence.ts"));
  });
  test("GraphIr is an Omit alias, never a second root interface", () => {
    assert.ok(!/\binterface\s+GraphIr\b/.test(GRAPH_PURE), "no GraphIr interface may exist");
    assert.match(GRAPH_PURE, /Omit<KelyosIr/, "GraphIr must narrow the single root via Omit");
  });
});

test.describe("F21-27 no second root validator", () => {
  test("exactly one validateIr export across the whole vNext tree", () => {
    const validators = tsFiles(SRC).filter((f) => /export\s+function\s+validateIr\b/.test(readFileSync(f, "utf8")));
    assert.equal(validators.length, 1);
    assert.ok(validators[0].replace(/\\/g, "/").endsWith("contracts/src/validator.ts"));
  });
  test("graph.ts composes validateIr and defines no root validator/class", () => {
    assert.match(GRAPH_PURE, /import\s*\{[^}]*validateIr[^}]*\}\s*from\s*"\.\/validator\.js"/s, "graph.ts must compose validateIr");
    assert.ok(!/export\s+function\s+validate(Ir|KelyosIr)\b/.test(GRAPH_PURE), "graph.ts must not redeclare a root validator");
    assert.ok(!/\bclass\s+\w*Validator\b/.test(GRAPH_PURE), "no heavyweight validator class in graph.ts");
  });
});
