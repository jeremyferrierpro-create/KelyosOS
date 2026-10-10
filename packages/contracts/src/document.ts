// @kelyos/contracts/document — FOUNDATION-19 DOCUMENT ENGINE contract.
// DocumentIR is the CONCRETE PAYLOAD of a KelyosIr root with
// irType "DOCUMENT": it is deliberately NOT a new IR authority (the F16
// doctrine: "adding a concrete IR is an additive payload for one of these
// irTypes, never a second IR authority"). Validation goes THROUGH the F17
// Validator Foundation (validateIr) as a specialized layer — never beside it.
//
// The contract is provider-agnostic, serializable, deterministic, validable
// without any LLM, and independent of filesystem, network, Ollama, PostgreSQL,
// pgvector and Figma (§5). Metadata and provenance values that were not really
// observed stay ABSENT or UNKNOWN — never invented (§6).

import type { KelyosIr, Provenance } from "./intelligence.js";
import { isSerializable } from "./intelligence.js";
import { validateIr, type IrIssue } from "./validator.js";

/** Version tag of the document specialization layer (distinct from the base
 *  f16.1 and foundation f17.1 stamps so a proof records the deciding layer). */
export const DOCUMENT_VALIDATOR_VERSION = "f19.1" as const;

/** Identity of the deterministic engine that produces DOCUMENT payloads.
 *  These are TRUE self-reported constants (no model is involved). The engine
 *  uses them ONLY as fallback where the caller's provenance leaves the field
 *  UNKNOWN — the root otherwise ECHOES provenance, so F17 coherence holds by
 *  construction and nothing is ever invented (§6). */
export const DOCUMENT_ENGINE_PROVIDER = "kelyos-core" as const;
export const DOCUMENT_ENGINE_MODEL = "pdf-text-extract-v1" as const;

/** Only the formats the F19 foundation actually extracts deterministically.
 *  Widening is additive; unknown formats must fail closed, never fall back. */
export const DOCUMENT_SOURCE_FORMATS = ["PDF"] as const;
export type DocumentSourceFormat = (typeof DOCUMENT_SOURCE_FORMATS)[number];

/** Structured error codes of the document layer (registered, machine-
 *  matchable — §17 F19 contract on structured errors). */
export const DOCUMENT_ERROR_CODES = [
  "DOCUMENT_TYPE_MISMATCH",
  "DOCUMENT_PAYLOAD_INVALID",
  "DOCUMENT_FORMAT_UNSUPPORTED",
  "DOCUMENT_HASH_INVALID",
  "DOCUMENT_SIZE_INVALID",
  "DOCUMENT_PAGES_INCONSISTENT",
  "DOCUMENT_ELEMENT_INVALID",
  "DOCUMENT_METADATA_INVALID",
  "DOCUMENT_WARNING_INVALID",
  "DOCUMENT_NOT_SERIALIZABLE",
] as const;
export type DocumentErrorCode = (typeof DOCUMENT_ERROR_CODES)[number];

/** Documentary metadata: only values REALLY observed in the source. A field
 *  that was not present is ABSENT (not "", not a guess, not a default) — §6.
 *  Date strings are copied verbatim from the source, never interpreted. */
export interface DocumentIrMetadata {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  creator?: string;
  producer?: string;
  creationDate?: string;
  modDate?: string;
  /** Format version declared in the source header (e.g. "1.4"). */
  formatVersion?: string;
}

/** Smallest ordered unit: one shown text element (a line/run) on a page.
 *  Only TEXT exists in F19 — images/tables/vectors are future phases and no
 *  speculative fields are added for them (§5: no speculative fields). */
export interface DocumentIrElement {
  kind: "TEXT";
  text: string;
  /** Zero-based position of this element within its block (stable order). */
  elementIndex: number;
}

/** A block of consecutive elements (one BT..ET span in PDF terms). */
export interface DocumentIrBlock {
  /** Zero-based block position within the page (stable order). */
  blockIndex: number;
  elements: readonly DocumentIrElement[];
}

/** One page: 1-based number (human convention) + ordered blocks. */
export interface DocumentIrPage {
  pageNumber: number;
  blocks: readonly DocumentIrBlock[];
}

/** The concrete DOCUMENT payload carried by KelyosIr.payload. */
export interface DocumentPayload {
  sourceFormat: DocumentSourceFormat;
  /** sha256 hex over the EXACT source bytes provided to the extractor
   *  (§10: never derived from file name, path, time or random id). */
  sourceHash: string;
  /** Byte length of the source content actually provided. */
  sourceSizeBytes: number;
  /** Must equal pages.length (structural consistency, §16 fail-closed). */
  pageCount: number;
  pages: readonly DocumentIrPage[];
  metadata: DocumentIrMetadata;
  /** Traceability of partial extraction problems (explicit, never silent). */
  extractionWarnings: readonly string[];
}

/** A DocumentIR IS a KelyosIr root narrowed to the DOCUMENT payload. This
 *  alias adds no new authority — it documents the intended composition. */
export type DocumentIr = Omit<KelyosIr, "irType" | "payload"> & {
  irType: "DOCUMENT";
  payload: DocumentPayload;
};

/** Issue of the document layer: the F17 root codes (carried through unchanged
 *  from validateIr) PLUS the registered DOCUMENT_* codes. A wider union, not
 *  a parallel issue system. */
export type DocumentIssueCode = DocumentErrorCode | IrIssue["code"];
export interface DocumentIssue {
  code: DocumentIssueCode;
  path: string;
  message: string;
}

/** Result of the specialized document layer. Same observable shape as every
 *  validation result (ok/errors/issues/validatorVersion) — compatible by
 *  construction, without extending or touching the F17 authority type. */
export interface DocumentValidationResult {
  ok: boolean;
  errors: readonly string[];
  issues: readonly DocumentIssue[];
  validatorVersion: string;
}

/** Provenance stays the F16 contract; re-exported type-only for consumers. */
export type { Provenance };

function isStr(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}
function isUint(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

/**
 * Specialized validation layer (§15): composes the F17 Validator Foundation
 * for the root, then checks the DOCUMENT payload invariants. It never
 * re-implements root checks and never replaces the single validator.
 */
export function validateDocumentIr(input: unknown): DocumentValidationResult {
  const issues: DocumentIssue[] = [];

  // Root layer: the single validateIr authority decides identity/version/
  // structure/coherence/serializability of the KelyosIr envelope.
  const root = validateIr(input);
  issues.push(...root.issues);

  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return build(issues);
  }
  const x = input as Partial<KelyosIr>;
  if (x.irType !== "DOCUMENT") {
    issues.push({
      code: "DOCUMENT_TYPE_MISMATCH",
      path: "irType",
      message: `a DocumentIR root must carry irType "DOCUMENT", got "${String(x.irType)}"`,
    });
    return build(issues);
  }
  validatePayload(x.payload, issues);
  return build(issues);
}

function validatePayload(p: unknown, issues: DocumentIssue[]): void {
  if (!p || typeof p !== "object" || Array.isArray(p)) {
    issues.push({ code: "DOCUMENT_PAYLOAD_INVALID", path: "payload", message: "payload must be an object" });
    return;
  }
  const x = p as Partial<DocumentPayload>;
  if (!x.sourceFormat || !DOCUMENT_SOURCE_FORMATS.includes(x.sourceFormat)) {
    issues.push({
      code: "DOCUMENT_FORMAT_UNSUPPORTED",
      path: "payload.sourceFormat",
      message: `sourceFormat must be one of ${DOCUMENT_SOURCE_FORMATS.join(",")} (fail closed: no fallback parser)`,
    });
  }
  if (!isStr(x.sourceHash) || !/^[0-9a-f]{64}$/.test(x.sourceHash)) {
    issues.push({ code: "DOCUMENT_HASH_INVALID", path: "payload.sourceHash", message: "sourceHash must be a 64-char lowercase sha256 hex" });
  }
  if (!isUint(x.sourceSizeBytes)) {
    issues.push({ code: "DOCUMENT_SIZE_INVALID", path: "payload.sourceSizeBytes", message: "sourceSizeBytes must be a non-negative integer" });
  }
  if (!Array.isArray(x.pages)) {
    issues.push({ code: "DOCUMENT_PAGES_INCONSISTENT", path: "payload.pages", message: "pages must be an array" });
    return;
  }
  if (x.pageCount !== x.pages.length) {
    issues.push({ code: "DOCUMENT_PAGES_INCONSISTENT", path: "payload.pageCount", message: `pageCount ${String(x.pageCount)} != pages.length ${x.pages.length}` });
  }
  const pages: readonly unknown[] = x.pages;
  pages.forEach((pv: unknown, pi: number) => {
    const page = pv as Partial<DocumentIrPage> | null;
    if (!page || typeof page !== "object" || !Array.isArray(page.blocks) || page.pageNumber !== pi + 1) {
      issues.push({ code: "DOCUMENT_PAGES_INCONSISTENT", path: `payload.pages[${pi}]`, message: "pages must be ordered with pageNumber = index + 1 and an array of blocks" });
      return;
    }
    const blocks: readonly unknown[] = page.blocks;
    blocks.forEach((bv: unknown, bi: number) => {
      const b = bv as Partial<DocumentIrBlock> | null;
      if (!b || typeof b !== "object" || !Array.isArray(b.elements) || b.blockIndex !== bi) {
        issues.push({ code: "DOCUMENT_PAGES_INCONSISTENT", path: `payload.pages[${pi}].blocks[${bi}]`, message: "blocks must be ordered with blockIndex = position" });
        return;
      }
      const elements: readonly unknown[] = b.elements;
      elements.forEach((ev: unknown, ei: number) => {
        const el = ev as Partial<DocumentIrElement> | null;
        if (!el || el.kind !== "TEXT" || typeof el.text !== "string" || el.elementIndex !== ei) {
          issues.push({ code: "DOCUMENT_ELEMENT_INVALID", path: `payload.pages[${pi}].blocks[${bi}].elements[${ei}]`, message: "elements must be ordered TEXT elements with a string text" });
        }
      });
    });
  });
  if (!x.metadata || typeof x.metadata !== "object" || Array.isArray(x.metadata)) {
    issues.push({ code: "DOCUMENT_METADATA_INVALID", path: "payload.metadata", message: "metadata must be an object (absent values stay ABSENT, never invented)" });
  } else {
    for (const [k, v] of Object.entries(x.metadata)) {
      if (!isStr(v)) issues.push({ code: "DOCUMENT_METADATA_INVALID", path: `payload.metadata.${k}`, message: "metadata values must be non-empty strings copied verbatim from the source" });
    }
  }
  if (!Array.isArray(x.extractionWarnings) || !x.extractionWarnings.every((w: unknown) => isStr(w))) {
    issues.push({ code: "DOCUMENT_WARNING_INVALID", path: "payload.extractionWarnings", message: "extractionWarnings must be a non-empty-string array (explicit traceability)" });
  }
  if (!isSerializable(p)) {
    issues.push({ code: "DOCUMENT_NOT_SERIALIZABLE", path: "payload", message: "payload contains a non-deterministic representation" });
  }
}

function build(issues: readonly DocumentIssue[]): DocumentValidationResult {
  const blocking = issues.filter(
    (i) => i.code !== "IR_PROVENANCE_UNKNOWN" && i.code !== "IR_NOT_MARKED_VALIDATED",
  );
  // ok only if the root layer AND the document layer are both clean.
  const okNow = blocking.length === 0;
  return Object.freeze({
    ok: okNow,
    errors: blocking.map((i) => `${i.code} (${i.path}): ${i.message}`),
    issues: Object.freeze(issues.map((i) => Object.freeze({ ...i }))) as readonly DocumentIssue[],
    validatorVersion: DOCUMENT_VALIDATOR_VERSION,
  });
}
