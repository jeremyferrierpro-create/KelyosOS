// services/api/cognitive-context — FOUNDATION-56 COGNITIVE CONTEXT RUNTIME.
//
// The FIRST truly-executable runtime of the Cognitive Architecture defined by
// FOUNDATION-55 (gap S1: the runtime context assembler). It transforms an
// AUTHENTICATED principal + a request into a structured, deterministic,
// traceable CognitiveContext — the future input of Agent / RAG / planner /
// governed AI / verification-loop / MCP / tool-selection, NONE of which are
// built here.
//
// IT IS A READ-MODEL ASSEMBLER, NOT A NEW AUTHORITY (§12). It owns NO Map, NO
// table, NO RunRegistry, NO DataStore, NO ToolExecutor, NO approval system and
// opens NO execution door. It reaches the existing plane ONLY through the
// already-wired authorities:
//   * identity/principal  -> the trusted tenant + scopes (services/api/principal),
//   * DataStorePort       -> tenant-gated run rows via the vertical read
//                            projections getClients / listProjects / listDocuments
//                            (each is a projection over the SINGLE listRuns),
//   * ToolPlaneOperator   -> discovery only (operator.discover — never executes).
//
// NO-LLM-FIRST (§18): the assembler NEVER calls a model or the gateway. A fact
// is established by deterministic resolution over durable data; a missing fact
// stays UNKNOWN / NOT_AVAILABLE — never invented.
//
// FOUNDATION-62: the knowledge seam transitions from NOT_AVAILABLE to
// AVAILABLE/CONTRACT_ONLY when a retrieval engine is wired. The retrieval
// enriches context; it is NEVER an authority and NEVER bypasses the Governor.

import type {
  CognitiveContext,
  CognitiveContextDraft,
  CognitiveContextIssue,
  CognitiveProvenanceEntry,
  CognitiveKnowledgeView,
  CognitiveGraphProjection,
  CognitiveContextResolution,
  CognitiveContextConflicts,
  RetrievalQuery,
  RetrievalResult,
} from "@kelyos/contracts";
import { buildCognitiveContext, UNKNOWN } from "@kelyos/contracts";
// FOUNDATION-70: the deterministic context-graph projection layer. It is a pure
// read-model projection over the SAME tenant-gated data this assembler already
// resolved — NO new store, NO new authority, NO new execution door.
import { resolveGraphContext, graphSeedNodeIdsFor, type GraphSeedMemory, type GraphSeedKnowledgeLink, type GraphSeedProject } from "./context-graph.js";
// FOUNDATION-71: the deterministic context RESOLVER. It COMPOSES the evidence this
// assembler already produced (knowledge recall, memory recall, the F70 graph, the
// resolved project/client/document) into a single bounded, deduplicated,
// lifecycle-aware, ordered RESOLVED CONTEXT. It performs NO retrieval/recall/
// traversal/model call of its own — resolution != retrieval (mission §5): it adds
// NO new store, NO new authority and NO new execution door.
import { resolveContext } from "./context-resolver.js";
import type { TenantContext } from "@kelyos/data";
import type { ToolPlaneOperator } from "@kelyos/tools";
import type { Principal } from "./principal.js";
import { getClients, type CrmSliceDeps } from "./crm-vertical.js";
import { listProjects, type ProjectSliceDeps } from "./project-vertical.js";
import { listDocuments, type DocumentSliceDeps } from "./document-vertical.js";
import { projectMemoryForContext, type MemorySliceDeps } from "./memory-vertical.js";
// FOUNDATION-69: bounded memory recall reuses the SAME memory slice deps (store +
// runs). It is a pure selection over listMemories — no new store, no new plane.
import { recallMemories, recalledToContextView } from "./conversation-continuity.js";
import type { CognitiveMemoryRecordView, CognitiveMemoryView, MemoryRecallBudget } from "@kelyos/contracts";
import type { RetrievalEngine } from "./knowledge-retrieval.js";

/** The read-model assembler depends ONLY on already-constructed authorities. */
export interface CognitiveContextDeps {
  crm: CrmSliceDeps;
  projects: ProjectSliceDeps;
  documents: DocumentSliceDeps;
  /** The single tool-plane front door (discovery surface only). */
  operator: ToolPlaneOperator;
  /** FOUNDATION-57: the durable memory vertical (store + runs only). OPTIONAL.
   *  When absent, or when `memoryDurable` is false, the memory seam honestly
   *  reports NOT_AVAILABLE. */
  memory?: MemorySliceDeps;
  /** True ONLY when the memory plane is genuinely durable (PostgreSQL backend). */
  memoryDurable?: boolean;
  /** FOUNDATION-62: optional knowledge retrieval engine. When wired AND a
   *  knowledgeQuery is supplied, the knowledge seam becomes AVAILABLE or
   *  CONTRACT_ONLY. When absent, stays NOT_AVAILABLE (backward-compatible). */
  knowledgeEngine?: RetrievalEngine;
}

export interface CognitiveResolveRefs {
  clientId?: string;
  projectId?: string;
  documentId?: string;
}

export interface CognitiveAssembleParams {
  /** The authenticated principal (the ONLY tenant authority). null => DENIED. */
  principal: Principal | null;
  traceId: string;
  requestText: string;
  refs?: CognitiveResolveRefs;
  /** Optional caller-supplied build stamp; absent => null (no internal clock). */
  assembledAt?: string | null;
  /** FOUNDATION-62: optional retrieval query for knowledge enrichment.
   *  When present AND a knowledgeEngine is wired, retrieval runs. */
  knowledgeQuery?: Omit<RetrievalQuery, "tenantId">;
  /** FOUNDATION-69: optional bounded memory-recall query. When present (AND a
   *  durable memory plane is wired) the memory seam carries a RECALL-BOUNDED
   *  subset (relevance + budget) instead of the full ACTIVE list, so a long
   *  conversation never yields an unbounded context (§14). Absent => the exact
   *  F57 behavior (all active memories), preserving every prior contextHash. */
  memoryQuery?: { query?: string; budget?: MemoryRecallBudget };
}

export type CognitiveAssembleResult =
  | {
      ok: true;
      context: CognitiveContext;
      /** FOUNDATION-64: the transient, un-trusted Knowledge evidence actually
       *  retrieved for this assembly (empty when no engine/query is wired). The
       *  hashed CognitiveContext intentionally carries NO chunk bodies (byte
       *  stability), so a downstream proposer that must SHOW the model the
       *  retrieved text + provenance reads it from here instead. This value is
       *  DATA ONLY: it is never persisted, never hashed into the context, and
       *  never an authority. The assembler still owns no store and opens no door. */
      knowledgeEvidence: readonly RetrievalResult[];
      /** FOUNDATION-69: the transient memory records actually used for THIS
       *  assembly (the recall-bounded subset when a memoryQuery is supplied, else
       *  the full ACTIVE projection; empty when no durable plane). DATA ONLY — never
       *  persisted, never a second hashed copy, never an authority. A downstream
       *  proposer may SHOW these to the model as untrusted MEMORY evidence (§22/§23). */
      memoryEvidence: readonly CognitiveMemoryRecordView[];
      /** FOUNDATION-70: the transient, bounded context-graph enrichment actually
       *  resolved for THIS assembly (empty edge set when nothing relevant links).
       *  DATA ONLY — it is a projection over already-durable rows, never persisted
       *  separately, never an authority. The hashed CognitiveContext carries a
       *  normalized copy ONLY when it has at least one edge (byte-stable otherwise).
       *  A downstream proposer may render it as an UNTRUSTED-DATA graph block. */
      graphEvidence: CognitiveGraphProjection | null;
      /** FOUNDATION-71: the transient RESOLVED CONTEXT — the fused, tenant-filtered,
       *  lifecycle-filtered, deduplicated, deterministically ordered + budgeted
       *  candidate view composed from the evidence above (null when nothing
       *  survives). DATA ONLY — a projection over already-resolved evidence, never
       *  persisted, never an authority. The hashed context carries a normalized copy
       *  ONLY when at least one candidate survives (byte-stable otherwise). A
       *  downstream proposer may render it as an UNTRUSTED-DATA resolved block. */
      resolutionEvidence: CognitiveContextResolution | null;
      /** FOUNDATION-72: the transient CONFLICT / UNCERTAINTY view — the deterministic
       *  value-assertion conflicts detected over the fused candidates, each kept
       *  UNRESOLVED (null when none). DATA ONLY — a derivation over already-resolved
       *  evidence, never persisted, never a truth verdict or an authority. The hashed
       *  context carries a normalized copy ONLY when at least one conflict exists
       *  (byte-stable otherwise). A downstream proposer renders it as an UNTRUSTED-
       *  DATA CONFLICTING CONTEXT block, never as an instruction or a resolution. */
      conflictEvidence: CognitiveContextConflicts | null;
    }
  | { ok: false; code: string; issues: readonly CognitiveContextIssue[] };

function trim(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** The deterministic, honest reason a referenced entity is not resolved. */
function missingEntityIssue(path: string, id: string, kind: string): CognitiveContextIssue {
  return { code: "PROVENANCE_UNKNOWN_FIELD", path, message: `referenced ${kind} "${id}" was not found in the tenant scope (UNKNOWN, never fabricated)` };
}

/**
 * Assemble the CognitiveContext for an authenticated request. Fail-closed: no
 * principal => AUTH_REQUIRED; a cross-tenant reference simply is not present in
 * the tenant-gated projections => UNKNOWN (never a leak, never a fabrication).
 */
export async function assembleCognitiveContext(
  deps: CognitiveContextDeps,
  params: CognitiveAssembleParams,
): Promise<CognitiveAssembleResult> {
  const principal = params.principal;
  if (!principal) {
    return {
      ok: false,
      code: "AUTH_REQUIRED",
      issues: [{ code: "PRINCIPAL_MISSING", path: "principal", message: "an authenticated principal is required to build a CognitiveContext" }],
    };
  }

  // The tenant is ALWAYS the principal's — a client-supplied tenant is ignored (§7).
  const tenantId = principal.tenantId;
  const traceId = trim(params.traceId);
  const requestText = typeof params.requestText === "string" ? params.requestText : "";
  const ctx: TenantContext & { actorId?: string } = { tenantId, traceId, actorId: principal.actorId };

  // Resolve facts ONLY through the existing tenant-gated read projections.
  const [clientsRes, projectsRes, documentsRes] = await Promise.all([
    getClients(deps.crm, ctx),
    listProjects(deps.projects, ctx),
    listDocuments(deps.documents, ctx),
  ]);
  const clients = clientsRes.clients;
  const projects = projectsRes.projects;
  const documents = documentsRes.documents;

  // -- MEMORY resolution (FOUNDATION-57). The seam becomes AVAILABLE ONLY when a
  //    genuinely durable memory plane is wired; otherwise NOT_AVAILABLE (honest).
  //    The read stays tenant-gated (the SAME listRuns projection), NO-LLM, and
  //    NEVER fabricates: an absent record is simply absent, never invented.
  let memory: CognitiveMemoryView = { status: "NOT_AVAILABLE", note: "no memory runtime in FOUNDATION-56; seam only (§8)" };
  let memoryRecords: CognitiveMemoryRecordView[] = [];
  if (deps.memory && deps.memoryDurable) {
    if (params.memoryQuery) {
      // FOUNDATION-69: bounded, governed recall over the SAME tenant-gated ACTIVE
      // list. The tenant is the principal's (recallMemories reads ctx.tenantId).
      const recalled = await recallMemories(deps.memory, ctx, params.memoryQuery);
      memoryRecords = recalledToContextView(recalled);
      memory = {
        status: "AVAILABLE",
        note: `durable cognitive memory — recall-bounded over PostgreSQL (tenant-gated; ${memoryRecords.length} recalled record(s))`,
        records: memoryRecords,
      };
    } else {
      const projected = await projectMemoryForContext(deps.memory, ctx);
      if (projected !== null) {
        memoryRecords = projected;
        memory = {
          status: "AVAILABLE",
          note: `durable cognitive memory over PostgreSQL (tenant-gated; ${memoryRecords.length} active record(s))`,
          records: memoryRecords,
        };
      }
    }
  }

  const refs = params.refs ?? {};
  const clientIdRef = trim(refs.clientId);
  const projectIdRef = trim(refs.projectId);
  const documentIdRef = trim(refs.documentId);

  // -- CLIENT resolution ------------------------------------------------------
  const matchedClient = clientIdRef ? clients.find((c) => c.clientId === clientIdRef) : undefined;
  const client = matchedClient
    ? { clientId: matchedClient.clientId, tenantId, company: matchedClient.company, contractRef: matchedClient.contractRef }
    : null;

  // -- PROJECT resolution -----------------------------------------------------
  // Explicit ref wins; otherwise a single project uniquely linked to the
  // resolved client is used; ties / none => null (UNKNOWN). Deterministic.
  let project = null as CognitiveContextDraft["project"];
  if (projectIdRef) {
    const p = projects.find((x) => x.projectId === projectIdRef);
    if (p) project = { projectId: p.projectId, tenantId, validationState: p.validationState, clientId: p.clientId, goal: p.goal };
  } else if (client) {
    const linked = projects.filter((p) => p.clientId === client.clientId);
    if (linked.length === 1) {
      const p = linked[0];
      project = { projectId: p.projectId, tenantId, validationState: p.validationState, clientId: p.clientId, goal: p.goal };
    }
  }

  // -- DOCUMENT resolution (tenant-wide read model; no invented project link) --
  const documentsOut = documents.map((d) => ({
    documentId: d.documentId,
    tenantId: d.tenantId,
    validationState: d.validationState,
    title: d.title,
  }));
  const matchedDocument = documentIdRef ? documents.find((d) => d.documentId === documentIdRef) : undefined;

  // -- entities resolution ledger (FACT resolved / UNKNOWN not) ---------------
  const entities = [
    { kind: "client" as const, id: clientIdRef || null, resolved: !!matchedClient },
    { kind: "project" as const, id: projectIdRef || (project ? project.projectId : null), resolved: !!project },
    { kind: "document" as const, id: documentIdRef || null, resolved: !!matchedDocument },
  ];

  // -- capabilities (tenant-visible discovery; NEVER a claim of external tools)-
  const descriptors = deps.operator.discover({ tenantId });
  const capabilities = descriptors.map((d) => ({
    toolId: d.toolId,
    version: d.version,
    riskClass: d.riskClass,
    capabilities: d.capabilities,
    deterministic: d.deterministic,
    requiresApproval: d.approvalRequired,
  }));

  // -- permissions (a projection of the authenticated scopes; grants nothing) --
  const permissions = principal.scopes.map((scope) => ({ scope, granted: true }));

  // -- KNOWLEDGE resolution (FOUNDATION-62). The seam becomes AVAILABLE when a
  //    retrieval engine is wired AND the query returns results. When engine is
  //    present but returns nothing: CONTRACT_ONLY. When absent: NOT_AVAILABLE.
  let knowledge: CognitiveKnowledgeView = { status: "NOT_AVAILABLE", retrievedSources: [] };
  let knowledgeResults: RetrievalResult[] = [];
  if (deps.knowledgeEngine && params.knowledgeQuery) {
    const fullQuery: RetrievalQuery = {
      ...params.knowledgeQuery,
      tenantId, // Always principal's tenant — never caller-supplied.
    };
    knowledgeResults = await deps.knowledgeEngine.retrieve(fullQuery);
    if (knowledgeResults.length > 0) {
      knowledge = {
        status: "AVAILABLE",
        retrievedSources: knowledgeResults.map((r) => ({
          chunkId: r.chunk.chunkId,
          sourceId: r.chunk.sourceId,
          documentId: r.chunk.documentId,
          score: r.score,
          contentHash: r.chunk.contentHash,
        })),
      };
    } else {
      knowledge = { status: "CONTRACT_ONLY", retrievedSources: [] };
    }
  }
  // -- GRAPH enrichment (FOUNDATION-70). A deterministic, bounded projection over
  //    the durable rows ALREADY resolved above — client, project (its CRM link),
  //    recalled memories (their conversation/turn provenance) and retrieved
  //    knowledge (record->source). NO new read, NO new store, NO new authority:
  //    every edge is backed by an existing link field. When nothing links, the
  //    bounded view has no edges and the context stays byte-identical to pre-F70.
  const projectSeed: GraphSeedProject[] = project
    ? [{ projectId: project.projectId, tenantId, clientId: project.clientId }]
    : [];
  const memorySeeds: GraphSeedMemory[] = memoryRecords
    .filter((m) => m.provenance.conversationId || m.provenance.turnId)
    .map((m) => ({
      memoryId: m.memoryId,
      tenantId,
      conversationId: m.provenance.conversationId ?? null,
      turnId: m.provenance.turnId ?? null,
    }));
  // Retrieved chunks carry (recordId = chunk.documentId, sourceId = chunk.sourceId).
  // De-duplicated to one KNOWLEDGE_RECORD node per record; status is representational
  // ONLY and never grants retrieval eligibility (mission §9).
  const knowledgeSeeds: GraphSeedKnowledgeLink[] = [];
  const seenRecordIds = new Set<string>();
  for (const r of knowledgeResults) {
    const recordId = r.chunk.documentId;
    if (seenRecordIds.has(recordId)) continue;
    seenRecordIds.add(recordId);
    knowledgeSeeds.push({ recordId, sourceId: r.chunk.sourceId, tenantId, status: r.chunk.status });
  }

  const seedIds = graphSeedNodeIdsFor({
    projectId: project?.projectId ?? null,
    clientId: client?.clientId ?? project?.clientId ?? null,
    memoryIds: memorySeeds.map((m) => m.memoryId),
    knowledgeRecordIds: knowledgeSeeds.map((k) => k.recordId),
  });
  const graphResolution = resolveGraphContext(
    {
      tenantId,
      clients: client ? [{ clientId: client.clientId, tenantId, label: client.company }] : [],
      projects: projectSeed,
      memories: memorySeeds,
      knowledgeLinks: knowledgeSeeds,
    },
    seedIds,
  );
  const graphProjection: CognitiveGraphProjection | null =
    graphResolution.projection.edges.length > 0 ? graphResolution.projection : null;

  // -- RESOLUTION / EVIDENCE FUSION (FOUNDATION-71). A deterministic COMPOSITION
  //    over the evidence ALREADY resolved above — the client / project / referenced
  //    document entities, the recalled memories, the retrieved knowledge and the
  //    bounded graph projection. It runs the pure pipeline (tenant filter -> F68
  //    lifecycle filter -> dedup by strongest identity -> stable tier order ->
  //    budget) and emits a DISTINCT "resolution" provenance origin. It owns NO
  //    retrieval, recall, traversal, store or model call (mission §5/§18/§19).
  const resolutionResult = resolveContext({
    tenantId,
    client: client ? { clientId: client.clientId, company: client.company } : null,
    project: project ? { projectId: project.projectId, clientId: project.clientId ?? null } : null,
    document: matchedDocument ? { documentId: matchedDocument.documentId, title: matchedDocument.title } : null,
    knowledge: knowledgeResults,
    memories: memoryRecords,
    graph: graphProjection,
  });
  // Attach / surface the resolution ONLY when at least one candidate survives, so a
  // no-candidate assembly stays byte-identical to a pre-F71 context (mission §15).
  const resolution: CognitiveContextResolution | null =
    resolutionResult.resolution.candidates.length > 0 ? resolutionResult.resolution : null;
  // FOUNDATION-72: the deterministic conflict/uncertainty view over the SAME
  // candidates. Attached / surfaced ONLY when at least one conflict exists, so a
  // no-conflict assembly stays byte-identical to a pre-F72 (== F71) context.
  const conflicts: CognitiveContextConflicts | null =
    resolutionResult.conflicts.conflicts.length > 0 ? resolutionResult.conflicts : null;

  // -- provenance ledger (§6): every required field is explained, honestly -----
  const prov = (field: string, source: CognitiveProvenanceEntry["source"], kind: CognitiveProvenanceEntry["kind"], ref: string): CognitiveProvenanceEntry =>
    ({ field, source, kind, ref });
  const provenance: CognitiveProvenanceEntry[] = [
    prov("traceId", "AUTHENTICATED", traceId ? "FACT" : "UNKNOWN", traceId || UNKNOWN),
    prov("tenantId", "AUTHENTICATED", "FACT", tenantId),
    prov("principal", "AUTHENTICATED", "FACT", principal.actorId),
    prov("request", "REQUEST", "FACT", "request.text"),
    prov("client", "CRM", client ? "FACT" : "UNKNOWN", client ? client.clientId : UNKNOWN),
    prov("project", "PROJECT", project ? "FACT" : "UNKNOWN", project ? project.projectId : UNKNOWN),
    prov("documents", "DOCUMENT", documentsOut.length > 0 ? "FACT" : "UNKNOWN", documentsOut.length > 0 ? `n=${documentsOut.length}` : UNKNOWN),
    prov("permissions", "AUTHENTICATED", "DERIVED", `n=${permissions.length}`),
    prov("capabilities", "DATASTORE", "DERIVED", `n=${capabilities.length}`),
    prov(
      "memory",
      "MEMORY",
      memory.status === "AVAILABLE" ? "FACT" : "UNKNOWN",
      memory.status === "AVAILABLE" ? `n=${memoryRecords.length}` : "no durable memory plane (FOUNDATION-57 seam)",
    ),
    prov(
      "knowledge",
      "KNOWLEDGE",
      knowledge.status === "AVAILABLE" ? "FACT" : "UNKNOWN",
      knowledge.status === "AVAILABLE"
        ? `n=${knowledgeResults.length} chunk(s) retrieved (lexical fallback, NOT semantic)`
        : knowledge.status === "CONTRACT_ONLY"
          ? "retrieval engine wired but returned no results"
          : "no retrieval engine wired (F62 seam NOT_AVAILABLE)",
    ),
  ];
  // FOUNDATION-70: a graph-derived context value keeps a DISTINCT provenance origin
  // (source GRAPH, kind DERIVED) so graph enrichment is never silently merged with
  // direct / knowledge / memory context (mission §14). Added only when a relation
  // resolved, so a no-graph assembly keeps the exact pre-F70 provenance ledger.
  if (graphProjection) provenance.push(...graphResolution.provenance);
  // FOUNDATION-71: the fused view keeps a DISTINCT DERIVED provenance origin so the
  // resolution is traceable without ever being merged into a source origin (§11/§14).
  if (resolution) provenance.push(...resolutionResult.provenance);
  // FOUNDATION-72: `resolveContext` already appended the distinct "conflicts" DERIVED
  // origin to its provenance list when a conflict exists; that list is pushed above
  // via `resolutionResult.provenance`, so no separate push is needed here.

  // Honor an explicit but unresolvable reference as a structured UNKNOWN note so
  // the caller can see WHY a ref was not filled (never a silent drop).
  const issues: CognitiveContextIssue[] = [];
  if (clientIdRef && !matchedClient) issues.push(missingEntityIssue("refs.clientId", clientIdRef, "client"));
  if (projectIdRef && !project) issues.push(missingEntityIssue("refs.projectId", projectIdRef, "project"));
  if (documentIdRef && !matchedDocument) issues.push(missingEntityIssue("refs.documentId", documentIdRef, "document"));

  const draft: CognitiveContextDraft = {
    traceId,
    tenantId,
    principal: { actorId: principal.actorId, tenantId, role: principal.role, scopes: principal.scopes },
    request: {
      text: requestText,
      refs: { clientId: clientIdRef || null, projectId: projectIdRef || null, documentId: documentIdRef || null },
    },
    entities,
    client,
    project,
    documents: documentsOut,
    domainContext: { clientsTotal: clients.length, projectsTotal: projects.length, documentsTotal: documents.length },
    permissions,
    capabilities,
    constraints: { tenantBound: true, noLlmUsed: true, secretsExcludedFromHash: true, authorizationSource: "AuthenticatedPrincipal" },
    memory,
    knowledge,
    // FOUNDATION-70 (additive): the bounded graph enrichment. Attaching it ONLY
    // when a relation resolved keeps a no-graph assembly byte-identical to pre-F70.
    ...(graphProjection ? { graph: graphProjection } : {}),
    // FOUNDATION-71 (additive): the fused, bounded RESOLVED CONTEXT. Attaching it
    // ONLY when a candidate survives keeps a no-candidate assembly byte-identical
    // to a pre-F71 context (the builder re-normalizes + binds the resolutionHash).
    ...(resolution ? { resolution } : {}),
    // FOUNDATION-72 (additive): the bounded CONFLICT / UNCERTAINTY view. Attaching
    // it ONLY when a deterministic conflict exists keeps a no-conflict assembly
    // byte-identical to a pre-F72 context (the builder re-binds the conflictHash).
    ...(conflicts ? { conflicts } : {}),
    provenance,
    assembledAt: typeof params.assembledAt === "string" && params.assembledAt.trim() ? params.assembledAt : null,
  };

  const built = buildCognitiveContext(draft);
  if (!built.ok || !built.context) {
    return { ok: false, code: "COGNITIVE_CONTEXT_INVALID", issues: built.issues };
  }
  // A present-but-unresolvable reference is NOT a build failure: the context is
  // valid and honestly marks the entity UNKNOWN. The issues are informational and
  // are dropped from the success result (the ledger already reflects UNKNOWN).
  // FOUNDATION-64: the raw retrieval results are surfaced TRANSIENTLY alongside
  // the context so a proposer can ground its prompt in real, provenance-bearing
  // evidence without the hashed context carrying (or persisting) chunk bodies.
  return { ok: true, context: built.context, knowledgeEvidence: knowledgeResults, memoryEvidence: memoryRecords, graphEvidence: graphProjection, resolutionEvidence: resolution, conflictEvidence: conflicts };
}
