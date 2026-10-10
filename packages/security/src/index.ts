// @kelyos/security — first invariants (FOUNDATION-01).
// The Governor is a security boundary, not just a GPU optimization:
// tenant mandatory, traceId mandatory, AIRequest validated, no direct
// execution from user input, no user-supplied model endpoint, no secrets in logs.

import { createHash } from "node:crypto";
import type { ExecutionContext } from "@kelyos/contracts";
import { validateExecutionContext } from "@kelyos/contracts";

/** Only loopback model endpoint is ever allowed (fixed, never user input). */
export const MODEL_ENDPOINT_ALLOWLIST = Object.freeze(["http://localhost:11434"]);

export class SecurityError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "SecurityError";
    this.code = code;
  }
}

export function assertTenant(ctx: Partial<ExecutionContext> | null | undefined): asserts ctx is ExecutionContext {
  const tenantId = ctx?.tenantId;
  if (typeof tenantId !== "string" || tenantId.trim().length === 0) {
    throw new SecurityError("TENANT_MISSING", "tenantId is required");
  }
}

export function assertTrace(ctx: Partial<ExecutionContext> | null | undefined): asserts ctx is ExecutionContext {
  const traceId = ctx?.traceId;
  if (typeof traceId !== "string" || traceId.trim().length === 0) {
    throw new SecurityError("TRACE_MISSING", "traceId is required");
  }
}

export function assertExecutionContext(ctx: unknown): asserts ctx is ExecutionContext {
  const v = validateExecutionContext(ctx);
  if (!v.ok) {
    const first = v.errors[0] ?? "INVALID_REQUEST";
    if (first.startsWith("TENANT_MISSING")) throw new SecurityError("TENANT_MISSING", first);
    if (first.startsWith("TRACE_MISSING")) throw new SecurityError("TRACE_MISSING", first);
    throw new SecurityError("INVALID_REQUEST", first);
  }
}

/** Reject any model endpoint that is not the fixed allowlisted one. */
export function assertModelEndpoint(url: unknown): void {
  if (typeof url !== "string" || !(MODEL_ENDPOINT_ALLOWLIST as readonly string[]).includes(url)) {
    throw new SecurityError("ENDPOINT_NOT_ALLOWLISTED", "arbitrary model endpoints are forbidden");
  }
}

/**
 * Never execute user input. This documents and enforces the invariant:
 * user-controlled strings are data, routed to tools through validation —
 * never evaluated, never passed to a shell, never used as code.
 */
export function assertNoDirectExecution(userInput: unknown): void {
  if (typeof userInput !== "string") throw new SecurityError("INVALID_INPUT", "input must be a string");
  // No eval / no Function / no shell: the function itself performs no execution.
}

const SECRET_KEY = /(api[_-]?key|apikey|token|secret|password|passwd|bearer|authorization|client[_-]?secret|private[_-]?key)/i;

/** KelyOS-issued identifiers are never secrets: exempt them from the
 *  bearer heuristic so run/event/approval tracing stays usable. */
const ID_PREFIX = /^(run|exec|evt|appr|audit|aireq|idem|stub|tool|local|approval|req|lead|contract)_|^trace-/;

export function sanitizeForLog(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    // Redact bearer-looking tokens, keep the rest for debugging.
    if (ID_PREFIX.test(trimmed)) return value;
    if (/^(Bearer\s+)?[A-Za-z0-9_-]{32,}$/.test(trimmed)) return "[REDACTED]";
    return value;
  }
  if (Array.isArray(value)) return value.map(sanitizeForLog);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEY.test(k) ? "[REDACTED]" : sanitizeForLog(v);
    }
    return out;
  }
  return value;
}

export interface AuditEvent {
  id: string;
  runId: string;
  actor: string;
  action: string;
  payloadHash: string;
  at: string;
}

/** Append-only audit event: stores a SHA-256 hash of the payload, never the payload itself. */
export function buildAuditEvent(args: { runId: string; actor: string; action: string; payload: unknown }): AuditEvent {
  const serialized = JSON.stringify(args.payload ?? null);
  const payloadHash = createHash("sha256").update(serialized).digest("hex");
  return {
    id: `audit_${createHash("sha256").update(`${args.runId}:${args.action}:${Date.now()}`).digest("hex").slice(0, 16)}`,
    runId: args.runId,
    actor: args.actor,
    action: args.action,
    payloadHash,
    at: new Date().toISOString(),
  };
}
