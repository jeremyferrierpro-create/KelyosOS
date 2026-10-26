/**
 * KelyOS kernel — response envelope (Phase 1, pure / runtime-agnostic).
 *
 * One shape for success and failure so the cockpit and future engines always get
 * a correlated, structured result. Errors never leak internals — only the
 * `KernelError.publicMessage` + machine code. These are plain objects; HTTP
 * wiring (NextResponse) lives in the route layer.
 */
import type { RuntimeContext } from "./types";
import { KernelError } from "./errors";

export interface OkEnvelope<T> {
  ok: true;
  data: T;
  error?: undefined;
  correlationId: string;
}

export interface ErrEnvelope {
  ok: false;
  data?: undefined;
  error: { code: string; message: string; details?: Record<string, unknown> };
  correlationId: string;
}

export type Envelope<T> = OkEnvelope<T> | ErrEnvelope;

export function ok<T>(ctx: RuntimeContext, data: T): OkEnvelope<T> {
  return { ok: true, data, correlationId: ctx.correlationId };
}

export function fail(ctx: RuntimeContext, err: unknown): ErrEnvelope {
  const ke =
    err instanceof KernelError
      ? err
      : new KernelError("internal", "Erreur interne du runtime.");
  const body: ErrEnvelope = {
    ok: false,
    error: { code: ke.code, message: ke.publicMessage, ...(ke.details ? { details: ke.details } : {}) },
    correlationId: ctx?.correlationId ?? "unknown",
  };
  return body;
}

/** Maps any thrown value to its HTTP status (fail-closed default = 500). */
export function statusOf(err: unknown): number {
  return err instanceof KernelError ? err.status : 500;
}
