import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import {
  getOrchestratedMission,
  updateMissionState,
  requestCancellation,
  isInflight,
  recordCancelRequested,
} from "@/lib/kernel/orchestrated-store";

export const dynamic = "force-dynamic";

/**
 * POST /api/cockpit/missions/orchestrated/:id/cancel — cancel a running/pending mission.
 *
 * LOT 10: Distinguishes cancellation REQUESTED from CONFIRMED.
 * - If mission is in-flight in this process: aborts via AbortSignal → confirmed cancellation.
 * - If mission is running in another process: sets state to `cancel_requested` → DB check between
 *   steps will detect and stop. Cancellation confirmed only when execution actually stops.
 * - If already terminal: returns 409 conflict (idempotent refusal).
 * - Cross-tenant access → 404 (no existence leak).
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionWrite);
    c.auth = auth;

    const { id } = await params;

    // Verify mission exists and belongs to tenant (throws 404 if not)
    const mission = await getOrchestratedMission(id, auth.tenant.id);

    // Check if already terminal — idempotent refusal
    const terminalStates = ["succeeded", "partial", "failed", "blocked", "timed_out", "cancelled"];
    if (terminalStates.includes(mission.state)) {
      throw KernelError.conflict(
        `Mission déjà dans un état terminal (${mission.state}). Annulation impossible.`,
      );
    }

    // If already in cancel_requested state, return 202 idempotently
    if (mission.state === "cancel_requested") {
      return { cancelled: false, confirmed: false, missionId: id, state: "cancel_requested", message: "Annulation déjà en attente de confirmation." };
    }

    const requestedAt = Date.now();

    // If currently in-flight in this process, abort immediately → confirmed cancellation
    const wasInflight = isInflight(id);
    if (wasInflight) {
      // Set cancel_requested in DB for cross-process visibility, THEN abort in-process
      await updateMissionState(id, auth.tenant.id, "cancel_requested", {
        error: { code: "cancel_requested", message: "Annulation demandée par l'opérateur." },
      });
      recordCancelRequested(id, requestedAt);
      requestCancellation(id);
      return { cancelled: true, confirmed: true, missionId: id, state: "cancel_requested", method: "abort" };
    }

    // If pending or running (not in this process): set cancel_requested in DB
    // The orchestrator will check DB state between steps and stop.
    // Cancellation is REQUESTED but NOT YET CONFIRMED.
    const result = await updateMissionState(id, auth.tenant.id, "cancel_requested", {
      error: { code: "cancel_requested", message: "Annulation demandée par l'opérateur." },
    });

    if (!result.ok) {
      // Transition rejected (e.g. mission became terminal between GET and UPDATE)
      throw KernelError.conflict(`Transition refusée: ${result.reason}`);
    }

    recordCancelRequested(id, requestedAt);
    return { cancelled: false, confirmed: false, missionId: id, state: "cancel_requested", method: "db_check" };
  });
}
