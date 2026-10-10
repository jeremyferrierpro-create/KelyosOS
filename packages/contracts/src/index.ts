// @kelyos/contracts — deterministic core contracts (FOUNDATION-01).
// Blueprint: KELYOS-VNEXT-BLUEPRINT §contracts + implementation plan §6.
// No IO, no model access, no secrets. Pure types + validators.

import { randomUUID } from "node:crypto";

export const TASK_CLASSES = [
  "L0_DIRECT",
  "L0_DATA",
  "L1_LOCAL",
  "L2_LOCAL_AI",
  "L3_EXTERNAL_AI",
  "L4_HUMAN_APPROVAL",
] as const;
export type TaskClass = (typeof TASK_CLASSES)[number];

export const ROUTE_KINDS = ["CORE_TOOL", "LLM_PLAN", "CLARIFY", "REFUSE"] as const;
export type RouteKind = (typeof ROUTE_KINDS)[number];

export const GOVERNOR_VERDICTS = ["ALLOW", "DENY", "DEFER", "FALLBACK_EXTERNAL"] as const;
export type GovernorVerdictType = (typeof GOVERNOR_VERDICTS)[number];

export const DATA_CLASSES = ["PUBLIC", "INTERNAL", "CONFIDENTIAL", "SENSITIVE"] as const;
export type DataClass = (typeof DATA_CLASSES)[number];

export const AI_TASKS = ["chat", "plan", "embedding", "vision", "code"] as const;
export type AITask = (typeof AI_TASKS)[number];

export interface TenantContext {
  tenantId: string;
}

export interface TraceContext {
  traceId: string;
}

export interface ExecutionContext extends TenantContext, TraceContext {
  channel?: string;
  actorId?: string;
}

export interface KelyosRequest extends ExecutionContext {
  input: string;
}

export interface KelyosResponse {
  ok: boolean;
  taskClass: TaskClass;
  execution: "deterministic" | "ai-gated" | "refused" | "clarify";
  aiGateway: "NOT_CALLED" | "CALLED";
  output: string;
  record: DecisionRecord;
}

export interface Intent {
  kind: "DETERMINISTIC" | "AMBIGUOUS" | "SENSITIVE" | "OUT_OF_SCOPE";
  confidence: number;
  route: RouteKind;
  taskClass: TaskClass;
  aiRequired: boolean;
  requiresApproval: boolean;
  reason: string;
}

export interface ToolRequest extends ExecutionContext {
  toolName: string;
  input: Record<string, unknown>;
  risk: "READ" | "WRITE" | "SENSITIVE" | "DESTRUCTIVE" | "EXTERNAL";
  idempotencyKey: string;
}

export interface AIRequest extends ExecutionContext {
  requestId: string;
  task: AITask;
  modelId: string;
  priority: "voice-interactive" | "operator-plan" | "batch-ingest";
  timeoutMs: number;
  idempotencyKey: string;
  dataClass: DataClass;
  /** FOUNDATION-09: the real prompt handed to the LOCAL provider for ONE
   *  governed inference. It is TRANSIENT — never persisted, never journalled,
   *  never hashed and never echoed back (mission §11 / F08 §11). Optional so
   *  every pre-F09 AIRequest keeps compiling. */
  prompt?: string;
  /** Cloud fallback requires explicit per-call opt-in (fail-closed). */
  allowCloudFallback?: boolean;
  explicitOptIn?: boolean;
  /** Payload was redacted before any external use. */
  redacted?: boolean;
  /** FOUNDATION-15: TRANSIENT context hints used ONLY by the Governor admission
   *  gate (never persisted/hashed). `contextMaxTokens` overrides the model's
   *  declared window; `contextMinRequiredTokens` declares the irreducible
   *  minimum the task needs — over the ceiling => CONTEXT_TOO_LARGE. Absent =>
   *  the Governor falls back to the registry window, then the policy default. */
  contextMaxTokens?: number | null;
  contextMinRequiredTokens?: number | null;
  /** FOUNDATION-16 (§15): intelligence-request contract completion. ALL
   *  fields below are OPTIONAL and ADDITIVE — every pre-F16 AIRequest keeps
   *  compiling and every existing validator keeps its exact verdict. They
   *  carry correlation + caller INTENT for future intelligence subsystems;
   *  they are hints, NEVER authority: admission stays the single Governor's
   *  decision and certification stays the registry's. A `modelPreference` can
   *  never override `modelId` admission, and `requestedMode` can never widen
   *  the external/privacy gates (which read explicitOptIn/allowCloudFallback/
   *  redacted/dataClass only). */
  runId?: string;
  /** Assembled context REFERENCES only (ids + summaries). Raw payload is
   *  carried by the transient `prompt` and is never duplicated here. */
  context?: readonly { sourceId: string; summary?: string }[];
  /** Stable identifier of the privacy policy applied at intake; absent =>
   *  UNKNOWN. Never invented by intermediate layers. */
  privacyPolicy?: string;
  /** Caller INTENT, not a decision: AUTO leaves the classifier + Governor
   *  free; LOCAL_ONLY forbids any external path; EXTERNAL_ALLOWED is honored
   *  ONLY when the explicit opt-in + redaction + data-class gates also pass. */
  requestedMode?: "AUTO" | "LOCAL_ONLY" | "EXTERNAL_ALLOWED";
  /** Preferred model (hint). The Governor + registry certification remain the
   *  sole authority; an unregistered preference is DENIED, never guessed. */
  modelPreference?: string;
  /** Declared resource requirements (planning values, never measurements;
   *  null/absent => UNKNOWN). They can only TIGHTEN admission, never loosen it. */
  resourceRequirements?: {
    maxVramMiB?: number | null;
    maxLatencyMs?: number | null;
    contextTokens?: number | null;
  };
}

export interface GovernorRequest {
  aiRequest: AIRequest;
  taskClass: TaskClass;
}

export interface GovernorVerdict {
  verdict: GovernorVerdictType;
  reason: string;
  queuePos?: number;
  retryAfterMs?: number;
  degraded: boolean;
  /** FOUNDATION-15: the underlying admission verdict/reason produced by the ONE
   *  admission policy (`decideAdmission`). Exposes FAIL_CLOSED and the distinct
   *  MODEL_TOO_LARGE / CONTEXT_TOO_LARGE / RESOURCE causes WITHOUT changing the
   *  legacy `verdict` vocabulary (ALLOW/DENY/DEFER/FALLBACK_EXTERNAL). */
  admissionVerdict?: AdmissionVerdict;
  admissionReason?: AdmissionReason;
}

/** Observability record emitted for every AI decision (§15). No secrets. */
export interface DecisionRecord extends TraceContext, TenantContext {
  taskClass: TaskClass;
  requestedModel: string | null;
  activeModel: string | null;
  governorVerdict: GovernorVerdictType | "NOT_ASKED";
  reason: string;
  degraded: boolean;
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  /** FOUNDATION-16 (§19): richer validation is ADDITIVE. `ok` is the stable
   *  "valid" bit every existing validator already returns; the fields below
   *  are optional so no pre-F16 validator or caller is touched. A validator
   *  is deterministic whenever possible and records every silent change in
   *  `repairs`; a LLM is never its own validator (see intelligence.ts). */
  warnings?: string[];
  /** Deterministic repairs the validator applied (recorded, never silent). */
  repairs?: string[];
  /** Validator confidence 0..1; null/absent => UNKNOWN (never invented). */
  confidence?: number | null;
  /** Stable version tag of the validator that produced this result (e.g. "f16.1"). */
  validatorVersion?: string;
}

// -- FOUNDATION-05: application execution core (plan layer 9 / gate G6) ------
// The deterministic Request -> Intent -> Application Action -> Tool -> Policy ->
// Approval -> Validation -> Execution -> Run -> Event -> Proof -> Response
// chain. These contracts reuse Intent / RouteKind / TaskClass / ExecutionContext
// above; they add no parallel taxonomy.

/** §13 stable, client-safe error taxonomy. Never a raw driver/PG detail. */
export const APPLICATION_ERROR_CODES = [
  "INVALID_INPUT",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "APPROVAL_REQUIRED",
  "APPROVAL_EXPIRED",
  "NOT_FOUND",
  "CONFLICT",
  "IDEMPOTENCY_CONFLICT",
  "TOOL_FAILURE",
  "DATA_FAILURE",
  "POLICY_DENIED",
  "INTERNAL_ERROR",
] as const;
export type ApplicationErrorCode = (typeof APPLICATION_ERROR_CODES)[number];

/** Outcome category of the deterministic execution (no model path). */
export const APPLICATION_EXECUTIONS = [
  "deterministic",
  "approval_required",
  "refused",
  "clarify",
] as const;
export type ApplicationExecution = (typeof APPLICATION_EXECUTIONS)[number];

/** Server-controlled identity context for one application command (§16).
 *  A command carries the authenticated server-side identity (actorId) and the
 *  traceId ONLY — never a client-chosen tenantId. The engine assigns the tenant
 *  authoritatively from the actor; any tenantId a client might try to smuggle
 *  is ignored, so a caller cannot select another tenant's scope. */
export interface ApplicationContext {
  traceId: string;
  actorId: string;
  channel?: string;
  /** Optional idempotency key: same key + same params replays, same key +
   *  different params conflicts (§9). */
  idempotencyKey?: string;
  /** Present when continuing a previously-issued approval (§10). */
  approvalId?: string;
}

/** A single business request handed to the application engine. */
export interface ApplicationCommand {
  commandId: string;
  input: string;
  context: ApplicationContext;
}

/** Execution proof derived ONLY from persisted run + event rows (§14).
 *  FOUNDATION-06 §11 widens the minimal verifiable set (tool, final status,
 *  timestamps, idempotency key, result) — every added field is read from the
 *  persisted run row; when data does not exist it stays null/absent, never
 *  invented. Optional so pre-existing proofs remain valid. */
export interface ExecutionProof {
  runId: string;
  tenantId: string;
  traceId: string;
  /** Persisted per-run event sequence values, in order. */
  eventSeq: number[];
  /** Persisted event types, in run_seq order. */
  eventTypes: string[];
  /** The persisted tool execution id, when a tool ran. */
  executionId: string | null;
  /** True when the run reached a terminal state (COMPLETED/FAILED/CANCELLED). */
  finalized: boolean;
  /** Persisted tool name, when a tool was bound to the run. */
  toolId?: string | null;
  /** Persisted final run status. */
  status?: string | null;
  /** Persisted deterministic result payload, when present. */
  result?: unknown;
  /** Persisted idempotency key guarding the run, when present. */
  idempotencyKey?: string | null;
  /** Persisted run timestamps. */
  createdAt?: string;
  startedAt?: string | null;
  finishedAt?: string | null;
}

/** The Response of the full chain. `aiGateway` is a literal NOT_CALLED: the
 *  FOUNDATION-05 core is deterministic and never invokes a model (§4). */
export interface ApplicationResult {
  ok: boolean;
  commandId: string;
  traceId: string;
  tenantId: string;
  taskClass: TaskClass;
  route: RouteKind;
  intent: Intent;
  execution: ApplicationExecution;
  aiGateway: "NOT_CALLED";
  toolId: string | null;
  runId: string | null;
  /** Persisted run status (mirrors RunRow.status; null when no run was created). */
  status: string | null;
  output: unknown;
  proof: ExecutionProof | null;
  error?: ApplicationErrorCode;
  /** True when a settled run was replayed instead of re-executed (§9). */
  replay?: boolean;
  /** Present when a sensitive action opened a PENDING approval (§10). */
  approvalId?: string;
}

export function newCommandId(): string {
  return newRequestId("cmd");
}

/** External cloud provider interface (capability declaration + privacy gate). No real cloud call in FOUNDATION-01. */
export interface ExternalAIProvider {
  readonly name: string;
  readonly capabilities: string[];
  request(redactedPrompt: string, ctx: ExecutionContext): Promise<{ ok: boolean; outputRef?: string; error?: string }>;
}

/** FOUNDATION-08 provider availability view. `reason` is a stable code: OK /
 *  MODEL_NOT_INSTALLED / OLLAMA_UNAVAILABLE / PROVIDER_UNSUPPORTED. Nothing is
 *  ever invented: an unreachable backend or an uninstalled model stays honest. */
export interface ProviderStatus {
  available: boolean;
  reason: string;
  /** Installed model names discovered on the backend (when reachable). */
  installed: string[];
}

/** FOUNDATION-08 load/unload outcome. A load never downloads a model: an
 *  uninstalled or unreachable backend yields ok:false with a structured code. */
export interface ProviderLoadResult {
  ok: boolean;
  state: "LOADED" | "RELEASED" | "FAILED" | "UNAVAILABLE";
  error?: string;
}

/** Local model provider interface. Only the AI Gateway may hold an instance.
 *  FOUNDATION-08: the lifecycle operations are OPTIONAL so the deterministic
 *  E2E stubs (which implement only `infer`) keep working; the real backend
 *  provider implements them. ALL of them perform their network IO inside
 *  gateway.ts — never elsewhere (single-frontier invariant, guard 14n). */
export interface LocalModelProvider {
  readonly id: string;
  readonly capabilities: string[];
  /** FOUNDATION-09: a REAL provider may also return the normalized generated
   *  `text` and measured `usage`. Both are optional so the deterministic F08
   *  stubs (which return only `outputRef`) keep working unchanged. `usage`
   *  null/absent means UNKNOWN, never a fabricated count. */
  infer(
    req: AIRequest,
  ): Promise<{ ok: boolean; outputRef?: string; error?: string; text?: string | null; usage?: InferenceUsage | null }>;
  discover?(): Promise<string[]>;
  status?(modelId: string): Promise<ProviderStatus>;
  load?(modelId: string): Promise<ProviderLoadResult>;
  unload?(modelId: string): Promise<ProviderLoadResult>;
}

export function newTraceId(): string {
  return randomUUID();
}

export function newRequestId(prefix = "req"): string {
  return `${prefix}_${randomUUID()}`;
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

export function validateTenantContext(ctx: unknown): ValidationResult {
  const errors: string[] = [];
  const c = ctx as Partial<TenantContext>;
  if (!c || !isNonEmptyString(c.tenantId)) errors.push("TENANT_MISSING: tenantId is required");
  return { ok: errors.length === 0, errors };
}

export function validateTraceContext(ctx: unknown): ValidationResult {
  const errors: string[] = [];
  const c = ctx as Partial<TraceContext>;
  if (!c || !isNonEmptyString(c.traceId)) errors.push("TRACE_MISSING: traceId is required");
  return { ok: errors.length === 0, errors };
}

export function validateExecutionContext(ctx: unknown): ValidationResult {
  return combine(validateTenantContext(ctx), validateTraceContext(ctx));
}

export function validateKelyosRequest(req: unknown): ValidationResult {
  const errors: string[] = [];
  const base = validateExecutionContext(req);
  errors.push(...base.errors);
  const r = req as Partial<KelyosRequest>;
  if (!r || !isNonEmptyString(r.input)) errors.push("INVALID_REQUEST: input is required");
  else if (r.input.length > 8000) errors.push("INVALID_REQUEST: input exceeds 8000 chars");
  return { ok: errors.length === 0, errors };
}

export function validateAIRequest(req: unknown): ValidationResult {
  const errors: string[] = [];
  const base = validateExecutionContext(req);
  errors.push(...base.errors);
  const r = req as Partial<AIRequest>;
  if (!r || !isNonEmptyString(r.requestId)) errors.push("INVALID_REQUEST: requestId is required");
  if (!r || !(AI_TASKS as readonly string[]).includes(String(r.task)))
    errors.push(`INVALID_REQUEST: task must be one of ${(AI_TASKS as readonly string[]).join(",")}`);
  if (!r || !isNonEmptyString(r.modelId)) errors.push("INVALID_REQUEST: modelId is required");
  if (!r || !isNonEmptyString(r.idempotencyKey)) errors.push("INVALID_REQUEST: idempotencyKey is required");
  if (!r || typeof r.timeoutMs !== "number" || !(r.timeoutMs >= 1000 && r.timeoutMs <= 300000))
    errors.push("INVALID_REQUEST: timeoutMs must be within 1000..300000");
  if (!r || !(DATA_CLASSES as readonly string[]).includes(String(r.dataClass)))
    errors.push(`INVALID_REQUEST: dataClass must be one of ${(DATA_CLASSES as readonly string[]).join(",")}`);
  // Privacy gate shape: external path flags must be explicit booleans when present.
  for (const f of ["allowCloudFallback", "explicitOptIn", "redacted"] as const) {
    const v = (r as Record<string, unknown> | undefined)?.[f];
    if (v !== undefined && typeof v !== "boolean") errors.push(`INVALID_REQUEST: ${f} must be boolean`);
  }
  return { ok: errors.length === 0, errors };
}

export function validateGovernorRequest(req: unknown): ValidationResult {
  const errors: string[] = [];
  const r = req as Partial<GovernorRequest>;
  if (!r || typeof r !== "object") return { ok: false, errors: ["INVALID_REQUEST: GovernorRequest must be an object"] };
  if (!r.taskClass || !(TASK_CLASSES as readonly string[]).includes(r.taskClass))
    errors.push(`INVALID_REQUEST: taskClass must be one of ${(TASK_CLASSES as readonly string[]).join(",")}`);
  const inner = validateAIRequest(r.aiRequest);
  errors.push(...inner.errors);
  return { ok: errors.length === 0, errors };
}

/** Fail-closed validation of an application command (§12). The engine must not
 *  execute anything unless this returns ok. Requires the server-side identity
 *  (actorId) + traceId; it never requires a client tenantId (§16). */
export function validateApplicationCommand(cmd: unknown): ValidationResult {
  const errors: string[] = [];
  if (!cmd || typeof cmd !== "object" || Array.isArray(cmd)) {
    return { ok: false, errors: ["INVALID_INPUT: command must be an object"] };
  }
  const c = cmd as Partial<ApplicationCommand>;
  if (!isNonEmptyString(c.commandId)) errors.push("INVALID_INPUT: commandId is required");
  if (!c.context || typeof c.context !== "object") {
    errors.push("INVALID_INPUT: context is required");
  } else {
    const ctx = c.context as Partial<ApplicationContext>;
    if (!isNonEmptyString(ctx.traceId)) errors.push("UNAUTHORIZED: traceId is required");
    if (!isNonEmptyString(ctx.actorId)) errors.push("UNAUTHORIZED: actorId (server identity) is required");
    if (ctx.idempotencyKey !== undefined && !isNonEmptyString(ctx.idempotencyKey)) {
      errors.push("INVALID_INPUT: idempotencyKey must be a non-empty string when present");
    }
  }
  if (!isNonEmptyString(c.input)) errors.push("INVALID_INPUT: input is required");
  else if (c.input.length > 8000) errors.push("INVALID_INPUT: input exceeds 8000 chars");
  return { ok: errors.length === 0, errors };
}

function combine(...results: ValidationResult[]): ValidationResult {
  const errors = results.flatMap((r) => r.errors);
  return { ok: errors.length === 0, errors };
}

// -- FOUNDATION-07: AI DEMAND & RESOURCE GOVERNOR ---------------------------
// A deterministic AI Demand expresses that an AI CAPACITY is potentially
// required — it never by itself means "load a model". Classification is
// deterministic (never a model): it consumes capability, tool availability,
// policy, tenant, sensitivity, consent, resource availability, external-AI
// permission and trace/run validity. These contracts reuse TaskClass and
// DataClass above (a single aligned taxonomy) and add no parallel system.

/** Deterministic AI-demand classification levels (mission F07 §2). */
export const DEMAND_LEVELS = [
  "L0_DIRECT",
  "L1_DETERMINISTIC_TOOL",
  "L2_LOCAL_AI",
  "L3_EXTERNAL_AI",
  "L4_DENIED",
] as const;
export type DemandLevel = (typeof DEMAND_LEVELS)[number];

export const SENSITIVITIES = ["NONE", "LOW", "HIGH"] as const;
export type Sensitivity = (typeof SENSITIVITIES)[number];

export const LATENCY_CLASSES = ["interactive", "standard", "batch"] as const;
export type LatencyClass = (typeof LATENCY_CLASSES)[number];

/** A single AI demand. tenant/run/trace are mandatory for a REAL AI execution
 *  (mission §11); the shape is validated fail-closed by validateAiDemand. */
export interface AiDemand {
  demandId: string;
  tenantId: string;
  runId: string;
  traceId: string;
  /** Capability the caller believes is required (e.g. clock, math, summarize,
   *  analyze, embed, vision, chat). Never assumed to imply a model load. */
  capability: string;
  /** The level the CALLER requests; the classifier may lower or deny it. */
  requestedLevel: DemandLevel;
  reason: string;
  inputClass: DataClass;
  outputClass: DataClass;
  sensitivity: Sensitivity;
  latencyClass: LatencyClass;
  /** Resource estimates: null when not measured (UNKNOWN, never invented). */
  estimatedTokens: number | null;
  estimatedVramMiB: number | null;
  externalAllowed: boolean;
  /** Explicit per-call external consent flags (fail-closed privacy gate). */
  externalOptIn?: boolean;
  redacted?: boolean;
  createdAt: string;
}

/** Deterministic classification outcome for an AI demand. */
export interface AiDemandDecision {
  demandId: string;
  /** Final level chosen by the classifier (may differ from requestedLevel). */
  level: DemandLevel;
  /** True only for L2/L3 (a model would actually be reached — via the gateway). */
  aiRequired: boolean;
  /** Aligned to the existing TaskClass taxonomy (no parallel enum). */
  taskClass: TaskClass;
  reason: string;
  /** True when the demand was denied or degraded (fail-closed). */
  denied: boolean;
}

export function newDemandId(): string {
  return newRequestId("demand");
}

const DEMAND_SENSITIVITY_SET: readonly string[] = SENSITIVITIES;
const DEMAND_LATENCY_SET: readonly string[] = LATENCY_CLASSES;
const DEMAND_LEVEL_SET: readonly string[] = DEMAND_LEVELS;
const DATA_CLASS_SET: readonly string[] = DATA_CLASSES;

/** Structural, fail-closed validation of an AI demand shape. */
export function validateAiDemand(d: unknown): ValidationResult {
  const errors: string[] = [];
  if (!d || typeof d !== "object" || Array.isArray(d)) {
    return { ok: false, errors: ["INVALID_DEMAND: AiDemand must be an object"] };
  }
  const x = d as Partial<AiDemand>;
  if (!isNonEmptyString(x.demandId)) errors.push("INVALID_DEMAND: demandId is required");
  if (!isNonEmptyString(x.capability)) errors.push("INVALID_DEMAND: capability is required");
  if (!x.requestedLevel || !DEMAND_LEVEL_SET.includes(x.requestedLevel))
    errors.push(`INVALID_DEMAND: requestedLevel must be one of ${DEMAND_LEVELS.join(",")}`);
  if (!x.inputClass || !DATA_CLASS_SET.includes(x.inputClass))
    errors.push("INVALID_DEMAND: inputClass must be a known DataClass");
  if (!x.outputClass || !DATA_CLASS_SET.includes(x.outputClass))
    errors.push("INVALID_DEMAND: outputClass must be a known DataClass");
  if (!x.sensitivity || !DEMAND_SENSITIVITY_SET.includes(x.sensitivity))
    errors.push(`INVALID_DEMAND: sensitivity must be one of ${SENSITIVITIES.join(",")}`);
  if (!x.latencyClass || !DEMAND_LATENCY_SET.includes(x.latencyClass))
    errors.push(`INVALID_DEMAND: latencyClass must be one of ${LATENCY_CLASSES.join(",")}`);
  if (x.estimatedTokens !== null && typeof x.estimatedTokens !== "number")
    errors.push("INVALID_DEMAND: estimatedTokens must be a number or null");
  if (x.estimatedVramMiB !== null && typeof x.estimatedVramMiB !== "number")
    errors.push("INVALID_DEMAND: estimatedVramMiB must be a number or null");
  if (typeof x.externalAllowed !== "boolean")
    errors.push("INVALID_DEMAND: externalAllowed must be boolean");
  for (const f of ["externalOptIn", "redacted"] as const) {
    const v = (x as Record<string, unknown>)[f];
    if (v !== undefined && typeof v !== "boolean") errors.push(`INVALID_DEMAND: ${f} must be boolean`);
  }
  return { ok: errors.length === 0, errors };
}

/** §11 tenant-bound / run-bound / trace-bound gate: a REAL AI execution must
 *  carry tenant + run + trace. Any missing binding fails closed. This is
 *  deliberately separate from the shape check so the classifier can emit an
 *  explicit TENANT_MISSING / RUN_MISSING / TRACE_MISSING reason (F07-07/08/09). */
export function validateAiDemandContext(d: unknown): ValidationResult {
  const errors: string[] = [];
  const x = d as Partial<AiDemand>;
  if (!x || !isNonEmptyString(x.tenantId)) errors.push("TENANT_MISSING: tenantId is required");
  if (!x || !isNonEmptyString(x.runId)) errors.push("RUN_MISSING: runId is required");
  if (!x || !isNonEmptyString(x.traceId)) errors.push("TRACE_MISSING: traceId is required");
  return { ok: errors.length === 0, errors };
}

// -- FOUNDATION-08: CONTROLLED LOCAL INFERENCE ------------------------------
// A single, strictly governed inference path. It is reached ONLY after the
// classifier said a model is required, the governor sanctioned the resource,
// a reservation was acquired, the model is CERTIFIED and the provider reports
// it AVAILABLE. If any precondition is missing the request is DENIED / DEFERRED
// / BLOCKED and NO model is ever called (fail-closed, NO-LLM-first is about
// BOOT + deterministic paths; a governed L2 inference may legitimately reach
// the gateway). Nothing here fakes a result: an unavailable backend or a
// missing model is reported honestly as BLOCKED.

/** Outcome taxonomy for a controlled inference attempt (mission F08 §10/§11). */
export const INFERENCE_STATUSES = ["OK", "DENIED", "DEFERRED", "BLOCKED"] as const;
export type InferenceStatus = (typeof INFERENCE_STATUSES)[number];

/** Structured input for the controlled inference plane. tenant/run/trace and a
 *  CERTIFIED modelId are mandatory; the prompt is never logged raw (§11). */
export interface InferenceRequest {
  inferenceId: string;
  tenantId: string;
  runId: string;
  traceId: string;
  modelId: string;
  prompt: string;
  task?: AITask;
  dataClass?: DataClass;
  idempotencyKey?: string;
  /** FOUNDATION-27 (§7, additive): assembled context REFERENCES only (source ids
   *  + optional summaries) mapped from a ContextSnapshot by the governed loop
   *  bridge. Transient like `prompt` — never persisted, never hashed, never
   *  journalled; carried ONLY so the governed AIRequest keeps its existing F16
   *  `AIRequest.context` seam. Absent keeps every pre-F27 request valid and
   *  every existing verdict unchanged. */
  context?: readonly { sourceId: string; summary?: string }[];
}

/** Token usage is reported only when the provider actually measured it; a null
 *  usage means UNKNOWN, never a fabricated count. */
export interface InferenceUsage {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
}

/** Structured, non-string-only output (mission §11). `aiGateway` is CALLED only
 *  when the governed gateway/provider path was actually driven. */
export interface InferenceResult {
  ok: boolean;
  status: InferenceStatus;
  inferenceId: string;
  tenantId: string;
  runId: string | null;
  traceId: string;
  modelId: string;
  output: string | null;
  usage: InferenceUsage | null;
  provider: string | null;
  durationMs: number | null;
  aiGateway: "CALLED" | "NOT_CALLED";
  replay: boolean;
  proof: ExecutionProof | null;
  error?: string;
}

export function newInferenceId(): string {
  return newRequestId("inf");
}

const INFERENCE_TASK_SET: readonly string[] = AI_TASKS;

/** Fail-closed shape + identity gate for a controlled inference request. The
 *  prompt length is bounded and the tenant/run/trace bindings are mandatory. */
export function validateInferenceRequest(req: unknown): ValidationResult {
  const errors: string[] = [];
  if (!req || typeof req !== "object" || Array.isArray(req)) {
    return { ok: false, errors: ["INVALID_INPUT: InferenceRequest must be an object"] };
  }
  const r = req as Partial<InferenceRequest>;
  if (!isNonEmptyString(r.tenantId)) errors.push("UNAUTHORIZED: tenantId is required");
  if (!isNonEmptyString(r.runId)) errors.push("INVALID_INPUT: runId is required");
  if (!isNonEmptyString(r.traceId)) errors.push("INVALID_INPUT: traceId is required");
  if (!isNonEmptyString(r.modelId)) errors.push("INVALID_INPUT: modelId is required");
  if (!isNonEmptyString(r.prompt)) errors.push("INVALID_INPUT: prompt is required");
  else if (r.prompt.length > 8000) errors.push("INVALID_INPUT: prompt exceeds 8000 chars");
  if (r.task !== undefined && !INFERENCE_TASK_SET.includes(String(r.task)))
    errors.push(`INVALID_INPUT: task must be one of ${AI_TASKS.join(",")}`);
  if (r.dataClass !== undefined && !DATA_CLASS_SET.includes(String(r.dataClass)))
    errors.push(`INVALID_INPUT: dataClass must be a known DataClass`);
  if (r.idempotencyKey !== undefined && !isNonEmptyString(r.idempotencyKey))
    errors.push("INVALID_INPUT: idempotencyKey must be a non-empty string when present");
  // FOUNDATION-27 (§7, additive): context stays an OPTIONAL transient reference.
  // When present every entry must carry a non-empty sourceId (a reference, never
  // a payload) so a governed AIRequest.context can never smuggle raw content.
  if (r.context !== undefined) {
    if (!Array.isArray(r.context)) errors.push("INVALID_INPUT: context must be an array of references when present");
    else
      r.context.forEach((c, i) => {
        if (!c || typeof c !== "object" || !isNonEmptyString((c as { sourceId?: unknown }).sourceId))
          errors.push(`INVALID_INPUT: context[${i}].sourceId is required (reference only, never a payload)`);
      });
  }
  return { ok: errors.length === 0, errors };
}

// -- FOUNDATION-10: DETERMINISTIC MULTI-STEP RUNTIME ------------------------
// GOAL -> TASK -> PLAN -> STEPS -> DEPENDENCIES -> DECISION -> EXECUTION ->
// OBSERVATION -> REASSESSMENT -> ... -> COMPLETE / FAIL / BLOCKED / WAIT.
// NO LLM. These contracts add NO parallel taxonomy: they reuse TenantContext,
// TaskClass, DataClass and ExecutionProof defined above. The reference
// mechanism `$steps.<stepId>.output.<field>` is a DATA-dependency descriptor
// resolved deterministically (fail-closed) by the orchestration engine — the
// planner never imports a tool, it only names a registered tool by id.

/** Canonical step state machine (distinct from the RUN lifecycle machine in
 *  @kelyos/data/runs.ts). STOP is a CONTROL ACTION applied to the current
 *  decision cycle, never a step state and never a CANCELLED conversion. */
export const STEP_STATES = [
  "PENDING",
  "READY",
  "RUNNING",
  "WAITING_APPROVAL",
  "WAITING_EVENT",
  "COMPLETED",
  "FAILED",
  "SKIPPED",
  "CANCELLED",
] as const;
export type StepState = (typeof STEP_STATES)[number];

/** Settled states never transition again (fail-closed against silent retry). */
export const STEP_TERMINAL_STATES: readonly StepState[] = ["COMPLETED", "FAILED", "SKIPPED", "CANCELLED"];

/** Allowed step-state transitions. Any other transition is refused. A FAILED
 *  step is terminal: recovery only ever happens through an explicit REPLAN
 *  that installs a new plan revision, never an in-place silent retry. */
export const ALLOWED_STEP_TRANSITIONS: Record<StepState, readonly StepState[]> = {
  PENDING: ["READY", "SKIPPED", "CANCELLED"],
  READY: ["RUNNING", "WAITING_APPROVAL", "WAITING_EVENT", "SKIPPED", "CANCELLED", "FAILED"],
  RUNNING: ["COMPLETED", "FAILED", "WAITING_APPROVAL", "WAITING_EVENT", "CANCELLED"],
  WAITING_APPROVAL: ["RUNNING", "FAILED", "CANCELLED", "SKIPPED"],
  WAITING_EVENT: ["READY", "RUNNING", "FAILED", "CANCELLED", "SKIPPED"],
  COMPLETED: [],
  FAILED: [],
  SKIPPED: [],
  CANCELLED: [],
};

export function isTerminalStepState(s: StepState): boolean {
  return STEP_TERMINAL_STATES.includes(s);
}

export function allowedStepTransitions(from: StepState): readonly StepState[] {
  return ALLOWED_STEP_TRANSITIONS[from] ?? [];
}

/** A data dependency: the consumer step's `param` is filled from a
 *  `$steps.<stepId>.output.<field...>` reference resolved against a COMPLETED
 *  producer step's persisted output. */
export interface StepDataReference {
  param: string;
  ref: string;
}

/** One executable plan step. `toolId` references a registered tool by string
 *  id only (the plan layer never imports or invokes a tool). `input` is the
 *  static template; `dataRefs` override template params at resolve time. */
export interface PlanStep {
  stepId: string;
  toolId: string;
  input: Record<string, unknown>;
  /** EXECUTION dependencies: these step ids must already be COMPLETED. */
  dependsOn: string[];
  /** DATA dependencies resolved deterministically before execution. */
  dataRefs: StepDataReference[];
}

/** Validated, bounded loop guards. Exceeding either emits a STRUCTURED
 *  decision (never a silent stop). */
export interface OrchestrationLimits {
  maxSteps: number;
  maxCycles: number;
}

export interface Goal {
  goalId: string;
  objective: string;
  limits: OrchestrationLimits;
}

export interface Plan {
  planId: string;
  goalId: string;
  steps: PlanStep[];
}

/** Structured observation categories (persisted on the canonical EventStore;
 *  the domain shape lives here, the physical event types in @kelyos/data). */
export const OBSERVATION_TYPES = [
  "STEP_COMPLETED",
  "STEP_FAILED",
  "STEP_SKIPPED",
  "STEP_WAITING",
  "DECISION",
  "DATA_REF_RESOLVED",
  "DATA_REF_FAILED",
  "GOAL_COMPLETE",
  "GOAL_FAIL",
  "GOAL_BLOCKED",
  "GOAL_WAIT",
] as const;
export type ObservationType = (typeof OBSERVATION_TYPES)[number];

export const OBSERVATION_OUTCOMES = ["OK", "FAIL", "WAIT", "BLOCKED", "SKIP"] as const;
export type ObservationOutcome = (typeof OBSERVATION_OUTCOMES)[number];

/** A single structured observation. Bound to tenant (via the parent run) and
 *  the full goal/task/plan/step/execution identity. Never a raw console log. */
export interface Observation {
  traceId: string;
  goalId: string;
  taskId: string;
  planId: string;
  stepId: string | null;
  executionId: string | null;
  type: ObservationType;
  outcome: ObservationOutcome;
  data: Record<string, unknown>;
  timestamp: string;
}

/** Deterministic decision actions of the loop. STOP halts the current cycle
 *  without converting anything to CANCELLED. */
export const DECISION_ACTIONS = ["EXECUTE", "REPLAN", "WAIT", "COMPLETE", "FAIL", "BLOCKED", "STOP"] as const;
export type DecisionAction = (typeof DECISION_ACTIONS)[number];

export interface Decision {
  action: DecisionAction;
  reason: string;
  stepId: string | null;
  cycle: number;
  limit?: "MAX_STEPS" | "MAX_CYCLES";
}

/** Stable, client-safe orchestration error taxonomy (extends the §13 codes
 *  without redefining them). */
export const ORCHESTRATION_ERROR_CODES = [
  "INVALID_GOAL",
  "INVALID_PLAN",
  "DATA_REF_SYNTAX",
  "DATA_REF_SOURCE_NOT_FOUND",
  "DATA_REF_SOURCE_NOT_COMPLETED",
  "DATA_REF_UNRESOLVED",
  "ILLEGAL_STEP_TRANSITION",
  "STEP_NOT_READY",
  "MAX_STEPS_EXCEEDED",
  "MAX_CYCLES_EXCEEDED",
  "APPROVAL_REQUIRED",
  "TENANT_DENY",
  "TOOL_FAILURE",
  "STOPPED",
  "NO_PROGRESS",
] as const;
export type OrchestrationErrorCode = (typeof ORCHESTRATION_ERROR_CODES)[number];

export function newGoalId(): string {
  return newRequestId("goal");
}

export function newPlanId(): string {
  return newRequestId("plan");
}

export function newTaskId(): string {
  return newRequestId("task");
}

/** Validate the bounded loop limits (fail-closed). Bounds are generous but
 *  hard: an unbounded loop is never constructible. */
export function validateOrchestrationLimits(l: unknown): ValidationResult {
  const errors: string[] = [];
  const x = l as Partial<OrchestrationLimits>;
  if (!x || typeof x !== "object") return { ok: false, errors: ["INVALID_GOAL: limits is required"] };
  if (typeof x.maxSteps !== "number" || !Number.isInteger(x.maxSteps) || x.maxSteps < 1 || x.maxSteps > 100)
    errors.push("INVALID_GOAL: maxSteps must be an integer 1..100");
  if (typeof x.maxCycles !== "number" || !Number.isInteger(x.maxCycles) || x.maxCycles < 1 || x.maxCycles > 100)
    errors.push("INVALID_GOAL: maxCycles must be an integer 1..100");
  return { ok: errors.length === 0, errors };
}

export function validateGoal(g: unknown): ValidationResult {
  const errors: string[] = [];
  if (!g || typeof g !== "object" || Array.isArray(g)) {
    return { ok: false, errors: ["INVALID_GOAL: Goal must be an object"] };
  }
  const x = g as Partial<Goal>;
  if (!isNonEmptyString(x.goalId)) errors.push("INVALID_GOAL: goalId is required");
  if (!isNonEmptyString(x.objective)) errors.push("INVALID_GOAL: objective is required");
  else if (x.objective.length > 4000) errors.push("INVALID_GOAL: objective exceeds 4000 chars");
  const limits = validateOrchestrationLimits(x.limits);
  errors.push(...limits.errors);
  return { ok: errors.length === 0, errors };
}

/** Validate a plan shape + structural dependency integrity (fail-closed).
 *  Every stepId is unique; every dependsOn references a known step id and is
 *  not self; every dataRef has a syntactically valid `$steps.` prefix. This is
 *  structural only — it does not resolve references against outputs. */
export function validatePlan(p: unknown): ValidationResult {
  const errors: string[] = [];
  if (!p || typeof p !== "object" || Array.isArray(p)) {
    return { ok: false, errors: ["INVALID_PLAN: Plan must be an object"] };
  }
  const x = p as Partial<Plan>;
  if (!isNonEmptyString(x.planId)) errors.push("INVALID_PLAN: planId is required");
  if (!isNonEmptyString(x.goalId)) errors.push("INVALID_PLAN: goalId is required");
  if (!Array.isArray(x.steps) || x.steps.length === 0) {
    errors.push("INVALID_PLAN: steps must be a non-empty array");
    return { ok: false, errors };
  }
  const seen = new Set<string>();
  for (const s of x.steps as Partial<PlanStep>[]) {
    if (!s || !isNonEmptyString(s.stepId)) {
      errors.push("INVALID_PLAN: every step needs a stepId");
      continue;
    }
    if (seen.has(s.stepId)) errors.push(`INVALID_PLAN: duplicate stepId '${s.stepId}'`);
    seen.add(s.stepId);
    if (!isNonEmptyString(s.toolId)) errors.push(`INVALID_PLAN: step '${s.stepId}' needs toolId`);
    if (!s.input || typeof s.input !== "object") errors.push(`INVALID_PLAN: step '${s.stepId}' needs input object`);
    if (!Array.isArray(s.dependsOn)) errors.push(`INVALID_PLAN: step '${s.stepId}' needs dependsOn array`);
    if (!Array.isArray(s.dataRefs)) errors.push(`INVALID_PLAN: step '${s.stepId}' needs dataRefs array`);
  }
  // dependsOn integrity requires all ids known first.
  for (const s of x.steps as Partial<PlanStep>[]) {
    if (!s || !isNonEmptyString(s.stepId) || !Array.isArray(s.dependsOn)) continue;
    for (const d of s.dependsOn) {
      if (d === s.stepId) errors.push(`INVALID_PLAN: step '${s.stepId}' cannot depend on itself`);
      else if (!seen.has(String(d))) errors.push(`INVALID_PLAN: step '${s.stepId}' depends on unknown step '${d}'`);
    }
  }
  // dataRef syntax integrity (prefix + non-empty). Full parse is pure.
  for (const s of x.steps as Partial<PlanStep>[]) {
    if (!s || !Array.isArray(s.dataRefs)) continue;
    for (const r of s.dataRefs as Partial<StepDataReference>[]) {
      if (!r || !isNonEmptyString(r.param)) errors.push(`INVALID_PLAN: '${s.stepId}' dataRef needs param`);
      if (!r || !isNonEmptyString(r.ref)) errors.push(`INVALID_PLAN: '${s.stepId}' dataRef needs ref`);
      else if (!r.ref.startsWith("$steps.")) errors.push(`DATA_REF_SYNTAX: '${r.ref}' must start with $steps.`);
    }
  }
  return { ok: errors.length === 0, errors };
}

/** Parsed `$steps.<stepId>.output.<field...>` reference. */
export interface ParsedStepReference {
  stepId: string;
  /** dotted path segments under `output.` (numeric segments index arrays). */
  path: string[];
}

/** Pure, fail-closed parse of a data reference. Returns a structured error
 *  code for any malformed form; it never throws. */
export function parseStepDataReference(
  ref: string,
): { ok: true; parsed: ParsedStepReference } | { ok: false; error: OrchestrationErrorCode } {
  if (typeof ref !== "string" || !ref.startsWith("$steps.")) return { ok: false, error: "DATA_REF_SYNTAX" };
  const rest = ref.slice("$steps.".length);
  const firstDot = rest.indexOf(".");
  if (firstDot <= 0) return { ok: false, error: "DATA_REF_SYNTAX" };
  const stepId = rest.slice(0, firstDot);
  const tail = rest.slice(firstDot + 1);
  if (!tail.startsWith("output.")) return { ok: false, error: "DATA_REF_SYNTAX" };
  const pathStr = tail.slice("output.".length);
  if (!pathStr) return { ok: false, error: "DATA_REF_SYNTAX" };
  const path = pathStr.split(".");
  if (path.some((seg) => seg === "")) return { ok: false, error: "DATA_REF_SYNTAX" };
  return { ok: true, parsed: { stepId, path } };
}

// -- FOUNDATION-14: Resource & Model Governor CODE ---------------------------
// Composite, DETERMINISTIC resource + context budgets and the explicit model
// admission verdict. These contracts add NO parallel authority: the Governor
// owns them, the classifier stays model-free, and nothing here touches the
// network. An unmeasured dimension stays null => UNKNOWN, never invented.

export const ADMISSION_VERDICTS = ["ADMIT", "DEFER", "DENY", "FAIL_CLOSED"] as const;
export type AdmissionVerdict = (typeof ADMISSION_VERDICTS)[number];

/** Stable admission reasons. The mission requires distinguishing MODEL_TOO_LARGE
 *  from CONTEXT_TOO_LARGE from RESOURCE_UNAVAILABLE (never collapsed). */
export const ADMISSION_REASONS = [
  "MODEL_UNKNOWN",
  "MODEL_FORBIDDEN_LOCAL",
  "MODEL_TOO_LARGE",
  "CONTEXT_TOO_LARGE",
  "RESOURCE_UNAVAILABLE",
  "GPU_BUSY",
  "MODEL_SWAP_EXCLUSIVE_BUSY",
  "QUEUE_FULL",
  "EXTERNAL_OPTIN_REQUIRED",
  "PRIVACY_GATE_DENY",
  "INVALID_REQUEST",
  "ADMITTED",
] as const;
export type AdmissionReason = (typeof ADMISSION_REASONS)[number];

/** VRAM decomposition — a planning budget, NOT a measurement. null = UNKNOWN. */
export interface VramBreakdown {
  modelWeightMiB: number | null;
  kvCacheMiB: number | null;
  contextMiB: number | null;
  runtimeOverheadMiB: number | null;
  gpuAllocationMiB: number | null;
}

/** Context window budget (§3). `maxContextTokens` is a hard ceiling. */
export interface ContextBudget {
  maxContextTokens: number;
  /** Minimum tokens the task genuinely needs; strictly over the ceiling =>
   *  CONTEXT_TOO_LARGE (never bypassed by automatic escalation). */
  minRequiredTokens: number | null;
}

/** Concurrency across the distinct axes. Only GPU is physically gated today;
 *  task/cpu/audio are declared but may stay UNKNOWN (null). */
export interface ConcurrencyBudget {
  gpu: number;
  task: number | null;
  cpu: number | null;
  audio: number | null;
}

/** A composite, deterministic resource budget (§2). Every numeric dimension is
 *  either a positive planning value or null (UNKNOWN). Never a LLM estimate. */
export interface ResourceBudget {
  vram: VramBreakdown;
  ramMiB: number | null;
  cpu: { maxThreads: number | null };
  durationMs: number | null;
  maxLoadedModels: number;
  concurrency: ConcurrencyBudget;
  context: ContextBudget;
}

function isPosNum(v: unknown): boolean {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}
function isPosOrNull(v: unknown): boolean {
  return v === null || v === undefined ? true : isPosNum(v);
}

/** Fail-closed structural validation of a ResourceBudget. Pure, deterministic. */
export function validateResourceBudget(b: unknown): ValidationResult {
  const errors: string[] = [];
  if (!b || typeof b !== "object" || Array.isArray(b)) {
    return { ok: false, errors: ["INVALID_BUDGET: ResourceBudget must be an object"] };
  }
  const x = b as Partial<ResourceBudget>;
  const v = x.vram;
  if (!v || typeof v !== "object") {
    errors.push("INVALID_BUDGET: vram breakdown is required");
  } else {
    for (const k of ["modelWeightMiB", "kvCacheMiB", "contextMiB", "runtimeOverheadMiB", "gpuAllocationMiB"] as const) {
      if (!isPosOrNull(v[k])) errors.push(`INVALID_BUDGET: vram.${k} must be a positive number or null`);
    }
  }
  if (!isPosOrNull(x.ramMiB)) errors.push("INVALID_BUDGET: ramMiB must be a positive number or null");
  if (!x.cpu || !isPosOrNull(x.cpu.maxThreads)) errors.push("INVALID_BUDGET: cpu.maxThreads must be a positive number or null");
  if (!isPosOrNull(x.durationMs)) errors.push("INVALID_BUDGET: durationMs must be a positive number or null");
  if (!Number.isInteger(x.maxLoadedModels) || (x.maxLoadedModels as number) < 1)
    errors.push("INVALID_BUDGET: maxLoadedModels must be an integer >= 1");
  const c = x.concurrency;
  if (!c || !isPosNum(c.gpu)) errors.push("INVALID_BUDGET: concurrency.gpu must be a positive integer (hard gate)");
  for (const k of ["task", "cpu", "audio"] as const) {
    if (c && !isPosOrNull(c[k])) errors.push(`INVALID_BUDGET: concurrency.${k} must be a positive number or null`);
  }
  const ctx = x.context;
  if (!ctx || !isPosNum(ctx.maxContextTokens)) errors.push("INVALID_BUDGET: context.maxContextTokens must be a positive number");
  if (ctx && !isPosOrNull(ctx.minRequiredTokens)) errors.push("INVALID_BUDGET: context.minRequiredTokens must be a positive number or null");
  // NOTE: a minRequiredTokens OVER maxContextTokens is NOT a malformed budget.
  // A budget is a policy envelope; an over-ceiling requirement is a runtime
  // ADMISSION outcome (CONTEXT_TOO_LARGE, decided in the Governor), not a
  // structural error here. It must therefore never be collapsed into an
  // INVALID_BUDGET, so that CONTEXT_TOO_LARGE stays DISTINCT (§3).
  return { ok: errors.length === 0, errors };
}

// -- FOUNDATION-16: intelligence-plane contracts (AiResult / KelyosIr / -------
// Provenance). AiRequest itself is the AIRequest completed above (no parallel
// request contract); ValidationResult is the shared shape extended additively.
// These modules are pure deterministic types + validators: no IO, no LLM.
export * from "./intelligence.js";
export * from "./validator.js";
export * from "./knowledge.js";
export * from "./context.js";
export * from "./document.js";
export * from "./design.js";
export * from "./graph.js";
// FOUNDATION-41 (additive): PROJECT — the governed-project IR payload for the
// first vertical slice (Requirement -> PROJECT IR -> governed spec). It is a NEW
// additive irType/payload of the SINGLE Kelyos IR root, validated THROUGH
// validateIr, never a second IR root or a second validator.
export * from "./project.js";
// FOUNDATION-22 (additive): Artifact Contract Foundation — a deterministic,
// provider-/Figma-/filesystem-/network-free representation derived from a
// VALIDATED IR (through validateIr), never a second IR root or a second
// validator. No renderer/adapter implementation lives here (§11/§12/§17).
export * from "./artifact.js";

// FOUNDATION-23 — Artifact Engine RENDERER / ADAPTER FOUNDATION. The unique
// RenderedArtifact contract + the distinct Renderer / Adapter contracts, built
// on top of the F22 single Artifact authority (validateIr / validateArtifact /
// hashContent / Provenance reused, never re-declared). Deterministic, immutable,
// serializable; declares target discriminants only — no real renderer, no Figma,
// no network/filesystem/clock/random/provider, no runtime wiring. Imported once
// through this barrel.
export * from "./renderer.js";

// FOUNDATION-24 — Voice Foundation. The VoiceInput / VoiceTranscription /
// VoiceResponse / VoiceSynthesis contracts + the additive voice-origin metadata
// descriptor, built on the single existing authorities (Provenance + AiResult +
// validateAiResult F16, hashContent F18 — reused, never re-declared). Voice is an
// INTERFACE, not a runtime: no STT/TTS, no mic/speaker, no WebRTC/VAD/streaming,
// no codec, no voice provider/SDK/URL/token, no network/filesystem/clock/random,
// no second AIRequest/AiResult/Governor/Gateway/permission system. Imported once
// through this barrel.
export * from "./voice.js";

// FOUNDATION-25 — CRM / ERP / PRODUCTION (Business Domain) Foundation. The shared
// business model: BusinessParty (PERSON|ORGANIZATION) + BusinessPartyRole
// associations (CUSTOMER/SUPPLIER/…), BusinessItem (PRODUCT|SERVICE),
// CommercialDocument (QUOTE/ORDER/INVOICE), ProductionOrder + WorkItem +
// BusinessResourceReference. Built on the SINGLE existing authorities (Provenance +
// UNKNOWN + isSerializable F16, hashContent F18, the tenantId field convention) —
// reused, never re-declared. DOMAIN contracts, not runtimes: no CRM/ERP/Production
// runtime, no Governor/Gateway/EventStore/ToolRegistry/permission parallel, no
// scheduler/queue/worker/UI/DB/network/fs/clock/random/provider, no pricing/stock/
// accounting/invoicing/PDF. Imported once through this barrel.
export * from "./business.js";

// FOUNDATION-56 — COGNITIVE CONTEXT CONTRACT (additive). The deterministic,
// immutable, tenant-bound CognitiveContext the authenticated request resolves
// into BEFORE any future cognitive consumer acts. It REUSES the ONE hash
// authority (hashContent/canonicalize F18) and the ONE UNKNOWN sentinel +
// isSerializable (F16) — never re-declaring them. Pure: no IO, no clock, no
// LLM, no provider, no second authority. memory + knowledge are CONTRACT SEAMS
// with an honest NOT_AVAILABLE status (no memory/RAG engine is claimed).
export * from "./cognitive.js";

// FOUNDATION-26 — FULL DEVELOPMENT LOOP INTEGRATION. A deterministic COMPOSITOR
// (not an executor) that proves the F16..F25 contracts assemble into one
// coherent chain INPUT -> CONTEXT -> (AI REQUEST) -> (AI RESULT) -> IR ->
// ARTIFACT -> RENDERED -> OBSERVATION/PROOF by REUSING the single existing
// authorities (buildContextSnapshot F18, validateAiResult F16, validateIr F17,
// buildArtifact/validateArtifact F22, renderArtifact/validateRenderedArtifact
// F23, hashContent F18, the one F16 Provenance, the tenantId convention) —
// never re-declaring any of them, no second Governor/Gateway/Validator/Context/
// Artifact/IR root, no new BusinessIR, no runtime. CONTRACT level only: nature
// is always CONTRACT_EXECUTED, realInferenceProven is always false, no
// provider/Figma/STT/TTS/Vision/FS/network/clock/random. Imported once here.
export * from "./loop.js";

// FOUNDATION-58 (additive): KELYOS AGENT RUNTIME CONTRACTS (S3). The capability-
// scoped AgentProfile CEILING + the governed AgentRun actor-status machine + the
// deterministic planner id helpers + the conversation-shaped AgentResponse. An Agent
// PLAN reuses the FOUNDATION-10 Goal/Plan/PlanStep (never a second plan taxonomy);
// the run lifecycle stays in @kelyos/data (RunRegistry). Pure: no IO, no clock, no
// LLM, no provider, no second authority — an actor VOCABULARY the runtime composes
// into the single orchestration loop, it decides nothing and executes nothing.
export * from "./agent.js";

// FOUNDATION-60: the COGNITIVE PLANNER CONTRACT — a provider-agnostic structured
// plan-proposal vocabulary (PlannerStep, PlanProposal, status, validators, content-
// addressed ids). The LLM is a source of PROPOSAL only: the deterministic validator
// here is the sole gate between model output and the GovernanceGate. Pure S3: no IO,
// no clock, no model, no provider, no second authority.
export * from "./planner.js";

// FOUNDATION-81 — the COGNITIVE PLAN PROPOSAL ACCEPTANCE BOUNDARY. A fail-closed,
// non-executable frontier between an F80 PlanProposal and an inert AcceptedCognitivePlan
// (acceptance != authorization != execution). Pure S3: no IO, no clock, no model, no
// provider, no agent runtime, no second hash authority.
export * from "./plan-acceptance.js";

// FOUNDATION-82 — the COGNITIVE PLAN MATERIALIZATION & EXECUTION READINESS BOUNDARY. A
// fail-closed, non-executable, non-authorizing frontier between an F81 AcceptedCognitivePlan
// and an inert ExecutionCandidate (materialization != authorization != execution). Pure S3:
// no IO, no clock, no model, no provider, no agent runtime, no tool plane, no governor,
// no approval store, no second hash/risk authority.
export * from "./plan-materialization.js";

// FOUNDATION-83 — the EXECUTION AUTHORIZATION BOUNDARY. A deterministic, ZERO-LLM,
// ZERO-EXECUTION authorization DECISION over the F82 inert ExecutionCandidate
// (READY != AUTHORIZED; AUTHORIZED != EXECUTED). It reuses the ONE risk taxonomy
// (F58 AgentRiskPolicy/riskRank/isRiskWithin), the ONE candidate fingerprint
// (F82), the ONE accepted-plan fingerprint (F81), and the ONE hashContent (F18) — no
// second authority, no store, no executor, no governor, no gateway.
export * from "./execution-authorization.js";

// FOUNDATION-85 — the EXECUTION OUTCOME & CLOSURE BOUNDARY. A deterministic, ZERO-LLM,
// ZERO-EXECUTION INERT closure over an ALREADY-VERIFIED F84 execution (VERIFIED != OUTCOME !=
// DECISION != AUTONOMY). It reuses the ONE hashContent (F18), consumes the ONE proof authority
// (deriveExecutionProof) + the ONE verification (verifyRun) — no new proof/verification/hash
// authority, no store, no executor, no runtime, no new AgentRun, no cognitive feedback loop.
export * from "./execution-outcome.js";

/** An admission verdict: deterministic outcome + reason + budget echo. */
export interface AdmissionResult {
  verdict: AdmissionVerdict;
  reason: AdmissionReason;
  modelId: string | null;
  degraded: boolean;
  queuePos?: number;
  retryAfterMs?: number;
  /** Approximate context echo for observability (never a secret, never a prompt). */
  contextTokens?: number | null;
  budgetVramMiB?: number | null;
}
