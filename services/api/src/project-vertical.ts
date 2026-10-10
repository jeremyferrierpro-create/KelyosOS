// services/api/project-vertical — FOUNDATION-41 FIRST KELYOS VERTICAL SLICE.
//
// THE ONE GOVERNED VERTICALITY (mission F41 §7 / F40 vertical-slice Option C):
//
//   USER REQUIREMENT
//     -> PROJECT IR            (buildProjectIr + validateIr — additive payload)
//     -> GOVERNANCE            (RiskLevel / classifyRisk / approvalRequired /
//                                ApprovalStore / Governor — ALL reused, no new
//                                project governor, no second authorization)
//     -> HUMAN VALIDATION       (ApprovalStore PENDING -> APPROVED/DENIED, a real
//                                state transition bound to the project run)
//     -> GOVERNED SPECIFICATION (deterministic draft, LLM-free; LLM enrichment is
//                                DEFERRED — never mocked as a real feature)
//     -> DOCUMENT ARTIFACT      (buildArtifact — the SINGLE F22 artifact authority,
//                                artifactType DOCUMENT, sourceIrType PROJECT)
//     -> RENDER + SERVE         (FOUNDATION-46: the deterministic Markdown/HTML
//                                representation is turned into the served output
//                                THROUGH the single sanctioned F23 renderer
//                                `renderArtifact` -> validated `RenderedArtifact`;
//                                the target encoder lives HERE (runtime), never in
//                                the guarded contract plane (contracts/renderer.ts
//                                stays byte-free — guard 14z))
//     -> EXECUTION PROOF        (RunRegistry + EventStore -> reused ExecutionProof)
//
// SINGLE AUTHORITY (§5/§16): this is the ONE sanctioned runtime consumer of the
// PROJECT + Artifact planes. It constructs NO parallel Governor/Gateway/DataStore/
// EventStore/RunRegistry/ApprovalStore/ToolExecutor/validator/hash; it reaches the
// tool plane ONLY through the injected ToolPlaneOperator (guard 14j/14k); it never
// touches network/fs/db/env/clock/random/LLM. Persistence stays the DataStorePort.
// The Markdown/HTML serializer lives HERE (runtime), never in the guarded contract
// plane (contracts/renderer.ts must stay HTML-free — guard 14z).

import { createHash } from "node:crypto";
import {
  buildProjectIr,
  validateProjectIr,
  buildArtifact,
  hashContent,
  // FOUNDATION-46: the SINGLE sanctioned F23 renderer authority, reused (never a
  // second renderer). It turns the validated F22 Artifact into the bound,
  // validated RenderedArtifact that is actually served + proofed.
  renderArtifact,
  validateRenderedArtifact,
  RENDERER_ENGINE_ID,
  RENDERER_ENGINE_VERSION,
  type RenderedArtifact,
  type ExecutionProof,
  type ProjectIr,
  type ProjectMetadata,
  type ProjectScope,
} from "@kelyos/contracts";
import {
  ApprovalStore,
  EventStore,
  RunRegistry,
  type DataStorePort,
  type TenantContext,
} from "@kelyos/data";
import { ToolError, ToolRegistry, type ToolPlaneOperator } from "@kelyos/tools";
// FOUNDATION-51: ExecutionProof derivation is consolidated into the SINGLE generic
// spine door (shared with the DOCUMENT slice). Two real consumers now exist, so the
// previously module-private proofFrom is extracted (F49 W1 / F50 §19 two-consumer
// rule satisfied). It is NOT a new authority — it reuses DataStorePort + ExecutionProof.
import { deriveExecutionProof } from "./execution-spine.js";

/** The single approval-gated tool that materializes a governed PROJECT spec into
 *  a DOCUMENT artifact. Its `requiresApproval` flag IS the human VALIDATION gate
 *  (reused ApprovalStore); its SENSITIVE risk level classifies to L3. */
export const PROJECT_TOOL_ID = "project.materialize";

export interface ProjectSliceDeps {
  store: DataStorePort;
  runs: RunRegistry;
  events: EventStore;
  approvals: ApprovalStore;
  /** The sole tool-plane front door (guard 14j): execution goes ONLY here. */
  operator: ToolPlaneOperator;
}

export interface ProjectCreateInput {
  requirement: string;
  goal?: string;
  requirements?: readonly { id: string; text: string }[];
  personas?: readonly string[];
  scope?: ProjectScope;
  constraints?: readonly string[];
  ambiguities?: readonly string[];
  deliverables?: readonly string[];
  acceptanceCriteria?: readonly string[];
  metadata?: ProjectMetadata;
  /**
   * STATE-10 ERP CORE — an optional association to an existing CRM CLIENT.
   * This is the canonical, stable client identifier (the content-addressed CRM
   * leadId of a record at stage CLIENT), NEVER a free-text client name (§8/§15).
   * It is validated fail-closed against the tenant's own CRM records before the
   * project is accepted, and bound into the PROJECT IR metadata (the existing,
   * hash-bound metadata channel) so the relation is cryptographically traceable.
   * It introduces NO new contract type and NO new authority.
   */
  clientId?: string;
}

type SliceCtx = TenantContext & { actorId?: string };

/* --------------------------- deterministic spec -------------------------- */

/** The verbatim user requirement is treated as INPUT text (never a hardcoded
 *  functional case). A deterministic, LLM-free draft fills only the fields the
 *  caller did not supply; nothing is fabricated beyond echoing the requirement
 *  as the goal and the single expected deliverable (the spec document itself). */
function normalizeSpec(input: ProjectCreateInput) {
  const requirement = typeof input.requirement === "string" ? input.requirement.trim() : "";
  const goal = (input.goal ?? requirement).trim();
  const requirements =
    input.requirements && input.requirements.length > 0
      ? input.requirements.map((r) => ({ id: r.id, text: r.text }))
      : requirement
        ? [{ id: "req-1", text: requirement }]
        : [];
  return {
    requirement,
    goal,
    requirements,
    personas: input.personas ?? [],
    scope: input.scope ?? { in: requirement ? [requirement] : [], out: [] },
    constraints: input.constraints ?? [],
    ambiguities: input.ambiguities ?? [],
    deliverables: input.deliverables && input.deliverables.length > 0 ? input.deliverables : ["Cahier des charges (spécification projet)"],
    acceptanceCriteria: input.acceptanceCriteria ?? [],
    metadata: input.metadata ?? {},
  };
}

/* ---------------------------- markdown render ---------------------------- */

function mdList(items: readonly string[], empty: string): string {
  if (!items || items.length === 0) return `_${empty}_\n`;
  return items.map((i) => `- ${i}`).join("\n") + "\n";
}

/** Deterministic Markdown serializer of a governed PROJECT spec. Byte-stable for
 *  a given payload: no clock, no random, no environment. */
export function renderSpecMarkdown(ir: ProjectIr): string {
  const p = ir.payload;
  const lines: string[] = [];
  lines.push(`# Cahier des charges — ${p.goal}`);
  lines.push("");
  lines.push(`- Identifiant projet : \`${p.projectId}\``);
  lines.push(`- Tenant : \`${p.tenantId}\``);
  lines.push(`- Statut gouverné : ${p.status}`);
  lines.push("");
  lines.push("## Besoin original");
  lines.push("");
  lines.push(p.requirement || "_aucun_");
  lines.push("");
  lines.push("## Exigences");
  lines.push("");
  lines.push(p.requirements.length > 0 ? p.requirements.map((r) => `- **${r.id}** — ${r.text}`).join("\n") : "_aucune_");
  lines.push("");
  lines.push("## Personae");
  lines.push(mdList(p.personas, "aucun"));
  lines.push("## Périmètre");
  lines.push("");
  lines.push(`- **Inclus** : ${p.scope.in.length > 0 ? p.scope.in.join(", ") : "_aucun_"}`);
  lines.push(`- **Exclu** : ${p.scope.out.length > 0 ? p.scope.out.join(", ") : "_aucun_"}`);
  lines.push("");
  lines.push("## Contraintes");
  lines.push(mdList(p.constraints, "aucune"));
  lines.push("## Points à éclaircir");
  lines.push(mdList(p.ambiguities, "aucun"));
  lines.push("## Livrables attendus");
  lines.push(mdList(p.deliverables, "aucun"));
  lines.push("## Critères d'acceptation");
  lines.push(mdList(p.acceptanceCriteria, "aucun"));
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

/** HTML escape — guarantees the served artifact is XSS-safe (§14 SECURITY). */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Deterministic, minimal Markdown -> HTML projection. It escapes ALL text, maps
 *  only the constructs this serializer emits (h1/h2, lists, inline code, bold),
 *  and never runs arbitrary Markdown or any provider. Pure string function. */
export function markdownToHtml(markdown: string, title: string): string {
  const lines = markdown.split("\n");
  const out: string[] = [];
  let inList = false;
  const closeList = () => {
    if (inList) {
      out.push("</ul>");
      inList = false;
    }
  };
  const inline = (text: string): string =>
    escapeHtml(text)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/_([^_]+)_/g, "<em>$1</em>");
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line.startsWith("## ")) {
      closeList();
      out.push(`<h2>${inline(line.slice(3))}</h2>`);
    } else if (line.startsWith("# ")) {
      closeList();
      out.push(`<h1>${inline(line.slice(2))}</h1>`);
    } else if (line.startsWith("- ")) {
      if (!inList) {
        out.push("<ul>");
        inList = true;
      }
      out.push(`<li>${inline(line.slice(2))}</li>`);
    } else if (line === "") {
      closeList();
    } else {
      closeList();
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  closeList();
  const body = out.join("\n");
  return `<!DOCTYPE html>\n<html lang="fr">\n<head>\n<meta charset="utf-8">\n<title>${escapeHtml(title)}</title>\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
}

/* ---------------------------- artifact builder --------------------------- */

export interface MaterializedArtifact {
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

/** PROJECT IR (validated) -> DOCUMENT artifact (single F22 authority) -> RENDERED
 *  artifact (single F23 authority) -> the real Markdown/HTML representation the
 *  renderer binds. Fails closed on any invalid IR, artifact rejection OR rendered
 *  rejection: the served bytes are the F23 RenderedArtifact representation, never
 *  a raw parallel serializer output. */
export function buildSpecArtifact(ir: ProjectIr): { ok: true; artifact: MaterializedArtifact } | { ok: false; issues: readonly { code: string; message: string }[] } {
  // Fail-closed at the artifact boundary (§8): the PROJECT payload (and its
  // content hash) is re-checked through the single PROJECT layer BEFORE any
  // artifact is derived. The root validateIr alone would not re-bind the payload
  // hash, so a tampered goal/requirement must be refused HERE, never rendered.
  const check = validateProjectIr(ir);
  if (!check.ok) {
    return { ok: false, issues: check.issues.map((i) => ({ code: String(i.code), message: String(i.message) })) };
  }
  const build = buildArtifact({
    ir,
    artifactType: "DOCUMENT",
    payload: { format: "markdown", markdown: renderSpecMarkdown(ir) },
    metadata: { projectId: ir.payload.projectId, tenantId: ir.payload.tenantId, sourceStatus: ir.payload.status },
    provenance: ir.provenance,
  });
  if (!build.ok) {
    return { ok: false, issues: build.issues.map((i) => ({ code: String(i.code), message: String(i.message) })) };
  }
  // The deterministic target representation the sanctioned renderer will bind.
  const markdown = renderSpecMarkdown(ir);
  const html = markdownToHtml(markdown, ir.payload.goal);

  // FOUNDATION-46: the SINGLE sanctioned F23 renderer turns the validated F22
  // Artifact into a bound, immutable RenderedArtifact. renderArtifact composes
  // validateArtifact (it refuses an unvalidated source), conserves the F16
  // provenance, and binds contentHash over the canonical rendered core — so the
  // served representation is cryptographically traceable to the artifact + IR.
  const rendered = renderArtifact(build.artifact, {
    targetType: "DOCUMENT",
    targetVersion: RENDERER_ENGINE_VERSION,
    rendererId: RENDERER_ENGINE_ID,
    rendererVersion: RENDERER_ENGINE_VERSION,
    payload: { format: "markdown+html", markdown, html },
    metadata: { projectId: ir.payload.projectId, tenantId: ir.payload.tenantId, renderFormat: "markdown+html" },
  });
  if (!rendered.ok) {
    return { ok: false, issues: rendered.issues.map((i) => ({ code: String(i.code), message: String(i.message) })) };
  }
  // Binding, not trust: re-validate the produced rendered artifact fail-closed.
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
): MaterializedArtifact {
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

/* ------------------------------ tool plane ------------------------------- */

/** Register the approval-gated project materialization tool on the EXISTING
 *  registry. Called once at the composition root (server buildStores). */
export function registerProjectTool(registry: ToolRegistry): void {
  registry.register(
    {
      id: PROJECT_TOOL_ID,
      version: "1.0.0",
      description: "Materialize a governed PROJECT specification into a DOCUMENT artifact (requires human validation).",
      inputSchema: {
        required: ["projectIrJson"],
        properties: { projectIrJson: "string", projectId: "string" },
      },
      riskLevel: "SENSITIVE",
      capabilities: ["project.spec"],
      requiresApproval: true,
      deterministic: true,
      networkAccess: false,
      filesystemAccess: false,
      idempotencyPolicy: "required",
    },
    (input) => {
      const raw = String(input.projectIrJson ?? "");
      let ir: unknown;
      try {
        ir = JSON.parse(raw);
      } catch {
        throw new ToolError("INVALID_PROJECT_IR_JSON");
      }
      const check = validateProjectIr(ir);
      if (!check.ok) throw new ToolError("PROJECT_IR_INVALID");
      const built = buildSpecArtifact(ir as ProjectIr);
      if (!built.ok) throw new ToolError("ARTIFACT_BUILD_FAILED");
      const a = built.artifact;
      return {
        projectId: String(input.projectId ?? (ir as ProjectIr).payload.projectId),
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

/* --------------------------- project lifecycle --------------------------- */

function projectIdFor(ctx: SliceCtx, requirement: string): string {
  const h = hashContent({ tenantId: ctx.tenantId, traceId: ctx.traceId, requirement });
  return `run_${h.slice(0, 24)}`;
}

export type ProjectSliceResult =
  | { ok: true; view: ProjectView }
  | { ok: false; error: string; issues?: readonly { code: string; message: string }[] };

export interface ProjectView {
  projectId: string;
  tenantId: string;
  validationState: string;
  projectIr: ProjectIr | null;
  approvalId: string | null;
  artifact: { artifactId: string; contentHash: string } | null;
  executionRunId: string | null;
  proof: ExecutionProof | null;
  /** STATE-10: the associated CRM client id (content-addressed leadId) or null. */
  clientId: string | null;
}

interface ProjectRecord {
  projectId: string;
  projectIr: ProjectIr;
  validationState: string;
  approvalId: string | null;
  executionRunId: string | null;
  artifact: { artifactId: string; contentHash: string } | null;
  /** STATE-10: the associated CRM client id (canonical) or null. */
  clientId?: string | null;
}

/** STATE-10: a tenant's governed PROJECT summary (read-only ERP projection). */
export interface ProjectSummary {
  projectId: string;
  tenantId: string;
  validationState: string;
  clientId: string | null;
  goal: string;
}

/** ÉTAPE A/B/C/D (create): requirement -> validated PROJECT IR -> governed draft
 *  run -> PENDING approval (VALIDATION_REQUIRED). No artifact is produced until a
 *  human APPROVES (fail-closed: an invalid IR never reaches governance). */
/** STATE-10: normalise an optional client association to a stable id token or null. */
function normalizeClientId(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * STATE-10 ERP CORE — fail-closed validation of a CLIENT association.
 * The referenced client must exist AS THE CALLER'S OWN CRM CLIENT record. This
 * reads ONLY the generic, tenant-scoped run row via the injected DataStorePort
 * (`findRun` is non-throwing and tenant-bound), so a mere identifier can NEVER
 * traverse a tenant boundary (§18): a client id from another tenant simply is not
 * found here. A record that exists but is not a CRM lead at stage CLIENT is
 * refused. There is NO coupling to the CRM contract/module — the check reads the
 * durable record shape, staying inside the single PROJECT consumer (§/guard 14af).
 */
async function assertClientAssociable(
  deps: ProjectSliceDeps,
  ctx: SliceCtx,
  clientId: string | null,
): Promise<string | null> {
  if (!clientId) return null;
  const run = await deps.store.findRun(ctx.tenantId, clientId); // tenant-gated, non-throwing
  const rec = run?.result as { recordType?: string; stage?: string } | undefined;
  if (!rec || rec.recordType !== "crm-lead" || rec.stage !== "CLIENT") return "CLIENT_NOT_FOUND";
  return null;
}

export async function createProject(deps: ProjectSliceDeps, ctx: SliceCtx, input: ProjectCreateInput): Promise<ProjectSliceResult> {
  const spec = normalizeSpec(input);
  // STATE-10: validate the optional CLIENT association BEFORE any governance (§8/§18).
  const clientId = normalizeClientId(input.clientId);
  const assocError = await assertClientAssociable(deps, ctx, clientId);
  if (assocError) return { ok: false, error: assocError };
  // Bind the association into the existing, hash-bound PROJECT IR metadata channel
  // (no new contract field; a project without a client keeps byte-identical metadata).
  const metadata: ProjectMetadata = clientId ? { ...spec.metadata, clientId } : spec.metadata;
  const projectId = projectIdFor(ctx, spec.requirement);
  const built = buildProjectIr({
    projectId,
    tenantId: ctx.tenantId,
    requirement: spec.requirement,
    goal: spec.goal,
    requirements: spec.requirements,
    personas: spec.personas,
    scope: spec.scope,
    constraints: spec.constraints,
    ambiguities: spec.ambiguities,
    deliverables: spec.deliverables,
    acceptanceCriteria: spec.acceptanceCriteria,
    status: "PROPOSED",
    metadata,
  });
  if (!built.ok) {
    return { ok: false, error: "PROJECT_IR_INVALID", issues: built.issues.map((i) => ({ code: String(i.code), message: String(i.message) })) };
  }
  const ir = built.ir;

  // Governed draft run = the durable PROJECT record (reused RunRegistry).
  const run = await deps.runs.create(ctx, { taskClass: "L4_HUMAN_APPROVAL", actorId: ctx.actorId, toolName: PROJECT_TOOL_ID, runId: projectId });
  const record: ProjectRecord = {
    projectId,
    projectIr: ir,
    validationState: "PROPOSED",
    approvalId: null,
    executionRunId: null,
    artifact: null,
    clientId,
  };
  await deps.store.updateRun(ctx, projectId, { result: record });
  // Move the draft into the human-validation state (a real transition).
  await deps.runs.queue(ctx, projectId);
  await deps.runs.start(ctx, projectId);

  // HUMAN VALIDATION gate: a PENDING approval bound to the project run.
  const approval = await deps.approvals.request(ctx, { toolId: PROJECT_TOOL_ID, actorId: ctx.actorId ?? "anonymous", runId: projectId });
  record.validationState = "VALIDATION_REQUIRED";
  record.approvalId = approval.approvalId;
  await deps.store.updateRun(ctx, projectId, { result: record });

  return { ok: true, view: toView(record, null) };
}

/** ÉTAPE D (validate) + E + F (approve -> spec -> artifact -> proof) or DENY.
 *  The approval resolve is the REAL state transition; EXECUTED/proof only happens
 *  after a human APPROVED the draft (an unvalidated request can never produce an
 *  approved artifact). */
export async function validateProject(deps: ProjectSliceDeps, ctx: SliceCtx, projectId: string, decision: "APPROVED" | "DENIED"): Promise<ProjectSliceResult> {
  let run;
  try {
    run = await deps.store.getRun(ctx, projectId);
  } catch {
    return { ok: false, error: "PROJECT_NOT_FOUND" };
  }
  const record = run.result as ProjectRecord | undefined;
  if (!record || !record.projectIr) return { ok: false, error: "PROJECT_NOT_FOUND" };
  if (record.validationState !== "VALIDATION_REQUIRED") {
    return { ok: false, error: "INVALID_TRANSITION" };
  }
  const approvalId = record.approvalId;
  if (!approvalId) return { ok: false, error: "APPROVAL_MISSING" };

  if (decision === "DENIED") {
    await deps.approvals.resolve(ctx, approvalId, "REJECTED");
    record.validationState = "DENIED";
    await deps.store.updateRun(ctx, projectId, { result: record });
    await deps.runs.fail(ctx, projectId, { error: "VALIDATION_DENIED" });
    return { ok: true, view: toView(record, null) };
  }

  // APPROVE: real human validation, then governed materialization via Operator.
  await deps.approvals.resolve(ctx, approvalId, "APPROVED");
  record.validationState = "APPROVED";
  await deps.store.updateRun(ctx, projectId, { result: record });

  const idempotencyKey = `${projectId}:materialize:v1`;
  const outcome = await deps.operator.execute(
    { tenantId: ctx.tenantId, traceId: ctx.traceId, actorId: ctx.actorId, approvalId, idempotencyKey },
    PROJECT_TOOL_ID,
    { projectIrJson: JSON.stringify(record.projectIr), projectId },
  );
  if (!outcome.ok) {
    record.validationState = "VALIDATION_REQUIRED";
    await deps.store.updateRun(ctx, projectId, { result: record });
    return { ok: false, error: outcome.error ?? "MATERIALIZATION_FAILED" };
  }

  const output = outcome.output as { artifactId: string; contentHash: string };
  record.artifact = { artifactId: output.artifactId, contentHash: output.contentHash };
  record.executionRunId = outcome.runId;
  record.validationState = "EXECUTED";
  await deps.store.updateRun(ctx, projectId, { result: record });
  await deps.runs.complete(ctx, projectId, { materialized: true }, record);

  const proof = await deriveExecutionProof(deps.store, ctx, outcome.runId, outcome.executionId === "replay" ? null : outcome.executionId);
  return { ok: true, view: toView(record, proof) };
}

/** Read the governed PROJECT state (a tenant-gated, read-only projection). */
export async function getProject(deps: ProjectSliceDeps, ctx: SliceCtx, projectId: string): Promise<ProjectSliceResult> {
  let run;
  try {
    run = await deps.store.getRun(ctx, projectId);
  } catch {
    return { ok: false, error: "PROJECT_NOT_FOUND" };
  }
  const record = run.result as ProjectRecord | undefined;
  if (!record || !record.projectIr) return { ok: false, error: "PROJECT_NOT_FOUND" };
  // Refresh the live approval status for a still-pending project (fail-closed).
  if (record.validationState === "VALIDATION_REQUIRED" && record.approvalId) {
    const status = await deps.approvals.status(ctx, record.approvalId);
    if (status === "EXPIRED") record.validationState = "DENIED";
  }
  const proof = record.executionRunId ? await deriveExecutionProof(deps.store, ctx, record.executionRunId, null) : null;
  return { ok: true, view: toView(record, proof) };
}

/** Serve the materialized artifact bytes (Markdown or HTML). Reads ONLY through
 *  the injected DataStorePort, tenant-gated; never fabricates content. */
export async function getProjectArtifact(
  deps: ProjectSliceDeps,
  ctx: SliceCtx,
  projectId: string,
  format: "markdown" | "html",
): Promise<{ ok: true; contentType: string; body: string } | { ok: false; error: string }> {
  let run;
  try {
    run = await deps.store.getRun(ctx, projectId);
  } catch {
    return { ok: false, error: "PROJECT_NOT_FOUND" };
  }
  const record = run.result as ProjectRecord | undefined;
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
  // FOUNDATION-46: only a representation actually produced + bound by the SINGLE
  // sanctioned F23 renderer may be served. A run without a RenderedArtifact is
  // NOT READY (fail-closed) — the renderer is load-bearing on the serve path,
  // never a decorative call that can be removed without breaking serving.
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

function toView(record: ProjectRecord, proof: ExecutionProof | null): ProjectView {
  return {
    projectId: record.projectId,
    tenantId: record.projectIr.payload.tenantId,
    validationState: record.validationState,
    projectIr: record.projectIr,
    approvalId: record.approvalId,
    artifact: record.artifact,
    executionRunId: record.executionRunId,
    proof,
    // STATE-10: prefer the durable record field; fall back to the bound IR metadata.
    clientId: record.clientId ?? (typeof record.projectIr.payload.metadata.clientId === "string" ? record.projectIr.payload.metadata.clientId : null),
  };
}

/**
 * STATE-10 ERP CORE — the tenant's governed PROJECT list (a read-only ERP
 * projection). It reads ONLY through the injected DataStorePort (tenant-gated),
 * excludes CRM/other records, and never fabricates a project. Powers the cockpit
 * "Active projects" / "Projects by client" views and the CLIENT -> PROJECT link.
 */
export async function listProjects(deps: ProjectSliceDeps, ctx: SliceCtx): Promise<{ ok: true; projects: ProjectSummary[] }> {
  const runs = await deps.store.listRuns(ctx); // tenant-gated
  const projects = runs
    .map((r) => r.result as ProjectRecord | undefined)
    .filter((rec): rec is ProjectRecord => !!rec && !!rec.projectIr && rec.projectIr.irType === "PROJECT")
    .map((rec) => ({
      projectId: rec.projectId,
      tenantId: rec.projectIr.payload.tenantId,
      validationState: rec.validationState,
      clientId: rec.clientId ?? (typeof rec.projectIr.payload.metadata.clientId === "string" ? rec.projectIr.payload.metadata.clientId : null),
      goal: rec.projectIr.payload.goal,
    }));
  return { ok: true, projects };
}

/** Deterministic content fingerprint reused for cross-checks (single hash). */
export function specFingerprint(ir: ProjectIr): string {
  return createHash("sha256").update(renderSpecMarkdown(ir)).digest("hex");
}
