/**
 * Feature 045 (C-124, D-FK-11) T017 — PREUVE LIVE Neon de la garde d'approbation PAR PAS
 * dans le chemin ORCHESTRÉ. Les cinq scènes C10 du contrat `approval-gate.md`, jouées sur
 * Neon RÉEL + VRAI disque (atelier sous KELYOS_WORKSHOP_ROOT, HORS dépôt) — aucun mock :
 *  1. `file.write` orchestré → **0 octet écrit** avant décision, demande `pending` lisible ;
 *  2. approve → resume → fichier présent dans l'atelier, rien hors atelier, `succeeded` ;
 *  3. refus : seconde mission → deny → `failed` `denied`, 0 octet ;
 *  4. pauses séquentielles : deux pas `high` distincts → pause, approve+resume → SECONDE
 *     pause → approve+resume → `succeeded` ;
 *  5. cross-tenant → 404 (`not_found`) ; réconciliation → attente intacte ; résidu 0 compté.
 *
 * Utilisation : node node_modules/tsx/dist/cli.mjs scripts/verify-approval-orchestrated-live.ts
 * (DATABASE_URL + KELYOS_WORKSHOP_ROOT via .env.local — jamais lus par l'agent).
 * Nettoie fichiers d'atelier + tenants éphémères (cascade) et COMPTE le résidu rendu à 0.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import * as dotenv from "dotenv";
import { eq, inArray } from "drizzle-orm";
import {
  getDb,
  isDatabaseConfigured,
  kernelTenants,
  kernelPrincipals,
  kernelOrchestratedMissionApprovals,
  orchestratedMissions,
} from "../src/lib/db";
import { postgresOrchestratedApprovalStore } from "../src/lib/kernel/orchestrated-approvalstore";
import {
  executeOrchestratedMission,
  resumeOrchestratedMission,
  getOrchestratedMission,
  updateMissionState,
  reconcileStaleMissions,
} from "../src/lib/kernel/orchestrated-store";
import { listStepJournal } from "../src/lib/kernel/step-journal";
import type { MissionDef } from "../src/lib/kernel/orchestrator";
import { SCOPE, type AuthContext, type Principal, type Tenant, type Session } from "../src/lib/kernel/types";
import { workshopRoot } from "../src/lib/kernel/config";
import { KernelError } from "../src/lib/kernel/errors";
import { ensureProject } from "../src/lib/projects/repository";
import { provisionWorkspaceRoot } from "../src/lib/workspace/admin";

dotenv.config({ path: ".env.local" });

const SCOPES = [SCOPE.runtimeRead, SCOPE.identityRead, SCOPE.missionRead, SCOPE.missionWrite, SCOPE.toolExecute];

let passed = 0;
let failed = 0;
function ok(msg: string) {
  passed++;
  console.log(`  ✓ ${msg}`);
}
function bad(msg: string) {
  failed++;
  console.error(`  ✗ ${msg}`);
}
function newCorr() {
  return crypto.randomUUID();
}

async function ensureTenant(db: ReturnType<typeof getDb>, slug: string) {
  const [row] = await db.insert(kernelTenants).values({ slug, name: slug, isDemo: true }).returning();
  return row;
}

async function ensurePrincipal(db: ReturnType<typeof getDb>, tenantId: string) {
  const [row] = await db
    .insert(kernelPrincipals)
    .values({ tenantId, label: "045-proof", kind: "human", scopes: SCOPES })
    .returning();
  return row;
}

function authFor(
  t: Awaited<ReturnType<typeof ensureTenant>>,
  p: Awaited<ReturnType<typeof ensurePrincipal>>,
): AuthContext {
  const tenant: Tenant = { id: t.id, slug: t.slug, name: t.name, isDemo: t.isDemo, createdAt: t.createdAt.toISOString() };
  const principal: Principal = { id: p.id, tenantId: p.tenantId, label: p.label, kind: "human", scopes: p.scopes };
  const session: Session = {
    id: p.id, principalId: p.id, tenantId: p.tenantId, tokenHash: "n/a",
    createdAt: t.createdAt.toISOString(), expiresAt: null, revokedAt: null,
  };
  return { tenant, principal, session };
}

function writeFileStep(stepId: string, subpath: string, content: string, dependsOn: string[] = []) {
  return { id: stepId, tool: "file.write", args: { subpath, content, createOnly: true }, dependsOn };
}
function infoStep(stepId: string, dependsOn: string[] = []) {
  return { id: stepId, tool: "system.info", args: {}, dependsOn };
}

async function main() {
  if (!isDatabaseConfigured()) {
    console.error("✗ DATABASE_URL absent/invalide — preuve live impossible (Neon réel requis).");
    process.exit(1);
  }
  const mother = workshopRoot();
  if (!mother || !fs.existsSync(mother)) {
    console.error(`✗ KELYOS_WORKSHOP_ROOT absent/illisible (${mother}) — l'atelier mère doit exister AVANT preuve.`);
    process.exit(1);
  }

  const db = getDb();
  const approvals = postgresOrchestratedApprovalStore();

  const suffix = crypto.randomUUID().slice(0, 8);
  const tA = await ensureTenant(db, `045-orch-proof-A-${suffix}`);
  const tB = await ensureTenant(db, `045-orch-proof-B-${suffix}`);
  const pA = await ensurePrincipal(db, tA.id);
  const pB = await ensurePrincipal(db, tB.id);
  const authA = authFor(tA, pA);
  const authB = authFor(tB, pB);

  // Atelier ÉPHÉMÈRE de la preuve — sous la mère, hors dépôt, nom unique, nettoyé en finally.
  const { project } = await ensureProject(
    tA.id,
    { name: `Preuve 045 ${suffix}`, description: "atelier éphémère de la preuve live par pas", status: "active" },
    pA.id,
  );
  const provision = await provisionWorkspaceRoot(tA.id, project.id, `proof-045-${suffix}`);
  if (provision.kind !== "provisioned") {
    console.error(`✗ provisionnement de l'atelier éphémère refusé : ${JSON.stringify(provision)}`);
    process.exit(1);
  }
  const atelier = provision.root;
  const outsideRepo = (sub: string) => !fs.existsSync(path.resolve(process.cwd(), sub));

  let m1Id = "";
  try {
    // ── SCÈNE 1 — pause AVANT effet, 0 octet, demande `pending` lisible ────────────────
    console.log("\n[1] file.write orchestré → pause 0 effet, demande pending persistée");
    const sub1 = `ecrit-apres-approbation-${suffix}.md`;
    const def1: MissionDef = {
      id: crypto.randomUUID(), goal: "045 preuve 1", projectId: project.id,
      steps: [infoStep("s1"), writeFileStep("s2", sub1, "KELYOS-045-ONCE", ["s1"])],
    };
    const m1 = await executeOrchestratedMission(authA, newCorr(), def1);
    m1Id = m1.id;
    if (m1.state !== "awaiting_approval") bad(`état attendu awaiting_approval, reçu ${m1.state}`);
    else ok("mission orchestrée en awaiting_approval (CAS depuis running)");
    if (m1.report !== null && m1.report !== undefined && Object.keys(m1.report).length > 0)
      bad("un rapport a été écrit EN PAUSE (C4 inacceptable)");
    else ok("aucun rapport écrit pendant la pause (C4/SM6)");
    if (fs.existsSync(path.join(atelier, sub1))) bad("le fichier a été écrit AVANT approbation (C1 inacceptable)");
    else if (!outsideRepo(sub1)) bad("le fichier a été écrit dans le dépôt (confinement rompu)");
    else ok("0 octet d'effet : outil high jamais appelé, rien dans le dépôt");
    const rows1 = await approvals.listForMission(authA.tenant.id, m1.id);
    if (rows1.length === 1 && rows1[0].status === "pending" && rows1[0].stepId === "s2")
      ok(`demande pending scopée AU PAS s2 persistée en base (id=${rows1[0].id.slice(0, 8)})`);
    else bad(`attendu 1 ligne pending stepId=s2, reçu ${JSON.stringify(rows1.map((r) => [r.stepId, r.status]))}`);
    const jour1 = await listStepJournal(m1.id, authA.tenant.id);
    const s2Row = jour1.find((j) => j.stepId === "s2");
    if (jour1.some((j) => j.stepId === "s1" && j.state === "succeeded") && (!s2Row || s2Row.state === "pending"))
      ok("journal : s1 (low) réussie, s2 jamais claimée (absente ou pending) — la pause est au point d'effet");
    else bad(`journal inattendu en pause : ${JSON.stringify(jour1.map((j) => [j.stepId, j.state]))}`);

    // ── SCÈNE 2 — approve → reprise humaine → effet réel dans l'atelier ────────────────
    console.log("\n[2] approve → resume → fichier dans l'atelier, mission succeeded");
    await approvals.decide({ id: rows1[0].id, tenantId: authA.tenant.id, decision: "approve", decidedBy: pA.id, now: new Date() });
    if (fs.existsSync(path.join(atelier, sub1))) bad("la décision a écrit le fichier (automatisme interdit, principe II)");
    else ok("approve seul n'exécute RIEN (resumed:false contractuel)");
    const m2 = await resumeOrchestratedMission(m1.id, authA);
    if (m2.state !== "succeeded") bad(`reprise attendue succeeded, reçu ${m2.state}`);
    else ok("reprise humaine → mission succeeded, rapport terminal écrit");
    const written = fs.existsSync(path.join(atelier, sub1)) ? fs.readFileSync(path.join(atelier, sub1), "utf-8") : "";
    if (written === "KELYOS-045-ONCE") ok("effet RÉEL écrit dans l'atelier (contenu mesuré)");
    else bad(`contenu d'atelier inattendu : ${JSON.stringify(written)}`);
    if (!outsideRepo(sub1)) bad("l'effet a aussi touché le dépôt (confinement rompu)");
    else ok("rien hors atelier : le dépôt ne porte aucun fichier de preuve");
    const jour2 = await listStepJournal(m2.id, authA.tenant.id);
    const s1Rows = jour2.filter((j) => j.stepId === "s1");
    if (s1Rows.length === 1 && s1Rows[0].state === "succeeded")
      ok("s1 PRÉEXÉCUTÉE non ré-exécutée à la reprise (journal prouve une seule ligne)");
    else bad(`s1 ré-exécutée ou double au journal : ${JSON.stringify(s1Rows.map((j) => j.state))}`);

    // ── SCÈNE 3 — deny → failed `denied`, 0 octet ──────────────────────────────────────
    console.log("\n[3] seconde mission → deny → failed denied, 0 effet");
    const sub3 = `jamais-ecrit-${suffix}.md`;
    const def3: MissionDef = {
      id: crypto.randomUUID(), goal: "045 preuve 3", projectId: project.id,
      steps: [writeFileStep("s1", sub3, "SHOULD-NOT-EXIST")],
    };
    const m3 = await executeOrchestratedMission(authA, newCorr(), def3);
    const rows3 = await approvals.listForMission(authA.tenant.id, m3.id);
    await approvals.decide({ id: rows3[0].id, tenantId: authA.tenant.id, decision: "deny", decidedBy: pA.id, now: new Date() });
    // Le verdict `denied → failed` de la route T012 rejoué au magasin (transition autorisée T007).
    const tr3 = await updateMissionState(m3.id, authA.tenant.id, "failed", {
      error: { code: "denied", message: "Écriture à risque refusée par décision humaine." },
    });
    if (!tr3.ok) bad(`transition awaiting_approval → failed (denied) refusée : ${tr3.reason}`);
    else ok("deny : mission `failed` motif `denied` en base (CAS, pas de relance)");
    if (fs.existsSync(path.join(atelier, sub3)) || !outsideRepo(sub3)) bad("le pas refusé a produit un effet");
    else ok("0 octet après refus — le pas refusé n'a jamais été exécuté");

    // ── SCÈNE 4 — pauses SÉQUENTIELLES (sémantique par pas) ────────────────────────────
    console.log("\n[4] deux pas high distincts → pause, approve+resume → SECONDE pause → succeeded");
    const sub4a = `garde-a-${suffix}.md`;
    const sub4b = `garde-b-${suffix}.md`;
    const def4: MissionDef = {
      id: crypto.randomUUID(), goal: "045 preuve 4", projectId: project.id,
      steps: [writeFileStep("s1", sub4a, "A"), writeFileStep("s2", sub4b, "B", ["s1"])],
    };
    let m4 = await executeOrchestratedMission(authA, newCorr(), def4);
    let rows4 = await approvals.listForMission(authA.tenant.id, m4.id);
    if (m4.state !== "awaiting_approval" || rows4.filter((r) => r.status === "pending").length !== 1)
      bad(`première pause attendue sur s1 seul : ${m4.state} / ${JSON.stringify(rows4.map((r) => [r.stepId, r.status]))}`);
    else ok("première pause sur s1 seul — s2 pas encore demandé");
    const p4a = rows4.find((r) => r.status === "pending")!;
    await approvals.decide({ id: p4a.id, tenantId: authA.tenant.id, decision: "approve", decidedBy: pA.id, now: new Date() });
    m4 = await resumeOrchestratedMission(m4.id, authA);
    rows4 = await approvals.listForMission(authA.tenant.id, m4.id);
    const pendings4 = rows4.filter((r) => r.status === "pending");
    if (m4.state === "awaiting_approval" && pendings4.length === 1 && pendings4[0].stepId === "s2")
      ok("seconde pause pour le SECOND pas — l'approbation de s1 ne franchit jamais s2");
    else bad(`attendu re-pause sur s2, reçu ${m4.state} / ${JSON.stringify(pendings4.map((r) => r.stepId))}`);
    if (fs.existsSync(path.join(atelier, sub4a))) ok("effet de s1 approuvé présent (première pause franchie)");
    else bad("s1 approuvé+repris sans que son effet soit écrit (reprise cassée)");
    if (fs.existsSync(path.join(atelier, sub4b))) bad("s2 a écrit sans approbation");
    const p4b = pendings4[0];
    await approvals.decide({ id: p4b.id, tenantId: authA.tenant.id, decision: "approve", decidedBy: pA.id, now: new Date() });
    m4 = await resumeOrchestratedMission(m4.id, authA);
    if (m4.state === "succeeded" && fs.existsSync(path.join(atelier, sub4b))) ok("approve+resume du second pas → succeeded, deux effets dans l'atelier");
    else bad(`attendu succeeded + fichier b, reçu ${m4.state}`);

    // ── SCÈNE 5 — cross-tenant 404, réconciliation conservatrice ───────────────────────
    console.log("\n[5] cross-tenant → not_found ; réconciliation → attente intacte");
    try {
      await getOrchestratedMission(m1Id, authB.tenant.id);
      bad("B lit la mission de A (fuite d'isolation, C7 inacceptable)");
    } catch (e) {
      if (e instanceof KernelError && e.code === "not_found") ok("lecture B → 404 not_found (anti-énumération)");
      else bad(`code attendu not_found, reçu ${String(e)}`);
    }
    const seenByB = await approvals.getForTenant(rows1[0].id, authB.tenant.id);
    if (seenByB === null) ok("B ne voit pas la demande de A (null, existence non révélée)");
    else bad("B voit la demande de A (fuite inter-tenant)");
    // Mission en attente + réconciliation : l'attente SURVIT (C6, principe II).
    const sub5 = `attente-reconciliee-${suffix}.md`;
    const def5: MissionDef = {
      id: crypto.randomUUID(), goal: "045 preuve 5", projectId: project.id,
      steps: [writeFileStep("s1", sub5, "ATTENTE")],
    };
    const m5 = await executeOrchestratedMission(authA, newCorr(), def5);
    await reconcileStaleMissions();
    const after5 = await getOrchestratedMission(m5.id, authA.tenant.id);
    if (after5.state === "awaiting_approval") ok("réconciliation jouée → mission toujours awaiting_approval (jamais touchée)");
    else bad(`réconciliation a muté l'attente : ${after5.state}`);
    if (fs.existsSync(path.join(atelier, sub5))) bad("la réconciliation a exécuté le pas en attente (automatisme)");
    else ok("aucun effet après réconciliation — rien ne se relance seul");
  } finally {
    // ── NETTOYAGE : atelier éphémère + tenants (cascade missions/approbations/journal/projet)
    try {
      fs.rmSync(atelier, { recursive: true, force: true });
      await db.delete(kernelTenants).where(eq(kernelTenants.id, tA.id));
      await db.delete(kernelTenants).where(eq(kernelTenants.id, tB.id));
      const residMissions = await db
        .select({ id: orchestratedMissions.id })
        .from(orchestratedMissions)
        .where(inArray(orchestratedMissions.tenantId, [tA.id, tB.id]));
      const residApprovals = await db
        .select({ id: kernelOrchestratedMissionApprovals.id })
        .from(kernelOrchestratedMissionApprovals)
        .where(inArray(kernelOrchestratedMissionApprovals.tenantId, [tA.id, tB.id]));
      const resid = residMissions.length + residApprovals.length;
      if (resid === 0) ok(`résidu compté : 0 mission, 0 approbation (${residMissions.length}+${residApprovals.length})`);
      else bad(`résidu non nul après cascade : ${resid}`);
      console.log("\n· cleanup : atelier supprimé + tenants éphémères supprimés (cascade).");
    } catch (e) {
      console.error("· cleanup partiel :", e instanceof Error ? e.message : String(e));
    }
  }

  console.log(`\n${failed === 0 ? "✅" : "❌"} PREUVE LIVE 045 (orchestré par pas) — ${passed} PASS / ${failed} FAIL`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("✗ échec inattendu :", err instanceof Error ? err.stack || err.message : String(err));
  process.exit(1);
});
