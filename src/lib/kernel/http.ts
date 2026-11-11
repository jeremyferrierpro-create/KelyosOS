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
import { bearerToken, resolveAuth } from "./auth";
import { renewSession } from "./session";
import { isDatabaseConfigured } from "@/lib/db";
import { KernelError } from "./errors";
import { ok, fail, statusOf, type Envelope } from "./envelope";
import type { KernelStore } from "./store";
import type { RuntimeContext } from "./types";

/** Correlation + timestamp, WITHOUT an authenticated actor (public endpoints). */
export function baseContext(req: NextRequest): RuntimeContext {
  return {
    correlationId: resolveCorrelationId(req.headers.get(CORRELATION_HEADER)),
    receivedAt: new Date().toISOString(),
    route: req.nextUrl.pathname,
    auth: null,
  };
}

/**
 * Builds a base context and resolves the bearer actor (fails closed on any issue).
 *
 * Feature 005 US2 — after a REAL (non-demo) session resolves, a best-effort SLIDING
 * renewal extends its expiry within the absolute cap. It is strictly best-effort: a
 * renewal failure NEVER breaks an otherwise-valid request (expiry/revocation is already
 * enforced fail-closed by `resolveAuth`), it applies ONLY to real sessions (the demo
 * keeps its fixed bounded Phase 4 TTL, unchanged), and it touches ONLY the expiry —
 * never identity/tenant/scopes. Routes that call `resolveAuth` directly (rather than
 * this canonical boundary) renew only where they adopt it — a documented residual.
 */
export async function authenticatedContext(req: NextRequest, store: KernelStore | null): Promise<RuntimeContext> {
  const ctx = baseContext(req);
  ctx.auth = await resolveAuth(req.headers.get("authorization"), store);
  if (ctx.auth && !ctx.auth.tenant.isDemo && isDatabaseConfigured()) {
    try {
      const token = bearerToken(req.headers.get("authorization"));
      if (token) await renewSession(token);
    } catch {
      // Renewal is an enhancement, not a prerequisite — never surface or fail on it.
    }
  }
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
    // Feature 046 (D-FK-02) — chaque tentative refusée laisse une trace serveur CORRÉLÉE à
    // l'enveloppe rendue. Une ligne, nommant route + code + corrélation, JAMAIS le corps ni
    // une valeur : c'est la forme que prend le « journal des refus » sous le budget
    // « aucune migration » de D-FK-02 (décision D-6). Un historique interrogeable en base
    // reste une capacité distincte, et cette unité ne fait pas croire qu'elle la livre.
    if (status === 401 || status === 403) {
      console.warn(
        `[governance] refus route=${ctx.route ?? "inconnue"} code=${body.error.code} correlationId=${ctx.correlationId}`,
      );
    }
    return send(body, status, ctx.correlationId);
  }
}
