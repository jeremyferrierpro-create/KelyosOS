// @kelyos/core/document — FOUNDATION-19 deterministic PDF text extractor.
// Real, local, deterministic byte→DocumentIR extraction. NO model, NO network,
// NO filesystem: the engine receives ABSTRACT BYTES (DocumentInput), never a
// path (§11) — it must never become an arbitrary filesystem access primitive.
// Dependencies: node:zlib + node:crypto only (pure CPU, built-in — §23: zero
// new external dependency).
//
// Honest supported scope (the rest is classified NOT_PROVEN in the F19 report,
// never silently faked): classical PDF with direct (non-xref-offset) object
// scanning, uncompressed or FlateDecode content streams, literal/hex strings,
// text-showing operators (Tj TJ ' " T* Td TD BT ET), /Info metadata actually
// present. Encrypted documents, object streams, forms and font/encoding
// fidelity beyond Latin-1/UTF-16BE are NOT claimed: undecodable content fails
// closed with a structured issue or an explicit extraction warning.

import { inflateSync } from "node:zlib";
import { createHash } from "node:crypto";
import {
  DOCUMENT_ENGINE_PROVIDER,
  DOCUMENT_ENGINE_MODEL,
  UNKNOWN,
  type DocumentIrBlock,
  type DocumentIrElement,
  type DocumentIrMetadata,
  type DocumentIrPage,
  type DocumentPayload,
  type KelyosIr,
  type Provenance,
} from "@kelyos/contracts";

/** Version tag of the extraction engine (distinct from the f19.1 validation
 *  stamp so a proof records which layer produced which decision). */
export const DOCUMENT_ENGINE_VERSION = "f19.1-engine" as const;

/** Refusal ceiling: the engine never buffers/parses beyond this without an
 *  explicit caller-provided limit (§17 oversized-content guard). */
export const DOCUMENT_DEFAULT_MAX_BYTES = 8 * 1024 * 1024;

export const DOCUMENT_ENGINE_ERROR_CODES = [
  "DOC_INPUT_EMPTY",
  "DOC_INPUT_INVALID",
  "DOC_TOO_LARGE",
  "DOC_FORMAT_UNSUPPORTED",
  "DOC_INCOMPLETE",
  "DOC_NO_CATALOG",
  "DOC_NO_PAGES",
  "DOC_PAGE_REF_UNRESOLVED",
  "DOC_CONTENT_REF_UNRESOLVED",
  "DOC_STREAM_UNDECODABLE",
] as const;
export type DocumentEngineErrorCode = (typeof DOCUMENT_ENGINE_ERROR_CODES)[number];

export interface DocumentEngineIssue {
  code: DocumentEngineErrorCode;
  path: string;
  message: string;
}

/** Abstract input: bytes + controlled metadata (§11 conceptual example).
 *  provenance is CALLER-PROVIDED: the engine never invents origin data (§6);
 *  unknown values must already be UNKNOWN in what the caller passes. */
export interface DocumentEngineInput {
  bytes: Uint8Array;
  provenance: Provenance;
  /** Optional caller identity; absent ⇒ derived from the CONTENT HASH (§9/§10),
   *  never from file name, path, time or randomness. */
  irId?: string;
  /** Optional observation timestamp provided by the caller; absent ⇒ UNKNOWN
   *  (the engine owns no clock). */
  createdAt?: string;
  /** Optional source reference recorded in root sourceIds; absent ⇒ [] (empty
   *  is honest; a fake id never). */
  sourceId?: string;
  maxBytes?: number;
}

export type DocumentEngineResult =
  | { ok: true; ir: KelyosIr; issues: readonly [] }
  | { ok: false; ir: null; issues: readonly DocumentEngineIssue[] };

/* ------------------------------------------------------------------ */
/* Object model (direct scan — xref offsets are NOT trusted or needed) */
/* ------------------------------------------------------------------ */

interface PdfObject {
  id: number;
  /** latin1 text of the object body (between "obj" and "endobj"). */
  body: string;
  start: number; // absolute index of body start in the latin1 view
  end: number; // absolute index of body end
}

function scanObjects(view: string): Map<number, PdfObject> {
  const objects = new Map<number, PdfObject>();
  const re = /(\d+)\s+0\s+obj\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(view)) !== null) {
    const id = Number(m[1]);
    const start = m.index + m[0].length;
    const endRel = view.indexOf("endobj", start);
    const end = endRel === -1 ? view.length : endRel;
    // last definition wins is arbitrary → duplicates are a structural error
    // detected by the caller; keep the FIRST occurrence deterministically.
    if (!objects.has(id)) objects.set(id, { id, body: view.slice(start, end), start, end });
    re.lastIndex = end;
  }
  return objects;
}

/** Extract the raw stream bytes of an object (dictionary BEFORE "stream"). */
function streamBytes(buf: Buffer, view: string, obj: PdfObject): Buffer | null {
  const sRel = obj.body.indexOf("stream");
  if (sRel === -1) return null;
  let p = obj.start + sRel + "stream".length;
  // one EOL after the stream keyword: \r\n | \n | \r
  if (buf[p] === 0x0d) p += 1;
  if (buf[p] === 0x0a) p += 1;
  const eRel = obj.body.indexOf("endstream", p - obj.start);
  const end = eRel === -1 ? obj.end : eRel + obj.start;
  return buf.subarray(p, end);
}

function decodeStream(obj: PdfObject, raw: Buffer): Buffer | null {
  // "Filter" is only honored when it is FlateDecode (single filter).
  const flate = /\/Filter\s*(\[[^\]]*FlateDecode[^\]]*\]|\/FlateDecode)/.test(obj.body);
  const ascii85 = /\/ASCII85Decode|\/RunLengthDecode|\/CCITTFaxDecode|\/DCTDecode|\/JPXDecode|\/JBIG2Decode/.test(obj.body);
  if (ascii85) return null; // unsupported → explicit failure, never a guess
  if (!flate) return raw;
  try {
    return inflateSync(raw);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* String readers (literal + hex), PDF escapes, deterministic mapping  */
/* ------------------------------------------------------------------ */

/** Read a literal string starting at view[i] === "(" — handles nesting and
 *  backslash escapes (including octal \ddd). Returns [decoded, nextIndex]. */
function readLiteral(view: string, i: number): [string, number] {
  let depth = 1;
  let out = "";
  let j = i + 1;
  while (j < view.length && depth > 0) {
    const c = view[j];
    if (c === "\\") {
      j += 1;
      const e = view[j];
      if (e >= "0" && e <= "7") {
        let oct = "";
        while (j < view.length && oct.length < 3 && view[j] >= "0" && view[j] <= "7") {
          oct += view[j];
          j += 1;
        }
        out += String.fromCharCode(parseInt(oct, 8));
        continue;
      }
      const map: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "(": "(", ")": ")", "\\": "\\" };
      if (e === "\n") { j += 1; continue; } // line continuation
      if (e === "\r") { j += 1; if (view[j] === "\n") j += 1; continue; }
      out += map[e] ?? e;
      j += 1;
      continue;
    }
    if (c === "(") depth += 1;
    if (c === ")") {
      depth -= 1;
      if (depth === 0) { j += 1; break; }
    }
    out += c;
    j += 1;
  }
  return [out, j];
}

/** Read a hex string <...> starting at view[i] === "<" (not "<<" dict). */
function readHex(view: string, i: number): [string, number] {
  const close = view.indexOf(">", i + 1);
  if (close === -1) return ["", view.length];
  const hex = view.slice(i + 1, close).replace(/\s+/g, "");
  const bytes: number[] = [];
  for (let k = 0; k + 1 < hex.length || k < hex.length; k += 2) {
    const pair = hex.substr(k, 2);
    if (!/^[0-9a-fA-F]{1,2}$/.test(pair)) return ["", close + 1]; // invalid hex → empty decode
    bytes.push(parseInt(pair.length === 1 ? pair + "0" : pair, 16));
  }
  return [bytesToText(bytes), close + 1];
}

/** Deterministic byte→text mapping: UTF-16BE when a BOM is present, else
 *  Latin-1 code points 1:1 (WinAnsi-safe for ASCII; documented limitation). */
function bytesToText(bytes: readonly number[]): string {
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let k = 2; k + 1 < bytes.length; k += 2) out += String.fromCharCode((bytes[k] << 8) | bytes[k + 1]);
    return out;
  }
  let out = "";
  for (const b of bytes) out += String.fromCharCode(b);
  return out;
}

/* ------------------------------------------------------------------ */
/* Content-stream text extraction (BT/ET blocks, lines via move ops)   */
/* ------------------------------------------------------------------ */

function extractBlocks(content: string): DocumentIrBlock[] {
  const blocks: DocumentIrBlock[] = [];
  let current: string[] | null = null;
  let line = "";
  let i = 0;

  const flushLine = () => {
    if (current && line.length > 0) {
      current.push(line);
    }
    line = "";
  };
  const closeBlock = () => {
    flushLine();
    if (current) {
      const elements: DocumentIrElement[] = current.map((text, elementIndex) => ({ kind: "TEXT" as const, text, elementIndex }));
      blocks.push({ blockIndex: blocks.length, elements });
      current = null;
    }
  };

  while (i < content.length) {
    const c = content[i];
    if (c === "%") {
      let j2 = i;
      while (j2 < content.length && content[j2] !== "\n" && content[j2] !== "\r") j2 += 1;
      i = j2;
      continue;
    }
    if (c === "(") {
      const [s, next] = readLiteral(content, i);
      i = next;
      // look ahead (over spaces) for the showing operator
      const op = /^\s*(Tj|TJ|'|")/.exec(content.slice(i));
      if (op) {
        if (op[1] === "'" || op[1] === "\"") flushLine();
        if (op[1] !== "TJ") line += s; // TJ shows come from the array form
        i += op[0].length;
      } else if (current === null) {
        // literal outside a text object (rare) — ignored, not invented
      } else {
        line += s;
      }
      continue;
    }
    if (c === "[" ) {
      // TJ array: gather every literal string until the closing ]
      let j = i + 1;
      let joined = "";
      while (j < content.length && content[j] !== "]") {
        if (content[j] === "(") {
          const [s, next] = readLiteral(content, j);
          joined += s;
          j = next;
        } else j += 1;
      }
      const after = /^\s*\]\s*TJ/.exec(content.slice(i));
      if (after) {
        line += joined;
        i = i + after[0].length;
      } else {
        i = j + 1;
      }
      continue;
    }
    if (c === "<") {
      if (content[i + 1] === "<") { const e = content.indexOf(">>", i); i = e === -1 ? content.length : e + 2; continue; }
      const [s, next] = readHex(content, i);
      i = next;
      const op = /^\s*(Tj|TJ)/.exec(content.slice(i));
      if (op) { line += s; i += op[0].length; }
      continue;
    }
    // keyword / number tokens
    const tok = /^(BT|ET|Td|TD|T\*|[-\d.]+)/.exec(content.slice(i));
    if (tok) {
      const k = tok[1];
      if (k === "BT") { closeBlock(); current = []; line = ""; }
      else if (k === "ET") closeBlock();
      else if (k === "Td" || k === "TD" || k === "T*") flushLine();
      i += k.length;
      continue;
    }
    i += 1;
  }
  closeBlock();
  return blocks;
}

/* ------------------------------------------------------------------ */
/* /Info metadata — only keys REALLY present, values copied verbatim   */
/* ------------------------------------------------------------------ */

const INFO_KEYS: Record<string, keyof DocumentIrMetadata> = {
  Title: "title",
  Author: "author",
  Subject: "subject",
  Keywords: "keywords",
  Creator: "creator",
  Producer: "producer",
  CreationDate: "creationDate",
  ModDate: "modDate",
};

function readInfo(objects: Map<number, PdfObject>, rootRefId: number, view: string): DocumentIrMetadata {
  const meta: DocumentIrMetadata = {};
  const trailerMatch = /trailer\s*<<([\s\S]*?)>>\s*(startxref|%%|$)/.exec(view.slice(view.lastIndexOf("trailer") === -1 ? 0 : view.lastIndexOf("trailer")));
  if (!trailerMatch) return meta;
  const infoRef = /\/Info\s+(\d+)\s+0\s+R/.exec(trailerMatch[1]);
  void rootRefId;
  if (!infoRef) return meta;
  const obj = objects.get(Number(infoRef[1]));
  if (!obj) return meta;
  for (const [pdfKey, fieldName] of Object.entries(INFO_KEYS)) {
    const k = new RegExp(`\\/${pdfKey}\\s*[\\(\\<]`).exec(obj.body);
    if (!k) continue; // ABSENT — never invented (§6)
    const at = obj.body[k.index + k[0].length - 1];
    const valStart = k.index + k[0].length - 1;
    const [value] = at === "(" ? readLiteral(obj.body, valStart) : readHex(obj.body, valStart);
    if (value.length > 0) (meta as Record<string, string>)[fieldName] = value;
  }
  return meta;
}

/* ------------------------------------------------------------------ */
/* Public entry point                                                   */
/* ------------------------------------------------------------------ */

export function extractDocument(input: DocumentEngineInput): DocumentEngineResult {
  const issues: DocumentEngineIssue[] = [];
  const fail = (code: DocumentEngineErrorCode, path: string, message: string): DocumentEngineResult => ({
    ok: false,
    ir: null,
    issues: [{ code, path, message }],
  });

  if (!input || typeof input !== "object") {
    return fail("DOC_INPUT_INVALID", "input", "a DocumentEngineInput object is required");
  }
  const { bytes } = input;
  if (!(bytes instanceof Uint8Array)) {
    return fail("DOC_INPUT_INVALID", "bytes", "bytes must be a Uint8Array — the engine takes ABSTRACT INPUT, never a path (§11)");
  }
  const max = input.maxBytes ?? DOCUMENT_DEFAULT_MAX_BYTES;
  if (bytes.length === 0) return fail("DOC_INPUT_EMPTY", "bytes", "empty document input is refused (fail closed, §16)");
  if (bytes.length > max) {
    return fail("DOC_TOO_LARGE", "bytes", `document of ${bytes.length} bytes exceeds the ${max}-byte extraction ceiling — refused, not truncated`);
  }

  const buf = Buffer.from(bytes);
  const view = buf.toString("latin1");

  const header = /^%PDF-(\d\.\d)/.exec(view);
  if (!header) return fail("DOC_FORMAT_UNSUPPORTED", "bytes", "input is not a %PDF-1.x document — no fallback parser exists (fail closed)");
  if (!view.endsWith("%%EOF") && !view.endsWith("%%EOF\n") && !view.trimEnd().endsWith("%%EOF")) {
    return fail("DOC_INCOMPLETE", "bytes", "missing %%EOF marker: truncated document — a partial file never becomes a valid DocumentIR");
  }

  const objects = scanObjects(view);

  const trailerPos = view.lastIndexOf("trailer");
  if (trailerPos === -1) return fail("DOC_NO_CATALOG", "trailer", "no trailer /Root reference found");
  const rootRef = /\/Root\s+(\d+)\s+0\s+R/.exec(view.slice(trailerPos));
  if (!rootRef) return fail("DOC_NO_CATALOG", "trailer.Root", "trailer carries no /Root catalog reference");
  const catalog = objects.get(Number(rootRef[1]));
  if (!catalog || !/\/Type\s*\/Catalog/.test(catalog.body)) {
    return fail("DOC_NO_CATALOG", "trailer.Root", "/Root does not resolve to a /Type /Catalog object");
  }
  const pagesRef = /\/Pages\s+(\d+)\s+0\s+R/.exec(catalog.body);
  if (!pagesRef) return fail("DOC_NO_PAGES", "catalog.Pages", "catalog carries no /Pages reference");
  const pagesNode = objects.get(Number(pagesRef[1]));
  if (!pagesNode || !/\/Type\s*\/Pages/.test(pagesNode.body)) {
    return fail("DOC_NO_PAGES", "catalog.Pages", "/Pages does not resolve to a /Type /Pages node");
  }
  const kidsRef = /\/Kids\s*\[([^\]]*)\]/.exec(pagesNode.body);
  if (!kidsRef) return fail("DOC_NO_PAGES", "pages.Kids", "/Pages node carries no /Kids array (no silent page discovery)");
  const pageIds = [...kidsRef[1].matchAll(/(\d+)\s+0\s+R/g)].map((m) => Number(m[1]));
  if (pageIds.length === 0) return fail("DOC_NO_PAGES", "pages.Kids", "/Kids is empty — a zero-page document is refused, not fabricated");
  const countRef = /\/Count\s+(\d+)/.exec(pagesNode.body);
  if (countRef && Number(countRef[1]) !== pageIds.length) {
    return fail("DOC_INCOMPLETE", "pages.Count", `/Count ${countRef[1]} disagrees with ${pageIds.length} /Kids entries — incoherent structure is refused`);
  }

  const warnings: string[] = [];
  const pages: DocumentIrPage[] = [];
  for (let pi = 0; pi < pageIds.length; pi++) {
    const pageObj = objects.get(pageIds[pi]);
    if (!pageObj || !/\/Type\s*\/Page[^s]/.test(pageObj.body)) {
      return fail("DOC_PAGE_REF_UNRESOLVED", `pages[${pi}]`, `/Kids entry ${pageIds[pi]} 0 R does not resolve to a /Type /Page object`);
    }
    const blocks: DocumentIrBlock[] = [];
    const contentsSingle = /\/Contents\s+(\d+)\s+0\s+R/.exec(pageObj.body);
    const contentsArray = /\/Contents\s*\[([^\]]*)\]/.exec(pageObj.body);
    const contentIds: number[] = contentsArray
      ? [...contentsArray[1].matchAll(/(\d+)\s+0\s+R/g)].map((m) => Number(m[1]))
      : contentsSingle
        ? [Number(contentsSingle[1])]
        : [];
    if (contentIds.length === 0) {
      warnings.push(`PAGE_${pi + 1}_NO_CONTENT: page carries no /Contents reference — kept as an empty page, never a fabricated one`);
    }
    for (const cid of contentIds) {
      const cObj = objects.get(cid);
      const raw = cObj ? streamBytes(buf, view, cObj) : null;
      if (!cObj || raw === null) {
        warnings.push(`PAGE_${pi + 1}_CONTENT_UNRESOLVED: /Contents ${cid} 0 R is missing or carries no stream — recorded as a warning`);
        continue;
      }
      const decoded = decodeStream(cObj, raw);
      if (decoded === null) {
        warnings.push(`PAGE_${pi + 1}_STREAM_UNDECODABLE: content stream uses an unsupported or corrupt filter — extraction refused for this page (fail closed, no guess)`);
        continue;
      }
      const blocksHere = extractBlocks(decoded.toString("latin1"));
      for (const b of blocksHere) {
        blocks.push({ blockIndex: blocks.length, elements: b.elements.map((el, elementIndex) => ({ kind: "TEXT" as const, text: el.text, elementIndex })) });
      }
    }
    pages.push({ pageNumber: pi + 1, blocks });
  }

  const metadata = readInfo(objects, Number(rootRef[1]), view);
  metadata.formatVersion = header[1];

  const sourceHash = createHash("sha256").update(buf).digest("hex");
  const payload: DocumentPayload = {
    sourceFormat: "PDF",
    sourceHash,
    sourceSizeBytes: bytes.length,
    pageCount: pages.length,
    pages,
    metadata,
    extractionWarnings: warnings,
  };

  const ir: KelyosIr = {
    irVersion: "1",
    irType: "DOCUMENT",
    irId: input.irId ?? `doc_${sourceHash.slice(0, 16)}`,
    payload: payload as unknown as Record<string, unknown>,
    sourceIds: input.sourceId ? [input.sourceId] : [],
    // Coherence BY CONSTRUCTION (F17 policy): provenance is authoritative for
    // origin, so the root ECHOES it; the engine self-identifies only where the
    // caller left UNKNOWN — never invented, never contradictory (§6).
    provider: input.provenance.provider === UNKNOWN ? DOCUMENT_ENGINE_PROVIDER : input.provenance.provider,
    model: input.provenance.model === UNKNOWN ? DOCUMENT_ENGINE_MODEL : input.provenance.model,
    modelVersion: input.provenance.modelVersion === UNKNOWN ? DOCUMENT_ENGINE_VERSION : input.provenance.modelVersion,
    confidence: null,
    // Deep copy: the IR never ALIASES the caller's provenance object, so a
    // later mutation of either side cannot silently touch the other (§16).
    provenance: structuredClone(input.provenance),
    validationStatus: "UNVALIDATED",
    createdAt: input.createdAt ?? UNKNOWN,
  };
  return { ok: true, ir, issues: [] as const };
}
