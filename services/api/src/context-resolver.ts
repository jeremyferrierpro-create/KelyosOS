// services/api/context-resolver — FOUNDATION-71 COGNITIVE CONTEXT RESOLUTION.
//
// The composition layer of the first governed context-resolution mechanism. It
// turns the CANDIDATES the existing engines already produced (knowledge
// retrieval, memory recall, the F70 graph projection, the resolved project /
// client / document entities) into a single fused RESOLVED CONTEXT by reusing
// the PURE contract pipeline (finalizeCandidates / buildResolutionFromCandidates
// and the single F18 hash authority). It is a READ-MODEL COMPOSITION, not a new
// plane:
//   * RESOLUTION != RETRIEVAL (mission §5): it performs NO retrieval, NO recall,
//     NO traversal, NO model call — it only COMPOSES outputs it is handed;
//   * NO new authority / store / execution door (mission §18/§19) and NO new
//     hashing: the ONE hashContent authority is reached only through the
//     contract helpers, never re-declared here;
//   * PURE — no IO, no clock, no network, no randomness, no provider;
//   * deterministic + tenant-safe + lifecycle-aware + deduplicated + bounded +
//     provenance-preserving (mission §8..§14).
//
// Every candidate keeps its own origin provenance; the resolver NEVER anonymizes
// a traceable value, NEVER resurrects a SUPERSEDED/INVALID/DELETED/ARCHIVED item
// that merely scores well (the F68 lifecycle filter runs before ranking), and
// never lets a structural GRAPH node shadow the direct evidence for the SAME
// identity (dedup keeps the authoritative representative).

import {
  buildResolutionFromCandidates,
  buildConflictView,
  deriveCandidateId,
  type CognitiveContextCandidate,
  type CognitiveContextResolution,
  type CognitiveContextConflicts,
  type ContextCandidateType,
  type ContextResolutionBudget,
  type ContextSource,
  type CognitiveGraphProjection,
  type CognitiveMemoryRecordView,
  type CognitiveProvenanceEntry,
  type RetrievalResult,
} from "@kelyos/contracts";

/* ----------------------------- resolver inputs ----------------------------- */
/* Plain, already-resolved durable views handed over by the F56/F69/F70 assembler.
   Deliberately minimal: each field is a canonical id the assembler already read
   from an existing tenant-gated projection — NOTHING here re-queries a store. */

export interface ResolverClient {
  clientId: string;
  company?: string;
}

export interface ResolverProject {
  projectId: string;
  clientId?: string | null;
}

export interface ResolverDocument {
  documentId: string;
  title?: string;
}

export interface ResolvedContextInput {
  tenantId: string;
  /** The directly resolved CLIENT entity, if any (a FACT, not a guess). */
  client?: ResolverClient | null;
  /** The directly resolved PROJECT entity, if any. */
  project?: ResolverProject | null;
  /** The referenced / matched DOCUMENT, if any (NOT the whole tenant list). */
  document?: ResolverDocument | null;
  /** Knowledge retrieval OUTPUT (reused as-is; never re-retrieved here). */
  knowledge?: readonly RetrievalResult[];
  /** Recalled memory records (reused as-is; never re-recalled here). */
  memories?: readonly CognitiveMemoryRecordView[];
  /** The bounded F70 graph projection (reused as-is; never re-traversed here). */
  graph?: CognitiveGraphProjection | null;
}

/* ------------------------------ relevance signals -------------------------- */
/* Deterministic signals ALREADY carried by the sources — no model, no ML,
   no vector score (§7/§20). Kept small + explicit so a reviewer can see exactly
   where each number comes from. */

const DIRECT_RELEVANCE = 1; // a directly resolved project / client / document
const CONVERSATION_RELEVANCE = 0.5; // a durable conversation linked via memory provenance
const GRAPH_BASE_RELEVANCE = 0.4; // a structural projection node (least authoritative path)

function memoryRelevance(m: CognitiveMemoryRecordView): number {
  const importance = typeof m.importance === "number" && Number.isFinite(m.importance) ? m.importance : 0;
  const linked = m.provenance.conversationId || m.provenance.turnId ? 0.2 : 0;
  return Math.min(1, 0.3 + importance * 0.05 + linked);
}

function graphNodeRelevance(kind: string): number {
  // An entity-bearing node is a slightly stronger relation signal than a leaf,
  // but stays BELOW the direct candidate for the SAME identity so dedup keeps the
  // direct evidence (mission §12).
  if (kind === "PROJECT" || kind === "CLIENT" || kind === "DOCUMENT") return GRAPH_BASE_RELEVANCE + 0.1;
  return GRAPH_BASE_RELEVANCE;
}

/* ------------------------------- candidate IO ------------------------------ */

function mk(
  type: ContextCandidateType,
  tenantId: string,
  source: ContextSource,
  ref: string,
  dedupRef: string,
  relevance: number,
  lifecycle: string | null,
  provenance: string,
  metadata?: Record<string, string | number>,
): CognitiveContextCandidate {
  const c: CognitiveContextCandidate = {
    candidateId: deriveCandidateId(type, ref),
    type,
    tenantId,
    source,
    ref,
    dedupRef,
    relevance,
    lifecycle,
    provenance,
  };
  if (metadata) c.metadata = metadata;
  return c;
}

/** Strip the leading `${kind}:` from a graph nodeId to recover the canonical
 *  entityRef, so a graph node and the direct candidate for the SAME object share
 *  a dedupRef and therefore de-duplicate across the two paths (mission §12). */
function graphEntityRef(nodeId: string): string {
  const i = nodeId.indexOf(":");
  return i >= 0 ? nodeId.slice(i + 1) : nodeId;
}

/** Collect the candidate set from the evidence the assembler ALREADY resolved.
 *  Pure + deterministic. No candidate is invented: an absent source simply adds
 *  nothing (mission §6 — a missing fact stays UNKNOWN, never fabricated). */
export function buildCandidates(input: ResolvedContextInput): CognitiveContextCandidate[] {
  const { tenantId } = input;
  const out: CognitiveContextCandidate[] = [];

  // Direct entities (facts resolved through the tenant-gated verticals) -------
  if (input.client) {
    out.push(mk("CLIENT", tenantId, "CRM", input.client.clientId, input.client.clientId, DIRECT_RELEVANCE, null, `client=${input.client.clientId}`));
  }
  if (input.project) {
    out.push(
      mk(
        "PROJECT",
        tenantId,
        "PROJECT",
        input.project.projectId,
        input.project.projectId,
        DIRECT_RELEVANCE,
        null,
        `project=${input.project.projectId}${input.project.clientId ? ` client=${input.project.clientId}` : ""}`,
      ),
    );
  }
  if (input.document) {
    out.push(mk("DOCUMENT", tenantId, "DOCUMENT", input.document.documentId, input.document.documentId, DIRECT_RELEVANCE, null, `document=${input.document.documentId}`));
  }

  // Knowledge retrieval candidates (reused, never re-retrieved) ---------------
  // The candidate carries the CHUNK's own tenant so the resolver's fail-closed
  // tenant filter can drop a cross-tenant leak even if a foreign record is fed in
  // (§10 defense-in-depth — the vertical already tenant-gates, this re-verifies).
  for (const r of input.knowledge ?? []) {
    const chunk = r.chunk;
    out.push(
      mk(
        "KNOWLEDGE",
        chunk.tenantId ?? tenantId,
        "KNOWLEDGE",
        chunk.chunkId,
        chunk.contentHash, // content identity — dedups an identical chunk reached twice
        clamp(r.score),
        chunk.status ?? null,
        `source=${chunk.sourceId} document=${chunk.documentId} chunk=${chunk.chunkId} hash=${chunk.contentHash}`,
        { documentId: chunk.documentId, sourceId: chunk.sourceId, score: round(r.score) },
      ),
    );
  }

  // Memory recall candidates (reused, never re-recalled) ----------------------
  for (const m of input.memories ?? []) {
    const link = m.provenance.conversationId ? ` conversation=${m.provenance.conversationId}${m.provenance.turnId ? ` turn=${m.provenance.turnId}` : ""}` : "";
    // FOUNDATION-72: when a durable memory EXPLICITLY carries a structured value
    // assertion in its content — an already-structured `{subject, property, value}`
    // object, NOT parsed free text — the candidate surfaces it under the reserved
    // metadata keys so the deterministic detector can compare same-slot assertions.
    // Ordinary memories (no such structure) keep their EXACT F71 metadata => the
    // resolution bytes and behavior are completely unchanged for them.
    const memMeta: Record<string, string | number> = { kind: m.type };
    const assertion = structuredAssertion(m.content);
    if (assertion) Object.assign(memMeta, assertion);
    out.push(
      mk("MEMORY", m.tenantId ?? tenantId, "MEMORY", m.memoryId, m.memoryId, memoryRelevance(m), m.status, `memory=${m.memoryId} type=${m.type} hash=${m.contentHash}${link}`, memMeta),
    );
    // A durable conversation reached through the memory provenance link (§69). It
    // shares its canonical conversationId with any graph CONVERSATION node, so the
    // two paths de-duplicate into one CONVERSATION candidate (mission §12).
    if (m.provenance.conversationId) {
      out.push(mk("CONVERSATION", m.tenantId ?? tenantId, "DATASTORE", m.provenance.conversationId, m.provenance.conversationId, CONVERSATION_RELEVANCE, null, `conversation=${m.provenance.conversationId}`));
    }
  }

  // Graph projection candidates (structural, reused, never re-traversed) ------
  const graph = input.graph;
  if (graph && Array.isArray(graph.nodes)) {
    for (const n of graph.nodes) {
      out.push(
        mk(
          "GRAPH",
          n.tenantId ?? tenantId,
          "GRAPH",
          n.nodeId,
          graphEntityRef(n.nodeId), // merges with the direct candidate for the SAME object
          graphNodeRelevance(n.kind),
          n.status ?? null,
          `node=${n.nodeId}${n.status ? ` status=${n.status}` : ""}`,
          { nodeKind: n.kind },
        ),
      );
    }
  }

  return out;
}

/** The full resolution for an assembly: collect candidates from the ALREADY
 *  resolved evidence, then run the deterministic composition pipeline (tenant
 *  filter -> lifecycle filter -> dedup -> stable order -> budget) and bind the
 *  fingerprint. It also emits a DISTINCT graph-independent provenance origin
 *  (field "resolution", source DERIVED) so the fused view is traceable without
 *  ever merging with a source origin (mission §11/§14). */
export function resolveContext(
  input: ResolvedContextInput,
  budget: ContextResolutionBudget | null = null,
): { resolution: CognitiveContextResolution; conflicts: CognitiveContextConflicts; provenance: readonly CognitiveProvenanceEntry[] } {
  const candidates = buildCandidates(input);
  const resolution = buildResolutionFromCandidates(input.tenantId, candidates, budget);
  // FOUNDATION-72: the deterministic, NON-arbitrating CONFLICT view over the SAME
  // raw candidate pool. It re-applies the tenant + F68 lifecycle filters and runs
  // BEFORE the budget tail-drop, so an overflow can never silently mask a conflict
  // (mission §10). It never removes a candidate to "resolve" a disagreement — it
  // only represents it as UNRESOLVED. No model, no new store, no new hash authority.
  const conflicts = buildConflictView(input.tenantId, candidates);
  const provenance: CognitiveProvenanceEntry[] = [
    {
      field: "resolution",
      source: "DERIVED",
      kind: "DERIVED",
      ref: `n=${resolution.candidates.length};hash=${resolution.resolutionHash.slice(0, 12)}`,
    },
  ];
  // A detected conflict keeps a DISTINCT DERIVED provenance origin (never merged
  // with any source origin), so "why is this UNRESOLVED?" is traceable without a
  // model (mission §8). Emitted only when at least one conflict exists.
  if (conflicts.conflicts.length > 0) {
    provenance.push({
      field: "conflicts",
      source: "DERIVED",
      kind: "DERIVED",
      ref: `k=${conflicts.conflicts.length};hash=${conflicts.conflictHash.slice(0, 12)}`,
    });
  }
  return { resolution, conflicts, provenance };
}

/* --------------------------------- helpers --------------------------------- */

/** FOUNDATION-72: read an EXPLICIT structured value assertion off a memory's
 *  already-structured `content` object. This is a pure FIELD PASSTHROUGH — it reads
 *  only `content.subject` / `content.property` / `content.value` when all three are
 *  present + non-empty. It NEVER parses free text and NEVER infers a value, so a
 *  memory whose content is prose can never falsely trigger a conflict (mission §6). */
function structuredAssertion(content: unknown): { subject: string; property: string; value: string } | null {
  if (!content || typeof content !== "object" || Array.isArray(content)) return null;
  const o = content as Record<string, unknown>;
  const subject = typeof o.subject === "string" ? o.subject.trim() : "";
  const property = typeof o.property === "string" ? o.property.trim() : "";
  const raw = o.value;
  const value = raw === undefined || raw === null || typeof raw === "object" ? "" : String(raw);
  if (!subject || !property || !value) return null;
  return { subject, property, value };
}

function clamp(n: unknown): number {
  return typeof n === "number" && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

function round(n: unknown): number {
  return typeof n === "number" && Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0;
}
