// services/api/document-vertical — FOUNDATION-50 SECOND GOVERNED VERTICAL SLICE.
//
// THE SECOND VERTICALITY (mission F50 §5), INDEPENDENT of the PROJECT slice and
// built ONLY on the EXISTING generic authorities (no new authority, §3):
//
//   DOCUMENT INPUT (real PDF bytes)
//     -> DOCUMENT IR           (extractDocument — the F19 deterministic bytes→IR
//                               engine; finalize through validateDocumentIr, the
//                               SUBORDINATED layer that COMPOSES the single F17
//                               validateIr; no second IR root, no second validator)
//     -> GOVERNANCE            (RiskLevel / classifyRisk / ApprovalStore / Governor
//                               — ALL reused; the SENSITIVE tool risk + requiresApproval
//                               flag ARE the gate; no document governor)
//     -> HUMAN VALIDATION      (ApprovalStore PENDING -> APPROVED/DENIED, a real
//                               transition bound to the document run)
//     -> DOCUMENT ARTIFACT     (buildArtifact — the SINGLE F22 authority,
//                               artifactType DOCUMENT, sourceIrType DOCUMENT read from
//                               the validated IR; no DocumentArtifactBuilder)
//     -> RENDER + SERVE        (renderArtifact/validateRenderedArtifact — the SINGLE
//                               F23 authority; the target encoder lives HERE in the
//                               runtime, the renderer is load-bearing on serve)
//     -> EXECUTION PROOF       (RunRegistry + EventStore -> the reused ExecutionProof)
//
// SINGLE AUTHORITY (§3): this is the SECOND sanctioned runtime consumer of the
// generic Artifact/Renderer planes (after the PROJECT slice) and the FIRST runtime
// consumer of the DOCUMENT plane. It constructs NO parallel Governor/Gateway/
// DataStore/EventStore/RunRegistry/ApprovalStore/ToolExecutor/validator/hash/renderer;
// it reaches the tool plane ONLY through the injected ToolPlaneOperator (guard 14j);
// it never touches network/db/env/LLM. Persistence stays the DataStorePort.
//
// NO PROJECT COUPLING (F50 §14 S7): nothing here imports or references the PROJECT
// payload, PROJECT tool, or PROJECT validators. The Markdown/HTML projection is a
// DOCUMENT-shaped serializer (pages → blocks → TEXT elements), never the PROJECT
// spec serializer.

import {
  validateDocumentIr,
  buildArtifact,
  renderArtifact,
  validateRenderedArtifact,
  RENDERER_ENGINE_ID,
  RENDERER_ENGINE_VERSION,
  DOCUMENT_ENGINE_PROVIDER,
  DOCUMENT_ENGINE_MODEL,
  UNKNOWN,
  type DocumentIr,
  type DocumentPayload,
  type RenderedArtifact,
  type ExecutionProof,
  type Provenance,
  type KelyosIr,
} from "@kelyos/contracts";
import { extractDocument } from "@kelyos/core";
import {
  type DataStorePort,
  type RunRegistry,
  type EventStore,
  type ApprovalStore,
  type TenantContext,
} from "@kelyos/data";
import { ToolError, ToolRegistry, type ToolPlaneOperator } from "@kelyos/tools";
// FOUNDATION-51: ExecutionProof derivation now flows through the SINGLE generic
// spine door shared with the PROJECT slice (two real consumers → the F50 §19
// two-consumer rule is finally satisfied, so the deliberate F50 duplication is
// consolidated). It is NOT a new authority — it reuses DataStorePort + ExecutionProof.
import { deriveExecutionProof } from "./execution-spine.js";

/** The single approval-gated tool that materializes a governed DOCUMENT IR into a
 *  rendered DOCUMENT artifact. Its `requiresApproval` flag IS the human VALIDATION
 *  gate (reused ApprovalStore); its SENSITIVE risk classifies through the Governor. */
export const DOCUMENT_TOOL_ID = "document.materialize";

export interface DocumentSliceDeps {
  store: DataStorePort;
  runs: RunRegistry;
  events: EventStore;
  approvals: ApprovalStore;
  /** The sole tool-plane front door (guard 14j): execution goes ONLY here. */
  operator: ToolPlaneOperator;
}

export interface DocumentCreateInput {
  /** Base64-encoded PDF bytes (the real capability input; abstract bytes, never a
   *  path — the extractor refuses anything that is not %PDF-1.x). */
  pdfBase64: string;
  sourceId?: string;
  tenantId?: string;
}

type SliceCtx = TenantContext & { actorId?: string };

/** Narrowed accessors: validateDocumentIr/validateIr (requireIdentity) already
 *  guarantee a concrete irId token and a present provenance on any IR that
 *  reached this runtime layer; these helpers make that guarantee type-explicit
 *  without inventing a value (empty/UNKNOWN fallbacks are unreachable here). */
function documentIdOf(ir: DocumentIr): string {
  return typeof ir.irId === "string" && ir.irId.length > 0 ? ir.irId : "";
}
function provenanceSourceOf(ir: DocumentIr): string {
  return ir.provenance?.source ?? UNKNOWN;
}

/* ------------------------- document → text/markdown ------------------------ */

/** Flatten the DOCUMENT payload into ordered page text. Purely DOCUMENT semantics
 *  (pages → blocks → TEXT elements); no PROJECT field is read. */
export function documentToPlainText(ir: DocumentIr): string {
  return ir.payload.pages
    .map((page) =>
      page.blocks
        .flatMap((b) => b.elements.map((e) => e.text))
        .filter((t) => t.length > 0)
        .join("\n"),
    )
    .filter((s) => s.length > 0)
    .join("\n\n");
}

/** Deterministic Markdown serializer of a governed DOCUMENT: one heading per page
 *  + one paragraph per extracted text element. Byte-stable for a given payload:
 *  no clock, no random, no environment, no provider. */
export function renderDocumentMarkdown(ir: DocumentIr): string {
  const lines: string[] = [];
  const title = ir.payload.metadata.title ?? documentIdOf(ir);
  lines.push(`# Document — ${title}`);
  lines.push("");
  lines.push(`- Source format : ${ir.payload.sourceFormat}`);
  lines.push(`- Pages : ${ir.payload.pageCount}`);
  lines.push(`- Extraction warnings : ${ir.payload.extractionWarnings.length}`);
  lines.push("");
  for (const page of ir.payload.pages) {
    lines.push(`## Page ${page.pageNumber}`);
    lines.push("");
    let any = false;
    for (const block of page.blocks) {
      for (const el of block.elements) {
        if (el.text.length === 0) continue;
        lines.push(el.text);
        lines.push("");
        any = true;
      }
    }
    if (!any) {
      lines.push("_aucun texte extrait_");
      lines.push("");
    }
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

/** HTML escape — guarantees the served artifact is XSS-safe (F50 §10 SECURITY). */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Deterministic, minimal Markdown -> HTML projection of the DOCUMENT markdown.
 *  It escapes ALL text and maps only the constructs renderDocumentMarkdown emits
 *  (h1/h2, paragraphs, inline code/bold/em). Pure string function, no provider. */
export function documentMarkdownToHtml(markdown: string, title: string): string {
  const lines = markdown.split("\n");
  const out: string[] = [];
  const inline = (text: string): string =>
    escapeHtml(text)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/_([^_]+)_/g, "<em>$1</em>");
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line.startsWith("## ")) out.push(`<h2>${inline(line.slice(3))}</h2>`);
    else if (line.startsWith("# ")) out.push(`<h1>${inline(line.slice(2))}</h1>`);
    else if (line === "") continue;
    else out.push(`<p>${inline(line)}</p>`);
  }
  const body = out.join("\n");
  return `<!DOCTYPE html>\n<html lang="fr">\n<head>\n<meta charset="utf-8">\n<title>${escapeHtml(title)}</title>\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
}

/* ---------------------------- IR finalization ----------------------------- */

/** Run the REAL deterministic F19 extractor over the source bytes and FINALIZE the
 *  resulting IR through the single DOCUMENT validation layer. The extractor emits a
 *  root with validationStatus UNVALIDATED (provenance CALLER-provided, never
 *  invented); the governed slice marks it VALIDATED only after the SUBORDINATED
 *  validateDocumentIr layer (which COMPOSES the root validateIr) confirms it. No
 *  second IR authority, no second validator (§3). */
export function extractAndFinalize(bytes: Uint8Array, tenantId: string): { ok: true; ir: DocumentIr } | { ok: false; error: string; issues?: readonly { code: string; message: string }[] } {
  const provenance: Provenance = {
    // HONESTLY known origin: a local deterministic extraction over an in-band
    // caller-supplied byte buffer, attributed to the tenant owning the run.
    source: `tenant:${tenantId}`,
    provider: DOCUMENT_ENGINE_PROVIDER,
    model: DOCUMENT_ENGINE_MODEL,
    // Not observed by the slice -> stays UNKNOWN, never invented (§6).
    modelVersion: UNKNOWN,
    promptVersion: UNKNOWN,
    irVersion: "1",
    validatorVersion: UNKNOWN,
    createdAt: UNKNOWN,
    confidence: null,
  };
  const extracted = extractDocument({ bytes, provenance });
  if (!extracted.ok) {
    return { ok: false, error: "DOCUMENT_IR_INVALID", issues: extracted.issues.map((i) => ({ code: String(i.code), message: String(i.message) })) };
  }
  const candidate: DocumentIr = {
    ...(extracted.ir as KelyosIr & { irType: "DOCUMENT"; payload: DocumentPayload }),
    validationStatus: "VALIDATED",
  };
  const check = validateDocumentIr(candidate);
  if (!check.ok) {
    return { ok: false, error: "DOCUMENT_IR_INVALID", issues: check.issues.map((i) => ({ code: String(i.code), message: String(i.message) })) };
  }
  return { ok: true, ir: candidate };
}

/* ---------------------------- artifact builder ---------------------------- */

export interface MaterializedDocument {
  artifactId: string;
  contentHash: string;
  renderedArtifactId: string;
  renderedContentHash: string;
  rendererId: string;
  rendererVersion: string;
  markdown: string;
  html: string;
  sourceIrId: string;
  sourceIrType: string;
}

/** DOCUMENT IR (validated) -> DOCUMENT artifact (single F22 authority) -> RENDERED
 *  artifact (single F23 authority) -> the real Markdown/HTML the renderer binds.
 *  Fails closed on any invalid IR, artifact rejection OR rendered rejection: the
 *  served bytes are the F23 RenderedArtifact representation, never a raw parallel
 *  serializer output. The renderer is LOAD-BEARING (removing it breaks serving). */
export function buildDocumentArtifact(ir: DocumentIr): { ok: true; artifact: MaterializedDocument } | { ok: false; issues: readonly { code: string; message: string }[] } {
  // Fail-closed at the artifact boundary (§8): the DOCUMENT payload is re-checked
  // through the single DOCUMENT layer BEFORE any artifact is derived.
  const check = validateDocumentIr(ir);
  if (!check.ok) {
    return { ok: false, issues: check.issues.map((i) => ({ code: String(i.code), message: String(i.message) })) };
  }
  const build = buildArtifact({
    ir,
    artifactType: "DOCUMENT",
    payload: { format: "markdown", markdown: renderDocumentMarkdown(ir) },
    metadata: { documentId: documentIdOf(ir), tenantId: provenanceSourceOf(ir), sourceFormat: ir.payload.sourceFormat, pageCount: ir.payload.pageCount },
    provenance: ir.provenance,
  });
  if (!build.ok) {
    return { ok: false, issues: build.issues.map((i) => ({ code: String(i.code), message: String(i.message) })) };
  }
  const markdown = renderDocumentMarkdown(ir);
  const html = documentMarkdownToHtml(markdown, ir.payload.metadata.title ?? documentIdOf(ir));

  // The SINGLE sanctioned F23 renderer turns the validated F22 Artifact into a
  // bound, immutable RenderedArtifact (conserves F16 provenance, binds a
  // rendered_<hash> over the canonical rendered core, sourceIrType DOCUMENT).
  const rendered = renderArtifact(build.artifact, {
    targetType: "DOCUMENT",
    targetVersion: RENDERER_ENGINE_VERSION,
    rendererId: RENDERER_ENGINE_ID,
    rendererVersion: RENDERER_ENGINE_VERSION,
    payload: { format: "markdown+html", markdown, html },
    metadata: { documentId: documentIdOf(ir), renderFormat: "markdown+html", pageCount: ir.payload.pageCount },
  });
  if (!rendered.ok) {
    return { ok: false, issues: rendered.issues.map((i) => ({ code: String(i.code), message: String(i.message) })) };
  }
  const rendCheck = validateRenderedArtifact(rendered.rendered);
  if (!rendCheck.ok) {
    return { ok: false, issues: rendCheck.issues.map((i) => ({ code: String(i.code), message: String(i.message) })) };
  }
  return { ok: true, artifact: toArtifactShape(build.artifact, rendered.rendered, markdown, html) };
}

function toArtifactShape(
  artifact: { artifactId: string; contentHash: string; sourceIrId: string; sourceIrType: string },
  rendered: RenderedArtifact,
  markdown: string,
  html: string,
): MaterializedDocument {
  return {
    artifactId: artifact.artifactId,
    contentHash: artifact.contentHash,
    renderedArtifactId: rendered.renderedArtifactId,
    renderedContentHash: rendered.contentHash,
    rendererId: rendered.rendererId,
    rendererVersion: rendered.rendererVersion,
    markdown,
    html,
    sourceIrId: artifact.sourceIrId,
    sourceIrType: artifact.sourceIrType,
  };
}

/* ------------------------------ tool plane -------------------------------- */

/** Register the approval-gated document materialization tool on the EXISTING
 *  registry. Called once at the composition root (server buildStores). Mirrors the
 *  PROJECT tool registration — no second plane, no second executor. */
export function registerDocumentTool(registry: ToolRegistry): void {
  registry.register(
    {
      id: DOCUMENT_TOOL_ID,
      version: "1.0.0",
      description: "Materialize a governed DOCUMENT IR into a rendered DOCUMENT artifact (requires human validation).",
      inputSchema: {
        required: ["documentIrJson"],
        properties: { documentIrJson: "string", documentId: "string" },
      },
      riskLevel: "SENSITIVE",
      capabilities: ["document.render"],
      requiresApproval: true,
      deterministic: true,
      networkAccess: false,
      filesystemAccess: false,
      idempotencyPolicy: "required",
    },
    (input) => {
      const raw = String(input.documentIrJson ?? "");
      let ir: unknown;
      try {
        ir = JSON.parse(raw);
      } catch {
        throw new ToolError("INVALID_DOCUMENT_IR_JSON");
      }
      const check = validateDocumentIr(ir);
      if (!check.ok) throw new ToolError("DOCUMENT_IR_INVALID");
      const built = buildDocumentArtifact(ir as DocumentIr);
      if (!built.ok) throw new ToolError("ARTIFACT_BUILD_FAILED");
      const a = built.artifact;
      return {
        documentId: String(input.documentId ?? documentIdOf(ir as DocumentIr)),
        artifactId: a.artifactId,
        contentHash: a.contentHash,
        renderedArtifactId: a.renderedArtifactId,
        renderedContentHash: a.renderedContentHash,
        rendererId: a.rendererId,
        rendererVersion: a.rendererVersion,
        sourceIrId: a.sourceIrId,
        sourceIrType: a.sourceIrType,
        markdown: a.markdown,
        html: a.html,
      };
    },
  );
}

/* --------------------------- document lifecycle --------------------------- */

// FOUNDATION-51: the read-model ExecutionProof projection (run + events) was a
// byte-identical PRIVATE copy of the PROJECT slice's; with a second real consumer
// now proven, it is consolidated into the single generic spine door
// (./execution-spine.ts :: deriveExecutionProof). No second ExecutionProof
// authority is introduced — the reused contract is assembled in exactly one place.


export type DocumentSliceResult =
  | { ok: true; view: DocumentView }
  | { ok: false; error: string; issues?: readonly { code: string; message: string }[] };

export interface DocumentView {
  documentId: string;
  tenantId: string;
  validationState: string;
  documentIr: DocumentIr | null;
  approvalId: string | null;
  artifact: { artifactId: string; contentHash: string } | null;
  executionRunId: string | null;
  proof: ExecutionProof | null;
}

interface DocumentRecord {
  documentId: string;
  documentIr: DocumentIr;
  validationState: string;
  approvalId: string | null;
  executionRunId: string | null;
  artifact: { artifactId: string; contentHash: string } | null;
}

/** ÉTAPE A/B/C/D (create): PDF bytes -> validated DOCUMENT IR -> governed draft
 *  run -> PENDING approval (VALIDATION_REQUIRED). No artifact is produced until a
 *  human APPROVES (fail-closed: an invalid IR never reaches governance). */
export async function createDocument(deps: DocumentSliceDeps, ctx: SliceCtx, input: DocumentCreateInput): Promise<DocumentSliceResult> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(Buffer.from(input.pdfBase64 ?? "", "base64"));
  } catch {
    return { ok: false, error: "DOCUMENT_IR_INVALID" };
  }
  const extracted = extractAndFinalize(bytes, ctx.tenantId);
  if (!extracted.ok) {
    return { ok: false, error: extracted.error, issues: extracted.issues };
  }
  const ir = extracted.ir;
  // Content-addressed identity: the same PDF bytes resolve to the same documentId
  // (irId is derived from the source hash — never a random/time id). validateIr
  // (requireIdentity) already guaranteed a concrete irId on the finalized IR.
  if (typeof ir.irId !== "string" || ir.irId.length === 0) {
    return { ok: false, error: "DOCUMENT_IR_INVALID" };
  }
  const documentId: string = ir.irId;

  const run = await deps.runs.create(ctx, { taskClass: "L4_HUMAN_APPROVAL", actorId: ctx.actorId, toolName: DOCUMENT_TOOL_ID, runId: documentId });
  const record: DocumentRecord = {
    documentId,
    documentIr: ir,
    validationState: "PROPOSED",
    approvalId: null,
    executionRunId: null,
    artifact: null,
  };
  await deps.store.updateRun(ctx, documentId, { result: record });
  await deps.runs.queue(ctx, documentId);
  await deps.runs.start(ctx, documentId);

  const approval = await deps.approvals.request(ctx, { toolId: DOCUMENT_TOOL_ID, actorId: ctx.actorId ?? "anonymous", runId: documentId });
  record.validationState = "VALIDATION_REQUIRED";
  record.approvalId = approval.approvalId;
  await deps.store.updateRun(ctx, documentId, { result: record });

  void run;
  return { ok: true, view: toView(record, null) };
}

/** ÉTAPE D (validate) + E + F (approve -> artifact -> render -> proof) or DENY.
 *  The approval resolve is the REAL state transition; EXECUTED/proof only happens
 *  after a human APPROVED the draft. A DENIED document produces NO artifact, NO
 *  rendered output and NO completed proof (fail-closed, F50 §7/§14 S3). */
export async function validateDocument(deps: DocumentSliceDeps, ctx: SliceCtx, documentId: string, decision: "APPROVED" | "DENIED"): Promise<DocumentSliceResult> {
  let run;
  try {
    run = await deps.store.getRun(ctx, documentId);
  } catch {
    return { ok: false, error: "DOCUMENT_NOT_FOUND" };
  }
  const record = run.result as DocumentRecord | undefined;
  if (!record || !record.documentIr) return { ok: false, error: "DOCUMENT_NOT_FOUND" };
  if (record.validationState !== "VALIDATION_REQUIRED") {
    return { ok: false, error: "INVALID_TRANSITION" };
  }
  const approvalId = record.approvalId;
  if (!approvalId) return { ok: false, error: "APPROVAL_MISSING" };

  if (decision === "DENIED") {
    await deps.approvals.resolve(ctx, approvalId, "REJECTED");
    record.validationState = "DENIED";
    await deps.store.updateRun(ctx, documentId, { result: record });
    await deps.runs.fail(ctx, documentId, { error: "VALIDATION_DENIED" });
    return { ok: true, view: toView(record, null) };
  }

  await deps.approvals.resolve(ctx, approvalId, "APPROVED");
  record.validationState = "APPROVED";
  await deps.store.updateRun(ctx, documentId, { result: record });

  const idempotencyKey = `${documentId}:materialize:v1`;
  const outcome = await deps.operator.execute(
    { tenantId: ctx.tenantId, traceId: ctx.traceId, actorId: ctx.actorId, approvalId, idempotencyKey },
    DOCUMENT_TOOL_ID,
    { documentIrJson: JSON.stringify(record.documentIr), documentId },
  );
  if (!outcome.ok) {
    record.validationState = "VALIDATION_REQUIRED";
    await deps.store.updateRun(ctx, documentId, { result: record });
    return { ok: false, error: outcome.error ?? "MATERIALIZATION_FAILED" };
  }

  const output = outcome.output as { artifactId: string; contentHash: string };
  record.artifact = { artifactId: output.artifactId, contentHash: output.contentHash };
  record.executionRunId = outcome.runId;
  record.validationState = "EXECUTED";
  await deps.store.updateRun(ctx, documentId, { result: record });
  await deps.runs.complete(ctx, documentId, { materialized: true }, record);

  const proof = await deriveExecutionProof(deps.store, ctx, outcome.runId, outcome.executionId === "replay" ? null : outcome.executionId);
  return { ok: true, view: toView(record, proof) };
}

/** Read the governed DOCUMENT state (a tenant-gated, read-only projection). */
export async function getDocument(deps: DocumentSliceDeps, ctx: SliceCtx, documentId: string): Promise<DocumentSliceResult> {
  let run;
  try {
    run = await deps.store.getRun(ctx, documentId);
  } catch {
    return { ok: false, error: "DOCUMENT_NOT_FOUND" };
  }
  const record = run.result as DocumentRecord | undefined;
  if (!record || !record.documentIr) return { ok: false, error: "DOCUMENT_NOT_FOUND" };
  if (record.validationState === "VALIDATION_REQUIRED" && record.approvalId) {
    const status = await deps.approvals.status(ctx, record.approvalId);
    if (status === "EXPIRED") record.validationState = "DENIED";
  }
  const proof = record.executionRunId ? await deriveExecutionProof(deps.store, ctx, record.executionRunId, null) : null;
  return { ok: true, view: toView(record, proof) };
}

/** STATE-10-style ERP read projection reused by the FOUNDATION-56 Cognitive
 *  Context Runtime: a tenant's governed DOCUMENT list. It is a READ-ONLY
 *  projection over the SAME tenant-gated DataStorePort.listRuns the vertical
 *  already uses (exactly the listProjects pattern) — NO new authority, NO new
 *  query plane, NO invented document. A run whose result is not a finalized
 *  DOCUMENT IR is excluded. */
export interface DocumentSummary {
  documentId: string;
  tenantId: string;
  validationState: string;
  title: string;
}

export async function listDocuments(deps: DocumentSliceDeps, ctx: SliceCtx): Promise<{ ok: true; documents: DocumentSummary[] }> {
  const runs = await deps.store.listRuns(ctx); // tenant-gated
  const documents = runs
    .filter((r) => {
      const rec = r.result as DocumentRecord | undefined;
      return !!rec && !!rec.documentIr && rec.documentIr.irType === "DOCUMENT";
    })
    .map((r) => {
      const rec = r.result as DocumentRecord;
      return {
        documentId: rec.documentId,
        tenantId: r.tenantId, // authoritative from the tenant-gated run row
        validationState: rec.validationState,
        title: typeof rec.documentIr.payload.metadata.title === "string" ? rec.documentIr.payload.metadata.title : "",
      };
    });
  return { ok: true, documents };
}

/** Serve the materialized artifact bytes (Markdown or HTML). Reads ONLY through the
 *  injected DataStorePort, tenant-gated; never fabricates content. The renderer is
 *  LOAD-BEARING: a run without a real `rendered_` RenderedArtifact is NOT READY. */
export async function getDocumentArtifact(
  deps: DocumentSliceDeps,
  ctx: SliceCtx,
  documentId: string,
  format: "markdown" | "html",
): Promise<{ ok: true; contentType: string; body: string } | { ok: false; error: string }> {
  let run;
  try {
    run = await deps.store.getRun(ctx, documentId);
  } catch {
    return { ok: false, error: "DOCUMENT_NOT_FOUND" };
  }
  const record = run.result as DocumentRecord | undefined;
  if (!record || !record.executionRunId) return { ok: false, error: "ARTIFACT_NOT_READY" };
  let execRun;
  try {
    execRun = await deps.store.getRun(ctx, record.executionRunId);
  } catch {
    return { ok: false, error: "ARTIFACT_NOT_READY" };
  }
  const output = execRun.result as
    | { markdown?: string; html?: string; renderedArtifactId?: string; renderedContentHash?: string; rendererId?: string }
    | undefined;
  if (
    !output ||
    typeof output.renderedArtifactId !== "string" ||
    !output.renderedArtifactId.startsWith("rendered_") ||
    typeof output.markdown !== "string"
  ) {
    return { ok: false, error: "ARTIFACT_NOT_READY" };
  }
  if (format === "html") return { ok: true, contentType: "text/html; charset=utf-8", body: output.html ?? "" };
  return { ok: true, contentType: "text/markdown; charset=utf-8", body: output.markdown };
}

function toView(record: DocumentRecord, proof: ExecutionProof | null): DocumentView {
  return {
    documentId: record.documentId,
    tenantId: provenanceSourceOf(record.documentIr),
    validationState: record.validationState,
    documentIr: record.documentIr,
    approvalId: record.approvalId,
    artifact: record.artifact,
    executionRunId: record.executionRunId,
    proof,
  };
}
