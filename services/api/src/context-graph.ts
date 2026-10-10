// services/api/context-graph — FOUNDATION-70 COGNITIVE CONTEXT GRAPH PROJECTION.
//
// The runtime projection layer of the first cognitive-graph layer. It builds a
// MINIMAL, deterministic entity-link graph from data that ALREADY EXISTS in the
// tenant-gated read projections the F56 assembler resolves (client / project /
// document / memory / recalled-conversation-turn / knowledge links). It is a
// READ-MODEL PROJECTION, not a new plane:
//   * NO new authority — it decides nothing, grants nothing, executes nothing
//     (mission §5); NEW_AUTHORITIES = 0;
//   * NO new store, NO new table, NO migration — every relation is derived from
//     an existing durable link field (mission §16); the projection is re-derived
//     on every read, so it is exactly as durable as the rows it reads from;
//   * NO new execution door (mission §28) — it never reaches the tool plane;
//   * PURE — no IO, no clock, no network, no randomness, no provider. The ONE
//     hash authority is reused via the contract helpers (finalizeContextGraph
//     / traverseContextGraph), never re-declared here.
//
// ENTITY IDENTITY (mission §6): every node id is `${kind}:${canonicalId}` built
// from an EXISTING canonical identifier. No human-name identity, no invented id.
// Where a durable link does not exist (conversation<->project, document<->project,
// agent-run<->project) the relation is simply NOT created — the gap is documented
// in the assembler/report, never fabricated (mission §6/§8).
//
// TENANT ISOLATION (mission §7): the projection is bound to a single tenant. Any
// seed item whose tenantId differs from the graph tenant is DROPPED (fail-closed)
// so a forged cross-tenant reference can never produce an edge or be traversed.
//
// LIFECYCLE / MEMORY SAFETY (mission §9/§10): a node carries a representational
// status echo only. A relation to a superseded/invalid/deleted item never makes it
// retrieval-eligible and never turns memory into an instruction — the projection
// holds identities, not content, and grants nothing.

import {
  contextNodeIdFor,
  deriveContextEdgeId,
  finalizeContextGraph,
  traverseContextGraph,
  COGNITIVE_GRAPH_TRAVERSAL_DEFAULTS,
  type CognitiveGraphProjection,
  type CognitiveGraphNode,
  type CognitiveGraphEdge,
  type CognitiveGraphNodeKind,
  type CognitiveGraphRelationType,
  type ContextGraphTraversalBudget,
  type CognitiveProvenanceEntry,
} from "@kelyos/contracts";

/* ----------------------------- seed input types ---------------------------- */
/* Plain, already-resolved durable views. Deliberately minimal: each field is a
   canonical id (or a null) the caller read from an existing projection. */

export interface GraphSeedClient {
  clientId: string;
  tenantId: string;
  label?: string;
}

export interface GraphSeedProject {
  projectId: string;
  tenantId: string;
  /** The durable PROJECT -> CLIENT link (project.clientId, a CRM leadId or null). */
  clientId: string | null;
  /** The durable PROJECT -> ARTIFACT link (record.artifact.artifactId) if any. */
  artifactId?: string | null;
  label?: string;
}

export interface GraphSeedDocument {
  documentId: string;
  tenantId: string;
  /** The durable DOCUMENT -> ARTIFACT link if any. */
  artifactId?: string | null;
  label?: string;
}

export interface GraphSeedTurn {
  turnId: string;
  /** The durable TURN -> CONVERSATION link (turn.conversationId). */
  conversationId: string;
  tenantId: string;
}

export interface GraphSeedMemory {
  memoryId: string;
  tenantId: string;
  /** The F69 provenance links (present only when the memory was derived from a
   *  conversation turn). A null/absent value simply yields no edge (never a gap
   *  filled with a guess). */
  conversationId?: string | null;
  turnId?: string | null;
}

/** A knowledge-link seed. Named "Link" (never a forbidden plane token) — it is a
 *  structural projection over the existing record/source identity fields only. */
export interface GraphSeedKnowledgeLink {
  recordId: string;
  /** The durable record -> source link (sourceId). */
  sourceId: string;
  tenantId: string;
  /** Representational lifecycle echo (mission §9): NEVER grants retrieval. */
  status?: string | null;
  /** The durable prior-version link (record.supersedes) for the version chain. */
  supersedes?: string | null;
}

export interface GraphSeedAgentRun {
  agentRunId: string;
  tenantId: string;
  /** The context hash the run was bound to. There is NO durable project/client id
   *  on an agent run today, so no PROJECT/CLIENT edge is fabricated from it — this
   *  is a documented identity GAP (mission §6). */
  contextHash?: string | null;
}

export interface ContextGraphSeedInput {
  tenantId: string;
  clients?: readonly GraphSeedClient[];
  projects?: readonly GraphSeedProject[];
  documents?: readonly GraphSeedDocument[];
  turns?: readonly GraphSeedTurn[];
  memories?: readonly GraphSeedMemory[];
  knowledgeLinks?: readonly GraphSeedKnowledgeLink[];
  agentRuns?: readonly GraphSeedAgentRun[];
}

/* ------------------------------- projection -------------------------------- */

function sameTenant(id: string, tenantId: string): boolean {
  return typeof id === "string" && id.length > 0 && id === tenantId;
}

/** Build the raw (unnormalized) node + edge sets from the durable seed links.
 *  Cross-tenant seed items are dropped fail-closed. Pure + deterministic. */
function buildNodesAndEdges(input: ContextGraphSeedInput): {
  nodes: CognitiveGraphNode[];
  edges: CognitiveGraphEdge[];
} {
  const tenant = input.tenantId;
  const nodes: CognitiveGraphNode[] = [];
  const edges: CognitiveGraphEdge[] = [];
  const nodeSeen = new Set<string>();
  const edgeSeen = new Set<string>();

  const addNode = (kind: CognitiveGraphNodeKind, entityRef: string, extra?: { label?: string; status?: string | null }) => {
    if (!sameTenant(tenant, tenant)) return; // defensive: graph tenant always self-consistent
    if (typeof entityRef !== "string" || entityRef.length === 0) return;
    const nodeId = contextNodeIdFor(kind, entityRef);
    if (nodeSeen.has(nodeId)) return;
    nodeSeen.add(nodeId);
    const node: CognitiveGraphNode = { nodeId, kind, entityRef, tenantId: tenant };
    if (extra?.label) node.label = extra.label;
    if (extra?.status) node.status = extra.status;
    nodes.push(node);
  };

  const addEdge = (relation: CognitiveGraphRelationType, sourceNodeId: string, targetNodeId: string) => {
    // referential integrity: both endpoints must exist as nodes of THIS tenant.
    if (!nodeSeen.has(sourceNodeId) || !nodeSeen.has(targetNodeId)) return;
    const edgeId = deriveContextEdgeId({ sourceNodeId, targetNodeId, relation, tenantId: tenant });
    if (edgeSeen.has(edgeId)) return;
    edgeSeen.add(edgeId);
    edges.push({ edgeId, sourceNodeId, targetNodeId, relation, tenantId: tenant });
  };

  // CLIENT (only referenced client nodes) ------------------------------------
  for (const c of input.clients ?? []) {
    if (!sameTenant(c.tenantId, tenant)) continue;
    addNode("CLIENT", c.clientId, { label: c.label });
  }

  // PROJECT -> CLIENT (BELONGS_TO) + PROJECT -> ARTIFACT (PRODUCES_ARTIFACT) --
  for (const p of input.projects ?? []) {
    if (!sameTenant(p.tenantId, tenant)) continue;
    const projNode = contextNodeIdFor("PROJECT", p.projectId);
    addNode("PROJECT", p.projectId, { label: p.label });
    if (p.clientId) {
      addNode("CLIENT", p.clientId);
      addEdge("BELONGS_TO", projNode, contextNodeIdFor("CLIENT", p.clientId));
    }
    if (p.artifactId) {
      addNode("ARTIFACT", p.artifactId);
      addEdge("PRODUCES_ARTIFACT", projNode, contextNodeIdFor("ARTIFACT", p.artifactId));
    }
  }

  // DOCUMENT -> ARTIFACT (PRODUCES_ARTIFACT) --------------------------------
  for (const d of input.documents ?? []) {
    if (!sameTenant(d.tenantId, tenant)) continue;
    const docNode = contextNodeIdFor("DOCUMENT", d.documentId);
    addNode("DOCUMENT", d.documentId, { label: d.label });
    if (d.artifactId) {
      addNode("ARTIFACT", d.artifactId);
      addEdge("PRODUCES_ARTIFACT", docNode, contextNodeIdFor("ARTIFACT", d.artifactId));
    }
  }

  // CONVERSATION -> TURN (HAS_TURN) -----------------------------------------
  // conversation ids are gathered from turn + memory provenance (no separate
  // durable CONVERSATION id is passed unless present in turns).
  for (const t of input.turns ?? []) {
    if (!sameTenant(t.tenantId, tenant)) continue;
    addNode("CONVERSATION", t.conversationId);
    const turnNode = contextNodeIdFor("TURN", t.turnId);
    addNode("TURN", t.turnId);
    addEdge("HAS_TURN", contextNodeIdFor("CONVERSATION", t.conversationId), turnNode);
  }

  // TURN/CONVERSATION -> MEMORY (DERIVES_MEMORY) ----------------------------
  for (const m of input.memories ?? []) {
    if (!sameTenant(m.tenantId, tenant)) continue;
    const memNode = contextNodeIdFor("MEMORY", m.memoryId);
    addNode("MEMORY", m.memoryId);
    if (m.turnId) {
      addNode("TURN", m.turnId);
      if (m.conversationId) {
        addNode("CONVERSATION", m.conversationId);
        addEdge("HAS_TURN", contextNodeIdFor("CONVERSATION", m.conversationId), contextNodeIdFor("TURN", m.turnId));
      }
      addEdge("DERIVES_MEMORY", contextNodeIdFor("TURN", m.turnId), memNode);
    } else if (m.conversationId) {
      addNode("CONVERSATION", m.conversationId);
      addEdge("DERIVES_MEMORY", contextNodeIdFor("CONVERSATION", m.conversationId), memNode);
    }
  }

  // KNOWLEDGE_RECORD -> SOURCE (HAS_SOURCE) + version SUPERSEDES chain ------
  for (const k of input.knowledgeLinks ?? []) {
    if (!sameTenant(k.tenantId, tenant)) continue;
    const recNode = contextNodeIdFor("KNOWLEDGE_RECORD", k.recordId);
    addNode("KNOWLEDGE_RECORD", k.recordId, { status: k.status ?? null });
    addNode("KNOWLEDGE_SOURCE", k.sourceId);
    addEdge("HAS_SOURCE", recNode, contextNodeIdFor("KNOWLEDGE_SOURCE", k.sourceId));
    if (k.supersedes) {
      addNode("KNOWLEDGE_RECORD", k.supersedes);
      addEdge("SUPERSEDES", recNode, contextNodeIdFor("KNOWLEDGE_RECORD", k.supersedes));
    }
  }

  // AGENT_RUN nodes (isolated: no durable project/client link exists) -------
  for (const a of input.agentRuns ?? []) {
    if (!sameTenant(a.tenantId, tenant)) continue;
    addNode("AGENT_RUN", a.agentRunId);
  }

  return { nodes, edges };
}

/** Deterministically project the full tenant graph from the durable seed links.
 *  The result is normalized (sorted, de-duped, hash-bound) and passes the pure
 *  contract validator. NO traversal cap is applied here (this is the source
 *  graph the bounded resolution traverses). */
export function projectContextGraph(input: ContextGraphSeedInput): CognitiveGraphProjection {
  const { nodes, edges } = buildNodesAndEdges(input);
  return finalizeContextGraph({ tenantId: input.tenantId, nodes, edges });
}

/** The bounded, traceable graph enrichment for a CognitiveContext.
 *  1. project the tenant graph from the durable seeds (deterministic);
 *  2. traverse from the supplied seed node ids under an explicit budget
 *     (depth / nodes / edges caps + dedup);
 *  3. emit a graph-derived provenance entry (source GRAPH, kind DERIVED) that
 *     keeps the graph origin DISTINCT from direct / knowledge / memory context
 *     (mission §14) and is traceable to the resolved graphHash.
 *
 *  Returns a projection with an EMPTY edge set when nothing relevant resolves —
 *  the assembler only attaches the graph channel when edges exist, so a no-graph
 *  assembly stays byte-identical to a pre-F70 context. */
export function resolveGraphContext(
  input: ContextGraphSeedInput,
  seedNodeIds: readonly string[],
  budget: ContextGraphTraversalBudget = COGNITIVE_GRAPH_TRAVERSAL_DEFAULTS,
): { projection: CognitiveGraphProjection; provenance: readonly CognitiveProvenanceEntry[] } {
  const full = projectContextGraph(input);
  const bounded = traverseContextGraph(full, seedNodeIds, budget);
  const provenance: CognitiveProvenanceEntry[] = [
    {
      field: "graph",
      source: "GRAPH",
      kind: "DERIVED",
      ref: `nodes=${bounded.nodes.length};edges=${bounded.edges.length};hash=${bounded.graphHash.slice(0, 12)}`,
    },
  ];
  return { projection: bounded, provenance };
}

/** Seed the traversal from the entities the request actually named (project /
 *  client / document refs) plus every resolved memory/turn node, so the bounded
 *  view is anchored on the direct context and expands only demonstrable relations.
 *  Deterministic + de-duplicated. */
export function graphSeedNodeIdsFor(args: {
  projectId?: string | null;
  clientId?: string | null;
  documentIds?: readonly string[];
  memoryIds?: readonly string[];
  knowledgeRecordIds?: readonly string[];
}): string[] {
  const ids = new Set<string>();
  if (args.projectId) ids.add(contextNodeIdFor("PROJECT", args.projectId));
  if (args.clientId) ids.add(contextNodeIdFor("CLIENT", args.clientId));
  for (const d of args.documentIds ?? []) if (d) ids.add(contextNodeIdFor("DOCUMENT", d));
  for (const m of args.memoryIds ?? []) if (m) ids.add(contextNodeIdFor("MEMORY", m));
  for (const r of args.knowledgeRecordIds ?? []) if (r) ids.add(contextNodeIdFor("KNOWLEDGE_RECORD", r));
  return [...ids].sort();
}
