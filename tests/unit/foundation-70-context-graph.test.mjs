// tests/unit/foundation-70-context-graph.test.mjs
// FOUNDATION-70 — COGNITIVE CONTEXT GRAPH (PURE CONTRACT + PROJECTION UNIT).
// Deterministic, IO-free coverage (mission §20 Unit):
//   * node validation, edge validation, relation vocabulary + endpoints;
//   * deterministic graph projection (idempotent + insertion-order independent);
//   * bounded traversal (maxDepth / maxNodes / maxEdges + dedup + determinism);
//   * hashing (graphHash recompute / tamper-evidence) + provenance origin;
//   * the byte-stable CONDITIONAL graph channel on the CognitiveContext.
// Synthetic seed data ONLY — no provider, no server, no clock, no PostgreSQL.
import test, { describe } from "node:test";
import assert from "node:assert/strict";

import {
  buildCognitiveContext,
  validateCognitiveContext,
  validateCognitiveGraphNode,
  validateCognitiveGraphEdge,
  validateCognitiveGraphProjection,
  validateTraversalBudget,
  contextNodeIdFor,
  computeGraphHash,
  finalizeContextGraph,
  traverseContextGraph,
  COGNITIVE_GRAPH_NODE_KINDS,
  COGNITIVE_GRAPH_RELATION_TYPES,
  COGNITIVE_GRAPH_RELATION_ENDPOINTS,
  COGNITIVE_GRAPH_TRAVERSAL_DEFAULTS,
  COGNITIVE_GRAPH_TRAVERSAL_MAX,
} from "../../packages/contracts/dist/index.js";
import {
  projectContextGraph,
  resolveGraphContext,
  graphSeedNodeIdsFor,
} from "../../services/api/dist/context-graph.js";

const T = "tenant-A";

/** A minimal, complete CognitiveContext draft WITHOUT a graph (mirrors F56 base). */
function baseDraft(overrides = {}) {
  return {
    traceId: "trace-f70-1",
    tenantId: T,
    principal: { actorId: "actor-1", tenantId: T, role: "owner", scopes: ["crm:read"] },
    request: { text: "hello", refs: { clientId: null, projectId: null, documentId: null } },
    entities: [
      { kind: "client", id: null, resolved: false },
      { kind: "project", id: null, resolved: false },
      { kind: "document", id: null, resolved: false },
    ],
    client: null,
    project: null,
    documents: [],
    domainContext: { clientsTotal: 0, projectsTotal: 0, documentsTotal: 0 },
    permissions: [{ scope: "crm:read", granted: true }],
    capabilities: [],
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory: { status: "NOT_AVAILABLE", note: "seam only" },
    knowledge: { status: "NOT_AVAILABLE", retrievedSources: [] },
    provenance: [
      { field: "traceId", source: "AUTHENTICATED", kind: "FACT", ref: "trace-f70-1" },
      { field: "tenantId", source: "AUTHENTICATED", kind: "FACT", ref: T },
      { field: "principal", source: "AUTHENTICATED", kind: "FACT", ref: "actor-1" },
      { field: "request", source: "REQUEST", kind: "FACT", ref: "request.text" },
      { field: "client", source: "CRM", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "project", source: "PROJECT", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "documents", source: "DOCUMENT", kind: "UNKNOWN", ref: "UNKNOWN" },
      { field: "permissions", source: "AUTHENTICATED", kind: "DERIVED", ref: "n=1" },
      { field: "capabilities", source: "DATASTORE", kind: "DERIVED", ref: "n=0" },
      { field: "memory", source: "MEMORY", kind: "UNKNOWN", ref: "no runtime" },
      { field: "knowledge", source: "KNOWLEDGE", kind: "UNKNOWN", ref: "none" },
    ],
    assembledAt: null,
    ...overrides,
  };
}

/* ------------------------------- U1: node ---------------------------------- */
describe("F70-U1 node validation (identity is canonical, never invented)", () => {
  test("a well-formed node validates", () => {
    const n = { nodeId: contextNodeIdFor("PROJECT", "proj_1"), kind: "PROJECT", entityRef: "proj_1", tenantId: T };
    assert.equal(validateCognitiveGraphNode(n).ok, true);
  });
  test("unknown kind / missing entityRef / missing tenant fail closed", () => {
    assert.equal(validateCognitiveGraphNode({ nodeId: "X:1", kind: "WIDGET", entityRef: "1", tenantId: T }).ok, false);
    assert.equal(validateCognitiveGraphNode({ nodeId: "PROJECT:", kind: "PROJECT", entityRef: "", tenantId: T }).ok, false);
    assert.equal(validateCognitiveGraphNode({ nodeId: "PROJECT:p", kind: "PROJECT", entityRef: "p", tenantId: "" }).ok, false);
  });
  test("nodeId MUST equal `${kind}:${entityRef}` — identity decoupling is refused", () => {
    assert.equal(validateCognitiveGraphNode({ nodeId: "CLIENT:lead_9", kind: "PROJECT", entityRef: "lead_9", tenantId: T }).ok, false);
  });
});

/* ------------------------------- U2: edge ---------------------------------- */
describe("F70-U2 edge validation (relation vocabulary + endpoint integrity)", () => {
  const mkEdge = (relation, srcKind, srcRef, tgtKind, tgtRef) => {
    const sourceNodeId = contextNodeIdFor(srcKind, srcRef);
    const targetNodeId = contextNodeIdFor(tgtKind, tgtRef);
    return { edgeId: "edge_x", sourceNodeId, targetNodeId, relation, tenantId: T };
  };
  test("a valid BELONGS_TO (PROJECT -> CLIENT) edge validates", () => {
    assert.equal(validateCognitiveGraphEdge(mkEdge("BELONGS_TO", "PROJECT", "proj_1", "CLIENT", "lead_1")).ok, true);
  });
  test("an unknown relation is refused", () => {
    assert.equal(validateCognitiveGraphEdge(mkEdge("MAGICAL", "PROJECT", "p", "CLIENT", "c")).ok, false);
  });
  test("wrong endpoints for a relation are refused fail-closed", () => {
    // BELONGS_TO expects PROJECT -> CLIENT; a CLIENT -> PROJECT direction fails.
    assert.equal(validateCognitiveGraphEdge(mkEdge("BELONGS_TO", "CLIENT", "c", "PROJECT", "p")).ok, false);
  });
});

/* --------------------------- U3: relation vocabulary ----------------------- */
describe("F70-U3 relation vocabulary is minimal + every relation has endpoints", () => {
  test("every declared relation has a [sourceKind,targetKind] endpoint pair", () => {
    for (const rel of COGNITIVE_GRAPH_RELATION_TYPES) {
      const ep = COGNITIVE_GRAPH_RELATION_ENDPOINTS[rel];
      assert.ok(Array.isArray(ep) && ep.length === 2, `${rel} endpoints`);
      assert.ok(COGNITIVE_GRAPH_NODE_KINDS.includes(ep[0]), `${rel} source kind known`);
      assert.ok(COGNITIVE_GRAPH_NODE_KINDS.includes(ep[1]), `${rel} target kind known`);
    }
  });
  test("the vocabulary stays small (no impressive-but-unbacked relations)", () => {
    assert.ok(COGNITIVE_GRAPH_RELATION_TYPES.length <= 8, "kept minimal");
  });
});

/* --------------------------- U4: deterministic projection ------------------ */
describe("F70-U4 deterministic projection (idempotent + order-independent)", () => {
  const seeds = {
    tenantId: T,
    clients: [{ clientId: "lead_1", tenantId: T, label: "Acme" }],
    projects: [{ projectId: "proj_1", tenantId: T, clientId: "lead_1" }],
    memories: [{ memoryId: "mem_1", tenantId: T, conversationId: "conv_1", turnId: "turn_1" }],
    turns: [{ turnId: "turn_1", conversationId: "conv_1", tenantId: T }],
    knowledgeLinks: [{ recordId: "rec_2", sourceId: "src_1", tenantId: T, status: "ACTIVE", supersedes: "rec_1" }],
  };
  test("demonstrable edges appear from real durable link fields", () => {
    const g = projectContextGraph(seeds);
    const rels = g.edges.map((e) => e.relation).sort();
    assert.ok(rels.includes("BELONGS_TO"), "PROJECT -> CLIENT");
    assert.ok(rels.includes("HAS_TURN"), "CONVERSATION -> TURN");
    assert.ok(rels.includes("DERIVES_MEMORY"), "TURN -> MEMORY");
    assert.ok(rels.includes("HAS_SOURCE"), "KNOWLEDGE_RECORD -> SOURCE");
    assert.ok(rels.includes("SUPERSEDES"), "record version chain");
    assert.equal(validateCognitiveGraphProjection(g).ok, true, JSON.stringify(validateCognitiveGraphProjection(g).errors));
  });
  test("seed insertion order does not change the graphHash", () => {
    const a = projectContextGraph(seeds);
    const b = projectContextGraph({
      ...seeds,
      clients: [...seeds.clients].reverse(),
      memories: [...seeds.memories].reverse(),
      knowledgeLinks: [...seeds.knowledgeLinks].reverse(),
    });
    assert.equal(a.graphHash, b.graphHash, "order-independent fingerprint");
  });
  test("finalize is idempotent (re-normalizing yields the same hash)", () => {
    const g = projectContextGraph(seeds);
    const again = finalizeContextGraph(g);
    assert.equal(again.graphHash, g.graphHash);
    assert.equal(again.nodes.length, g.nodes.length);
  });
});

/* ---------------------------- U5: cross-tenant drop ------------------------ */
describe("F70-U5 cross-tenant seed items are dropped fail-closed", () => {
  test("a project from another tenant never joins the graph or links to it", () => {
    const g = projectContextGraph({
      tenantId: T,
      clients: [{ clientId: "lead_1", tenantId: "tenant-B" }], // foreign client
      projects: [{ projectId: "proj_1", tenantId: "tenant-B", clientId: "lead_1" }], // foreign project
    });
    assert.equal(g.nodes.length, 0, "no foreign-tenant node is projected");
    assert.equal(g.edges.length, 0, "no foreign-tenant edge is projected");
  });
});

/* --------------------------- U6: bounded traversal ------------------------- */
describe("F70-U6 bounded traversal (depth / nodes / edges + determinism)", () => {
  // A small chain CLIENT <- PROJECT + a distant memory cluster reachable only deep.
  const full = projectContextGraph({
    tenantId: T,
    clients: [{ clientId: "lead_1", tenantId: T }],
    projects: [{ projectId: "proj_1", tenantId: T, clientId: "lead_1" }],
    turns: [{ turnId: "turn_1", conversationId: "conv_1", tenantId: T }],
    memories: [{ memoryId: "mem_1", tenantId: T, conversationId: "conv_1", turnId: "turn_1" }],
  });

  test("depth-1 from the project reaches the client but not the memory cluster", () => {
    const bounded = traverseContextGraph(full, [contextNodeIdFor("PROJECT", "proj_1")], { maxDepth: 1, maxNodes: 16, maxEdges: 32 });
    const kinds = new Set(bounded.nodes.map((n) => n.kind));
    assert.ok(kinds.has("PROJECT") && kinds.has("CLIENT"), "1-hop neighbour included");
    assert.ok(!kinds.has("MEMORY"), "a disconnected cluster is not force-included");
  });

  test("maxNodes is a hard cap (never exceeds the budget)", () => {
    const bounded = traverseContextGraph(full, full.nodes.map((n) => n.nodeId), { maxDepth: 4, maxNodes: 2, maxEdges: 32 });
    assert.ok(bounded.nodes.length <= 2, `nodes ${bounded.nodes.length} <= 2`);
  });

  test("the same (graph, seeds, budget) resolves identically three times", () => {
    const seeds = [contextNodeIdFor("CONVERSATION", "conv_1")];
    const a = traverseContextGraph(full, seeds, COGNITIVE_GRAPH_TRAVERSAL_DEFAULTS);
    const b = traverseContextGraph(full, seeds, COGNITIVE_GRAPH_TRAVERSAL_DEFAULTS);
    const c = traverseContextGraph(full, seeds, COGNITIVE_GRAPH_TRAVERSAL_DEFAULTS);
    assert.equal(a.graphHash, b.graphHash);
    assert.equal(b.graphHash, c.graphHash);
    assert.deepEqual(a.nodes.map((n) => n.nodeId), c.nodes.map((n) => n.nodeId), "stable ordering");
  });

  test("traversal budget validation is bounded to the hard maxima", () => {
    assert.equal(validateTraversalBudget({ maxDepth: 1, maxNodes: 10, maxEdges: 10 }).ok, true);
    assert.equal(validateTraversalBudget({ maxDepth: COGNITIVE_GRAPH_TRAVERSAL_MAX.maxDepth + 1, maxNodes: 10, maxEdges: 10 }).ok, false);
  });
});

/* --------------------------- U7: resolve + provenance ---------------------- */
describe("F70-U7 resolveGraphContext emits a DISTINCT graph provenance origin", () => {
  test("provenance marks the value as source GRAPH / kind DERIVED", () => {
    const { projection, provenance } = resolveGraphContext(
      { tenantId: T, clients: [{ clientId: "lead_1", tenantId: T }], projects: [{ projectId: "proj_1", tenantId: T, clientId: "lead_1" }] },
      graphSeedNodeIdsFor({ projectId: "proj_1" }),
    );
    assert.equal(projection.edges.length, 1, "one BELONGS_TO edge resolved");
    const g = provenance.find((p) => p.field === "graph");
    assert.equal(g.source, "GRAPH");
    assert.equal(g.kind, "DERIVED");
  });
});

/* --------------------------- U8: hash tamper-evidence ---------------------- */
describe("F70-U8 graphHash is tamper-evident", () => {
  test("a mutated node breaks the recomputed projection hash", () => {
    const g = projectContextGraph({ tenantId: T, clients: [{ clientId: "lead_1", tenantId: T }], projects: [{ projectId: "proj_1", tenantId: T, clientId: "lead_1" }] });
    assert.equal(validateCognitiveGraphProjection(g).ok, true);
    const tampered = { ...g, nodes: g.nodes.map((n) => (n.kind === "CLIENT" ? { ...n, label: "EVIL" } : n)), graphHash: g.graphHash };
    const v = validateCognitiveGraphProjection(tampered);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.startsWith("GRAPH_HASH_MISMATCH")), JSON.stringify(v.errors));
  });
});

/* --------------------- U9: conditional graph channel on context ------------ */
describe("F70-U9 the graph channel is conditional + byte-stable on the CognitiveContext", () => {
  const graphWithEdge = finalizeContextGraph({
    tenantId: T,
    nodes: [
      { nodeId: contextNodeIdFor("PROJECT", "proj_1"), kind: "PROJECT", entityRef: "proj_1", tenantId: T },
      { nodeId: contextNodeIdFor("CLIENT", "lead_1"), kind: "CLIENT", entityRef: "lead_1", tenantId: T },
    ],
    edges: [{ edgeId: "edge_probe", sourceNodeId: contextNodeIdFor("PROJECT", "proj_1"), targetNodeId: contextNodeIdFor("CLIENT", "lead_1"), relation: "BELONGS_TO", tenantId: T }],
  });

  test("no graph => context has NO graph key and a stable hash (pre-F70 byte-stability)", () => {
    const a = buildCognitiveContext(baseDraft());
    const b = buildCognitiveContext(baseDraft());
    assert.equal(a.ok, true, JSON.stringify(a.issues));
    assert.ok(!("graph" in a.context), "graph channel absent when not supplied");
    assert.equal(a.context.contextHash, b.context.contextHash, "deterministic without graph");
  });

  test("graph with an empty edge set is NOT attached (byte-identical to no graph)", () => {
    const empty = finalizeContextGraph({ tenantId: T, nodes: [], edges: [] });
    const withEmpty = buildCognitiveContext(baseDraft({ graph: empty }));
    const plain = buildCognitiveContext(baseDraft());
    assert.equal(withEmpty.ok, true);
    assert.ok(!("graph" in withEmpty.context), "a no-edge projection never enters the core");
    assert.equal(withEmpty.context.contextHash, plain.context.contextHash);
  });

  test("a resolved graph enters the core, changes the hash deterministically, and validates", () => {
    const withGraph = buildCognitiveContext(baseDraft({ graph: graphWithEdge }));
    assert.equal(withGraph.ok, true, JSON.stringify(withGraph.issues));
    assert.ok(withGraph.context.graph, "graph channel present");
    assert.equal(withGraph.context.graph.edges.length, 1);
    const plain = buildCognitiveContext(baseDraft());
    assert.notEqual(withGraph.context.contextHash, plain.context.contextHash, "a context change moves the hash");
    // recompute stable
    const again = buildCognitiveContext(baseDraft({ graph: graphWithEdge }));
    assert.equal(withGraph.context.contextHash, again.context.contextHash);
    const v = validateCognitiveContext(withGraph.context);
    assert.equal(v.ok, true, JSON.stringify(v.errors));
  });

  test("graph state A vs graph state B => different deterministic hashes (mission §18)", () => {
    const other = finalizeContextGraph({
      tenantId: T,
      nodes: [
        { nodeId: contextNodeIdFor("PROJECT", "proj_1"), kind: "PROJECT", entityRef: "proj_1", tenantId: T },
        { nodeId: contextNodeIdFor("CLIENT", "lead_2"), kind: "CLIENT", entityRef: "lead_2", tenantId: T },
      ],
      edges: [{ edgeId: "edge_probe2", sourceNodeId: contextNodeIdFor("PROJECT", "proj_1"), targetNodeId: contextNodeIdFor("CLIENT", "lead_2"), relation: "BELONGS_TO", tenantId: T }],
    });
    const ca = buildCognitiveContext(baseDraft({ graph: graphWithEdge })).context;
    const cb = buildCognitiveContext(baseDraft({ graph: other })).context;
    assert.notEqual(ca.contextHash, cb.contextHash, "a different resolved graph changes the hash");
  });
});
