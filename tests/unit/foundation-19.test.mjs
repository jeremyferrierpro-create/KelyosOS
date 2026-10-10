// FOUNDATION-19 — Document Engine Foundation tests.
// Mission §18: F19-01..F19-16. Fixtures are minimal synthetic PDFs (§19).
// Everything proven here is CONTRACT-PROVEN / PROVEN at unit level only:
// a fixture PDF is NOT a production document and extraction breadth is
// honestly classified in FOUNDATION-19-REPORT.md (§25).

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as C from "../../packages/contracts/dist/index.js";
import * as CORE from "../../packages/core/dist/index.js";
import { buildPdf, FIX_PAGE1, FIX_MULTI, FIX_MULTI_REVERSED_KIDS } from "../fixtures/f19-fixtures.mjs";

const SRC = fileURLToPath(new URL("../../packages/", import.meta.url));
const CONTRACTS_DOC = readFileSync(SRC + "contracts/src/document.ts", "utf8");
const CORE_DOC = readFileSync(SRC + "core/src/document.ts", "utf8");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const prov = () =>
  C.makeProvenance({
    source: "unit-fixture",
    provider: "docs-importer",
    model: C.UNKNOWN,
    modelVersion: C.UNKNOWN,
    promptVersion: C.UNKNOWN,
    createdAt: "2026-01-01T00:00:00Z",
    confidence: null,
  });

const extract = (pages, opts = {}) =>
  CORE.extractDocument({ bytes: buildPdf({ pages, ...(opts.pdf ?? {}) }), provenance: prov(), ...opts.input });

function texts(ir) {
  return ir.payload.pages.map((p) => p.blocks.flatMap((b) => b.elements.map((e) => e.text)));
}

test.describe("F19-01 audit — contracts really present, no duplicate authority", () => {
  test("document contract surface is exported by @kelyos/contracts", () => {
    for (const name of ["validateDocumentIr", "DOCUMENT_ERROR_CODES", "DOCUMENT_SOURCE_FORMATS", "DOCUMENT_ENGINE_PROVIDER", "DOCUMENT_ENGINE_MODEL", "DOCUMENT_VALIDATOR_VERSION"]) {
      assert.ok(name in C, `missing export: ${name}`);
    }
  });
  test("engine surface is exported by @kelyos/core", () => {
    for (const name of ["extractDocument", "DOCUMENT_ENGINE_VERSION", "DOCUMENT_DEFAULT_MAX_BYTES", "DOCUMENT_ENGINE_ERROR_CODES"]) {
      assert.ok(name in CORE, `missing export: ${name}`);
    }
  });
  test("DOCUMENT is an additive irType on the SINGLE root, not a new root", () => {
    assert.ok(C.IR_TYPES.includes("DOCUMENT"));
    const srcFiles = [SRC + "contracts/src/document.ts", SRC + "core/src/document.ts", SRC + "contracts/src/intelligence.ts"];
    for (const f of srcFiles) {
      assert.equal((strip(readFileSync(f, "utf8")).match(/interface KelyosIr/g) || []).length, f.endsWith("intelligence.ts") ? 1 : 0, f);
    }
  });
  test("no pre-existing document capability was duplicated (audit §4)", () => {
    assert.equal((strip(CONTRACTS_DOC).match(/class \w*Validator/g) || []).length, 0);
    assert.equal((strip(CORE_DOC).match(/function extractDocument/g) || []).length, 1);
  });
});

test.describe("F19-02 valid DocumentIR construction", () => {
  const res = extract(FIX_PAGE1);
  test("extraction succeeds and produces a DOCUMENT root", () => {
    assert.equal(res.ok, true, JSON.stringify(res.issues));
    assert.equal(res.ir.irType, "DOCUMENT");
    assert.equal(res.ir.irVersion, "1");
    assert.ok(res.ir.irId.startsWith("doc_"));
    assert.equal(res.ir.validationStatus, "UNVALIDATED");
    assert.equal(res.ir.confidence, null);
  });
  test("payload carries the real structure and text", () => {
    const p = res.ir.payload;
    assert.equal(p.sourceFormat, "PDF");
    assert.equal(p.pageCount, 1);
    assert.deepEqual(texts(res.ir), [["Hello KelyOS", "Second line"]]);
    assert.equal(p.metadata.formatVersion, "1.4");
    assert.deepEqual(p.extractionWarnings, []);
  });
  test("a fresh engine output validates through the document layer", () => {
    assert.equal(C.validateDocumentIr(res.ir).ok, true);
  });
});

test.describe("F19-03 deterministic DocumentIR validation", () => {
  const good = extract(FIX_PAGE1).ir;
  const clone = () => structuredClone(good);
  const codesOf = (ir) => C.validateDocumentIr(ir).issues.filter((i) => i.code.startsWith("DOCUMENT_")).map((i) => i.code);
  test("pageCount inconsistency refused", () => {
    const ir = clone();
    ir.payload.pageCount = 2;
    assert.ok(codesOf(ir).includes("DOCUMENT_PAGES_INCONSISTENT"));
    assert.equal(C.validateDocumentIr(ir).ok, false);
  });
  test("non-hex sourceHash refused", () => {
    const ir = clone();
    ir.payload.sourceHash = "nope";
    assert.ok(codesOf(ir).includes("DOCUMENT_HASH_INVALID"));
  });
  test("wrong root irType refused by the document layer", () => {
    const ir = clone();
    ir.irType = "TEXT";
    assert.ok(codesOf(ir).includes("DOCUMENT_TYPE_MISMATCH"));
  });
  test("unsupported sourceFormat refused — no fallback parser", () => {
    const ir = clone();
    ir.payload.sourceFormat = "DOCX";
    assert.ok(codesOf(ir).includes("DOCUMENT_FORMAT_UNSUPPORTED"));
  });
  test("ordering invariants enforced (pageNumber / blockIndex / elementIndex)", () => {
    const ir = clone();
    ir.payload.pages[0].blocks[0].elements[1].elementIndex = 7;
    assert.ok(codesOf(ir).includes("DOCUMENT_ELEMENT_INVALID"));
    const ir2 = clone();
    ir2.payload.pages[0].pageNumber = 9;
    assert.ok(codesOf(ir2).includes("DOCUMENT_PAGES_INCONSISTENT"));
  });
  test("empty-string metadata value refused (§6 verbatim non-empty strings)", () => {
    const ir = clone();
    ir.payload.metadata.title = "";
    assert.ok(codesOf(ir).includes("DOCUMENT_METADATA_INVALID"));
  });
  test("non-serializable payload refused", () => {
    const ir = clone();
    ir.payload.sneaky = () => 1;
    assert.ok(codesOf(ir).includes("DOCUMENT_NOT_SERIALIZABLE"));
  });
  test("root-layer issues are carried through, not swallowed", () => {
    const ir = clone();
    ir.irVersion = "9";
    const r = C.validateDocumentIr(ir);
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "IR_SCHEMA_VERSION_UNSUPPORTED"));
  });
  test("validation result is deterministic and frozen; version stamped f19.1", () => {
    const r1 = C.validateDocumentIr(clone());
    const r2 = C.validateDocumentIr(clone());
    assert.deepEqual(r1.errors, r2.errors);
    assert.ok(Object.isFrozen(r1));
    assert.equal(r1.validatorVersion, "f19.1");
  });
});

test.describe("F19-04 provenance reuse — single F16 authority", () => {
  test("caller provenance is deep-equal on the IR and never re-invented", () => {
    const p = prov();
    const res = CORE.extractDocument({ bytes: buildPdf({ pages: FIX_PAGE1 }), provenance: p });
    assert.deepEqual(res.ir.provenance, p);
    assert.equal(res.ir.provenance.source, "unit-fixture");
    assert.equal(res.ir.provenance.provider, "docs-importer");
  });
  test("engine never calls the provenance factory (static §6)", () => {
    assert.ok(!/makeProvenance\(/.test(strip(CORE_DOC)), "engine must not build provenance itself");
  });
  test("root identity fields ECHO the provenance — coherence by construction (F17 policy)", () => {
    const p = prov(); // provider "docs-importer", model UNKNOWN
    const ir = CORE.extractDocument({ bytes: buildPdf({ pages: FIX_PAGE1 }), provenance: p }).ir;
    assert.equal(ir.provider, "docs-importer");
    assert.equal(ir.model, C.DOCUMENT_ENGINE_MODEL, "UNKNOWN provenance.model ⇒ engine self-identifies, never a clash");
    assert.equal(C.validateDocumentIr(ir).ok, true, "echoed identity validates through the single F17 authority");
  });
});

test.describe("F19-05 UNKNOWN preservation", () => {
  test("UNKNOWN provenance fields stay UNKNOWN on the IR", () => {
    const res = extract(FIX_PAGE1);
    assert.equal(res.ir.provenance.model, C.UNKNOWN);
    assert.equal(res.ir.provenance.confidence, null);
  });
  test("absent metadata stays ABSENT, never invented", () => {
    const res = extract(FIX_PAGE1); // fixture has NO /Info dictionary
    assert.equal(res.ir.payload.metadata.title, undefined);
    assert.equal(res.ir.payload.metadata.author, undefined);
    assert.deepEqual(Object.keys(res.ir.payload.metadata), ["formatVersion"]);
  });
  test("/Info values that ARE present are copied verbatim", () => {
    const res = extract(FIX_PAGE1, { pdf: { info: { Title: "Quarterly note", Author: "KelyOS fixtures" } } });
    assert.equal(res.ir.payload.metadata.title, "Quarterly note");
    assert.equal(res.ir.payload.metadata.author, "KelyOS fixtures");
  });
  test("no caller timestamp ⇒ createdAt is UNKNOWN (no clock in the engine)", () => {
    const res = extract(FIX_PAGE1);
    assert.equal(res.ir.createdAt, C.UNKNOWN);
    const res2 = extract(FIX_PAGE1, { input: { createdAt: "2026-06-01T10:00:00Z" } });
    assert.equal(res2.ir.createdAt, "2026-06-01T10:00:00Z");
  });
});

test.describe("F19-06 deterministic source hash", () => {
  test("hash is sha256 over the EXACT provided bytes (independent recomputation)", () => {
    const bytes = buildPdf({ pages: FIX_PAGE1 });
    const res = CORE.extractDocument({ bytes, provenance: prov() });
    const expect = createHash("sha256").update(Buffer.from(bytes)).digest("hex");
    assert.equal(res.ir.payload.sourceHash, expect);
    assert.equal(res.ir.payload.sourceSizeBytes, bytes.length);
    assert.equal(res.ir.irId, `doc_${expect.slice(0, 16)}`);
  });
  test("different content ⇒ different hash; same content ⇒ same hash", () => {
    const a = CORE.extractDocument({ bytes: buildPdf({ pages: FIX_PAGE1 }), provenance: prov() });
    const b = CORE.extractDocument({ bytes: buildPdf({ pages: FIX_PAGE1 }), provenance: prov() });
    const c = CORE.extractDocument({ bytes: buildPdf({ pages: [{ blocks: [["Different text"]] }] }), provenance: prov() });
    assert.equal(a.ir.payload.sourceHash, b.ir.payload.sourceHash);
    assert.notEqual(a.ir.payload.sourceHash, c.ir.payload.sourceHash);
  });
  test("identity is content-derived, never name/path/time/random (§10)", () => {
    const res = extract(FIX_PAGE1, { input: { irId: "caller-id", sourceId: "src-1" } });
    assert.equal(res.ir.irId, "caller-id");
    assert.deepEqual(res.ir.sourceIds, ["src-1"]);
    assert.ok(!/Math\.random|crypto\.randomUUID|new Date|Date\.now/.test(strip(CORE_DOC)));
  });
});

test.describe("F19-07 deterministic document order", () => {
  test("pages follow /Kids order, not object scan order", () => {
    const res = extract(FIX_MULTI_REVERSED_KIDS.pages, { pdf: { kidOrder: FIX_MULTI_REVERSED_KIDS.kidOrder } });
    assert.equal(res.ok, true);
    assert.deepEqual(texts(res.ir), [["Page beta one", "beta two"], ["Page alpha one"]]);
    assert.deepEqual(res.ir.payload.pages.map((p) => p.pageNumber), [1, 2]);
  });
  test("blocks and elements keep 0-based contiguous indices across pages", () => {
    const res = extract(FIX_MULTI);
    for (const p of res.ir.payload.pages) {
      p.blocks.forEach((b, bi) => {
        assert.equal(b.blockIndex, bi);
        b.elements.forEach((e, ei) => assert.equal(e.elementIndex, ei));
      });
    }
  });
  test("flate-compressed stream extracts in the same order as raw", () => {
    const raw = extract([{ blocks: [["Alpha line", "Beta line"]] }]);
    const flat = extract([{ blocks: [["Alpha line", "Beta line"]], flate: true }]);
    assert.deepEqual(texts(flat.ir), texts(raw.ir));
    assert.notEqual(raw.ir.payload.sourceHash, flat.ir.payload.sourceHash);
  });
});

test.describe("F19-08 repeated extraction identical", () => {
  test("same bytes + same parameters ⇒ byte-identical IR", () => {
    const bytes = buildPdf({ pages: FIX_MULTI, info: { Title: "Stability" } });
    const p = prov();
    const r1 = CORE.extractDocument({ bytes, provenance: p, createdAt: "2026-01-01T00:00:00Z" });
    const r2 = CORE.extractDocument({ bytes, provenance: p, createdAt: "2026-01-01T00:00:00Z" });
    assert.equal(JSON.stringify(r1.ir), JSON.stringify(r2.ir));
    assert.deepEqual(r1.ir, r2.ir);
  });
});

test.describe("F19-09 invalid input → refusal", () => {
  test("a path-like string is refused — the engine takes bytes, never paths (§11)", () => {
    const res = CORE.extractDocument({ bytes: "C:\\Windows\\system32\\config\\security", provenance: prov() });
    assert.equal(res.ok, false);
    assert.equal(res.issues[0].code, "DOC_INPUT_INVALID");
  });
  test("empty bytes refused (fail closed §16)", () => {
    const res = CORE.extractDocument({ bytes: new Uint8Array(), provenance: prov() });
    assert.equal(res.ok, false);
    assert.equal(res.issues[0].code, "DOC_INPUT_EMPTY");
  });
  test("non-PDF content refused with no fallback parser", () => {
    const res = CORE.extractDocument({ bytes: Buffer.from("Hello, definitely not a PDF", "latin1"), provenance: prov() });
    assert.equal(res.ok, false);
    assert.equal(res.issues[0].code, "DOC_FORMAT_UNSUPPORTED");
  });
  test("oversized document refused, never silently truncated; no content echo", () => {
    const bytes = buildPdf({ pages: FIX_MULTI });
    const res = CORE.extractDocument({ bytes, provenance: prov(), maxBytes: 16 });
    assert.equal(res.ok, false);
    assert.equal(res.issues[0].code, "DOC_TOO_LARGE");
    assert.ok(!res.issues[0].message.includes("Hello"));
  });
});

test.describe("F19-10 malformed document → structured refusal", () => {
  const lat1 = (bytes) => Buffer.from(bytes).toString("latin1");
  const rebuild = (s) => Buffer.from(s, "latin1");
  test("truncated document (no %%EOF) refused", () => {
    const bytes = buildPdf({ pages: FIX_PAGE1 });
    const res = CORE.extractDocument({ bytes: bytes.subarray(0, bytes.length - 12), provenance: prov() });
    assert.equal(res.ok, false);
    assert.equal(res.issues[0].code, "DOC_INCOMPLETE");
  });
  test("missing /Root catalog refused", () => {
    const res = extract(FIX_PAGE1, { pdf: { omitRoot: true } });
    assert.equal(res.ok, false);
    assert.equal(res.issues[0].code, "DOC_NO_CATALOG");
  });
  test("/Count disagreeing with /Kids refused (incoherent structure)", () => {
    const res = extract(FIX_PAGE1, { pdf: { countOverride: 5 } });
    assert.equal(res.ok, false);
    assert.equal(res.issues[0].code, "DOC_INCOMPLETE");
  });
  test("unresolved /Kids reference refused, not skipped", () => {
    const s = lat1(buildPdf({ pages: FIX_PAGE1 })).replace(/\/Kids \[ 3 0 R \]/, "/Kids [ 99 0 R ]");
    const res = CORE.extractDocument({ bytes: rebuild(s), provenance: prov() });
    assert.equal(res.ok, false);
    assert.equal(res.issues[0].code, "DOC_PAGE_REF_UNRESOLVED");
  });
  test("corrupt Flate stream ⇒ explicit per-page warning, NEVER fabricated text", () => {
    const res = extract([{ blocks: [["Will not be decoded"]], flate: true }], { pdf: { corruptFlate: true } });
    assert.equal(res.ok, true);
    assert.deepEqual(res.ir.payload.pages[0].blocks, []);
    assert.ok(res.ir.payload.extractionWarnings[0].startsWith("PAGE_1_STREAM_UNDECODABLE"));
    assert.equal(C.validateDocumentIr(res.ir).ok, true, "a warned-but-honest IR is valid");
  });
  test("missing /Contents object ⇒ warning, page kept empty", () => {
    const s = lat1(buildPdf({ pages: FIX_PAGE1 })).replace("/Contents 4 0 R", "/Contents 42 0 R");
    const res = CORE.extractDocument({ bytes: rebuild(s), provenance: prov() });
    assert.equal(res.ok, true);
    assert.ok(res.ir.payload.extractionWarnings.some((w) => w.startsWith("PAGE_1_CONTENT_UNRESOLVED")));
  });
});

test.describe("F19-11 absence of silent mutation", () => {
  test("input bytes and provenance are untouched by extraction", () => {
    const bytes = buildPdf({ pages: FIX_PAGE1 });
    const bytesCopy = Buffer.from(bytes);
    const p = prov();
    const pCopy = structuredClone(p);
    const res = CORE.extractDocument({ bytes, provenance: p });
    assert.equal(res.ok, true);
    assert.deepEqual(bytes, bytesCopy);
    assert.deepEqual(p, pCopy);
  });
  test("mutating the caller provenance AFTER extraction cannot touch the IR", () => {
    const p = prov();
    const res = CORE.extractDocument({ bytes: buildPdf({ pages: FIX_PAGE1 }), provenance: p });
    p.source = "MUTATED";
    assert.equal(res.ir.provenance.source, "unit-fixture");
  });
});

test.describe("F19-12 absence of network", () => {
  test("static: no network primitive in either F19 module", () => {
    for (const src of [strip(CONTRACTS_DOC), strip(CORE_DOC)]) {
      assert.ok(!/\bfetch\s*\(|XMLHttpRequest|node:http|node:https|node:net|node:dns|WebSocket/.test(src));
    }
  });
  test("dynamic: poisoned fetch cannot break a real extraction", () => {
    const saved = globalThis.fetch;
    globalThis.fetch = () => {
      throw new Error("NETWORK USED BY DOCUMENT ENGINE");
    };
    try {
      const res = extract(FIX_PAGE1);
      assert.equal(res.ok, true);
    } finally {
      globalThis.fetch = saved;
    }
  });
});

test.describe("F19-13 absence of AI provider", () => {
  test("engine imports only node builtins + @kelyos/contracts", () => {
    const imports = [...strip(CORE_DOC).matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]).sort();
    assert.deepEqual(imports, ["@kelyos/contracts", "node:crypto", "node:zlib"]);
  });
  test("no provider name appears in executable code", () => {
    assert.ok(!/ollama|openai|anthropic|gemini/i.test(strip(CORE_DOC) + strip(CONTRACTS_DOC)));
  });
});

test.describe("F19-14 absence of validator bypass", () => {
  test("the document layer COMPOSES the F17 authority (static import proof)", () => {
    assert.match(strip(CONTRACTS_DOC), /import\s*\{\s*validateIr,[\s\S]*\}\s*from\s*"\.\/validator\.js"/);
  });
  test("an engine IR that skips root rules still fails", () => {
    const ir = structuredClone(extract(FIX_PAGE1).ir);
    delete ir.irId;
    const r = C.validateDocumentIr(ir);
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "IR_IDENTITY_MISSING"), "root F17 policy still decides identity");
  });
  test("the engine never self-certifies: validationStatus stays UNVALIDATED", () => {
    const s = strip(CORE_DOC);
    assert.equal((s.match(/validationStatus:\s*"[^"]*"/g) || []).length, 1, "exactly one validationStatus assignment");
    assert.match(s, /validationStatus:\s*"UNVALIDATED"/);
    assert.equal(extract(FIX_PAGE1).ir.validationStatus, "UNVALIDATED");
  });
});

test.describe("F19-15 absence of a second IR authority", () => {
  test("exactly one KelyosIr interface and one validateIr in all src", () => {
    const files = [
      SRC + "contracts/src/intelligence.ts",
      SRC + "contracts/src/validator.ts",
      SRC + "contracts/src/document.ts",
      SRC + "core/src/document.ts",
    ];
    let roots = 0;
    let authorities = 0;
    for (const f of files) {
      const s = strip(readFileSync(f, "utf8"));
      roots += (s.match(/interface KelyosIr/g) || []).length;
      authorities += (s.match(/function validateIr\b/g) || []).length;
    }
    assert.equal(roots, 1);
    assert.equal(authorities, 1);
  });
  test("DocumentIr is an alias over KelyosIr, not a parallel root", () => {
    assert.match(strip(CONTRACTS_DOC), /export type DocumentIr = Omit<KelyosIr/);
    assert.ok(!/class \w*Validator|interface DocumentIr\b/.test(strip(CONTRACTS_DOC)));
  });
});

test.describe("F19-16 absence of arbitrary filesystem access", () => {
  test("static: no fs import or path API in the engine", () => {
    const s = strip(CORE_DOC);
    assert.ok(!/node:fs|readFileSync|createReadStream|openSync|process\.cwd|__dirname/.test(s));
    assert.ok(!/\bprocess\.env\b/.test(s));
  });
  test("the only accepted document input is an abstract byte array", () => {
    const res = CORE.extractDocument({ bytes: ["also", "not", "bytes"], provenance: prov() });
    assert.equal(res.ok, false);
    assert.equal(res.issues[0].code, "DOC_INPUT_INVALID");
  });
  test("errors never echo document content (§17 no secrets in logs)", () => {
    const secretish = Buffer.from("%PDF-1.4 SECRET-CONTENT-MARKER garbage", "latin1");
    const res = CORE.extractDocument({ bytes: secretish, provenance: prov() });
    assert.equal(res.ok, false);
    assert.ok(!JSON.stringify(res.issues).includes("SECRET-CONTENT-MARKER"));
  });
});
