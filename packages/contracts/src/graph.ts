// @kelyos/contracts/graph — FOUNDATION-21 GRAPH / DIAGRAM ENGINE contract.
// GraphIR is the CONCRETE PAYLOAD of a KelyosIr root with irType "GRAPH",
// following the exact pattern established by DocumentIR (F19) and DesignIR
// (F20): a model's raw graph description is NOT the authoritative GraphIR.
// A GraphInput (flat, id-referenced, possibly unordered and — unlike a design
// tree — legitimately cyclic) is NORMALIZED deterministically into a GraphIR
// which validates THROUGH the single F17 authority validateIr, never beside it
// (§5, §13).
//
// GraphIR is a DATA CONTRACT, not an engine: no provider (§19), no renderer
// (§18 — Mermaid/FigJam/Figma/SVG/HTML are all out of scope), no network, no
// filesystem, no clock. Pure deterministic CPU on plain serializable data.
// Unknown values stay UNKNOWN or ABSENT — never invented (§12).
//
// Cycle doctrine (§9): a GLOBAL DAG rule would be an architectural error.
// Cycles are ALLOWED by default (dependency / workflow / state / architecture
// legitimately loop). Acyclicity is enforced ONLY for a kind whose contract
// makes a cycle a contradiction — today that is GANTT, whose precedence
// dependencies must be acyclic or the schedule is unschedulable (§16). The
// policy is per-kind, explicit, and never a blanket assumption.

import type { KelyosIr, Provenance } from "./intelligence.js";
import { UNKNOWN, isSerializable, validateProvenance } from "./intelligence.js";
import { validateIr, type IrIssue } from "./validator.js";
import { hashContent } from "./context.js";

/** Version stamp of the graph specialization layer (f16.1 base, f17.1
 *  foundation, f19.1 document, f20.1 design, f21.1 graph — proofs record the layer). */
export const GRAPH_VALIDATOR_VERSION = "f21.1" as const;

/** True self-reported identity of the local deterministic normalizer, used
 *  ONLY where the input provenance leaves a field UNKNOWN (§12). */
export const GRAPH_ENGINE_PROVIDER = "kelyos-core" as const;
export const GRAPH_ENGINE_MODEL = "graph-normalize-v1" as const;

/** Target representation kinds (§15). A SINGLE generic GraphIR serves all of
 *  them; `kind` only labels the intended rendering and selects the acyclicity
 *  policy. Eight kinds are NOT eight IRs, eight validators or eight renderers. */
export const GRAPH_KINDS = [
  "UML",
  "ERD",
  "SEQUENCE",
  "STATE",
  "ARCHITECTURE",
  "FLOWCHART",
  "WORKFLOW",
  "GANTT",
] as const;
export type GraphKind = (typeof GRAPH_KINDS)[number];

/** The minimal node taxonomy justified by §7 — NOT a gigantic ontology. These
 *  generic roles map onto every listed kind (class/table/participant/state/
 *  task are all one of these). Widening is additive in a later phase. */
export const GRAPH_NODE_TYPES = ["ENTITY", "ACTION", "STATE", "EVENT", "GROUP"] as const;
export type GraphNodeType = (typeof GRAPH_NODE_TYPES)[number];

/** Generic relation vocabulary (§8). Kept small and provider-agnostic. */
export const GRAPH_RELATION_TYPES = ["ASSOCIATION", "DEPENDENCY", "CONTAINMENT", "TRANSITION", "SEQUENCE"] as const;
export type GraphRelationType = (typeof GRAPH_RELATION_TYPES)[number];

/** Deterministic structural bounds (§9 safety): a pathological graph is
 *  REFUSED, never truncated. */
export const GRAPH_MAX_NODES = 5000;
export const GRAPH_MAX_EDGES = 20000;

/** Kinds whose contract makes a cycle a genuine contradiction. Deliberately
 *  minimal (§9): GANTT precedence must be acyclic. Every other kind ACCEPTS
 *  cycles; acyclicity is NEVER imposed globally. */
export const GRAPH_ACYCLIC_KINDS: readonly GraphKind[] = ["GANTT"];

/** Does this kind forbid cycles? Explicit, data-driven, never a global guess. */
export function graphKindRequiresAcyclic(kind: unknown): boolean {
  return (GRAPH_ACYCLIC_KINDS as readonly string[]).includes(kind as string);
}

/* ----------------------------- error codes ----------------------------- */

export const GRAPH_ERROR_CODES = [
  "GRAPH_TYPE_MISMATCH",
  "GRAPH_PAYLOAD_INVALID",
  "GRAPH_KIND_UNSUPPORTED",
  "GRAPH_NODES_INVALID",
  "GRAPH_NODE_INVALID",
  "GRAPH_NODE_TYPE_UNKNOWN",
  "GRAPH_DUPLICATE_NODE_ID",
  "GRAPH_EDGES_INVALID",
  "GRAPH_EDGE_INVALID",
  "GRAPH_RELATION_TYPE_UNKNOWN",
  "GRAPH_SOURCE_UNKNOWN",
  "GRAPH_TARGET_UNKNOWN",
  "GRAPH_CYCLE_FORBIDDEN",
  "GRAPH_LIMIT_EXCEEDED",
  "GRAPH_HASH_INVALID",
  "GRAPH_HASH_MISMATCH",
  "GRAPH_NOT_SERIALIZABLE",
] as const;
export type GraphErrorCode = (typeof GRAPH_ERROR_CODES)[number];

export const GI_ERROR_CODES = [
  "GI_INPUT_INVALID",
  "GI_ID_INVALID",
  "GI_KIND_UNSUPPORTED",
  "GI_NODES_INVALID",
  "GI_NODE_INVALID",
  "GI_EDGES_INVALID",
  "GI_EDGE_INVALID",
  "GI_PROVENANCE_INVALID",
  "GI_NOT_SERIALIZABLE",
] as const;
export type GiErrorCode = (typeof GI_ERROR_CODES)[number];

export const GRAPH_NORMALIZE_ERROR_CODES = [
  "GRAPH_NORMALIZE_DUPLICATE_NODE",
  "GRAPH_NORMALIZE_DUPLICATE_EDGE",
  "GRAPH_NORMALIZE_SOURCE_UNKNOWN",
  "GRAPH_NORMALIZE_TARGET_UNKNOWN",
  "GRAPH_NORMALIZE_NO_NODES",
  "GRAPH_NORMALIZE_LIMIT_EXCEEDED",
] as const;
export type GraphNormalizeErrorCode = (typeof GRAPH_NORMALIZE_ERROR_CODES)[number];

export type GraphIssueCode =
  | GraphErrorCode
  | GiErrorCode
  | GraphNormalizeErrorCode
  | IrIssue["code"];

/** Issue: { code, path, message } — the single structured format (§13). */
export interface GraphIssue {
  code: GraphIssueCode;
  path: string;
  message: string;
}

export interface GraphValidationResult {
  ok: boolean;
  errors: readonly string[];
  issues: readonly GraphIssue[];
  validatorVersion: string;
}

/* ------------------------------ contracts ------------------------------ */

/** Serializable, canonical-hashable structured attributes (§6). Only JSON
 *  primitives survive — an object/function/symbol value is refused, never
 *  coerced. Key ORDER is irrelevant: hashContent sorts keys (§11). */
export type GraphAttributes = Readonly<Record<string, string | number | boolean | null>>;

/** A normalized graph node (§7): stable identity, constrained type, minimal
 *  structured data. No per-node provenance is invented; lineage lives on the
 *  single root provenance (§12). */
export interface GraphNode {
  nodeId: string;
  nodeType: GraphNodeType;
  label?: string;
  attributes?: GraphAttributes;
}

/** A normalized graph edge (§8): deterministic identity, endpoints that MUST
 *  reference existing nodes, a constrained relation type. */
export interface GraphEdge {
  edgeId: string;
  sourceId: string;
  targetId: string;
  relationType: GraphRelationType;
  attributes?: GraphAttributes;
}

/** The concrete GRAPH payload carried by KelyosIr.payload. */
export interface GraphPayload {
  kind: GraphKind;
  /** Canonical order (sorted by nodeId) as produced by the normalizer; the
   *  validator binds the hash to whatever array is carried — never re-sorts
   *  (that would be silent repair). An empty graph represents nothing ⇒ refused. */
  nodes: readonly GraphNode[];
  /** Canonical order (sorted by edgeId). A graph may legitimately have ZERO
   *  edges (isolated nodes), so unlike `nodes` an empty array is allowed. */
  edges: readonly GraphEdge[];
  /** hashContent over { kind, nodes, edges } — the SINGLE F18 canonical hash
   *  reused; no second hash authority (§10). */
  contentHash: string;
}

/** A GraphIr IS a KelyosIr root narrowed to the GRAPH payload (alias, not a
 *  second root — §5). */
export type GraphIr = Omit<KelyosIr, "irType" | "payload"> & {
  irType: "GRAPH";
  payload: GraphPayload;
};

/* ---------------------------- input layer ------------------------------ */

/** A raw graph description as a future model/tool may emit it. GraphInput ≠
 *  GraphIR: it is unordered, edges may omit ids (deterministically derived),
 *  and it MAY reference unknown nodes or form cycles — which is exactly why
 *  normalization fails closed instead of trusting it. */
export interface GraphInputNode {
  nodeId: string;
  nodeType: GraphNodeType;
  label?: string;
  attributes?: GraphAttributes;
}

export interface GraphInputEdge {
  /** Optional: absent ⇒ a deterministic id is derived from the content (§8). */
  edgeId?: string;
  sourceId: string;
  targetId: string;
  relationType: GraphRelationType;
  attributes?: GraphAttributes;
}

export interface GraphInput {
  inputId: string;
  kind: GraphKind;
  nodes: readonly GraphInputNode[];
  edges?: readonly GraphInputEdge[];
  /** The SINGLE F16 provenance authority, caller-provided, never invented. */
  provenance: Provenance;
  /** Caller-provided observation time; absent ⇒ UNKNOWN downstream (§12). */
  createdAt?: string;
}

/* ---------------------------- small helpers ---------------------------- */

function isStr(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

/** Attribute bag validation shared by the input + IR layers. A value must be a
 *  JSON primitive (finite number, string, boolean, null). NaN/Infinity and any
 *  object/array/function value are refused (§6 serializable + §9 finite). */
function attributesProblem(a: unknown): string | null {
  if (!a || typeof a !== "object" || Array.isArray(a)) return "attributes must be a plain object";
  for (const [k, v] of Object.entries(a as Record<string, unknown>)) {
    if (v === null) continue;
    if (typeof v === "string" || typeof v === "boolean") continue;
    if (typeof v === "number" && Number.isFinite(v)) continue;
    return `attributes.${k} must be a finite number, string, boolean or null`;
  }
  return null;
}

/** Deterministic cycle detection over a node-id set + directed edges. Iterative
 *  DFS with a fixed visitation order (sorted node ids, sorted adjacency) so the
 *  verdict never depends on insertion or Map order (§10). Returns true if ANY
 *  directed cycle exists. */
function hasCycle(nodeIds: readonly string[], edges: readonly { sourceId: string; targetId: string }[]): boolean {
  const adj = new Map<string, string[]>();
  for (const id of nodeIds) adj.set(id, []);
  for (const e of edges) {
    const list = adj.get(e.sourceId);
    if (list) list.push(e.targetId);
  }
  for (const list of adj.values()) list.sort();
  const WHITE = 0, GRAY = 1, BLACK = 2;
  const color = new Map<string, number>();
  for (const id of nodeIds) color.set(id, WHITE);
  const sorted = [...nodeIds].sort();
  for (const start of sorted) {
    if (color.get(start) !== WHITE) continue;
    // explicit stack: [node, adjacency-cursor]
    const stack: Array<[string, number]> = [[start, 0]];
    color.set(start, GRAY);
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const neighbors = adj.get(top[0]) as string[];
      if (top[1] < neighbors.length) {
        const next = neighbors[top[1]];
        top[1] += 1;
        const c = color.get(next);
        if (c === GRAY) return true; // back-edge ⇒ cycle
        if (c === WHITE) {
          color.set(next, GRAY);
          stack.push([next, 0]);
        }
      } else {
        color.set(top[0], BLACK);
        stack.pop();
      }
    }
  }
  return false;
}

/** Canonical object bound into contentHash — identical construction in the
 *  validator and the normalizer so the hash never depends on key-presence
 *  tricks. Edges default to [] (a graph may legitimately carry none). */
function hashableGraphCore(p: { kind: unknown; nodes: unknown; edges: unknown }) {
  return { kind: p.kind, nodes: p.nodes ?? [], edges: p.edges ?? [] };
}

/** Deterministic edge identity derived from its content when the caller did not
 *  supply a stable edgeId (§8). Reuses the single F18 canonical hash. */
function deriveEdgeId(e: { sourceId: string; relationType: GraphRelationType; targetId: string; attributes?: GraphAttributes }): string {
  const h = hashContent({
    sourceId: e.sourceId,
    relationType: e.relationType,
    targetId: e.targetId,
    attributes: e.attributes ?? null,
  });
  return `edge_${h.slice(0, 16)}`;
}

/* ------------------------------ GraphIR layer --------------------------- */

/** Specialized validation over the SINGLE F17 authority (§13): validateIr
 *  decides the root envelope; this layer adds GRAPH payload invariants
 *  (kind, node/edge shape, referential integrity, per-kind cycle policy) and
 *  re-computes the canonical content hash (binding, not trust). */
export function validateGraphIr(input: unknown): GraphValidationResult {
  const issues: GraphIssue[] = [];
  const root = validateIr(input);
  issues.push(...root.issues);

  if (!input || typeof input !== "object" || Array.isArray(input)) return build(issues);
  const x = input as Partial<KelyosIr>;
  if (x.irType !== "GRAPH") {
    issues.push({ code: "GRAPH_TYPE_MISMATCH", path: "irType", message: `a GraphIR root must carry irType "GRAPH", got "${String(x.irType)}"` });
    return build(issues);
  }
  validateGraphPayload(x.payload, issues);
  return build(issues);
}

function validateGraphPayload(p: unknown, issues: GraphIssue[]): void {
  if (!p || typeof p !== "object" || Array.isArray(p)) {
    issues.push({ code: "GRAPH_PAYLOAD_INVALID", path: "payload", message: "payload must be an object" });
    return;
  }
  const x = p as Partial<GraphPayload>;
  if (!x.kind || !(GRAPH_KINDS as readonly string[]).includes(x.kind)) {
    issues.push({ code: "GRAPH_KIND_UNSUPPORTED", path: "payload.kind", message: `kind must be one of ${GRAPH_KINDS.join(",")}` });
  }

  const nodeIds = new Set<string>();
  if (!Array.isArray(x.nodes) || x.nodes.length === 0) {
    issues.push({ code: "GRAPH_NODES_INVALID", path: "payload.nodes", message: "nodes must be a NON-EMPTY array (an empty graph represents nothing, never fabricated)" });
  } else {
    x.nodes.forEach((n: unknown, i) => validateGraphNode(n, `payload.nodes[${i}]`, issues, nodeIds));
  }

  const edgeIds = new Set<string>();
  const edges = Array.isArray(x.edges) ? x.edges : (x.edges !== undefined ? (issues.push({ code: "GRAPH_EDGES_INVALID", path: "payload.edges", message: "edges must be an array when present" }), []) : []);
  edges.forEach((e: unknown, i) => validateGraphEdge(e, `payload.edges[${i}]`, issues, nodeIds, edgeIds));

  // per-kind cycle policy (§9): refused ONLY for a kind that requires acyclicity.
  if (graphKindRequiresAcyclic(x.kind) && Array.isArray(x.nodes) && Array.isArray(x.edges)) {
    const ids = (x.nodes as readonly GraphNode[]).map((n) => n?.nodeId).filter((v): v is string => isStr(v));
    if (hasCycle(ids, x.edges as readonly { sourceId: string; targetId: string }[])) {
      issues.push({ code: "GRAPH_CYCLE_FORBIDDEN", path: "payload.edges", message: `a ${String(x.kind)} graph must be acyclic — a directed cycle contradicts its contract` });
    }
  }

  if (!isSerializable(p)) {
    issues.push({ code: "GRAPH_NOT_SERIALIZABLE", path: "payload", message: "payload contains a non-deterministic representation" });
  }

  if (!isStr(x.contentHash) || !/^[0-9a-f]{64}$/.test(x.contentHash)) {
    issues.push({ code: "GRAPH_HASH_INVALID", path: "payload.contentHash", message: "contentHash must be a 64-char lowercase sha256 hex" });
  } else {
    try {
      const recomputed = hashContent(hashableGraphCore({ kind: x.kind, nodes: x.nodes, edges: x.edges }));
      if (recomputed !== x.contentHash) {
        issues.push({ code: "GRAPH_HASH_MISMATCH", path: "payload.contentHash", message: "contentHash does not bind the canonical {kind, nodes, edges} content" });
      }
    } catch {
      issues.push({ code: "GRAPH_NOT_SERIALIZABLE", path: "payload", message: "payload contains a non-deterministic representation" });
    }
  }
}

function validateGraphNode(n: unknown, path: string, issues: GraphIssue[], nodeIds: Set<string>): void {
  if (!n || typeof n !== "object" || Array.isArray(n)) {
    issues.push({ code: "GRAPH_NODE_INVALID", path, message: "node must be an object" });
    return;
  }
  const q = n as Partial<GraphNode>;
  if (!isStr(q.nodeId)) {
    issues.push({ code: "GRAPH_NODE_INVALID", path, message: "nodeId must be a non-empty string" });
  } else if (nodeIds.has(q.nodeId)) {
    issues.push({ code: "GRAPH_DUPLICATE_NODE_ID", path: `${path}.nodeId`, message: `nodeId "${q.nodeId}" appears more than once (stable identity violated)` });
  } else {
    nodeIds.add(q.nodeId);
  }
  if (!q.nodeType || !(GRAPH_NODE_TYPES as readonly string[]).includes(q.nodeType)) {
    issues.push({ code: "GRAPH_NODE_TYPE_UNKNOWN", path: `${path}.nodeType`, message: `nodeType must be one of ${GRAPH_NODE_TYPES.join(",")}` });
  }
  if (q.label !== undefined && typeof q.label !== "string") {
    issues.push({ code: "GRAPH_NODE_INVALID", path: `${path}.label`, message: "label must be a string when present" });
  }
  if (q.attributes !== undefined) {
    const a = attributesProblem(q.attributes);
    if (a) issues.push({ code: "GRAPH_NODE_INVALID", path: `${path}.attributes`, message: a });
  }
}

function validateGraphEdge(e: unknown, path: string, issues: GraphIssue[], nodeIds: Set<string>, edgeIds: Set<string>): void {
  if (!e || typeof e !== "object" || Array.isArray(e)) {
    issues.push({ code: "GRAPH_EDGE_INVALID", path, message: "edge must be an object" });
    return;
  }
  const q = e as Partial<GraphEdge>;
  if (!isStr(q.edgeId)) {
    issues.push({ code: "GRAPH_EDGE_INVALID", path, message: "edgeId must be a non-empty string (a stable or content-derived identity)" });
  } else if (edgeIds.has(q.edgeId)) {
    issues.push({ code: "GRAPH_EDGE_INVALID", path: `${path}.edgeId`, message: `edgeId "${q.edgeId}" appears more than once` });
  } else {
    edgeIds.add(q.edgeId);
  }
  if (!isStr(q.sourceId) || !nodeIds.has(q.sourceId)) {
    issues.push({ code: "GRAPH_SOURCE_UNKNOWN", path: `${path}.sourceId`, message: `sourceId "${String(q.sourceId)}" does not reference an existing node` });
  }
  if (!isStr(q.targetId) || !nodeIds.has(q.targetId)) {
    issues.push({ code: "GRAPH_TARGET_UNKNOWN", path: `${path}.targetId`, message: `targetId "${String(q.targetId)}" does not reference an existing node` });
  }
  if (!q.relationType || !(GRAPH_RELATION_TYPES as readonly string[]).includes(q.relationType)) {
    issues.push({ code: "GRAPH_RELATION_TYPE_UNKNOWN", path: `${path}.relationType`, message: `relationType must be one of ${GRAPH_RELATION_TYPES.join(",")}` });
  }
  if (q.attributes !== undefined) {
    const a = attributesProblem(q.attributes);
    if (a) issues.push({ code: "GRAPH_EDGE_INVALID", path: `${path}.attributes`, message: a });
  }
}

/* ----------------------------- input layer ----------------------------- */

export function validateGraphInput(input: unknown): GraphValidationResult {
  const issues: GraphIssue[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    issues.push({ code: "GI_INPUT_INVALID", path: "input", message: "a GraphInput object is required" });
    return build(issues);
  }
  const x = input as Partial<GraphInput>;
  if (!isStr(x.inputId)) issues.push({ code: "GI_ID_INVALID", path: "inputId", message: "inputId must be a non-empty string" });
  if (!x.kind || !(GRAPH_KINDS as readonly string[]).includes(x.kind)) {
    issues.push({ code: "GI_KIND_UNSUPPORTED", path: "kind", message: `kind must be one of ${GRAPH_KINDS.join(",")}` });
  }
  if (!Array.isArray(x.nodes)) {
    issues.push({ code: "GI_NODES_INVALID", path: "nodes", message: "nodes must be an array" });
  } else {
    x.nodes.forEach((n: unknown, i) => {
      const path = `nodes[${i}]`;
      if (!n || typeof n !== "object" || Array.isArray(n)) {
        issues.push({ code: "GI_NODE_INVALID", path, message: "input node must be an object" });
        return;
      }
      const q = n as Partial<GraphInputNode>;
      if (!isStr(q.nodeId)) issues.push({ code: "GI_NODE_INVALID", path: `${path}.nodeId`, message: "nodeId must be a non-empty string" });
      if (!q.nodeType || !(GRAPH_NODE_TYPES as readonly string[]).includes(q.nodeType)) issues.push({ code: "GI_NODE_INVALID", path: `${path}.nodeType`, message: `nodeType must be one of ${GRAPH_NODE_TYPES.join(",")}` });
      if (q.label !== undefined && typeof q.label !== "string") issues.push({ code: "GI_NODE_INVALID", path: `${path}.label`, message: "label must be a string when present" });
      if (q.attributes !== undefined) {
        const a = attributesProblem(q.attributes);
        if (a) issues.push({ code: "GI_NODE_INVALID", path: `${path}.attributes`, message: a });
      }
    });
  }
  if (x.edges !== undefined) {
    if (!Array.isArray(x.edges)) {
      issues.push({ code: "GI_EDGES_INVALID", path: "edges", message: "edges must be an array when present" });
    } else {
      x.edges.forEach((e: unknown, i) => {
        const path = `edges[${i}]`;
        if (!e || typeof e !== "object" || Array.isArray(e)) {
          issues.push({ code: "GI_EDGE_INVALID", path, message: "input edge must be an object" });
          return;
        }
        const q = e as Partial<GraphInputEdge>;
        if (!isStr(q.sourceId)) issues.push({ code: "GI_EDGE_INVALID", path: `${path}.sourceId`, message: "sourceId must be a non-empty string" });
        if (!isStr(q.targetId)) issues.push({ code: "GI_EDGE_INVALID", path: `${path}.targetId`, message: "targetId must be a non-empty string" });
        if (q.edgeId !== undefined && !isStr(q.edgeId)) issues.push({ code: "GI_EDGE_INVALID", path: `${path}.edgeId`, message: "edgeId must be a non-empty string when supplied" });
        if (!q.relationType || !(GRAPH_RELATION_TYPES as readonly string[]).includes(q.relationType)) issues.push({ code: "GI_EDGE_INVALID", path: `${path}.relationType`, message: `relationType must be one of ${GRAPH_RELATION_TYPES.join(",")}` });
        if (q.attributes !== undefined) {
          const a = attributesProblem(q.attributes);
          if (a) issues.push({ code: "GI_EDGE_INVALID", path: `${path}.attributes`, message: a });
        }
      });
    }
  }
  if (!x.provenance) {
    issues.push({ code: "GI_PROVENANCE_INVALID", path: "provenance", message: "provenance is REQUIRED (F16 single authority); unknown values stay UNKNOWN" });
  } else {
    const pv = validateProvenance(x.provenance);
    if (!pv.ok) issues.push({ code: "GI_PROVENANCE_INVALID", path: "provenance", message: `provenance rejected by the F16 authority: ${pv.errors[0]}` });
  }
  if (!isSerializable(input)) {
    issues.push({ code: "GI_NOT_SERIALIZABLE", path: "input", message: "input contains a non-deterministic representation" });
  }
  return build(issues);
}

/* ---------------------------- normalization ---------------------------- */

export interface GraphNormalizeOptions {
  irId?: string;
  createdAt?: string;
}

export type GraphNormalizeResult =
  | { ok: true; ir: GraphIr; issues: readonly [] }
  | { ok: false; ir: null; issues: readonly GraphIssue[] };

/**
 * Deterministic GraphInput → GraphIR normalization (§14).
 * Refuses invalid input, NEVER mutates it, never invents absent information,
 * conserves provenance, emits canonical ordering (nodes by id, edges by id),
 * derives stable edge identities and enforces the per-kind cycle policy.
 * No silent repair: anything incoherent is a structured refusal.
 */
export function normalizeGraph(input: unknown, options: GraphNormalizeOptions = {}): GraphNormalizeResult {
  const structural = validateGraphInput(input);
  if (!structural.ok) {
    return { ok: false, ir: null, issues: structural.issues.filter((i) => i.code !== "IR_PROVENANCE_UNKNOWN" && i.code !== "IR_NOT_MARKED_VALIDATED") };
  }
  const x = input as GraphInput;
  const issues: GraphIssue[] = [];

  // 1. unique node ids.
  const nodeIds = new Set<string>();
  for (const n of x.nodes) {
    if (nodeIds.has(n.nodeId)) issues.push({ code: "GRAPH_NORMALIZE_DUPLICATE_NODE", path: `nodes(${n.nodeId})`, message: `nodeId "${n.nodeId}" is declared more than once` });
    else nodeIds.add(n.nodeId);
  }
  // 2. structural ceilings, REFUSED not truncated.
  if (x.nodes.length === 0) issues.push({ code: "GRAPH_NORMALIZE_NO_NODES", path: "nodes", message: "a graph with zero nodes represents nothing — refused, never fabricated" });
  if (x.nodes.length > GRAPH_MAX_NODES) issues.push({ code: "GRAPH_NORMALIZE_LIMIT_EXCEEDED", path: "nodes", message: `${x.nodes.length} nodes exceed the deterministic ceiling ${GRAPH_MAX_NODES}` });

  // 3. resolve + check edges: referential integrity, deterministic identity.
  const rawEdges = x.edges ?? [];
  if (rawEdges.length > GRAPH_MAX_EDGES) issues.push({ code: "GRAPH_NORMALIZE_LIMIT_EXCEEDED", path: "edges", message: `${rawEdges.length} edges exceed the deterministic ceiling ${GRAPH_MAX_EDGES}` });
  const edgeIds = new Set<string>();
  const resolved: GraphEdge[] = [];
  for (const e of rawEdges) {
    if (!nodeIds.has(e.sourceId)) issues.push({ code: "GRAPH_NORMALIZE_SOURCE_UNKNOWN", path: `edges(${e.sourceId}->${e.targetId}).sourceId`, message: `sourceId "${e.sourceId}" does not reference an existing node` });
    if (!nodeIds.has(e.targetId)) issues.push({ code: "GRAPH_NORMALIZE_TARGET_UNKNOWN", path: `edges(${e.sourceId}->${e.targetId}).targetId`, message: `targetId "${e.targetId}" does not reference an existing node` });
    const id = isStr(e.edgeId) ? e.edgeId : deriveEdgeId(e);
    if (edgeIds.has(id)) issues.push({ code: "GRAPH_NORMALIZE_DUPLICATE_EDGE", path: `edges(${id})`, message: `edgeId "${id}" is declared more than once` });
    else edgeIds.add(id);
    resolved.push({
      edgeId: id,
      sourceId: e.sourceId,
      targetId: e.targetId,
      relationType: e.relationType,
      ...(e.attributes !== undefined ? { attributes: structuredClone(e.attributes) } : {}),
    });
  }

  // 4. per-kind cycle policy (§9): refused ONLY where acyclicity is contractual.
  if (issues.length === 0 && graphKindRequiresAcyclic(x.kind)) {
    if (hasCycle([...nodeIds], resolved)) {
      issues.push({ code: "GRAPH_CYCLE_FORBIDDEN", path: "edges", message: `a ${x.kind} graph must be acyclic — a directed cycle contradicts its contract; nothing was dropped or reordered to hide it` });
    }
  }

  if (issues.length > 0) return { ok: false, ir: null, issues };

  // 5. canonical assembly — deterministic ordering, immutable, content-bound.
  const nodes: GraphNode[] = x.nodes.map((n) => ({
    nodeId: n.nodeId,
    nodeType: n.nodeType,
    ...(n.label !== undefined ? { label: n.label } : {}),
    ...(n.attributes !== undefined ? { attributes: structuredClone(n.attributes) } : {}),
  }));
  nodes.sort((a, b) => (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0));
  resolved.sort((a, b) => (a.edgeId < b.edgeId ? -1 : a.edgeId > b.edgeId ? 1 : 0));

  const contentHash = hashContent(hashableGraphCore({ kind: x.kind, nodes, edges: resolved }));
  const payload: GraphPayload = Object.freeze({
    kind: x.kind,
    nodes: deepFreeze(nodes) as readonly GraphNode[],
    edges: deepFreeze(resolved) as readonly GraphEdge[],
    contentHash,
  });

  const pv = x.provenance;
  const ir: GraphIr = {
    irVersion: "1",
    irType: "GRAPH",
    irId: options.irId ?? `graph_${contentHash.slice(0, 16)}`,
    payload,
    // The input IS the source of this IR: traceability records it.
    sourceIds: [x.inputId],
    // Coherence by construction (F17 policy, established in F19/F20): the root
    // ECHOES provenance; the normalizer self-identifies only on UNKNOWN.
    provider: pv.provider === UNKNOWN ? GRAPH_ENGINE_PROVIDER : pv.provider,
    model: pv.model === UNKNOWN ? GRAPH_ENGINE_MODEL : pv.model,
    modelVersion: pv.modelVersion === UNKNOWN ? GRAPH_VALIDATOR_VERSION : pv.modelVersion,
    // Root confidence stays UNKNOWN: no aggregate confidence is invented (§12).
    confidence: null,
    provenance: structuredClone(pv),
    validationStatus: "UNVALIDATED",
    createdAt: x.createdAt ?? UNKNOWN,
  };
  // The returned IR is immutable end-to-end (§14: no retroactive mutation,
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

function build(issues: readonly GraphIssue[]): GraphValidationResult {
  const blocking = issues.filter((i) => i.code !== "IR_PROVENANCE_UNKNOWN" && i.code !== "IR_NOT_MARKED_VALIDATED");
  const okNow = blocking.length === 0;
  return Object.freeze({
    ok: okNow,
    errors: blocking.map((i) => `${i.code} (${i.path}): ${i.message}`),
    issues: Object.freeze(issues.map((i) => Object.freeze({ ...i }))) as readonly GraphIssue[],
    validatorVersion: GRAPH_VALIDATOR_VERSION,
  });
}
