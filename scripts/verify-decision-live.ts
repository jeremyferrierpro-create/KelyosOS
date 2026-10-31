/**
 * Feature 010 (#02) — PREUVE D'INTÉGRATION RÉELLE Neon (T050–T051).
 *
 * Exerce l'EXPLICATION DE DÉCISION contre la base Neon de dev/test (aucun mock) et la
 * RECOUPE avec l'`outcome` RÉELLEMENT OBSERVÉ de `executeMission` (fidélité SC-002) :
 *  1) `system.info` exécuté POUR DE VRAI → `completed` ; expliquer = **`allowed`**, facteurs
 *     dans l'ordre canonique, empreinte **déterministe** (re-calcul identique) ;
 *  2) `file.write` (high) réellement bloqué (`awaiting_approval` + `pending` en base) →
 *     expliquer = **`blocked_awaiting_approval`** (facteur `approval` = échec) ; après
 *     `approve` → expliquer = **`allowed`** ; reprise MANUELLE → `completed` — **recoupement**
 *     de l'issue expliquée avec l'outcome observé (blocked↔awaiting, allowed↔completed) ;
 *  3) principal SANS le scope requis → expliquer = **`denied`** + `scopesMissing` ; et
 *     `executeMission` lève réellement (recoupement denied↔throw pré-dispatch) ;
 *  4) ISOLATION : expliquer la mission de A avec le contexte B → facteur `approval` **neutre**
 *     (AUCUNE lecture inter-tenant, aucune existence/approbation d'autrui révélée) ;
 *  5) ASSAINISSEMENT : aucune `args`, empreinte d'arguments ni identifiant interne ne transite.
 *
 * Utilisation : node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-decision-live.ts
 * (DATABASE_URL via .env.local ; jamais lu par l'agent). Nettoie fichiers + tenants éphémères.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured, kernelTenants, kernelPrincipals } from "../src/lib/db";
import { postgresMissionStore } from "../src/lib/kernel/missionstore";
import { postgresApprovalStore } from "../src/lib/kernel/approvalstore";
import { createMission } from "../src/lib/kernel/operator";
import { executeMission } from "../src/lib/kernel/execution";
import { buildDefaultRegistry } from "../src/lib/kernel/tools";
import { explainToolDecision } from "../src/lib/kernel/decision-service";
import { SCOPE, type AuthContext, type Principal, type Tenant, type Session } from "../src/lib/kernel/types";
import type { DecisionTrace } from "../src/lib/kernel/decision";

const FULL_SCOPES = [SCOPE.runtimeRead, SCOPE.identityRead, SCOPE.missionRead, SCOPE.missionWrite, SCOPE.toolExecute];
const READ_ONLY_SCOPES = [SCOPE.runtimeRead]; // pas de tool:execute → déni de scope
const PROOF_DIR = ".kelyos-decision-proof";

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
async function ensurePrincipal(db: ReturnType<typeof getDb>, tenantId: string, scopes: string[] = FULL_SCOPES) {
  const [row] = await db
    .insert(kernelPrincipals)
    .values({ tenantId, label: "decision-proof", kind: "human", scopes })
    .returning();
  return row;
}
function authFor(
  t: Awaited<ReturnType<typeof ensureTenant>>,
  p: Awaited<ReturnType<typeof ensurePrincipal>>,
): AuthContext {
  const tenant: Tenant = { id: t.id, slug: t.slug, name: t.name, isDemo: t.isDemo, createdAt: t.createdAt.toISOString() };
  const principal: Principal = { id: p.id, tenantId: p.tenantId, label: p.label, kind: "human", scopes: p.scopes };
  const session: Session = { id: p.id, principalId: p.id, tenantId: p.tenantId, tokenHash: "n/a", createdAt: t.createdAt.toISOString(), expiresAt: null, revokedAt: null };
  return { tenant, principal, session };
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

  const suffix = crypto.randomUUID().slice(0, 8);
  const tA = await ensureTenant(db, `decision-proof-A-${suffix}`);
  const tB = await ensureTenant(db, `decision-proof-B-${suffix}`);
  const pA = await ensurePrincipal(db, tA.id);
  const pB = await ensurePrincipal(db, tB.id);
  const pC = await ensurePrincipal(db, tA.id, READ_ONLY_SCOPES); // même tenant, scope restreint
  const authA = authFor(tA, pA);
  const authB = authFor(tB, pB);
  const authC = authFor(tA, pC);
  const subWrite = `${PROOF_DIR}/decision-write.txt`;

  try {
    // ── PREUVE 1 : allowed + déterminisme, recoupé avec l'exécution réelle ─────────
    console.log("\n[1] system.info exécuté POUR DE VRAI → expliquer `allowed` (déterministe)");
    const m1 = await createMission(store, authA, newCorr(), { request: "decision low-risk" });
    const r1 = await executeMission({ store, registry, auth: authA, correlationId: newCorr(), missionId: m1.id, input: { tool: "system.info", args: {} }, root, approvals });
    if (r1.outcome !== "completed") bad(`exécution attendue completed, reçu ${r1.outcome}`);
    else ok("mission réellement `completed` en base");

    const d1 = await explainToolDecision({ registry, auth: authA, tool: "system.info", correlationId: newCorr(), missionId: m1.id });
    if (d1.outcome !== "allowed") bad(`explication attendue allowed, reçu ${d1.outcome}`);
    else ok("expliquer = `allowed` (fidèle à completed)");
    const codes = d1.factors.map((f) => f.code).join(",");
    if (codes !== "engine_resolution,scope,risk_tier,approval") bad(`ordre canonique attendu, reçu ${codes}`);
    else ok("4 facteurs dans l'ordre canonique");
    if (d1.factors.find((f) => f.code === "engine_resolution")?.status !== "pass") bad("engine_resolution attendu pass");
    else ok("engine_resolution = pass (moteur résoluble)");
    const d1b = await explainToolDecision({ registry, auth: authA, tool: "system.info", correlationId: d1.correlationId, missionId: m1.id });
    if (d1b.traceHash !== d1.traceHash) bad("empreinte non déterministe entre deux explications");
    else ok("empreinte déterministe (re-calcul identique)");

    // ── PREUVE 2 : blocked → approve → allowed, recoupé avec l'exécution réelle ────
    console.log("\n[2] file.write bloqué → expliquer `blocked` ; approve → expliquer `allowed` ; reprise → completed");
    const m2 = await createMission(store, authA, newCorr(), { request: "écrire (decision)" });
    const args2 = { subpath: subWrite, content: "KELYOS-DECISION-PROOF", createOnly: true };
    const blocked = await executeMission({ store, registry, auth: authA, correlationId: newCorr(), missionId: m2.id, input: { tool: "file.write", args: args2 }, root, approvals });
    if (blocked.outcome !== "awaiting_approval") bad(`attendu awaiting_approval, reçu ${blocked.outcome}`);
    else ok("high-risk réellement bloqué (awaiting_approval)");

    const dBlocked = await explainToolDecision({ registry, auth: authA, tool: "file.write", correlationId: newCorr(), missionId: m2.id, args: args2, approvals });
    if (dBlocked.outcome !== "blocked_awaiting_approval") bad(`explication attendue blocked_awaiting_approval, reçu ${dBlocked.outcome}`);
    else ok("expliquer = `blocked_awaiting_approval` (fidèle à awaiting_approval)");
    if (dBlocked.factors.find((f) => f.code === "approval")?.status !== "fail") bad("facteur approval attendu fail (pending)");
    else ok("facteur `approval` = fail (demande pending en base)");

    const pend = await approvals.listForMission(authA.tenant.id, m2.id);
    if (pend.length !== 1) bad(`attendu 1 demande pending, reçu ${pend.length}`);
    else ok("1 demande `pending` réellement persistée");
    await approvals.decide({ id: pend[0].id, tenantId: authA.tenant.id, decision: "approve", decidedBy: pA.id, now: new Date() });

    const dAllowed = await explainToolDecision({ registry, auth: authA, tool: "file.write", correlationId: newCorr(), missionId: m2.id, args: args2, approvals });
    if (dAllowed.outcome !== "allowed") bad(`après approbation attendu allowed, reçu ${dAllowed.outcome}`);
    else ok("après `approve`, expliquer = `allowed`");
    if (dAllowed.factors.find((f) => f.code === "approval")?.status !== "pass") bad("facteur approval attendu pass (approuvé)");
    else ok("facteur `approval` = pass (empreinte approuvée)");

    const resumed = await executeMission({ store, registry, auth: authA, correlationId: newCorr(), missionId: m2.id, input: { tool: "file.write", args: args2 }, root, approvals });
    if (resumed.outcome !== "completed") bad(`reprise attendue completed, reçu ${resumed.outcome}`);
    else ok("recoupement fidélité : allowed ↔ reprise réellement completed");

    // ── PREUVE 3 : déni de scope, recoupé avec le throw réel ──────────────────────
    console.log("\n[3] principal sans tool:execute → expliquer `denied` + scopesMissing ; exécution lève");
    const dDenied = await explainToolDecision({ registry, auth: authC, tool: "file.write", correlationId: newCorr(), args: args2, approvals });
    if (dDenied.outcome !== "denied") bad(`attendu denied pour scope manquant, reçu ${dDenied.outcome}`);
    else ok("expliquer = `denied` (scope manquant)");
    const missing = dDenied.factors.flatMap((f) => f.detail?.scopesMissing ?? []);
    if (missing.length === 0) bad("scopesMissing attendu non vide");
    else ok(`scopes manquants exposés : ${missing.join(", ")}`);
    let threw = false;
    try {
      const m3 = await createMission(store, authA, newCorr(), { request: "write denied" });
      await executeMission({ store, registry, auth: authC, correlationId: newCorr(), missionId: m3.id, input: { tool: "file.write", args: args2 }, root, approvals });
    } catch {
      threw = true;
    }
    if (!threw) bad("executeMission aurait dû lever (pré-dispatch) pour un scope manquant");
    else ok("recoupement fidélité : denied ↔ throw pré-dispatch");

    // ── PREUVE 4 : isolation — B n'hérite d'AUCUNE approbation d'A ────────────────
    console.log("\n[4] isolation : expliquer la mission de A avec le contexte B → approval neutre");
    const dIso = await explainToolDecision({ registry, auth: authB, tool: "file.write", correlationId: newCorr(), missionId: m2.id, args: args2, approvals });
    if (dIso.outcome === "allowed") bad("FUITE : B voit la mission A comme `allowed` (lecture inter-tenant)");
    else ok(`B → ${dIso.outcome} (aucune approbation d'autrui révélée)`);
    if (dIso.factors.find((f) => f.code === "approval")?.status === "pass") bad("FUITE : facteur approval=pass pour B (approbation d'A lue)");
    else ok("facteur `approval` de B non validé (isolation tenant respectée)");

    // ── PREUVE 5 : assainissement ─────────────────────────────────────────────────
    console.log("\n[5] assainissement : aucune args/empreinte/identifiant interne");
    const json = JSON.stringify(dAllowed as DecisionTrace);
    if (json.includes("argsHash") || json.includes("requestedBy") || json.includes("decidedBy") || json.includes("tokenHash") || json.includes("KELYOS-DECISION-PROOF")) {
      bad("FUITE : la trace expose args_hash/identifiants/contenu d'arguments");
    } else ok("trace assainie (ni empreinte d'args, ni identifiants, ni contenu)");
  } finally {
    try {
      fs.rmSync(path.resolve(root, PROOF_DIR), { recursive: true, force: true });
      await db.delete(kernelTenants).where(eq(kernelTenants.id, tA.id));
      await db.delete(kernelTenants).where(eq(kernelTenants.id, tB.id));
      console.log("\n· cleanup : fichiers de preuve + tenants éphémères supprimés (cascade).");
    } catch (e) {
      console.error("· cleanup partiel :", e instanceof Error ? e.message : String(e));
    }
  }

  console.log(`\n${failed === 0 ? "✅" : "❌"} PREUVE LIVE #02 — ${passed} PASS / ${failed} FAIL`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("✗ échec inattendu :", err instanceof Error ? err.stack || err.message : String(err));
  process.exit(1);
});
