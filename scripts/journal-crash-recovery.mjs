/**
 * LOT 16 — Real-DB crash recovery verification against Neon.
 *
 * Simulates the brutal stop of an executor followed by a restart, then runs the
 * SAME reconciliation logic the production modules use at startup, and asserts:
 *   1. A stale 'running' step left by the dead executor is reconciled to 'blocked'.
 *   2. Already-terminal ('succeeded') and untouched ('pending') steps are NOT changed.
 *   3. The reconciled step CANNOT be re-claimed (no automatic re-execution).
 *   4. The mission-level stale reconciliation is consistent (running → blocked).
 *
 * Uses ONLY identifiable test rows (goal prefix "LOT16-CRASH-") and a dedicated
 * test mission. Cleans up precisely (deleting the mission cascades its steps).
 * Never touches pre-existing production data.
 *
 * Run: node scripts/journal-crash-recovery.mjs
 */
import { neon } from "@neondatabase/serverless";
import { config } from "dotenv";
import { randomUUID } from "node:crypto";
config({ path: ".env.local" });

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error("FATAL: DATABASE_URL not set. Aborting.");
  process.exit(1);
}

const sql = neon(DATABASE_URL);
const STALE_THRESHOLD_MS = 5 * 60 * 1000;
const NEW_EXECUTOR = `proc-restart-${process.pid}-${Date.now().toString(36)}`;
const DEAD_EXECUTOR = `proc-dead-${randomUUID().slice(0, 8)}`;
const marker = `LOT16-CRASH-${randomUUID().slice(0, 8)}`;

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; console.log(`  PASS: ${msg}`); }
  else { failed++; console.log(`  FAIL: ${msg}`); }
}

async function main() {
  console.log("=== LOT 16 CRASH RECOVERY TEST (Neon) ===\n");

  // --- Preconditions --------------------------------------------------------
  const tenants = await sql.query("SELECT id FROM kernel_tenants LIMIT 1");
  if (!tenants.length) { console.error("FATAL: no tenant. Run migrations/seed first."); process.exit(1); }
  const tenantId = tenants[0].id;
  const principals = await sql.query("SELECT id FROM kernel_principals WHERE tenant_id = $1 LIMIT 1", [tenantId]);
  if (!principals.length) { console.error("FATAL: no principal for tenant."); process.exit(1); }
  const principalId = principals[0].id;

  // --- Create a crashed mission (running, dead executor, stale timestamps) --
  const old = new Date(Date.now() - STALE_THRESHOLD_MS - 60_000).toISOString();
  const missionRes = await sql.query(
    `INSERT INTO kernel_orchestrated_missions
       (tenant_id, principal_id, correlation_id, goal, state, declaration, contract_version, executor_id, started_at, created_at, updated_at)
     VALUES ($1,$2,'crash-test',$3,'running','{"steps":[{"id":"s_run"},{"id":"s_done"},{"id":"s_pend"},{"id":"s_unc"}]}'::jsonb,1,$4,$5,$5,$5)
     RETURNING id`,
    [tenantId, principalId, marker, DEAD_EXECUTOR, old],
  );
  const missionId = missionRes[0].id;
  console.log(`[SETUP] crashed mission=${missionId} executor=${DEAD_EXECUTOR}\n`);

  // --- Create step journal rows reflecting the crash moment -----------------
  //   s_run : running (interrupted) — should become blocked
  //   s_done: succeeded — immutable, must not change
  //   s_pend: pending — never started, must not change
  //   s_unc : uncertain (LOT 17 §2) — terminal & prudent, must survive untouched and
  //           never be auto re-executed (issue unknown: re-running could duplicate effects)
  await sql.query(
    `INSERT INTO kernel_orchestrated_mission_steps
       (mission_id, tenant_id, step_id, tool, state, executor_id, started_at, created_at, updated_at)
     VALUES
       ($1,$2,'s_run','system.info','running',$3,$5,$5,$5),
       ($1,$2,'s_done','project.analyze','succeeded',$3,$5,$5,$5),
       ($1,$2,'s_unc','system.info','uncertain',$3,$5,$5,$5),
       ($1,$2,'s_pend','system.info','pending',NULL,$4,$4,$4)`,
    [missionId, tenantId, DEAD_EXECUTOR, old, old],
  );

  // --- Simulate process RESTART: run the reconciliation SQL -----------------
  // Mirrors reconcileStaleSteps(): UPDATE ... WHERE state='running'
  //   AND updated_at < cutoff AND (executor_id != NEW OR executor_id IS NULL)
  const cutoff = new Date(Date.now() - STALE_THRESHOLD_MS).toISOString();
  const stepRecon = await sql.query(
    `UPDATE kernel_orchestrated_mission_steps
        SET state='blocked',
            error=$1,
            finished_at=NOW(),
            updated_at=NOW()
      WHERE mission_id=$2
        AND state='running'
        AND updated_at < $3
        AND (executor_id IS DISTINCT FROM $4)
      RETURNING step_id`,
    [
      JSON.stringify({ code: "stale_step_at_restart", message: "Étape interrompue : exécuteur absent." }),
      missionId,
      cutoff,
      NEW_EXECUTOR,
    ],
  );

  console.log("[RECONCILE STEPS]");
  assert(stepRecon.length === 1 && stepRecon[0].step_id === "s_run", "exactly the stale running step was reconciled");
  const sRun = (await sql.query("SELECT state, error->>'code' AS code FROM kernel_orchestrated_mission_steps WHERE mission_id=$1 AND step_id='s_run'", [missionId]))[0];
  const sDone = (await sql.query("SELECT state FROM kernel_orchestrated_mission_steps WHERE mission_id=$1 AND step_id='s_done'", [missionId]))[0];
  const sPend = (await sql.query("SELECT state FROM kernel_orchestrated_mission_steps WHERE mission_id=$1 AND step_id='s_pend'", [missionId]))[0];
  assert(sRun.state === "blocked" && sRun.code === "stale_step_at_restart", `s_run → blocked (got ${sRun.state}/${sRun.code})`);
  assert(sDone.state === "succeeded", `s_done untouched (got ${sDone.state})`);
  assert(sPend.state === "pending", `s_pend untouched (got ${sPend.state})`);

  // --- LOT 17 §2: an `uncertain` step is terminal & prudent — the stale reconcile
  //     (targets running only) must NOT touch it, and it must NOT be re-claimed. ---
  const sUnc = (await sql.query("SELECT state FROM kernel_orchestrated_mission_steps WHERE mission_id=$1 AND step_id='s_unc'", [missionId]))[0];
  assert(sUnc.state === "uncertain", `s_unc (uncertain) survived stale reconcile untouched (got ${sUnc.state})`);
  const reclaimUnc = await sql.query(
    `UPDATE kernel_orchestrated_mission_steps
        SET state='running', executor_id=$2, started_at=NOW(), updated_at=NOW()
      WHERE mission_id=$1 AND step_id='s_unc' AND state='pending'
      RETURNING step_id`,
    [missionId, NEW_EXECUTOR],
  );
  assert(reclaimUnc.length === 0, "uncertain step is NOT auto re-executed (claim requires pending)");

  // --- No automatic re-execution: reconciled step cannot be re-claimed ------
  const reclaim = await sql.query(
    `UPDATE kernel_orchestrated_mission_steps
        SET state='running', executor_id=$2, started_at=NOW(), updated_at=NOW()
      WHERE mission_id=$1 AND step_id='s_run' AND state='pending'
      RETURNING step_id`,
    [missionId, NEW_EXECUTOR],
  );
  console.log("\n[NO AUTO RE-EXECUTION]");
  assert(reclaim.length === 0, "blocked step cannot be re-claimed (claim requires pending)");

  // --- Mission-level reconciliation consistency -----------------------------
  const missionRecon = await sql.query(
    `UPDATE kernel_orchestrated_missions
        SET state='blocked',
            error=$1,
            finished_at=NOW(),
            updated_at=NOW()
      WHERE id=$2
        AND state IN ('running','cancel_requested')
        AND updated_at < $3
        AND (executor_id IS DISTINCT FROM $4)
      RETURNING state`,
    [
      JSON.stringify({ code: "stale_at_restart", message: "Mission interrompue : exécuteur absent ou redémarrage." }),
      missionId,
      cutoff,
      NEW_EXECUTOR,
    ],
  );
  console.log("\n[MISSION RECONCILE]");
  assert(missionRecon.length === 1 && missionRecon[0].state === "blocked", "mission running → blocked at restart");

  // --- Consistency: mission blocked and its interrupted step blocked --------
  const finalMission = (await sql.query("SELECT state FROM kernel_orchestrated_missions WHERE id=$1", [missionId]))[0];
  assert(finalMission.state === "blocked", `mission final state = blocked (got ${finalMission.state})`);

  // --- Idempotent: second reconcile changes nothing -------------------------
  const second = await sql.query(
    `UPDATE kernel_orchestrated_mission_steps
        SET state='blocked', updated_at=NOW()
      WHERE mission_id=$1 AND state='running' AND updated_at < $2
      RETURNING step_id`,
    [missionId, cutoff],
  );
  assert(second.length === 0, "reconciliation is idempotent (no re-block of already-blocked)");

  // --- CLEANUP: remove ONLY this test mission (cascades its steps) ----------
  console.log("\n[CLEANUP]");
  const del = await sql.query("DELETE FROM kernel_orchestrated_missions WHERE id=$1 RETURNING id", [missionId]);
  assert(del.length === 1, "test mission deleted");
  const leftover = await sql.query("SELECT count(*)::int AS n FROM kernel_orchestrated_mission_steps WHERE mission_id=$1", [missionId]);
  assert(leftover[0].n === 0, "cascade removed test step journal rows");

  console.log(`\n=== RESULTS: ${passed} PASS, ${failed} FAIL ===`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error("FATAL:", e.message); process.exit(1); });
