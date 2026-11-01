import { NextRequest, NextResponse } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse, paramsToObject, PaginationSchema } from "@/lib/kernel/contracts";
import { z } from "zod";
import {
  executeOrchestratedMission,
  submitOrchestratedMission,
  runOrchestratedMission,
  listOrchestratedMissions,
  storageMode,
  MAX_DECLARATION_SIZE,
} from "@/lib/kernel/orchestrated-store";
import type { MissionDef } from "@/lib/kernel/orchestrator";

export const dynamic = "force-dynamic";

/** Zod schema for the POST body — validates the orchestrated mission declaration. */
const OrchestratedMissionCreateSchema = z.object({
  goal: z.string().trim().min(1, "Objectif requis.").max(2000),
  // Feature 039 (C-118) — ancre mission → projet. Optionnelle (rétro-compat : les appels
  // existants passent sans). Validée UUID : un id mal formé est refusé AU DÉPÔT, jamais
  // laissé filtrer jusqu'à la FK. L'appartenance au tenant du porteur est vérifiée à la
  // résolution de racine (T007), pas ici — le corps n'est jamais une autorité de tenant.
  projectId: z.string().uuid("projectId doit être un UUID.").optional(),
  steps: z.array(
    z.object({
      id: z.string().trim().min(1).max(80),
      tool: z.string().trim().min(1).max(80),
      args: z.record(z.string(), z.unknown()).default({}),
      dependsOn: z.array(z.string().trim()).default([]),
      engineHint: z.string().trim().max(80).optional(),
    }),
  ).min(1, "Au moins une étape requise.").max(20),
  limits: z
    .object({
      maxSteps: z.number().int().min(1).max(50).optional(),
      stepTimeoutMs: z.number().int().min(100).max(300_000).optional(),
      missionTimeoutMs: z.number().int().min(500).max(600_000).optional(),
    })
    .optional(),
  idempotencyKey: z.string().trim().min(1).max(200).optional(),
});

/**
 * /api/cockpit/missions/orchestrated — LOT 7/12 governed multi-step missions.
 *
 * POST (LOT 12 async): validates, creates in 'pending', returns 202 Accepted.
 *   Execution proceeds in the same process after response.
 * POST (LOT 7 sync fallback): use ?sync=1 for legacy synchronous behavior.
 * GET: list orchestrated missions for the authenticated tenant.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionRead);
    c.auth = auth;
    const { limit } = mustParse(PaginationSchema, paramsToObject(req.nextUrl.searchParams));
    const missions = await listOrchestratedMissions(auth.tenant.id, limit);
    return { count: missions.length, missions, storage: storageMode() };
  });
}

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionWrite, SCOPE.toolExecute);
    c.auth = auth;

    // Size guard
    const contentLength = Number(req.headers.get("content-length") ?? 0);
    if (contentLength > MAX_DECLARATION_SIZE) {
      throw KernelError.invalidInput("Déclaration trop volumineuse (max 100 Ko).");
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }

    const input = mustParse(OrchestratedMissionCreateSchema, body);

    // Build the MissionDef for the orchestrator
    const def: MissionDef = {
      id: crypto.randomUUID(),
      goal: input.goal,
      projectId: input.projectId,
      steps: input.steps.map((s) => ({
        id: s.id,
        tool: s.tool,
        args: s.args,
        dependsOn: s.dependsOn,
        engineHint: s.engineHint,
      })),
      limits: input.limits,
    };

    // Check for ?sync=1 for legacy synchronous mode (backward compat for tests)
    const syncMode = req.nextUrl.searchParams.get("sync") === "1";

    if (syncMode) {
      // LOT 7 synchronous: create + execute + return final mission
      const mission = await executeOrchestratedMission(
        auth, ctx.correlationId, def, input.idempotencyKey,
      );
      return { mission };
    }

    // LOT 12 asynchronous: create in pending, fire-and-forget execution
    const mission = await submitOrchestratedMission(
      auth, ctx.correlationId, def, input.idempotencyKey,
    );

    // Fire async execution (does NOT block the response)
    // Compatible with persistent next dev / next start process
    runOrchestratedMission(mission.id, auth, def).catch((err) => {
      console.error(`[orchestrated] async execution error for ${mission.id}:`, err?.message);
    });

    // 202 Accepted: mission created, execution proceeding
    return NextResponse.json(
      { ok: true, data: { mission }, correlationId: ctx.correlationId },
      { status: 202 },
    );
  });
}
