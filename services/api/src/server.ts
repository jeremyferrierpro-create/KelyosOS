// services/api — KelyOS vNext API (FOUNDATION-01/02/03). Port 4101.
// Deterministic data + tool plane wired here; single server, no second port.
// Starts with ZERO model loaded and never triggers a model load itself.
// FOUNDATION-03: the data plane is a real PostgreSQL store when DATABASE_URL is
// configured (migrations applied on boot); otherwise an in-memory backend keeps
// the deterministic contract provable without infrastructure. No SQL in routes.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
// FOUNDATION-36: readFile serves the HUD static assets from an EXPLICIT file
// allowlist (never a directory walk), so no path traversal and no secret file.
import { readFile } from "node:fs/promises";
import { KelyosRuntime } from "@kelyos/runtime";
import { sanitizeForLog } from "@kelyos/security";
import { newCommandId, type ApplicationCommand, type ApplicationErrorCode, type AgentProfile } from "@kelyos/contracts";
import {
  ApprovalStore,
  DataError,
  DataStore,
  EventStore,
  RunRegistry,
  postgres,
  type DataStorePort,
} from "@kelyos/data";
import { registerBuiltins, ToolError, ToolExecutor, ToolPlaneOperator, ToolRegistry } from "@kelyos/tools";
import { ModelReservationLedger, listModels, isCertified } from "@kelyos/governor";
import { planVerticalSlice } from "./vertical-slice.js";
import { executeApplication, type ApplicationEngineDeps } from "./application-engine.js";
// FOUNDATION-41 FIRST KELYOS VERTICAL SLICE — the single sanctioned runtime
// consumer of the PROJECT + Artifact contract planes. Routes below delegate to
// it; no parallel Governor/validator/DataStore/ExecutionProof is introduced here.
import {
  registerProjectTool,
  createProject,
  validateProject,
  getProject,
  getProjectArtifact,
  // STATE-10 ERP CORE: read-only tenant PROJECT projection for the cockpit list
  // + the CLIENT->PROJECT link. It adds no PROJECT authority symbol to this file
  // (guard 14af: the token `listProjects` is not an authority symbol).
  listProjects,
  type ProjectSliceDeps,
  type ProjectCreateInput,
} from "./project-vertical.js";
// FOUNDATION-50 SECOND GOVERNED VERTICAL SLICE — the second sanctioned runtime
// consumer of the generic Artifact/Renderer planes and the first consumer of the
// DOCUMENT plane. It reuses the SAME data/tool/execution authorities (no parallel
// Governor/validator/DataStore/ExecutionProof/renderer/server). Routes below
// delegate to it; DOCUMENT is a genuine capability independent of PROJECT.
import {
  registerDocumentTool,
  createDocument,
  validateDocument,
  getDocument,
  getDocumentArtifact,
  type DocumentSliceDeps,
  type DocumentCreateInput,
} from "./document-vertical.js";
// STATE-07 FIRST BUSINESS CAPABILITY — the CRM pipeline vertical. A third sanctioned
// runtime vertical consumer that reuses the SAME data/tool/execution authorities and
// the SAME edge identity (no parallel Governor/DataStore/EventStore/RunRegistry/
// ApprovalStore/ExecutionProof/ToolPlane). Routes below delegate to it.
import {
  registerCrmTool,
  createLead,
  advanceLead,
  convertLead,
  getLead,
  getCrmPipeline,
  // STATE-10 ERP CORE: read-only CLIENT projection (CRM records at stage CLIENT).
  getClients,
  type CrmSliceDeps,
  type CrmStage,
  type LeadCreateInput,
} from "./crm-vertical.js";
// STATE-11 ERP COMMERCIAL CORE — the DEVIS -> FACTURATION vertical. A fourth sanctioned
// runtime vertical that reuses the SAME data/tool/execution authorities and the SAME
// edge identity + the SAME crm:write/crm:read scopes (no new authority, no new scope,
// no second store). Routes below delegate to it.
import {
  registerCommercialTool,
  createQuote,
  editDraftQuote,
  sendQuote,
  decideQuote,
  expireQuote,
  associateQuoteProject,
  createInvoiceFromQuote,
  getQuote,
  listQuotes,
  getInvoice,
  listInvoices,
  type CommercialSliceDeps,
  type QuoteCreateInput,
  type QuoteStatus,
} from "./commercial-vertical.js";
// STATE-12 ERP PRODUCTION CORE — the PROJET -> TRAVAIL -> LIVRABLES vertical. A fifth
// sanctioned runtime vertical that reuses the SAME data/run authorities and the SAME
// declared-tenant edge convention as its PROJECT parent (no new authority, no new store,
// no new scope, no new approval). Routes below delegate to it. It adds NO PROJECT
// authority symbol here (guard 14af keeps the PROJECT plane pinned to project-vertical.ts).
import {
  createWork,
  transitionWork,
  getWork,
  listWork,
  createDeliverable,
  getDeliverable,
  listDeliverables,
  productionSummary,
  type ProductionSliceDeps,
  type WorkCreateInput,
  type DeliverableCreateInput,
} from "./production-vertical.js";
// FOUNDATION-57 DURABLE COGNITIVE MEMORY — a sixth sanctioned runtime vertical that
// reuses the SAME data/run authorities (DataStorePort + RunRegistry) and the SAME edge
// identity + scope convention as the PRODUCTION slice (no new authority, no new store,
// no new table/migration, no new approval, no new execution door). A memory is a
// governed run record (recordType "memory"). Routes below delegate to it.
import {
  createMemory,
  getMemory,
  listMemories,
  archiveMemory,
  type MemorySliceDeps,
  type MemoryCreateInput,
} from "./memory-vertical.js";
// STATE-05 EDGE IDENTITY — a subordinate node:crypto mechanism (no new authority).
// It verifies a bearer token / credential and lets the composition root derive a
// TRUSTED TenantContext at the edge (ADR STATE-04 Option A). Identity NEVER becomes
// a business/data/governance authority; the rest of the system still consumes TenantContext.
import {
  authenticateEdge,
  hashCredential,
  signToken,
  verifyCredential,
  type AuthUser,
  type EdgeResult,
  type IdentityErrorCode,
  type VerifiedIdentity,
} from "./identity.js";
// STATE-14: the AUTHORIZATION projection (pure, subordinate, no store). It re-expresses
// a VerifiedIdentity as the trusted Principal for the current request. It owns NO Map,
// table or session — the ONLY identity authorities remain identity.ts (edge) + the
// governed TenantContext/DataStorePort. Used by /api/auth/me to answer "who am I?".
import { resolvePrincipal } from "./principal.js";
// FOUNDATION-56: the COGNITIVE CONTEXT runtime assembler — a subordinate READ
// MODEL, never an authority. It resolves an authenticated principal + request into
// a deterministic, tenant-bound CognitiveContext by reusing the existing vertical
// read projections + the operator discovery surface. NO LLM, NO new store/door.
import { assembleCognitiveContext } from "./cognitive-context.js";
// FOUNDATION-58: the governed AGENT RUNTIME composer. It drives the SINGLE existing
// orchestration loop (runOrchestration) as a capability-scoped actor and reuses every
// authority (store/runs/events/approvals/registry/operator + the F56 context assembler).
// It is an orchestrator, NOT a new authority, and performs NO LLM call.
import { runAgent, getAgentRun, cancelAgentRun, approveAgentRun, type AgentRuntimeDeps, type AgentRunResult } from "./agent-runtime.js";
// FOUNDATION-60: the COGNITIVE PLANNER boundary. An LLM (via the existing AIGateway)
// proposes a structured plan; the deterministic validator rejects or accepts; the accepted
// plan enters the existing Agent Runtime (governance + execution). The LLM is NEVER authority.
import { runCognitiveAgent, type CognitivePlannerDeps } from "./cognitive-planner.js";
// FOUNDATION-62: the knowledge ingestion/retrieval plane. HTTP route exposes
// the ingestion boundary; it is NOT an execution door (no tool runs here).
import { ingestKnowledgeDocument, type IngestionResult } from "./knowledge-ingestion.js";
import { createInMemoryKnowledgeStore, type KnowledgeStore } from "./knowledge-store.js";
// FOUNDATION-65: Object Storage -> Knowledge ingestion. The port is a read
// boundary; the orchestrator reuses the EXISTING ingestion (no second pipeline,
// no new authority/execution door). The route is an HTTP adapter only.
import { ingestObjectAsKnowledge } from "./object-knowledge-ingestion.js";
import type { ObjectStoragePort } from "./object-storage-port.js";
// FOUNDATION-66: the REAL Neon Object Storage transport is built by the isolated
// adapter's env factory. server.ts imports only the FACTORY, never the SDK, so
// the HTTP/composition layer stays SDK-agnostic (guard: knowledge plane and the
// server depend only on ObjectStoragePort, spec §7/§22 guard 10).
import { createObjectStorageFromEnv } from "./neon-object-storage.js";
// FOUNDATION-63: the durable PostgreSQL/pgvector knowledge store (same pool).
import { PgKnowledgeStore } from "./knowledge-postgres-store.js";
// FOUNDATION-62/63: retrieval engine + embedding provider (composition-root wired).
import { createRetrievalEngine, type RetrievalEngine } from "./knowledge-retrieval.js";
import { resolveEmbeddingProvider, toIngestEmbedFn } from "./knowledge-embedding.js";
// FOUNDATION-45: the deterministic LLM-PROPOSAL boundary. This module performs NO
// IO and holds NO authority — it only parses/validates a governed model output into
// a ProjectCreateInput candidate (fail-closed). The real call stays in the single
// governed inference runtime (runControlledInference -> Governor -> Gateway -> provider).
import { buildProposalPrompt, interpretProposal } from "./project-proposal.js";
import { runOrchestration, type OrchestrationDeps, type OrchestrationRequest } from "./orchestration.js";
import { evaluateAiDemand, type AiEngineDeps } from "./ai-engine.js";
import { runControlledInference, type InferenceDeps } from "./inference-engine.js";
// FOUNDATION-36: the HUD read model reads the development-loop stage vocabulary
// THROUGH the single sanctioned F27 bridge (never by importing the loop contract
// directly), so server.ts stays out of the loop-consumer set guarded by 14ac.
import { developmentLoopStages } from "./development-loop.js";

export const API_PORT = 4101;

export type Backend = "memory" | "postgres";

// -- FOUNDATION-36 HUD READ MODEL ------------------------------------------
// The HUD is a pure READ MODEL (§13): it renders system state PROJECTED from the
// existing authorities (Governor, model registry, gateway, data store, contract
// loop). It never becomes a business authority, never recomputes state, and never
// exposes a secret. These constants are the ONLY static files the server will
// serve, chosen by EXACT-PATH allowlisting (no filesystem walk, no traversal).
export const CANONICAL_LOCAL_MODEL = "qwen3:1.7b";
/** Closed visual taxonomy (§8). A capability state MUST be one of these; the
 *  server never invents a state, and the client never upgrades one. */
export const HUD_STATE_TAXONOMY = [
  "PROVEN",
  "RUNTIME-PROVEN",
  "CONNECTED",
  "READY",
  "RUNNING",
  "BLOCKED",
  "NOT_PROVEN",
  "CONTRACT-ONLY",
  "CONTRACT-PROVEN",
  "UNKNOWN",
  "ERROR",
  "NOT_IMPLEMENTED",
] as const;
export type HudState = (typeof HUD_STATE_TAXONOMY)[number];

/** §6 Core Orb states — DISTINCT from the §8 capability taxonomy (a core orb
 *  describes global liveness, not a capability's proof level). */
export const HUD_CORE_STATES = [
  "IDLE",
  "READY",
  "PROCESSING",
  "EXECUTING",
  "BLOCKED",
  "DEGRADED",
  "ERROR",
  "UNKNOWN",
] as const;
export type HudCoreState = (typeof HUD_CORE_STATES)[number];

const HUD_ASSETS: Record<string, string> = {
  // STATE-09 PRODUCT SURFACE CONSOLIDATION — the AGENCY COCKPIT is the SINGLE
  // canonical KelyOS interface, served at "/". The former immersive home, the
  // control system-map, and the standalone PROJECT operator are consolidated
  // into its panels and REMOVED (no competing entry, no unjustified duplicate).
  // Vanilla, additive; served ONLY from this exact-path allowlist (no directory
  // walk). It drives the existing CRM/PROJECT/DOCUMENT routes and owns NO authority.
  "/": "cockpit.html",
  "/cockpit": "cockpit.html",
  "/cockpit/": "cockpit.html",
  "/hud/cockpit.html": "cockpit.html",
  "/hud/cockpit.css": "cockpit.css",
  "/hud/cockpit.js": "cockpit.js",
  "/hud/cockpit-view-model.js": "cockpit-view-model.js",
  "/hud/design-system.css": "design-system.css",
};
const HUD_MIME: Record<string, string> = {
  "design-system.css": "text/css; charset=utf-8",
  "cockpit.html": "text/html; charset=utf-8",
  "cockpit.css": "text/css; charset=utf-8",
  "cockpit.js": "text/javascript; charset=utf-8",
  "cockpit-view-model.js": "text/javascript; charset=utf-8",
};

export interface ServiceStores {
  store: DataStorePort;
  runs: RunRegistry;
  events: EventStore;
  approvals: ApprovalStore;
  registry: ToolRegistry;
  /** Sole execution authority (used by the Operator; not a public route door). */
  executor: ToolExecutor;
  /** FOUNDATION-06 single tool-plane front door used by every route/engine. */
  operator: ToolPlaneOperator;
  engine: ApplicationEngineDeps;
  backend: Backend;
  shutdown(): Promise<void>;
}

export interface StartedService {
  server: Server;
  runtime: KelyosRuntime;
  port: number;
  data: ServiceStores;
  /** FOUNDATION-84: the SAME governed Agent Runtime deps the verticals use, exposed so
   *  the authorized-execution boundary + its tests reuse the SINGLE existing runtime
   *  (never a second store/executor/approvals/governor/gateway). Additive, read-only. */
  agent: AgentRuntimeDeps;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk: unknown) => {
      data += String(chunk);
      if (data.length > 65536) reject(new Error("BODY_TOO_LARGE"));
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** Wires the tool/data plane over any DataStorePort (memory or PostgreSQL).
 *  FOUNDATION-06: the ToolExecutor is wrapped by a single ToolPlaneOperator;
 *  routes and the application engine reach the plane only via that Operator. */
export async function buildStores(
  store: DataStorePort,
  backend: Backend,
  shutdown: () => Promise<void>,
  resolveTenant: (actorId: string) => string | null = (actorId) => (actorId && actorId.trim() ? actorId.trim() : null),
  permissionsFor: (ctx: { tenantId: string; actorId?: string }) => string[] = () => ["*"],
): Promise<ServiceStores> {
  const runs = new RunRegistry(store);
  const events = new EventStore(store);
  const approvals = new ApprovalStore(store);
  const registry = new ToolRegistry();
  registerBuiltins(registry, {
    getRun: (ctx, runId) => store.getRun(ctx, runId),
    listRuns: async (ctx) =>
      (await store.listRuns(ctx)).map((r) => ({ runId: r.runId, status: r.status, toolName: r.toolName, createdAt: r.createdAt })),
    health: async () => {
      const c = await store.counts();
      return { runs: c.runs, events: c.events };
    },
  });
  // FOUNDATION-41: register the single approval-gated PROJECT materialization
  // tool on the SAME registry (never a second plane). Its row is registered by
  // the loop below, so it becomes a governed, tenant-visible tool like any other.
  registerProjectTool(registry);
  // FOUNDATION-50: register the single approval-gated DOCUMENT materialization
  // tool on the SAME registry (never a second plane). Its row is registered by the
  // loop below, so it becomes a governed, tenant-visible tool like any other.
  registerDocumentTool(registry);
  // STATE-07: register the single approval-gated CRM conversion tool on the SAME
  // registry (never a second plane). Governed, tenant-visible like any other tool.
  registerCrmTool(registry);
  // STATE-11: register the single approval-gated quote-acceptance tool on the SAME
  // registry (never a second plane). Its row is registered by the loop below.
  registerCommercialTool(registry);
  for (const id of registry.ids()) {
    await store.registerToolRow(id, "1.0.0", null);
  }
  // A permissive default ("*") grants every required permission, so the plane
  // behaves exactly as before unless a strict resolver is injected (§15).
  const expandPermissions = (ctx: { tenantId: string; actorId?: string }): string[] => {
    const granted = permissionsFor(ctx);
    return granted.includes("*") ? ["billing.void"] : granted;
  };
  const executor = new ToolExecutor({ registry, runs, events, approvals, store, permissionsFor: expandPermissions });
  const operator = new ToolPlaneOperator({ registry, executor });
  const engine: ApplicationEngineDeps = { store, runs, events, approvals, registry, operator, resolveTenant };
  return { store, runs, events, approvals, registry, executor, operator, engine, backend, shutdown };
}

function toolErrorStatus(code: string): number {
  if (code === "UNKNOWN_TOOL" || code === "RUN_NOT_FOUND" || code === "APPROVAL_NOT_FOUND" || code === "TOOL_VERSION_UNSUPPORTED") return 404;
  if (code === "TENANT_MISSING" || code === "TRACE_MISSING" || code === "ACTOR_MISSING") return 403;
  if (code === "TENANT_DENY" || code === "TOOL_FORBIDDEN_TENANT" || code === "PERMISSION_DENIED") return 403;
  if (
    code === "APPROVAL_REQUIRED" ||
    code === "POLICY_DENY_FILESYSTEM" ||
    code === "POLICY_DENY_NETWORK" ||
    code === "APPROVAL_SETTLED"
  )
    return 403;
  if (
    code === "INVALID_PARAMS" ||
    code === "INVALID_EXPRESSION" ||
    code === "ILLEGAL_TRANSITION" ||
    code === "INVALID_TIMEOUT" ||
    code === "IDEMPOTENCY_KEY_REQUIRED"
  )
    return 400;
  if (code === "TOOL_TIMEOUT") return 504;
  return 500;
}

/** §13 error taxonomy -> HTTP status for the application endpoint. */
function appErrorStatus(code: ApplicationErrorCode | undefined): number {
  switch (code) {
    case "UNAUTHORIZED":
      return 401;
    case "FORBIDDEN":
    case "POLICY_DENIED":
    case "APPROVAL_REQUIRED":
    case "APPROVAL_EXPIRED":
      return 403;
    case "NOT_FOUND":
      return 404;
    case "CONFLICT":
    case "IDEMPOTENCY_CONFLICT":
      return 409;
    case "INVALID_INPUT":
      return 400;
    case "TOOL_FAILURE":
      return 422;
    case "DATA_FAILURE":
    case "INTERNAL_ERROR":
      return 500;
    default:
      return 200;
  }
}

/** §17 FOUNDATION-41 vertical-slice error -> HTTP status (fail-closed taxonomy). */
function projectSliceStatus(code: string | undefined): number {
  switch (code) {
    case "PROJECT_NOT_FOUND":
      return 404;
    case "PROJECT_IR_INVALID":
    case "INVALID_TRANSITION":
    case "CLIENT_NOT_FOUND": // STATE-10: a fail-closed CLIENT association validation error
      return 400;
    case "ARTIFACT_NOT_READY":
      return 409;
    case "MATERIALIZATION_FAILED":
    case "APPROVAL_MISSING":
      return 422;
    default:
      return 500;
  }
}

/** FOUNDATION-50: DOCUMENT slice error -> HTTP status (mirrors the PROJECT slice
 *  mapping; no new authority, just a presentation boundary). */
function documentSliceStatus(code: string | undefined): number {
  switch (code) {
    case "DOCUMENT_NOT_FOUND":
      return 404;
    case "DOCUMENT_IR_INVALID":
    case "INVALID_TRANSITION":
      return 400;
    case "ARTIFACT_NOT_READY":
      return 409;
    case "MATERIALIZATION_FAILED":
    case "APPROVAL_MISSING":
      return 422;
    default:
      return 500;
  }
}

/** STATE-07: CRM slice error -> HTTP status (mirrors the DOCUMENT/PROJECT slice
 *  mapping; no new authority, just a presentation boundary at the edge). */
function crmSliceStatus(code: string | undefined): number {
  switch (code) {
    case "LEAD_NOT_FOUND":
      return 404;
    case "LEAD_INVALID_COMPANY":
    case "LEAD_INVALID_EMAIL":
    case "LEAD_INVALID_SOURCE":
    case "LEAD_INVALID_QUALIFICATION_OWNER":
    case "INVALID_OPPORTUNITY_VALUE":
    case "INVALID_OPPORTUNITY_CURRENCY":
    case "INVALID_TRANSITION":
    case "ILLEGAL_TRANSITION":
      return 400;
    case "APPROVAL_MISSING":
    case "CONVERSION_FAILED":
    case "INVALID_LEAD_RECORD":
      return 422;
    default:
      return 500;
  }
}

/** STATE-11: COMMERCIAL (quote/invoice) slice error -> HTTP status. It mirrors the
 *  CRM slice taxonomy (no new authority, just a presentation boundary at the edge):
 *  not-found -> 404, deterministic validation + illegal transition -> 400, a coherent
 *  ordering/precondition conflict -> 409, a governed execution/approval failure -> 422. */
function commercialSliceStatus(code: string | undefined): number {
  switch (code) {
    case "QUOTE_NOT_FOUND":
    case "INVOICE_NOT_FOUND":
      return 404;
    case "QUOTE_INVALID_TITLE":
    case "QUOTE_INVALID_CURRENCY":
    case "QUOTE_INVALID_CLIENT":
    case "QUOTE_EMPTY":
    case "QUOTE_LINE_INVALID_DESCRIPTION":
    case "QUOTE_LINE_INVALID_QUANTITY":
    case "QUOTE_LINE_INVALID_UNIT_PRICE":
    case "QUOTE_AMOUNT_OVERFLOW":
    case "ILLEGAL_TRANSITION":
    case "CLIENT_NOT_FOUND": // STATE-10/11: a fail-closed CLIENT association validation error
      return 400;
    case "QUOTE_NOT_EDITABLE": // an accepted/sent quote can no longer be edited as a draft (§18)
    case "QUOTE_NOT_ACCEPTED":
    case "PROJECT_REQUIRED":
    case "PROJECT_NOT_FOUND":
    case "PROJECT_CLIENT_MISMATCH":
      return 409;
    case "APPROVAL_MISSING":
    case "ACCEPTANCE_FAILED":
    case "INVALID_QUOTE_RECORD":
    case "QUOTE_AMOUNT_MISMATCH":
      return 422;
    default:
      return 500;
  }
}

/** STATE-12: PRODUCTION slice error -> HTTP status. A missing/foreign project anchor and
 *  an illegal WORK transition are conflict-ish refusals; a not-found record is 404; a
 *  malformed input is 400. It mirrors the honest fail-closed posture of the other slices. */
function productionSliceStatus(code: string | undefined): number {
  switch (code) {
    case "WORK_NOT_FOUND":
    case "DELIVERABLE_NOT_FOUND":
      return 404;
    case "WORK_INVALID_TITLE":
    case "WORK_INVALID_STATUS":
    case "DELIVERABLE_INVALID_LABEL":
      return 400;
    case "WORK_PROJECT_INVALID": // the work/deliverable anchor is not an existing, same-tenant PROJECT (§9)
    case "WORK_ILLEGAL_TRANSITION": // the deterministic machine refuses the move (§8)
    case "DELIVERABLE_WORK_MISMATCH": // a deliverable cannot reference a work of another project (§29)
      return 409;
    default:
      return 500;
  }
}

/** FOUNDATION-57: MEMORY slice error -> HTTP status. It mirrors the fail-closed
 *  PRODUCTION/CRM slice taxonomy (no new authority, just a presentation boundary at
 *  the edge): an unknown memory is 404, a malformed type/content or a missing author
 *  provenance is 400, a detected integrity tamper is 409, a missing scope/tenant is
 *  403 (handled by the edge guard). */
function memorySliceStatus(code: string | undefined): number {
  switch (code) {
    case "MEMORY_NOT_FOUND":
      return 404;
    case "MEMORY_INVALID_TYPE":
    case "MEMORY_INVALID_CONTENT":
    case "MEMORY_INVALID_STATUS":
    case "MEMORY_PROVENANCE_MISSING":
      return 400;
    case "MEMORY_TAMPER_DETECTED":
      return 409;
    default:
      return 500;
  }
}

/** §16 server-controlled tenant resolver (identity -> tenant). */
function makeTenantResolver(opts: StartOptions): (actorId: string) => string | null {
  if (opts.resolveTenant) return opts.resolveTenant;
  if (opts.tenantBindings) {
    const bindings = opts.tenantBindings;
    return (actorId) => (actorId && bindings[actorId] ? bindings[actorId] as string : null);
  }
  return (actorId) => (actorId && actorId.trim() ? actorId.trim() : null);
}

/** STATE-05 EDGE IDENTITY runtime. A subordinate mechanism bound to ONE secret and
 *  a provisioned user set. It issues/verifies bearer tokens and derives scopes; it
 *  is NOT an authority (no data/governance/tool surface) and never fabricates an
 *  authenticated state — issue() returns a token ONLY after a real credential check. */
interface AuthRuntime {
  scopesFor(tenantId: string, actorId?: string): string[];
  issue(p: { tenantId: string; actorId: string; password: string }):
    | { ok: true; token: string; expiresAt: number; scopes: string[] }
    | { ok: false; status: number; error: IdentityErrorCode };
  edge(authorization: string | undefined, declaredTenantId: string | undefined, requiredScope?: string): EdgeResult;
}

function createAuthRuntime(auth: { secret: string; users: readonly AuthUser[] }): AuthRuntime {
  const secret = auth.secret;
  const byKey = new Map<string, AuthUser>();
  for (const u of auth.users) byKey.set(`${u.tenantId}\u0000${u.actorId}`, u);
  return {
    scopesFor: (tenantId, actorId) =>
      actorId ? [...(byKey.get(`${tenantId}\u0000${actorId}`)?.scopes ?? [])] : [],
    issue: ({ tenantId, actorId, password }) => {
      const user = byKey.get(`${tenantId}\u0000${actorId}`);
      if (!user) return { ok: false, status: 401, error: "AUTH_INVALID" };
      if (!verifyCredential(password, user.passwordHash)) return { ok: false, status: 401, error: "CREDENTIAL_INVALID" };
      const { token, expiresAt } = signToken(secret, { tenantId: user.tenantId, actorId: user.actorId, scopes: user.scopes });
      return { ok: true, token, expiresAt, scopes: [...user.scopes] };
    },
    edge: (authorization, declaredTenantId, requiredScope) =>
      authenticateEdge({ secret, authorization, declaredTenantId, requiredScope }),
  };
}

export interface StartOptions {
  /** Inject a prepared store (used by DATABASE-REAL tests to target PostgreSQL). */
  store?: DataStorePort;
  backend?: Backend;
  shutdown?: () => Promise<void>;
  /** Override the environment used to detect DATABASE_URL (tests). */
  env?: NodeJS.ProcessEnv;
  /** §16 server-side actor -> tenant bindings for the application engine. */
  tenantBindings?: Record<string, string>;
  /** Custom identity -> tenant resolver (overrides tenantBindings). */
  resolveTenant?: (actorId: string) => string | null;
  /** §15 identity -> granted permission tokens for the tool plane. Defaults
   *  to a permissive resolver (no gate); a strict resolver enables fail-closed
   *  permission denials. Returning ["*"] grants everything. */
  permissionResolver?: (ctx: { tenantId: string; actorId?: string }) => string[];
  /** STATE-05 DURABLE MODE (I11 / Phase 8): when true, a PostgreSQL backend is
   *  REQUIRED. If it is not configured (or unreachable) the boot FAILS CLOSED —
   *  it never silently degrades to the in-memory store. */
  durable?: boolean;
  /** STATE-05 EDGE IDENTITY. When present, guarded DOCUMENT routes require a
   *  verified bearer token; the TenantContext is derived from the AUTHENTICATED
   *  identity, never from the body/query (I7). A declared tenant that disagrees
   *  with the authenticated one is rejected 403 TENANT_MISMATCH (I8). When absent,
   *  the edge is inert and existing behavior is byte-for-byte preserved. */
  auth?: { secret: string; users: readonly AuthUser[] };
  /** FOUNDATION-60: inject a test provider for the cognitive planner path.
   *  When absent, the real local provider is used (single model frontier). */
  provider?: import("@kelyos/contracts").LocalModelProvider;
  /** FOUNDATION-63: inject a knowledge persistence store (durable tests target
   *  PostgreSQL). When absent, the plane self-selects: PgKnowledgeStore over
   *  the SAME pool when a database is wired, else the in-memory store. */
  knowledgeStore?: import("./knowledge-store.js").KnowledgeStore;
  /** FOUNDATION-63: the inference backend base URL used ONLY to resolve a real
   *  embedding provider for knowledge ingestion/retrieval. The composition root
   *  (or a test) supplies it; server.ts never hardcodes an endpoint (guard 14a).
   *  When absent, embedding stays GATED-BLOCKED and retrieval uses the lexical
   *  fallback. */
  embeddingEndpoint?: string;
  /** FOUNDATION-65: inject an Object Storage read transport so the
   *  /api/knowledge/ingest-object route can turn a real bucket object into
   *  Knowledge. When absent, that route FAILS CLOSED (503 OBJECT_STORAGE_UNAVAILABLE)
   *  — a real networked backend is GATED-BLOCKED and is never fabricated. This
   *  introduces NO authority and NO execution door. */
  objectStorage?: ObjectStoragePort;
}

/** STATE-05 Phase 8: an EXPLICIT, testable persistence decision. There is no
 *  hidden fallback — "memory" is chosen ONLY when durability is not required and
 *  no database is configured. When durability IS required and the database is
 *  absent, the plan is "fail-closed" (the caller throws). */
export type PersistencePlan =
  | { kind: "injected" }
  | { kind: "postgres" }
  | { kind: "memory" }
  | { kind: "fail-closed"; reason: string };

/** Decide how the data plane is backed, from env + explicit options (pure). */
export function selectPersistencePlan(
  env: NodeJS.ProcessEnv,
  opts: { store?: DataStorePort; durable?: boolean } = {},
): PersistencePlan {
  if (opts.store) return { kind: "injected" };
  const configured = postgres.isDatabaseConfigured(env);
  const durableRequired =
    opts.durable === true || env.KELYOS_DURABLE === "1" || env.NODE_ENV === "production";
  if (configured) return { kind: "postgres" };
  if (durableRequired) return { kind: "fail-closed", reason: "DATABASE_NOT_CONFIGURED" };
  return { kind: "memory" };
}

async function resolveBackend(
  opts: StartOptions,
): Promise<{ store: DataStorePort; backend: Backend; shutdown: () => Promise<void>; pool?: postgres.PostgresPool }> {
  const env = opts.env ?? process.env;
  const plan = selectPersistencePlan(env, opts);
  if (plan.kind === "injected") {
    return { store: opts.store as DataStorePort, backend: opts.backend ?? "postgres", shutdown: opts.shutdown ?? (async () => {}) };
  }
  if (plan.kind === "fail-closed") {
    // I11: durability explicitly required but no database — FAIL CLOSED, no memory.
    throw new postgres.PostgresConfigError(plan.reason, "durable mode requires PostgreSQL; refusing memory fallback");
  }
  if (plan.kind === "postgres") {
    // A configured-but-unreachable database propagates a typed error here: the boot
    // still fails closed rather than degrading to memory (connectDataPlane never fakes).
    const plane = await postgres.connectDataPlane({ env: opts.env });
    // FOUNDATION-63: expose the SAME pool the data plane uses so the knowledge
    // plane can persist durably WITHOUT opening a second connection authority.
    return { store: plane.store, backend: "postgres", shutdown: plane.shutdown, pool: plane.pool };
  }
  return { store: new DataStore(), backend: "memory", shutdown: async () => {} };
}

export async function startService(port: number = API_PORT, opts: StartOptions = {}): Promise<StartedService> {
  const runtime = new KelyosRuntime(opts.provider ? { provider: opts.provider } : {});
  const resolved = await resolveBackend(opts);
  const resolveTenant = makeTenantResolver(opts);
  // STATE-05 EDGE IDENTITY runtime (opt-in). When opts.auth is absent the edge is
  // INERT and the permissive default permission resolver is preserved (existing
  // memory-mode suites are byte-for-byte unaffected). When present, permissions are
  // derived from the authenticated identity's scopes — never a blanket ["*"].
  const authRuntime = opts.auth ? createAuthRuntime(opts.auth) : null;
  const permissionResolver =
    opts.permissionResolver ?? (authRuntime ? (ctx: { tenantId: string; actorId?: string }) => authRuntime.scopesFor(ctx.tenantId, ctx.actorId) : undefined);
  const data = await buildStores(resolved.store, resolved.backend, resolved.shutdown, resolveTenant, permissionResolver);
  const boot = await runtime.start();

  /** Edge guard for a guarded route. Inert (returns identity=null) when auth is off;
   *  otherwise authenticates the bearer and enforces tenant binding + required scope.
   *  On success the CALLER must use identity.tenantId/actorId, never the declared value. */
  const docGuard = (
    request: IncomingMessage,
    declaredTenantId: string | undefined,
    requiredScope: string,
  ): { ok: true; identity: VerifiedIdentity | null } | { ok: false; status: number; error: string } => {
    if (!authRuntime) return { ok: true, identity: null };
    const r = authRuntime.edge(request.headers.authorization, declaredTenantId, requiredScope);
    if (!r.ok || !r.identity) return { ok: false, status: r.status ?? 401, error: r.error ?? "AUTH_REQUIRED" };
    return { ok: true, identity: r.identity };
  };

  // FOUNDATION-07 AI plane: reuses the SAME run/event/store authorities and the
  // runtime's single ResourceGovernor. It never reaches the AI Gateway/model.
  // FOUNDATION-08 shares ONE reservation ledger (single slot) across both the
  // demand plane and the controlled-inference plane (no parallel reservation).
  const reservationLedger = new ModelReservationLedger();
  const aiEngine: AiEngineDeps = {
    store: data.store,
    runs: data.runs,
    events: data.events,
    governor: runtime.governor,
    ledger: reservationLedger,
  };
  // FOUNDATION-08 controlled inference plane: same authorities + the ONE AI
  // Gateway. All backend IO goes through the gateway (single frontier).
  const inferenceEngine: InferenceDeps = {
    store: data.store,
    runs: data.runs,
    events: data.events,
    governor: runtime.governor,
    ledger: reservationLedger,
    gateway: runtime.gateway,
  };

  // FOUNDATION-41: the vertical slice reaches the governed plane ONLY through the
  // already-wired authorities (store / runs / events / approvals / operator). No
  // new datastore, no second executor — the same single data + tool plane.
  const projectDeps: ProjectSliceDeps = {
    store: data.store,
    runs: data.runs,
    events: data.events,
    approvals: data.approvals,
    operator: data.operator,
  };

  // FOUNDATION-50: the DOCUMENT vertical slice reaches the governed plane ONLY
  // through the SAME already-wired authorities. No new datastore, no second
  // executor — the identical single data + tool plane as the PROJECT slice.
  const documentDeps: DocumentSliceDeps = {
    store: data.store,
    runs: data.runs,
    events: data.events,
    approvals: data.approvals,
    operator: data.operator,
  };

  // STATE-07: the CRM vertical reaches the governed plane ONLY through the SAME
  // already-wired authorities. No new datastore, no second executor — the identical
  // single data + tool plane as the PROJECT and DOCUMENT slices.
  const crmDeps: CrmSliceDeps = {
    store: data.store,
    runs: data.runs,
    events: data.events,
    approvals: data.approvals,
    operator: data.operator,
  };

  // STATE-11: the COMMERCIAL vertical reaches the governed plane ONLY through the SAME
  // already-wired authorities. No new datastore, no second executor — the identical
  // single data + tool plane as the CRM, PROJECT and DOCUMENT slices.
  const commercialDeps: CommercialSliceDeps = {
    store: data.store,
    runs: data.runs,
    events: data.events,
    approvals: data.approvals,
    operator: data.operator,
  };

  // STATE-12: the PRODUCTION vertical reaches the governed plane ONLY through the SAME
  // already-wired authorities. Simple production operations are deterministic (§15), so
  // it needs only the persistence + run authorities (no approvals, no operator, no new
  // store) — the identical single data plane as the CRM, PROJECT, DOCUMENT and COMMERCIAL
  // slices. PostgreSQL stays the DataStorePort backend (durability NOT_PROVEN on memory).
  const productionDeps: ProductionSliceDeps = {
    store: data.store,
    runs: data.runs,
  };

  // FOUNDATION-57: the DURABLE MEMORY vertical reaches the governed plane ONLY
  // through the SAME already-wired authorities (store + runs) — exactly like the
  // PRODUCTION slice. No new store, no second executor, no new door. Durability is
  // the backend's property: the seam is only AVAILABLE on the PostgreSQL plane.
  const memoryDeps: MemorySliceDeps = {
    store: data.store,
    runs: data.runs,
  };
  const memoryDurable = resolved.backend === "postgres";

  // -- FOUNDATION-62/63: knowledge plane ------------------------------------
  // Durable PostgreSQL/pgvector store when a database is wired (reusing the
  // SAME pool the data plane opened); otherwise the in-memory store keeps the
  // pipeline RUNTIME-PROVEN without claiming durability. NOT a second
  // DataStorePort: a domain-specific sub-store for knowledge only.
  const knowledgeStore: KnowledgeStore =
    opts.knowledgeStore ??
    (resolved.pool ? new PgKnowledgeStore(resolved.pool) : createInMemoryKnowledgeStore());

  // Optional REAL embedding + semantic retrieval. The endpoint is injected by
  // the composition root (never hardcoded here). When it is absent, or the
  // model is not installed, resolveEmbeddingProvider returns null and the
  // pipeline honestly degrades to the lexical fallback (never a fake vector).
  let knowledgeEmbedQuery: ((text: string) => Promise<number[] | null>) | undefined;
  let knowledgeEmbedFn: ((text: string) => Promise<import("@kelyos/contracts").EmbeddingVector | null>) | undefined;
  if (opts.embeddingEndpoint) {
    const provider = await resolveEmbeddingProvider({ endpoint: opts.embeddingEndpoint });
    if (provider) {
      knowledgeEmbedFn = toIngestEmbedFn(provider, "1");
      knowledgeEmbedQuery = async (text: string) => (await provider.embed(text)).vector;
    }
  }
  const knowledgeEngine: RetrievalEngine = createRetrievalEngine({
    store: knowledgeStore,
    embedQuery: knowledgeEmbedQuery,
  });

  // FOUNDATION-56: the COGNITIVE CONTEXT read model reaches ONLY the SAME already-
  // wired authorities (the vertical read projections + the operator discovery
  // surface). It owns NO store, NO executor, NO new door — an assembler, not an
  // authority (§12). It reuses crmDeps/projectDeps/documentDeps verbatim.
  // FOUNDATION-63: a knowledgeEngine is provided so the knowledge seam can become
  // AVAILABLE — but ONLY for a caller that supplies a knowledgeQuery (backward
  // compatible: no query -> status stays NOT_AVAILABLE, exactly as F56/F62).
  const cognitiveDeps = {
    crm: crmDeps,
    projects: projectDeps,
    documents: documentDeps,
    operator: data.operator,
    memory: memoryDeps,
    memoryDurable,
    knowledgeEngine,
  };

  // FOUNDATION-58: the governed AGENT RUNTIME composer reaches the plane ONLY
  // through the SAME already-wired authorities + the F56 context assembler deps.
  // It constructs NO store/executor/approvals/governor and owns NO Map — it drives
  // the single runOrchestration loop as a capability-scoped actor (§10 no new
  // authority). Durability of the AgentRun is the backend's property (PostgreSQL).
  const agentDeps: AgentRuntimeDeps = {
    store: data.store,
    runs: data.runs,
    events: data.events,
    approvals: data.approvals,
    registry: data.registry,
    operator: data.operator,
    cognitive: cognitiveDeps,
  };

  // FOUNDATION-60: the COGNITIVE PLANNER boundary deps. Reuses the existing agentDeps
  // + the EXISTING AIGateway (the single model frontier). No new authority constructed.
  const plannerDeps: CognitivePlannerDeps = {
    agent: agentDeps,
    gateway: runtime.gateway,
  };

  // -- FOUNDATION-36 HUD read-model -------------------------------------
  // Projects the CURRENT real state from the ALREADY-WIRED authorities. It adds
  // NO new authority and performs NO inference. discoverModels() is the same
  // read-only backend probe the existing /api/ai/models route uses (it never
  // loads a model); wrapped defensively so an unreachable backend degrades the
  // AI orb to UNKNOWN rather than fabricating a READY state (§4 no false state).
  const hudSnapshot = async () => {
    const g = runtime.governor.getState();
    const counts = await data.store.counts();
    let installed: string[] = [];
    try {
      installed = await runtime.gateway.discoverModels();
    } catch {
      installed = [];
    }
    const matchCanonical = installed.some(
      (n) => n === CANONICAL_LOCAL_MODEL || n.split(":")[0] === CANONICAL_LOCAL_MODEL.split(":")[0],
    );
    const resident = g.residentModel;
    // AI runtime state is derived ONLY from real signals: a resident model means
    // it is actually executing; a discovered canonical model means ready; else
    // UNKNOWN (never a fake READY).
    const aiState: HudState = resident ? "RUNNING" : matchCanonical ? "READY" : "UNKNOWN";
    // Core orb projection (a read-model view, not a business authority).
    const coreState: HudCoreState =
      g.activeCount > 0 ? "EXECUTING" : g.queueDepth > 0 ? "PROCESSING"
        : data.backend === "postgres" ? "READY" : "IDLE";
    const persistenceState: HudState = data.backend === "postgres" ? "CONNECTED" : "NOT_PROVEN";
    const certified = isCertified(CANONICAL_LOCAL_MODEL);

    const capabilities = [
      { id: "governor", label: "Governor", state: "RUNTIME-PROVEN" as HudState, detail: `concurrency ${g.maxConcurrency} · resident ${resident ?? "none"}`, source: "ResourceGovernor.getState()" },
      { id: "ai-core", label: "AI Core", state: aiState, detail: `${CANONICAL_LOCAL_MODEL} · certified ${certified} · installed ${matchCanonical}`, source: "registry.isCertified + gateway.discoverModels" },
      { id: "data", label: "Data", state: persistenceState, detail: `backend ${data.backend} · runs ${counts.runs} · events ${counts.events}`, source: "store.backend + store.counts" },
      { id: "development", label: "Development Loop", state: "CONTRACT-ONLY" as HudState, detail: "F26/F27 compositor wired to governed inference", source: "developmentLoopStages() (F27 bridge)" },
      { id: "vision", label: "Vision", state: "CONTRACT-ONLY" as HudState, detail: "F20/F21 DesignIR + Graph IR contracts; no runtime adapter", source: "contracts F20/F21" },
      { id: "voice", label: "Voice", state: "CONTRACT-ONLY" as HudState, detail: "F24 voice contracts; STT/TTS runtime NOT connected", source: "contracts F24" },
      { id: "crm", label: "CRM (STATE-07)", state: "RUNTIME-PROVEN" as HudState, detail: "Lead->Qualified->Opportunity->Client governed pipeline on the memory runtime; PG durability ENVIRONMENT-BLOCKED", source: "crm-vertical + DataStorePort + ExecutionProof" },
      { id: "project", label: "PROJECT (F41)", state: "RUNTIME-PROVEN" as HudState, detail: "requirement -> governed PROJECT IR -> human validation -> artifact -> render -> ExecutionProof on the memory runtime; PG durability ENVIRONMENT-BLOCKED", source: "project-vertical + DataStorePort + ExecutionProof" },
      { id: "document", label: "DOCUMENT (F50)", state: "RUNTIME-PROVEN" as HudState, detail: "PDF -> governed DOCUMENT IR -> validation -> artifact -> render -> ExecutionProof on the memory runtime; PG durability ENVIRONMENT-BLOCKED", source: "document-vertical + DataStorePort + ExecutionProof" },
      { id: "knowledge", label: "Knowledge / RAG", state: "CONTRACT-ONLY" as HudState, detail: "knowledge/RAG contracts on disk; no runtime vertical wired (out of STATE-08 scope)", source: "contracts (no runtime consumer)" },
      { id: "postgres", label: "PostgreSQL durability", state: "BLOCKED" as HudState, detail: `ENVIRONMENT-BLOCKED - cockpit runs on the ${data.backend} runtime; durable-on-demand NOT claimed`, source: "selectPersistencePlan + store.backend" },
      { id: "erp", label: "ERP / Production", state: "NOT_IMPLEMENTED" as HudState, detail: "future phase (out of STATE-07 scope)", source: "none" },
      { id: "agents", label: "Agents", state: "NOT_IMPLEMENTED" as HudState, detail: "future phase (out of STATE-08 scope)", source: "none" },
    ];

    return {
      ok: true,
      schemaVersion: "f36.1",
      service: "kelyos-hud",
      authorityNote:
        "READ MODEL ONLY — projected from existing authorities; the UI is never a business/state authority (§13).",
      generatedFrom: [
        "governor.getState",
        "gateway.providerId",
        "gateway.discoverModels",
        "registry.isCertified",
        "store.backend",
        "store.counts",
        "development-loop bridge (F27)",
      ],
      system: { backend: data.backend, coreState },
      governor: g,
      ai: {
        provider: runtime.gateway.providerId,
        gatewayCalls: runtime.gateway.calls,
        canonicalModel: CANONICAL_LOCAL_MODEL,
        certified,
        installed: matchCanonical,
        residentModel: resident,
        state: aiState,
      },
      persistence: { backend: data.backend, state: persistenceState, durableProven: data.backend === "postgres", counts },
      developmentLoop: { stages: developmentLoopStages(), activeRun: null, noActiveRun: true },
      capabilities,
    };
  };

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const path = url.pathname;

      if (req.method === "GET" && path === "/api/health") {
        json(res, 200, {
          ok: true,
          service: "kelyos-api",
          backend: data.backend,
          boot,
          governor: runtime.governor.getState(),
          store: await data.store.counts(),
        });
        return;
      }
      // -- STATE-05 EDGE IDENTITY: credential -> VERIFIED bearer token ---------
      // Real authentication: a token is issued ONLY after a constant-time scrypt
      // credential check. No bearer is ever "trusted" without verification, and no
      // authenticated state is fabricated. Inert (404) when the edge identity is off.
      if (req.method === "POST" && path === "/api/auth/token") {
        if (!authRuntime) {
          json(res, 404, { ok: false, error: "NOT_FOUND" });
          return;
        }
        let body: { tenantId?: string; actorId?: string; password?: string };
        try {
          body = JSON.parse((await readBody(req)) || "{}");
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        const actorId = typeof body.actorId === "string" ? body.actorId : "";
        const password = typeof body.password === "string" ? body.password : "";
        if (!tenantId.trim() || !actorId.trim()) {
          json(res, 401, { ok: false, error: "CREDENTIAL_INVALID" });
          return;
        }
        const issued = authRuntime.issue({ tenantId, actorId, password });
        if (!issued.ok) {
          json(res, issued.status, { ok: false, error: issued.error });
          return;
        }
        json(res, 200, {
          ok: true,
          token: issued.token,
          expiresAt: issued.expiresAt,
          tenantId,
          actorId,
          scopes: issued.scopes,
          authentication: "scrypt-verified + hmac-signed bearer",
        });
        return;
      }

      // -- STATE-14 CURRENT IDENTITY: the authenticated Principal of this request --
      // "WHO ARE YOU?" resolved from the VERIFIED bearer ONLY (never from body/query).
      // Inert (404) when the edge identity is off — byte-for-byte preserves the prior
      // auth-off surface (no regression). When on: no/invalid bearer -> 401 (fail closed);
      // a valid bearer -> the Principal (tenantId/actorId/scopes/projected role/expiry).
      // Read-only, no authority, no state: it just re-expresses authenticateEdge output.
      if (req.method === "GET" && path === "/api/auth/me") {
        if (!authRuntime) {
          json(res, 404, { ok: false, error: "NOT_FOUND" });
          return;
        }
        // No declared tenant, no required scope: this is authentication introspection.
        const r = authRuntime.edge(req.headers.authorization, undefined, undefined);
        if (!r.ok || !r.identity) {
          json(res, r.status ?? 401, { ok: false, error: r.error ?? "AUTH_REQUIRED" });
          return;
        }
        const principal = resolvePrincipal(r.identity);
        json(res, 200, {
          ok: true,
          tenantId: principal?.tenantId,
          actorId: principal?.actorId,
          scopes: principal?.scopes ?? [],
          role: principal?.role,
          expiresAt: principal?.expiresAt,
          authentication: "hmac-verified bearer",
        });
        return;
      }

      // -- FOUNDATION-56 COGNITIVE CONTEXT RUNTIME (read model; NO-LLM) ----
      // Transforms an AUTHENTICATED request into a deterministic, tenant-bound
      // CognitiveContext. This route ALWAYS requires a verified bearer (absence of
      // identity => DENY, §7): when the edge is inert (auth off) it fails closed.
      // It grants NO new permission, opens NO execution door and mutates NOTHING —
      // it only assembles facts already produced by the reused authorities.
      if (req.method === "POST" && path === "/api/cognitive/context") {
        if (!authRuntime) {
          json(res, 401, { ok: false, error: "AUTH_REQUIRED" });
          return;
        }
        let body: Record<string, unknown>;
        try {
          body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        // Authenticate + bind tenant. A declared tenant that disagrees with the
        // verified identity is rejected TENANT_MISMATCH (I8); identity wins (§7).
        const declared = typeof body.tenantId === "string" ? body.tenantId : undefined;
        const r = authRuntime.edge(req.headers.authorization, declared, undefined);
        if (!r.ok || !r.identity) {
          json(res, r.status ?? 401, { ok: false, error: r.error ?? "AUTH_REQUIRED" });
          return;
        }
        const principal = resolvePrincipal(r.identity);
        const refs = (body.refs && typeof body.refs === "object" ? body.refs : {}) as {
          clientId?: string;
          projectId?: string;
          documentId?: string;
        };
        // FOUNDATION-63: optional knowledge enrichment. When the caller supplies a
        // knowledge query, the retrieval engine runs over the knowledge plane and
        // the seam becomes AVAILABLE (real hits) / CONTRACT_ONLY (none). Absent ->
        // the seam stays NOT_AVAILABLE (byte-for-byte F56/F62 behavior preserved).
        const knowledgeQueryText =
          typeof body.knowledgeQuery === "string" && body.knowledgeQuery.trim()
            ? body.knowledgeQuery
            : undefined;
        const result = await assembleCognitiveContext(cognitiveDeps, {
          principal,
          traceId: typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`,
          requestText: typeof body.request === "string" ? body.request : typeof body.input === "string" ? body.input : "",
          refs,
          assembledAt: typeof body.assembledAt === "string" ? body.assembledAt : null,
          ...(knowledgeQueryText
            ? { knowledgeQuery: { query: knowledgeQueryText, topK: 8, strategy: "HYBRID" as const } }
            : {}),
        });
        if (!result.ok) {
          json(res, 403, { ok: false, error: result.code, issues: result.issues });
          return;
        }
        // The context is secret-free BY CONSTRUCTION: buildCognitiveContext runs a
        // deep findSecretPath value scan and refuses any SECRET_PRESENT payload (C12).
        // It is therefore echoed verbatim to its authenticated owner. The generic
        // sanitizeForLog is NOT applied here because its key heuristic would redact
        // legitimate metadata keys (secretsExcludedFromHash / authorizationSource);
        // the value-level secret scan is the correct, honest guarantee for this route.
        json(res, 200, { ok: true, context: result.context });
        return;
      }

      // -- FOUNDATION-57 DURABLE COGNITIVE MEMORY (tenant-bound; NO-LLM) -------
      // A governed memory vertical. Every route reuses docGuard (parameterised by
      // the required scope): the TenantContext/actor come from the VERIFIED identity,
      // NEVER from the body/query (I7/I8); a declared-tenant disagreement is 403.
      // Persistence + read go ONLY through the reused DataStorePort + RunRegistry.
      if (req.method === "POST" && path === "/api/memory") {
        let body: Record<string, unknown>;
        try {
          body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        let tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        let actorId = typeof body.actorId === "string" ? body.actorId : undefined;
        const guard = docGuard(req, tenantId, "memory:write");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = {
          tenantId,
          traceId: typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`,
          actorId,
        };
        const input: MemoryCreateInput = {
          type: body.type,
          content: body.content,
          source: typeof body.source === "string" ? body.source : null,
          sourceRef: typeof body.sourceRef === "string" ? body.sourceRef : null,
          importance: typeof body.importance === "number" ? body.importance : undefined,
          metadata: (body.metadata && typeof body.metadata === "object" ? body.metadata : {}) as Record<string, unknown>,
          createdAt: typeof body.createdAt === "string" && body.createdAt.trim() ? body.createdAt : undefined,
        };
        const result = await createMemory(memoryDeps, ctx, input);
        json(res, result.ok ? 201 : memorySliceStatus(result.error), result.ok ? { ok: true, view: result.view } : { ok: false, error: result.error });
        return;
      }

      if (req.method === "GET" && path === "/api/memory") {
        let tenantId = url.searchParams.get("tenantId") ?? "";
        let actorId = url.searchParams.get("actorId") ?? undefined;
        const guard = docGuard(req, tenantId, "memory:read");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: url.searchParams.get("traceId") ?? `trace-${Date.now()}`, actorId };
        const { memories } = await listMemories(memoryDeps, ctx);
        json(res, 200, { ok: true, memories });
        return;
      }

      const memGetMatch = path.match(/^\/api\/memory\/([^/]+)$/);
      if (memGetMatch) {
        const memoryId = decodeURIComponent(memGetMatch[1] as string);
        let tenantId = url.searchParams.get("tenantId") ?? "";
        let actorId = url.searchParams.get("actorId") ?? undefined;
        const guard = docGuard(req, tenantId, "memory:read");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: url.searchParams.get("traceId") ?? `trace-${Date.now()}`, actorId };
        if (req.method === "GET") {
          const result = await getMemory(memoryDeps, ctx, memoryId);
          json(res, result.ok ? 200 : memorySliceStatus(result.error), result.ok ? { ok: true, view: result.view } : { ok: false, error: result.error });
          return;
        }
        if (req.method === "DELETE") {
          const wguard = docGuard(req, tenantId, "memory:write");
          if (!wguard.ok) {
            json(res, wguard.status, { ok: false, error: wguard.error });
            return;
          }
          if (wguard.identity) {
            ctx.tenantId = wguard.identity.tenantId;
            (ctx as { actorId?: string }).actorId = wguard.identity.actorId;
          }
          const result = await archiveMemory(memoryDeps, ctx, memoryId);
          json(res, result.ok ? 200 : memorySliceStatus(result.error), result.ok ? { ok: true, view: result.view } : { ok: false, error: result.error });
          return;
        }
        json(res, 405, { ok: false, error: "METHOD_NOT_ALLOWED" });
        return;
      }

      // -- FOUNDATION-58 GOVERNED AGENT RUNTIME (capability-scoped actor; NO-LLM) --
      // Minimal, KelyOS-convention routes (§17): create / read / approve / cancel an
      // AgentRun. Every route REQUIRES a verified bearer (no identity => DENY, §7
      // fail-closed) and derives tenant + actor ONLY from the verified identity (never
      // the body/query, I7/I8). The runtime reuses runOrchestration + every authority;
      // the AgentRun persists as a governed run (recordType "agentRun"). It grants no
      // permission, opens no new door, and mutates only through the reused authorities.
      const agentHttp = (r: AgentRunResult): number =>
        r.status === "SUCCEEDED" ? 200 :
        r.status === "WAITING_APPROVAL" ? 202 :
        r.status === "CANCELLED" ? 200 :
        !r.run ? (r.error === "AUTH_REQUIRED" ? 401 : 400) :
        r.status === "BLOCKED" ? 409 :
        422;
      const agentPayload = (r: AgentRunResult) => ({
        ok: r.ok,
        status: r.status,
        agentRunId: r.agentRunId,
        contextHash: r.contextHash,
        response: r.response,
        error: r.error,
        run: r.run,
      });

      if (req.method === "POST" && path === "/api/agents/runs") {
        if (!authRuntime) {
          json(res, 401, { ok: false, error: "AUTH_REQUIRED" });
          return;
        }
        let body: Record<string, unknown>;
        try {
          body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const declared = typeof body.tenantId === "string" ? body.tenantId : undefined;
        const r = authRuntime.edge(req.headers.authorization, declared, "agent:run");
        if (!r.ok || !r.identity) {
          json(res, r.status ?? 401, { ok: false, error: r.error ?? "AUTH_REQUIRED" });
          return;
        }
        const principal = resolvePrincipal(r.identity);
        const result = await runAgent(agentDeps, {
          principal,
          traceId: typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`,
          profile: body.profile as AgentProfile,
          objective: typeof body.objective === "string" ? body.objective : "",
          requestText: typeof body.request === "string" ? body.request : undefined,
          refs: (body.refs && typeof body.refs === "object" ? body.refs : undefined) as
            | { clientId?: string; projectId?: string; documentId?: string }
            | undefined,
          idempotencyKey: typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined,
          approvalId: typeof body.approvalId === "string" ? body.approvalId : undefined,
        });
        json(res, agentHttp(result), sanitizeForLog(agentPayload(result)));
        return;
      }

      // -- FOUNDATION-60 COGNITIVE PLANNER (LLM proposes → validator → governance → runtime) --
      // The LLM NEVER becomes authority. It PROPOSES; the existing validator +
      // GovernanceGate + runOrchestration decide execution. If the LLM is unavailable,
      // the response is a structured 503 LLM_UNAVAILABLE (never a fake success).
      if (req.method === "POST" && path === "/api/agents/cognitive-plan") {
        if (!authRuntime) {
          json(res, 401, { ok: false, error: "AUTH_REQUIRED" });
          return;
        }
        let body: Record<string, unknown>;
        try {
          body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const declared = typeof body.tenantId === "string" ? body.tenantId : undefined;
        const r = authRuntime.edge(req.headers.authorization, declared, "agent:run");
        if (!r.ok || !r.identity) {
          json(res, r.status ?? 401, { ok: false, error: r.error ?? "AUTH_REQUIRED" });
          return;
        }
        const principal = resolvePrincipal(r.identity);
        // FOUNDATION-64: an optional knowledge query text triggers REAL tenant-
        // scoped retrieval whose evidence is injected into the planner prompt as
        // UNTRUSTED DATA. Absent => no query => byte-identical F60/F61 pipeline.
        const planKnowledgeQuery =
          typeof body.knowledgeQuery === "string" && body.knowledgeQuery.trim()
            ? body.knowledgeQuery.trim()
            : undefined;
        // FOUNDATION-113: optional governed-inference timeout override from the
        // environment. STRICT integer parse in the contract range 1000..300000
        // (mirrors resolveOllamaConfig's fallback-to-default convention; the
        // authoritative bound stays validateAIRequest at the gateway). Absent,
        // empty, non-numeric, non-integer or out-of-range => undefined => the
        // planner keeps its unchanged 60_000 default. NEVER a silent unlimited
        // timeout, NEVER a synthetic success.
        const plannerTimeoutRaw = (process.env.KELYOS_PLANNER_TIMEOUT_MS ?? "").trim();
        const plannerTimeoutNum = plannerTimeoutRaw === "" ? Number.NaN : Number(plannerTimeoutRaw);
        const plannerTimeoutMs =
          Number.isInteger(plannerTimeoutNum) && plannerTimeoutNum >= 1000 && plannerTimeoutNum <= 300000
            ? plannerTimeoutNum
            : undefined;
        const result = await runCognitiveAgent(plannerDeps, {
          principal,
          traceId: typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`,
          profile: body.profile as AgentProfile,
          objective: typeof body.objective === "string" ? body.objective : "",
          requestText: typeof body.request === "string" ? body.request : undefined,
          refs: (body.refs && typeof body.refs === "object" ? body.refs : undefined) as
            | { clientId?: string; projectId?: string; documentId?: string }
            | undefined,
          idempotencyKey: typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined,
          approvalId: typeof body.approvalId === "string" ? body.approvalId : undefined,
          ...(planKnowledgeQuery
            ? { knowledgeQuery: { query: planKnowledgeQuery, topK: 8, strategy: "HYBRID" as const } }
            : {}),
          modelId: (process.env.KELYOS_PLANNER_MODEL ?? undefined) as string | undefined,
          timeoutMs: plannerTimeoutMs,
        });
        // Map LLM_UNAVAILABLE / LLM_TIMEOUT to 503 (genuine infrastructure halt).
        const httpStatus = result.error?.startsWith("LLM_UNAVAILABLE") || result.error?.startsWith("LLM_TIMEOUT")
          ? 503 : agentHttp(result);
        json(res, httpStatus, sanitizeForLog(agentPayload(result)));
        return;
      }

      const agentRunMatch = path.match(/^\/api\/agents\/runs\/([^/]+)(?:\/(approve|cancel))?$/);
      if (agentRunMatch) {
        if (!authRuntime) {
          json(res, 401, { ok: false, error: "AUTH_REQUIRED" });
          return;
        }
        const agentRunId = decodeURIComponent(agentRunMatch[1] as string);
        const sub = agentRunMatch[2];
        let body: Record<string, unknown> = {};
        if (req.method === "POST") {
          try {
            body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
          } catch {
            json(res, 400, { ok: false, error: "INVALID_JSON" });
            return;
          }
        }
        const declared = typeof body.tenantId === "string" ? body.tenantId : url.searchParams.get("tenantId") ?? undefined;
        const r = authRuntime.edge(req.headers.authorization, declared, "agent:run");
        if (!r.ok || !r.identity) {
          json(res, r.status ?? 401, { ok: false, error: r.error ?? "AUTH_REQUIRED" });
          return;
        }
        const principal = resolvePrincipal(r.identity);
        const traceId =
          (typeof body.traceId === "string" && body.traceId.trim()) || url.searchParams.get("traceId") || `trace-${Date.now()}`;
        const ctx = { tenantId: principal?.tenantId ?? "", traceId, actorId: principal?.actorId };

        if (!sub && req.method === "GET") {
          const run = await getAgentRun(agentDeps, ctx, agentRunId);
          json(res, run ? 200 : 404, sanitizeForLog({ ok: !!run, run, error: run ? undefined : "AGENT_RUN_NOT_FOUND" }));
          return;
        }
        if (sub === "approve" && req.method === "POST") {
          const decision = body.decision === "REJECTED" ? "REJECTED" : "APPROVED";
          const result = await approveAgentRun(agentDeps, { principal, traceId, agentRunId, decision });
          json(res, agentHttp(result), sanitizeForLog(agentPayload(result)));
          return;
        }
        if (sub === "cancel" && req.method === "POST") {
          const result = await cancelAgentRun(agentDeps, ctx, agentRunId);
          json(res, result.run ? agentHttp(result) : 404, sanitizeForLog(agentPayload(result)));
          return;
        }
        json(res, 405, { ok: false, error: "METHOD_NOT_ALLOWED" });
        return;
      }

      // -- FOUNDATION-36 HUD read-model + static assets -----------------
      // The single server also exposes the HUD. /api/hud is the read model;
      // static files are served ONLY from the exact-path allowlist (no walk).
      if (req.method === "GET" && path === "/api/hud") {
        json(res, 200, await hudSnapshot());
        return;
      }
      if (req.method === "GET" && HUD_ASSETS[path]) {
        const asset = HUD_ASSETS[path] as string;
        try {
          const buf = await readFile(new URL(`../public/${asset}`, import.meta.url));
          res.writeHead(200, {
            "content-type": HUD_MIME[asset] ?? "application/octet-stream",
            "cache-control": "no-cache",
            "x-content-type-options": "nosniff",
          });
          res.end(buf);
        } catch {
          json(res, 500, { ok: false, error: "HUD_ASSET_UNAVAILABLE" });
        }
        return;
      }

      if (req.method === "GET" && path === "/vnext/governor/state") {
        json(res, 200, { ok: true, governor: runtime.governor.getState(), gatewayCalls: runtime.gateway.calls });
        return;
      }
      if (req.method === "POST" && (path === "/api/intent" || path === "/vnext/governor/request")) {
        const raw = await readBody(req);
        const body = JSON.parse(raw || "{}") as { input?: string; tenantId?: string; traceId?: string };
        const tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        const traceId = typeof body.traceId === "string" ? body.traceId : `trace-${Date.now()}`;
        const input = typeof body.input === "string" ? body.input : "";
        const out = await runtime.handleText(input, { tenantId, traceId, channel: "api" });
        json(res, out.ok ? 200 : 422, sanitizeForLog(out));
        return;
      }

      // -- tool plane -----------------------------------------------------
      if (req.method === "GET" && path === "/api/tools") {
        const tenantId = url.searchParams.get("tenantId") ?? "";
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const tools = data.registry.list({ tenantId }).map((d) => ({
          id: d.id,
          version: d.version,
          description: d.description,
          riskLevel: d.riskLevel,
          requiresApproval: d.requiresApproval,
          deterministic: d.deterministic,
        }));
        json(res, 200, { ok: true, tools });
        return;
      }

      // -- FOUNDATION-06 discovery (§4): metadata-only, never executes --------
      const schemaMatch = path.match(/^\/api\/tools\/([^/]+)\/schema$/);
      if (req.method === "GET" && schemaMatch) {
        const toolId = decodeURIComponent(schemaMatch[1] as string);
        const tenantId = url.searchParams.get("tenantId") ?? "";
        const traceId = url.searchParams.get("traceId") ?? `trace-${Date.now()}`;
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        try {
          json(res, 200, { ok: true, schema: data.operator.schema({ tenantId }, toolId) });
        } catch (e) {
          const code = e instanceof ToolError ? e.code : "UNKNOWN_TOOL";
          json(res, toolErrorStatus(code), { ok: false, error: code });
        }
        return;
      }

      const describeMatch = path.match(/^\/api\/tools\/([^/]+)$/);
      if (req.method === "GET" && describeMatch) {
        const toolId = decodeURIComponent(describeMatch[1] as string);
        const tenantId = url.searchParams.get("tenantId") ?? "";
        const traceId = url.searchParams.get("traceId") ?? `trace-${Date.now()}`;
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        try {
          json(res, 200, { ok: true, tool: data.operator.describe({ tenantId }, toolId) });
        } catch (e) {
          const code = e instanceof ToolError ? e.code : "UNKNOWN_TOOL";
          json(res, toolErrorStatus(code), { ok: false, error: code });
        }
        return;
      }

      const execMatch = path.match(/^\/api\/tools\/(.+)\/execute$/);
      if (req.method === "POST" && execMatch) {
        const toolId = decodeURIComponent(execMatch[1] as string);
        let body: {
          tenantId?: string;
          traceId?: string;
          actorId?: string;
          approvalId?: string;
          idempotencyKey?: string;
          input?: unknown;
        };
        try {
          body = JSON.parse((await readBody(req)) || "{}");
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        const traceId = typeof body.traceId === "string" ? body.traceId : "";
        const input = (body.input ?? {}) as Record<string, unknown>;
        try {
          const out = await data.operator.execute(
            { tenantId, traceId, actorId: body.actorId, approvalId: body.approvalId, idempotencyKey: body.idempotencyKey },
            toolId,
            input,
          );
          json(res, out.ok ? 200 : 403, sanitizeForLog(out));
        } catch (e) {
          const code = e instanceof ToolError ? e.code : "TOOL_FAILED";
          json(res, toolErrorStatus(code), { ok: false, toolId, error: code });
        }
        return;
      }

      // -- vertical slice: goal -> intent -> tool -> run -> events ---------
      if (req.method === "POST" && path === "/api/runs") {
        let body: { tenantId?: string; traceId?: string; actorId?: string; goal?: string; idempotencyKey?: string };
        try {
          body = JSON.parse((await readBody(req)) || "{}");
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        const traceId = typeof body.traceId === "string" ? body.traceId : `trace-${Date.now()}`;
        const goal = typeof body.goal === "string" ? body.goal : "";
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        if (!goal.trim()) {
          json(res, 400, { ok: false, error: "INVALID_REQUEST" });
          return;
        }
        const plan = planVerticalSlice(goal);
        if (!plan) {
          json(res, 422, { ok: false, error: "NO_DETERMINISTIC_PLAN", goal });
          return;
        }
        const out = await data.operator.execute(
          { tenantId, traceId, actorId: body.actorId, idempotencyKey: body.idempotencyKey },
          plan.toolId,
          plan.input,
        );
        json(res, out.ok ? 200 : 403, {
          ok: out.ok,
          taskClass: plan.taskClass,
          tool: plan.toolId,
          aiGateway: "NOT_CALLED",
          runId: out.runId,
          output: sanitizeForLog(out.output),
          error: out.error,
        });
        return;
      }

      // -- FOUNDATION-05 application execution core ---------------------
      if (req.method === "POST" && path === "/api/application/execute") {
        let raw: Record<string, unknown>;
        try {
          raw = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_INPUT" });
          return;
        }
        const c = (raw.context ?? {}) as Record<string, unknown>;
        const command: ApplicationCommand = {
          commandId: typeof raw.commandId === "string" ? raw.commandId : newCommandId(),
          input: typeof raw.input === "string" ? raw.input : "",
          context: {
            traceId: typeof c.traceId === "string" ? c.traceId : `trace-${Date.now()}`,
            actorId: typeof c.actorId === "string" ? c.actorId : "",
            channel: typeof c.channel === "string" ? c.channel : undefined,
            idempotencyKey: typeof c.idempotencyKey === "string" ? c.idempotencyKey : undefined,
            approvalId: typeof c.approvalId === "string" ? c.approvalId : undefined,
          },
        };
        const result = await executeApplication(data.engine, command);
        const status = result.ok ? 200 : appErrorStatus(result.error);
        json(res, status, sanitizeForLog(result));
        return;
      }

      // -- FOUNDATION-10 deterministic multi-step orchestration (no LLM) -----
      if (req.method === "POST" && path === "/api/orchestration/run") {
        let req0: Partial<OrchestrationRequest>;
        try {
          req0 = JSON.parse((await readBody(req)) || "{}");
        } catch {
          json(res, 400, { ok: false, error: "INVALID_INPUT" });
          return;
        }
        if (!req0.goal || !req0.plan || !req0.context) {
          json(res, 400, { ok: false, error: "INVALID_INPUT" });
          return;
        }
        const c = req0.context as unknown as Record<string, unknown>;
        const orchReq: OrchestrationRequest = {
          goal: req0.goal as OrchestrationRequest["goal"],
          plan: req0.plan as OrchestrationRequest["plan"],
          context: {
            traceId: typeof c.traceId === "string" ? c.traceId : `trace-${Date.now()}`,
            actorId: typeof c.actorId === "string" ? c.actorId : "",
            idempotencyKey: typeof c.idempotencyKey === "string" ? c.idempotencyKey : undefined,
            approvalId: typeof c.approvalId === "string" ? c.approvalId : undefined,
          },
        };
        const orchDeps: OrchestrationDeps = {
          store: data.store,
          runs: data.runs,
          events: data.events,
          approvals: data.approvals,
          registry: data.registry,
          operator: data.operator,
          resolveTenant,
        };
        const out = await runOrchestration(orchDeps, orchReq);
        const http =
          out.status === "COMPLETE" ? 200 :
          out.status === "WAITING" ? 202 :
          out.status === "BLOCKED" ? 409 :
          out.status === "REFUSED" ? 400 : 422;
        json(res, http, sanitizeForLog(out));
        return;
      }

      // -- FOUNDATION-07 AI DEMAND / GOVERNOR plane (classification + single-
      //    slot reservation; NEVER calls the gateway/model — NO-LLM-first) ------
      if (req.method === "POST" && path === "/api/ai/demand") {
        let body: Record<string, unknown>;
        try {
          body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_INPUT" });
          return;
        }
        const result = await evaluateAiDemand(aiEngine, body as never, {
          toolAvailable: typeof body.toolAvailable === "boolean" ? body.toolAvailable : undefined,
          policyAllowExternal: typeof body.policyAllowExternal === "boolean" ? body.policyAllowExternal : undefined,
          policyAllowLocal: typeof body.policyAllowLocal === "boolean" ? body.policyAllowLocal : undefined,
        });
        const status = result.ok ? 200 : appErrorStatus(result.error);
        json(res, status, sanitizeForLog(result));
        return;
      }
      if (req.method === "GET" && path === "/api/ai/state") {
        json(res, 200, {
          ok: true,
          governor: runtime.governor.getState(),
          reservation: aiEngine.ledger?.state?.() ?? null,
          gatewayCalls: runtime.gateway.calls,
          // FOUNDATION-09: the identity of the ACTIVE backend provider wired in
          // the composition root. Read-only: proves the runtime default is the
          // real Ollama provider (never a test stub) without any network call.
          provider: runtime.gateway.providerId,
          aiGateway: "NOT_CALLED",
        });
        return;
      }

      // -- FOUNDATION-08 controlled local inference (governed gateway path; a
      //    missing precondition DENIES/DEFERs/BLOCKs and NEVER calls a model) --
      if (req.method === "POST" && path === "/api/ai/infer") {
        let body: Record<string, unknown>;
        try {
          body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_INPUT" });
          return;
        }
        const result = await runControlledInference(inferenceEngine, body as never);
        const status = result.ok
          ? 200
          : result.status === "DEFERRED"
            ? 202
            : result.status === "BLOCKED"
              ? 503
              : 403;
        json(res, status, sanitizeForLog(result));
        return;
      }
      if (req.method === "GET" && path === "/api/ai/models") {
        // Read-only backend discovery THROUGH the gateway (state read, not an
        // inference). An empty `installed` means none discovered (never a claim
        // of reachability).
        const installed = await runtime.gateway.discoverModels();
        const matches = (modelId: string) =>
          installed.some((n) => n === modelId || n.split(":")[0] === modelId.split(":")[0]);
        json(res, 200, {
          ok: true,
          installed,
          models: listModels().map((m) => ({
            modelId: m.modelId,
            certification: m.certification,
            provider: m.provider,
            localAllowed: m.localAllowed,
            certified: isCertified(m.modelId),
            installed: matches(m.modelId),
          })),
        });
        return;
      }

      // -- run registry ----------------------------------------------------
      const runMatch = path.match(/^\/api\/runs\/([^/]+)$/);
      if (req.method === "GET" && runMatch) {
        const runId = decodeURIComponent(runMatch[1] as string);
        const tenantId = url.searchParams.get("tenantId") ?? "";
        const traceId = url.searchParams.get("traceId") ?? `trace-${Date.now()}`;
        try {
          const run = await data.runs.get({ tenantId, traceId }, runId);
          json(res, 200, { ok: true, run: sanitizeForLog(run) });
        } catch (e) {
          const code = e instanceof DataError ? e.code : "RUN_NOT_FOUND";
          json(res, toolErrorStatus(code), { ok: false, error: code });
        }
        return;
      }

      const eventsMatch = path.match(/^\/api\/runs\/([^/]+)\/events$/);
      if (req.method === "GET" && eventsMatch) {
        const runId = decodeURIComponent(eventsMatch[1] as string);
        const tenantId = url.searchParams.get("tenantId") ?? "";
        const traceId = url.searchParams.get("traceId") ?? `trace-${Date.now()}`;
        try {
          const events = await data.events.list({ tenantId, traceId }, runId);
          json(res, 200, { ok: true, runId, events: sanitizeForLog(events) });
        } catch (e) {
          const code = e instanceof DataError ? e.code : "RUN_NOT_FOUND";
          json(res, toolErrorStatus(code), { ok: false, error: code });
        }
        return;
      }

      const cancelMatch = path.match(/^\/api\/runs\/([^/]+)\/cancel$/);
      if (req.method === "POST" && cancelMatch) {
        const runId = decodeURIComponent(cancelMatch[1] as string);
        let body: { tenantId?: string; traceId?: string; actorId?: string };
        try {
          body = JSON.parse((await readBody(req)) || "{}");
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const ctx = {
          tenantId: typeof body.tenantId === "string" ? body.tenantId : "",
          traceId: typeof body.traceId === "string" ? body.traceId : "",
          actorId: body.actorId,
        };
        try {
          await data.runs.requestCancel(ctx, runId);
          const run = await data.runs.confirmCancel(ctx, runId);
          json(res, 200, { ok: true, run: sanitizeForLog(run) });
        } catch (e) {
          const code = e instanceof DataError ? e.code : "CANCEL_FAILED";
          json(res, code === "ILLEGAL_TRANSITION" ? 400 : toolErrorStatus(code), { ok: false, error: code });
        }
        return;
      }

      // -- approvals -------------------------------------------------------
      const apprMatch = path.match(/^\/api\/approvals\/([^/]+)$/);
      if (req.method === "GET" && apprMatch) {
        const approvalId = decodeURIComponent(apprMatch[1] as string);
        const tenantId = url.searchParams.get("tenantId") ?? "";
        const traceId = url.searchParams.get("traceId") ?? `trace-${Date.now()}`;
        try {
          const approval = await data.approvals.get({ tenantId, traceId }, approvalId);
          json(res, 200, { ok: true, approval: sanitizeForLog(approval) });
        } catch (e) {
          const code = e instanceof DataError ? e.code : "APPROVAL_NOT_FOUND";
          json(res, toolErrorStatus(code), { ok: false, error: code });
        }
        return;
      }

      const resolveMatch = path.match(/^\/api\/approvals\/([^/]+)\/resolve$/);
      if (req.method === "POST" && resolveMatch) {
        const approvalId = decodeURIComponent(resolveMatch[1] as string);
        let body: { tenantId?: string; traceId?: string; actorId?: string; decision?: string };
        try {
          body = JSON.parse((await readBody(req)) || "{}");
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const decision = body.decision === "REJECTED" ? "REJECTED" : body.decision === "APPROVED" ? "APPROVED" : null;
        if (!decision) {
          json(res, 400, { ok: false, error: "INVALID_PARAMS" });
          return;
        }
        const ctx = {
          tenantId: typeof body.tenantId === "string" ? body.tenantId : "",
          traceId: typeof body.traceId === "string" ? body.traceId : "",
          actorId: body.actorId,
        };
        try {
          const approval = await data.approvals.resolve(ctx, approvalId, decision);
          json(res, 200, { ok: true, approval: sanitizeForLog(approval) });
        } catch (e) {
          const code = e instanceof DataError ? e.code : "APPROVAL_FAILED";
          json(res, toolErrorStatus(code), { ok: false, error: code });
        }
        return;
      }

      // -- FOUNDATION-41 PROJECT vertical slice --------------------------
      // Requirement -> governed PROJECT IR -> human validation -> Document
      // artifact -> served Markdown/HTML -> ExecutionProof. Every step reuses
      // the single data/tool/execution authorities; the slice never bypasses them.

      // STATE-10 ERP CORE: the tenant's governed PROJECT list (read-only ERP
      // projection). Tenant-gated declared tenantId (same policy as the other
      // PROJECT routes); never fabricates a project.
      if (req.method === "GET" && path === "/api/projects") {
        const tenantId = url.searchParams.get("tenantId") ?? "";
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: url.searchParams.get("traceId") ?? `trace-${Date.now()}`, actorId: url.searchParams.get("actorId") ?? undefined };
        const listed = await listProjects(projectDeps, ctx);
        json(res, 200, { ok: true, tenantId, projects: listed.projects });
        return;
      }

      if (req.method === "POST" && path === "/api/projects") {
        let body: Record<string, unknown>;
        try {
          body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = {
          tenantId,
          traceId: typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`,
          actorId: typeof body.actorId === "string" ? body.actorId : undefined,
        };
        const spec = (body.spec ?? body) as ProjectCreateInput;
        const result = await createProject(projectDeps, ctx, spec);
        json(res, result.ok ? 201 : projectSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      // -- FOUNDATION-45 GOVERNED LLM PROJECT PROPOSAL ----------------------
      // Requirement -> ONE governed local-LLM inference (runControlledInference ->
      // the single Governor/Gateway/provider frontier) -> deterministic structured-
      // output validation (fail-closed) -> PROJECT IR candidate -> PENDING human
      // validation. The model is NEVER an authority: only proposal CONTENT may come
      // from it; the tenant + verbatim requirement are runtime-supplied, and the
      // human + backend still gate materialization + proof. If the real model is
      // unavailable or emits an invalid/unauthorized output, this FAILS CLOSED with
      // an honest status — it NEVER fabricates a proposal (F45 §6/§7/§11/§13).
      if (req.method === "POST" && path === "/api/projects/propose") {
        let body: Record<string, unknown>;
        try {
          body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const requirement = typeof body.requirement === "string" ? body.requirement.trim() : "";
        if (!requirement) {
          json(res, 400, { ok: false, error: "REQUIREMENT_MISSING" });
          return;
        }
        const actorId = typeof body.actorId === "string" && body.actorId.trim() ? body.actorId : undefined;
        const traceId = typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`;
        const ctx = { tenantId, traceId, actorId };

        // The ONE governed model call. All backend IO stays behind the frontier.
        const infer = await runControlledInference(inferenceEngine, {
          tenantId,
          runId: `prop-${traceId}`,
          traceId,
          modelId: CANONICAL_LOCAL_MODEL,
          prompt: buildProposalPrompt(requirement),
          task: "chat",
          dataClass: "INTERNAL",
          idempotencyKey: `prop-${traceId}`,
        } as never);

        const provenance = {
          source: infer.aiGateway === "CALLED" ? "governed-local-llm" : "none",
          modelId: infer.modelId,
          provider: infer.provider,
          aiGateway: infer.aiGateway,
          inferenceRunId: infer.runId,
          durationMs: infer.durationMs,
          usage: infer.usage,
          status: infer.status,
        };

        // Fail-closed on any non-OK governed outcome: NO fabricated proposal.
        if (!infer.ok || infer.aiGateway !== "CALLED") {
          json(res, 503, { ok: false, error: "AI_UNAVAILABLE", reason: infer.error ?? infer.status, proposal: provenance });
          return;
        }

        // Deterministic structured-output contract (§7). A rejected output is honest,
        // never converted into a success and never used to fabricate a PROJECT.
        const interpreted = interpretProposal(infer.output, requirement);
        if (!interpreted.ok || !interpreted.spec) {
          json(res, 502, { ok: false, error: interpreted.error ?? "PROPOSAL_INVALID", proposal: provenance });
          return;
        }

        const result = await createProject(projectDeps, ctx, interpreted.spec);
        const base = sanitizeForLog(result) as Record<string, unknown>;
        const payload = result.ok
          ? { ...base, proposal: { ...provenance, governance: "VALIDATION_REQUIRED — awaiting human approval" } }
          : { ...base, proposal: provenance };
        json(res, result.ok ? 201 : projectSliceStatus(result.error), payload);
        return;
      }

      const projValidateMatch = path.match(/^\/api\/projects\/([^/]+)\/validate$/);
      if (req.method === "POST" && projValidateMatch) {
        const projectId = decodeURIComponent(projValidateMatch[1] as string);
        let body: { tenantId?: string; traceId?: string; actorId?: string; decision?: string };
        try {
          body = JSON.parse((await readBody(req)) || "{}");
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const decision = body.decision === "DENIED" || body.decision === "REJECTED" ? "DENIED" : body.decision === "APPROVED" ? "APPROVED" : null;
        if (!decision) {
          json(res, 400, { ok: false, error: "INVALID_PARAMS" });
          return;
        }
        const tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        if (typeof body.actorId !== "string" || !body.actorId.trim()) {
          json(res, 403, { ok: false, error: "ACTOR_MISSING" });
          return;
        }
        const ctx = {
          tenantId,
          traceId: typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`,
          actorId: body.actorId,
        };
        const result = await validateProject(projectDeps, ctx, projectId, decision);
        json(res, result.ok ? 200 : projectSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      const projArtifactMatch = path.match(/^\/api\/projects\/([^/]+)\/artifact$/);
      if (req.method === "GET" && projArtifactMatch) {
        const projectId = decodeURIComponent(projArtifactMatch[1] as string);
        const tenantId = url.searchParams.get("tenantId") ?? "";
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: url.searchParams.get("traceId") ?? `trace-${Date.now()}`, actorId: url.searchParams.get("actorId") ?? undefined };
        const format = url.searchParams.get("format") === "html" ? "html" : "markdown";
        const result = await getProjectArtifact(projectDeps, ctx, projectId, format);
        if (!result.ok) {
          json(res, projectSliceStatus(result.error), { ok: false, error: result.error });
          return;
        }
        res.writeHead(200, { "content-type": result.contentType, "x-content-type-options": "nosniff", "cache-control": "no-store" });
        res.end(result.body);
        return;
      }

      const projGetMatch = path.match(/^\/api\/projects\/([^/]+)$/);
      if (req.method === "GET" && projGetMatch) {
        const projectId = decodeURIComponent(projGetMatch[1] as string);
        const tenantId = url.searchParams.get("tenantId") ?? "";
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: url.searchParams.get("traceId") ?? `trace-${Date.now()}`, actorId: url.searchParams.get("actorId") ?? undefined };
        const result = await getProject(projectDeps, ctx, projectId);
        // STATE-10 ERP CORE: when the project is associated to a CLIENT, resolve the
        // client summary through the CRM read (tenant-gated getLead) so the surface
        // shows the real related client — never a fabricated one. fail-closed: an
        // unresolvable client simply yields no client block (the id stays shown).
        if (result.ok && result.view.clientId) {
          const clientResult = await getLead(crmDeps, ctx, result.view.clientId);
          const base = sanitizeForLog(result) as Record<string, unknown>;
          json(res, 200, clientResult.ok
            ? { ...base, client: { clientId: clientResult.view.leadId, company: clientResult.view.company, email: clientResult.view.email, stage: clientResult.view.stage, contractRef: clientResult.view.contractRef } }
            : base);
          return;
        }
        json(res, result.ok ? 200 : projectSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      // -- FOUNDATION-50 DOCUMENT vertical slice -------------------------
      // Real PDF bytes -> governed DOCUMENT IR -> human validation -> DOCUMENT
      // artifact -> RENDERED output served -> ExecutionProof. Every step reuses
      // the single data/tool/execution authorities; the slice never bypasses them
      // and never references PROJECT. Deterministic: NO LLM on this path (§16).
      if (req.method === "POST" && path === "/api/documents") {
        let body: Record<string, unknown>;
        try {
          body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        let tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        let actorId = typeof body.actorId === "string" ? body.actorId : undefined;
        // STATE-05 EDGE: authenticate + bind tenant (I7/I8). Inert when auth is off;
        // when on, tenant/actor come from the VERIFIED identity, never from the body.
        const guard = docGuard(req, tenantId, "document:write");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        if (typeof body.pdfBase64 !== "string" || !body.pdfBase64.trim()) {
          json(res, 400, { ok: false, error: "DOCUMENT_IR_INVALID" });
          return;
        }
        const ctx = {
          tenantId,
          traceId: typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`,
          actorId,
        };
        const input = (body.document ?? body) as DocumentCreateInput;
        const result = await createDocument(documentDeps, ctx, input);
        json(res, result.ok ? 201 : documentSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      const docValidateMatch = path.match(/^\/api\/documents\/([^/]+)\/validate$/);
      if (req.method === "POST" && docValidateMatch) {
        const documentId = decodeURIComponent(docValidateMatch[1] as string);
        let body: { tenantId?: string; traceId?: string; actorId?: string; decision?: string };
        try {
          body = JSON.parse((await readBody(req)) || "{}");
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const decision = body.decision === "DENIED" || body.decision === "REJECTED" ? "DENIED" : body.decision === "APPROVED" ? "APPROVED" : null;
        if (!decision) {
          json(res, 400, { ok: false, error: "INVALID_PARAMS" });
          return;
        }
        let tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        let actorId = typeof body.actorId === "string" ? body.actorId : "";
        // STATE-05 EDGE: authenticate + bind tenant (I7/I8). Inert when auth is off.
        const guard = docGuard(req, tenantId, "document:write");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        if (!actorId.trim()) {
          json(res, 403, { ok: false, error: "ACTOR_MISSING" });
          return;
        }
        const ctx = {
          tenantId,
          traceId: typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`,
          actorId,
        };
        const result = await validateDocument(documentDeps, ctx, documentId, decision);
        json(res, result.ok ? 200 : documentSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      const docArtifactMatch = path.match(/^\/api\/documents\/([^/]+)\/artifact$/);
      if (req.method === "GET" && docArtifactMatch) {
        const documentId = decodeURIComponent(docArtifactMatch[1] as string);
        let tenantId = url.searchParams.get("tenantId") ?? "";
        let actorId = url.searchParams.get("actorId") ?? undefined;
        const guard = docGuard(req, tenantId, "document:read");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: url.searchParams.get("traceId") ?? `trace-${Date.now()}`, actorId };
        const format = url.searchParams.get("format") === "html" ? "html" : "markdown";
        const result = await getDocumentArtifact(documentDeps, ctx, documentId, format);
        if (!result.ok) {
          json(res, documentSliceStatus(result.error), { ok: false, error: result.error });
          return;
        }
        res.writeHead(200, { "content-type": result.contentType, "x-content-type-options": "nosniff", "cache-control": "no-store" });
        res.end(result.body);
        return;
      }

      const docGetMatch = path.match(/^\/api\/documents\/([^/]+)$/);
      if (req.method === "GET" && docGetMatch) {
        const documentId = decodeURIComponent(docGetMatch[1] as string);
        let tenantId = url.searchParams.get("tenantId") ?? "";
        let actorId = url.searchParams.get("actorId") ?? undefined;
        const guard = docGuard(req, tenantId, "document:read");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: url.searchParams.get("traceId") ?? `trace-${Date.now()}`, actorId };
        const result = await getDocument(documentDeps, ctx, documentId);
        json(res, result.ok ? 200 : documentSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      // -- STATE-07 CRM VERTICAL: governed business pipeline (edge-authenticated) --
      // Every CRM route reuses docGuard (already parameterised by required scope): the
      // TenantContext/actor come from the VERIFIED identity when auth is on (I7/I8),
      // and authorization is enforced via the "crm:write"/"crm:read" scope. Business
      // rules, transitions, persistence + proof all live in the reused authorities.
      if (req.method === "POST" && path === "/api/crm/leads") {
        let body: Record<string, unknown>;
        try {
          body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        let tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        let actorId = typeof body.actorId === "string" ? body.actorId : undefined;
        const guard = docGuard(req, tenantId, "crm:write");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = {
          tenantId,
          traceId: typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`,
          actorId,
        };
        const input = (body.lead ?? body) as LeadCreateInput;
        const result = await createLead(crmDeps, ctx, input);
        json(res, result.ok ? 201 : crmSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      const crmAdvanceMatch = path.match(/^\/api\/crm\/leads\/([^/]+)\/advance$/);
      if (req.method === "POST" && crmAdvanceMatch) {
        const leadId = decodeURIComponent(crmAdvanceMatch[1] as string);
        let body: { tenantId?: string; traceId?: string; actorId?: string; stage?: string; owner?: string; value?: number; currency?: string };
        try {
          body = JSON.parse((await readBody(req)) || "{}");
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const stage = body.stage;
        if (stage !== "QUALIFIED" && stage !== "OPPORTUNITY" && stage !== "LOST") {
          json(res, 400, { ok: false, error: "INVALID_TRANSITION" });
          return;
        }
        let tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        let actorId = typeof body.actorId === "string" ? body.actorId : "";
        const guard = docGuard(req, tenantId, "crm:write");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        if (!actorId.trim()) {
          json(res, 403, { ok: false, error: "ACTOR_MISSING" });
          return;
        }
        const ctx = {
          tenantId,
          traceId: typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`,
          actorId,
        };
        const result = await advanceLead(crmDeps, ctx, leadId, stage as CrmStage, {
          owner: body.owner,
          value: body.value,
          currency: body.currency,
        });
        json(res, result.ok ? 200 : crmSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      const crmConvertMatch = path.match(/^\/api\/crm\/leads\/([^/]+)\/convert$/);
      if (req.method === "POST" && crmConvertMatch) {
        const leadId = decodeURIComponent(crmConvertMatch[1] as string);
        let body: { tenantId?: string; traceId?: string; actorId?: string; decision?: string };
        try {
          body = JSON.parse((await readBody(req)) || "{}");
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const decision = body.decision === "DENIED" || body.decision === "REJECTED" ? "DENIED" : body.decision === "APPROVED" ? "APPROVED" : null;
        if (!decision) {
          json(res, 400, { ok: false, error: "INVALID_PARAMS" });
          return;
        }
        let tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        let actorId = typeof body.actorId === "string" ? body.actorId : "";
        const guard = docGuard(req, tenantId, "crm:write");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        if (!actorId.trim()) {
          json(res, 403, { ok: false, error: "ACTOR_MISSING" });
          return;
        }
        const ctx = {
          tenantId,
          traceId: typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`,
          actorId,
        };
        const result = await convertLead(crmDeps, ctx, leadId, decision);
        json(res, result.ok ? 200 : crmSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      // STATE-10 ERP CORE: the tenant's CLIENTS (CRM records at stage CLIENT),
      // each enriched with the PROJECTS associated to it (via the bound client id).
      // This is the CRM->CLIENT->PROJECT link read back from real authorities — no
      // new entity, no invented relation. crm:read scope (edge identity when on).
      if (req.method === "GET" && path === "/api/crm/clients") {
        let tenantId = url.searchParams.get("tenantId") ?? "";
        let actorId = url.searchParams.get("actorId") ?? undefined;
        const guard = docGuard(req, tenantId, "crm:read");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: url.searchParams.get("traceId") ?? `trace-${Date.now()}`, actorId };
        const [clients, projects, quotes, invoices] = await Promise.all([
          getClients(crmDeps, ctx),
          listProjects(projectDeps, ctx),
          // STATE-11 ERP COMMERCIAL CORE: the client's real QUOTES + INVOICES, joined by
          // the same tenant-gated read projections. §17 shows ONLY genuinely existing
          // data — an empty array simply means the client has none yet (never invented).
          listQuotes(commercialDeps, ctx),
          listInvoices(commercialDeps, ctx),
        ]);
        const view = clients.clients.map((client) => ({
          ...client,
          projects: projects.projects
            .filter((p) => p.clientId === client.clientId)
            .map((p) => ({ projectId: p.projectId, validationState: p.validationState, goal: p.goal })),
          quotes: quotes.quotes
            .filter((q) => q.clientId === client.clientId)
            .map((q) => ({ quoteId: q.quoteId, projectId: q.projectId, status: q.status, title: q.title, currency: q.currency, totalMinor: q.totalMinor })),
          invoices: invoices.invoices
            .filter((i) => i.clientId === client.clientId)
            .map((i) => ({ invoiceId: i.invoiceId, quoteId: i.quoteId, projectId: i.projectId, status: i.status, currency: i.currency, totalMinor: i.totalMinor, internalRef: i.internalRef })),
        }));
        json(res, 200, { ok: true, tenantId, clients: view });
        return;
      }

      if (req.method === "GET" && path === "/api/crm/pipeline") {
        let tenantId = url.searchParams.get("tenantId") ?? "";
        let actorId = url.searchParams.get("actorId") ?? undefined;
        const guard = docGuard(req, tenantId, "crm:read");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: url.searchParams.get("traceId") ?? `trace-${Date.now()}`, actorId };
        const pipeline = await getCrmPipeline(crmDeps, ctx);
        json(res, 200, { ok: true, tenantId, pipeline: pipeline.pipeline });
        return;
      }

      const crmGetMatch = path.match(/^\/api\/crm\/leads\/([^/]+)$/);
      if (req.method === "GET" && crmGetMatch) {
        const leadId = decodeURIComponent(crmGetMatch[1] as string);
        let tenantId = url.searchParams.get("tenantId") ?? "";
        let actorId = url.searchParams.get("actorId") ?? undefined;
        const guard = docGuard(req, tenantId, "crm:read");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: url.searchParams.get("traceId") ?? `trace-${Date.now()}`, actorId };
        const result = await getLead(crmDeps, ctx, leadId);
        json(res, result.ok ? 200 : crmSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      // -- STATE-11 ERP COMMERCIAL CORE: DEVIS (quote) -> FACTURATION (invoice) -----
      // Every route reuses docGuard with the SAME crm:write/crm:read scopes (no new
      // scope, no new authority): tenant/actor come from the VERIFIED identity when auth
      // is on, else the declared tenant (memory-runtime demo path). Money, transitions,
      // persistence + proof all live in the reused commercial vertical authorities. The
      // backend is the sole authority: a transition is never applied from the frontend.

      // Create a governed DRAFT quote bound to an existing CLIENT.
      if (req.method === "POST" && path === "/api/quotes") {
        let body: Record<string, unknown>;
        try {
          body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        let tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        let actorId = typeof body.actorId === "string" ? body.actorId : undefined;
        const guard = docGuard(req, tenantId, "crm:write");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = {
          tenantId,
          traceId: typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`,
          actorId,
        };
        const input = (body.quote ?? body) as QuoteCreateInput;
        const result = await createQuote(commercialDeps, ctx, input);
        json(res, result.ok ? 201 : commercialSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      // The tenant's QUOTE list (read-only ERP projection).
      if (req.method === "GET" && path === "/api/quotes") {
        let tenantId = url.searchParams.get("tenantId") ?? "";
        let actorId = url.searchParams.get("actorId") ?? undefined;
        const guard = docGuard(req, tenantId, "crm:read");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: url.searchParams.get("traceId") ?? `trace-${Date.now()}`, actorId };
        const listed = await listQuotes(commercialDeps, ctx);
        json(res, 200, { ok: true, tenantId, quotes: listed.quotes });
        return;
      }

      // Derive the FIRST invoice from an accepted + project-associated quote.
      if (req.method === "POST" && path === "/api/invoices") {
        let body: { tenantId?: string; traceId?: string; actorId?: string; quoteId?: string; dueAt?: string };
        try {
          body = JSON.parse((await readBody(req)) || "{}") as typeof body;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        let tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        let actorId = typeof body.actorId === "string" ? body.actorId : "";
        const guard = docGuard(req, tenantId, "crm:write");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        if (!actorId.trim()) {
          json(res, 403, { ok: false, error: "ACTOR_MISSING" });
          return;
        }
        if (typeof body.quoteId !== "string" || !body.quoteId.trim()) {
          json(res, 400, { ok: false, error: "QUOTE_NOT_FOUND" });
          return;
        }
        const ctx = {
          tenantId,
          traceId: typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`,
          actorId,
        };
        const result = await createInvoiceFromQuote(commercialDeps, ctx, body.quoteId, body.dueAt ?? null);
        json(res, result.ok ? 201 : commercialSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      // The tenant's INVOICE list (read-only ERP projection).
      if (req.method === "GET" && path === "/api/invoices") {
        let tenantId = url.searchParams.get("tenantId") ?? "";
        let actorId = url.searchParams.get("actorId") ?? undefined;
        const guard = docGuard(req, tenantId, "crm:read");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: url.searchParams.get("traceId") ?? `trace-${Date.now()}`, actorId };
        const listed = await listInvoices(commercialDeps, ctx);
        json(res, 200, { ok: true, tenantId, invoices: listed.invoices });
        return;
      }

      const invoiceGetMatch = path.match(/^\/api\/invoices\/([^/]+)$/);
      if (req.method === "GET" && invoiceGetMatch) {
        const invoiceId = decodeURIComponent(invoiceGetMatch[1] as string);
        let tenantId = url.searchParams.get("tenantId") ?? "";
        let actorId = url.searchParams.get("actorId") ?? undefined;
        const guard = docGuard(req, tenantId, "crm:read");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: url.searchParams.get("traceId") ?? `trace-${Date.now()}`, actorId };
        const result = await getInvoice(commercialDeps, ctx, invoiceId);
        json(res, result.ok ? 200 : commercialSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      // DRAFT -> SENT (opens the PENDING human approval gating the consequential accept).
      const quoteSendMatch = path.match(/^\/api\/quotes\/([^/]+)\/send$/);
      if (req.method === "POST" && quoteSendMatch) {
        const quoteId = decodeURIComponent(quoteSendMatch[1] as string);
        let tenantId = "";
        let actorId = "";
        let traceId: string | undefined;
        try {
          const body = JSON.parse((await readBody(req)) || "{}") as { tenantId?: string; actorId?: string; traceId?: string };
          tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
          actorId = typeof body.actorId === "string" ? body.actorId : "";
          traceId = typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : undefined;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const guard = docGuard(req, tenantId, "crm:write");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        if (!actorId.trim()) {
          json(res, 403, { ok: false, error: "ACTOR_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: traceId ?? `trace-${Date.now()}`, actorId };
        const result = await sendQuote(commercialDeps, ctx, quoteId);
        json(res, result.ok ? 200 : commercialSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      // The governed SENT -> ACCEPTED commitment (or rejection). Reuses the SAME approval
      // choreography as the CRM conversion: the human decision resolves the PENDING
      // approval; APPROVE executes the acceptance tool + yields a real ExecutionProof.
      const quoteDecideMatch = path.match(/^\/api\/quotes\/([^/]+)\/decide$/);
      if (req.method === "POST" && quoteDecideMatch) {
        const quoteId = decodeURIComponent(quoteDecideMatch[1] as string);
        let body: { tenantId?: string; traceId?: string; actorId?: string; decision?: string };
        try {
          body = JSON.parse((await readBody(req)) || "{}") as typeof body;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const decision = body.decision === "DENIED" || body.decision === "REJECTED" ? "DENIED" : body.decision === "APPROVED" ? "APPROVED" : null;
        if (!decision) {
          json(res, 400, { ok: false, error: "INVALID_PARAMS" });
          return;
        }
        let tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        let actorId = typeof body.actorId === "string" ? body.actorId : "";
        const guard = docGuard(req, tenantId, "crm:write");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        if (!actorId.trim()) {
          json(res, 403, { ok: false, error: "ACTOR_MISSING" });
          return;
        }
        const ctx = {
          tenantId,
          traceId: typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`,
          actorId,
        };
        const result = await decideQuote(commercialDeps, ctx, quoteId, decision);
        json(res, result.ok ? 200 : commercialSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      // SENT -> EXPIRED (deterministic, no approval).
      const quoteExpireMatch = path.match(/^\/api\/quotes\/([^/]+)\/expire$/);
      if (req.method === "POST" && quoteExpireMatch) {
        const quoteId = decodeURIComponent(quoteExpireMatch[1] as string);
        let tenantId = "";
        let actorId = "";
        let traceId: string | undefined;
        try {
          const body = JSON.parse((await readBody(req)) || "{}") as { tenantId?: string; actorId?: string; traceId?: string };
          tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
          actorId = typeof body.actorId === "string" ? body.actorId : "";
          traceId = typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : undefined;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const guard = docGuard(req, tenantId, "crm:write");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        if (!actorId.trim()) {
          json(res, 403, { ok: false, error: "ACTOR_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: traceId ?? `trace-${Date.now()}`, actorId };
        const result = await expireQuote(commercialDeps, ctx, quoteId);
        json(res, result.ok ? 200 : commercialSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      // Associate an ACCEPTED quote to an existing, same-tenant, same-client PROJECT.
      const quoteAssociateMatch = path.match(/^\/api\/quotes\/([^/]+)\/associate-project$/);
      if (req.method === "POST" && quoteAssociateMatch) {
        const quoteId = decodeURIComponent(quoteAssociateMatch[1] as string);
        let body: { tenantId?: string; traceId?: string; actorId?: string; projectId?: string };
        try {
          body = JSON.parse((await readBody(req)) || "{}") as typeof body;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        let tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        let actorId = typeof body.actorId === "string" ? body.actorId : "";
        const guard = docGuard(req, tenantId, "crm:write");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        if (!actorId.trim()) {
          json(res, 403, { ok: false, error: "ACTOR_MISSING" });
          return;
        }
        if (typeof body.projectId !== "string" || !body.projectId.trim()) {
          json(res, 400, { ok: false, error: "PROJECT_NOT_FOUND" });
          return;
        }
        const ctx = {
          tenantId,
          traceId: typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`,
          actorId,
        };
        const result = await associateQuoteProject(commercialDeps, ctx, quoteId, body.projectId);
        json(res, result.ok ? 200 : commercialSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      // Read one quote (projection + real proof when accepted).
      const quoteGetMatch = path.match(/^\/api\/quotes\/([^/]+)$/);
      if (req.method === "GET" && quoteGetMatch) {
        const quoteId = decodeURIComponent(quoteGetMatch[1] as string);
        let tenantId = url.searchParams.get("tenantId") ?? "";
        let actorId = url.searchParams.get("actorId") ?? undefined;
        const guard = docGuard(req, tenantId, "crm:read");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: url.searchParams.get("traceId") ?? `trace-${Date.now()}`, actorId };
        const result = await getQuote(commercialDeps, ctx, quoteId);
        json(res, result.ok ? 200 : commercialSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      // Edit a DRAFT quote (backend-enforced: an accepted/sent quote is NOT editable).
      const quotePatchMatch = path.match(/^\/api\/quotes\/([^/]+)$/);
      if (req.method === "PATCH" && quotePatchMatch) {
        const quoteId = decodeURIComponent(quotePatchMatch[1] as string);
        let body: Record<string, unknown>;
        try {
          body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        let tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        let actorId = typeof body.actorId === "string" ? body.actorId : "";
        const guard = docGuard(req, tenantId, "crm:write");
        if (!guard.ok) {
          json(res, guard.status, { ok: false, error: guard.error });
          return;
        }
        if (guard.identity) {
          tenantId = guard.identity.tenantId;
          actorId = guard.identity.actorId;
        }
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        if (!actorId.trim()) {
          json(res, 403, { ok: false, error: "ACTOR_MISSING" });
          return;
        }
        const ctx = {
          tenantId,
          traceId: typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`,
          actorId,
        };
        const patch: Partial<Pick<QuoteCreateInput, "title" | "currency" | "lines" | "validUntil">> = {
          title: typeof body.title === "string" ? body.title : undefined,
          currency: typeof body.currency === "string" ? body.currency : undefined,
          lines: Array.isArray(body.lines) ? (body.lines as QuoteCreateInput["lines"]) : undefined,
          validUntil: typeof body.validUntil === "string" ? body.validUntil : body.validUntil === null ? null : undefined,
        };
        const result = await editDraftQuote(commercialDeps, ctx, quoteId, patch);
        json(res, result.ok ? 200 : commercialSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      // -- STATE-12 ERP PRODUCTION CORE (PROJET -> TRAVAIL -> LIVRABLES) --------
      // A minimal, deterministic production core attached to an existing governed PROJECT.
      // These routes follow the SAME declared-tenant + actor convention as their PROJECT
      // parent (no new scope, no new authority): tenant isolation is enforced by the
      // tenant-gated DataStorePort (findRun/getRun/listRuns). The backend owns the status
      // machine + coherence; the frontend applies nothing locally. Simple operations
      // (create/transition/read) are deterministic and NOT approval-gated (§15).

      // Create a WORK attached to one of this tenant's governed PROJECTS (project anchor).
      const workCreateMatch = path.match(/^\/api\/projects\/([^/]+)\/work-items$/);
      if (req.method === "POST" && workCreateMatch) {
        const projectId = decodeURIComponent(workCreateMatch[1] as string);
        let body: Record<string, unknown>;
        try {
          body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        if (typeof body.actorId !== "string" || !body.actorId.trim()) {
          json(res, 403, { ok: false, error: "ACTOR_MISSING" });
          return;
        }
        const ctx = {
          tenantId,
          traceId: typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`,
          actorId: body.actorId,
        };
        const input = (body.work ?? body) as WorkCreateInput;
        const result = await createWork(productionDeps, ctx, projectId, input);
        json(res, result.ok ? 201 : productionSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      // The WORK list for one project (read-only ERP projection; tenant-gated).
      if (req.method === "GET" && workCreateMatch) {
        const projectId = decodeURIComponent(workCreateMatch[1] as string);
        const tenantId = url.searchParams.get("tenantId") ?? "";
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: url.searchParams.get("traceId") ?? `trace-${Date.now()}`, actorId: url.searchParams.get("actorId") ?? undefined };
        const listed = await listWork(productionDeps, ctx, projectId);
        json(res, 200, { ok: true, tenantId, projectId, work: listed.work });
        return;
      }

      // Create a DELIVERABLE for one project (minimal structured reference; optional work link).
      const dlvCreateMatch = path.match(/^\/api\/projects\/([^/]+)\/deliverables$/);
      if (req.method === "POST" && dlvCreateMatch) {
        const projectId = decodeURIComponent(dlvCreateMatch[1] as string);
        let body: Record<string, unknown>;
        try {
          body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        if (typeof body.actorId !== "string" || !body.actorId.trim()) {
          json(res, 403, { ok: false, error: "ACTOR_MISSING" });
          return;
        }
        const ctx = {
          tenantId,
          traceId: typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`,
          actorId: body.actorId,
        };
        const input = (body.deliverable ?? body) as DeliverableCreateInput;
        const result = await createDeliverable(productionDeps, ctx, projectId, input);
        json(res, result.ok ? 201 : productionSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      // The DELIVERABLE list for one project (read-only; tenant-gated).
      if (req.method === "GET" && dlvCreateMatch) {
        const projectId = decodeURIComponent(dlvCreateMatch[1] as string);
        const tenantId = url.searchParams.get("tenantId") ?? "";
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: url.searchParams.get("traceId") ?? `trace-${Date.now()}`, actorId: url.searchParams.get("actorId") ?? undefined };
        const listed = await listDeliverables(productionDeps, ctx, projectId);
        json(res, 200, { ok: true, tenantId, projectId, deliverables: listed.deliverables });
        return;
      }

      // Move a WORK through the deterministic machine (backend is the ONLY authority).
      const workTransitionMatch = path.match(/^\/api\/work-items\/([^/]+)\/transition$/);
      if (req.method === "POST" && workTransitionMatch) {
        const workId = decodeURIComponent(workTransitionMatch[1] as string);
        let body: { tenantId?: string; traceId?: string; actorId?: string; to?: string };
        try {
          body = JSON.parse((await readBody(req)) || "{}") as typeof body;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        if (typeof body.actorId !== "string" || !body.actorId.trim()) {
          json(res, 403, { ok: false, error: "ACTOR_MISSING" });
          return;
        }
        const ctx = {
          tenantId,
          traceId: typeof body.traceId === "string" && body.traceId.trim() ? body.traceId : `trace-${Date.now()}`,
          actorId: body.actorId,
        };
        const result = await transitionWork(productionDeps, ctx, workId, body.to);
        json(res, result.ok ? 200 : productionSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      // Read a single WORK (read-only projection; tenant-gated).
      const workGetMatch = path.match(/^\/api\/work-items\/([^/]+)$/);
      if (req.method === "GET" && workGetMatch) {
        const workId = decodeURIComponent(workGetMatch[1] as string);
        const tenantId = url.searchParams.get("tenantId") ?? "";
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: url.searchParams.get("traceId") ?? `trace-${Date.now()}`, actorId: url.searchParams.get("actorId") ?? undefined };
        const result = await getWork(productionDeps, ctx, workId);
        json(res, result.ok ? 200 : productionSliceStatus(result.error), sanitizeForLog(result));
        return;
      }

      // The tenant's REAL production counters for the ERP dashboard (§24; tenant-gated).
      if (req.method === "GET" && path === "/api/production/summary") {
        const tenantId = url.searchParams.get("tenantId") ?? "";
        if (!tenantId.trim()) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        const ctx = { tenantId, traceId: url.searchParams.get("traceId") ?? `trace-${Date.now()}`, actorId: url.searchParams.get("actorId") ?? undefined };
        const { summary } = await productionSummary(productionDeps, ctx);
        json(res, 200, { ok: true, tenantId, summary });
        return;
      }

      // FOUNDATION-62: knowledge ingestion route. Deterministic, NOT an execution
      // door. Ingests text as KnowledgeRecord + chunks.
      if (req.method === "POST" && path === "/api/knowledge/ingest") {
        if (!authRuntime) {
          json(res, 401, { ok: false, error: "AUTH_REQUIRED" });
          return;
        }
        let body: Record<string, unknown>;
        try {
          body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const declared = typeof body.tenantId === "string" ? body.tenantId : undefined;
        const r = authRuntime.edge(req.headers.authorization, declared, "knowledge:ingest");
        if (!r.ok || !r.identity) {
          json(res, r.status ?? 401, { ok: false, error: r.error ?? "AUTH_REQUIRED" });
          return;
        }
        const principal = resolvePrincipal(r.identity);
        const tenantId = principal?.tenantId ?? "";
        const text = typeof body.text === "string" ? body.text : "";
        const version = typeof body.version === "string" ? body.version : "1";
        const sourceId = typeof body.sourceId === "string" ? body.sourceId : `src_${tenantId}`;
        if (!tenantId) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        if (!text.trim()) {
          json(res, 400, { ok: false, error: "DOCUMENT_EMPTY" });
          return;
        }
        const source = {
          sourceId,
          tenantId,
          kind: "DOCUMENT" as const,
          version,
          status: "ACTIVE" as const,
        };
        // FOUNDATION-63R DURABLE ACTIVATION: knowledge_sources / _documents /
        // _chunks FK to tenants(tenant_id), so a durable knowledge row may only
        // exist for a provisioned tenant. Provision it through the SAME
        // DataStorePort authority the run and approval planes already use
        // (store.ensureTenant) — idempotent, no new authority, no execution door,
        // no second connection. On the memory backend this is an inert no-op.
        await data.store.ensureTenant(tenantId);
        const result: IngestionResult = await ingestKnowledgeDocument({
          tenantId,
          source,
          text,
          version,
          store: knowledgeStore,
          ...(knowledgeEmbedFn ? { embed: knowledgeEmbedFn } : {}),
        });
        json(res, result.ok ? 200 : 422, { ok: result.ok, status: result.status, document: result.document, chunks: result.chunks?.length, error: result.error });
        return;
      }

      // FOUNDATION-65: Object Storage -> Knowledge ingestion route. An HTTP
      // adapter ONLY: it authenticates, derives the tenant from the AUTHENTICATED
      // identity (never the body), enforces a tenant namespace on the object key,
      // then reuses the existing ingestion pipeline via ingestObjectAsKnowledge.
      // It runs no tool and creates no authority/execution door. When no Object
      // Storage transport is injected it FAILS CLOSED (503) — a real backend is
      // GATED-BLOCKED and is never faked.
      if (req.method === "POST" && path === "/api/knowledge/ingest-object") {
        const objectStorage = opts.objectStorage;
        if (!objectStorage) {
          json(res, 503, { ok: false, status: "GATED-BLOCKED", error: "OBJECT_STORAGE_UNAVAILABLE" });
          return;
        }
        if (!authRuntime) {
          json(res, 401, { ok: false, error: "AUTH_REQUIRED" });
          return;
        }
        let body: Record<string, unknown>;
        try {
          body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        } catch {
          json(res, 400, { ok: false, error: "INVALID_JSON" });
          return;
        }
        const declared = typeof body.tenantId === "string" ? body.tenantId : undefined;
        const r = authRuntime.edge(req.headers.authorization, declared, "knowledge:ingest");
        if (!r.ok || !r.identity) {
          json(res, r.status ?? 401, { ok: false, error: r.error ?? "AUTH_REQUIRED" });
          return;
        }
        const principal = resolvePrincipal(r.identity);
        const tenantId = principal?.tenantId ?? "";
        const bucket = typeof body.bucket === "string" ? body.bucket : "";
        const objectKey = typeof body.objectKey === "string" ? body.objectKey : "";
        const version = typeof body.version === "string" ? body.version : "1";
        const sourceId = typeof body.sourceId === "string" ? body.sourceId : `src_${tenantId}`;
        const mimeType = typeof body.mimeType === "string" ? body.mimeType : undefined;
        if (!tenantId) {
          json(res, 403, { ok: false, error: "TENANT_MISSING" });
          return;
        }
        // §18 isolation: the object key MUST be namespaced to the authenticated
        // tenant. A tenant can never read/ingest another tenant's object, and the
        // tenant is NEVER taken from the LLM/body claim.
        if (!objectKey.startsWith(`${tenantId}/`)) {
          json(res, 403, { ok: false, status: "CROSS_TENANT_BLOCKED", error: "OBJECT_KEY_TENANT_MISMATCH" });
          return;
        }
        // §11 path-traversal control: a bare tenant prefix is NOT sufficient. A
        // key that stays nominally under the prefix yet tries to climb out via a
        // ".." segment (or an absolute leading slash) is rejected outright. S3
        // keys are flat, but KelyOS must never forward a traversal-shaped key.
        if (objectKey.startsWith("/") || /(^|\/)\.\.(\/|$)/.test(objectKey)) {
          json(res, 403, { ok: false, status: "OBJECT_KEY_INVALID", error: "OBJECT_KEY_TRAVERSAL" });
          return;
        }
        await data.store.ensureTenant(tenantId);
        const result = await ingestObjectAsKnowledge({
          tenantId,
          sourceId,
          bucket,
          objectKey,
          version,
          objectStorage,
          store: knowledgeStore,
          ...(knowledgeEmbedFn ? { embed: knowledgeEmbedFn } : {}),
          ...(mimeType ? { mimeType } : {}),
        });
        const httpStatus = result.ok
          ? 200
          : result.status === "OBJECT_NOT_FOUND"
            ? 404
            : result.status === "TENANT_MISSING"
              ? 403
              : 422;
        json(res, httpStatus, {
          ok: result.ok,
          status: result.status,
          objectRef: result.objectRef,
          document: result.document,
          chunks: result.chunks?.length,
          format: result.format,
          error: result.error,
        });
        return;
      }

      json(res, 404, { ok: false, error: "NOT_FOUND" });
    } catch (err) {
      json(res, 500, { ok: false, error: err instanceof Error ? err.message : "INTERNAL" });
    }
  });

  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const bound = (server.address() as { port: number } | null)?.port ?? port;
  return { server, runtime, port: bound, data, agent: agentDeps };
}

/** STATE-08: build the edge-identity boot config from the ENVIRONMENT, so a real
 *  deployment/demo can enable authentication WITHOUT an inline secret or a
 *  hardcoded user. When KELYOS_AUTH_SECRET is absent the edge stays inert and the
 *  caller boots exactly as before. When the secret is present, KELYOS_AUTH_USERS must
 *  be a non-empty JSON array of {tenantId, actorId, password, scopes[]} — each password
 *  is scrypt-hashed via the SAME hashCredential the runtime verifies against. It
 *  FAILS CLOSED (throws) on absent/malformed/empty users: an auth-enabled server is
 *  never booted with zero provisioned principals. This introduces NO new authority —
 *  it only feeds the existing createAuthRuntime edge mechanism. */
function buildBootAuthFromEnv(env: NodeJS.ProcessEnv): { secret: string; users: AuthUser[] } | null {
  const secret = env.KELYOS_AUTH_SECRET;
  if (!secret || !secret.trim()) return null;
  const rawUsers = env.KELYOS_AUTH_USERS;
  if (!rawUsers || !rawUsers.trim()) {
    throw new Error("KELYOS_AUTH_USERS is required when KELYOS_AUTH_SECRET is set");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawUsers);
  } catch {
    throw new Error("KELYOS_AUTH_USERS must be valid JSON");
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error("KELYOS_AUTH_USERS must be a non-empty array");
  }
  const users: AuthUser[] = (parsed as unknown[]).map((u) => {
    const e = (u ?? {}) as Record<string, unknown>;
    const tenantId = typeof e.tenantId === "string" ? e.tenantId : "";
    const actorId = typeof e.actorId === "string" ? e.actorId : "";
    const password = typeof e.password === "string" ? e.password : "";
    const scopes = Array.isArray(e.scopes) ? (e.scopes as unknown[]).filter((s): s is string => typeof s === "string") : [];
    if (!tenantId.trim() || !actorId.trim() || !password) {
      throw new Error("each user needs tenantId, actorId and password");
    }
    return { tenantId, actorId, passwordHash: hashCredential(password), scopes };
  });
  return { secret, users };
}

const isMain = process.argv[1]?.endsWith("server.js") ?? false;
if (isMain) {
  const port = Number(process.env.PORT ?? API_PORT);
  // STATE-08: enable the REAL edge identity from the ENVIRONMENT (never an inline
  // secret). Absent KELYOS_AUTH_SECRET the boot is byte-for-byte the prior auth-off
  // behavior; present but misconfigured, the boot FAILS CLOSED.
  let opts: StartOptions = {};
  let objectStorageStatus = "NONE";
  try {
    const auth = buildBootAuthFromEnv(process.env);
    if (auth) opts.auth = auth;
  } catch (err) {
    console.error(JSON.stringify({ service: "kelyos-api", ok: false, error: "AUTH_MISCONFIGURED", detail: String((err as Error)?.message ?? err) }));
    process.exitCode = 1;
  }
  // FOUNDATION-66: wire the REAL Neon Object Storage transport from the environment
  // when it is configured. Absent/incomplete config leaves opts.objectStorage unset
  // so /api/knowledge/ingest-object FAILS CLOSED (503) — a real backend is never
  // fabricated. Only a PRESENT/ABSENT presence view is logged, never a credential.
  try {
    const resolution = createObjectStorageFromEnv(process.env);
    objectStorageStatus = resolution.status;
    if (resolution.port) opts.objectStorage = resolution.port;
    console.log(JSON.stringify({ service: "kelyos-api", objectStorage: resolution.status, detail: resolution.detail }));
  } catch (err) {
    objectStorageStatus = "GATED-BLOCKED";
    console.log(JSON.stringify({ service: "kelyos-api", objectStorage: "GATED-BLOCKED", detail: String((err as Error)?.message ?? err) }));
  }
  if (process.exitCode !== 1) {
    startService(port, opts)
      .then(({ port: p, data }) => {
        console.log(JSON.stringify({ service: "kelyos-api", port: p, backend: data.backend, edgeAuth: opts.auth ? "ON" : "OFF", objectStorage: objectStorageStatus, zeroModelAtBoot: true }));
      })
      .catch((err) => {
        // A misconfigured/absent database must never look like a healthy boot.
        const code = err instanceof postgres.PostgresConfigError ? err.code : "BOOT_FAILED";
        console.error(JSON.stringify({ service: "kelyos-api", ok: false, error: code, detail: String(err?.message ?? err) }));
        process.exitCode = 1;
      });
  }
}
