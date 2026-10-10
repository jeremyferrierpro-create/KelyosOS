// services/api/document-extractors — FOUNDATION-67 MULTI-FORMAT DOCUMENT EXTRACTION.
//
// A deterministic, EXTENSIBLE extraction boundary that turns raw Object Storage
// BYTES + a declared MIME into a canonical ExtractedDocument, WITHOUT coupling the
// KelyOS contract to any PDF/DOCX library and WITHOUT rebuilding what is already
// proven (spec §1/§9). Everything downstream (F62 chunking -> F63 nomic embedding ->
// pgvector -> retrieval -> CognitiveContext) is REUSED unchanged; this layer only
// replaces the F65 "PDF/DOCX = GATED-BLOCKED" seam with a real, dependency-scoped
// transport, exactly as F66 replaced the F65 Object Storage transport seam.
//
// ARCHITECTURE (spec §3/§4):
//   DocumentExtractorPort  ── one narrow async boundary the pipeline depends on.
//     ├── PlainTextExtractor   (reuses the F65 extractTextFromObject logic)
//     ├── MarkdownExtractor    (reuses the F65 extractTextFromObject logic)
//     ├── PdfExtractor         (lazy pdfjs-dist LEGACY build, TEXT ONLY, no OCR)
//     └── DocxExtractor        (lazy mammoth, raw text ONLY, no macros/scripts)
//   TXT/Markdown are NOT rewritten: they delegate to the proven F65 module so the
//   canonical-text normalizer stays a SINGLE authority (spec §5/§8).
//
// SECURITY / HONESTY (spec §14/§17/§22):
//   - Documents are UNTRUSTED. Extraction is defensive and EXTRACTS TEXT ONLY.
//     No code from a document is ever executed; the libs are loaded lazily and
//     never granted any execution capability. PDF is parsed with isEvalSupported:false.
//   - The provider libraries are imported ONLY inside the extractors via dynamic
//     import, so the KelyOS contract surface (ExtractedDocument) never names them.
//   - Fail-closed on every edge: empty, oversized, malformed, wrong-MIME, a PDF
//     with no text layer (classified UNSUPPORTED_WITHOUT_OCR, NOT a fake success),
//     an invalid DOCX. A parse error NEVER becomes SUCCESS.
//   - A mock is never an Object Storage / extraction proof (spec §17): the real
//     adapters are what the F67 database suite drives over real Neon bytes.
//
// This module creates NO authority, NO Governor path, NO execution door, NO second
// ingestion pipeline. It reads bytes and returns canonical text, nothing else.

import { hashContent } from "@kelyos/contracts";
import {
  EXTRACTION_STATUSES,
  MAX_EXTRACTED_CHARS,
  MAX_OBJECT_BYTES,
  extractTextFromObject,
  normalizeText,
  type ExtractionStatus,
} from "./document-extraction.js";

/** Statuses the multi-format layer can add on top of the F65 text statuses. */
export const DOCUMENT_EXTRACTION_STATUSES = [
  ...EXTRACTION_STATUSES,
  "UNSUPPORTED_WITHOUT_OCR",
] as const;
export type DocumentExtractionStatus = (typeof DOCUMENT_EXTRACTION_STATUSES)[number];

/** Deterministic, configurable-without-secret limits (spec §15). */
export const MAX_PDF_PAGES = Number(process.env.MAX_PDF_PAGES ?? 200) || 200;

/** MIME types handled by a real PDF text extractor (no OCR). */
const PDF_MIMES = new Set<string>(["application/pdf"]);
/** MIME types handled by a real DOCX text extractor. */
const DOCX_MIMES = new Set<string>([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document", // .docx
]);
/** Legacy binary Word is explicitly NOT widened (no dependency added for it). */
const DOCX_GATED_MIMES = new Set<string>(["application/msword"]); // .doc

/** The canonical text-bearing document produced by an extractor. */
export interface ExtractedDocument {
  ok: boolean;
  status: DocumentExtractionStatus;
  mimeType: string;
  /** Stable canonical format label: plain-text | markdown | pdf | docx. */
  format: string;
  /** Canonical text — present only when status === "OK". */
  text?: string;
  /** hashContent over the canonical text (the ONE hash authority). */
  contentHash?: string;
  /** Non-fatal observations (truncation, page cap, empty-ish source). */
  warnings?: string[];
  /** Extraction metadata for provenance. Never any credential. */
  metadata?: { pages?: number; extractor: string };
  error?: { code: string; message: string };
}

/** One extractor adapter behind the port. */
export interface DocumentExtractor {
  readonly id: string;
  /** The canonical format label this extractor emits. */
  readonly format: string;
  supports(canonicalMime: string): boolean;
  extract(bytes: Uint8Array, canonicalMime: string): Promise<ExtractedDocument>;
}

/** Strips MIME parameters + lowercases (mirrors the F65 canonicalization). */
function canonicalMime(mimeType: string): string {
  return mimeType.split(";")[0]!.trim().toLowerCase();
}

/** Attach the canonical-text hash to an OK result (deterministic, spec §8). */
function withCanonicalHash(doc: ExtractedDocument): ExtractedDocument {
  if (doc.ok && typeof doc.text === "string") {
    return { ...doc, contentHash: hashContent(doc.text) };
  }
  return doc;
}

// ---------------------------------------------------------------------------
// TXT / Markdown — REUSE the proven F65 sync extractor (no rewrite, spec §5).
// ---------------------------------------------------------------------------

function makeTextExtractor(id: string, mimes: Set<string>): DocumentExtractor {
  return {
    id,
    format: mimes.has("text/plain") ? "plain-text" : "markdown",
    supports: (m) => mimes.has(m),
    async extract(bytes, m): Promise<ExtractedDocument> {
      const r = extractTextFromObject({ bytes, mimeType: m });
      return withCanonicalHash({
        ok: r.ok,
        status: r.status as DocumentExtractionStatus,
        mimeType: m,
        format: r.format ?? (m === "text/plain" ? "plain-text" : "markdown"),
        ...(r.text !== undefined ? { text: r.text } : {}),
        ...(r.error ? { error: r.error } : {}),
        metadata: { extractor: id },
      });
    },
  };
}

const TEXT_MIMES = new Set<string>([
  "text/plain",
  "text/markdown",
  "text/x-markdown",
  "text/md",
  "text/commonmark",
  "application/markdown",
  "application/x-markdown",
]);

export const plainTextExtractor: DocumentExtractor = makeTextExtractor("plain-text", new Set(["text/plain"]));
export const markdownExtractor: DocumentExtractor = makeTextExtractor("markdown", new Set([...TEXT_MIMES].filter((m) => m !== "text/plain")));

// ---------------------------------------------------------------------------
// PDF — real text extraction via pdfjs-dist LEGACY build (Node, no OCR).
// ---------------------------------------------------------------------------

async function readPdfText(bytes: Uint8Array): Promise<{ text: string; pages: number; totalItems: number }> {
  // Dynamic import keeps the PDF library off the contract surface and out of
  // boot unless a PDF is actually being read (spec §3: contract never names it).
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // CRITICAL: pdfjs can TRANSFER/DETACH the ArrayBuffer it is handed, which would
  // silently neuter the caller's (and, via a shared transport, the object-store's)
  // bytes after the first read. We therefore hand it an OWNED copy so extraction is
  // side-effect free and byte input is never mutated.
  const owned = bytes.slice();
  // The shipped pdfjs .d.ts is incomplete for the legacy Node build; these are
  // valid runtime DocumentInitParameters options (isEvalSupported:false keeps
  // operator content from ever being eval'd; verbosity:0 = errors only).
  type PdfInit = Parameters<typeof pdfjs.getDocument>[0];
  const init = {
    data: owned,
    useSystemFonts: true,
    isEvalSupported: false,
    verbosity: 0,
  } as unknown as PdfInit;
  const doc = await pdfjs.getDocument(init).promise;
  const pageCount = doc.numPages ?? 0;
  const limit = Math.min(pageCount, MAX_PDF_PAGES);
  const parts: string[] = [];
  let totalItems = 0;
  try {
    for (let p = 1; p <= limit; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      for (const it of tc.items as Array<{ str?: string }>) {
        if (typeof it.str === "string") {
          if (it.str.length > 0) totalItems++;
          parts.push(it.str);
        }
      }
      parts.push("\n");
      await page.cleanup();
    }
  } finally {
    await doc.cleanup();
  }
  return { text: parts.join(" "), pages: pageCount, totalItems };
}

export const pdfExtractor: DocumentExtractor = {
  id: "pdf-pdfjs",
  format: "pdf",
  supports: (m) => PDF_MIMES.has(m),
  async extract(bytes, m): Promise<ExtractedDocument> {
    const base = { mimeType: m, format: "pdf", metadata: { extractor: "pdf-pdfjs" } };
    let raw: { text: string; pages: number; totalItems: number };
    try {
      raw = await readPdfText(bytes);
    } catch (err) {
      // A malformed / unreadable PDF is a real failure, never a fake success.
      const code = (err as { name?: string })?.name;
      return {
        ok: false,
        status: "CORRUPTED",
        ...base,
        error: { code: code ? `PDF_${code}` : "PDF_PARSE_FAILED", message: `PDF could not be parsed (${code ?? "parse error"})` },
      };
    }
    const text = normalizeText(raw.text);
    if (text.length === 0) {
      // No extractable text layer: an image-only / scanned page. OCR is OUT OF
      // SCOPE (spec §6/§20) so this is honestly UNSUPPORTED_WITHOUT_OCR, not OK.
      return {
        ok: false,
        status: "UNSUPPORTED_WITHOUT_OCR",
        ...base,
        metadata: { extractor: "pdf-pdfjs", pages: raw.pages },
        error: { code: "NO_TEXT_LAYER", message: "PDF has no extractable text layer; OCR is not in scope" },
      };
    }
    if (text.length > MAX_EXTRACTED_CHARS) {
      return { ok: false, status: "TOO_LARGE", ...base, error: { code: "TEXT_TOO_LARGE", message: `extracted ${text.length} > MAX_EXTRACTED_CHARS ${MAX_EXTRACTED_CHARS}` } };
    }
    const warnings: string[] = [];
    if (raw.pages > MAX_PDF_PAGES) warnings.push(`text truncated to first ${MAX_PDF_PAGES} of ${raw.pages} pages`);
    return withCanonicalHash({ ok: true, status: "OK", ...base, text, ...(warnings.length ? { warnings } : {}), metadata: { extractor: "pdf-pdfjs", pages: raw.pages } });
  },
};

// ---------------------------------------------------------------------------
// DOCX — real raw-text extraction via mammoth (no macros/scripts/embeds).
// ---------------------------------------------------------------------------

async function readDocxText(bytes: Uint8Array): Promise<string> {
  // Lazy import keeps the DOCX library off the contract/boot surface.
  const mammoth = (await import("mammoth")).default;
  const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
  const messages = (result.messages ?? []) as Array<{ type?: string }>;
  const fatal = messages.some((mm) => mm?.type === "error");
  if (fatal) throw new Error("DOCX_STRUCTURE_ERROR");
  return String(result.value ?? "");
}

export const docxExtractor: DocumentExtractor = {
  id: "docx-mammoth",
  format: "docx",
  supports: (m) => DOCX_MIMES.has(m),
  async extract(bytes, m): Promise<ExtractedDocument> {
    const base = { mimeType: m, format: "docx", metadata: { extractor: "docx-mammoth" } };
    let decoded: string;
    try {
      decoded = await readDocxText(bytes);
    } catch (err) {
      // A corrupt / non-zip / missing-part DOCX is a real failure, never success.
      return {
        ok: false,
        status: "CORRUPTED",
        ...base,
        error: { code: "DOCX_PARSE_FAILED", message: `DOCX could not be parsed (${(err as Error)?.message ?? "parse error"})` },
      };
    }
    const text = normalizeText(decoded);
    if (text.length === 0) {
      return { ok: false, status: "EMPTY_DOCUMENT", ...base, error: { code: "EMPTY_DOCUMENT", message: "DOCX has no text after extraction" } };
    }
    if (text.length > MAX_EXTRACTED_CHARS) {
      return { ok: false, status: "TOO_LARGE", ...base, error: { code: "TEXT_TOO_LARGE", message: `extracted ${text.length} > MAX_EXTRACTED_CHARS ${MAX_EXTRACTED_CHARS}` } };
    }
    return withCanonicalHash({ ok: true, status: "OK", ...base, text, metadata: { extractor: "docx-mammoth" } });
  },
};

// ---------------------------------------------------------------------------
// Registry + the async port the pipeline depends on (spec §3/§9).
// ---------------------------------------------------------------------------

/** The ordered extractor set. Adding a format = add an adapter here. */
export const DOCUMENT_EXTRACTORS: readonly DocumentExtractor[] = Object.freeze([
  plainTextExtractor,
  markdownExtractor,
  pdfExtractor,
  docxExtractor,
]);

/** True when a MIME maps to a supported canonical-text extractor (PDF/DOCX now
 *  eligible — the F65 blockage is removed; legacy .doc and OCR are still gated). */
export function isDocumentKnowledgeEligibleMime(mimeType: string | undefined): boolean {
  if (!mimeType) return false;
  const m = canonicalMime(mimeType);
  return TEXT_MIMES.has(m) || PDF_MIMES.has(m) || DOCX_MIMES.has(m);
}

export interface ExtractCanonicalTextArgs {
  bytes: Uint8Array;
  mimeType: string;
}

/** The single async extraction boundary. Fail-closed, deterministic, no side
 *  effects beyond CPU. Never runs document code, never calls a LLM, never gains
 *  execution authority (spec §4/§14).
 *
 *  NAME NOTE: deliberately NOT named after the F19 `@kelyos/core` document-IR
 *  authority engine (the bytes-to-structured-IR extractor). This F67 port is a
 *  DIFFERENT, non-authority plane (bytes -> canonical text), so a distinct name
 *  avoids both a conceptual collision and a false positive in the document-plane
 *  single-consumer architecture guard. */
export async function extractCanonicalText(args: ExtractCanonicalTextArgs): Promise<ExtractedDocument> {
  const { bytes, mimeType } = args;
  const m = canonicalMime(mimeType);

  // Global byte gates first (shared with the F65 text policy), independent of format.
  if (bytes.byteLength === 0) {
    return { ok: false, status: "EMPTY_DOCUMENT", mimeType: m, format: "unknown", error: { code: "EMPTY_DOCUMENT", message: "object has zero bytes" }, metadata: { extractor: "none" } };
  }
  if (bytes.byteLength > MAX_OBJECT_BYTES) {
    return { ok: false, status: "TOO_LARGE", mimeType: m, format: "unknown", error: { code: "OBJECT_TOO_LARGE", message: `object size ${bytes.byteLength} > MAX_OBJECT_BYTES ${MAX_OBJECT_BYTES}` }, metadata: { extractor: "none" } };
  }

  // Legacy binary Word stays gated (no dependency added — spec §7/§16 widening ban).
  if (DOCX_GATED_MIMES.has(m)) {
    return { ok: false, status: "GATED_BLOCKED", mimeType: m, format: "unknown", error: { code: "FORMAT_GATED_BLOCKED", message: `MIME "${m}" (legacy binary Word) is out of scope; no dependency added (spec §7)` }, metadata: { extractor: "none" } };
  }

  const extractor = DOCUMENT_EXTRACTORS.find((e) => e.supports(m));
  if (!extractor) {
    return { ok: false, status: "UNSUPPORTED_FORMAT", mimeType: m, format: "unknown", error: { code: "NOT_KNOWLEDGE_FORMAT", message: `MIME "${m}" is not a supported document format` }, metadata: { extractor: "none" } };
  }
  return await extractor.extract(bytes, m);
}
