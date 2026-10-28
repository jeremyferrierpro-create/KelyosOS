/**
 * KelyOS — LOT 8 · Instrumentation de démarrage Next.js.
 *
 * Next.js 16 supports `src/instrumentation.ts` which runs once on server startup
 * (before any request). This is the canonical hook for reconciliation of stale
 * orchestrated missions after a server restart.
 *
 * The reconciliation is SAFE:
 * - Only marks RUNNING → BLOCKED (never deletes data)
 * - Idempotent (multiple calls are harmless)
 * - Never restarts missions with side effects
 * - Logs without exposing secrets
 * - Handles DB errors gracefully
 */
export async function register() {
  // Only run on server (not edge, not client)
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { reconcileStaleMissions } = await import("@/lib/kernel/orchestrated-store");
    await reconcileStaleMissions();
    // LOT 16: Reconcile stale step-journal records left 'running' by a crashed executor.
    // Conservative: marks them 'blocked', never re-executes them.
    const { reconcileStaleSteps } = await import("@/lib/kernel/step-journal");
    const { STALE_THRESHOLD_MS } = await import("@/lib/kernel/orchestrated-store");
    const n = await reconcileStaleSteps(STALE_THRESHOLD_MS);
    if (n > 0) console.log(`[orchestrated] reconciled ${n} stale step(s) at restart.`);
    // LOT 17 : passe de réconciliation des incohérences mission↔journal restées
    // après les deux passes précédentes (conservatrice, aucune relance).
    const { reconcileIncoherentMissions } = await import("@/lib/kernel/orchestrated-store");
    await reconcileIncoherentMissions();
  }
}
