/**
 * GET /api/voice/vram — spec 060 / T040 : état VRAM mesuré + décision de
 * la politique de budget (résidents, évictions, pression).
 *
 * Session + `voice:read` requis. Réponse assainie : MiB, noms de modèles,
 * pression — jamais de chemin, jamais de secret. `unavailable` honnête si
 * Ollama/nvidia-smi ne répondent pas (FR-010/011).
 */
import { NextRequest, NextResponse } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { assessVramRuntime, loadEffectivePolicies } from "@/lib/voice/vram-runtime";
import { VRAM_PERMANENT_BUDGET_MIB } from "@/lib/voice/vram-budget";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceRead);
    c.auth = auth;

    const { policies } = await loadEffectivePolicies();
    const a = await assessVramRuntime({}, { policies });
    return NextResponse.json({
      ok: true,
      pressure: a.pressure,
      reason: a.reason,
      residentEstMiB: a.residentEstMiB,
      permanentBudgetMiB: VRAM_PERMANENT_BUDGET_MIB,
      measuredUsedMiB: a.measuredUsedMiB,
      evictionOrder: a.evictionOrder,
      ollama: a.ollama,
    });
  });
}
