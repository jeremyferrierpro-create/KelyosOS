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

export const dynamic = "force-dynamic";

/**
 * POST /api/runtime/decision/explain — Feature 010 (#02), voie bearer.
 *
 * **STRICTEMENT EN LECTURE** : explique et trace la décision d'admission d'un outil
 * pour le principal appelant, SANS exécuter, approuver ni muter quoi que ce soit.
 * `resolveAuth` fail-closed + `requireScope(runtimeRead)`. Le corps est borné
 * (`DecisionExplainSchema`) ; `args` ne sont JAMAIS rendus ni loggés (servent uniquement à
 * reproduire l'empreinte #09). La sortie est la trace ASSAINIE du module pur.
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(req.headers.get("authorization"), defaultStore());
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
