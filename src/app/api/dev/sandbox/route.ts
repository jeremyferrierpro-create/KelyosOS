import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { sandboxEval } from "@/lib/dev/workspace-tools";
import { z } from "zod";

export const dynamic = "force-dynamic";

const Body = z.object({
  code: z.string().min(1).max(10_000),
  timeoutMs: z.coerce.number().int().min(100).max(30_000).default(5_000),
}).strict();

/**
 * POST /api/dev/sandbox — specs/062 T012 : exécution JS bornée en vm
 * isolé (pas de fs/réseau/process, timeout strict — même contrat que
 * `code.execute` du kernel). `tool:execute` requis.
 */
export async function POST(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.toolExecute);
    c.auth = auth;
    let body: unknown;
    try { body = await req.json(); } catch { throw KernelError.invalidInput("Corps JSON invalide."); }
    const parsed = Body.safeParse(body);
    if (!parsed.success) throw KernelError.invalidInput("code requis (≤10 000 car.), timeoutMs 100–30 000.");
    return { sandbox: sandboxEval(parsed.data.code, parsed.data.timeoutMs) };
  });
}
