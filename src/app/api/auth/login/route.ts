import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { baseContext } from "@/lib/kernel/http";
import { ok, fail, statusOf } from "@/lib/kernel/envelope";
import { KernelError } from "@/lib/kernel/errors";
import { CORRELATION_HEADER } from "@/lib/kernel/config";
import { assertTrustedOrigin, isSecureRequest, setSessionCookie } from "@/lib/kernel/cookies";
import { login } from "@/lib/kernel/login";

export const dynamic = "force-dynamic";

/**
 * Login body. At login we only BOUND the inputs — we do NOT re-apply the
 * registration password policy (a short/absent password simply fails the Argon2id
 * check and yields the same generic 401, so enforcing length here would only leak).
 */
const LoginSchema = z.object({
  email: z.string().trim().min(1).max(320),
  password: z.string().min(1).max(1024),
});

/** Best-effort source IP for the secondary rate-limit key (client-forgeable; see ratelimit.ts). */
function clientIp(req: NextRequest): string | null {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0]?.trim() || null;
  return null;
}

/**
 * /api/auth/login — REAL authentication (feature 005, US1 MVP).
 *
 * POST → verifies the credential server-side (Argon2id), and on success mints a real
 * session written ONLY to an HttpOnly cookie. Fail-closed and non-enumerating:
 *  - every credential failure (unknown e-mail, wrong password, pending, disabled,
 *    unverified, demo tenant) returns the SAME generic 401 — no existence leak;
 *  - a missing secret/DB returns 503, never a half-set cookie;
 *  - throttled attempts return 429 (temporary, progressive).
 *
 * The raw bearer NEVER appears in the JSON body, logs, or errors — only in Set-Cookie.
 * The identity/scopes are decided entirely server-side; the client supplies nothing
 * that could widen them. This endpoint is INDEPENDENT of the demo /api/session path.
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  try {
    assertTrustedOrigin(req);

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps de requête invalide.");
    }
    const parsed = LoginSchema.safeParse(raw);
    if (!parsed.success) throw KernelError.invalidInput("Requête invalide.");

    const result = await login({ email: parsed.data.email, password: parsed.data.password, ip: clientIp(req) });

    const res = NextResponse.json(
      ok(ctx, { authenticated: true, expiresAt: result.expiresAt }),
      { status: 200, headers: { [CORRELATION_HEADER]: ctx.correlationId } },
    );
    setSessionCookie(res, result.token, Math.floor(result.ttlMs / 1000), isSecureRequest(req));
    return res;
  } catch (err) {
    return NextResponse.json(fail(ctx, err), {
      status: err instanceof KernelError ? err.status : statusOf(err),
      headers: { [CORRELATION_HEADER]: ctx.correlationId },
    });
  }
}
