import { NextRequest } from "next/server";
import { z } from "zod";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { SCOPE } from "@/lib/kernel/types";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { buildAdmissibleTools } from "@/lib/planner/catalogue-snapshot";
import { planMission } from "@/lib/planner/planner";
import { resolveContext } from "@/lib/context/context-service";

export const dynamic = "force-dynamic";

/** Corps : un objectif de production (vertical site web). La route ne crée aucune mission. */
const PlanRequestSchema = z.object({
  goal: z.string().trim().min(1, "Objectif requis.").max(2000),
  /**
   * Feature 012 (#06) — opt-in **additif** (défaut : faux). Quand vrai, la route
   * résout un **contexte** (via #22/#05, subordonné DONNÉE NON FIABLE) et le transperce
   * à `planMission` (param `context` préexistant, Feature 007). Le **jeu d'outils
   * admissibles ne change jamais** — l'admission serveur reste la seule frontière
   * (non-régression P041). En cas d'échec de résolution → **repli sans contexte**
   * (rien n'est inventé ; `contextApplied:false`).
   */
  useContext: z.boolean().optional(),
});

/**
 * POST /api/planner/mission — Feature 006 (PHASE MOTEUR 03+19).
 *
 * Produit un **plan** (steps conformes au contrat d'orchestration) à partir d'un
 * objectif, via le cerveau local Ollama avec admission fail-closed + repli
 * déterministe étiqueté. Gouvernance : `resolveAuth` + scope `missionWrite`/
 * `toolExecute` (le plan est destiné à être expédié par la voie gouvernée).
 * N'exécute rien lui-même — la cognition est séparée de l'exécution (ADR-0001).
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionWrite, SCOPE.toolExecute);
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      // Corps invalide : repli déterministe honnête sur un objectif vide est impossible → 400 via mustParse.
      body = {};
    }
    const { goal, useContext } = mustParse(PlanRequestSchema, body);

    const tools = buildAdmissibleTools();

    // Opt-in #06 (défaut faux) : resolve le contexte subordonné puis le transperce à
    // planMission. Échec de résolution → repli **sans contexte** (rien d'inventé).
    let contextBlock: string | undefined;
    let contextApplied = false;
    if (useContext) {
      try {
        const rc = await resolveContext({ tenantId: auth.tenant.id, query: goal });
        if (!rc.empty && rc.contextBlock) {
          contextBlock = rc.contextBlock;
          contextApplied = true;
        }
      } catch {
        // Dégradation honnête : pas de contexte, jamais de fabrication.
        contextBlock = undefined;
        contextApplied = false;
      }
    }

    const plan = await planMission(goal, { tools, context: contextBlock });

    // Sortie assainie : étapes + origine + rationale borné ; aucune donnée brute, aucun secret.
    return {
      goal,
      origin: plan.origin,
      rationale: plan.rationale.slice(0, 300),
      contextApplied,
      steps: plan.steps.map((s) => ({
        id: s.id,
        tool: s.tool,
        args: s.args,
        dependsOn: s.dependsOn,
        engineHint: s.engineHint,
      })),
      limits: plan.limits,
      rejectedTools: plan.rejectedTools,
    };
  });
}
