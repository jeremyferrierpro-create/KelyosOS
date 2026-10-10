/*
 * cockpit-view-model.js — STATE-08 AGENCY COCKPIT pure view-model layer.
 *
 * A DOM-FREE, framework-free module (node-testable), mirroring the F43
 * project-operator.js split. It owns NO authority and NEVER fabricates state:
 * it only REFLECTS the deterministic rules that already live in the backend
 * (crm-vertical.ts isLegalAdvance + convertLead) so the UI offers only actions
 * the backend actually accepts, and maps a real HTTP outcome to an honest UI
 * state. It reads no clock/random/network and holds no secret.
 */

/** The governed CRM stages (mirrors CrmStage in services/api/src/crm-vertical.ts). */
export const CRM_STAGES = ["NEW", "QUALIFIED", "OPPORTUNITY", "CLIENT", "LOST"];

/** Human stage labels for the pipeline columns (display only, never authority). */
export const STAGE_LABEL = {
  NEW: "Lead",
  QUALIFIED: "Qualified",
  OPPORTUNITY: "Opportunity",
  CLIENT: "Client",
  LOST: "Lost",
};

const TERMINAL = new Set(["CLIENT", "LOST"]);

/**
 * The actions the UI may legally offer for a lead currently in `stage`. This is a
 * faithful projection of the backend rules, NOT a second authority:
 *   - NEW -> QUALIFIED (needs owner), QUALIFIED -> OPPORTUNITY (needs value+currency),
 *     any non-terminal -> LOST (mirrors isLegalAdvance),
 *   - CLIENT is reachable ONLY through the approval-gated conversion at OPPORTUNITY
 *     (mirrors convertLead). The decision (APPROVE / DENY) drives the real ApprovalStore.
 */
export function legalActionsFor(stage) {
  switch (stage) {
    case "NEW":
      return [
        { kind: "advance", stage: "QUALIFIED", needs: ["owner"], label: "Mark Qualified" },
        { kind: "advance", stage: "LOST", needs: [], label: "Mark Lost" },
      ];
    case "QUALIFIED":
      return [
        { kind: "advance", stage: "OPPORTUNITY", needs: ["value", "currency"], label: "Move to Opportunity" },
        { kind: "advance", stage: "LOST", needs: [], label: "Mark Lost" },
      ];
    case "OPPORTUNITY":
      return [
        { kind: "convert", decision: "APPROVED", label: "Approve conversion" },
        { kind: "convert", decision: "DENIED", label: "Deny (mark Lost)" },
      ];
    case "CLIENT":
    case "LOST":
      return [];
    default:
      return [];
  }
}

export function isTerminal(stage) {
  return TERMINAL.has(stage);
}

/** HTTP status -> a coarse, honest UI state key (never downgrades an error to success). */
export function httpStatusToUiState(status) {
  if (status >= 200 && status < 300) return "success";
  switch (status) {
    case 400: return "validation";
    case 401: return "unauthorized";
    case 403: return "forbidden";
    case 404: return "notfound";
    case 409: return "conflict";
    case 422: return "unprocessable";
    default:
      if (status >= 500) return "server";
      return "error";
  }
}

const ERROR_HINTS = {
  AUTH_REQUIRED: "Authentication required — sign in.",
  AUTH_INVALID: "Session invalid or expired — sign in again.",
  CREDENTIAL_INVALID: "Invalid credentials.",
  TENANT_MISMATCH: "The declared tenant does not match your authenticated identity.",
  SCOPE_DENIED: "Your role does not permit this action.",
  LEAD_INVALID_EMAIL: "The email address is not valid.",
  LEAD_INVALID_COMPANY: "A company name is required.",
  LEAD_INVALID_SOURCE: "A lead source is required.",
  LEAD_NOT_FOUND: "That lead was not found in your tenant.",
  ILLEGAL_TRANSITION: "That transition is not permitted by the pipeline rules.",
  INVALID_TRANSITION: "That transition is not permitted.",
  LEAD_INVALID_QUALIFICATION_OWNER: "An owner is required to qualify a lead.",
  INVALID_OPPORTUNITY_VALUE: "A value greater than 0 is required for an opportunity.",
  INVALID_OPPORTUNITY_CURRENCY: "A 3-letter currency is required for an opportunity.",
  APPROVAL_MISSING: "No conversion approval is open for this opportunity.",
  DOCUMENT_NOT_FOUND: "That document was not found in your tenant.",
  PROJECT_NOT_FOUND: "That project was not found in your tenant.",
  CLIENT_NOT_FOUND: "That client is not one of your tenant's CLIENTS — the project must be linked to a client that already exists in your tenant.",
  // STATE-11 ERP COMMERCIAL CORE (honest, specific reasons — never a fake success).
  QUOTE_NOT_FOUND: "That quote was not found in your tenant.",
  INVOICE_NOT_FOUND: "That invoice was not found in your tenant.",
  QUOTE_INVALID_TITLE: "A quote title is required.",
  QUOTE_INVALID_CURRENCY: "A 3-letter currency is required (e.g. EUR).",
  QUOTE_EMPTY: "A quote needs at least one line.",
  QUOTE_LINE_INVALID_DESCRIPTION: "Each quote line needs a description.",
  QUOTE_LINE_INVALID_QUANTITY: "Each quote line quantity must be a positive whole number.",
  QUOTE_LINE_INVALID_UNIT_PRICE: "Each quote line unit price must be a whole number of minor units (0 or more).",
  QUOTE_AMOUNT_OVERFLOW: "That amount is too large to represent exactly; reduce the quantity or unit price.",
  QUOTE_NOT_EDITABLE: "Only a DRAFT quote can be edited — a sent/accepted quote is locked by the backend.",
  QUOTE_NOT_ACCEPTED: "Only an accepted quote can be invoiced.",
  PROJECT_REQUIRED: "Link the accepted quote to a project before issuing the invoice.",
  PROJECT_CLIENT_MISMATCH: "That project belongs to a different client, so the quote cannot be linked to it.",
  ACCEPTANCE_FAILED: "The governed acceptance could not be completed.",
};

/** Build a readable message from a real (already sanitized) backend error body. */
export function formatError(status, body) {
  const code = body && typeof body.error === "string" ? body.error : "";
  const hint = ERROR_HINTS[code];
  if (hint) return hint;
  const ui = httpStatusToUiState(status);
  if (code) return `${code} (HTTP ${status})`;
  return `Request failed (HTTP ${status}, ${ui}).`;
}

/** Scalar-safe text coercion; the DOM controller applies it via textContent only. */
export function asText(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/**
 * Dashboard view-model — a faithful projection of the REAL /api/hud read model.
 * It never upgrades a capability state and never invents a row: whatever taxonomy the
 * server reports is what is shown. `rows` are {id,label,state,detail,source}.
 */
export function buildDashboardViewModel(hud) {
  if (!hud || hud.ok !== true) return { available: false, rows: [], system: null };
  const capabilities = Array.isArray(hud.capabilities) ? hud.capabilities : [];
  const rows = capabilities.map((c) => ({
    id: asText(c.id),
    label: asText(c.label) || asText(c.id),
    state: asText(c.state),
    detail: asText(c.detail),
    source: asText(c.source),
  }));
  const backend = hud.system && hud.system.backend ? asText(hud.system.backend) : "unknown";
  return {
    available: true,
    rows,
    system: {
      backend,
      coreState: hud.system ? asText(hud.system.coreState) : "",
      authorityNote: asText(hud.authorityNote),
    },
    persistence: buildPersistenceNote(hud),
  };
}

/** An honest persistence line — memory runtime is never presented as durable. */
export function buildPersistenceNote(hud) {
  const backend = hud && hud.system && hud.system.backend ? asText(hud.system.backend) : "";
  if (backend === "postgres") {
    return { durable: true, text: "PostgreSQL connected — durable." };
  }
  return { durable: false, text: "Memory runtime — data is not persistent (PostgreSQL ENVIRONMENT-BLOCKED)." };
}

/**
 * Pipeline view-model — groups real pipeline rows into stage columns. Unknown stages
 * are dropped from columns but never hidden silently (returned in `unexpected`).
 */
export function buildPipelineViewModel(pipeline) {
  const rows = Array.isArray(pipeline) ? pipeline : [];
  const columns = {};
  for (const s of CRM_STAGES) columns[s] = [];
  const unexpected = [];
  for (const r of rows) {
    if (!r || typeof r.leadId !== "string") continue;
    if (CRM_STAGES.includes(r.stage)) columns[r.stage].push(r);
    else unexpected.push(r);
  }
  const total = rows.length;
  return { total, columns, unexpected, empty: total === 0 };
}

/* ---------------------------- PROJECT drive (STATE-09 absorbed) ----------------------------
 * STATE-09 consolidated the FOUNDATION-43 PROJECT operator into this cockpit.
 * These pure helpers are the folded-in project-operator.js view-model layer. They
 * own NO authority: every value is PROJECTED from a real /api/projects* backend
 * response or the /api/hud read model. A phase is never advanced past the backend,
 * and no approval/artifact/ExecutionProof is ever invented (a proposal is not a
 * validation; a validation is not an execution).
 */

/** Honest PROJECT UI phases, derived ONLY from a real ProjectView + request lifecycle. */
export const PROJECT_PHASES = [
  "IDLE", "SUBMITTING", "PROPOSED", "PENDING", "APPROVED", "DENIED", "EXECUTED", "ERROR", "BLOCKED",
];

/** Text label per phase — state is never conveyed by colour alone. */
export const PHASE_LABEL = {
  IDLE: "Idle",
  SUBMITTING: "Submitting…",
  PROPOSED: "Proposed",
  PENDING: "Awaiting human validation",
  APPROVED: "Approved",
  DENIED: "Rejected",
  EXECUTED: "Executed · artifact ready",
  ERROR: "Error",
  BLOCKED: "Blocked",
};

/** Derive the PROJECT phase from a REAL ProjectView + controller lifecycle flags.
 *  Precedence is fail-closed and honest: error / unreachable backend wins over any
 *  optimistic state; a phase is never advanced past the backend. */
export function derivePhase(input) {
  const { view, submitting = false, error = null, backendAvailable = true } = input || {};
  if (error) return "ERROR";
  if (!backendAvailable) return "BLOCKED";
  if (submitting) return "SUBMITTING";
  if (!view) return "IDLE";
  const st = asText(view.validationState);
  switch (st) {
    case "PROPOSED": return "PROPOSED";
    case "VALIDATION_REQUIRED": return "PENDING";
    case "APPROVED": return "APPROVED";
    case "DENIED": return "DENIED";
    case "EXECUTED":
      return view.artifact && view.artifact.artifactId ? "EXECUTED" : "APPROVED";
    default: return "IDLE";
  }
}

/** APPROVE/REJECT are enabled only on a genuine PENDING (VALIDATION_REQUIRED). */
export function canDecide(phase) {
  return phase === "PENDING";
}

/** Build the proposal view-model from a REAL ProjectView (never invented).
 *  `toolMeta` is the project.materialize entry from GET /api/tools; `persistence`
 *  is the /api/hud persistence block; `aiProvenance` is the governed-LLM outcome
 *  read back from /api/projects/propose. Missing sources degrade to "—"/UNKNOWN. */
export function buildProposalViewModel(view, toolMeta, persistence, aiProvenance) {
  if (!view || typeof view !== "object") return null;
  const p = view.projectIr && view.projectIr.payload ? view.projectIr.payload : {};
  const executed = asText(view.validationState) === "EXECUTED" && Boolean(view.artifact && view.artifact.artifactId);
  const expected = executed
    ? { artifactId: asText(view.artifact.artifactId), contentHash: asText(view.artifact.contentHash) }
    : null;
  const backendKind = persistence ? asText(persistence.backend) : "";
  const durable = Boolean(persistence && persistence.durableProven);
  const aiCalled = aiProvenance && aiProvenance.aiGateway === "CALLED";
  const awaiting = asText(view.validationState) === "VALIDATION_REQUIRED";
  const generationNote = aiCalled
    ? `Specification: content proposed by governed local LLM (${asText(aiProvenance.modelId)} · ${asText(aiProvenance.provider)}) — ${awaiting ? "awaiting your human validation" : "validated by the human, materialized by the backend"} (the LLM is never an authority)`
    : "Specification: deterministic (no LLM was called)";
  return {
    projectId: asText(view.projectId),
    tenantId: asText(view.tenantId || p.tenantId),
    requirement: asText(p.requirement),
    goal: asText(p.goal),
    validationState: asText(view.validationState),
    approvalId: asText(view.approvalId),
    riskLevel: toolMeta ? asText(toolMeta.riskLevel) || "UNKNOWN" : "—",
    requiresApproval: toolMeta ? (toolMeta.requiresApproval === true ? "Yes" : "No") : "—",
    executed,
    expectedArtifact: expected,
    persistenceNote: backendKind
      ? `Persistence: ${backendKind}${durable ? " (durable)" : " — NOT durable (PostgreSQL BLOCKED)"}`
      : "Persistence: unknown",
    generationNote,
    authorityNote: "Backend is the sole authority — the browser only mirrors real responses",
  };
}

/** Build the artifact + trace links for a completed project. All path/query
 *  segments are URI-encoded; the controller only assigns these to an <a href>. */
export function buildArtifactLinks(view) {
  if (!view || !view.artifact || !view.artifact.artifactId) {
    return { ready: false, markdown: "", html: "", events: "" };
  }
  const pid = encodeURIComponent(asText(view.projectId));
  const tenant = encodeURIComponent(asText(view.tenantId));
  const links = {
    ready: true,
    markdown: `/api/projects/${pid}/artifact?tenantId=${tenant}&format=markdown`,
    html: `/api/projects/${pid}/artifact?tenantId=${tenant}&format=html`,
    events: "",
  };
  if (view.executionRunId) {
    links.events = `/api/runs/${encodeURIComponent(asText(view.executionRunId))}/events?tenantId=${tenant}`;
  }
  return links;
}

/** Lead detail view-model — only the fields a real CrmView actually carries. */
export function buildLeadViewModel(view) {
  if (!view || typeof view.leadId !== "string") return null;
  const pairs = [
    ["Lead id", view.leadId],
    ["Company", view.company],
    ["Email", view.email],
    ["Source", view.source],
    ["Stage", STAGE_LABEL[view.stage] || view.stage],
  ];
  if (view.owner) pairs.push(["Owner", view.owner]);
  if (view.value !== undefined && view.value !== null) pairs.push(["Value", `${asText(view.value)} ${asText(view.currency || "")}`.trim()]);
  if (view.conversionApprovalId) pairs.push(["Conversion approval", view.conversionApprovalId]);
  if (view.contractRef) pairs.push(["Contract ref", view.contractRef]);
  if (view.executionRunId) pairs.push(["Execution run", view.executionRunId]);
  if (Array.isArray(view.stageHistory)) pairs.push(["Stage history", view.stageHistory.join(" -> ")]);
  return { pairs, stage: view.stage, canConvert: view.stage === "OPPORTUNITY" };
}

/** Execution-proof view-model — honest: absent proof is reported, never faked.
 *  Uses ONLY the real ExecutionProof fields (runId/tenantId/finalized/toolId/
 *  executionId/status); a field absent on the proof is simply not shown. */
export function buildProofViewModel(proof) {
  if (!proof) {
    return { available: false, note: "No execution proof yet — the governed conversion has not been completed.", fields: [] };
  }
  const fields = [
    { label: "Run", value: asText(proof.runId) },
    { label: "Tenant", value: asText(proof.tenantId) },
    { label: "Finalized", value: proof.finalized ? "yes" : "no" },
    { label: "Tool", value: asText(proof.toolId) },
    { label: "Execution", value: asText(proof.executionId) },
    { label: "Status", value: asText(proof.status) },
  ].filter((f) => f.value !== "");
  return {
    available: true,
    note: proof.finalized
      ? "Execution proof reconstructed from the persisted governed run (single derivation door)."
      : "Execution proof present but the run is not terminal yet.",
    fields,
  };
}

/* ------------------------- STATE-10 ERP CORE (CRM->CLIENT->PROJECT) -------------------------
 * Pure, DOM-free projections of the REAL ERP-core read model. They own NO
 * authority and NEVER invent a client, a project or a relation: every value is
 * read back from /api/crm/clients, /api/projects or /api/projects/:id. A client is
 * the SAME CRM record at stage CLIENT (stable id = leadId); the PROJECT->CLIENT
 * link is the association the backend validated. Counts are REAL, never decorative.
 */

/** Clients view-model — from GET /api/crm/clients. Each row carries its associated
 *  PROJECTS (already joined by the backend on the bound client id). */
export function buildClientsViewModel(clients) {
  const rows = Array.isArray(clients) ? clients : [];
  const view = rows
    .filter((c) => c && typeof c.clientId === "string")
    .map((c) => {
      const projects = Array.isArray(c.projects) ? c.projects : [];
      // STATE-11: the client's real QUOTES + INVOICES (already joined by the backend).
      // An absent/empty source degrades to [] — never a fabricated commercial row.
      const quotes = Array.isArray(c.quotes) ? c.quotes : [];
      const invoices = Array.isArray(c.invoices) ? c.invoices : [];
      return {
        clientId: asText(c.clientId),
        company: asText(c.company),
        email: asText(c.email),
        contractRef: asText(c.contractRef),
        projectCount: projects.length,
        projects: projects.map((p) => ({
          projectId: asText(p.projectId),
          validationState: asText(p.validationState),
          goal: asText(p.goal),
        })),
        quoteCount: quotes.length,
        quotes: quotes.map((q) => ({
          quoteId: asText(q.quoteId),
          status: asText(q.status),
          title: asText(q.title),
          currency: asText(q.currency),
          totalMinor: Number.isSafeInteger(q.totalMinor) ? q.totalMinor : 0,
        })),
        invoiceCount: invoices.length,
        invoices: invoices.map((i) => ({
          invoiceId: asText(i.invoiceId),
          status: asText(i.status),
          currency: asText(i.currency),
          totalMinor: Number.isSafeInteger(i.totalMinor) ? i.totalMinor : 0,
          internalRef: asText(i.internalRef),
        })),
      };
    });
  return { total: view.length, rows: view, empty: view.length === 0 };
}

/** Projects list view-model — from GET /api/projects. Surfaces each project's
 *  bound client id (association) honestly; an absent association shows as such. */
export function buildProjectsListViewModel(projects) {
  const rows = Array.isArray(projects) ? projects : [];
  const view = rows
    .filter((p) => p && typeof p.projectId === "string")
    .map((p) => ({
      projectId: asText(p.projectId),
      goal: asText(p.goal),
      validationState: asText(p.validationState),
      clientId: typeof p.clientId === "string" && p.clientId ? p.clientId : null,
    }));
  return { total: view.length, rows: view, empty: view.length === 0 };
}

/** The client block shown on a project detail — from GET /api/projects/:id `client`
 *  field (only present when the project is associated + the client resolves). */
export function buildProjectClientViewModel(client) {
  if (!client || typeof client.clientId !== "string") return null;
  const pairs = [
    ["Client id", client.clientId],
    ["Company", asText(client.company)],
    ["Email", asText(client.email)],
    ["Stage", STAGE_LABEL[client.stage] || asText(client.stage)],
  ];
  if (client.contractRef) pairs.push(["Contract ref", client.contractRef]);
  return { pairs, clientId: client.clientId, company: asText(client.company) };
}

/** Association options for the PROJECT drive — the tenant's CLIENTS as a stable-id
 *  dropdown (value = clientId, NEVER a free-text name). Reuses buildClientsViewModel. */
export function buildClientOptions(clients) {
  return buildClientsViewModel(clients).rows.map((c) => ({
    value: c.clientId,
    label: `${c.company || c.clientId}${c.email ? ` · ${c.email}` : ""}`,
  }));
}

/** ERP-core dashboard counts — REAL numbers read back from the clients + projects
 *  endpoints. It NEVER invents a count and never upgrades the `erp` capability row
 *  (that stays the honest server posture); this is a data projection, not a state. */
export function buildErpDashboardViewModel({ clients, projects, quotes, invoices }) {
  const clientRows = buildClientsViewModel(clients);
  const projectRows = buildProjectsListViewModel(projects);
  const withClient = projectRows.rows.filter((p) => p.clientId).length;
  // STATE-11: the ERP dashboard may show REAL commercial counters, computed ONLY from
  // the real quote/invoice read models. Absent sources count as 0 (never invented, and
  // never a fictitious "+27%" / revenue figure). The `erp` capability row is untouched.
  const quoteRows = Array.isArray(quotes) ? quotes.filter((q) => q && typeof q.quoteId === "string") : [];
  const invoiceRows = Array.isArray(invoices) ? invoices.filter((i) => i && typeof i.invoiceId === "string") : [];
  const byStatus = (s) => quoteRows.filter((q) => asText(q.status) === s).length;
  return {
    clients: clientRows.total,
    projects: projectRows.total,
    projectsWithClient: withClient,
    leads: null,
    draftQuotes: quoteRows.length ? byStatus("DRAFT") : 0,
    sentQuotes: quoteRows.length ? byStatus("SENT") : 0,
    acceptedQuotes: quoteRows.length ? byStatus("ACCEPTED") : 0,
    quotes: quoteRows.length,
    invoices: invoiceRows.length,
  };
}

/* ------------------- STATE-11 ERP COMMERCIAL CORE (DEVIS -> FACTURE) -------------------
 * Pure, DOM-free projections of the real commercial read model. They own NO authority
 * and NEVER invent a quote, an invoice, a transition or a payment: every value is read
 * back from /api/quotes*, /api/invoices* or /api/crm/clients. `legalQuoteActionsFor`
 * faithfully mirrors the backend status machine (commercial-vertical.ts
 * isLegalQuoteTransition + decideQuote) so the UI only offers what the backend accepts;
 * a SENT->ACCEPTED decision drives the real ApprovalStore. Amounts stay in INTEGER MINOR
 * UNITS — the display formats them by integer division only (never a float, never an
 * LLM), and no PAID state is ever rendered (STATE-11 integrates NO payment system).
 */

/** The governed QUOTE statuses (mirrors QuoteStatus in commercial-vertical.ts). */
export const QUOTE_STATUSES = ["DRAFT", "SENT", "ACCEPTED", "REJECTED", "EXPIRED"];

export const QUOTE_STATUS_LABEL = {
  DRAFT: "Draft",
  SENT: "Sent",
  ACCEPTED: "Accepted",
  REJECTED: "Rejected",
  EXPIRED: "Expired",
};

/** The only honest invoice states for the first commercial cycle (§13: never PAID). */
export const INVOICE_STATUS_LABEL = {
  ISSUED: "Issued",
  OUTSTANDING: "Outstanding",
};

/**
 * The actions the UI may legally offer for a quote currently in `status` — a faithful
 * projection of the backend rules, NOT a second authority:
 *   - DRAFT: edit + send;
 *   - SENT: accept / reject (the consequential approval-gated decision) + expire;
 *   - ACCEPTED: associate a project + issue the invoice (both backend-enforced);
 *   - REJECTED / EXPIRED are terminal (no actions).
 */
export function legalQuoteActionsFor(status) {
  switch (status) {
    case "DRAFT":
      return [
        { kind: "edit", label: "Edit draft" },
        { kind: "send", label: "Send to client" },
      ];
    case "SENT":
      return [
        { kind: "decide", decision: "APPROVED", label: "Mark accepted" },
        { kind: "decide", decision: "DENIED", label: "Mark rejected" },
        { kind: "expire", label: "Mark expired" },
      ];
    case "ACCEPTED":
      return [
        { kind: "associate", label: "Link a project" },
        { kind: "invoice", label: "Issue invoice" },
      ];
    case "REJECTED":
    case "EXPIRED":
      return [];
    default:
      return [];
  }
}

/** Format integer minor units as a display amount WITHOUT float math (integer division
 *  only). e.g. 540000 EUR cents -> "5400.00 EUR · 540000 (minor units)". The stored
 *  value is always the minor integer; the major part is only a human convenience. */
export function formatMinorAmount(totalMinor, currency) {
  if (!Number.isSafeInteger(totalMinor)) return "—";
  const sign = totalMinor < 0 ? "-" : "";
  const abs = Math.abs(totalMinor);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  const cur = currency ? ` ${asText(currency)}` : "";
  return `${sign}${whole}.${frac}${cur} · ${totalMinor} (minor units)`;
}

/** Quotes list view-model — from GET /api/quotes. Real rows only; an empty source
 *  reads as an empty list, never a fabricated quote. */
export function buildQuotesListViewModel(quotes) {
  const rows = Array.isArray(quotes) ? quotes : [];
  const view = rows
    .filter((q) => q && typeof q.quoteId === "string")
    .map((q) => ({
      quoteId: asText(q.quoteId),
      clientId: asText(q.clientId),
      projectId: typeof q.projectId === "string" && q.projectId ? q.projectId : null,
      status: asText(q.status),
      statusLabel: QUOTE_STATUS_LABEL[asText(q.status)] || asText(q.status),
      title: asText(q.title),
      currency: asText(q.currency),
      totalMinor: Number.isSafeInteger(q.totalMinor) ? q.totalMinor : 0,
      totalLabel: formatMinorAmount(q.totalMinor, q.currency),
    }));
  return { total: view.length, rows: view, empty: view.length === 0 };
}

/** A single quote detail — pairs + line rows + honest action set + proof availability.
 *  From GET /api/quotes/:id (the full QuoteView, lines + totalMinor + proof). */
export function buildQuoteViewModel(view) {
  if (!view || typeof view.quoteId !== "string") return null;
  const lines = Array.isArray(view.lines) ? view.lines : [];
  const pairs = [
    ["Quote id", view.quoteId],
    ["Client", view.clientId],
    ["Project", view.projectId || "— not linked —"],
    ["Status", QUOTE_STATUS_LABEL[asText(view.status)] || asText(view.status)],
    ["Title", asText(view.title)],
    ["Total", formatMinorAmount(view.totalMinor, view.currency)],
    ["Valid until", view.validUntil || "—"],
    ["Created", asText(view.createdAt)],
  ];
  if (view.acceptanceApprovalId) pairs.push(["Acceptance approval", view.acceptanceApprovalId]);
  if (Array.isArray(view.stageHistory)) pairs.push(["History", view.stageHistory.join(" -> ")]);
  return {
    pairs,
    quoteId: asText(view.quoteId),
    status: asText(view.status),
    clientId: asText(view.clientId),
    projectId: typeof view.projectId === "string" && view.projectId ? view.projectId : null,
    actions: legalQuoteActionsFor(view.status),
    editable: view.status === "DRAFT",
    lines: lines.map((l) => ({
      description: asText(l.description),
      quantity: Number.isSafeInteger(l.quantity) ? l.quantity : 0,
      unitPriceLabel: formatMinorAmount(l.unitPriceMinor, view.currency),
      lineTotalLabel: formatMinorAmount(l.lineTotalMinor, view.currency),
    })),
    proof: view.proof || null,
  };
}

/** Invoices list view-model — from GET /api/invoices. ISSUED/OUTSTANDING only; no PAID,
 *  no revenue aggregation, no fictitious total. Each row keeps its internal (non-fiscal)
 *  reference clearly labelled. */
export function buildInvoicesListViewModel(invoices) {
  const rows = Array.isArray(invoices) ? invoices : [];
  const view = rows
    .filter((i) => i && typeof i.invoiceId === "string")
    .map((i) => ({
      invoiceId: asText(i.invoiceId),
      clientId: asText(i.clientId),
      quoteId: asText(i.quoteId),
      projectId: asText(i.projectId),
      status: asText(i.status),
      statusLabel: INVOICE_STATUS_LABEL[asText(i.status)] || asText(i.status),
      currency: asText(i.currency),
      totalMinor: Number.isSafeInteger(i.totalMinor) ? i.totalMinor : 0,
      totalLabel: formatMinorAmount(i.totalMinor, i.currency),
      internalRef: asText(i.internalRef),
    }));
  return { total: view.length, rows: view, empty: view.length === 0 };
}

/** A single invoice detail — read-only projection. It shows ONLY genuinely issued
 *  commercial data: the source quote/project links, the conserved minor-unit total, the
 *  ISSUED status and an explicit note that NO payment is claimed (§13/§30). */
export function buildInvoiceViewModel(view) {
  if (!view || typeof view.invoiceId !== "string") return null;
  const pairs = [
    ["Invoice id", view.invoiceId],
    ["Client", asText(view.clientId)],
    ["Quote", asText(view.quoteId)],
    ["Project", asText(view.projectId)],
    ["Status", INVOICE_STATUS_LABEL[asText(view.status)] || asText(view.status)],
    ["Total", formatMinorAmount(view.totalMinor, view.currency)],
    ["Issued", asText(view.issuedAt)],
    ["Due", view.dueAt || "—"],
    ["Reference (internal)", asText(view.internalRef)],
    ["Payment", "none — STATE-11 integrates no payment system (an issued invoice is not paid)"],
  ];
  const lines = Array.isArray(view.lines) ? view.lines : [];
  return {
    pairs,
    invoiceId: asText(view.invoiceId),
    status: asText(view.status),
    lines: lines.map((l) => ({
      description: asText(l.description),
      quantity: Number.isSafeInteger(l.quantity) ? l.quantity : 0,
      lineTotalLabel: formatMinorAmount(l.lineTotalMinor, view.currency),
    })),
    numberingNote: asText(view.numberingNote) || "internal reference — not a legal or fiscal number",
  };
}

/** Project options for associating an ACCEPTED quote — the tenant's governed PROJECTS
 *  as a stable-id dropdown (value = projectId). Filtered to the quote's own client by
 *  the caller so a wrong-client project can never even be offered. Never a free-text. */
export function buildProjectOptionsForQuote(projects, clientId) {
  const vm = buildProjectsListViewModel(projects);
  return vm.rows
    .filter((p) => !clientId || p.clientId === clientId)
    .map((p) => ({ value: p.projectId, label: `${p.goal || p.projectId} · ${p.projectId}` }));
}

/* ------------------- STATE-12 ERP PRODUCTION CORE (PROJET -> TRAVAIL -> LIVRABLES) -------------------
 * Pure, DOM-free projections of the real production read model. They own NO authority and
 * NEVER invent a work, a deliverable or a transition: every value is read back from
 * /api/projects/:id/work-items*, /api/work-items*, /api/projects/:id/deliverables* or
 * /api/production/summary. `legalWorkActionsFor` faithfully mirrors the BACKEND status
 * machine (production-vertical.ts isLegalWorkTransition) so the UI only offers what the
 * backend accepts — it is a projection, NOT a second browser-only machine (§22). A DONE work
 * exposes no action (terminal), so an already-finished unit is never implicitly reopened.
 */

/** The governed WORK statuses (mirrors WorkStatus in production-vertical.ts). */
export const WORK_STATUSES = ["TODO", "IN_PROGRESS", "DONE", "BLOCKED"];

export const WORK_STATUS_LABEL = {
  TODO: "To do",
  IN_PROGRESS: "In progress",
  DONE: "Done",
  BLOCKED: "Blocked",
};

/**
 * The transitions the UI may legally offer for a work currently in `status` — a faithful
 * projection of the backend machine, NOT an authority:
 *   - TODO: start (IN_PROGRESS) or block (BLOCKED);
 *   - IN_PROGRESS: complete (DONE) or block (BLOCKED);
 *   - BLOCKED: resume (IN_PROGRESS) or re-plan (TODO);
 *   - DONE is terminal (no actions).
 */
export function legalWorkActionsFor(status) {
  switch (status) {
    case "TODO":
      return [
        { to: "IN_PROGRESS", label: "Start work" },
        { to: "BLOCKED", label: "Block" },
      ];
    case "IN_PROGRESS":
      return [
        { to: "DONE", label: "Mark done" },
        { to: "BLOCKED", label: "Block" },
      ];
    case "BLOCKED":
      return [
        { to: "IN_PROGRESS", label: "Resume" },
        { to: "TODO", label: "Re-plan" },
      ];
    case "DONE":
    default:
      return [];
  }
}

/** The production counters for one project's panel — computed from the REAL work list + the
 *  REAL deliverable list read back for that project. No static number (§20). */
export function buildProductionCounters(work, deliverables) {
  const items = (Array.isArray(work) ? work : []).filter((w) => w && typeof w.workId === "string");
  const dlv = (Array.isArray(deliverables) ? deliverables : []).filter((d) => d && typeof d.deliverableId === "string");
  const count = (s) => items.filter((w) => w.status === s).length;
  return {
    total: items.length,
    todo: count("TODO"),
    inProgress: count("IN_PROGRESS"),
    done: count("DONE"),
    blocked: count("BLOCKED"),
    deliverables: dlv.length,
  };
}

/** Work list view-model — from GET /api/projects/:id/work-items. Real rows only; an empty
 *  source reads as an empty list, never a fabricated work. Each row carries its honest
 *  status label + the legal actions the backend would accept. */
export function buildWorkListViewModel(work) {
  const rows = Array.isArray(work) ? work : [];
  const view = rows
    .filter((w) => w && typeof w.workId === "string")
    .map((w) => ({
      workId: asText(w.workId),
      projectId: asText(w.projectId),
      title: asText(w.title),
      detail: typeof w.detail === "string" && w.detail ? w.detail : "",
      status: asText(w.status),
      statusLabel: WORK_STATUS_LABEL[asText(w.status)] || asText(w.status),
      actions: legalWorkActionsFor(w.status),
    }));
  return { total: view.length, rows: view, empty: view.length === 0 };
}

/** Deliverables list view-model — from GET /api/projects/:id/deliverables. A deliverable is a
 *  structured REFERENCE to a real result (never a file store); an empty source is an empty list. */
export function buildDeliverablesListViewModel(deliverables) {
  const rows = Array.isArray(deliverables) ? deliverables : [];
  const view = rows
    .filter((d) => d && typeof d.deliverableId === "string")
    .map((d) => ({
      deliverableId: asText(d.deliverableId),
      projectId: asText(d.projectId),
      workId: typeof d.workId === "string" && d.workId ? d.workId : null,
      label: asText(d.label),
      kind: asText(d.kind) || "ARTIFACT",
      reference: typeof d.reference === "string" && d.reference ? d.reference : "",
      createdAt: asText(d.createdAt),
    }));
  return { total: view.length, rows: view, empty: view.length === 0 };
}

/** Dashboard PRODUCTION counters — from GET /api/production/summary. Rendered ONLY the values
 *  the backend really computed; it never upgrades the honest `erp` capability posture (§25). */
export function buildProductionSummaryViewModel(summary) {
  const s = summary && typeof summary === "object" ? summary : {};
  const num = (v) => (Number.isSafeInteger(v) ? v : 0);
  return {
    activeProjects: num(s.activeProjects),
    totalWork: num(s.totalWork),
    inProgress: num(s.inProgress),
    done: num(s.done),
    blocked: num(s.blocked),
    todo: num(s.todo),
    deliverables: num(s.deliverables),
    pairs: [
      ["Active projects (open work)", num(s.activeProjects)],
      ["Work items", num(s.totalWork)],
      ["In progress", num(s.inProgress)],
      ["Done", num(s.done)],
      ["Blocked", num(s.blocked)],
      ["Deliverables", num(s.deliverables)],
    ],
  };
}
