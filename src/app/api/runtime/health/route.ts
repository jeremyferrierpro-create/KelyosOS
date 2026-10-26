import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { isAuthConfigured } from "@/lib/kernel/config";
import { isDatabaseConfigured } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * GET /api/runtime/health — public, no auth.
 * Proves the kernel is wired: every response is a correlated envelope. Reports
 * configuration readiness WITHOUT leaking any secret value.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, () => ({
    service: "kelyos-kernel",
    status: "ok",
    authConfigured: isAuthConfigured(),
    dbConfigured: isDatabaseConfigured(),
    receivedAt: ctx.receivedAt,
  }));
}
