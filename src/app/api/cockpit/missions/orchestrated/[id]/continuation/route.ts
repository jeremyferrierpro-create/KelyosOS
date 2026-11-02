import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import {
  getOrchestratedMission,
  submitOrchestratedMission,
  runOrchestratedMission,
  findByIdempotencyKey,
  stampConversation,
} from "@/lib/kernel/orchestrated-store";
import { listStepJournal } from "@/lib/kernel/step-journal";
import {
  computeContinuationProposal,
  continuationMissionDefFrom,
  type StepOverride,
} from "@/lib/kernel/continuation";

export const dynamic = "force-dynamic";

/**
 * Feature 004 (PHASE MOTEUR 07, `workflow-persistent`) — Reprise contrôlée.
 *
 * GET  : proposition de continuation calculée UNIQUEMENT depuis la mission
 *        persistée et son journal d'étapes (aucune exécution, aucune devinette).
 * POST : acceptation explicite de l'opérateur — crée une mission ENFANT via le
 *        MÊME chemin gouverné submitOrchestratedMission (+202 fire-and-forget).
 *        Aucune route d'exécution parallèle ; aucune relance automatique :
 *        sans cet appel POST explicite, rien ne se rejoue (gouvernance LOT 13/17).
 *
 * Lignée (US2) : l'enfant porte parentMissionId + conversationId ; la
 * conversation est filée sur le parent par un UPDATE atomique
 * `WHERE conversation_id IS NULL` (premier fil gagnant, jamais réécrit).
 */

/** Corps POST : correctifs EXPLICITES de l'opérateur, appliqués seulement aux étapes rejouées. */
const AcceptSchema = z.object({
  overrides: z
    .record(
      z.string().trim().min(1).max(80),
      z.object({
        tool: z.string().trim().min(1).max(80).optional(),
        args: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .optional(),
});

/** Clé d'idempotency par parent : une seule reprise acceptée par mission parente. */
function continuationKey(parentId: string): string {
  return `continuation:${parentId}`;
}

/** GET — proposition de reprise (lecture seule, scope missionRead, isolation tenant). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionRead);
    c.auth = auth;

    const { id } = await params;
    // 404 + non-existence-leak via getOrchestratedMission (cross-tenant/unknown).
    const mission = await getOrchestratedMission(id, auth.tenant.id);
    const journal = await listStepJournal(id, auth.tenant.id);

    const proposal = computeContinuationProposal(
      { id: mission.id, state: mission.state, declaration: mission.declaration },
      journal.map((r) => ({ stepId: r.stepId, state: r.state })),
    );

    return {
      parentMissionId: id,
      parentGoal: mission.goal,
      proposal,
      reusedEvidence: journal
        .filter((r) => r.state === "succeeded")
        .map((r) => ({ stepId: r.stepId, finishedAt: r.finishedAt })),
    };
  });
}

/** POST — acceptation explicite : submit gouverné de la mission enfant (202). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionWrite);
    c.auth = auth;

    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const input = mustParseBody(body);

    const mission = await getOrchestratedMission(id, auth.tenant.id);
    const journal = await listStepJournal(id, auth.tenant.id);

    const proposal = computeContinuationProposal(
      { id: mission.id, state: mission.state, declaration: mission.declaration },
      journal.map((r) => ({ stepId: r.stepId, state: r.state })),
      input.overrides,
    );
    if (!proposal.eligible) {
      throw KernelError.conflict(
        `Reprise refusée (${proposal.reason}) — la reprise est une décision explicite humaine, calculée sur preuve persistée.`,
        { reason: proposal.reason, parentState: proposal.parentState },
      );
    }

    // Idempotence forte : si l'enfant existe déjà (clé `continuation:<parentId>`),
    // on ne re-déclenche JAMAIS l'exécution — 409 avec le renvoi de l'enfant existant.
    const key = continuationKey(id);
    const existingChild = await findByIdempotencyKey(auth.tenant.id, key);
    if (existingChild) {
      throw KernelError.conflict(
        `Une mission de reprise existe déjà pour ce parent (${existingChild.id}, état ${existingChild.state}).`,
        { existingChildId: existingChild.id, existingChildState: existingChild.state },
      );
    }

    // Conversation : héritée du parent si déjà filée, sinon création + filage
    // atomique `WHERE conversation_id IS NULL` (premier fil gagnant).
    const conversationId = mission.conversationId ?? crypto.randomUUID();
    if (!mission.conversationId) {
      await stampConversation(id, auth, conversationId);
    }

    // Ancre héritée du PARENT persisté (rejeu T019 — sans elle, l'enfant serait refusé
    // `project_root_missing` depuis C-118). La route ne lit le projet QUE via la mission
    // relue du store ; le corps de la requête n'est jamais une autorité d'ancre.
    const def = continuationMissionDefFrom(proposal, mission.goal, mission.kernelProjectId);
    const child = await submitOrchestratedMission(auth, ctx.correlationId, def, key, {
      parentMissionId: id,
      conversationId,
    });

    // Fire-and-forget : exactly le chemin LOT 12, aucune nouvelle autorité d'exécution.
    runOrchestratedMission(child.id, auth, def).catch((err) => {
      console.error(`[continuation] async execution error for ${child.id}:`, err?.message);
    });

    return NextResponse.json(
      {
        ok: true,
        data: {
          mission: child,
          parentMissionId: id,
          conversationId,
          reusedStepIds: proposal.reusedStepIds,
          danglingRefs: proposal.danglingRefs,
        },
        correlationId: ctx.correlationId,
      },
      { status: 202 },
    );
  });
}

/** Zod invalid → KernelError.invalidInput (même discipline que la route submit). */
function mustParseBody(body: unknown) {
  const parsed = AcceptSchema.safeParse(body);
  if (!parsed.success) {
    throw KernelError.invalidInput("Corps de reprise invalide.", {
      details: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    });
  }
  return parsed.data as { overrides?: Record<string, StepOverride> };
}
