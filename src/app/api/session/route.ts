import { NextRequest, NextResponse } from "next/server";
import { baseContext } from "@/lib/kernel/http";
import { ok, fail, statusOf } from "@/lib/kernel/envelope";
import { KernelError } from "@/lib/kernel/errors";
import { CORRELATION_HEADER, demoEnabled, demoSessionTtlMs } from "@/lib/kernel/config";
import {
  DEMO_PRINCIPAL_LABEL,
  ensureDemoIdentity,
  issueDemoSession,
  revokeDemoSession,
} from "@/lib/kernel/session";
import {
  assertTrustedOrigin,
  clearSessionCookie,
  isSecureRequest,
  sessionToken,
  setSessionCookie,
  assertDemoReachable,
} from "@/lib/kernel/cookies";

export const dynamic = "force-dynamic";

/**
 * /api/session — isolated DEMO browser session (Phase 4).
 *
 * POST   → mint a short-lived demo session for the server-fixed `cockpit-demo`
 *          identity and set it as an HttpOnly cookie. Fail-closed: refuses when the
 *          demo mode is disabled or in production, on a cross-origin request, or if
 *          the secret/DB prerequisite is missing. The raw bearer is written ONLY to
 *          the Set-Cookie header — never to the JSON body, logs, or errors.
 * DELETE → revoke the caller's persisted session and clear the cookie. Idempotent;
 *          never claims revocation if the persistent write failed.
 *
 * The identity (principal/tenant/scopes) is decided entirely server-side; the client
 * supplies NOTHING that could widen it.
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  try {
    if (!demoEnabled()) {
      throw KernelError.forbidden("Mode démonstration désactivé (KELYOS_DEMO_ENABLED requis, hors production).");
    }
    assertDemoReachable(req);
    assertTrustedOrigin(req);

    const identity = await ensureDemoIdentity();
    const ttlMs = demoSessionTtlMs();
    // Order matters: mint in the DB FIRST; only then set the cookie. A failure here
    // (missing secret, DB down) throws and NO cookie is written.
    const issued = await issueDemoSession(identity, ttlMs);

    const res = NextResponse.json(
      ok(ctx, {
        mode: "demo",
        principal: DEMO_PRINCIPAL_LABEL,
        expiresAt: issued.expiresAt,
        authenticated: true,
      }),
      { status: 200, headers: { [CORRELATION_HEADER]: ctx.correlationId } },
    );
    setSessionCookie(res, issued.token, Math.floor(ttlMs / 1000), isSecureRequest(req));
    return res;
  } catch (err) {
    return NextResponse.json(fail(ctx, err), {
      status: err instanceof KernelError ? err.status : statusOf(err),
      headers: { [CORRELATION_HEADER]: ctx.correlationId },
    });
  }
}

export async function DELETE(req: NextRequest) {
  const ctx = baseContext(req);
  try {
    assertTrustedOrigin(req);
    const token = sessionToken(req);
    if (token) {
      // Propagates a fail-closed 503 if the persistent revoke cannot be performed —
      // we never report success on an unrecorded revocation.
      await revokeDemoSession(token);
    }
    const res = NextResponse.json(ok(ctx, { revoked: true, authenticated: false }), {
      status: 200,
      headers: { [CORRELATION_HEADER]: ctx.correlationId },
    });
    clearSessionCookie(res, isSecureRequest(req));
    return res;
  } catch (err) {
    return NextResponse.json(fail(ctx, err), {
      status: err instanceof KernelError ? err.status : statusOf(err),
      headers: { [CORRELATION_HEADER]: ctx.correlationId },
    });
  }
}
