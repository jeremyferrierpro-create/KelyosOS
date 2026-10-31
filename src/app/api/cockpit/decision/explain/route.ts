import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { defaultApprovalStore } from "@/lib/kernel/approvalstore";
import { buildDefaultRegistry } from "@/lib/kernel/tools";
import { explainToolDecision } from "@/lib/kernel/decision-service";
import { mustParse, DecisionExplainSchema } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { sessionBearer } from "@/lib/kernel/cookies";

export const dynamic = "force-dynamic";

/**
 * POST /api/cockpit/decision/explain — Feature 010 (#02), BFF session du cockpit.
 *
 * Intégration « dedans, pas autour » pour la vue `DecisionExplainer` (adossée à l'écran
 * gouverné comme `MissionAudit` #24). **STRICTEMENT EN LECTURE** : n'exécute, n'approuve
 * et ne mute rien. `resolveAuth` (cookie HttpOnly démo, fail-closed) + `requireScope
 * (runtimeRead)` ; corps borné ; `args` jamais rendus/loggés ; sortie assainie.
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.runtimeRead);
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON requis.");
    }
    const { tool, missionId, args } = mustParse(DecisionExplainSchema, body);

    const decision = await explainToolDecision({
      registry: buildDefaultRegistry(),
      auth,
      tool,
      correlationId: ctx.correlationId,
      missionId,
      args,
      approvals: defaultApprovalStore(),
    });
    return { decision };
  });
}
