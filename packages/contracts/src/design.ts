// @kelyos/contracts/design — FOUNDATION-20 VISION / DESIGN ENGINE contract.
// DesignIR is the CONCRETE PAYLOAD of a KelyosIr root with irType "DESIGN",
// following the pattern established by DocumentIR (F19): the model's visual
// analysis is NOT the authoritative Design IR. VisualAnalysis (probabilistic,
// flat, id-referenced) is NORMALIZED deterministically into a DesignIR tree
// (nested, cycle-free by construction) which validates THROUGH the single F17
// authority validateIr — never beside it (§5.4, §14).
//
// No vision provider (§16), no Figma (§17), no HTML/CSS renderer (§18), no
// network, no filesystem, no clock: this module is pure deterministic CPU on
// plain data. Unknown values stay UNKNOWN or ABSENT — never invented (§11).

import type { KelyosIr, Provenance } from "./intelligence.js";
import { UNKNOWN, isSerializable, validateProvenance } from "./intelligence.js";
import { validateIr, type IrIssue } from "./validator.js";
import { hashContent } from "./context.js";

/** Version stamp of the design specialization layer (f16.1 base, f17.1
 *  foundation, f19.1 document, f20.1 design — proofs record the layer). */
export const DESIGN_VALIDATOR_VERSION = "f20.1" as const;

/** True self-reported identity of the local deterministic normalizer, used
 *  ONLY where the analysis provenance leaves a field UNKNOWN (§11). */
export const DESIGN_ENGINE_PROVIDER = "kelyos-core" as const;
export const DESIGN_ENGINE_MODEL = "design-normalize-v1" as const;

/** Element categories — the minimal set justified by §6 for reconstructing a
 *  visual interface. COMPONENT is deliberately EXCLUDED: no component system
 *  exists in F20 (no speculative types). */
export const DESIGN_CATEGORIES = ["FRAME", "TEXT", "IMAGE", "SHAPE", "GROUP", "ICON", "CONTROL"] as const;
export type DesignCategory = (typeof DESIGN_CATEGORIES)[number];

/** Single supported unit (§6: explicit unit). Widening is additive later. */
export const DESIGN_VIEWPORT_UNITS = ["PX"] as const;
export type DesignViewportUnit = (typeof DESIGN_VIEWPORT_UNITS)[number];

export const DESIGN_ORIENTATIONS = ["PORTRAIT", "LANDSCAPE", "SQUARE"] as const;
export type DesignOrientation = (typeof DESIGN_ORIENTATIONS)[number];

/** Deterministic structural bounds (§16 safety): pathological inputs are
 *  REFUSED, never truncated, and future renderers get a size ceiling. */
export const DESIGN_MAX_ELEMENTS = 2000;
export const DESIGN_MAX_DEPTH = 64;

/* ----------------------------- error codes ----------------------------- */

export const DESIGN_ERROR_CODES = [
  "DESIGN_TYPE_MISMATCH",
  "DESIGN_PAYLOAD_INVALID",
  "DESIGN_VIEWPORT_INVALID",
  "DESIGN_UNIT_UNSUPPORTED",
  "DESIGN_VIEWPORT_INCOHERENT",
  "DESIGN_ELEMENTS_INVALID",
  "DESIGN_DUPLICATE_ID",
  "DESIGN_ELEMENT_INVALID",
  "DESIGN_GEOMETRY_INVALID",
  "DESIGN_STYLE_INVALID",
  "DESIGN_LIMIT_EXCEEDED",
  "DESIGN_HASH_INVALID",
  "DESIGN_HASH_MISMATCH",
  "DESIGN_NOT_SERIALIZABLE",
] as const;
export type DesignErrorCode = (typeof DESIGN_ERROR_CODES)[number];

export const VA_ERROR_CODES = [
  "VA_INPUT_INVALID",
  "VA_ID_INVALID",
  "VA_VIEWPORT_INVALID",
  "VA_UNIT_UNSUPPORTED",
  "VA_ELEMENTS_INVALID",
  "VA_ELEMENT_INVALID",
  "VA_GEOMETRY_INVALID",
  "VA_STYLE_INVALID",
  "VA_PROVENANCE_INVALID",
  "VA_NOT_SERIALIZABLE",
] as const;
export type VaErrorCode = (typeof VA_ERROR_CODES)[number];

export const NORMALIZE_ERROR_CODES = [
  "NORMALIZE_DUPLICATE_ID",
  "NORMALIZE_PARENT_UNKNOWN",
  "NORMALIZE_CYCLE",
  "NORMALIZE_NO_ELEMENTS",
  "NORMALIZE_LIMIT_EXCEEDED",
] as const;
export type NormalizeErrorCode = (typeof NORMALIZE_ERROR_CODES)[number];

export type DesignIssueCode =
  | DesignErrorCode
  | VaErrorCode
  | NormalizeErrorCode
  | IrIssue["code"];

/** Issue: { code, path, message } — the single structured format (§14). */
export interface DesignIssue {
  code: DesignIssueCode;
  path: string;
  message: string;
}

/** Validation result: same observable shape as every KelyOS validation
 *  result, without extending or touching the F17/F19 authority types. */
export interface DesignValidationResult {
  ok: boolean;
  errors: readonly string[];
  issues: readonly DesignIssue[];
  validatorVersion: string;
}

/* ------------------------------ contracts ------------------------------ */

/** Box geometry (§7). All four values must be FINITE numbers; width/height
 *  must be >= 0. NaN/Infinity are structurally refused, never coerced. */
export interface DesignGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The minimal style primitives needed to describe a visual structure (§8).
 *  This is NOT a CSS copy: only observed, normalizable primitives live here. */
export interface DesignStyle {
  /** Lowercase hex color: #rrggbb or #rrggbbaa. */
  fill?: string;
  /** 0..1 finite. */
  opacity?: number;
  /** Lowercase hex color. */
  stroke?: string;
  /** Finite > 0, in viewport units. */
  fontSize?: number;
  /** Integer 1..1000. */
  fontWeight?: number;
  /** Finite >= 0. */
  cornerRadius?: number;
  /** Finite >= 0. */
  padding?: number;
}

/** A normalized design element. NESTED children make parent/multiple-parent
 *  and cycle violations structurally impossible (§9 invariant holds by
 *  construction); ordering is explicit in each children array. */
export interface DesignElement {
  elementId: string;
  category: DesignCategory;
  /** ABSENT when not observed — never invented (§13). */
  geometry?: DesignGeometry;
  style?: DesignStyle;
  /** Observed text content (typically TEXT elements); empty string allowed. */
  text?: string;
  children: readonly DesignElement[];
}

export interface DesignViewport {
  width: number;
  height: number;
  unit: DesignViewportUnit;
}

/** The concrete DESIGN payload carried by KelyosIr.payload. */
export interface DesignPayload {
  viewport: DesignViewport;
  /** Only when explicitly declared; must COHERE with the viewport dimensions
   *  (checked, never derived — deriving would be silent repair). */
  orientation?: DesignOrientation;
  /** Ordered top-level elements. An empty design is refused, not fabricated. */
  roots: readonly DesignElement[];
  /** hashContent over { viewport, orientation, roots } — canonical key-sorted
   *  sha256 (the SINGLE F18 canonical hash reused, no second hash authority). */
  contentHash: string;
}

/** A DesignIr IS a KelyosIr root narrowed to the DESIGN payload (alias, not
 *  a second root — §5.4). */
export type DesignIr = Omit<KelyosIr, "irType" | "payload"> & {
  irType: "DESIGN";
  payload: DesignPayload;
};

/** Probabilistic, FLAT visual analysis as a future model/tool may emit it.
 *  VisualAnalysis ≠ DesignIR (§12): it references parents by id (so it CAN
 *  be cyclic or incoherent — which is exactly why normalization fails closed)
 *  and carries per-element estimated confidence. */
export interface VisualAnalysisElement {
  elementId: string;
  /** Absent or null ⇒ declared top level. A non-UNKNOWN reference must exist. */
  parentId?: string | null;
  category: DesignCategory;
  geometry?: DesignGeometry;
  style?: DesignStyle;
  text?: string;
  /** 0..1 measured estimate or null ⇒ UNKNOWN. Never a fabricated score. */
  confidence?: number | null;
}

export interface VisualAnalysis {
  analysisId: string;
  viewport: DesignViewport;
  orientation?: DesignOrientation;
  elements: readonly VisualAnalysisElement[];
  /** The SINGLE F16 provenance authority, caller-provided, never invented. */
  provenance: Provenance;
  /** Caller-provided observation time; absent ⇒ UNKNOWN downstream (§11). */
  createdAt?: string;
}

/* ---------------------------- small helpers ---------------------------- */

const HEX_COLOR = /^#[0-9a-f]{6}([0-9a-f]{2})?$/;

function isStr(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

function geometryProblems(g: unknown): string | null {
  if (!g || typeof g !== "object" || Array.isArray(g)) return "geometry must be an object";
  const q = g as Partial<DesignGeometry>;
  for (const k of ["x", "y", "width", "height"] as const) {
    if (typeof q[k] !== "number" || !Number.isFinite(q[k])) return `${k} must be a finite number (NaN/Infinity refused)`;
  }
  if ((q as DesignGeometry).width < 0 || (q as DesignGeometry).height < 0) return "width/height must be >= 0";
  return null;
}

function styleProblems(s: unknown): string | null {
  if (!s || typeof s !== "object" || Array.isArray(s)) return "style must be an object";
  const q = s as Required<DesignStyle>;
  for (const k of ["fill", "stroke"] as const) {
    if (q[k] !== undefined && (typeof q[k] !== "string" || !HEX_COLOR.test(q[k]))) return `${k} must be a lowercase hex color #rrggbb[a]a`;
  }
  if (q.opacity !== undefined && !(typeof q.opacity === "number" && Number.isFinite(q.opacity) && q.opacity >= 0 && q.opacity <= 1)) return "opacity must be a finite 0..1";
  if (q.fontSize !== undefined && !(typeof q.fontSize === "number" && Number.isFinite(q.fontSize) && q.fontSize > 0)) return "fontSize must be a finite number > 0";
  if (q.fontWeight !== undefined && !(typeof q.fontWeight === "number" && Number.isInteger(q.fontWeight) && q.fontWeight >= 1 && q.fontWeight <= 1000)) return "fontWeight must be an integer 1..1000";
  for (const k of ["cornerRadius", "padding"] as const) {
    if (q[k] !== undefined && !(typeof q[k] === "number" && Number.isFinite(q[k]) && (q[k] as number) >= 0)) return `${k} must be a finite number >= 0`;
  }
  return null;
}

function viewportProblems(v: unknown): { code: DesignIssueCode; msg: string } | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return { code: "DESIGN_VIEWPORT_INVALID", msg: "viewport must be an object" };
  const q = v as Partial<DesignViewport>;
  if (typeof q.width !== "number" || !Number.isFinite(q.width) || q.width <= 0) return { code: "DESIGN_VIEWPORT_INVALID", msg: "viewport.width must be a finite number > 0" };
  if (typeof q.height !== "number" || !Number.isFinite(q.height) || q.height <= 0) return { code: "DESIGN_VIEWPORT_INVALID", msg: "viewport.height must be a finite number > 0" };
  if (q.unit !== "PX") return { code: "DESIGN_UNIT_UNSUPPORTED", msg: `viewport.unit must be a supported unit (PX), got "${String(q.unit)}"` };
  return null;
}

function orientationProblem(viewport: DesignViewport, orientation?: DesignOrientation): string | null {
  if (orientation === undefined) return null;
  if (!DESIGN_ORIENTATIONS.includes(orientation)) return `orientation must be one of ${DESIGN_ORIENTATIONS.join(",")}`;
  const { width, height } = viewport;
  if (orientation === "SQUARE" && width !== height) return "orientation SQUARE contradicts the viewport dimensions";
  if (orientation === "PORTRAIT" && !(height > width)) return "orientation PORTRAIT requires height > width";
  if (orientation === "LANDSCAPE" && !(width > height)) return "orientation LANDSCAPE requires width > height";
  return null;
}

/** Canonical object bound into contentHash — identical construction in the
 *  validator and the normalizer (absent orientation pins to null so the
 *  hash never depends on key presence tricks). */
function hashableDesignCore(p: { viewport: unknown; roots: unknown; orientation?: DesignOrientation }) {
  return { viewport: p.viewport, orientation: p.orientation ?? null, roots: p.roots };
}

/* --------------------------- DesignIR layer ---------------------------- */

/** Specialized validation over the SINGLE F17 authority (§14): validateIr
 *  decides the root envelope; this layer adds DESIGN payload invariants and
 *  re-computes the canonical content hash (binding, not trust). */
export function validateDesignIr(input: unknown): DesignValidationResult {
  const issues: DesignIssue[] = [];
  const root = validateIr(input);
  issues.push(...root.issues);

  if (!input || typeof input !== "object" || Array.isArray(input)) return build(issues);
  const x = input as Partial<KelyosIr>;
  if (x.irType !== "DESIGN") {
    issues.push({ code: "DESIGN_TYPE_MISMATCH", path: "irType", message: `a DesignIR root must carry irType "DESIGN", got "${String(x.irType)}"` });
    return build(issues);
  }
  validateDesignPayload(x.payload, issues);
  return build(issues);
}

function validateDesignPayload(p: unknown, issues: DesignIssue[]): void {
  if (!p || typeof p !== "object" || Array.isArray(p)) {
    issues.push({ code: "DESIGN_PAYLOAD_INVALID", path: "payload", message: "payload must be an object" });
    return;
  }
  const x = p as Partial<DesignPayload>;
  const vp = viewportProblems(x.viewport);
  if (vp) issues.push({ code: vp.code, path: "payload.viewport", message: vp.msg });
  if (x.viewport && !Array.isArray(x.viewport)) {
    const oProblem = orientationProblem(x.viewport as DesignViewport, x.orientation);
    if (oProblem) issues.push({ code: "DESIGN_VIEWPORT_INCOHERENT", path: "payload.orientation", message: oProblem });
  }
  if (!Array.isArray(x.roots) || x.roots.length === 0) {
    issues.push({ code: "DESIGN_ELEMENTS_INVALID", path: "payload.roots", message: "roots must be a NON-EMPTY array (an empty design is refused, never fabricated)" });
    return;
  }
  const seen = new Set<string>();
  let count = 0;
  const walk = (el: unknown, path: string, depth: number): void => {
    if (depth > DESIGN_MAX_DEPTH) {
      issues.push({ code: "DESIGN_LIMIT_EXCEEDED", path, message: `depth exceeds the deterministic ceiling ${DESIGN_MAX_DEPTH}` });
      return;
    }
    count += 1;
    if (count > DESIGN_MAX_ELEMENTS) {
      issues.push({ code: "DESIGN_LIMIT_EXCEEDED", path, message: `element count exceeds the deterministic ceiling ${DESIGN_MAX_ELEMENTS}` });
      return;
    }
    if (!el || typeof el !== "object" || Array.isArray(el)) {
      issues.push({ code: "DESIGN_ELEMENT_INVALID", path, message: "element must be an object" });
      return;
    }
    const q = el as Partial<DesignElement>;
    if (!isStr(q.elementId)) {
      issues.push({ code: "DESIGN_ELEMENT_INVALID", path, message: "elementId must be a non-empty string" });
    } else if (seen.has(q.elementId)) {
      issues.push({ code: "DESIGN_DUPLICATE_ID", path: `${path}.elementId`, message: `elementId "${q.elementId}" appears more than once (stable identity violated)` });
    } else {
      seen.add(q.elementId);
    }
    if (!q.category || !DESIGN_CATEGORIES.includes(q.category)) {
      issues.push({ code: "DESIGN_ELEMENT_INVALID", path: `${path}.category`, message: `category must be one of ${DESIGN_CATEGORIES.join(",")}` });
    }
    if (q.geometry !== undefined) {
      const g = geometryProblems(q.geometry);
      if (g) issues.push({ code: "DESIGN_GEOMETRY_INVALID", path: `${path}.geometry`, message: g });
    }
    if (q.style !== undefined) {
      const s = styleProblems(q.style);
      if (s) issues.push({ code: "DESIGN_STYLE_INVALID", path: `${path}.style`, message: s });
    }
    if (q.text !== undefined && typeof q.text !== "string") {
      issues.push({ code: "DESIGN_ELEMENT_INVALID", path: `${path}.text`, message: "text must be a string when present" });
    }
    if (!Array.isArray(q.children)) {
      issues.push({ code: "DESIGN_ELEMENT_INVALID", path: `${path}.children`, message: "children must be an array (explicit deterministic order)" });
      return;
    }
    q.children.forEach((c, i) => walk(c, `${path}.children[${i}]`, depth + 1));
  };
  x.roots.forEach((r, i) => walk(r, `payload.roots[${i}]`, 1));

  if (!isStr(x.contentHash) || !/^[0-9a-f]{64}$/.test(x.contentHash)) {
    issues.push({ code: "DESIGN_HASH_INVALID", path: "payload.contentHash", message: "contentHash must be a 64-char lowercase sha256 hex" });
  } else {
    try {
      const recomputed = hashContent(hashableDesignCore({ viewport: x.viewport, orientation: x.orientation, roots: x.roots }));
      if (recomputed !== x.contentHash) {
        issues.push({ code: "DESIGN_HASH_MISMATCH", path: "payload.contentHash", message: "contentHash does not bind the canonical {viewport, orientation, roots} content" });
      }
    } catch {
      issues.push({ code: "DESIGN_NOT_SERIALIZABLE", path: "payload", message: "payload contains a non-deterministic representation" });
    }
  }
  if (!isSerializable(p)) {
    issues.push({ code: "DESIGN_NOT_SERIALIZABLE", path: "payload", message: "payload contains a non-deterministic representation" });
  }
}

/* ------------------------- VisualAnalysis layer ------------------------ */

export function validateVisualAnalysis(analysis: unknown): DesignValidationResult {
  const issues: DesignIssue[] = [];
  if (!analysis || typeof analysis !== "object" || Array.isArray(analysis)) {
    issues.push({ code: "VA_INPUT_INVALID", path: "analysis", message: "a VisualAnalysis object is required" });
    return build(issues);
  }
  const a = analysis as Partial<VisualAnalysis>;
  if (!isStr(a.analysisId)) issues.push({ code: "VA_ID_INVALID", path: "analysisId", message: "analysisId must be a non-empty string" });
  const vp = viewportProblems(a.viewport);
  if (vp) issues.push({ code: vp.code === "DESIGN_UNIT_UNSUPPORTED" ? "VA_UNIT_UNSUPPORTED" : "VA_VIEWPORT_INVALID", path: "viewport", message: vp.msg });
  if (!Array.isArray(a.elements)) {
    issues.push({ code: "VA_ELEMENTS_INVALID", path: "elements", message: "elements must be an array" });
  } else {
    a.elements.forEach((e: unknown, i) => {
      const path = `elements[${i}]`;
      if (!e || typeof e !== "object" || Array.isArray(e)) {
        issues.push({ code: "VA_ELEMENT_INVALID", path, message: "analysis element must be an object" });
        return;
      }
      const q = e as Partial<VisualAnalysisElement>;
      if (!isStr(q.elementId)) issues.push({ code: "VA_ELEMENT_INVALID", path: `${path}.elementId`, message: "elementId must be a non-empty string" });
      if (!q.category || !DESIGN_CATEGORIES.includes(q.category)) issues.push({ code: "VA_ELEMENT_INVALID", path: `${path}.category`, message: `category must be one of ${DESIGN_CATEGORIES.join(",")}` });
      if (q.parentId !== undefined && q.parentId !== null && typeof q.parentId !== "string") issues.push({ code: "VA_ELEMENT_INVALID", path: `${path}.parentId`, message: "parentId must be a string or null/absent" });
      if (q.geometry !== undefined) {
        const g = geometryProblems(q.geometry);
        if (g) issues.push({ code: "VA_GEOMETRY_INVALID", path: `${path}.geometry`, message: g });
      }
      if (q.style !== undefined) {
        const s = styleProblems(q.style);
        if (s) issues.push({ code: "VA_STYLE_INVALID", path: `${path}.style`, message: s });
      }
      if (q.text !== undefined && typeof q.text !== "string") issues.push({ code: "VA_ELEMENT_INVALID", path: `${path}.text`, message: "text must be a string when present" });
      if (q.confidence !== undefined && q.confidence !== null && !(typeof q.confidence === "number" && Number.isFinite(q.confidence) && q.confidence >= 0 && q.confidence <= 1)) {
        issues.push({ code: "VA_ELEMENT_INVALID", path: `${path}.confidence`, message: "confidence must be a finite 0..1 or null (UNKNOWN)" });
      }
    });
  }
  if (!a.provenance) {
    issues.push({ code: "VA_PROVENANCE_INVALID", path: "provenance", message: "provenance is REQUIRED (F16 single authority); unknown values stay UNKNOWN" });
  } else {
    const pv = validateProvenance(a.provenance);
    if (!pv.ok) issues.push({ code: "VA_PROVENANCE_INVALID", path: "provenance", message: `provenance rejected by the F16 authority: ${pv.errors[0]}` });
  }
  if (!isSerializable(analysis)) {
    issues.push({ code: "VA_NOT_SERIALIZABLE", path: "analysis", message: "analysis contains a non-deterministic representation" });
  }
  return build(issues);
}

/* ---------------------------- normalization ---------------------------- */

export interface NormalizeOptions {
  irId?: string;
  createdAt?: string;
}

export type NormalizeResult =
  | { ok: true; ir: DesignIr; issues: readonly [] }
  | { ok: false; ir: null; issues: readonly DesignIssue[] };

/** Code-point sibling ordering is applied with a bare sort() on id arrays
 *  (locale-free, deterministic, §10). */

/**
 * Deterministic VisualAnalysis → DesignIR normalization (§12/§13).
 * Refuses invalid input, NEVER mutates it, never invents absent information,
 * conserves provenance, emits canonical ordering and a content-bound id.
 * No silent repair: anything incoherent is a structured refusal.
 */
export function normalizeVisualAnalysis(analysis: unknown, options: NormalizeOptions = {}): NormalizeResult {
  const structural = validateVisualAnalysis(analysis);
  if (!structural.ok) {
    return { ok: false, ir: null, issues: structural.issues.filter((i) => i.code !== "IR_PROVENANCE_UNKNOWN" && i.code !== "IR_NOT_MARKED_VALIDATED") };
  }
  const a = analysis as VisualAnalysis;
  const issues: DesignIssue[] = [];

  // 1. unique ids.
  const byId = new Map<string, VisualAnalysisElement>();
  for (const el of a.elements) {
    if (byId.has(el.elementId)) issues.push({ code: "NORMALIZE_DUPLICATE_ID", path: `elements(${el.elementId})`, message: `elementId "${el.elementId}" is declared more than once` });
    else byId.set(el.elementId, el);
  }
  // 2. declared parent references must exist (§9).
  for (const el of a.elements) {
    if (el.parentId != null && !byId.has(el.parentId)) {
      issues.push({ code: "NORMALIZE_PARENT_UNKNOWN", path: `elements(${el.elementId}).parentId`, message: `parentId "${el.parentId}" does not reference an existing element` });
    }
  }
  // 3. cycles: walk the declared parent chain, deterministic iteration order.
  const idsSorted = [...byId.keys()].sort();
  for (const id of idsSorted) {
    const seen = new Set<string>();
    let cur: string | null | undefined = id;
    while (cur != null) {
      if (seen.has(cur)) {
        issues.push({ code: "NORMALIZE_CYCLE", path: `elements(${id}).parentId`, message: `parent chain of "${id}" is cyclic — a design tree must be acyclic` });
        break;
      }
      seen.add(cur);
      cur = byId.get(cur)?.parentId ?? null;
    }
  }
  // 4. structural ceilings, REFUSED not truncated.
  if (a.elements.length === 0) issues.push({ code: "NORMALIZE_NO_ELEMENTS", path: "elements", message: "an analysis with zero elements normalizes to nothing — refused, never fabricated as an empty design" });
  if (a.elements.length > DESIGN_MAX_ELEMENTS) issues.push({ code: "NORMALIZE_LIMIT_EXCEEDED", path: "elements", message: `${a.elements.length} elements exceed the deterministic ceiling ${DESIGN_MAX_ELEMENTS}` });
  if (issues.length > 0) return { ok: false, ir: null, issues };

  // 5. build the nested tree with canonical sibling order.
  const childIds = new Map<string, string[]>();
  const rootIds: string[] = [];
  for (const el of a.elements) {
    if (el.parentId == null) rootIds.push(el.elementId);
    else {
      const list = childIds.get(el.parentId) ?? [];
      list.push(el.elementId);
      childIds.set(el.parentId, list);
    }
  }
  const buildElement = (id: string, depth: number): DesignElement => {
    const el = byId.get(id) as VisualAnalysisElement;
    const kids = [...(childIds.get(id) ?? [])].sort();
    const out: DesignElement = {
      elementId: el.elementId,
      category: el.category,
      ...(el.geometry !== undefined ? { geometry: structuredClone(el.geometry) } : {}),
      ...(el.style !== undefined ? { style: structuredClone(el.style) } : {}),
      ...(el.text !== undefined ? { text: el.text } : {}),
      children: kids.map((k) => buildElement(k, depth + 1)),
    };
    return out;
  };
  const sortedRootIds = [...rootIds].sort();
  const roots = sortedRootIds.map((id) => buildElement(id, 1));
  // depth ceiling applies to the built tree as well (declared chains under
  // the element cap can still nest pathologically).
  const maxDepth = (els: readonly DesignElement[], d: number): number =>
    els.reduce((m, e) => Math.max(m, e.children.length ? maxDepth(e.children, d + 1) : d), d);
  if (maxDepth(roots, 1) > DESIGN_MAX_DEPTH) {
    return { ok: false, ir: null, issues: [{ code: "NORMALIZE_LIMIT_EXCEEDED", path: "elements", message: `tree depth exceeds the deterministic ceiling ${DESIGN_MAX_DEPTH}` }] };
  }

  // 6. canonical assembly — frozen, provenance-conserving, content-bound.
  const orientIssue = orientationProblem(a.viewport, a.orientation);
  if (orientIssue) {
    return { ok: false, ir: null, issues: [{ code: "VA_VIEWPORT_INVALID", path: "orientation", message: orientIssue }] };
  }
  const core = {
    viewport: structuredClone(a.viewport),
    ...(a.orientation !== undefined ? { orientation: a.orientation } : {}),
    roots: deepFreeze(roots) as readonly DesignElement[],
  };
  const contentHash = hashContent(hashableDesignCore(core));
  const payload: DesignPayload = Object.freeze({ ...core, contentHash });
  const pv = a.provenance;
  const ir: DesignIr = {
    irVersion: "1",
    irType: "DESIGN",
    irId: options.irId ?? `design_${contentHash.slice(0, 16)}`,
    payload,
    // The analysis IS the source of this IR: traceability records it.
    sourceIds: [a.analysisId],
    // Coherence by construction (F17 policy, established in F19): the root
    // ECHOES provenance; the normalizer self-identifies only on UNKNOWN.
    provider: pv.provider === UNKNOWN ? DESIGN_ENGINE_PROVIDER : pv.provider,
    model: pv.model === UNKNOWN ? DESIGN_ENGINE_MODEL : pv.model,
    modelVersion: pv.modelVersion === UNKNOWN ? DESIGN_VALIDATOR_VERSION : pv.modelVersion,
    // Root confidence stays UNKNOWN: aggregating per-element estimates would
    // invent a number the analysis never produced (§11).
    confidence: null,
    provenance: structuredClone(pv),
    validationStatus: "UNVALIDATED",
    createdAt: a.createdAt ?? UNKNOWN,
  };
  // The returned graph is immutable end-to-end (§13: no retroactive mutation,
  // never a silent in-place "fix" downstream either).
  return { ok: true, ir: deepFreeze(ir), issues: [] };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

/* ------------------------------- builder ------------------------------- */

function build(issues: readonly DesignIssue[]): DesignValidationResult {
  const blocking = issues.filter((i) => i.code !== "IR_PROVENANCE_UNKNOWN" && i.code !== "IR_NOT_MARKED_VALIDATED");
  const okNow = blocking.length === 0;
  return Object.freeze({
    ok: okNow,
    errors: blocking.map((i) => `${i.code} (${i.path}): ${i.message}`),
    issues: Object.freeze(issues.map((i) => Object.freeze({ ...i }))) as readonly DesignIssue[],
    validatorVersion: DESIGN_VALIDATOR_VERSION,
  });
}
