// services/api/document-extraction — FOUNDATION-65 DETERMINISTIC TEXT EXTRACTION.
// Turns raw Object Storage BYTES into normalized text for the (unchanged) F62
// chunking -> F63 embedding -> pgvector pipeline. It performs NO ingestion, NO
// embedding, NO DB write, NO network, NO LLM: pure bytes -> text.
//
// FORMAT HONESTY (spec §5/§6/§7): support is declared ONLY where a real,
// dependency-free extractor exists.
//  - text/plain and Markdown variants  -> IMPLEMENTED + RUNTIME-PROVEN (byte
//    decode + deterministic normalization; no external library required).
//  - application/pdf, DOCX             -> GATED-BLOCKED. There is NO pdf/docx
//    parser dependency installed and adding a heavyweight parser + OCR/vision
//    is explicitly out of scope (§6/§22). We NEVER pretend a scanned/typed PDF
//    was read: we return GATED_BLOCKED with an explicit reason.
//  - anything else                     -> UNSUPPORTED_FORMAT (fail-closed).
//
// DETERMINISTIC LIMITS (spec §16): MAX_OBJECT_BYTES caps the fetched binary;
// MAX_EXTRACTED_CHARS caps the produced text. Exceeding a limit is an explicit
// REJECTED/TOO_LARGE outcome, never a silent truncation. No async distributed
// processing is introduced.
//
// This module creates NO authority and NO execution door.

/** Extraction outcome classification. */
export const EXTRACTION_STATUSES = [
  "OK",
  "UNSUPPORTED_FORMAT",
  "GATED_BLOCKED",
  "EMPTY_DOCUMENT",
  "TOO_LARGE",
  "CORRUPTED",
] as const;
export type ExtractionStatus = (typeof EXTRACTION_STATUSES)[number];

/** Maximum manageable object size (bytes) for this foundation. §16. */
export const MAX_OBJECT_BYTES = 5 * 1024 * 1024; // 5 MiB
/** Maximum extracted (normalized) text size (chars). §16. */
export const MAX_EXTRACTED_CHARS = 200_000;

/** MIME types handled by a dependency-free UTF-8 text extraction. */
const TEXT_MIMES = new Set<string>([
  "text/plain",
  "text/markdown",
  "text/x-markdown",
  "text/md",
  "text/commonmark",
  "application/markdown",
  "application/x-markdown",
]);

/** MIME types that WOULD require an external parser we deliberately do not add
 *  (spec §6/§7/§22: no OCR, no Vision, no heavy parser subsystem here). */
const GATED_MIMES = new Set<string>([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document", // .docx
  "application/msword", // .doc
]);

export interface ExtractResult {
  ok: boolean;
  status: ExtractionStatus;
  /** Present only when status === "OK". */
  text?: string;
  /** The canonical format label that was extracted ("plain-text" | "markdown"). */
  format?: string;
  error?: { code: string; message: string };
}

/** Strips MIME parameters (e.g. "text/plain; charset=utf-8" -> "text/plain"). */
function canonicalMime(mimeType: string): string {
  return mimeType.split(";")[0]!.trim().toLowerCase();
}

/** True when this MIME can, in principle, become Knowledge text (eligibility
 *  check per §18 — an explicit decision, never implicit bucket-wide ingestion). */
export function isKnowledgeEligibleMime(mimeType: string | undefined): boolean {
  if (!mimeType) return false;
  return TEXT_MIMES.has(canonicalMime(mimeType));
}

/** Deterministic normalization: strip BOM, unify newlines, collapse >1 blank
 *  line to exactly one blank line, trim outer whitespace. Pure. */
export function normalizeText(raw: string): string {
  let t = raw;
  if (t.charCodeAt(0) === 0xfeff) t = t.slice(1); // BOM
  t = t.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  t = t.replace(/[ \t\u00a0]+$/gm, ""); // trailing whitespace per line
  t = t.replace(/\n{3,}/g, "\n\n"); // collapse 2+ blank lines to one
  return t.trim();
}

/** Maps a text MIME to a stable format label for provenance/metadata. */
function formatLabel(mimeType: string): string {
  const m = canonicalMime(mimeType);
  if (m === "text/plain") return "plain-text";
  return "markdown";
}

export interface ExtractArgs {
  bytes: Uint8Array;
  mimeType: string;
}

/** Extracts normalized text from raw object bytes. Fail-closed on every edge. */
export function extractTextFromObject(args: ExtractArgs): ExtractResult {
  const { bytes, mimeType } = args;

  if (bytes.byteLength === 0) {
    return { ok: false, status: "EMPTY_DOCUMENT", error: { code: "EMPTY_DOCUMENT", message: "object has zero bytes" } };
  }
  if (bytes.byteLength > MAX_OBJECT_BYTES) {
    return {
      ok: false,
      status: "TOO_LARGE",
      error: { code: "OBJECT_TOO_LARGE", message: `object size ${bytes.byteLength} > MAX_OBJECT_BYTES ${MAX_OBJECT_BYTES}` },
    };
  }

  const m = canonicalMime(mimeType);

  if (GATED_MIMES.has(m)) {
    return {
      ok: false,
      status: "GATED_BLOCKED",
      error: {
        code: "FORMAT_GATED_BLOCKED",
        message: `MIME "${m}" requires an external parser/OCR not installed in this foundation (spec §6/§7/§22); not fabricated`,
      },
    };
  }

  if (!TEXT_MIMES.has(m)) {
    return { ok: false, status: "UNSUPPORTED_FORMAT", error: { code: "NOT_KNOWLEDGE_FORMAT", message: `MIME "${m}" is not a supported knowledge text format` } };
  }

  // Decode strictly: invalid UTF-8 throws -> CORRUPTED (never a lossy fake read).
  let decoded: string;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, status: "CORRUPTED", error: { code: "DECODE_FAILED", message: "bytes are not valid UTF-8 text" } };
  }

  const text = normalizeText(decoded);
  if (text.length === 0) {
    return { ok: false, status: "EMPTY_DOCUMENT", error: { code: "EMPTY_DOCUMENT", message: "no text after normalization" } };
  }
  if (text.length > MAX_EXTRACTED_CHARS) {
    return {
      ok: false,
      status: "TOO_LARGE",
      error: { code: "TEXT_TOO_LARGE", message: `extracted ${text.length} > MAX_EXTRACTED_CHARS ${MAX_EXTRACTED_CHARS}` },
    };
  }

  return { ok: true, status: "OK", text, format: formatLabel(m) };
}
