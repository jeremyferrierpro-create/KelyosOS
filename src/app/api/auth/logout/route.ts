import { NextRequest, NextResponse } from "next/server";
import { baseContext } from "@/lib/kernel/http";
import { ok, fail, statusOf } from "@/lib/kernel/envelope";
import { KernelError } from "@/lib/kernel/errors";
import { CORRELATION_HEADER } from "@/lib/kernel/config";
import {
  assertTrustedOrigin,
  clearSessionCookie,
  isSecureRequest,
  sessionToken,
} from "@/lib/kernel/cookies";
import { revokeSession } from "@/lib/kernel/session";

export const dynamic = "force-dynamic";

/**
 * /api/auth/logout — REAL session logout (feature 005, US2).
 *
 * POST/DELETE → revokes the CALLER'S CURRENT session SERVER-side (marks `revoked_at` in
 * `kernel_sessions`, idempotent) and then purges the HttpOnly cookie. Removing the cookie
 * alone is NOT a server revocation; this writes the authoritative revocation so the bearer
 * is refused by `resolveAuth` even if the token is replayed. Persisted missions/results
 * SURVIVE (FR-009) — logout only flips a session flag, it never deletes anything.
 *
 * Fail-closed and honest: if the store/secret is absent, `revokeSession` throws 503 and we
 * NEVER report a success on an unrecorded revocation. The raw bearer is read only from the
 * server-side cookie and never logged. Independent of the demo `/api/session` path
 * (structural real↔demo separation) — it never minted, and never minted, a demo session.
 */
async function handleLogout(req: NextRequest): Promise<NextResponse> {
  const ctx = baseContext(req);
  try {
    assertTrustedOrigin(req);
    const token = sessionToken(req);
    if (token) {
      // Server-side, idempotent revocation. Propagates a fail-closed 503 if the write
      // cannot be performed — we never claim success on an unrecorded revocation.
      await revokeSession(token);
    }
    const res = NextResponse.json(
      ok(ctx, { revoked: true, authenticated: false }),
      { status: 200, headers: { [CORRELATION_HEADER]: ctx.correlationId } },
    );
    clearSessionCookie(res, isSecureRequest(req));
    return res;
  } catch (err) {
    return NextResponse.json(fail(ctx, err), {
      status: err instanceof KernelError ? err.status : statusOf(err),
      headers: { [CORRELATION_HEADER]: ctx.correlationId },
    });
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  return handleLogout(req);
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  return handleLogout(req);
}
