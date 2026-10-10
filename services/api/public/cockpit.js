/*
 * cockpit.js — STATE-08 AGENCY COCKPIT DOM controller (vanilla ES module).
 *
 * A THIN renderer + request driver. It owns NO authority: every lead, transition,
 * approval, project, document and ExecutionProof is READ BACK from the real backend
 * routes. It NEVER fakes a transition, NEVER applies a decision locally, and NEVER
 * writes user input via innerHTML — all dynamic text goes through textContent, and
 * dynamic links through setAttribute. The pure logic (transitions/projection/status
 * mapping) lives in cockpit-view-model.js (node-testable).
 *
 * SECURITY: the bearer token is kept in module memory ONLY — never in the DOM, never
 * in localStorage, never logged. The backend stays the sole authority.
 */
import {
  STAGE_LABEL,
  CRM_STAGES,
  legalActionsFor,
  httpStatusToUiState,
  formatError,
  asText,
  buildDashboardViewModel,
  buildPersistenceNote,
  buildPipelineViewModel,
  buildLeadViewModel,
  buildProofViewModel,
  // STATE-09: the FOUNDATION-43 PROJECT operator is absorbed into the cockpit.
  // These pure helpers were folded into cockpit-view-model.js from project-operator.js.
  PHASE_LABEL,
  derivePhase,
  canDecide,
  buildProposalViewModel,
  buildArtifactLinks,
  // STATE-10 ERP CORE: pure projections of the CRM->CLIENT->PROJECT read model.
  buildClientsViewModel,
  buildProjectsListViewModel,
  buildProjectClientViewModel,
  buildClientOptions,
  buildErpDashboardViewModel,
  // STATE-11 ERP COMMERCIAL CORE: quote + invoice projections. The view-model mirrors
  // the backend status machine and formats INTEGER MINOR UNITS (never a float, never an
  // LLM); it owns NO authority and never renders a PAID invoice.
  QUOTE_STATUS_LABEL,
  buildQuotesListViewModel,
  buildQuoteViewModel,
  buildInvoicesListViewModel,
  buildInvoiceViewModel,
  buildProjectOptionsForQuote,
  // STATE-12 ERP PRODUCTION CORE: work + deliverable projections. The view-model mirrors the
  // backend WORK status machine (production-vertical.ts) so the UI offers only legal moves;
  // it owns NO authority and never applies a transition locally.
  buildWorkListViewModel,
  buildDeliverablesListViewModel,
  buildProductionCounters,
  buildProductionSummaryViewModel,
} from "./cockpit-view-model.js";

const $ = (id) => document.getElementById(id);

/** The ONLY local state; it never overrides a real backend view. `authMode` is
 *  discovered from an actual login response (200 => edge ON; 404 => edge OFF). */
const session = {
  token: null,        // bearer, memory-only
  tenant: "",
  actor: "",
  scopes: [],
  authMode: null,     // "on" | "off" | null
  view: "dashboard",
  busy: false,
  selectedLeadId: null,
};

/* STATE-11 module-local UI state. It holds ONLY the draft line-builder and the currently
 * opened quote — no authority, no business truth (the backend owns all of it). */
let pendingQuoteLines = [];
let selectedQuoteId = null;
let selectedQuoteView = null;
let editingQuoteId = null;

/* STATE-12 module-local UI state. It holds ONLY the currently consulted project whose
 * production is shown — no authority, no business truth (the backend owns all of it). */
let selectedProductionProjectId = null;

/* ------------------------------- fetch helper ------------------------------ */
function authHeaders(extra = {}) {
  const h = { accept: "application/json", ...extra };
  if (session.token) h.authorization = `Bearer ${session.token}`;
  return h;
}

async function api(method, path, body) {
  const opts = { method, headers: authHeaders(body ? { "content-type": "application/json" } : {}), cache: "no-store" };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  return { status: res.status, body: data };
}

/* ------------------------------- status line ------------------------------- */
function setPhase(kind, text) {
  const dot = $("phase-dot");
  if (dot) dot.className = "kelyos-dot" + (kind === "ok" ? " ok" : kind === "warn" ? " warn" : kind === "err" ? " err" : "");
  const t = $("phase-text");
  if (t) t.textContent = text;
}

function setError(message) {
  const region = $("error-region");
  const text = $("error-text");
  if (text) text.textContent = message || "";
  if (region) region.hidden = !message;
}
function clearError() {
  setError("");
}

/* --------------------------------- views ---------------------------------- */
function showView(name) {
  session.view = name;
  for (const v of ["dashboard", "crm", "clients", "quotes", "invoices", "projects", "documents", "settings"]) {
    const el = $(`${v}-view`);
    if (el) el.hidden = v !== name;
  }
  for (const btn of document.querySelectorAll(".ck-navbtn")) {
    btn.setAttribute("aria-selected", String(btn.dataset.view === name));
  }
  if (name === "dashboard") loadDashboard();
  if (name === "crm") loadPipeline();
  // STATE-10 ERP CORE: the Clients view + the PROJECT drive (client association +
  // the tenant project list) all read back from real routes; nothing is invented.
  if (name === "clients") loadClients();
  // STATE-11 ERP COMMERCIAL CORE: Devis + Factures views, both read back from the real
  // /api/quotes + /api/invoices routes; nothing is invented or applied locally.
  if (name === "quotes") loadQuotes();
  if (name === "invoices") loadInvoices();
  if (name === "projects") { renderProjectDrive(); loadClientOptions(); renderProjectsList(); }
  if (name === "settings") loadSettings();
}

/* ------------------------------ authentication ---------------------------- */
async function login(e) {
  if (e) e.preventDefault();
  clearError();
  const tenantId = ($("login-tenant") ? $("login-tenant").value : "").trim();
  const actorId = ($("login-actor") ? $("login-actor").value : "").trim();
  const password = ($("login-password") ? $("login-password").value : "").trim();
  if (!tenantId || !actorId) { setError("A tenant and an operator are required."); return; }

  session.busy = true;
  setPhase("warn", "Signing in…");
  try {
    const res = await fetch("/api/auth/token", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      cache: "no-store",
      body: JSON.stringify({ tenantId, actorId, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 404) {
      // The edge identity is OFF on this deployment: fall back to the same
      // declared-tenant mode the existing /operator surface uses (docGuard inert).
      session.token = null;
      session.authMode = "off";
      session.tenant = tenantId;
      session.actor = actorId;
      session.scopes = [];
      onAuthenticated();
      const note = $("login-note");
      if (note) note.textContent = "Edge identity OFF on this server — operating in declared-tenant mode (backend still authoritative).";
      return;
    }
    if (!res.ok || !data.ok || !data.token) {
      session.busy = false;
      setPhase("err", "Sign-in failed");
      setError(formatError(res.status, data));
      return;
    }
    session.token = data.token;         // memory-only
    session.authMode = "on";
    session.tenant = data.tenantId || tenantId;
    session.actor = data.actorId || actorId;
    session.scopes = Array.isArray(data.scopes) ? data.scopes : [];
    onAuthenticated();
  } catch {
    session.busy = false;
    setPhase("err", "Backend unreachable");
    setError("Backend unreachable — no session was fabricated.");
  } finally {
    session.busy = false;
  }
}

function onAuthenticated() {
  const region = $("login-region");
  if (region) region.hidden = true;
  const idText = $("identity-text");
  if (idText) {
    const mode = session.authMode === "on" ? "authenticated" : "declared-tenant";
    idText.textContent = `${session.tenant} / ${session.actor} · ${mode}${session.scopes.length ? " · " + session.scopes.join(",") : ""}`;
  }
  const out = $("signout");
  if (out) out.hidden = false;
  setPhase("ok", "Signed in");
  showView("dashboard");
}

function signout() {
  session.token = null;
  session.authMode = null;
  session.tenant = "";
  session.actor = "";
  session.scopes = [];
  session.selectedLeadId = null;
  // STATE-11: drop the draft line-builder + opened quote when the operator signs out.
  pendingQuoteLines = [];
  selectedQuoteId = null;
  selectedQuoteView = null;
  editingQuoteId = null;
  // STATE-12: drop the opened production project when the operator signs out.
  selectedProductionProjectId = null;
  const region = $("login-region");
  if (region) region.hidden = false;
  const out = $("signout");
  if (out) out.hidden = true;
  const idText = $("identity-text");
  if (idText) idText.textContent = "not signed in";
  clearError();
  setPhase("", "Idle");
}

/* -------------------------------- dashboard -------------------------------- */
async function loadDashboard() {
  clearError();
  const capsEl = $("capabilities");
  if (!capsEl) return;
  setPhase("warn", "Loading status…");
  const res = await api("GET", "/api/hud");
  if (!res.status || res.status >= 400) {
    setPhase("err", "Status unavailable");
    setError(formatError(res.status, res.body));
    return;
  }
  const vm = buildDashboardViewModel(res.body);
  const note = buildPersistenceNote(res.body);
  const persist = $("persistence-note");
  if (persist) persist.textContent = note.text;
  const sysLine = $("system-line");
  if (sysLine) sysLine.textContent = vm.system ? `backend: ${vm.system.backend} · core: ${vm.system.coreState}` : "";
  capsEl.textContent = "";
  for (const row of vm.rows) {
    const li = document.createElement("li");
    li.className = "ck-cap";
    li.appendChild(capTop(row));
    const detail = document.createElement("span");
    detail.className = "ck-cap-detail";
    detail.textContent = row.detail;
    li.appendChild(detail);
    const source = document.createElement("span");
    source.className = "ck-cap-source";
    source.textContent = `source: ${row.source}`;
    li.appendChild(source);
    capsEl.appendChild(li);
  }
  setPhase("ok", "Status loaded");
  // STATE-10 ERP CORE: live counts from the real endpoints (only when signed in).
  loadErpCounts();
}

/** Populate the ERP-core panel with REAL counts read back from /api/crm/clients +
 *  /api/projects. It never invents a number and never upgrades the `erp` capability
 *  row above (that stays the honest server posture). Fail-soft: an unavailable
 *  endpoint simply omits that count rather than fabricating one. */
async function loadErpCounts() {
  const panel = $("erp-panel");
  const dl = $("erp-dl");
  if (!panel || !dl) return;
  if (!session.tenant) { panel.hidden = true; return; }
  const qs = `tenantId=${encodeURIComponent(session.tenant)}${session.actor ? `&actorId=${encodeURIComponent(session.actor)}` : ""}`;
  const [clientsRes, projectsRes, quotesRes, invoicesRes, prodRes] = await Promise.all([
    api("GET", `/api/crm/clients?${qs}`),
    api("GET", `/api/projects?${qs}`),
    api("GET", `/api/quotes?${qs}`),
    api("GET", `/api/invoices?${qs}`),
    api("GET", `/api/production/summary?${qs}`),
  ]);
  const clients = clientsRes.status < 400 && clientsRes.body && clientsRes.body.ok ? clientsRes.body.clients : [];
  const projects = projectsRes.status < 400 && projectsRes.body && projectsRes.body.ok ? projectsRes.body.projects : [];
  // STATE-11: real commercial counters (fail-soft — an unavailable endpoint reads as []).
  const quotes = quotesRes.status < 400 && quotesRes.body && quotesRes.body.ok ? quotesRes.body.quotes : [];
  const invoices = invoicesRes.status < 400 && invoicesRes.body && invoicesRes.body.ok ? invoicesRes.body.invoices : [];
  // STATE-12: real production counters (fail-soft; an unavailable endpoint reads as all-zero).
  const prodSummary = prodRes.status < 400 && prodRes.body && prodRes.body.ok ? prodRes.body.summary : null;
  const prodVm = buildProductionSummaryViewModel(prodSummary);
  const vm = buildErpDashboardViewModel({ clients, projects, quotes, invoices });
  panel.hidden = false;
  renderReadModel(dl, [
    ["Clients", vm.clients],
    ["Projects", vm.projects],
    ["Projects linked to a client", vm.projectsWithClient],
    ["Quotes (draft / sent / accepted)", `${vm.draftQuotes} / ${vm.sentQuotes} / ${vm.acceptedQuotes}`],
    ["Quotes total", vm.quotes],
    ["Invoices (issued — never paid)", vm.invoices],
    ["Production — active projects", prodVm.activeProjects],
    ["Production — work items (todo / in progress / done / blocked)", `${prodVm.totalWork} (${prodVm.todo} / ${prodVm.inProgress} / ${prodVm.done} / ${prodVm.blocked})`],
    ["Production — deliverables", prodVm.deliverables],
  ]);
}

function capTop(row) {
  const top = document.createElement("div");
  top.className = "ck-cap-top";
  const label = document.createElement("span");
  label.className = "ck-cap-label";
  label.textContent = row.label;
  top.appendChild(label);
  const state = document.createElement("span");
  state.className = "ck-cap-state";
  state.dataset.state = row.state;
  state.textContent = row.state;
  top.appendChild(state);
  return top;
}

/* ---------------------------------- CRM ---------------------------------- */
async function loadPipeline() {
  if (!session.tenant) return;
  clearError();
  const board = $("pipeline");
  if (!board) return;
  setPhase("warn", "Loading pipeline…");
  const qs = `tenantId=${encodeURIComponent(session.tenant)}${session.actor ? `&actorId=${encodeURIComponent(session.actor)}` : ""}`;
  const res = await api("GET", `/api/crm/pipeline?${qs}`);
  if (res.status >= 400 || !res.body.ok) {
    setPhase("err", "Pipeline unavailable");
    setError(formatError(res.status, res.body));
    board.textContent = "";
    return;
  }
  const vm = buildPipelineViewModel(res.body.pipeline);
  renderPipeline(board, vm);
  setPhase("ok", `Pipeline · ${vm.total} lead(s)`);
}

function renderPipeline(board, vm) {
  board.textContent = "";
  for (const stage of CRM_STAGES) {
    const col = document.createElement("div");
    col.className = "ck-col";
    const h = document.createElement("div");
    h.className = "ck-col-h";
    const label = document.createElement("span");
    label.textContent = STAGE_LABEL[stage];
    h.appendChild(label);
    const count = document.createElement("span");
    count.className = "ck-col-count";
    count.textContent = String(vm.columns[stage].length);
    h.appendChild(count);
    col.appendChild(h);

    const items = vm.columns[stage];
    if (items.length === 0) {
      const empty = document.createElement("div");
      empty.className = "ck-empty";
      empty.textContent = "— empty —";
      col.appendChild(empty);
    }
    for (const lead of items) {
      col.appendChild(leadChip(lead));
    }
    board.appendChild(col);
  }
}

function leadChip(lead) {
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "ck-lead-chip";
  const co = document.createElement("span");
  co.className = "co";
  co.textContent = asText(lead.company);
  const em = document.createElement("span");
  em.className = "em";
  const val = lead.value ? `${asText(lead.value)} ${asText(lead.currency || "")}`.trim() : "";
  em.textContent = [asText(lead.email), val].filter(Boolean).join(" · ");
  chip.append(co, em);
  chip.dataset.leadId = asText(lead.leadId);
  chip.addEventListener("click", () => openLead(lead.leadId));
  return chip;
}

async function createLead(e) {
  if (e) e.preventDefault();
  if (!session.tenant) { setError("Sign in first."); return; }
  clearError();
  const company = ($("lead-company") ? $("lead-company").value : "").trim();
  const email = ($("lead-email") ? $("lead-email").value : "").trim();
  const source = ($("lead-source") ? $("lead-source").value : "").trim();
  if (!company || !email || !source) { setError("Company, email and source are required."); return; }

  session.busy = true;
  setPhase("warn", "Creating lead…");
  const res = await api("POST", "/api/crm/leads", { tenantId: session.tenant, actorId: session.actor, company, email, source });
  session.busy = false;
  if (res.status >= 400 || !res.body.ok) {
    setPhase("err", "Create failed");
    setError(formatError(res.status, res.body));
    return;
  }
  const view = res.body.view;
  const msg = $("crm-message");
  if (msg) msg.textContent = `Created lead ${asText(view.company)} (${STAGE_LABEL[view.stage] || view.stage}).`;
  ["lead-company", "lead-email", "lead-source"].forEach((id) => { const el = $(id); if (el) el.value = ""; });
  await loadPipeline();
  openLead(view.leadId);
}

async function openLead(leadId) {
  if (!leadId) return;
  clearError();
  session.selectedLeadId = leadId;
  const qs = `tenantId=${encodeURIComponent(session.tenant)}${session.actor ? `&actorId=${encodeURIComponent(session.actor)}` : ""}`;
  const res = await api("GET", `/api/crm/leads/${encodeURIComponent(leadId)}?${qs}`);
  const detail = $("lead-detail");
  if (res.status >= 400 || !res.body.ok) {
    if (detail) detail.hidden = true;
    setError(formatError(res.status, res.body));
    return;
  }
  renderLeadDetail(res.body.view);
}

function renderLeadDetail(view) {
  const detail = $("lead-detail");
  if (detail) detail.hidden = false;
  const vm = buildLeadViewModel(view);
  const dl = $("lead-dl");
  if (dl && vm) {
    dl.textContent = "";
    for (const [label, value] of vm.pairs) {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = asText(value);
      dl.append(dt, dd);
    }
  }
  renderProof(view.proof);
  renderLeadActions(view.stage);
}

function renderProof(proof) {
  const region = $("proof-region");
  const vm = buildProofViewModel(proof);
  if (!region) return;
  if (!vm.available) { region.hidden = true; return; }
  region.hidden = false;
  const note = $("proof-note");
  if (note) note.textContent = vm.note;
  const dl = $("proof-dl");
  if (dl) {
    dl.textContent = "";
    for (const f of vm.fields) {
      const dt = document.createElement("dt");
      dt.textContent = f.label;
      const dd = document.createElement("dd");
      dd.textContent = asText(f.value);
      dl.append(dt, dd);
    }
  }
}

function renderLeadActions(stage) {
  const actionsEl = $("lead-actions");
  if (!actionsEl) return;
  actionsEl.textContent = "";
  const actions = legalActionsFor(stage);
  for (const action of actions) {
    if (action.kind === "advance") actionsEl.appendChild(buildAdvanceControl(action));
    else actionsEl.appendChild(buildConvertButton(action));
  }
}

// An advance that needs fields renders an inline input group + a confirm button.
function buildAdvanceControl(action) {
  const wrap = document.createElement("div");
  wrap.className = "ck-inline-wrap";
  const inputs = [];
  if (action.needs.length) {
    const inline = document.createElement("div");
    inline.className = "ck-inline";
    for (const need of action.needs) {
      const label = document.createElement("label");
      label.textContent = need;
      const input = document.createElement("input");
      input.type = need === "value" ? "number" : "text";
      input.dataset.need = need; // stable selector for the browser harness
      if (need === "currency") { input.maxLength = 3; input.placeholder = "EUR"; }
      if (need === "value") input.placeholder = "48000";
      inline.append(label, input);
      inputs.push({ need, input });
    }
    wrap.appendChild(inline);
  }
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "kelyos-btn advance";
  btn.dataset.action = `advance:${action.stage}`;
  btn.textContent = action.label;
  btn.addEventListener("click", async () => {
    const payload = { tenantId: session.tenant, actorId: session.actor, stage: action.stage };
    for (const { need, input } of inputs) payload[need] = need === "value" ? Number(input.value) : input.value.trim();
    await postCrmAction(`/api/crm/leads/${encodeURIComponent(session.selectedLeadId)}/advance`, payload, action.label);
  });
  wrap.appendChild(btn);
  return wrap;
}

function buildConvertButton(action) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "kelyos-btn " + (action.decision === "APPROVED" ? "approve" : "deny");
  btn.dataset.action = `convert:${action.decision}`;
  btn.textContent = action.label;
  btn.addEventListener("click", async () => {
    await postCrmAction(`/api/crm/leads/${encodeURIComponent(session.selectedLeadId)}/convert`, {
      tenantId: session.tenant,
      actorId: session.actor,
      decision: action.decision,
    }, action.label);
  });
  return btn;
}

async function postCrmAction(path, payload, label) {
  if (!session.tenant) { setError("Sign in first."); return; }
  clearError();
  session.busy = true;
  setPhase("warn", `${label}…`);
  const res = await api("POST", path, payload);
  session.busy = false;
  if (res.status >= 400 || !res.body.ok) {
    setPhase("err", `${label} rejected`);
    // Show the honest backend reason (illegal transition, approval gate, scope, etc.).
    setError(formatError(res.status, res.body));
    return;
  }
  renderLeadDetail(res.body.view);
  const msg = $("crm-message");
  if (msg) msg.textContent = `${label}: stage is now ${STAGE_LABEL[res.body.view.stage] || res.body.view.stage}.`;
  await loadPipeline();
}

/* ---------------------- STATE-10 ERP CORE: CLIENTS + PROJECT LIST ---------------------- */
// These are read-only projections of the SAME governed authorities (CRM + PROJECT).
// They own NO authority: every client + project + relation is read back from a real
// HTTP response (/api/crm/clients, /api/projects, /api/projects/:id). No client, no
// project and no link is ever fabricated here; all text goes through textContent.

/** Client id -> company label cache so a project row can name its client honestly. */
const clientNameCache = new Map();

async function loadClients() {
  if (!session.tenant) return;
  clearError();
  const list = $("clients-list");
  if (!list) return;
  setPhase("warn", "Loading clients…");
  const qs = `tenantId=${encodeURIComponent(session.tenant)}${session.actor ? `&actorId=${encodeURIComponent(session.actor)}` : ""}`;
  const res = await api("GET", `/api/crm/clients?${qs}`);
  if (res.status >= 400 || !res.body.ok) {
    setPhase("err", "Clients unavailable");
    setError(formatError(res.status, res.body));
    list.textContent = "";
    return;
  }
  const vm = buildClientsViewModel(res.body.clients);
  for (const row of vm.rows) clientNameCache.set(row.clientId, row.company || row.clientId);
  renderClients(list, vm);
  setPhase("ok", `Clients · ${vm.total} client(s)`);
}

function renderClients(list, vm) {
  list.textContent = "";
  if (vm.empty) {
    const empty = document.createElement("div");
    empty.className = "ck-empty";
    empty.textContent = "No client yet — convert an Opportunity to a Client in the CRM view.";
    list.appendChild(empty);
    return;
  }
  for (const c of vm.rows) {
    const card = document.createElement("div");
    card.className = "ck-client-card";
    card.dataset.clientId = c.clientId;
    const head = document.createElement("div");
    head.className = "ck-client-h";
    const co = document.createElement("span");
    co.className = "co";
    co.textContent = c.company || c.clientId;
    const cid = document.createElement("span");
    cid.className = "cid";
    cid.textContent = c.clientId;
    head.append(co, cid);
    card.appendChild(head);

    if (c.contractRef) {
      const cr = document.createElement("div");
      cr.className = "ck-help";
      cr.textContent = `Contract ref: ${c.contractRef}`;
      card.appendChild(cr);
    }

    const pj = document.createElement("div");
    pj.className = "ck-client-projects";
    const t = document.createElement("div");
    t.className = "t";
    t.textContent = `Projects (${c.projectCount})`;
    pj.appendChild(t);
    if (c.projects.length === 0) {
      const none = document.createElement("div");
      none.className = "ck-empty";
      none.textContent = "— none —";
      pj.appendChild(none);
    }
    for (const p of c.projects) {
      const row = document.createElement("div");
      row.className = "ck-project-row";
      const pid = document.createElement("span");
      pid.className = "pid";
      pid.textContent = p.projectId;
      const goal = document.createElement("span");
      goal.className = "goal";
      goal.textContent = p.goal || "—";
      const vs = document.createElement("span");
      vs.className = "vstate";
      vs.textContent = p.validationState;
      row.append(pid, goal, vs);
      pj.appendChild(row);
    }
    card.appendChild(pj);

    // STATE-11: the client's REAL quotes + invoices (already joined by the backend on
    // /api/crm/clients). An empty source honestly renders as "— none —"; nothing invented.
    card.appendChild(commercialSummaryCard("Quotes", c.quotes, (q) => `${q.quoteId} · ${q.status} · ${q.totalMinor} minor`));
    card.appendChild(commercialSummaryCard("Invoices", c.invoices, (i) => `${i.invoiceId} · ${i.status} · ${i.totalMinor} minor · ref ${i.internalRef}`));
    list.appendChild(card);
  }
}

/** A small, honest summary block for a client card: lists the real quotes or invoices
 *  attached to the client (rows come straight from the backend join). No data => a
 *  truthful "— none —"; it NEVER fabricates a commercial row. Amounts stay minor units. */
function commercialSummaryCard(title, rows, format) {
  const wrap = document.createElement("div");
  wrap.className = "ck-client-commercial";
  const t = document.createElement("div");
  t.className = "t";
  t.textContent = `${title} (${rows.length})`;
  wrap.appendChild(t);
  if (rows.length === 0) {
    const none = document.createElement("div");
    none.className = "ck-empty";
    none.textContent = "— none —";
    wrap.appendChild(none);
    return wrap;
  }
  for (const r of rows) {
    const row = document.createElement("div");
    row.className = "ck-commercial-row";
    row.dataset.entityId = r.quoteId || r.invoiceId || "";
    const span = document.createElement("span");
    span.textContent = format(r);
    row.appendChild(span);
    wrap.appendChild(row);
  }
  return wrap;
}

/** Fill the PROJECT drive's client association <select> with the tenant's CLIENTS.
 *  The option VALUE is the stable client id (never a name). */
async function loadClientOptions() {
  const sel = $("project-client");
  if (!sel || !session.tenant) return;
  const previous = sel.value;
  const qs = `tenantId=${encodeURIComponent(session.tenant)}${session.actor ? `&actorId=${encodeURIComponent(session.actor)}` : ""}`;
  const res = await api("GET", `/api/crm/clients?${qs}`);
  const clients = res.status < 400 && res.body && res.body.ok ? res.body.clients : [];
  const options = buildClientOptions(clients);
  sel.textContent = "";
  const none = document.createElement("option");
  none.value = "";
  none.textContent = "— No client —";
  sel.appendChild(none);
  for (const o of options) {
    clientNameCache.set(o.value, o.label);
    const opt = document.createElement("option");
    opt.value = o.value;
    opt.textContent = o.label;
    sel.appendChild(opt);
  }
  if (previous) sel.value = previous;
}

/** Render the tenant's PROJECT list (All projects) with the client association shown. */
async function renderProjectsList() {
  const box = $("projects-list");
  if (!box || !session.tenant) return;
  const msg = $("projects-list-message");
  if (msg) msg.textContent = "";
  const qs = `tenantId=${encodeURIComponent(session.tenant)}${session.actor ? `&actorId=${encodeURIComponent(session.actor)}` : ""}`;
  const res = await api("GET", `/api/projects?${qs}`);
  if (res.status >= 400 || !res.body.ok) {
    box.textContent = "";
    if (msg) msg.textContent = formatError(res.status, res.body);
    return;
  }
  const vm = buildProjectsListViewModel(res.body.projects);
  box.textContent = "";
  if (vm.empty) {
    const empty = document.createElement("div");
    empty.className = "ck-empty";
    empty.textContent = "No project yet — submit a requirement above.";
    box.appendChild(empty);
    return;
  }
  if (msg) msg.textContent = `${vm.total} project(s) in this tenant.`;
  for (const p of vm.rows) {
    const row = document.createElement("div");
    row.className = "ck-project-row";
    row.dataset.projectId = p.projectId;
    const pid = document.createElement("span");
    pid.className = "pid";
    pid.textContent = p.projectId;
    const goal = document.createElement("span");
    goal.className = "goal";
    goal.textContent = p.goal || "—";
    const vs = document.createElement("span");
    vs.className = "vstate";
    vs.textContent = p.validationState;
    row.append(pid, goal, vs);
    if (p.clientId) {
      const link = document.createElement("span");
      link.className = "clink";
      link.textContent = `client: ${clientNameCache.get(p.clientId) || p.clientId}`;
      row.appendChild(link);
    }
    box.appendChild(row);
  }
}

/* --------------------------- PROJECT / DOCUMENT --------------------------- */
// Consultation ONLY — these reuse the existing governed read routes and build no
// new capability, storage, or authority (§4.4/§4.5).
async function loadProject(e) {
  if (e) e.preventDefault();
  if (!session.tenant) { setError("Sign in first."); return; }
  clearError();
  const projectId = ($("project-id") ? $("project-id").value : "").trim();
  if (!projectId) { setError("A project id is required."); return; }
  setPhase("warn", "Loading project…");
  const qs = `tenantId=${encodeURIComponent(session.tenant)}${session.actor ? `&actorId=${encodeURIComponent(session.actor)}` : ""}`;
  const res = await api("GET", `/api/projects/${encodeURIComponent(projectId)}?${qs}`);
  if (res.status >= 400 || !res.body.ok) {
    setPhase("err", "Project unavailable");
    setError(formatError(res.status, res.body));
    const dl = $("project-dl"); if (dl) dl.textContent = "";
    // STATE-12: an unresolvable project hides its production panel (never a stale one).
    selectedProductionProjectId = null;
    const prodRegion = $("production-region"); if (prodRegion) prodRegion.hidden = true;
    return;
  }
  renderReadModel($("project-dl"), projectPairs(res.body.view));
  // STATE-10: show the associated client only when the backend resolved one.
  renderProjectClient(res.body.client);
  // STATE-12: opening a project reveals its PRODUCTION (real work + deliverables + counters).
  selectedProductionProjectId = res.body.view.projectId || projectId;
  await loadProduction(selectedProductionProjectId);
  setPhase("ok", "Project loaded");
}

/** Render (or hide) the associated-client block under a consulted project. Honest:
 *  an absent/unresolvable client simply hides the block — nothing is invented. */
function renderProjectClient(client) {
  const region = $("project-client-region");
  if (!region) return;
  const vm = buildProjectClientViewModel(client);
  if (!vm) { region.hidden = true; return; }
  region.hidden = false;
  renderReadModel($("project-client-dl"), vm.pairs);
}

async function loadDocument(e) {
  if (e) e.preventDefault();
  if (!session.tenant) { setError("Sign in first."); return; }
  clearError();
  const documentId = ($("document-id") ? $("document-id").value : "").trim();
  if (!documentId) { setError("A document id is required."); return; }
  setPhase("warn", "Loading document…");
  const qs = `tenantId=${encodeURIComponent(session.tenant)}${session.actor ? `&actorId=${encodeURIComponent(session.actor)}` : ""}`;
  const res = await api("GET", `/api/documents/${encodeURIComponent(documentId)}?${qs}`);
  if (res.status >= 400 || !res.body.ok) {
    setPhase("err", "Document unavailable");
    setError(formatError(res.status, res.body));
    const dl = $("document-dl"); if (dl) dl.textContent = "";
    return;
  }
  renderReadModel($("document-dl"), documentPairs(res.body.view));
  setPhase("ok", "Document loaded");
}

function projectPairs(v) {
  if (!v) return [];
  const pairs = [
    ["Project", v.projectId],
    ["Tenant", v.tenantId],
    ["Validation", v.validationState],
    ["Approval", v.approvalId || "—"],
    ["Artifact", v.artifact ? `${v.artifact.artifactId} · ${v.artifact.contentHash}` : "pending validation"],
    ["Execution run", v.executionRunId || "—"],
    ["Proof", v.proof ? (v.proof.finalized ? "finalized" : "pending") : "none"],
  ];
  return pairs;
}

function documentPairs(v) {
  if (!v) return [];
  return [
    ["Document", v.documentId],
    ["Tenant", v.tenantId],
    ["Validation", v.validationState],
    ["Approval", v.approvalId || "—"],
    ["Artifact", v.artifact ? `${v.artifact.artifactId} · ${v.artifact.contentHash}` : "pending validation"],
    ["Execution run", v.executionRunId || "—"],
    ["Proof", v.proof ? (v.proof.finalized ? "finalized" : "pending") : "none"],
  ];
}

function renderReadModel(dl, pairs) {
  if (!dl) return;
  dl.textContent = "";
  for (const [label, value] of pairs) {
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = asText(value);
    dl.append(dt, dd);
  }
}

/* ------------------------- PROJECT drive (STATE-09 absorbed) -------------------------
 * This is the FOUNDATION-43 operator flow folded into the cockpit. It reuses the
 * SAME governed /api/projects* routes and the SAME session identity (sign-in), so it
 * works with a bearer when the edge is ON and with the declared-tenant fallback when
 * OFF. It owns NO authority: every phase, proposal, decision, artifact and proof is
 * read back from a real HTTP response; all text goes through textContent, all links
 * through setAttribute. */
const projState = {
  view: null,
  submitting: false,
  error: null,
  backendAvailable: true,
  toolMeta: null,
  persistence: null,
  aiProvenance: null,
};

let projArtifactHrefLoaded = null;

function projSetError(message) {
  projState.error = message;
  projState.submitting = false;
  setError(message);
}
function projClearError() {
  projState.error = null;
  clearError();
}

function renderProjectDrive() {
  const phase = derivePhase(projState);
  const kind = phase === "ERROR" || phase === "BLOCKED" ? "err"
    : phase === "EXECUTED" || phase === "APPROVED" ? "ok"
      : phase === "IDLE" ? "" : "warn";
  setPhase(kind, PHASE_LABEL[phase] || phase);
  renderProposal(phase);
  renderArtifact();
  renderProjProof();
}

function renderProposal(phase) {
  const region = $("proposal-region");
  if (!region) return;
  const vm = buildProposalViewModel(projState.view, projState.toolMeta, projState.persistence, projState.aiProvenance);
  if (!vm) { region.hidden = true; return; }
  region.hidden = false;
  const pairs = [
    ["Project", vm.projectId],
    ["Tenant", vm.tenantId],
    ["Requirement", vm.requirement],
    ["Goal", vm.goal || "—"],
    ["State", vm.validationState],
    ["Approval", vm.approvalId || "—"],
    ["Tool risk", vm.riskLevel],
    ["Requires approval", vm.requiresApproval],
    ["Executed", vm.executed ? "yes · artifact bound" : "no · proposal only"],
    ["Artifact", vm.expectedArtifact ? `${vm.expectedArtifact.artifactId} · ${vm.expectedArtifact.contentHash}` : "pending human validation"],
    ["Persistence", vm.persistenceNote],
    ["Generation", vm.generationNote],
  ];
  if (projState.aiProvenance && projState.aiProvenance.aiGateway === "CALLED") {
    pairs.splice(9, 0,
      ["Proposal source", "governed local LLM (awaiting your validation)"],
      ["Model", asText(projState.aiProvenance.modelId)],
      ["Provider", asText(projState.aiProvenance.provider)],
    );
  }
  renderReadModel($("proposal-dl"), pairs);
  const decidable = canDecide(phase);
  const approve = $("approve");
  const reject = $("reject");
  if (approve) approve.disabled = !decidable || projState.submitting;
  if (reject) reject.disabled = !decidable || projState.submitting;
  const help = $("decide-help");
  if (help) {
    help.textContent = decidable
      ? "The decision is sent to the backend ApprovalStore — it is never applied locally."
      : "A decision is possible only while the proposal awaits validation.";
  }
}

function renderArtifact() {
  const region = $("artifact-region");
  if (!region) return;
  const links = buildArtifactLinks(projState.view);
  if (!links.ready) { region.hidden = true; return; }
  region.hidden = false;
  const art = projState.view && projState.view.artifact ? projState.view.artifact : { artifactId: "", contentHash: "" };
  renderReadModel($("artifact-dl"), [
    ["Artifact id", asText(art.artifactId)],
    ["Content hash", asText(art.contentHash)],
  ]);
  const linksEl = $("artifact-links");
  if (linksEl) {
    linksEl.textContent = "";
    const mk = (href, label) => {
      const a = document.createElement("a");
      a.setAttribute("href", href); // encoded href from the pure module
      a.setAttribute("target", "_blank");
      a.setAttribute("rel", "noopener noreferrer");
      a.textContent = label;
      return a;
    };
    linksEl.append(mk(links.markdown, "Markdown (raw)"), mk(links.html, "HTML (formatted)"));
    if (links.events) linksEl.append(mk(links.events, "Run events (JSON)"));
  }
  loadArtifactMarkdown(links.markdown);
}

async function loadArtifactMarkdown(href) {
  if (!href || projArtifactHrefLoaded === href) return;
  const pre = $("artifact-md");
  if (!pre) return;
  projArtifactHrefLoaded = href;
  pre.textContent = "Loading artifact…";
  try {
    const res = await fetch(href, { headers: authHeaders({ accept: "text/plain" }), cache: "no-store" });
    const text = await res.text();
    pre.textContent = res.ok ? text : `Artifact unavailable (HTTP ${res.status}).`;
  } catch {
    projArtifactHrefLoaded = null;
    pre.textContent = "Artifact could not be fetched — the backend is unreachable.";
  }
}

function renderProjProof() {
  const region = $("proj-proof-region");
  if (!region) return;
  const vm = buildProofViewModel(projState.view ? projState.view.proof : null);
  if (!vm.available) { region.hidden = true; return; }
  region.hidden = false;
  const note = $("proj-proof-note");
  if (note) note.textContent = vm.note;
  renderReadModel($("proj-proof-dl"), vm.fields.map((f) => [f.label, f.value]));
}

async function loadProjectContext() {
  try {
    const [hudRes, toolsRes] = await Promise.all([
      api("GET", "/api/hud"),
      api("GET", `/api/tools?tenantId=${encodeURIComponent(session.tenant)}`),
    ]);
    projState.backendAvailable = hudRes.status >= 200 && hudRes.status < 300 && toolsRes.status >= 200 && toolsRes.status < 300;
    if (hudRes.body && hudRes.body.persistence) projState.persistence = hudRes.body.persistence;
    const list = toolsRes.body && Array.isArray(toolsRes.body.tools) ? toolsRes.body.tools : [];
    projState.toolMeta = list.find((t) => t && t.id === "project.materialize") || null;
  } catch {
    projState.backendAvailable = false;
    projState.persistence = null;
    projState.toolMeta = null;
  }
}

async function submitProject(e) {
  if (e) e.preventDefault();
  if (!session.tenant) { setError("Sign in first."); return; }
  const requirement = ($("requirement") ? $("requirement").value : "").trim();
  if (!requirement) { setError("A requirement is required."); return; }
  // STATE-10 ERP CORE: optional CLIENT association — the value is a stable client id
  // (never a name). The backend validates it fail-closed against the tenant's CLIENTs.
  const clientId = ($("project-client") ? $("project-client").value : "").trim() || undefined;
  projState.aiProvenance = null;
  projClearError();
  projState.submitting = true;
  renderProjectDrive();
  await loadProjectContext();
  try {
    const res = await api("POST", "/api/projects", { tenantId: session.tenant, actorId: session.actor || undefined, requirement, clientId });
    if (res.status >= 400 || !res.body.ok) {
      projSetError(formatError(res.status, res.body));
    } else {
      projState.view = res.body.view || null;
      projState.backendAvailable = true;
      await renderProjectsList();
    }
  } catch {
    projState.backendAvailable = false;
    projSetError("Backend unreachable — no proposal was fabricated.");
  } finally {
    projState.submitting = false;
    renderProjectDrive();
  }
}

async function submitProjectWithAI() {
  if (!session.tenant) { setError("Sign in first."); return; }
  const requirement = ($("requirement") ? $("requirement").value : "").trim();
  if (!requirement) { setError("A requirement is required."); return; }
  projState.aiProvenance = null;
  projClearError();
  projState.submitting = true;
  renderProjectDrive();
  await loadProjectContext();
  try {
    const res = await api("POST", "/api/projects/propose", { tenantId: session.tenant, actorId: session.actor || undefined, requirement });
    if (res.status >= 400 || !res.body.ok || !res.body.view) {
      const reason = asText(res.body.reason) || asText(res.body.error) || "";
      projSetError(reason ? `Governed AI proposal unavailable (${reason}).` : `Governed AI proposal failed (HTTP ${res.status}).`);
      projState.aiProvenance = res.body.proposal && res.body.proposal.aiGateway === "CALLED" ? res.body.proposal : null;
    } else {
      projState.view = res.body.view;
      projState.aiProvenance = res.body.proposal || null;
      projState.backendAvailable = true;
    }
  } catch {
    projState.backendAvailable = false;
    projSetError("Backend unreachable — no AI proposal was fabricated.");
  } finally {
    projState.submitting = false;
    renderProjectDrive();
  }
}

async function decideProject(decision) {
  if (!projState.view || !projState.view.projectId) return;
  if (!session.actor) { setError("An operator (actor) is required to decide."); return; }
  projClearError();
  projState.submitting = true;
  renderProjectDrive();
  try {
    const pid = encodeURIComponent(asText(projState.view.projectId));
    const res = await api("POST", `/api/projects/${pid}/validate`, { tenantId: session.tenant, actorId: session.actor, decision });
    if (res.status >= 400 || !res.body.ok) {
      projSetError(formatError(res.status, res.body));
    } else {
      projState.view = res.body.view || null;
      await renderProjectsList();
    }
  } catch {
    projState.backendAvailable = false;
    projSetError("Backend unreachable — the decision was not applied.");
  } finally {
    projState.submitting = false;
    renderProjectDrive();
  }
}

/* --------------------------------- settings -------------------------------- */
// A secondary system panel: reuses the same honest /api/hud read model the dashboard
// and the (retired) home/control surface used. No new authority, no new projection.
async function loadSettings() {
  clearError();
  const res = await api("GET", "/api/hud");
  const idDl = $("settings-identity");
  if (idDl) {
    const mode = session.authMode === "on" ? "authenticated (edge bearer)" : session.authMode === "off" ? "declared-tenant (edge identity OFF)" : "not signed in";
    renderReadModel(idDl, [
      ["Tenant", session.tenant || "—"],
      ["Operator", session.actor || "—"],
      ["Identity mode", mode],
      ["Scopes", session.scopes.length ? session.scopes.join(", ") : "—"],
    ]);
  }
  if (res.status >= 400 || !res.body.ok) {
    setError(formatError(res.status, res.body));
    return;
  }
  const vm = buildDashboardViewModel(res.body);
  const sysDl = $("settings-system");
  if (sysDl) {
    const note = buildPersistenceNote(res.body);
    renderReadModel(sysDl, [
      ["Backend", vm.system ? vm.system.backend : "unknown"],
      ["Core state", vm.system ? vm.system.coreState : ""],
      ["Persistence", note.text],
      ["Authority", vm.system ? vm.system.authorityNote : ""],
    ]);
  }
  const caps = $("settings-capabilities");
  if (caps) {
    caps.textContent = "";
    for (const row of vm.rows) {
      const li = document.createElement("li");
      li.className = "ck-cap";
      li.appendChild(capTop(row));
      const detail = document.createElement("span");
      detail.className = "ck-cap-detail";
      detail.textContent = row.detail;
      li.appendChild(detail);
      caps.appendChild(li);
    }
  }
}

/* --------------------------------- wiring --------------------------------- */
/* ============================ STATE-11 COMMERCIAL CORE ============================
 * QUOTE (devis) + INVOICE (facture) surface. It owns NO authority: the status machine,
 * the money computation and the approval-gated acceptance all live in the backend. The UI
 * merely offers the legal actions (from the view-model, a faithful mirror of the backend),
 * sends them to the real routes and reads the result back. Amounts are entered in INTEGER
 * MINOR UNITS (cents) so no float ever touches money, and no invoice is ever shown as PAID.
 */

function commercialQs() {
  return `tenantId=${encodeURIComponent(session.tenant)}${session.actor ? `&actorId=${encodeURIComponent(session.actor)}` : ""}`;
}

/* ------------------------------- quote list -------------------------------- */
async function loadQuotes() {
  if (!session.tenant) return;
  clearError();
  const box = $("quotes-list");
  if (!box) return;
  setPhase("warn", "Loading quotes…");
  await loadQuoteClientOptions();
  const res = await api("GET", `/api/quotes?${commercialQs()}`);
  if (res.status >= 400 || !res.body.ok) {
    setPhase("err", "Quotes unavailable");
    const msg = $("quotes-message");
    if (msg) msg.textContent = formatError(res.status, res.body);
    box.textContent = "";
    return;
  }
  const vm = buildQuotesListViewModel(res.body.quotes);
  renderQuotes(box, vm);
  setPhase("ok", `Quotes · ${vm.total} quote(s)`);
}

function renderQuotes(box, vm) {
  box.textContent = "";
  const msg = $("quotes-message");
  if (vm.empty) {
    if (msg) msg.textContent = "";
    const empty = document.createElement("div");
    empty.className = "ck-empty";
    empty.textContent = "No quote yet — create a draft for one of your clients above.";
    box.appendChild(empty);
    return;
  }
  if (msg) msg.textContent = `${vm.total} quote(s) in this tenant.`;
  for (const q of vm.rows) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "ck-quote-row";
    row.dataset.quoteId = q.quoteId;
    const idEl = document.createElement("span"); idEl.className = "qid"; idEl.textContent = q.quoteId;
    const st = document.createElement("span"); st.className = "qstate"; st.dataset.state = q.status; st.textContent = q.statusLabel;
    const cl = document.createElement("span"); cl.className = "qcl"; cl.textContent = `client: ${clientNameCache.get(q.clientId) || q.clientId}`;
    const tot = document.createElement("span"); tot.className = "qtot"; tot.textContent = q.totalLabel;
    row.append(idEl, st, cl, tot);
    row.addEventListener("click", () => openQuote(q.quoteId));
    box.appendChild(row);
  }
}

/** Fill the quote-create client <select> with the tenant's CLIENTS (stable-id values). */
async function loadQuoteClientOptions() {
  const sel = $("quote-client");
  if (!sel || !session.tenant) return;
  const previous = sel.value;
  const res = await api("GET", `/api/crm/clients?${commercialQs()}`);
  const clients = res.status < 400 && res.body && res.body.ok ? res.body.clients : [];
  const options = buildClientOptions(clients);
  sel.textContent = "";
  const none = document.createElement("option");
  none.value = ""; none.textContent = "— Select a client —";
  sel.appendChild(none);
  for (const o of options) {
    clientNameCache.set(o.value, o.label);
    const opt = document.createElement("option");
    opt.value = o.value; opt.textContent = o.label;
    sel.appendChild(opt);
  }
  if (previous) sel.value = previous;
}

/* --------------------------- pending line builder --------------------------- */
function renderPendingLines() {
  const el = $("quote-pending-lines");
  if (!el) return;
  if (pendingQuoteLines.length === 0) { el.textContent = "No lines yet."; return; }
  const parts = pendingQuoteLines.map((l, i) =>
    `${i + 1}. ${l.description} · qty ${l.quantity} × ${l.unitPriceMinor} = ${l.quantity * l.unitPriceMinor}`);
  const total = pendingQuoteLines.reduce((s, l) => s + l.quantity * l.unitPriceMinor, 0);
  el.textContent = `${parts.join("  |  ")}  →  total ${total} minor units`;
}

function addPendingLine() {
  const description = ($("line-description") ? $("line-description").value : "").trim();
  const quantity = Number($("line-quantity") ? $("line-quantity").value : "");
  const unitPriceMinor = Number($("line-price") ? $("line-price").value : "");
  const msg = $("quotes-message");
  if (!description) { if (msg) msg.textContent = "A line needs a description."; return; }
  if (!Number.isSafeInteger(quantity) || quantity <= 0) { if (msg) msg.textContent = "Quantity must be a positive whole number."; return; }
  if (!Number.isSafeInteger(unitPriceMinor) || unitPriceMinor < 0) { if (msg) msg.textContent = "Unit price must be a whole number of minor units (≥ 0)."; return; }
  if (msg) msg.textContent = "";
  pendingQuoteLines.push({ description, quantity, unitPriceMinor });
  const d = $("line-description"); if (d) d.value = "";
  const q = $("line-quantity"); if (q) q.value = "1";
  const p = $("line-price"); if (p) p.value = "0";
  renderPendingLines();
}

async function submitQuote(e) {
  if (e) e.preventDefault();
  if (!session.tenant) { setError("Sign in first."); return; }
  clearError();
  const msg = $("quotes-message");
  const clientId = ($("quote-client") ? $("quote-client").value : "").trim();
  const title = ($("quote-title") ? $("quote-title").value : "").trim();
  const currency = ($("quote-currency") ? $("quote-currency").value : "").trim().toUpperCase();
  if (!clientId) { if (msg) msg.textContent = "Select a client."; return; }
  if (!title) { if (msg) msg.textContent = "A title is required."; return; }
  if (pendingQuoteLines.length === 0) { if (msg) msg.textContent = "Add at least one line."; return; }

  const wasEditing = editingQuoteId;
  session.busy = true;
  setPhase("warn", wasEditing ? "Updating draft quote…" : "Creating draft quote…");
  const payload = {
    tenantId: session.tenant,
    actorId: session.actor,
    clientId,
    title,
    currency: currency || "EUR",
    lines: pendingQuoteLines.map((l) => ({ description: l.description, quantity: l.quantity, unitPriceMinor: l.unitPriceMinor })),
  };
  const res = wasEditing
    ? await api("PATCH", `/api/quotes/${encodeURIComponent(wasEditing)}`, payload)
    : await api("POST", "/api/quotes", payload);
  session.busy = false;
  if (res.status >= 400 || !res.body.ok) {
    setPhase("err", "Quote failed");
    if (msg) msg.textContent = formatError(res.status, res.body);
    return;
  }
  const view = res.body.view;
  const openedId = view && view.quoteId ? view.quoteId : wasEditing;
  if (msg) msg.textContent = `${wasEditing ? "Updated" : "Created"} draft quote ${asText(openedId)}.`;
  pendingQuoteLines = [];
  editingQuoteId = null;
  const tt = $("quote-title"); if (tt) tt.value = "";
  renderPendingLines();
  await loadQuotes();
  openQuote(openedId);
}

/* ------------------------------ quote detail ------------------------------- */
async function openQuote(quoteId) {
  if (!quoteId) return;
  selectedQuoteId = quoteId;
  const res = await api("GET", `/api/quotes/${encodeURIComponent(quoteId)}?${commercialQs()}`);
  const detail = $("quote-detail");
  if (res.status >= 400 || !res.body.ok) {
    if (detail) detail.hidden = true;
    const msg = $("quotes-message");
    if (msg) msg.textContent = formatError(res.status, res.body);
    return;
  }
  selectedQuoteView = res.body.view;
  renderQuoteDetail(res.body.view);
}

function renderQuoteDetail(view) {
  const vm = buildQuoteViewModel(view);
  const detail = $("quote-detail");
  if (!vm) { if (detail) detail.hidden = true; return; }
  if (detail) detail.hidden = false;
  renderReadModel($("quote-dl"), vm.pairs);
  const linesBox = $("quote-lines");
  if (linesBox) {
    linesBox.textContent = "";
    if (vm.lines.length === 0) {
      const none = document.createElement("div"); none.className = "ck-empty"; none.textContent = "— no lines —";
      linesBox.appendChild(none);
    }
    for (const l of vm.lines) {
      const row = document.createElement("div"); row.className = "ck-quote-line";
      const d = document.createElement("span"); d.className = "ld"; d.textContent = l.description;
      const q = document.createElement("span"); q.className = "lq"; q.textContent = `qty ${l.quantity}`;
      const up = document.createElement("span"); up.className = "lu"; up.textContent = l.unitPriceLabel;
      const lt = document.createElement("span"); lt.className = "lt"; lt.textContent = l.lineTotalLabel;
      row.append(d, q, up, lt);
      linesBox.appendChild(row);
    }
  }
  renderQuoteProof(vm.proof);
  renderQuoteActions(vm);
}

function renderQuoteProof(proof) {
  const region = $("quote-proof-region");
  if (!region) return;
  const vm = buildProofViewModel(proof);
  if (!vm.available) { region.hidden = true; return; }
  region.hidden = false;
  const note = $("quote-proof-note"); if (note) note.textContent = vm.note;
  renderReadModel($("quote-proof-dl"), vm.fields.map((f) => [f.label, f.value]));
}

function quoteActionBtn(action, handler) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "kelyos-btn ck-quote-action";
  btn.dataset.action = action.kind;
  btn.textContent = action.label;
  btn.addEventListener("click", handler);
  return btn;
}

function renderQuoteActions(vm) {
  const actionsEl = $("quote-actions");
  const decision = $("quote-decision");
  const assoc = $("quote-associate");
  if (actionsEl) actionsEl.textContent = "";
  if (decision) decision.hidden = true;
  if (assoc) assoc.hidden = true;
  for (const action of vm.actions) {
    switch (action.kind) {
      case "edit":
        if (actionsEl) actionsEl.appendChild(quoteActionBtn(action, () => startEditDraft(vm)));
        break;
      case "send":
        if (actionsEl) actionsEl.appendChild(quoteActionBtn(action, () => postQuoteVerb("send", {}, "Sent")));
        break;
      case "expire":
        if (actionsEl) actionsEl.appendChild(quoteActionBtn(action, () => postQuoteVerb("expire", {}, "Expired")));
        break;
      case "decide":
        if (decision) decision.hidden = false;
        break;
      case "associate":
        if (assoc) { assoc.hidden = false; loadAssociateOptions(vm.clientId); }
        break;
      case "invoice":
        if (actionsEl) actionsEl.appendChild(quoteActionBtn(action, () => issueInvoice(vm)));
        break;
    }
  }
}

/** Reopen a DRAFT quote in the builder for editing (submit then sends a PATCH). */
function startEditDraft(vm) {
  const raw = selectedQuoteView;
  if (!raw) return;
  editingQuoteId = raw.quoteId;
  const tt = $("quote-title"); if (tt) tt.value = asText(raw.title);
  const cur = $("quote-currency"); if (cur) cur.value = asText(raw.currency);
  const sel = $("quote-client"); if (sel) sel.value = raw.clientId;
  pendingQuoteLines = (Array.isArray(raw.lines) ? raw.lines : []).map((l) => ({ description: l.description, quantity: l.quantity, unitPriceMinor: l.unitPriceMinor }));
  renderPendingLines();
  const msg = $("quotes-message");
  if (msg) msg.textContent = `Editing draft ${asText(raw.quoteId)} — adjust the lines, then “Create draft quote” saves the changes.`;
}

async function postQuoteVerb(verb, extra, label) {
  if (!selectedQuoteId) return;
  const msg = $("quotes-message");
  if (msg) msg.textContent = "";
  const res = await api("POST", `/api/quotes/${encodeURIComponent(selectedQuoteId)}/${verb}`, { tenantId: session.tenant, actorId: session.actor, ...extra });
  if (res.status >= 400 || !res.body.ok) { if (msg) msg.textContent = formatError(res.status, res.body); return; }
  const st = res.body.view.status;
  if (msg) msg.textContent = `${label} — quote ${QUOTE_STATUS_LABEL[st] || st}.`;
  await loadQuotes();
  openQuote(selectedQuoteId);
}

/** The SENT -> ACCEPTED / REJECTED commitment. The decision is sent to the backend
 *  ApprovalStore; APPROVED runs the governed acceptance tool and yields a real proof. */
async function decideQuoteAction(decision) {
  if (!selectedQuoteId) return;
  const msg = $("quotes-message");
  if (msg) msg.textContent = "";
  const res = await api("POST", `/api/quotes/${encodeURIComponent(selectedQuoteId)}/decide`, { tenantId: session.tenant, actorId: session.actor, decision });
  if (res.status >= 400 || !res.body.ok) { if (msg) msg.textContent = formatError(res.status, res.body); return; }
  const st = res.body.view.status;
  if (msg) msg.textContent = `Decision recorded — quote ${QUOTE_STATUS_LABEL[st] || st}.`;
  await loadQuotes();
  openQuote(selectedQuoteId);
}

async function loadAssociateOptions(clientId) {
  const sel = $("associate-project");
  if (!sel || !session.tenant) return;
  const res = await api("GET", `/api/projects?${commercialQs()}`);
  const projects = res.status < 400 && res.body && res.body.ok ? res.body.projects : [];
  const options = buildProjectOptionsForQuote(projects, clientId);
  sel.textContent = "";
  const none = document.createElement("option"); none.value = ""; none.textContent = "— Select a project —";
  sel.appendChild(none);
  for (const o of options) { const opt = document.createElement("option"); opt.value = o.value; opt.textContent = o.label; sel.appendChild(opt); }
}

async function associateProject() {
  const sel = $("associate-project");
  const projectId = sel ? sel.value : "";
  const msg = $("quotes-message");
  if (!selectedQuoteId) return;
  if (!projectId) { if (msg) msg.textContent = "Select a project to associate."; return; }
  if (msg) msg.textContent = "";
  const res = await api("POST", `/api/quotes/${encodeURIComponent(selectedQuoteId)}/associate-project`, { tenantId: session.tenant, actorId: session.actor, projectId });
  if (res.status >= 400 || !res.body.ok) { if (msg) msg.textContent = formatError(res.status, res.body); return; }
  if (msg) msg.textContent = "Project associated with the accepted quote.";
  await loadQuotes();
  openQuote(selectedQuoteId);
}

async function issueInvoice(vm) {
  const msg = $("quotes-message");
  if (msg) msg.textContent = "";
  const res = await api("POST", "/api/invoices", { tenantId: session.tenant, actorId: session.actor, quoteId: vm.quoteId });
  if (res.status >= 400 || !res.body.ok) { if (msg) msg.textContent = formatError(res.status, res.body); return; }
  const invoiceId = res.body.view.invoiceId;
  if (msg) msg.textContent = `Invoice ${asText(invoiceId)} issued — ISSUED, not paid (STATE-11 integrates no payment system).`;
  await loadQuotes();
  openQuote(vm.quoteId);
}

/* -------------------------------- invoices -------------------------------- */
async function loadInvoices() {
  if (!session.tenant) return;
  clearError();
  const box = $("invoices-list");
  if (!box) return;
  setPhase("warn", "Loading invoices…");
  const res = await api("GET", `/api/invoices?${commercialQs()}`);
  if (res.status >= 400 || !res.body.ok) {
    setPhase("err", "Invoices unavailable");
    const msg = $("invoices-message"); if (msg) msg.textContent = formatError(res.status, res.body);
    box.textContent = "";
    return;
  }
  const vm = buildInvoicesListViewModel(res.body.invoices);
  renderInvoices(box, vm);
  setPhase("ok", `Invoices · ${vm.total} invoice(s)`);
}

function renderInvoices(box, vm) {
  box.textContent = "";
  const msg = $("invoices-message");
  if (vm.empty) {
    if (msg) msg.textContent = "";
    const empty = document.createElement("div"); empty.className = "ck-empty";
    empty.textContent = "No invoice yet — an invoice appears once an accepted quote is linked to a project.";
    box.appendChild(empty);
    return;
  }
  if (msg) msg.textContent = `${vm.total} invoice(s) in this tenant.`;
  for (const i of vm.rows) {
    const row = document.createElement("button");
    row.type = "button"; row.className = "ck-invoice-row"; row.dataset.invoiceId = i.invoiceId;
    const idEl = document.createElement("span"); idEl.className = "iid"; idEl.textContent = i.invoiceId;
    const st = document.createElement("span"); st.className = "istate"; st.dataset.state = i.status; st.textContent = i.statusLabel;
    const cl = document.createElement("span"); cl.className = "icl"; cl.textContent = `client: ${clientNameCache.get(i.clientId) || i.clientId}`;
    const tot = document.createElement("span"); tot.className = "itot"; tot.textContent = i.totalLabel;
    const ref = document.createElement("span"); ref.className = "iref"; ref.textContent = `ref (internal): ${i.internalRef}`;
    row.append(idEl, st, cl, tot, ref);
    row.addEventListener("click", () => openInvoice(i.invoiceId));
    box.appendChild(row);
  }
}

async function openInvoice(invoiceId) {
  if (!invoiceId) return;
  const res = await api("GET", `/api/invoices/${encodeURIComponent(invoiceId)}?${commercialQs()}`);
  const detail = $("invoice-detail");
  if (res.status >= 400 || !res.body.ok) {
    if (detail) detail.hidden = true;
    const msg = $("invoices-message"); if (msg) msg.textContent = formatError(res.status, res.body);
    return;
  }
  const vm = buildInvoiceViewModel(res.body.view);
  if (!vm) { if (detail) detail.hidden = true; return; }
  if (detail) detail.hidden = false;
  renderReadModel($("invoice-dl"), vm.pairs);
  const linesBox = $("invoice-lines");
  if (linesBox) {
    linesBox.textContent = "";
    for (const l of vm.lines) {
      const row = document.createElement("div"); row.className = "ck-quote-line";
      const d = document.createElement("span"); d.className = "ld"; d.textContent = l.description;
      const q = document.createElement("span"); q.className = "lq"; q.textContent = `qty ${l.quantity}`;
      const lt = document.createElement("span"); lt.className = "lt"; lt.textContent = l.lineTotalLabel;
      row.append(d, q, lt);
      linesBox.appendChild(row);
    }
  }
}

/* ------------------------- STATE-12 ERP PRODUCTION CORE -------------------------
 * A thin driver for the production panel integrated into the PROJECTS view. It owns NO
 * authority and applies NOTHING locally: every work, transition and deliverable is sent to
 * the real governed routes and read back. The legal transitions come from the backend via the
 * view-model (legalWorkActionsFor mirrors production-vertical.ts isLegalWorkTransition); a
 * DONE work simply offers no button. Money is out of scope here (§30: STATE-12 never touches
 * the STATE-11 financial logic). */
function prodQs() {
  return `tenantId=${encodeURIComponent(session.tenant)}${session.actor ? `&actorId=${encodeURIComponent(session.actor)}` : ""}`;
}

async function loadProduction(projectId) {
  const region = $("production-region");
  if (!region) return;
  if (!session.tenant || !projectId) { region.hidden = true; return; }
  region.hidden = false;
  selectedProductionProjectId = projectId;
  const msg = $("production-message");
  if (msg) msg.textContent = "";
  const [workRes, dlvRes] = await Promise.all([
    api("GET", `/api/projects/${encodeURIComponent(projectId)}/work-items?${prodQs()}`),
    api("GET", `/api/projects/${encodeURIComponent(projectId)}/deliverables?${prodQs()}`),
  ]);
  if (workRes.status >= 400 || !workRes.body.ok) {
    if (msg) msg.textContent = formatError(workRes.status, workRes.body);
  }
  const workVm = buildWorkListViewModel(workRes.status < 400 && workRes.body && workRes.body.ok ? workRes.body.work : []);
  const dlvVm = buildDeliverablesListViewModel(dlvRes.status < 400 && dlvRes.body && dlvRes.body.ok ? dlvRes.body.deliverables : []);
  const counters = buildProductionCounters(
    workRes.status < 400 && workRes.body && workRes.body.ok ? workRes.body.work : [],
    dlvRes.status < 400 && dlvRes.body && dlvRes.body.ok ? dlvRes.body.deliverables : [],
  );
  renderReadModel($("prod-counters"), [
    ["Work items", counters.total],
    ["Done", counters.done],
    ["In progress", counters.inProgress],
    ["To do", counters.todo],
    ["Blocked", counters.blocked],
    ["Deliverables", counters.deliverables],
  ]);
  renderWorkList($("work-list"), workVm);
  renderDeliverablesList($("deliverables-list"), dlvVm);
  loadDeliverableWorkOptions(workVm);
}

function renderWorkList(box, vm) {
  if (!box) return;
  box.textContent = "";
  if (vm.empty) {
    const empty = document.createElement("div");
    empty.className = "ck-empty";
    empty.textContent = "No work item yet — add the first unit of production work above.";
    box.appendChild(empty);
    return;
  }
  for (const w of vm.rows) {
    const row = document.createElement("div");
    row.className = "ck-work-row";
    row.dataset.workId = w.workId;
    const title = document.createElement("span"); title.className = "wt"; title.textContent = w.title;
    const st = document.createElement("span"); st.className = "wstate"; st.dataset.state = w.status; st.textContent = w.statusLabel;
    row.append(title, st);
    if (w.detail) { const dt = document.createElement("span"); dt.className = "wd"; dt.textContent = w.detail; row.appendChild(dt); }
    const actions = document.createElement("span"); actions.className = "ck-work-actions";
    for (const a of w.actions) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "kelyos-btn";
      btn.dataset.workId = w.workId;
      btn.dataset.to = a.to;
      btn.textContent = a.label;
      btn.addEventListener("click", () => transitionWorkItem(w.workId, a.to));
      actions.appendChild(btn);
    }
    row.appendChild(actions);
    box.appendChild(row);
  }
}

function renderDeliverablesList(box, vm) {
  if (!box) return;
  box.textContent = "";
  if (vm.empty) {
    const empty = document.createElement("div");
    empty.className = "ck-empty";
    empty.textContent = "No deliverable yet — reference a real result produced by this project.";
    box.appendChild(empty);
    return;
  }
  for (const d of vm.rows) {
    const row = document.createElement("div");
    row.className = "ck-deliverable-row";
    row.dataset.deliverableId = d.deliverableId;
    const label = document.createElement("span"); label.className = "dl"; label.textContent = d.label;
    const kind = document.createElement("span"); kind.className = "dk"; kind.textContent = d.kind;
    row.append(label, kind);
    if (d.reference) { const ref = document.createElement("span"); ref.className = "dr"; ref.textContent = d.reference; row.appendChild(ref); }
    if (d.workId) { const wl = document.createElement("span"); wl.className = "dw"; wl.textContent = `from work: ${d.workId}`; row.appendChild(wl); }
    box.appendChild(row);
  }
}

/** Populate the deliverable "from work item" dropdown with the project's CURRENT real work
 *  (read back). It never invents an option; a work that does not exist is not offered. */
function loadDeliverableWorkOptions(workVm) {
  const sel = $("dlv-work");
  if (!sel) return;
  sel.textContent = "";
  const none = document.createElement("option");
  none.value = "";
  none.textContent = "— None —";
  sel.appendChild(none);
  for (const w of workVm.rows) {
    const opt = document.createElement("option");
    opt.value = w.workId;
    opt.textContent = `${w.title} · ${w.statusLabel}`;
    sel.appendChild(opt);
  }
}

async function addWorkItem(e) {
  if (e) e.preventDefault();
  if (!session.tenant) { setError("Sign in first."); return; }
  const projectId = selectedProductionProjectId;
  if (!projectId) { setError("Open a project first — a work item belongs to exactly one project."); return; }
  const title = ($("wi-title") ? $("wi-title").value : "").trim();
  if (!title) { setError("A work title is required."); return; }
  const detail = ($("wi-detail") ? $("wi-detail").value : "").trim();
  clearError();
  setPhase("warn", "Creating work item…");
  const res = await api("POST", `/api/projects/${encodeURIComponent(projectId)}/work-items`, {
    tenantId: session.tenant,
    actorId: session.actor || "operator",
    title,
    detail: detail || null,
  });
  if (res.status >= 400 || !res.body.ok) {
    setPhase("err", "Work item refused");
    const msg = $("production-message"); if (msg) msg.textContent = formatError(res.status, res.body);
    setError(formatError(res.status, res.body));
    return;
  }
  if ($("wi-title")) $("wi-title").value = "";
  if ($("wi-detail")) $("wi-detail").value = "";
  setPhase("ok", "Work item created");
  await loadProduction(projectId);
}

/** The backend owns the machine: the transition is SENT to the governed route. An illegal move
 *  is refused fail-closed and the honest reason is surfaced — never applied locally (§22). */
async function transitionWorkItem(workId, to) {
  if (!session.tenant || !workId || !to) return;
  clearError();
  setPhase("warn", "Transitioning work…");
  const res = await api("POST", `/api/work-items/${encodeURIComponent(workId)}/transition`, {
    tenantId: session.tenant,
    actorId: session.actor || "operator",
    to,
  });
  if (res.status >= 400 || !res.body.ok) {
    setPhase("err", "Transition refused");
    const msg = $("production-message"); if (msg) msg.textContent = formatError(res.status, res.body);
    setError(formatError(res.status, res.body));
    return;
  }
  setPhase("ok", `Work · ${res.body.view.status}`);
  await loadProduction(selectedProductionProjectId);
}

async function addDeliverable(e) {
  if (e) e.preventDefault();
  if (!session.tenant) { setError("Sign in first."); return; }
  const projectId = selectedProductionProjectId;
  if (!projectId) { setError("Open a project first — a deliverable belongs to exactly one project."); return; }
  const label = ($("dlv-label") ? $("dlv-label").value : "").trim();
  if (!label) { setError("A deliverable label is required."); return; }
  const kind = ($("dlv-kind") ? $("dlv-kind").value : "").trim();
  const reference = ($("dlv-reference") ? $("dlv-reference").value : "").trim();
  const workId = ($("dlv-work") ? $("dlv-work").value : "").trim();
  clearError();
  setPhase("warn", "Creating deliverable…");
  const res = await api("POST", `/api/projects/${encodeURIComponent(projectId)}/deliverables`, {
    tenantId: session.tenant,
    actorId: session.actor || "operator",
    label,
    kind: kind || null,
    reference: reference || null,
    workId: workId || null,
  });
  if (res.status >= 400 || !res.body.ok) {
    setPhase("err", "Deliverable refused");
    const msg = $("production-message"); if (msg) msg.textContent = formatError(res.status, res.body);
    setError(formatError(res.status, res.body));
    return;
  }
  if ($("dlv-label")) $("dlv-label").value = "";
  if ($("dlv-kind")) $("dlv-kind").value = "";
  if ($("dlv-reference")) $("dlv-reference").value = "";
  setPhase("ok", "Deliverable created");
  await loadProduction(projectId);
}

function init() {
  const loginForm = $("login-form");
  if (loginForm) loginForm.addEventListener("submit", login);
  const signoutBtn = $("signout");
  if (signoutBtn) signoutBtn.addEventListener("click", signout);

  for (const btn of document.querySelectorAll(".ck-navbtn")) {
    btn.addEventListener("click", () => {
      if (!session.tenant) { setError("Sign in first."); return; }
      showView(btn.dataset.view);
    });
  }

  const leadForm = $("lead-form");
  if (leadForm) leadForm.addEventListener("submit", createLead);
  const refresh = $("pipeline-refresh");
  if (refresh) refresh.addEventListener("click", loadPipeline);

  const projForm = $("project-form");
  if (projForm) projForm.addEventListener("submit", loadProject);
  const docForm = $("document-form");
  if (docForm) docForm.addEventListener("submit", loadDocument);

  // STATE-10 ERP CORE: Clients view + tenant project list refresh controls.
  const clientsRefresh = $("clients-refresh");
  if (clientsRefresh) clientsRefresh.addEventListener("click", loadClients);
  const projectsRefresh = $("projects-refresh");
  if (projectsRefresh) projectsRefresh.addEventListener("click", renderProjectsList);

  // STATE-11 ERP COMMERCIAL CORE: Devis + Factures controls. Every action is sent to the
  // real governed route; the controller applies nothing locally.
  const quoteForm = $("quote-form");
  if (quoteForm) quoteForm.addEventListener("submit", submitQuote);
  const lineAdd = $("line-add");
  if (lineAdd) lineAdd.addEventListener("click", addPendingLine);
  const quotesRefresh = $("quotes-refresh");
  if (quotesRefresh) quotesRefresh.addEventListener("click", () => { pendingQuoteLines = []; editingQuoteId = null; renderPendingLines(); loadQuotes(); });
  const invoicesRefresh = $("invoices-refresh");
  if (invoicesRefresh) invoicesRefresh.addEventListener("click", loadInvoices);
  const quoteApprove = $("quote-approve");
  if (quoteApprove) quoteApprove.addEventListener("click", () => decideQuoteAction("APPROVED"));
  const quoteReject = $("quote-reject");
  if (quoteReject) quoteReject.addEventListener("click", () => decideQuoteAction("DENIED"));
  const associateSubmit = $("associate-submit");
  if (associateSubmit) associateSubmit.addEventListener("click", associateProject);

  // STATE-12 ERP PRODUCTION CORE: work + deliverable controls. Every action is sent to the real
  // governed route (project-anchored); the controller applies no transition locally.
  const workForm = $("work-form");
  if (workForm) workForm.addEventListener("submit", addWorkItem);
  const dlvForm = $("deliverable-form");
  if (dlvForm) dlvForm.addEventListener("submit", addDeliverable);
  const productionRefresh = $("production-refresh");
  if (productionRefresh) productionRefresh.addEventListener("click", () => { if (selectedProductionProjectId) loadProduction(selectedProductionProjectId); });

  // PROJECT drive wiring (STATE-09 absorbed operator flow).
  const askForm = $("ask-form");
  if (askForm) askForm.addEventListener("submit", submitProject);
  const aiSubmit = $("ai-submit");
  if (aiSubmit) aiSubmit.addEventListener("click", () => submitProjectWithAI());
  const approveBtn = $("approve");
  if (approveBtn) approveBtn.addEventListener("click", () => decideProject("APPROVED"));
  const rejectBtn = $("reject");
  if (rejectBtn) rejectBtn.addEventListener("click", () => decideProject("DENIED"));

  // Discovery of the runtime posture (honest persistence line) before any login.
  api("GET", "/api/hud").then(({ body }) => {
    const persist = $("persistence-note");
    if (persist && body && body.ok) persist.textContent = buildPersistenceNote(body).text;
  }).catch(() => { /* offline: leave the line empty, never a fake state */ });

  setPhase("", "Idle — sign in to begin");
}

if (typeof document !== "undefined" && document.getElementById("login-form")) {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
}
