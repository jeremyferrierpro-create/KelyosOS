/**
 * KelyOS kernel — HTTP wiring (Phase 1).
 *
 * Thin Next.js glue over the pure kernel. Every governed route runs through
 * `runGuarded`, which guarantees a correlated envelope, a stable status, and a
 * fail-closed error (never a raw 500 leaking internals, never a swallowed error).
 */
import { NextRequest, NextResponse } from "next/server";
import { CORRELATION_HEADER } from "./config";
import { resolveCorrelationId } from "./correlation";
import { resolveAuth } from "./auth";
import { KernelError } from "./errors";
import { ok, fail, statusOf, type Envelope } from "./envelope";
import type { KernelStore } from "./store";
import type { RuntimeContext } from "./types";

/** Correlation + timestamp, WITHOUT an authenticated actor (public endpoints). */
export function baseContext(req: NextRequest): RuntimeContext {
  return {
    correlationId: resolveCorrelationId(req.headers.get(CORRELATION_HEADER)),
    receivedAt: new Date().toISOString(),
    auth: null,
  };
}

/** Builds a base context and resolves the bearer actor (fails closed on any issue). */
export async function authenticatedContext(req: NextRequest, store: KernelStore | null): Promise<RuntimeContext> {
  const ctx = baseContext(req);
  ctx.auth = await resolveAuth(req.headers.get("authorization"), store);
  return ctx;
}

function send(body: Envelope<unknown>, status: number, correlationId: string): NextResponse {
  return NextResponse.json(body, { status, headers: { [CORRELATION_HEADER]: correlationId } });
}

/** Executes a governed handler and serializes success/failure into an envelope. */
export async function runGuarded<T>(
  ctx: RuntimeContext,
  fn: (ctx: RuntimeContext) => Promise<T> | T,
): Promise<NextResponse> {
  try {
    const data = await fn(ctx);
    // If the handler returns a Response directly, pass it through (custom status support)
    if (data instanceof NextResponse) return data;
    return send(ok(ctx, data), 200, ctx.correlationId);
  } catch (err) {
    if (!(err instanceof KernelError)) {
      // Log the opaque internal failure for operators, but never leak it outward.
      console.error(`[kernel] unexpected error correlationId=${ctx.correlationId}`, err);
    }
    const body = fail(ctx, err);
    const status = err instanceof KernelError ? err.status : statusOf(err);
    return send(body, status, ctx.correlationId);
  }
}
