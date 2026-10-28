/**
 * LOT 18 §1 — PREUVE RÉELLE de `reconcileIncoherentMissions` contre Neon.
 *
 * Ce script exécute la VRAIE fonction TypeScript du dépôt (importée depuis
 * orchestrated-store.ts) contre la base configurée par DATABASE_URL, sur des
 * données de test IDENTIFIABLES (goal préfixé "LOT18-RECON-"), puis vérifie :
 *
 *   A1  détection + correction d'une mission TERMINALE avec étapes ouvertes :
 *       running → uncertain (prudent), pending → blocked ; étape `succeeded` PRÉSERVÉE.
 *   A2  mission `cancelled` avec étape pending → cancelled.
 *   A3  mission RUNNING dont toutes les étapes sont terminales → mission `blocked`
 *       (erreur `journal_mismatch`).
 *   A4  absence de RÉEXÉCUTION : un second reconcile est idempotent (uncertain/
 *       terminal intacts ; aucune transition pending→running, SM4).
 *   A5  protection contre les écritures TARDIVES : updateMissionState vers un
 *       état terminal existant → refus `already_terminal:*` + compteur incrementé.
 *
 * Aucun DDL, aucune migration, aucune donnée de production détruite. Le nettoyage
 * est STRICTEMENT borné aux lignes créées par ce script (par leur UUID).
 *
 * Usage : node node_modules/tsx/dist/cli.mjs scripts/reconcile-incoherence-real.ts
 *   (ou : npm run recon:real si ajouté). Sortie 0 = tout PASS ; 1 = échec ; 2 = BLOCKED.
 */
import { eq, inArray } from "drizzle-orm";
import * as dotenv from "dotenv";
import {
  getDb,
  isDatabaseConfigured,
  orchestratedMissions,
  orchestratedMissionSteps,
  kernelTenants,
  kernelPrincipals,
} from "../src/lib/db";
import {
  reconcileIncoherentMissions,
  updateMissionState,
  getLateWritesRejected,
  _resetLateWritesRejected,
} from "../src/lib/kernel/orchestrated-store";
import { getStepJournal } from "../src/lib/kernel/step-journal";

dotenv.config({ path: ".env.local" });

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string): void {
  if (cond) {
    passed++;
    console.log(`  PASS: ${msg}`);
  } else {
    failed++;
    console.log(`  FAIL: ${msg}`);
  }
}

const MARKER = "LOT18-RECON-";
const createdMissionIds: string[] = [];

async function main(): Promise<void> {
  console.log("=== LOT 18 — Real reconcileIncoherentMissions proof (Neon) ===\n");

  if (!isDatabaseConfigured()) {
    console.error("BLOCKED: DATABASE_URL absent/invalide — preuve réelle impossible sans Neon.");
    console.error("  (Le comportement est CONTRACT-PROVEN en mémoire via lot17-reliability.test.ts,)");
    console.error("  (mais NON exécuté contre une base réelle dans cet environnement.)");
    process.exit(2);
  }

  const db = getDb();
  const [tenant] = await db.select({ id: kernelTenants.id }).from(kernelTenants).limit(1);
  if (!tenant) {
    console.error("BLOCKED: aucun tenant en base — seed/migrations requis au préalable.");
    process.exit(2);
  }
  const [principal] = await db
    .select({ id: kernelPrincipals.id })
    .from(kernelPrincipals)
    .where(eq(kernelPrincipals.tenantId, tenant.id))
    .limit(1);
  if (!principal) {
    console.error("BLOCKED: aucun principal pour le tenant trouvé.");
    process.exit(2);
  }
  const tenantId = tenant.id;
  const principalId = principal.id;

  // Bornage : reconcile scanne jusqu'à 200 candidates sans filtre tenant (conçu
  // ainsi — il tourne au démarrage d'instance). On vérifie que les nôtres seront vues.
  const candidateCount = await db
    .select({ id: orchestratedMissions.id })
    .from(orchestratedMissions)
    .limit(201);
  console.log(`[context] orchestrated missions present (<=201 scanned): ${candidateCount.length}`);

  /** Crée une mission de test dans un état donné + ses lignes de journal. */
  async function seedMission(
    tag: string,
    state: string,
    stepSpec: Array<{ id: string; state: string; tool?: string }>,
  ): Promise<string> {
    const [{ id: missionId }] = await db
      .insert(orchestratedMissions)
      .values({
        tenantId,
        principalId,
        correlationId: "lot18-recon",
        goal: `${MARKER}${tag}`,
        state,
        declaration: { steps: stepSpec.map((s) => ({ id: s.id })) },
        contractVersion: 1,
      })
      .returning({ id: orchestratedMissions.id });
    createdMissionIds.push(missionId);
    if (stepSpec.length) {
      await db.insert(orchestratedMissionSteps).values(
        stepSpec.map((s) => ({
          missionId,
          tenantId,
          stepId: s.id,
          tool: s.tool ?? "system.info",
          state: s.state,
        })),
      );
    }
    return missionId;
  }

  // --- A1 : mission terminale avec étapes ouvertes --------------------------
  console.log("\n[A1] terminal mission + open steps → running:uncertain, pending:blocked, succeeded preserved");
  const m1 = await seedMission("A1-terminal-open", "succeeded", [
    { id: "s_run", state: "running" },
    { id: "s_pend", state: "pending" },
    { id: "s_done", state: "succeeded" },
  ]);

  // --- A2 : mission annulée avec étape pending ------------------------------
  console.log("[A2] cancelled mission + pending step → cancelled");
  const m2 = await seedMission("A2-cancel-open", "cancelled", [{ id: "s_p", state: "pending" }]);

  // --- A3 : mission running dont toutes les étapes sont terminales ----------
  console.log("[A3] running mission + all steps terminal → mission blocked (journal_mismatch)");
  const m3 = await seedMission("A3-running-all-terminal", "running", [{ id: "s_a", state: "succeeded" }]);

  // --- A5 : cible de la protection contre écriture tardive (terminal) -------
  console.log("[A5] late-write target: pre-existing terminal mission");
  const mLate = await seedMission("A5-late-write", "succeeded", [{ id: "s_l", state: "succeeded" }]);

  // ================= EXÉCUTION RÉELLE DU RECONCILE =================
  console.log("\n[reconcile] calling REAL reconcileIncoherentMissions()…");
  const n1 = await reconcileIncoherentMissions();
  console.log(`[reconcile] returned remediated = ${n1}`);

  const sRun = await getStepJournal(m1, tenantId, "s_run");
  const sPend = await getStepJournal(m1, tenantId, "s_pend");
  const sDone = await getStepJournal(m1, tenantId, "s_done");
  assert(sRun?.state === "uncertain", `A1 s_run running → uncertain (got ${sRun?.state})`);
  assert(sPend?.state === "blocked", `A1 s_pend pending → blocked (got ${sPend?.state})`);
  assert(sDone?.state === "succeeded", `A1 s_done succeeded PRESERVED (got ${sDone?.state})`);

  const sP = await getStepJournal(m2, tenantId, "s_p");
  assert(sP?.state === "cancelled", `A2 s_p pending → cancelled on cancelled mission (got ${sP?.state})`);

  const m3row = (await db
    .select({ state: orchestratedMissions.state, error: orchestratedMissions.error })
    .from(orchestratedMissions)
    .where(eq(orchestratedMissions.id, m3))
    .limit(1))[0];
  assert(m3row?.state === "blocked", `A3 mission running → blocked (got ${m3row?.state})`);
  assert(
    (m3row?.error as { code?: string } | null)?.code === "journal_mismatch",
    `A3 error code journal_mismatch (got ${(m3row?.error as { code?: string } | null)?.code})`,
  );

  // --- A4 : idempotence & absence de réexécution ----------------------------
  console.log("\n[A4] second reconcile must be idempotent (no re-execution of uncertain/terminal)");
  const n2 = await reconcileIncoherentMissions();
  const sRun2 = await getStepJournal(m1, tenantId, "s_run");
  assert(sRun2?.state === "uncertain", `A4 s_run still uncertain after 2nd reconcile (got ${sRun2?.state})`);
  assert(n2 === 0, `A4 second reconcile wrote 0 corrections (got ${n2})`);

  // --- A5 : écriture tardive refusée sur état terminal ----------------------
  console.log("\n[A5] late write to a terminal mission is refused (already_terminal)");
  _resetLateWritesRejected();
  const before = getLateWritesRejected();
  const late = await updateMissionState(mLate, tenantId, "cancelled", {
    error: { code: "late", message: "tentative tardive" },
  });
  assert(late.ok === false, `A5 late cancel refused (ok=${late.ok}, reason=${late.reason})`);
  assert(String(late.reason).startsWith("already_terminal"), `A5 reason already_terminal:* (got ${late.reason})`);
  assert(getLateWritesRejected() === before + 1, `A5 lateWritesRejected incremented (${before} → ${getLateWritesRejected()})`);

  console.log(`\n=== RESULTS: ${passed} PASS, ${failed} FAIL ===`);
}

async function cleanup(): Promise<void> {
  if (!isDatabaseConfigured() || createdMissionIds.length === 0) return;
  try {
    const db = getDb();
    // Cascade supprime les steps via FK onDelete:"cascade" ; on retire aussi par sécurité.
    await db
      .delete(orchestratedMissionSteps)
      .where(inArray(orchestratedMissionSteps.missionId, createdMissionIds));
    const del = await db
      .delete(orchestratedMissions)
      .where(inArray(orchestratedMissions.id, createdMissionIds))
      .returning({ id: orchestratedMissions.id });
    console.log(`\n[CLEANUP] removed ${del.length} LOT18-RECON mission(s) (+ journal rows). Only test rows touched.`);
  } catch (e) {
    console.error("[CLEANUP] failed:", e instanceof Error ? e.message : String(e));
  }
}

main()
  .then((r) => cleanup().then(() => r))
  .then(() => process.exit(failed > 0 ? 1 : 0))
  .catch(async (err) => {
    console.error("FATAL:", err instanceof Error ? err.message : String(err));
    await cleanup();
    process.exit(1);
  });
