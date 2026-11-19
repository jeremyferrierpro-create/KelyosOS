import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { deleteRoutine, updateRoutine } from "@/lib/routines/store";
import { runRoutine } from "@/lib/routines/runner";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** PATCH /api/routines/:id — enabled | label | triggerTime — `voice:write` */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return runGuarded(baseContext(req), async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceWrite);
    c.auth = auth;
    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) throw KernelError.invalidInput("id invalide.");
    let body: unknown;
    try { body = await req.json(); } catch { throw KernelError.invalidInput("Corps JSON invalide."); }
    const b = body as Record<string, unknown>;
    const patch: { enabled?: boolean; label?: string; triggerTime?: string | null } = {};
    if (typeof b?.enabled === "boolean") patch.enabled = b.enabled;
    if (typeof b?.label === "string" && b.label.trim()) patch.label = b.label.trim().slice(0, 120);
    if ("triggerTime" in b) {
      const t = typeof b.triggerTime === "string" ? b.triggerTime.trim() : null;
      if (t && !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(t)) throw KernelError.invalidInput("triggerTime doit être HH:MM.");
      patch.triggerTime = t;
    }
    if (b?.runNow === true) {
      const { listRoutines } = await import("@/lib/routines/store");
      const all = await listRoutines(auth.tenant.id, auth.principal.id);
      const r = all.find((x) => x.id === id);
      if (!r) throw KernelError.notFound("Routine introuvable.");
      return { run: await runRoutine(r) };
    }
    if (!Object.keys(patch).length) throw KernelError.invalidInput("nothing_to_patch");
    const row = await updateRoutine(auth.tenant.id, auth.principal.id, id, patch);
    if (!row) throw KernelError.notFound("Routine introuvable.");
    return { routine: row };
  });
}

/** DELETE /api/routines/:id — `voice:write` */
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return runGuarded(baseContext(req), async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceWrite);
    c.auth = auth;
    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) throw KernelError.invalidInput("id invalide.");
    const ok = await deleteRoutine(auth.tenant.id, auth.principal.id, id);
    if (!ok) throw KernelError.notFound("Routine introuvable.");
    return { deleted: true };
  });
}
