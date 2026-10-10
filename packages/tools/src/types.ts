// @kelyos/tools contract — declarative tool definitions (FOUNDATION-02).
// The LLM may PROPOSE a tool call. Only the ToolExecutor (via policy +
// RunRegistry + event log) decides whether it runs. This module never
// touches the network, a model, dynamic code evaluation, or the shell.

export type RiskLevel = "READ" | "WRITE" | "SENSITIVE" | "DESTRUCTIVE" | "EXTERNAL";

// FOUNDATION-06 §6 — deterministic risk classification. This is derived from
// ToolDefinition METADATA + execution context only. A model is NEVER asked
// "is this dangerous?". L0..L4 are the mission's canonical bands:
//   L0 = read/navigation, L1 = non-destructive local op, L2 = reversible
//   modification, L3 = sensitive op, L4 = destructive / financial / critical
//   external. The classification is a pure function (see classifyRisk below).
export const RISK_CLASSES = ["L0", "L1", "L2", "L3", "L4"] as const;
export type RiskClass = (typeof RISK_CLASSES)[number];

/** §12 how an idempotency key is expected for a call. Fail-closed default is
 *  'optional' (existing tools unaffected); write/mutating tools may require a
 *  key so a retry can never cause a second business mutation. */
export const IDEMPOTENCY_POLICIES = ["none", "optional", "required"] as const;
export type IdempotencyPolicy = (typeof IDEMPOTENCY_POLICIES)[number];

export interface ToolInputSchema {
  /** Required top-level input keys. Unknown keys are rejected (fail closed). */
  required?: string[];
  /** Allowed top-level input keys (required + optional). */
  properties?: Record<string, "string" | "number" | "boolean" | "object">;
}

export interface ToolDefinition {
  id: string;
  version: string;
  description: string;
  inputSchema: ToolInputSchema;
  outputSchema?: ToolInputSchema;
  riskLevel: RiskLevel;
  /** Capability tokens the tool needs (e.g. "clock.read", "run.read"). */
  capabilities: string[];
  requiresApproval: boolean;
  deterministic: boolean;
  networkAccess: boolean;
  filesystemAccess: boolean;
  /** Null/undefined = visible to all tenants; otherwise allowlist. */
  allowedTenants?: string[] | null;
  /** §3/§5 permission tokens the CALLER must hold to execute this tool
   *  (e.g. "tool.run", "billing.void"). Empty/undefined = no extra grant
   *  required beyond tenant scope. Enforced fail-closed by the Operator. */
  requiredPermissions?: string[];
  /** §13 hard wall-clock execution bound in ms. Undefined/null = no bound
   *  (existing behaviour). Enforced by the ToolExecutor around the handler. */
  timeoutMs?: number | null;
  /** §12 idempotency expectation for this tool. Defaults to 'optional'. */
  idempotencyPolicy?: IdempotencyPolicy;
  /** §6 optional authoritative risk band override. When absent the Operator
   *  derives it deterministically from the fields above (classifyRisk). */
  riskClass?: RiskClass;
}

export interface ToolCallContext {
  tenantId: string;
  traceId: string;
  actorId?: string;
  approvalId?: string;
  /** Optional idempotency key: replaying the same key returns the same run. */
  idempotencyKey?: string;
}

export interface ToolOutcome {
  ok: boolean;
  toolId: string;
  output: unknown;
  runId: string;
  executionId: string;
  error?: string;
}

export type ToolHandler = (
  input: Record<string, unknown>,
  ctx: ToolCallContext,
) => Promise<unknown> | unknown;

export class ToolError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "ToolError";
    this.code = code;
  }
}

/** Deterministic risk band for a tool, derived ONLY from its metadata (never a
 *  model). Precedence: explicit def.riskClass > external/destructive/financial
 *  > sensitive-or-approval > write > read. A financial capability token is
 *  treated as L4 because it can move value. */
export function classifyRisk(def: ToolDefinition): RiskClass {
  if (def.riskClass) return def.riskClass;
  const caps = (def.capabilities ?? []).join(" ").toLowerCase();
  const financial = /bill|invoic|pay|charge|refund|transfer|pai|factur|montant|deb|credit/.test(caps);
  if (def.networkAccess || def.riskLevel === "EXTERNAL" || def.riskLevel === "DESTRUCTIVE" || financial) return "L4";
  if (def.riskLevel === "SENSITIVE" || def.requiresApproval) return "L3";
  if (def.riskLevel === "WRITE") return def.filesystemAccess ? "L2" : "L1";
  return "L0";
}

/** Safe public projection of a tool definition for DISCOVERY (§4). Never
 *  exposes handler, allowedTenants allowlist, or any executor internals. */
export function toolDescriptor(def: ToolDefinition) {
  return {
    toolId: def.id,
    version: def.version,
    description: def.description,
    riskLevel: def.riskLevel,
    riskClass: classifyRisk(def),
    capabilities: [...(def.capabilities ?? [])],
    requiredPermissions: [...(def.requiredPermissions ?? [])],
    approvalRequired: def.requiresApproval,
    deterministic: def.deterministic,
    timeoutMs: def.timeoutMs ?? null,
    idempotencyPolicy: def.idempotencyPolicy ?? "optional",
  };
}

/** Deterministic semver-major compatibility check (§5 step 2). A requested
 *  version is compatible when it shares the major line of the registered tool
 *  (or when no version is requested). Malformed => incompatible (fail closed). */
export function isVersionCompatible(registered: string, requested?: string | null): boolean {
  if (!requested) return true;
  const major = (v: string): string | null => {
    const m = /^(\d+)\./.exec(v.trim());
    return m ? m[1] as string : null;
  };
  const a = major(registered);
  const b = major(requested);
  if (a === null || b === null) return false;
  return a === b;
}

/** Strict input validation: required keys present, no unknown keys. */
export function validateToolInput(def: ToolDefinition, input: unknown): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    if ((def.inputSchema.required ?? []).length > 0) errors.push("INVALID_PARAMS: input must be an object");
    return { ok: errors.length === 0, errors };
  }
  const rec = input as Record<string, unknown>;
  const schema = def.inputSchema;
  for (const key of schema.required ?? []) {
    if (!(key in rec) || rec[key] === undefined) errors.push(`INVALID_PARAMS: missing required param '${key}'`);
  }
  if (schema.properties) {
    for (const key of Object.keys(rec)) {
      const expected = schema.properties[key];
      if (!expected) {
        errors.push(`INVALID_PARAMS: unknown param '${key}'`);
        continue;
      }
      const v = rec[key];
      const actual = Array.isArray(v) ? "object" : typeof v;
      if (actual !== expected) errors.push(`INVALID_PARAMS: param '${key}' must be ${expected}`);
    }
  }
  return { ok: errors.length === 0, errors };
}
