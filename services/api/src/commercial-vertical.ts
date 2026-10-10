// services/api/commercial-vertical — STATE-11 ERP COMMERCIAL CORE (DEVIS -> FACTURATION).
//
// The first real commercial cycle built on top of the proven ERP_CORE (STATE-10):
//   CLIENT -> DEVIS(quote) -> ACCEPTATION -> PROJECT -> FACTURATION(invoice)
//
// It is a genuine business vertical, NOT a new authority and NOT a "universal ERP
// manager" (§5/§21): it reuses EXACTLY the same generic authorities the CRM (STATE-07),
// PROJECT (F41) and DOCUMENT (F50) slices reuse — the injected ToolPlaneOperator for
// the tool plane, the injected DataStorePort for persistence, RunRegistry for the
// governed run, ApprovalStore for the human gate, and the single generic spine door
// (execution-spine) for the ExecutionProof. It constructs no parallel authority.
//
// WHY A NEW RUNTIME VERTICAL AND NOT THE F25 COMMERCIAL ENVELOPE (§3/§22 inspection):
//   packages/contracts/src/business.ts already ships a QUOTE|ORDER|INVOICE envelope
//   type, but it EXPLICITLY forbids pricing/money ("AUCUN
//   pricing engine") and implements NO state transition ("NO transition is implemented
//   in F25"). STATE-11 §6 MANDATES a deterministic money model and §7 a status machine,
//   so that contract is insufficient AND has zero runtime consumers. Following the
//   crm-lead precedent, a quote/invoice here is a governed RUN RECORD (RunRow.result,
//   discriminated by `recordType`), NOT a new contract type (§22: no generic
//   BusinessEntity/CommercialEntity/ERPDocument hierarchy; no new contract).
//
//   HTTP (server.ts, edge identity -> TenantContext, scope "crm:write"/"crm:read")
//     -> governed run (RunRegistry)                 [the durable QUOTE record]
//     -> deterministic money model                  [integer minor units, LLM-free]
//     -> deterministic status machine               [DRAFT->SENT->ACCEPTED/REJECTED/EXPIRED]
//     -> human VALIDATION for the consequential     [ApprovalStore PENDING -> APPROVED/DENIED]
//        SENT -> ACCEPTED commitment
//     -> GOVERNED TOOL execution                    [crm.accept_quote via Operator]
//     -> durable result (DataStorePort.updateRun)   [+ standard lifecycle/tool/approval events]
//     -> EXECUTION PROOF                            [deriveExecutionProof — single door]
//     -> INVOICE                                    [read-only derivation from an ACCEPTED
//                                                     quote; ISSUED/OUTSTANDING, never PAID]
//
// Deterministic & capability-free (§6/§7): money, invariants, transitions and the
// content-addressed ids are pure; the LLM is NEVER used and never an authority. This
// module references NO PROJECT authority symbol (guard 14af pins the PROJECT plane to
// project-vertical.ts); the quote -> project association is validated by reading the
// DURABLE RECORD SHAPE through the tenant-bound DataStorePort.findRun, exactly as the
// STATE-10 client association does — staying decoupled from the PROJECT contract/module.

import { hashContent, type ExecutionProof } from "@kelyos/contracts";
import {
  ApprovalStore,
  EventStore,
  RunRegistry,
  type DataStorePort,
  type TenantContext,
} from "@kelyos/data";
import { ToolError, ToolRegistry, type ToolPlaneOperator } from "@kelyos/tools";
import { deriveExecutionProof } from "./execution-spine.js";

/** The single approval-gated tool that performs the consequential SENT -> ACCEPTED
 *  quote commitment (the commercial commitment to a client). Its `requiresApproval`
 *  flag IS the human gate (reused ApprovalStore); SENSITIVE risk classifies through
 *  the reused Governor. It reuses the `crm.manage` capability — the commercial cycle
 *  is the same business authority as the CRM client it hangs from (§8). */
export const COMMERCIAL_TOOL_ID = "crm.accept_quote";

/** The governed QUOTE status machine (§7). It does NOT reuse the F25 BUSINESS_STATUSES
 *  (DRAFT/ACTIVE/CANCELLED/COMPLETED): those carry no sent/accepted/rejected semantics
 *  and no pricing; the commercial cycle genuinely needs the five states below, and the
 *  transition table is the ONLY writer (never an arbitrary frontend transition). */
export type QuoteStatus = "DRAFT" | "SENT" | "ACCEPTED" | "REJECTED" | "EXPIRED";

/** The governed INVOICE status. STATE-11 §13/§30 forbids claiming PAID without real
 *  payment data, so the only honest first-cycle states are ISSUED / OUTSTANDING. */
export type InvoiceStatus = "ISSUED" | "OUTSTANDING";

/** §14: no durable legal numbering exists (PostgreSQL is ENVIRONMENT-BLOCKED), so the
 *  invoice carries an INTERNAL reference that is explicitly NOT a fiscal/legal number. */
export const INVOICE_NUMBERING_NOTE = "internal reference - not a legal or fiscal number";

export interface CommercialSliceDeps {
  store: DataStorePort;
  runs: RunRegistry;
  events: EventStore;
  approvals: ApprovalStore;
  /** The sole tool-plane front door (guard 14j): execution goes ONLY here. */
  operator: ToolPlaneOperator;
}

type SliceCtx = TenantContext & { actorId?: string };

/** A quote line in MINOR integer monetary units (§6): the caller supplies quantity +
 *  unitPriceMinor; the backend authoritatively derives lineTotalMinor + total. */
export interface QuoteLineInput {
  description: string;
  quantity: number;
  unitPriceMinor: number;
}

export interface QuoteLine {
  lineId: string;
  description: string;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
}

export interface QuoteCreateInput {
  clientId: string;
  title: string;
  currency: string;
  lines: readonly QuoteLineInput[];
  validUntil?: string | null;
}

export interface QuoteRecord {
  recordType: "quote";
  quoteId: string;
  tenantId: string;
  clientId: string;
  projectId: string | null;
  status: QuoteStatus;
  title: string;
  currency: string;
  lines: QuoteLine[];
  totalMinor: number;
  createdAt: string;
  updatedAt: string;
  validUntil: string | null;
  acceptanceApprovalId: string | null;
  acceptRunId: string | null;
}

export interface InvoiceRecord {
  recordType: "invoice";
  invoiceId: string;
  tenantId: string;
  clientId: string;
  quoteId: string;
  projectId: string;
  status: InvoiceStatus;
  currency: string;
  lines: QuoteLine[];
  totalMinor: number;
  issuedAt: string;
  dueAt: string | null;
  internalRef: string;
  numberingNote: typeof INVOICE_NUMBERING_NOTE;
}

export interface QuoteView extends QuoteRecord {
  proof: ExecutionProof | null;
}

export interface InvoiceView extends InvoiceRecord {}

export type CommercialSliceResult<TView> =
  | { ok: true; view: TView }
  | { ok: false; error: string };

/* --------------------------- deterministic money -------------------------- */

const CURRENCY_RE = /^[A-Za-z]{3}$/;

/** Fail-closed integer check for monetary fields: a safe integer, never a float. Money
 *  is stored in MINOR units (§6) so quantity x unitPrice is exact integer arithmetic —
 *  no binary float rounding can create a monetary error, and no LLM ever computes it. */
function isNonNegativeSafeInteger(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}

function isPositiveSafeInteger(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0;
}

/** The ONE deterministic line-total rule (exported for the money unit tests). */
export function computeLineTotal(quantity: number, unitPriceMinor: number): number {
  return quantity * unitPriceMinor;
}

/** The ONE deterministic quote-total rule (exported for the money unit tests). */
export function computeTotal(lines: readonly { quantity: number; unitPriceMinor: number }[]): number {
  return lines.reduce((sum, l) => sum + computeLineTotal(l.quantity, l.unitPriceMinor), 0);
}

/** Validate + normalise caller line input into durable QuoteLine[]. Returns an error
 *  token or the built lines + authoritative total. A description is required; quantity
 *  is a positive integer; unitPriceMinor is a non-negative safe integer; the total must
 *  stay within the safe-integer range (fail-closed, never a float / never an overflow). */
function buildLines(
  input: readonly QuoteLineInput[],
): { ok: true; lines: QuoteLine[]; totalMinor: number } | { ok: false; error: string } {
  if (!Array.isArray(input) || input.length === 0) return { ok: false, error: "QUOTE_EMPTY" };
  const lines: QuoteLine[] = [];
  for (const raw of input) {
    const description = typeof raw?.description === "string" ? raw.description.trim() : "";
    if (!description) return { ok: false, error: "QUOTE_LINE_INVALID_DESCRIPTION" };
    if (!isPositiveSafeInteger(raw?.quantity)) return { ok: false, error: "QUOTE_LINE_INVALID_QUANTITY" };
    if (!isNonNegativeSafeInteger(raw?.unitPriceMinor)) return { ok: false, error: "QUOTE_LINE_INVALID_UNIT_PRICE" };
    const lineTotalMinor = computeLineTotal(raw.quantity, raw.unitPriceMinor);
    if (!Number.isSafeInteger(lineTotalMinor)) return { ok: false, error: "QUOTE_AMOUNT_OVERFLOW" };
    const lineId = hashContent({ description, quantity: raw.quantity, unitPriceMinor: raw.unitPriceMinor }).slice(0, 12);
    lines.push({ lineId, description, quantity: raw.quantity, unitPriceMinor: raw.unitPriceMinor, lineTotalMinor });
  }
  const totalMinor = computeTotal(lines);
  if (!Number.isSafeInteger(totalMinor)) return { ok: false, error: "QUOTE_AMOUNT_OVERFLOW" };
  return { ok: true, lines, totalMinor };
}

/* --------------------------- deterministic rules -------------------------- */

/** Content-addressed, tenant+trace-scoped quote id (mirrors the PROJECT content-
 *  addressed identity). A same-request replay resolves to the SAME quote (idempotent);
 *  distinct requests create distinct quotes for the same client. */
function quoteIdFor(ctx: SliceCtx, clientId: string, title: string): string {
  const h = hashContent({ tenantId: ctx.tenantId, traceId: ctx.traceId, clientId, title: title.trim() });
  return `quote_${h.slice(0, 24)}`;
}

/** The invoice id is derived DETERMINISTICALLY from its source quote: one quote yields
 *  at most one invoice (a real idempotence invariant), never a random/time id. */
function invoiceIdFor(tenantId: string, quoteId: string): string {
  const h = hashContent({ tenantId, quoteId });
  return `inv_${h.slice(0, 24)}`;
}

/** The single deterministic legal-transition map for the QUOTE machine (§7). Any other
 *  pair is refused fail-closed. ACCEPTED/REJECTED/EXPIRED are terminal; SENT->ACCEPTED
 *  is executed only through the approval-gated tool (decideQuote), never here directly. */
function isLegalQuoteTransition(from: QuoteStatus, to: QuoteStatus): boolean {
  if (from === "DRAFT") return to === "SENT";
  if (from === "SENT") return to === "ACCEPTED" || to === "REJECTED" || to === "EXPIRED";
  return false; // ACCEPTED / REJECTED / EXPIRED are terminal.
}

/* ------------------------------ tool plane ------------------------------- */

/** Register the approval-gated quote-acceptance tool on the EXISTING registry. Called
 *  once at the composition root (server buildStores). It re-validates the record
 *  fail-closed, RECOMPUTES the authoritative money (a tampered total is refused), and
 *  returns the accepted status — no network/fs/env/clock/random/LLM. No
 *  `requiredPermissions`: authorization is enforced at the edge via the authenticated
 *  scope, exactly like the CRM conversion tool. */
export function registerCommercialTool(registry: ToolRegistry): void {
  registry.register(
    {
      id: COMMERCIAL_TOOL_ID,
      version: "1.0.0",
      description: "Accept a sent commercial quote, committing the agency to a client (requires human validation).",
      inputSchema: { required: ["quoteRecordJson"], properties: { quoteRecordJson: "string" } },
      riskLevel: "SENSITIVE",
      capabilities: ["crm.manage"],
      requiresApproval: true,
      deterministic: true,
      networkAccess: false,
      filesystemAccess: false,
      idempotencyPolicy: "required",
    },
    (input) => {
      const raw = String(input.quoteRecordJson ?? "");
      let record: QuoteRecord;
      try {
        record = JSON.parse(raw) as QuoteRecord;
      } catch {
        throw new ToolError("INVALID_QUOTE_RECORD");
      }
      if (record?.recordType !== "quote" || record.status !== "SENT") {
        throw new ToolError("ILLEGAL_TRANSITION");
      }
      const rebuilt = buildLines(
        record.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPriceMinor: l.unitPriceMinor })),
      );
      if (!rebuilt.ok) throw new ToolError(rebuilt.error);
      // The backend is the money authority: the stored total must equal the recomputed
      // deterministic total, otherwise the record was tampered with.
      if (rebuilt.totalMinor !== record.totalMinor) throw new ToolError("QUOTE_AMOUNT_MISMATCH");
      return {
        recordType: "quote",
        quoteId: record.quoteId,
        tenantId: record.tenantId,
        status: "ACCEPTED",
        totalMinor: rebuilt.totalMinor,
        currency: record.currency,
      };
    },
  );
}

/* ------------------------------- persistence ----------------------------- */

async function loadQuote(deps: CommercialSliceDeps, ctx: SliceCtx, quoteId: string): Promise<QuoteRecord | null> {
  try {
    const run = await deps.store.getRun(ctx, quoteId); // tenant-gated
    const rec = run.result as QuoteRecord | undefined;
    return rec && rec.recordType === "quote" ? rec : null;
  } catch {
    return null;
  }
}

/* --------------------- fail-closed associations (shape) ------------------- */

/** Validate a CLIENT association by reading the DURABLE CRM record SHAPE through the
 *  tenant-bound DataStorePort.findRun (non-throwing). This mirrors STATE-10 exactly:
 *  there is NO coupling to the CRM module — a client id from another tenant simply is
 *  not found here, so a mere identifier can NEVER traverse a tenant boundary (§8). */
async function assertClientAssociable(
  deps: CommercialSliceDeps,
  ctx: SliceCtx,
  clientId: string | null,
): Promise<string | null> {
  if (!clientId) return "QUOTE_INVALID_CLIENT";
  const run = await deps.store.findRun(ctx.tenantId, clientId); // tenant-gated, non-throwing
  const rec = run?.result as { recordType?: string; stage?: string } | undefined;
  if (!rec || rec.recordType !== "crm-lead" || rec.stage !== "CLIENT") return "CLIENT_NOT_FOUND";
  return null;
}

/** Validate a PROJECT association by reading the durable PROJECT record SHAPE through
 *  the tenant-bound findRun. It reads ONLY the shape (projectId + the additive IR irType
 *  marker + the bound client metadata) — it references NO PROJECT authority symbol, so
 *  guard 14af's single-consumer pin on project-vertical.ts is untouched. Fail-closed on
 *  a foreign/unknown project AND on a project bound to a DIFFERENT client than the quote
 *  (§9: prevent an incoherent / cross-tenant quote->project link). */
async function assertProjectAssociable(
  deps: CommercialSliceDeps,
  ctx: SliceCtx,
  projectId: string,
  expectedClientId: string,
): Promise<string | null> {
  const run = await deps.store.findRun(ctx.tenantId, projectId); // tenant-gated, non-throwing
  const rec = run?.result as
    | { projectId?: string; validationState?: string; clientId?: string | null; projectIr?: { irType?: string; payload?: { metadata?: { clientId?: string } } } }
    | undefined;
  if (!rec || !rec.projectId || rec.projectIr?.irType !== "PROJECT") return "PROJECT_NOT_FOUND";
  const projectClientId = rec.clientId ?? rec.projectIr.payload?.metadata?.clientId ?? null;
  if (projectClientId !== expectedClientId) return "PROJECT_CLIENT_MISMATCH";
  return null;
}

/* ------------------------------- lifecycle ------------------------------- */

/** Create a governed DRAFT QUOTE bound to an existing CLIENT. Fail-closed on an
 *  unassociable client and on invalid money/lines. Content-addressed id => a same-
 *  request replay reads back the same record. */
export async function createQuote(
  deps: CommercialSliceDeps,
  ctx: SliceCtx,
  input: QuoteCreateInput,
): Promise<CommercialSliceResult<QuoteView>> {
  const title = (input.title ?? "").trim();
  const clientId = (input.clientId ?? "").trim();
  const currency = (input.currency ?? "").trim().toUpperCase();
  if (!title) return { ok: false, error: "QUOTE_INVALID_TITLE" };
  if (!CURRENCY_RE.test(input.currency ?? "")) return { ok: false, error: "QUOTE_INVALID_CURRENCY" };

  const clientError = await assertClientAssociable(deps, ctx, clientId || null);
  if (clientError) return { ok: false, error: clientError };

  const built = buildLines(input.lines ?? []);
  if (!built.ok) return { ok: false, error: built.error };

  const quoteId = quoteIdFor(ctx, clientId, title);
  const now = new Date().toISOString();
  const record: QuoteRecord = {
    recordType: "quote",
    quoteId,
    tenantId: ctx.tenantId,
    clientId,
    projectId: null,
    status: "DRAFT",
    title,
    currency,
    lines: built.lines,
    totalMinor: built.totalMinor,
    createdAt: now,
    updatedAt: now,
    validUntil: typeof input.validUntil === "string" && input.validUntil.trim() ? input.validUntil.trim() : null,
    acceptanceApprovalId: null,
    acceptRunId: null,
  };

  // The governed run IS the durable QUOTE record (reused RunRegistry; runId == quoteId).
  await deps.runs.create(ctx, { taskClass: "L2_LOCAL_AI", actorId: ctx.actorId, toolName: COMMERCIAL_TOOL_ID, runId: quoteId });
  await deps.store.updateRun(ctx, quoteId, { result: record });
  await deps.runs.queue(ctx, quoteId);
  await deps.runs.start(ctx, quoteId);

  return { ok: true, view: toQuoteView(record, null) };
}

/** Edit a DRAFT quote (title / lines / validUntil / currency). Backend-enforced rule
 *  (§18): ONLY a DRAFT is editable — an accepted/sent/rejected/expired quote can never
 *  be edited like a draft. Money is recomputed authoritatively. */
export async function editDraftQuote(
  deps: CommercialSliceDeps,
  ctx: SliceCtx,
  quoteId: string,
  patch: Partial<Pick<QuoteCreateInput, "title" | "currency" | "lines" | "validUntil">>,
): Promise<CommercialSliceResult<QuoteView>> {
  const record = await loadQuote(deps, ctx, quoteId);
  if (!record) return { ok: false, error: "QUOTE_NOT_FOUND" };
  if (record.status !== "DRAFT") return { ok: false, error: "QUOTE_NOT_EDITABLE" };

  if (patch.lines !== undefined) {
    const built = buildLines(patch.lines);
    if (!built.ok) return { ok: false, error: built.error };
    record.lines = built.lines;
    record.totalMinor = built.totalMinor;
  }
  if (typeof patch.title === "string" && patch.title.trim()) record.title = patch.title.trim();
  if (patch.currency !== undefined) {
    if (!CURRENCY_RE.test(patch.currency)) return { ok: false, error: "QUOTE_INVALID_CURRENCY" };
    record.currency = patch.currency.trim().toUpperCase();
  }
  if (patch.validUntil !== undefined) record.validUntil = typeof patch.validUntil === "string" && patch.validUntil.trim() ? patch.validUntil.trim() : null;
  record.updatedAt = new Date().toISOString();

  await deps.store.updateRun(ctx, quoteId, { result: record });
  return { ok: true, view: toQuoteView(record, null) };
}

/** DRAFT -> SENT. Deterministic (no approval): it issues the quote to the client and
 *  opens the PENDING human approval that gates the consequential SENT -> ACCEPTED
 *  commitment (mirrors the CRM OPPORTUNITY -> conversion choreography). */
export async function sendQuote(
  deps: CommercialSliceDeps,
  ctx: SliceCtx,
  quoteId: string,
): Promise<CommercialSliceResult<QuoteView>> {
  const record = await loadQuote(deps, ctx, quoteId);
  if (!record) return { ok: false, error: "QUOTE_NOT_FOUND" };
  if (!isLegalQuoteTransition(record.status, "SENT")) return { ok: false, error: "ILLEGAL_TRANSITION" };
  if (record.lines.length === 0) return { ok: false, error: "QUOTE_EMPTY" };

  record.status = "SENT";
  record.updatedAt = new Date().toISOString();
  await deps.store.updateRun(ctx, quoteId, { result: record });

  const approval = await deps.approvals.request(ctx, { toolId: COMMERCIAL_TOOL_ID, actorId: ctx.actorId ?? "anonymous", runId: quoteId });
  record.acceptanceApprovalId = approval.approvalId;
  await deps.store.updateRun(ctx, quoteId, { result: record });

  return { ok: true, view: toQuoteView(record, null) };
}

/** The governed SENT -> ACCEPTED commitment (or rejection). The human decision resolves
 *  the PENDING approval; APPROVE executes the acceptance tool through the Operator (real
 *  governed execution + tool/approval events) and completes the run + yields a genuine
 *  ExecutionProof; DENY moves to REJECTED and fails the run. */
export async function decideQuote(
  deps: CommercialSliceDeps,
  ctx: SliceCtx,
  quoteId: string,
  decision: "APPROVED" | "DENIED",
): Promise<CommercialSliceResult<QuoteView>> {
  const record = await loadQuote(deps, ctx, quoteId);
  if (!record) return { ok: false, error: "QUOTE_NOT_FOUND" };
  if (record.status !== "SENT") return { ok: false, error: "ILLEGAL_TRANSITION" };
  const approvalId = record.acceptanceApprovalId;
  if (!approvalId) return { ok: false, error: "APPROVAL_MISSING" };

  if (decision === "DENIED") {
    await deps.approvals.resolve(ctx, approvalId, "REJECTED");
    record.status = "REJECTED";
    record.updatedAt = new Date().toISOString();
    await deps.store.updateRun(ctx, quoteId, { result: record });
    await deps.runs.fail(ctx, quoteId, { reason: "CRM_QUOTE_REJECTED" });
    return { ok: true, view: toQuoteView(record, await deriveExecutionProof(deps.store, ctx, quoteId, null)) };
  }

  await deps.approvals.resolve(ctx, approvalId, "APPROVED");
  const idempotencyKey = `${quoteId}:accept:v1`;
  const outcome = await deps.operator.execute(
    { tenantId: ctx.tenantId, traceId: ctx.traceId, actorId: ctx.actorId, approvalId, idempotencyKey },
    COMMERCIAL_TOOL_ID,
    { quoteRecordJson: JSON.stringify(record) },
  );
  if (!outcome.ok) {
    return { ok: false, error: outcome.error ?? "ACCEPTANCE_FAILED" };
  }

  const output = outcome.output as { totalMinor: number };
  record.status = "ACCEPTED";
  record.totalMinor = output.totalMinor; // the backend-authoritative recomputed total
  record.acceptRunId = outcome.runId;
  record.updatedAt = new Date().toISOString();
  await deps.store.updateRun(ctx, quoteId, { result: record });
  await deps.runs.complete(ctx, quoteId, { accepted: true }, record);

  const proof = await deriveExecutionProof(deps.store, ctx, outcome.runId, outcome.executionId === "replay" ? null : outcome.executionId);
  return { ok: true, view: toQuoteView(record, proof) };
}

/** SENT -> EXPIRED. Deterministic, no approval (a lapsed commercial offer). Any other
 *  source status is refused. */
export async function expireQuote(
  deps: CommercialSliceDeps,
  ctx: SliceCtx,
  quoteId: string,
): Promise<CommercialSliceResult<QuoteView>> {
  const record = await loadQuote(deps, ctx, quoteId);
  if (!record) return { ok: false, error: "QUOTE_NOT_FOUND" };
  if (!isLegalQuoteTransition(record.status, "EXPIRED")) return { ok: false, error: "ILLEGAL_TRANSITION" };
  record.status = "EXPIRED";
  record.updatedAt = new Date().toISOString();
  await deps.store.updateRun(ctx, quoteId, { result: record });
  return { ok: true, view: toQuoteView(record, await deriveExecutionProof(deps.store, ctx, quoteId, null)) };
}

/** Associate an ACCEPTED quote to an existing, same-tenant, same-client governed PROJECT
 *  (§9/§10). The PROJECT remains the existing one — no second project model, no
 *  automatic project creation is invented. Only an ACCEPTED quote may be associated, so
 *  the ordered cycle CLIENT -> QUOTE -> ACCEPTED -> PROJECT is preserved. */
export async function associateQuoteProject(
  deps: CommercialSliceDeps,
  ctx: SliceCtx,
  quoteId: string,
  projectId: string,
): Promise<CommercialSliceResult<QuoteView>> {
  const record = await loadQuote(deps, ctx, quoteId);
  if (!record) return { ok: false, error: "QUOTE_NOT_FOUND" };
  if (record.status !== "ACCEPTED") return { ok: false, error: "ILLEGAL_TRANSITION" };
  const assocError = await assertProjectAssociable(deps, ctx, projectId, record.clientId);
  if (assocError) return { ok: false, error: assocError };

  record.projectId = projectId;
  record.updatedAt = new Date().toISOString();
  await deps.store.updateRun(ctx, quoteId, { result: record });
  return { ok: true, view: toQuoteView(record, await deriveExecutionProof(deps.store, ctx, record.acceptRunId ?? quoteId, null)) };
}

/* ------------------------------- invoice --------------------------------- */

/** §12/§13/§14: derive the FIRST commercial invoice from an ACCEPTED + PROJECT-ASSOCIATED
 *  quote. The invoice is a read-only monetary projection of the accepted quote (same
 *  lines / totals / currency, in the same minor units) — it invents NOTHING beyond the
 *  commercial minimum. It is ISSUED (never PAID: STATE-11 integrates no payment system),
 *  and its reference is an INTERNAL one explicitly distinguished from a legal/fiscal
 *  number (no durable numbering exists while PostgreSQL is ENVIRONMENT-BLOCKED). The
 *  derivation is idempotent: one accepted quote yields at most one invoice. */
export async function createInvoiceFromQuote(
  deps: CommercialSliceDeps,
  ctx: SliceCtx,
  quoteId: string,
  dueAt?: string | null,
): Promise<CommercialSliceResult<InvoiceView>> {
  const record = await loadQuote(deps, ctx, quoteId);
  if (!record) return { ok: false, error: "QUOTE_NOT_FOUND" };
  if (record.status !== "ACCEPTED") return { ok: false, error: "QUOTE_NOT_ACCEPTED" };
  if (!record.projectId) return { ok: false, error: "PROJECT_REQUIRED" };

  const invoiceId = invoiceIdFor(ctx.tenantId, quoteId);
  const existingRun = await deps.store.findRun(ctx.tenantId, invoiceId);
  const existing = existingRun?.result as InvoiceRecord | undefined;
  if (existing && existing.recordType === "invoice") {
    return { ok: true, view: { ...existing } };
  }

  const internalHash = hashContent({ tenantId: ctx.tenantId, quoteId, totalMinor: record.totalMinor, currency: record.currency });
  const invoice: InvoiceRecord = {
    recordType: "invoice",
    invoiceId,
    tenantId: ctx.tenantId,
    clientId: record.clientId,
    quoteId: record.quoteId,
    projectId: record.projectId,
    status: "ISSUED",
    currency: record.currency,
    lines: record.lines,
    totalMinor: record.totalMinor,
    issuedAt: new Date().toISOString(),
    dueAt: typeof dueAt === "string" && dueAt.trim() ? dueAt.trim() : null,
    internalRef: `FAC-${internalHash.slice(0, 12)}`,
    numberingNote: INVOICE_NUMBERING_NOTE,
  };

  // The invoice is a governed run record too (same DataStorePort; no new store). Its run
  // completes immediately — issuance of an invoice from a settled accepted quote needs no
  // second approval (the consequential human gate was the acceptance itself).
  await deps.runs.create(ctx, { taskClass: "L2_LOCAL_AI", actorId: ctx.actorId, toolName: COMMERCIAL_TOOL_ID, runId: invoiceId });
  await deps.store.updateRun(ctx, invoiceId, { result: invoice });
  await deps.runs.queue(ctx, invoiceId);
  await deps.runs.start(ctx, invoiceId);
  await deps.runs.complete(ctx, invoiceId, { invoiced: true }, invoice);

  return { ok: true, view: { ...invoice } };
}

/* ------------------------------- reads ----------------------------------- */

/** Read a tenant-gated quote (read-only projection + a real ExecutionProof when accepted). */
export async function getQuote(deps: CommercialSliceDeps, ctx: SliceCtx, quoteId: string): Promise<CommercialSliceResult<QuoteView>> {
  const record = await loadQuote(deps, ctx, quoteId);
  if (!record) return { ok: false, error: "QUOTE_NOT_FOUND" };
  const proofRunId = record.acceptRunId ?? record.quoteId;
  const proof = await deriveExecutionProof(deps.store, ctx, proofRunId, null);
  return { ok: true, view: toQuoteView(record, proof) };
}

/** Read a tenant-gated invoice (read-only projection; never fabricates one). */
export async function getInvoice(deps: CommercialSliceDeps, ctx: SliceCtx, invoiceId: string): Promise<CommercialSliceResult<InvoiceView>> {
  try {
    const run = await deps.store.getRun(ctx, invoiceId);
    const rec = run.result as InvoiceRecord | undefined;
    if (!rec || rec.recordType !== "invoice") return { ok: false, error: "INVOICE_NOT_FOUND" };
    return { ok: true, view: { ...rec } };
  } catch {
    return { ok: false, error: "INVOICE_NOT_FOUND" };
  }
}

/** The tenant's QUOTE list (a read-only ERP projection). Reads ONLY through the injected
 *  DataStorePort (tenant-gated), excludes CRM/PROJECT/invoice runs, never fabricates. */
export async function listQuotes(
  deps: CommercialSliceDeps,
  ctx: SliceCtx,
): Promise<{ ok: true; quotes: Array<Pick<QuoteRecord, "quoteId" | "tenantId" | "clientId" | "projectId" | "status" | "title" | "currency" | "totalMinor">> }> {
  const runs = await deps.store.listRuns(ctx); // tenant-gated
  // A single quote spans more than one run (the create/edit run plus the
  // approval-gated acceptance run), each carrying the same content-addressed
  // `quoteId`. The list is a projection of ENTITIES, so dedupe by quoteId keeping
  // the most-recently-updated record (the terminal ACCEPTED snapshot wins).
  const byQuote = new Map<string, QuoteRecord>();
  for (const r of runs) {
    const rec = r.result as QuoteRecord | undefined;
    if (!rec || rec.recordType !== "quote") continue;
    const prev = byQuote.get(rec.quoteId);
    if (!prev || (rec.updatedAt ?? "") >= (prev.updatedAt ?? "")) byQuote.set(rec.quoteId, rec);
  }
  const quotes = [...byQuote.values()].map((rec) => ({
    quoteId: rec.quoteId,
    tenantId: rec.tenantId,
    clientId: rec.clientId,
    projectId: rec.projectId,
    status: rec.status,
    title: rec.title,
    currency: rec.currency,
    totalMinor: rec.totalMinor,
  }));
  return { ok: true, quotes };
}

/** The tenant's INVOICE list (read-only ERP projection; tenant-gated; never fabricated). */
export async function listInvoices(
  deps: CommercialSliceDeps,
  ctx: SliceCtx,
): Promise<{ ok: true; invoices: Array<Pick<InvoiceRecord, "invoiceId" | "tenantId" | "clientId" | "quoteId" | "projectId" | "status" | "currency" | "totalMinor" | "internalRef">> }> {
  const runs = await deps.store.listRuns(ctx); // tenant-gated
  // Dedupe by the content-addressed invoiceId (an invoice is derived once per
  // accepted quote but may be carried by more than one run) — the list projects
  // ENTITIES, not runs, so it must never double-count an invoice.
  const byInvoice = new Map<string, InvoiceRecord>();
  for (const r of runs) {
    const rec = r.result as InvoiceRecord | undefined;
    if (rec && rec.recordType === "invoice") byInvoice.set(rec.invoiceId, rec);
  }
  const invoices = [...byInvoice.values()].map((rec) => ({
    invoiceId: rec.invoiceId,
    tenantId: rec.tenantId,
    clientId: rec.clientId,
    quoteId: rec.quoteId,
    projectId: rec.projectId,
    status: rec.status,
    currency: rec.currency,
    totalMinor: rec.totalMinor,
    internalRef: rec.internalRef,
  }));
  return { ok: true, invoices };
}

/* -------------------------------- views ---------------------------------- */

function toQuoteView(record: QuoteRecord, proof: ExecutionProof | null): QuoteView {
  return { ...record, proof };
}
