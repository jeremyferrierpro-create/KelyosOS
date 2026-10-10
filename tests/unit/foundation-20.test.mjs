// FOUNDATION-20 — Vision / Design Engine Foundation tests.
// Mission §20: F20-01..F20-24, adapted to what the audit and the
// implementation actually demonstrate — never padded.
// Everything proven here is CONTRACT-PROVEN / PROVEN at unit level ONLY:
// a synthetic VisualAnalysis fixture proves the contract and the deterministic
// normalizer; it does NOT prove that any vision model understands an image
// (§23 — the classification is honest in FOUNDATION-20-REPORT.md).

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as C from "../../packages/contracts/dist/index.js";

const SRC = fileURLToPath(new URL("../../packages/", import.meta.url));
const DESIGN_SRC = readFileSync(SRC + "contracts/src/design.ts", "utf8");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const DESIGN_PURE = strip(DESIGN_SRC);

// Provenance de référence : provider déclaré, model/modelVersion UNKNOWN —
// le normalizer doit faire l'écho (§11 : rien n'est inventé).
const prov = (over = {}) =>
  C.makeProvenance({
    source: "unit-fixture",
    provider: "vision-analyzer",
    model: C.UNKNOWN,
    modelVersion: C.UNKNOWN,
    promptVersion: C.UNKNOWN,
    createdAt: "2026-01-01T00:00:00Z",
    confidence: null,
    ...over,
  });

const geo = (x, y, width, height) => ({ x, y, width, height });

const EL_FRAME = { elementId: "frame-main", category: "FRAME", geometry: geo(0, 0, 375, 120), style: { fill: "#ffffff" } };
const EL_TITLE = { elementId: "text-title", parentId: "frame-main", category: "TEXT", geometry: geo(16, 24, 200, 24), text: "Bonjour", style: { fontSize: 16, fontWeight: 700 } };
const EL_LOGO = { elementId: "icon-logo", parentId: "frame-main", category: "ICON", geometry: geo(320, 24, 40, 40), confidence: 0.8 };
const EL_BTN = { elementId: "control-cta", category: "CONTROL", geometry: geo(16, 80, 343, 48), style: { fill: "#0a84ff", cornerRadius: 12 }, confidence: null };

// Analyse valide plate (children referencing parents by id — VisualAnalysis ≠ DesignIR, §12).
const ANALYSIS = {
  analysisId: "va-001",
  viewport: { width: 375, height: 812, unit: "PX" },
  orientation: "PORTRAIT",
  elements: [EL_FRAME, EL_TITLE, EL_LOGO, EL_BTN],
  provenance: prov(),
  createdAt: "2026-01-01T00:00:00Z",
};

const clone = (v) => structuredClone(v);
const analysis = (over = {}) => ({ ...clone(ANALYSIS), ...over });
const normalize = (a = ANALYSIS, opts = {}) => C.normalizeVisualAnalysis(a, opts);

/** Canonical JSON indépendant (cl triées) pour re-hasher sans faire confiance
 *  à l'autorité F18 — preuve croisée de déterminisme du hash (§10). */
function canonicalJson(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(canonicalJson).join(",") + "]";
  return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canonicalJson(v[k])).join(",") + "}";
}

/** Enveloppe DesignIR minimale construite À LA MAIN (F20-02) : le hash est
 *  recalculé via la SEULE autorité canonique F18 (réutilisation démontrée). */
function minimalRoot(payloadOver = {}, rootOver = {}) {
  const viewport = payloadOver.viewport ?? { width: 100, height: 100, unit: "PX" };
  const roots = payloadOver.roots ?? [
    { elementId: "root-1", category: "FRAME", children: [{ elementId: "leaf-1", category: "TEXT", text: "ok", children: [] }] },
  ];
  const orientation = payloadOver.orientation;
  const payload = {
    viewport,
    ...(orientation !== undefined ? { orientation } : {}),
    roots,
    // Même objet de hachage que l'autorité interne : orientation ABSENT ou
    // null pinent sur la même valeur canonique null.
    contentHash: C.hashContent({ viewport, orientation: orientation ?? null, roots }),
    ...payloadOver,
    ...(orientation !== undefined ? { orientation } : {}),
  };
  const provenance = rootOver.provenance ?? prov();
  const base = {
    irVersion: "1",
    irType: "DESIGN",
    irId: "design-test-1",
    payload,
    sourceIds: ["va-hand-1"],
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

test.describe("F20-01 minimal valid DesignIR construction", () => {
  test("the F20 contract surface is exported by @kelyos/contracts", () => {
    for (const name of [
      "validateDesignIr", "validateVisualAnalysis", "normalizeVisualAnalysis",
      "DESIGN_ERROR_CODES", "DESIGN_CATEGORIES", "DESIGN_VIEWPORT_UNITS",
      "DESIGN_VALIDATOR_VERSION", "DESIGN_ENGINE_PROVIDER", "DESIGN_ENGINE_MODEL",
      "DESIGN_MAX_ELEMENTS", "DESIGN_MAX_DEPTH",
    ]) {
      assert.ok(name in C, `missing export: ${name}`);
    }
  });
  test("DESIGN is an additive irType on the SINGLE root, not a new root", () => {
    assert.ok(C.IR_TYPES.includes("DESIGN"));
    // design.ts ne déclare AUCUNE seconde racine : le type racine est importé.
    assert.equal((DESIGN_PURE.match(/interface KelyosIr/g) || []).length, 0);
    assert.match(DESIGN_PURE, /import type \{ KelyosIr/, "design.ts imports the single root");
  });
  test("normalization of a valid analysis produces a DESIGN root with a nested tree", () => {
    const res = normalize();
    assert.equal(res.ok, true, JSON.stringify(res.issues));
    const ir = res.ir;
    assert.equal(ir.irType, "DESIGN");
    assert.equal(ir.irVersion, "1");
    assert.ok(ir.irId.startsWith("design_"));
    assert.equal(ir.validationStatus, "UNVALIDATED", "the normalizer never self-certifies");
    assert.equal(ir.confidence, null, "root confidence is never aggregated into a fabricated number");
    assert.deepEqual(ir.sourceIds, ["va-001"], "the analysis is the IR source");
    const frame = ir.payload.roots.find((e) => e.elementId === "frame-main");
    assert.deepEqual(frame.children.map((c) => c.elementId), ["icon-logo", "text-title"], "parentId references became nested children");
    assert.deepEqual(ir.payload.roots.map((e) => e.elementId), ["control-cta", "frame-main"], "roots sorted deterministically");
  });
  test("unknown/absent observations stay absent — geometry/text never invented", () => {
    const bare = analysis();
    delete bare.orientation;
    const res = normalize({ ...bare, elements: [{ elementId: "bare-1", category: "TEXT" }] });
    assert.equal(res.ok, true, JSON.stringify(res.issues));
    const el = res.ir.payload.roots[0];
    assert.ok(!("geometry" in el), "absent geometry stays absent (§13)");
    assert.ok(!("style" in el), "absent style stays absent");
    assert.ok(!("orientation" in res.ir.payload), "absent orientation stays absent, never derived");
  });
  test("an empty analysis is refused, never fabricated as an empty design", () => {
    const res = normalize(analysis({ elements: [] }));
    assert.equal(res.ok, false);
    assert.deepEqual(res.issues.map((i) => i.code), ["NORMALIZE_NO_ELEMENTS"]);
  });
});

test.describe("F20-02 validation of a valid DesignIR", () => {
  test("hand-built valid root validates through the composed chain", () => {
    const r = C.validateDesignIr(minimalRoot());
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(r.validatorVersion, "f20.1");
  });
  test("normalized IR validates through the document-independent design layer AND the root authority", () => {
    const ir = normalize().ir;
    assert.equal(C.validateDesignIr(ir).ok, true);
    // Le root validateur unique accepte aussi cette racine : la spécialisation
    // n'a jamais exigé de contourner l'autorité F17.
    assert.equal(C.validateIr(ir).ok, true);
  });
  test("contentHash is bound to the canonical {viewport, orientation, roots} content", () => {
    const p = normalize().ir.payload;
    const expected = C.hashContent({ viewport: p.viewport, orientation: p.orientation ?? null, roots: p.roots });
    assert.equal(p.contentHash, expected);
  });
  test("declared orientation must cohere with the viewport — never silently derived", () => {
    const bad = minimalRoot({ orientation: "LANDSCAPE" }); // 100x100 contredit LANDSCAPE
    const r = C.validateDesignIr(bad);
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.startsWith("DESIGN_VIEWPORT_INCOHERENT")), JSON.stringify(r.errors));
  });
  test("an absent orientation is accepted without inventing one", () => {
    const sq = minimalRoot({ viewport: { width: 100, height: 100, unit: "PX" } });
    assert.equal(C.validateDesignIr(sq).ok, true);
  });
});

test.describe("F20-03 invalid type/structure rejected", () => {
  test("null / non-object / array roots are refused", () => {
    for (const bad of [null, undefined, "design", 42, []]) {
      const r = C.validateDesignIr(bad);
      assert.equal(r.ok, false, String(bad));
    }
    assert.ok(C.validateDesignIr(null).errors.some((e) => e.startsWith("IR_NOT_OBJECT")));
  });
  test("wrong irType → DESIGN_TYPE_MISMATCH ; the discriminant stays owned by the root authority", () => {
    const r = C.validateDesignIr(minimalRoot({}, { irType: "TEXT" }));
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.startsWith("DESIGN_TYPE_MISMATCH")));
    // "TEXT" est valide À LA RACINE : c'est la couche design qui le refuse.
    assert.ok(!r.errors.some((e) => /irType/.test(e) && e.startsWith("IR_BASE_STRUCTURE_INVALID")), "no duplicate irType authority");
    // Une valeur hors de l'enum reste monopolistique de l'autorité F16.
    const r2 = C.validateDesignIr(minimalRoot({}, { irType: "WIDGET" }));
    assert.ok(r2.errors.some((e) => e.startsWith("IR_BASE_STRUCTURE_INVALID")), "the single root authority still owns the enum");
  });
  test("non-object payload refused", () => {
    const r = C.validateDesignIr(minimalRoot({ viewport: null }));
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.startsWith("DESIGN_VIEWPORT_INVALID")));
  });
  test("unsupported viewport unit refused, explicit code", () => {
    const r = C.validateDesignIr(minimalRoot({ viewport: { width: 10, height: 10, unit: "REM" } }));
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.startsWith("DESIGN_UNIT_UNSUPPORTED")));
  });
  test("tampered contentHash refused (DESIGN_HASH_MISMATCH) and malformed hash refused", () => {
    const tampered = minimalRoot();
    tampered.payload = { ...tampered.payload, viewport: { ...tampered.payload.viewport, width: 101 } };
    const r = C.validateDesignIr(tampered);
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.startsWith("DESIGN_HASH_MISMATCH")));
    const r2 = C.validateDesignIr(minimalRoot({ contentHash: "not-a-hash" }));
    assert.ok(r2.errors.some((e) => e.startsWith("DESIGN_HASH_INVALID")));
  });
  test("normalized IR with tampered payload fails through the same composed entry", () => {
    const ir = clone(normalize().ir);
    // structurellement valide mais HORS contenu hashé : le hash canonique est
    // recalculé et ne correspond plus — le lien hash↔contenu est une garde réelle.
    ir.payload = { ...ir.payload, viewport: { ...ir.payload.viewport, width: 999 } };
    const r = C.validateDesignIr(ir);
    assert.equal(r.ok, false, "a bypass that mutates a normalized tree is caught by the hash binding");
    assert.ok(r.errors.some((e) => e.startsWith("DESIGN_HASH_MISMATCH")), JSON.stringify(r.errors));
  });
});

test.describe("F20-04 duplicate element ids rejected", () => {
  test("duplicate ids in a VisualAnalysis → NORMALIZE_DUPLICATE_ID", () => {
    // clones PROFONDS : la SEULE autorité F16 isSerializable traite une
    // référence partagée comme un cycle, donc chaque élément doit être une
    // copie indépendante pour atteindre la vérification d'identifiants.
    const res = normalize(analysis({ elements: [structuredClone(EL_FRAME), structuredClone(EL_TITLE), structuredClone(EL_TITLE)] }));
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "NORMALIZE_DUPLICATE_ID"), JSON.stringify(res.issues));
  });
  test("a shared element reference is refused as non-serializable (cycle policy)", () => {
    const shared = structuredClone(EL_TITLE);
    const res = normalize(analysis({ elements: [EL_FRAME, shared, shared] }));
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "VA_NOT_SERIALIZABLE"), JSON.stringify(res.issues));
  });
  test("duplicate ids inside a hand-built DesignIR payload → DESIGN_DUPLICATE_ID", () => {
    const roots = [
      { elementId: "dup", category: "FRAME", children: [{ elementId: "dup", category: "TEXT", text: "a", children: [] }] },
    ];
    const r = C.validateDesignIr(minimalRoot({ roots }));
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.startsWith("DESIGN_DUPLICATE_ID")));
  });
});

test.describe("F20-05 unknown parent reference rejected", () => {
  test("parentId pointing at a non-existent element → NORMALIZE_PARENT_UNKNOWN", () => {
    const res = normalize(analysis({ elements: [EL_TITLE] })); // parent frame-main absent
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "NORMALIZE_PARENT_UNKNOWN"));
  });
  test("the reference check is fail-closed: nothing is re-rooted silently", () => {
    const res = normalize(analysis({ elements: [EL_FRAME, { ...EL_TITLE, parentId: "ghost" }] }));
    assert.equal(res.ok, false);
    assert.ok(res.issues.every((i) => i.code === "NORMALIZE_PARENT_UNKNOWN"), JSON.stringify(res.issues));
  });
});

test.describe("F20-06 parent/child cycle rejected", () => {
  test("direct cycle → NORMALIZE_CYCLE, deterministic path", () => {
    const res = normalize(analysis({
      elements: [
        { elementId: "a", parentId: "b", category: "FRAME" },
        { elementId: "b", parentId: "a", category: "FRAME" },
      ],
    }));
    assert.equal(res.ok, false);
    const cyc = res.issues.filter((i) => i.code === "NORMALIZE_CYCLE");
    assert.ok(cyc.length > 0);
    assert.ok(cyc.every((i) => /cyclic/.test(i.message)));
  });
  test("self-parent is a cycle", () => {
    const res = normalize(analysis({ elements: [{ elementId: "s", parentId: "s", category: "SHAPE" }] }));
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "NORMALIZE_CYCLE"));
  });
  test("nested DesignIR tree makes multiple contradictory parents structurally impossible", () => {
    // Un enfant n'existe que dans le tableau children de SON parent : la forme
    // imbriquée ne peut pas porter deux parents — l'invariant §9 tient par
    // construction, pas seulement par vérification.
    const ir = normalize().ir;
    const paths = [];
    const walk = (e, p) => { paths.push(e.elementId + "@" + p); e.children.forEach((c) => walk(c, p + "/" + e.elementId)); };
    ir.payload.roots.forEach((r) => walk(r, ""));
    const ids = paths.map((s) => s.split("@")[0]);
    assert.equal(new Set(ids).size, ids.length, "every element appears exactly once in the tree");
  });
});

test.describe("F20-07 invalid geometry rejected", () => {
  test("non-object / missing fields / negative dimensions refused", () => {
    const cases = [
      { geometry: null, why: "null" },
      { geometry: { x: 0, y: 0 }, why: "missing width/height" },
      { geometry: { x: 0, y: 0, width: -1, height: 10 }, why: "negative width" },
      { geometry: { x: 0, y: 0, width: "10", height: 10 }, why: "string dimension" },
    ];
    for (const c of cases) {
      const res = normalize(analysis({ elements: [{ elementId: "g", category: "SHAPE", ...c }] }));
      assert.equal(res.ok, false, c.why);
      assert.ok(res.issues.some((i) => i.code === "VA_GEOMETRY_INVALID"), `${c.why} → ${JSON.stringify(res.issues)}`);
    }
  });
  test("the DesignIR layer refuses geometry with its own code", () => {
    const roots = [{ elementId: "g", category: "SHAPE", geometry: { x: 0, y: 0, width: -5, height: 5 }, children: [] }];
    const r = C.validateDesignIr(minimalRoot({ roots }));
    assert.ok(r.errors.some((e) => e.startsWith("DESIGN_GEOMETRY_INVALID")));
  });
  test("invalid style primitives refused (hex color, opacity range, fontWeight)", () => {
    for (const style of [{ fill: "red" }, { fill: "#FFF" }, { opacity: 2 }, { fontWeight: 0 }, { fontSize: -3 }]) {
      const res = normalize(analysis({ elements: [{ elementId: "s", category: "SHAPE", style }] }));
      assert.equal(res.ok, false, JSON.stringify(style));
      assert.ok(res.issues.some((i) => i.code === "VA_STYLE_INVALID"), JSON.stringify(style));
    }
  });
  test("an unknown category is refused, never coerced to OTHER", () => {
    const res = normalize(analysis({ elements: [{ elementId: "c", category: "WIDGET" }] }));
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "VA_ELEMENT_INVALID"));
  });
});

test.describe("F20-08 NaN / Infinity rejected", () => {
  test("NaN and ±Infinity refused in every geometry dimension, both layers", () => {
    for (const poison of [NaN, Infinity, -Infinity]) {
      const label = String(poison);
      const viaAnalysis = normalize(analysis({ elements: [{ elementId: "p", category: "SHAPE", geometry: { x: 0, y: 0, width: poison, height: 10 } }] }));
      assert.equal(viaAnalysis.ok, false, `${label} in analysis`);
      const roots = [{ elementId: "p", category: "SHAPE", geometry: { x: poison, y: 0, width: 10, height: 10 }, children: [] }];
      const viaIr = C.validateDesignIr(minimalRoot({ roots }));
      assert.equal(viaIr.ok, false, `${label} in IR payload`);
      assert.ok(viaIr.errors.some((e) => e.startsWith("DESIGN_GEOMETRY_INVALID") && /NaN\/Infinity/.test(e)), `${label}: ${JSON.stringify(viaIr.errors)}`);
    }
  });
  test("NaN/Infinity refused in viewport and style too", () => {
    const vp = C.validateVisualAnalysis(analysis({ viewport: { width: NaN, height: 100, unit: "PX" } }));
    assert.equal(vp.ok, false);
    const st = C.validateVisualAnalysis(analysis({ elements: [{ elementId: "s", category: "SHAPE", style: { opacity: NaN } }] }));
    assert.equal(st.ok, false);
  });
  test("JSON serialization of a poisoned payload cannot smuggle non-determinism", () => {
    // Garde double : Number.isFinite refuse Infinity/NaN À LA VALIDATION, et
    // l'autorité canonique F18 refuse undefined/fonctions/cycles. Un Infinity
    // survivrait techniquement à JSON.stringify (=null) : c'est précisément
    // pourquoi la garde structurelle finie est OBLIGATOIRE et vérifiée ici.
    const roots = [{ elementId: "p", category: "SHAPE", geometry: { x: 0, y: 0, width: 10, height: Infinity }, children: [] }];
    const r = C.validateDesignIr(minimalRoot({ roots }));
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.startsWith("DESIGN_GEOMETRY_INVALID")), JSON.stringify(r.errors));
    assert.throws(() => C.hashContent({ viewport: { width: 1, height: 1, unit: "PX" }, roots, bad: undefined }), /CONTEXT_NOT_SERIALIZABLE/);
  });
});

test.describe("F20-09 deterministic order", () => {
  test("input element order does not change the canonical output", () => {
    const a1 = normalize(analysis({ elements: [EL_BTN, EL_TITLE, EL_FRAME, EL_LOGO] }));
    const a2 = normalize(analysis({ elements: [EL_FRAME, EL_LOGO, EL_TITLE, EL_BTN] }));
    assert.equal(a1.ok, true, JSON.stringify(a1.issues));
    assert.equal(a2.ok, true, JSON.stringify(a2.issues));
    assert.equal(JSON.stringify(a1.ir), JSON.stringify(a2.ir), "same set, any insertion order → byte-identical IR");
  });
  test("sibling order is code-point, not locale-dependent", () => {
    const res = normalize(analysis({
      elements: [
        { elementId: "b-frame", category: "FRAME" },
        { elementId: "A-frame", category: "FRAME" },
        { elementId: "a-frame", category: "FRAME" },
      ],
    }));
    assert.deepEqual(res.ir.payload.roots.map((e) => e.elementId), ["A-frame", "a-frame", "b-frame"], "sort() code-point: uppercase before lowercase, locale-free");
  });
  test("roots and children arrays are explicit ordered arrays after freeze", () => {
    const ir = normalize().ir;
    assert.ok(Array.isArray(ir.payload.roots));
    const frame = ir.payload.roots.find((e) => e.children.length > 0);
    assert.deepEqual(frame.children.map((c) => c.elementId), [...frame.children.map((c) => c.elementId)].sort());
  });
});

test.describe("F20-10 deterministic hash / canonicalization", () => {
  test("hash is recomputed with an independent sha256 over key-sorted JSON", () => {
    const p = normalize().ir.payload;
    const canon = createHash("sha256").update(canonicalJson({ viewport: p.viewport, orientation: p.orientation ?? null, roots: p.roots })).digest("hex");
    assert.equal(p.contentHash, canon);
  });
  test("object key insertion order never changes the hash", () => {
    const viewport = { height: 100, unit: "PX", width: 100 }; // ordre inversé
    const roots = [{ category: "FRAME", elementId: "r", children: [] }];
    const h1 = C.hashContent({ orientation: null, roots, viewport });
    const h2 = C.hashContent({ viewport: { width: 100, height: 100, unit: "PX" }, roots, orientation: null });
    assert.equal(h1, h2);
    // La validation accepte une racine dont les clés sont dans un ordre arbitraire.
    assert.equal(C.validateDesignIr(minimalRoot({ viewport: { height: 100, unit: "PX", width: 100 } })).ok, true);
  });
  test("any observed content change flips the hash (binding, not decoration)", () => {
    const a = normalize();
    const b = normalize(analysis({ elements: [EL_FRAME, { ...EL_TITLE, text: "Au revoir" }, EL_LOGO, EL_BTN] }));
    assert.notEqual(a.ir.payload.contentHash, b.ir.payload.contentHash);
    assert.notEqual(a.ir.irId, b.ir.irId, "content-derived identity follows the content");
  });
  test("identity is content-derived, never filename/time/random-bound", () => {
    const ir = normalize().ir;
    assert.equal(ir.irId, `design_${ir.payload.contentHash.slice(0, 16)}`);
  });
});

test.describe("F20-11 mutation after construction has no retroactive effect", () => {
  test("the returned IR object graph is deep-frozen", () => {
    const ir = normalize().ir;
    assert.ok(Object.isFrozen(ir));
    assert.ok(Object.isFrozen(ir.payload));
    assert.ok(Object.isFrozen(ir.payload.roots));
    assert.ok(Object.isFrozen(ir.payload.roots[0].children));
    assert.throws(() => { ir.payload.viewport.width = 9999; }, TypeError, "strict-mode write on frozen viewport throws");
    assert.throws(() => { ir.validationStatus = "VALIDATED"; }, TypeError, "self-certification by mutation is impossible");
  });
  test("detached clones may mutate, the original IR keeps validating", () => {
    const ir = normalize().ir;
    const copy = structuredClone(ir);
    copy.payload.roots.push({ elementId: "sneaky", category: "TEXT", text: "x", children: [] });
    assert.equal(C.validateDesignIr(copy).ok, false, "the tampered clone is refused (hash binding)");
    assert.equal(C.validateDesignIr(ir).ok, true, "the original is untouched");
  });
});

test.describe("F20-12 original input is never mutated", () => {
  test("normalizeVisualAnalysis leaves the analysis byte-identical", () => {
    const input = analysis();
    const before = JSON.stringify(input);
    const res = normalize(input);
    assert.equal(res.ok, true);
    assert.equal(JSON.stringify(input), before, "no silent repair could rewrite the caller's analysis");
    // L'IR ne partage AUCUNE référence mutabilité avec l'entrée (hors strings).
    res.ir.payload.roots[0]; // gel vérifié en F20-11 — aucune écriture ici.
    assert.notEqual(res.ir.payload.roots[0].geometry, input.elements[0].geometry, "nested objects are clones, never shared references");
  });
});

test.describe("F20-13 provenance is conserved", () => {
  test("the IR carries an equal-but-detached copy of the F16 provenance", () => {
    const input = analysis();
    const ir = normalize(input).ir;
    assert.deepEqual(ir.provenance, input.provenance);
    assert.notEqual(ir.provenance, input.provenance, "structuredClone: no shared mutable reference");
    const pv = C.validateProvenance(ir.provenance);
    assert.equal(pv.ok, true, "the single F16 authority still owns the provenance");
  });
  test("an analysis without provenance is refused — never defaulted", () => {
    const bad = analysis();
    delete bad.provenance;
    const res = normalize(bad);
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "VA_PROVENANCE_INVALID"));
  });
  test("a malformed provenance is rejected by the F16 authority through the design layer", () => {
    const bad = { ...analysis(), provenance: { not: "a provenance" } };
    const res = normalize(bad);
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "VA_PROVENANCE_INVALID" && /F16 authority/.test(i.message)));
  });
});

test.describe("F20-14 UNKNOWN is preserved", () => {
  test("UNKNOWN fields echo to the engine identity, declared fields survive", () => {
    const ir = normalize().ir;
    assert.equal(ir.provider, "vision-analyzer", "declared provider is echoed, not overwritten");
    assert.equal(ir.model, C.DESIGN_ENGINE_MODEL, "UNKNOWN model → engine self-identification only");
    assert.equal(ir.modelVersion, C.DESIGN_VALIDATOR_VERSION);
    assert.equal(C.validateDesignIr(ir).ok, true, "coherence by construction (F17 policy)");
  });
  test("fully-UNKNOWN provenance keeps traceable self-identification", () => {
    const ir = normalize(analysis({ provenance: prov({ provider: C.UNKNOWN, source: C.UNKNOWN }) })).ir;
    assert.equal(ir.provider, C.DESIGN_ENGINE_PROVIDER);
    assert.equal(ir.model, C.DESIGN_ENGINE_MODEL);
    assert.equal(ir.provenance.model, C.UNKNOWN, "the provenance itself is NOT rewritten");
  });
  test("absent createdAt becomes explicit UNKNOWN, never a clock value", () => {
    const input = analysis();
    delete input.createdAt;
    const saved = Date.now;
    let clockUsed = false;
    Date.now = () => { clockUsed = true; return saved.call(Date); };
    try {
      const ir = normalize(input).ir;
      assert.equal(ir.createdAt, C.UNKNOWN);
      assert.equal(clockUsed, false, "no clock access during normalization (§10)");
    } finally {
      Date.now = saved;
    }
  });
  test("per-element confidence estimates never become a fabricated root confidence", () => {
    const ir = normalize().ir;
    assert.equal(ir.confidence, null);
    const btn = ir.payload.roots.find((e) => e.elementId === "control-cta");
    assert.ok(!("confidence" in btn), "null estimate is dropped, not carried as a fake observation");
  });
});

test.describe("F20-15 supported IR version", () => {
  test("irVersion \"1\" is the supported schema, stamped by the layer", () => {
    const ir = normalize().ir;
    assert.equal(ir.irVersion, "1");
    assert.equal(C.validateDesignIr(ir).validatorVersion, "f20.1");
  });
  test("the F17 supported-version list is reused — no parallel version system (§15)", () => {
    assert.ok(C.SUPPORTED_IR_SCHEMA_VERSIONS.includes("1"));
  });
});

test.describe("F20-16 unknown IR version rejected fail-closed", () => {
  test("irVersion \"99\" → IR_SCHEMA_VERSION_UNSUPPORTED through the design layer", () => {
    const r = C.validateDesignIr(minimalRoot({}, { irVersion: "99" }));
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.startsWith("IR_SCHEMA_VERSION_UNSUPPORTED")));
  });
  test("absent irVersion → base structure refusal, no default applied", () => {
    const root = minimalRoot();
    delete root.irVersion;
    const r = C.validateDesignIr(root);
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.startsWith("IR_BASE_STRUCTURE_INVALID")));
  });
  test("root/provenance irVersion incoherence is still caught by the single authority", () => {
    const p = prov({ irVersion: "2" });
    const r = C.validateDesignIr(minimalRoot({}, { provenance: p }));
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.startsWith("IR_INCOHERENT_IR_VERSION")));
  });
});

test.describe("F20-17 validation without network", () => {
  test("static: no network primitive in the F20 module", () => {
    assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|axios|node:http|node:https|node:net|node:dns/.test(DESIGN_PURE), "no network IO");
  });
  test("dynamic: poisoned fetch cannot break validation or normalization", () => {
    const saved = globalThis.fetch;
    globalThis.fetch = () => { throw new Error("NETWORK USED BY DESIGN ENGINE"); };
    try {
      assert.equal(normalize().ok, true);
      assert.equal(C.validateDesignIr(minimalRoot()).ok, true);
    } finally {
      globalThis.fetch = saved;
    }
  });
});

test.describe("F20-18 validation without filesystem", () => {
  test("static: no fs/path/os/pg/env primitive, no fs-adjacent imports", () => {
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|from "pg"|DATABASE_URL|process\.env/.test(DESIGN_PURE));
    const imports = [...new Set([...DESIGN_PURE.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))];
    assert.deepEqual(imports.sort(), ["./context.js", "./intelligence.js", "./validator.js"], "the design layer depends ONLY on existing contract authorities (§5.4)");
  });
  test("path-like analysisId/elementIds are inert strings, never resolved", () => {
    const res = normalize(analysis({ elements: [{ elementId: "../../windows/system32", category: "TEXT", text: "x" }] }));
    assert.equal(res.ok, true, "the id is data, not a path — nothing is opened");
  });
});

test.describe("F20-19 validation without clock", () => {
  test("static: no clock/random primitive in the F20 module", () => {
    assert.ok(!/Math\.random|randomUUID|new Date\(|Date\.now\(|performance\.now\(/.test(DESIGN_PURE), "determinism (§10)");
  });
  test("dynamic: poisoned Date.now cannot change the output", () => {
    const saved = Date.now;
    Date.now = () => { throw new Error("CLOCK USED BY DESIGN ENGINE"); };
    try {
      const a = normalize();
      const b = normalize();
      assert.equal(a.ok, true);
      assert.equal(JSON.stringify(a.ir), JSON.stringify(b.ir));
    } finally {
      Date.now = saved;
    }
  });
});

test.describe("F20-20 validation without provider", () => {
  test("static: no vision/AI provider, gateway, governor or Figma reference", () => {
    assert.ok(!/OllamaProvider|AIGateway|ResourceGovernor|decideAdmission|provider\.infer|runControlledInference|11434|figma|FigJam/i.test(DESIGN_PURE), "no provider (§16), no Figma (§17)");
    assert.ok(!/child_process|execSync|eval\s*\(|new Function/.test(DESIGN_PURE), "no arbitrary execution (§26)");
    assert.ok(!/\bclass\s+\w*Validator\b/.test(DESIGN_PURE), "no heavyweight validator class (§5.4)");
  });
  test("the normalizer never requires a model: a caller-declared provider is inert data", () => {
    const ir = normalize(analysis({ provenance: prov({ provider: "llama-3.2-vision", model: "llama3.2-vision:11b", modelVersion: "q4_K_M" }) })).ir;
    assert.equal(ir.provider, "llama-3.2-vision", "declared identity is echoed, nothing is called");
  });
});

test.describe("F20-21 no secrets in errors or issues", () => {
  test("rejected values are echoed only as bounded tokens, never whole payloads", () => {
    const SECRET = "DATABASE_URL=postgres://super:secret@db:5432/prod\n".repeat(30);
    const res = normalize(analysis({ elements: [{ elementId: "x", category: SECRET }] }));
    assert.equal(res.ok, false);
    const joined = res.issues.map((i) => `${i.code} ${i.path} ${i.message}`).join("\n");
    assert.ok(!joined.includes("postgres://"), "error text never leaks the offending value");
    assert.ok(joined.length < 4000, "errors stay bounded, never a full input dump");
    assert.ok(!/DATABASE_URL|super:secret/.test(joined));
  });
  test("viewport invalid messages never interpolate raw non-string values", () => {
    const r = C.validateVisualAnalysis(analysis({ viewport: { width: "token:abc123", height: 100, unit: "PX" } }));
    assert.equal(r.ok, false);
    assert.ok(!r.errors.some((e) => e.includes("abc123")), JSON.stringify(r.errors));
  });
});

test.describe("F20-22 deterministic VisualAnalysis → DesignIR mapping", () => {
  test("same analysis twice → byte-identical IR", () => {
    const a = normalize();
    const b = normalize();
    assert.equal(JSON.stringify(a.ir), JSON.stringify(b.ir));
  });
  test("observed fields are carried verbatim; unobserved fields stay absent", () => {
    const ir = normalize().ir;
    const frame = ir.payload.roots.find((e) => e.elementId === "frame-main");
    assert.deepEqual(frame.geometry, { x: 0, y: 0, width: 375, height: 120 });
    assert.deepEqual(frame.style, { fill: "#ffffff" });
    const title = frame.children.find((e) => e.elementId === "text-title");
    assert.equal(title.text, "Bonjour");
    assert.ok(!("confidence" in title), "confidence is an analysis-layer estimate, not IR content");
  });
  test("the flat id-referenced analysis becomes a nested tree exactly once", () => {
    const ir = normalize().ir;
    const count = (els) => els.reduce((n, e) => n + 1 + count(e.children), 0);
    assert.equal(count(ir.payload.roots), 4, "all four elements, none duplicated, none lost");
  });
  test("mapping is stable across options: irId override only changes irId", () => {
    const base = normalize().ir;
    const named = normalize(ANALYSIS, { irId: "design-custom-1" }).ir;
    assert.equal(named.irId, "design-custom-1");
    assert.equal(named.payload.contentHash, base.payload.contentHash);
  });
});

test.describe("F20-23 invalid VisualAnalysis fails closed", () => {
  test("null / non-object / array inputs refused with structured issues, never throws", () => {
    for (const bad of [null, undefined, 42, "analysis", []]) {
      const res = C.normalizeVisualAnalysis(bad, {});
      assert.equal(res.ok, false, String(bad));
      assert.equal(res.ir, null);
      assert.ok(res.issues.length > 0);
    }
  });
  test("element objects of wrong shape refused with VA_ELEMENT_INVALID", () => {
    const res = normalize(analysis({ elements: [["tuple", "not", "object"]] }));
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "VA_ELEMENT_INVALID"));
  });
  test("non-serializable input (function member) refused", () => {
    const res = normalize(analysis({ extra: () => 1 }));
    assert.equal(res.ok, false, "a function-bearing input is determinism poison (§16 spirit)");
    assert.ok(res.issues.some((i) => i.code === "VA_NOT_SERIALIZABLE"));
  });
  test("over the structural ceiling is refused, never truncated", () => {
    const many = Array.from({ length: C.DESIGN_MAX_ELEMENTS + 1 }, (_, i) => ({ elementId: `e${i}`, category: "SHAPE" }));
    const res = normalize(analysis({ elements: many }));
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "NORMALIZE_LIMIT_EXCEEDED"));
  });
});

test.describe("F20-24 no second IR / validator authority", () => {
  const allSrc = [
    SRC + "contracts/src/intelligence.ts",
    SRC + "contracts/src/validator.ts",
    SRC + "contracts/src/document.ts",
    SRC + "contracts/src/design.ts",
    SRC + "core/src/document.ts",
  ];
  test("exactly one KelyosIr definition, in intelligence.ts", () => {
    for (const f of allSrc) {
      const defs = (strip(readFileSync(f, "utf8")).match(/\b(?:interface|type)\s+KelyosIr\s*[{=]/g) || []).length;
      assert.equal(defs, f.endsWith("intelligence.ts") ? 1 : 0, f);
    }
  });
  test("exactly one root validator function validateIr, in validator.ts", () => {
    for (const f of allSrc) {
      const defs = (strip(readFileSync(f, "utf8")).match(/export function validateIr\b/g) || []).length;
      assert.equal(defs, f.endsWith("validator.ts") ? 1 : 0, f);
    }
  });
  test("the DesignIR definition exists exactly once — as a payload narrowing, not a root", () => {
    const files = [...allSrc, SRC + "core/src/index.ts"];
    let defs = 0;
    for (const f of files) defs += (strip(readFileSync(f, "utf8")).match(/\b(?:interface|type)\s+DesignIr\s*[{=]/g) || []).length;
    assert.equal(defs, 1, "design.ts type DesignIr = Omit<KelyosIr,...> & {...} is an alias, the single definition");
    assert.match(DESIGN_PURE, /Omit<KelyosIr/, "the root is reused via Omit — proof of subordination");
  });
  test("validateDesignIr and normalizeVisualAnalysis each exist exactly once", () => {
    assert.equal((DESIGN_PURE.match(/export function validateDesignIr\b/g) || []).length, 1);
    assert.equal((DESIGN_PURE.match(/export function normalizeVisualAnalysis\b/g) || []).length, 1);
  });
  test("the design layer COMPOSES the authority statically (import is mandatory)", () => {
    assert.match(DESIGN_PURE, /import\s*\{[^}]*validateIr[^}]*\}\s*from\s*"\.\/validator\.js"/s, "design.ts must import validateIr");
    assert.match(DESIGN_PURE, /const root = validateIr\(input\)/, "validateDesignIr delegates the root envelope");
  });
  test("the barrel is the single external surface for the design contract", () => {
    const barrel = readFileSync(SRC + "contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s+"\.\/design\.js"/);
  });
});
