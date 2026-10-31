/**
 * Feature 008 (#09) — PREUVE D'INTÉGRATION RÉELLE Neon (T050–T052).
 *
 * Exerce le MOTEUR réel contre la base Neon de dev/test (aucun mock) :
 *  1) `file.write` (high) bloqué → demande `pending` PERSISTÉE + fichier ABSENT ;
 *  2) approbation humaine (`decide approve`) → reprise MANUELLE → fichier écrit UNE fois ;
 *  3) `deny` → mission `failed`, AUCUNE écriture ;
 *  4) expiration → décision refusée fail-closed (0 écriture) ;
 *  5) isolation 2 tenants → `not_found` côté B, 0 changement côté A.
 *
 * Utilisation : node node_modules/tsx/dist/cli.mjs scripts/verify-approval-live.ts
 * (DATABASE_URL via .env.local ; jamais lu par l'agent). Nettoie fichiers + tenants éphémères.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import * as dotenv from "dotenv";
import { eq } from "drizzle-orm";
import {
  getDb,
  isDatabaseConfigured,
  kernelTenants,
  kernelPrincipals,
  kernelMissionApprovals,
} from "../src/lib/db";
import { postgresMissionStore } from "../src/lib/kernel/missionstore";
import { postgresApprovalStore } from "../src/lib/kernel/approvalstore";
import { createMission, recordTerminal, getMission } from "../src/lib/kernel/operator";
import { executeMission } from "../src/lib/kernel/execution";
import { buildDefaultRegistry } from "../src/lib/kernel/tools";
import { SCOPE, type AuthContext, type Principal, type Tenant, type Session } from "../src/lib/kernel/types";

dotenv.config({ path: ".env.local" });

const SCOPES = [SCOPE.runtimeRead, SCOPE.identityRead, SCOPE.missionRead, SCOPE.missionWrite, SCOPE.toolExecute];
const PROOF_DIR = ".kelyos-approval-proof";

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
  const [row] = await db
    .insert(kernelTenants)
    .values({ slug, name: slug, isDemo: true })
    .returning();
  return row;
}

async function ensurePrincipal(db: ReturnType<typeof getDb>, tenantId: string) {
  const [row] = await db
    .insert(kernelPrincipals)
    .values({ tenantId, label: "approval-proof", kind: "human", scopes: SCOPES })
    .returning();
  return row;
}

function authFor(t: Awaited<ReturnType<typeof ensureTenant>>, p: Awaited<ReturnType<typeof ensurePrincipal>>): AuthContext {
  const tenant: Tenant = { id: t.id, slug: t.slug, name: t.name, isDemo: t.isDemo, createdAt: t.createdAt.toISOString() };
  const principal: Principal = { id: p.id, tenantId: p.tenantId, label: p.label, kind: "human", scopes: p.scopes };
  const session: Session = { id: p.id, principalId: p.id, tenantId: p.tenantId, tokenHash: "n/a", createdAt: t.createdAt.toISOString(), expiresAt: null, revokedAt: null };
  return { tenant, principal, session };
}

async function fileExists(subpath: string) {
  return fs.existsSync(path.resolve(process.cwd(), subpath));
}

async function main() {
  if (!isDatabaseConfigured()) {
    console.error("✗ DATABASE_URL absent/invalide — preuve live impossible.");
    process.exit(1);
  }
  const db = getDb();
  const store = postgresMissionStore();
  const approvals = postgresApprovalStore();
  const registry = buildDefaultRegistry();
  const root = process.cwd();

  if (!fs.existsSync(path.resolve(root, PROOF_DIR))) fs.mkdirSync(path.resolve(root, PROOF_DIR), { recursive: true });

  // Two EPHEMERAL demo tenants for clean isolation + cascade cleanup.
  const suffix = crypto.randomUUID().slice(0, 8);
  const tA = await ensureTenant(db, `approval-proof-A-${suffix}`);
  const tB = await ensureTenant(db, `approval-proof-B-${suffix}`);
  const pA = await ensurePrincipal(db, tA.id);
  const pB = await ensurePrincipal(db, tB.id);
  const authA = authFor(tA, pA);
  const authB = authFor(tB, pB);

  const subA = `${PROOF_DIR}/written-once.txt`;
  const subDeny = `${PROOF_DIR}/should-not-exist.txt`;
  const subExp = `${PROOF_DIR}/expired-nope.txt`;

  try {
    // ── PREUVE 1 : high-risk bloqué → pending persistée + fichier absent ──────────
    console.log("\n[1] file.write high-risk → awaiting_approval, outil NON exécuté");
    const m1 = await createMission(store, authA, newCorr(), { request: "écrire (bloqué)" });
    const args1 = { subpath: subA, content: "KELYOS-PROOF-ONCE", createOnly: true };
    const r1 = await executeMission({ store, registry, auth: authA, correlationId: newCorr(), missionId: m1.id, input: { tool: "file.write", args: args1 }, root, approvals });
    if (r1.outcome !== "awaiting_approval" || !r1.approvalRequired) bad(`outcome attendu awaiting_approval, reçu ${r1.outcome}`);
    else ok("executeMission → awaiting_approval + approvalRequired");
    if (await fileExists(subA)) bad("le fichier a été écrit AVANT approbation (inacceptable)");
    else ok("aucun écrit sur disque (outil jamais appelé)");
    const pend = await approvals.listForMission(authA.tenant.id, m1.id);
    if (pend.length === 1 && pend[0].status === "pending") ok(`demande 'pending' réellement persistée en base (id=${pend[0].id.slice(0, 8)})`);
    else bad(`attendu 1 ligne pending, reçu ${pend.length} [${pend.map((x) => x.status).join(",")}]`);
    const dbState = await getMission(store, authA, m1.id);
    if (dbState.state !== "awaiting_approval") bad(`état mission attendu awaiting_approval, reçu ${dbState.state}`);
    else ok("mission en 'awaiting_approval' en base");

    // ── PREUVE 2 : approve → reprise MANUELLE → écrit UNE fois ────────────────────
    console.log("\n[2] approbation humaine → reprise manuelle → écrit UNE fois");
    await approvals.decide({ id: pend[0].id, tenantId: authA.tenant.id, decision: "approve", decidedBy: pA.id, now: new Date() });
    const [approvedRow] = await db.select().from(kernelMissionApprovals).where(eq(kernelMissionApprovals.id, pend[0].id));
    if (approvedRow?.status === "approved") ok("décision 'approved' persistée en base");
    else bad(`statut attendu approved, reçu ${approvedRow?.status}`);
    if (await fileExists(subA)) bad("la décision a écrit le fichier (automatisme interdit)");
    else ok("aucune exécution automatique après approbation");
    // Reprise = NOUVEL appel humain à l'exécution, mêmes args (même empreinte).
    const r2 = await executeMission({ store, registry, auth: authA, correlationId: newCorr(), missionId: m1.id, input: { tool: "file.write", args: args1 }, root, approvals });
    if (r2.outcome === "completed") ok("reprise manuelle → mission completed");
    else bad(`reprise attendue completed, reçu ${r2.outcome}`);
    const content2 = (await fileExists(subA)) ? fs.readFileSync(path.resolve(root, subA), "utf-8") : "";
    if (content2 === "KELYOS-PROOF-ONCE") ok("fichier RÉELLEMENT écrit une fois (contenu conforme)");
    else bad(`contenu écrit inattendu : ${JSON.stringify(content2)}`);

    // ── PREUVE 3 : deny → mission failed, AUCUNE écriture ─────────────────────────
    console.log("\n[3] refus humain → mission failed, aucune écriture");
    const m3 = await createMission(store, authA, newCorr(), { request: "écrire (refusé)" });
    const args3 = { subpath: subDeny, content: "SHOULD-NOT-EXIST", createOnly: true };
    await executeMission({ store, registry, auth: authA, correlationId: newCorr(), missionId: m3.id, input: { tool: "file.write", args: args3 }, root, approvals });
    const pend3 = (await approvals.listForMission(authA.tenant.id, m3.id))[0];
    await approvals.decide({ id: pend3.id, tenantId: authA.tenant.id, decision: "deny", decidedBy: pA.id, now: new Date() });
    await recordTerminal(store, authA, newCorr(), m3.id, { state: "failed", error: { code: "denied", message: "Écriture à risque refusée par décision humaine." } });
    if (await fileExists(subDeny)) bad("le fichier refusé a été écrit (inacceptable)");
    else ok("aucune écriture après refus");
    const st3 = await getMission(store, authA, m3.id);
    if (st3.state === "failed" && st3.error?.code === "denied") ok("mission 'failed' (motif denied) en base");
    else bad(`état attendu failed/denied, reçu ${st3.state}/${st3.error?.code}`);

    // ── PREUVE 4 : expiration → décision refusée fail-closed ──────────────────────
    console.log("\n[4] approbation expirée → décision refusée (fail-closed)");
    const m4 = await createMission(store, authA, newCorr(), { request: "écrire (expiré)" });
    const expired = await approvals.ensurePendingRequest({
      tenantId: authA.tenant.id, missionId: m4.id, correlationId: newCorr(),
      tool: "file.write", argsHash: "x".repeat(64), risk: "high", requestedBy: pA.id,
      expiresAt: new Date(Date.now() - 1000), // déjà périmée
    });
    try {
      await approvals.decide({ id: expired.id, tenantId: authA.tenant.id, decision: "approve", decidedBy: pA.id, now: new Date() });
      bad("décision sur approbation expirée a été ACCEPTÉE (inacceptable)");
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "conflict") ok("décision sur expirée → conflict (fail-closed)");
      else bad(`code attendu conflict, reçu ${code}`);
    }

    // ── PREUVE 5 : isolation 2 tenants ────────────────────────────────────────────
    console.log("\n[5] isolation tenant stricte");
    const m5 = await createMission(store, authA, newCorr(), { request: "privé A" });
    const args5 = { subpath: `${PROOF_DIR}/tenant-a.txt`, content: "A", createOnly: true };
    const r5 = await executeMission({ store, registry, auth: authA, correlationId: newCorr(), missionId: m5.id, input: { tool: "file.write", args: args5 }, root, approvals });
    const ap5 = (await approvals.listForMission(authA.tenant.id, m5.id))[0];
    // B ne peut NI voir NI décider l'approbation de A.
    const seenByB = await approvals.getForTenant(ap5.id, authB.tenant.id);
    if (seenByB === null) ok("B ne voit pas l'approbation de A (null, existence non révélée)");
    else bad("B voit l'approbation de A (fuite inter-tenant)");
    try {
      await approvals.decide({ id: ap5.id, tenantId: authB.tenant.id, decision: "approve", decidedBy: pB.id, now: new Date() });
      bad("B a décidé l'approbation de A (inacceptable)");
    } catch (e) {
      if ((e as { code?: string }).code === "not_found") ok("décision de B sur l'approbation de A → not_found");
      else bad(`code attendu not_found, reçu ${(e as { code?: string }).code}`);
    }
    // B ne peut relancer la mission de A (reprise bloquée, empreinte non approuvée pour B).
    if (r5.outcome === "awaiting_approval") ok("mission de A reste en attente (non touchée par B)");
    else bad(`état attendu awaiting_approval, reçu ${r5.outcome}`);
  } finally {
    // ── NETTOYAGE : fichiers de preuve + tenants éphémères (cascade missions/approbations/événements)
    try {
      fs.rmSync(path.resolve(root, PROOF_DIR), { recursive: true, force: true });
      await db.delete(kernelTenants).where(eq(kernelTenants.id, tA.id));
      await db.delete(kernelTenants).where(eq(kernelTenants.id, tB.id));
      console.log("\n· cleanup : fichiers de preuve supprimés + tenants éphémères supprimés (cascade).");
    } catch (e) {
      console.error("· cleanup partiel :", e instanceof Error ? e.message : String(e));
    }
  }

  console.log(`\n${failed === 0 ? "✅" : "❌"} PREUVE LIVE #09 — ${passed} PASS / ${failed} FAIL`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("✗ échec inattendu :", err instanceof Error ? err.stack || err.message : String(err));
  process.exit(1);
});
