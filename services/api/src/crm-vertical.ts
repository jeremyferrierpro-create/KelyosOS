// services/api/crm-vertical — STATE-07 FIRST BUSINESS CAPABILITY (CRM pipeline).
//
// A genuine business vertical — Lead -> Contact-qualified -> Opportunity -> Client —
// built ONLY on the EXISTING generic authorities, exactly like the PROJECT (F41) and
// DOCUMENT (F50) slices. It constructs NO new authority and NO "universal vertical
// manager" (STATE-07 §7): it reaches the tool plane ONLY through the injected
// ToolPlaneOperator, persists ONLY through the injected DataStorePort, and derives
// its ExecutionProof ONLY through the single generic spine door (execution-spine).
//
//   HTTP (server.ts, edge identity -> TenantContext, scope "crm:write"/"crm:read")
//     -> governed run (RunRegistry)              [the durable CRM record]
//     -> deterministic business rules            [stage machine + invariants, LLM-free]
//     -> human VALIDATION for the consequential  [ApprovalStore PENDING -> APPROVED/DENIED]
//        OPPORTUNITY -> CLIENT conversion          (the conversion is approval-gated)
//     -> GOVERNED TOOL execution                  [crm.convert_to_client via Operator]
//     -> durable result (DataStorePort.updateRun) [+ standard lifecycle/tool/approval events]
//     -> EXECUTION PROOF                          [deriveExecutionProof — single door]
//
// NO artifact is produced: the CRM output is the business result (the pipeline record)
// + a real ExecutionProof. STATE-07 §9.3 makes the artifact conditional ("si
// nécessaire"); forcing one would require inventing a CRM IR contract + a second
// artifact authority, which §7/§12 forbid. NO new run-event types are added — the
// trail is the standard run lifecycle + tool/approval events already emitted by the
// reused authorities, plus the durable record (with its ordered stage history).
//
// Deterministic & capability-free (§9.2): validation, invariants, transitions,
// persistence and the content-addressed ids are pure; no clock/random/network/fs/env/
// LLM inside this module. The LLM is NEVER a business authority here (none is used).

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

/** The single approval-gated tool that performs the consequential OPPORTUNITY ->
 *  CLIENT conversion. Its `requiresApproval` flag IS the human gate (reused
 *  ApprovalStore); SENSITIVE risk classifies through the reused Governor. */
export const CRM_TOOL_ID = "crm.convert_to_client";

/** The governed CRM pipeline stages. The ordered machine is:
 *  NEW -> QUALIFIED -> OPPORTUNITY -> CLIENT ; any non-terminal -> LOST. */
export type CrmStage = "NEW" | "QUALIFIED" | "OPPORTUNITY" | "CLIENT" | "LOST";

export interface CrmSliceDeps {
  store: DataStorePort;
  runs: RunRegistry;
  events: EventStore;
  approvals: ApprovalStore;
  /** The sole tool-plane front door (guard 14j): execution goes ONLY here. */
  operator: ToolPlaneOperator;
}

export interface LeadCreateInput {
  company: string;
  email: string;
  source?: string;
}

type SliceCtx = TenantContext & { actorId?: string };

export interface CrmRecord {
  recordType: "crm-lead";
  leadId: string;
  tenantId: string;
  company: string;
  email: string;
  source: string;
  stage: CrmStage;
  owner?: string;
  value?: number;
  currency?: string;
  conversionApprovalId: string | null;
  contractRef: string | null;
  executionRunId: string | null;
  stageHistory: CrmStage[];
}

export interface CrmView {
  leadId: string;
  tenantId: string;
  company: string;
  email: string;
  source: string;
  stage: CrmStage;
  owner?: string;
  value?: number;
  currency?: string;
  conversionApprovalId: string | null;
  contractRef: string | null;
  executionRunId: string | null;
  stageHistory: CrmStage[];
  proof: ExecutionProof | null;
}

export type CrmSliceResult =
  | { ok: true; view: CrmView }
  | { ok: false; error: string };

/* --------------------------- deterministic rules -------------------------- */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CURRENCY_RE = /^[A-Za-z]{3}$/;

/** Content-addressed, tenant-scoped lead id: the same company + email within one
 *  tenant resolve to the SAME leadId (a real de-duplication invariant), never a
 *  random/time id. Mirrors the PROJECT/DOCUMENT content-addressed identity. */
function leadIdFor(tenantId: string, company: string, email: string): string {
  const h = hashContent({ tenantId, company: company.trim(), email: email.trim().toLowerCase() });
  return `lead_${h.slice(0, 24)}`;
}

/** The single deterministic legal-transition map (fail-closed on anything else). */
function isLegalAdvance(from: CrmStage, to: CrmStage): boolean {
  if (to === "LOST") return from !== "CLIENT" && from !== "LOST";
  if (to === "QUALIFIED") return from === "NEW";
  if (to === "OPPORTUNITY") return from === "QUALIFIED";
  return false; // CLIENT is reached ONLY through the approval-gated conversion tool.
}

/* ------------------------------- tool plane ------------------------------- */

/** Register the approval-gated CRM conversion tool on the EXISTING registry. Called
 *  once at the composition root (server buildStores). It re-validates the record
 *  fail-closed and returns a deterministic client contract reference — no network/fs/
 *  env/clock/random/LLM. No `requiredPermissions`: authorization is enforced at the
 *  edge via the authenticated scope, exactly like the DOCUMENT/PROJECT tools. */
export function registerCrmTool(registry: ToolRegistry): void {
  registry.register(
    {
      id: CRM_TOOL_ID,
      version: "1.0.0",
      description: "Convert a governed CRM Opportunity into a Client (requires human validation).",
      inputSchema: { required: ["leadRecordJson"], properties: { leadRecordJson: "string" } },
      riskLevel: "SENSITIVE",
      capabilities: ["crm.manage"],
      requiresApproval: true,
      deterministic: true,
      networkAccess: false,
      filesystemAccess: false,
      idempotencyPolicy: "required",
    },
    (input) => {
      const raw = String(input.leadRecordJson ?? "");
      let record: CrmRecord;
      try {
        record = JSON.parse(raw) as CrmRecord;
      } catch {
        throw new ToolError("INVALID_LEAD_RECORD");
      }
      if (record?.recordType !== "crm-lead" || record.stage !== "OPPORTUNITY") {
        throw new ToolError("ILLEGAL_TRANSITION");
      }
      if (!(typeof record.value === "number" && record.value > 0) || !CURRENCY_RE.test(record.currency ?? "")) {
        throw new ToolError("INVALID_OPPORTUNITY");
      }
      const contractRef = hashContent({
        tenantId: record.tenantId,
        leadId: record.leadId,
        company: record.company,
        value: record.value,
        currency: (record.currency as string).toUpperCase(),
      });
      return {
        recordType: "crm-lead",
        leadId: record.leadId,
        tenantId: record.tenantId,
        company: record.company,
        email: record.email,
        stage: "CLIENT",
        value: record.value,
        currency: (record.currency as string).toUpperCase(),
        contractRef: `contract_${contractRef.slice(0, 24)}`,
      };
    },
  );
}

/* ------------------------------ persistence ------------------------------- */

async function loadRecord(deps: CrmSliceDeps, ctx: SliceCtx, leadId: string): Promise<CrmRecord | null> {
  try {
    const run = await deps.store.getRun(ctx, leadId); // tenant-gated
    const rec = run.result as CrmRecord | undefined;
    return rec && rec.recordType === "crm-lead" ? rec : null;
  } catch {
    return null;
  }
}

/* ------------------------------- lifecycle -------------------------------- */

/** Create a governed Lead (stage NEW). Fail-closed on invalid input. Content-
 *  addressed => re-creating the same lead is an idempotent read of the same record. */
export async function createLead(deps: CrmSliceDeps, ctx: SliceCtx, input: LeadCreateInput): Promise<CrmSliceResult> {
  const company = (input.company ?? "").trim();
  const email = (input.email ?? "").trim();
  const source = (input.source ?? "").trim();
  if (!company) return { ok: false, error: "LEAD_INVALID_COMPANY" };
  if (!EMAIL_RE.test(email)) return { ok: false, error: "LEAD_INVALID_EMAIL" };
  if (!source) return { ok: false, error: "LEAD_INVALID_SOURCE" };

  const leadId = leadIdFor(ctx.tenantId, company, email);
  const record: CrmRecord = {
    recordType: "crm-lead",
    leadId,
    tenantId: ctx.tenantId,
    company,
    email: email.toLowerCase(),
    source,
    stage: "NEW",
    conversionApprovalId: null,
    contractRef: null,
    executionRunId: null,
    stageHistory: ["NEW"],
  };

  // The governed run IS the durable CRM record (reused RunRegistry; runId == leadId).
  await deps.runs.create(ctx, { taskClass: "L2_LOCAL_AI", actorId: ctx.actorId, toolName: CRM_TOOL_ID, runId: leadId });
  await deps.store.updateRun(ctx, leadId, { result: record });
  await deps.runs.queue(ctx, leadId);
  await deps.runs.start(ctx, leadId);

  return { ok: true, view: toView(record, null) };
}

/** Advance the pipeline deterministically (NEW->QUALIFIED, QUALIFIED->OPPORTUNITY,
 *  any non-terminal ->LOST). Entering OPPORTUNITY opens the approval-gated conversion. */
export async function advanceLead(
  deps: CrmSliceDeps,
  ctx: SliceCtx,
  leadId: string,
  to: CrmStage,
  fields: { owner?: string; value?: number; currency?: string },
): Promise<CrmSliceResult> {
  const record = await loadRecord(deps, ctx, leadId);
  if (!record) return { ok: false, error: "LEAD_NOT_FOUND" };
  if (!isLegalAdvance(record.stage, to)) return { ok: false, error: "ILLEGAL_TRANSITION" };

  if (to === "QUALIFIED") {
    const owner = (fields.owner ?? "").trim();
    if (!owner) return { ok: false, error: "LEAD_INVALID_QUALIFICATION_OWNER" };
    record.owner = owner;
  } else if (to === "OPPORTUNITY") {
    if (!(typeof fields.value === "number" && fields.value > 0)) return { ok: false, error: "INVALID_OPPORTUNITY_VALUE" };
    if (!CURRENCY_RE.test(fields.currency ?? "")) return { ok: false, error: "INVALID_OPPORTUNITY_CURRENCY" };
    record.value = fields.value;
    record.currency = (fields.currency as string).toUpperCase();
  }

  record.stage = to;
  record.stageHistory.push(to);

  if (to === "LOST") {
    await deps.store.updateRun(ctx, leadId, { result: record });
    await deps.runs.fail(ctx, leadId, { reason: "CRM_LEAD_LOST" });
    return { ok: true, view: toView(record, await deriveExecutionProof(deps.store, ctx, leadId, null)) };
  }

  await deps.store.updateRun(ctx, leadId, { result: record });

  // OPPORTUNITY opens a real PENDING human approval for the consequential conversion
  // (mirrors the DOCUMENT/PROJECT create -> VALIDATION_REQUIRED choreography).
  if (to === "OPPORTUNITY") {
    const approval = await deps.approvals.request(ctx, { toolId: CRM_TOOL_ID, actorId: ctx.actorId ?? "anonymous", runId: leadId });
    record.conversionApprovalId = approval.approvalId;
    await deps.store.updateRun(ctx, leadId, { result: record });
  }

  return { ok: true, view: toView(record, null) };
}

/** The governed OPPORTUNITY -> CLIENT conversion. The human decision resolves the
 *  PENDING approval; APPROVE executes the tool through the Operator (real governed
 *  execution + tool/approval events) and completes the run; DENY fails it as LOST. */
export async function convertLead(
  deps: CrmSliceDeps,
  ctx: SliceCtx,
  leadId: string,
  decision: "APPROVED" | "DENIED",
): Promise<CrmSliceResult> {
  const record = await loadRecord(deps, ctx, leadId);
  if (!record) return { ok: false, error: "LEAD_NOT_FOUND" };
  if (record.stage !== "OPPORTUNITY") return { ok: false, error: "ILLEGAL_TRANSITION" };
  const approvalId = record.conversionApprovalId;
  if (!approvalId) return { ok: false, error: "APPROVAL_MISSING" };

  if (decision === "DENIED") {
    await deps.approvals.resolve(ctx, approvalId, "REJECTED");
    record.stage = "LOST";
    record.stageHistory.push("LOST");
    await deps.store.updateRun(ctx, leadId, { result: record });
    await deps.runs.fail(ctx, leadId, { reason: "CRM_CONVERSION_DENIED" });
    return { ok: true, view: toView(record, await deriveExecutionProof(deps.store, ctx, leadId, null)) };
  }

  await deps.approvals.resolve(ctx, approvalId, "APPROVED");
  const idempotencyKey = `${leadId}:convert:v1`;
  const outcome = await deps.operator.execute(
    { tenantId: ctx.tenantId, traceId: ctx.traceId, actorId: ctx.actorId, approvalId, idempotencyKey },
    CRM_TOOL_ID,
    { leadRecordJson: JSON.stringify(record) },
  );
  if (!outcome.ok) {
    return { ok: false, error: outcome.error ?? "CONVERSION_FAILED" };
  }

  const output = outcome.output as { contractRef: string };
  record.stage = "CLIENT";
  record.stageHistory.push("CLIENT");
  record.contractRef = output.contractRef;
  record.executionRunId = outcome.runId;
  await deps.store.updateRun(ctx, leadId, { result: record });
  await deps.runs.complete(ctx, leadId, { converted: true }, record);

  const proof = await deriveExecutionProof(deps.store, ctx, outcome.runId, outcome.executionId === "replay" ? null : outcome.executionId);
  return { ok: true, view: toView(record, proof) };
}

/** Read a tenant-gated lead (read-only projection + a real ExecutionProof). */
export async function getLead(deps: CrmSliceDeps, ctx: SliceCtx, leadId: string): Promise<CrmSliceResult> {
  const record = await loadRecord(deps, ctx, leadId);
  if (!record) return { ok: false, error: "LEAD_NOT_FOUND" };
  const proofRunId = record.executionRunId ?? record.leadId;
  const proof = await deriveExecutionProof(deps.store, ctx, proofRunId, null);
  return { ok: true, view: toView(record, proof) };
}

/** The tenant's pipeline: one durable summary per CRM lead record, read ONLY through
 *  the injected DataStorePort (tenant-gated). Execution runs (no crm-lead record) and
 *  non-CRM runs are excluded — no new query authority, just a projection. */
export async function getCrmPipeline(deps: CrmSliceDeps, ctx: SliceCtx): Promise<{ ok: true; pipeline: Array<Pick<CrmView, "leadId" | "company" | "email" | "stage" | "value" | "currency" | "contractRef">> }> {
  const runs = await deps.store.listRuns(ctx); // tenant-gated
  // A single CRM entity can span more than one run (the create run plus the
  // approval-gated conversion run), each carrying the same content-addressed
  // `leadId`. The pipeline is a projection of ENTITIES, not of runs, so we dedupe
  // by leadId (the terminal run is created after the create run, so last-seen wins).
  const byLead = new Map<string, CrmRecord>();
  for (const r of runs) {
    const rec = r.result as CrmRecord | undefined;
    if (rec && rec.recordType === "crm-lead") byLead.set(rec.leadId, rec);
  }
  const pipeline = [...byLead.values()].map((rec) => ({
    leadId: rec.leadId,
    company: rec.company,
    email: rec.email,
    stage: rec.stage,
    value: rec.value,
    currency: rec.currency,
    contractRef: rec.contractRef,
  }));
  return { ok: true, pipeline };
}

/**
 * STATE-10 ERP CORE — a CLIENT is NOT a new entity: it is the SAME CRM record
 * that has reached stage "CLIENT" through the approval-gated conversion (§7/§15).
 * Its canonical, stable identifier is the content-addressed `leadId` (already the
 * durable runId), and the conversion produced a deterministic `contractRef`. This
 * read-only projection surfaces exactly that minimum — no address / VAT / invoicing
 * / accounting fields are invented (§7 forbids a 40-field CRM). It reads ONLY the
 * tenant-gated run rows through the injected DataStorePort; no new store, no new
 * authority, and NO coupling to the PROJECT plane (§5/§16).
 */
export interface ClientSummary {
  /** The canonical, stable client id = the content-addressed CRM leadId. */
  clientId: string;
  tenantId: string;
  company: string;
  email: string;
  contractRef: string | null;
}

/** The tenant's converted CLIENTS (CRM records at stage "CLIENT"). Read-only,
 *  tenant-gated projection — never fabricates a client. */
export async function getClients(deps: CrmSliceDeps, ctx: SliceCtx): Promise<{ ok: true; clients: ClientSummary[] }> {
  const runs = await deps.store.listRuns(ctx); // tenant-gated
  // Dedupe by the canonical client id (= content-addressed leadId): a converted
  // lead is carried by both its create run and its conversion run, so a naive
  // per-run projection would list the SAME client twice and inflate the count.
  const byClient = new Map<string, CrmRecord>();
  for (const r of runs) {
    const rec = r.result as CrmRecord | undefined;
    if (rec && rec.recordType === "crm-lead" && rec.stage === "CLIENT") byClient.set(rec.leadId, rec);
  }
  const clients = [...byClient.values()].map((rec) => ({
    clientId: rec.leadId,
    tenantId: rec.tenantId,
    company: rec.company,
    email: rec.email,
    contractRef: rec.contractRef,
  }));
  return { ok: true, clients };
}

function toView(record: CrmRecord, proof: ExecutionProof | null): CrmView {
  return {
    leadId: record.leadId,
    tenantId: record.tenantId,
    company: record.company,
    email: record.email,
    source: record.source,
    stage: record.stage,
    owner: record.owner,
    value: record.value,
    currency: record.currency,
    conversionApprovalId: record.conversionApprovalId,
    contractRef: record.contractRef,
    executionRunId: record.executionRunId,
    stageHistory: record.stageHistory,
    proof,
  };
}
