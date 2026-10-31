/**
 * Feature 009 (#24) — PREUVE D'INTÉGRATION RÉELLE Neon (T050–T051).
 *
 * Exerce la RECONSTRUCTION D'AUDIT réelle contre la base Neon de dev/test (aucun mock) :
 *  1) mission low-risk (`system.info`) exécutée POUR DE VRAI → `created → started →
 *     completed` RÉELLEMENT en base ; relue via `buildAuditTrail` → **`consistent=true`**,
 *     3 lignes ORDONNÉES, ancre SHA-256 64 hex, terminal = `completed` ;
 *  2) DÉTERMINISME : relecture → MÊME empreinte d'attestation (réordonner ne change rien,
 *     la base renvoie `desc(at)` et `reconstructAudit` trie chronologiquement) ;
 *  3) ISOLATION : relire la mission de A avec le contexte de B → **`not_found`** (aucune
 *     existence révélée) ;
 *  4) enrichissement #09 ADDITIF : `file.write` bloqué → `approval_required` en base ;
 *     `approve` + reprise MANUELLE → `started`/`completed` ; trace = chaîne cohérente
 *     incluant la transition `queued → awaiting_approval` + section `approvals` ASSAINIE
 *     (ni `args_hash`, ni identifiants internes, ni `result` d'outil).
 *
 * Utilisation : node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-audit-live.ts
 * (DATABASE_URL via .env.local ; jamais lu par l'agent). Nettoie fichiers + tenants éphémères.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { eq } from "drizzle-orm";
import {
  getDb,
  isDatabaseConfigured,
  kernelTenants,
  kernelPrincipals,
} from "../src/lib/db";
import { postgresMissionStore } from "../src/lib/kernel/missionstore";
import { postgresApprovalStore } from "../src/lib/kernel/approvalstore";
import { createMission } from "../src/lib/kernel/operator";
import { executeMission } from "../src/lib/kernel/execution";
import { buildDefaultRegistry } from "../src/lib/kernel/tools";
import { buildAuditTrail } from "../src/lib/kernel/audit-service";
import { SCOPE, type AuthContext, type Principal, type Tenant, type Session } from "../src/lib/kernel/types";

const SCOPES = [SCOPE.runtimeRead, SCOPE.identityRead, SCOPE.missionRead, SCOPE.missionWrite, SCOPE.toolExecute];
const PROOF_DIR = ".kelyos-audit-proof";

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
    .values({ tenantId, label: "audit-proof", kind: "human", scopes: SCOPES })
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
  const tA = await ensureTenant(db, `audit-proof-A-${suffix}`);
  const tB = await ensureTenant(db, `audit-proof-B-${suffix}`);
  const pA = await ensurePrincipal(db, tA.id);
  const pB = await ensurePrincipal(db, tB.id);
  const authA = authFor(tA, pA);
  const authB = authFor(tB, pB);
  const subWrite = `${PROOF_DIR}/audit-write.txt`;

  try {
    // ── PREUVE 1 : mission low-risk réellement exécutée → chaîne cohérente ────────
    console.log("\n[1] system.info exécuté POUR DE VRAI → reconstruction `consistent=true`");
    const m1 = await createMission(store, authA, newCorr(), { request: "audit low-risk" });
    const r1 = await executeMission({ store, registry, auth: authA, correlationId: newCorr(), missionId: m1.id, input: { tool: "system.info", args: {} }, root });
    if (r1.outcome !== "completed") bad(`exécution attendue completed, reçu ${r1.outcome}`);
    else ok("mission réellement `completed` en base");

    const trail1 = await buildAuditTrail(store, approvals, authA, m1.id);
    if (!trail1.verdict.consistent) bad(`verdict attendu cohérent, issues = ${JSON.stringify(trail1.verdict.issues)}`);
    else ok("verdict `consistent=true` (aucune anomalie)");
    if (trail1.entries.length !== 3) bad(`attendu 3 lignes (created/started/completed), reçu ${trail1.entries.length}`);
    else ok("3 lignes reconstruites");
    const types = trail1.entries.map((e) => e.type).join(",");
    if (types !== "created,started,completed") bad(`ordre attendu created→started→completed, reçu ${types}`);
    else ok("chaîne ORDONNÉE chronologiquement");
    const continuityOk =
      trail1.entries[0].fromState === null &&
      trail1.entries[0].toState === "queued" &&
      trail1.entries[1].fromState === "queued" &&
      trail1.entries[1].toState === "running" &&
      trail1.entries[2].fromState === "running" &&
      trail1.entries[2].toState === "completed";
    if (!continuityOk) bad("continuité d'état incorrecte entre lignes");
    else ok("continuité d'état vérifiée ligne à ligne");
    if (!/^[0-9a-f]{64}$/.test(trail1.attestationHash)) bad(`empreinte SHA-256 invalide : ${trail1.attestationHash}`);
    else ok("ancre d'attestation = SHA-256 hex 64");
    if (trail1.terminal.state !== "completed") bad(`terminal attendu completed, reçu ${trail1.terminal.state}`);
    else ok("terminal résumé = completed");
    // Assainissement : jamais de `result` d'outil ni d'empreinte dans la trace
    const json1 = JSON.stringify(trail1);
    if (json1.includes("argsHash") || json1.includes("args_hash") || json1.includes("freeMemoryMb")) bad("FUITE : trace contient un champ sensible (args/result)");
    else ok("trace assainie (ni args_hash, ni `result` d'outil)");

    // ── PREUVE 2 : déterminisme de l'empreinte ───────────────────────────────────
    console.log("\n[2] déterminisme : relecture → même empreinte");
    const trail1b = await buildAuditTrail(store, approvals, authA, m1.id);
    if (trail1b.attestationHash !== trail1.attestationHash) bad("empreinte non déterministe entre deux relectures");
    else ok("empreinte identique à la relecture (déterministe)");

    // ── PREUVE 3 : isolation tenant ──────────────────────────────────────────────
    console.log("\n[3] isolation tenant stricte (B ne peut relire la trace de A)");
    try {
      await buildAuditTrail(store, approvals, authB, m1.id);
      bad("B a relu la trace de A (fuite inter-tenant inacceptable)");
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "not_found") ok("trace d'autrui → `not_found` (existence non révélée)");
      else bad(`code attendu not_found, reçu ${code}`);
    }

    // ── PREUVE 4 : enrichissement #09 additif + chaîne cohérente ─────────────────
    console.log("\n[4] file.write bloqué → approve → reprise → trace incluant l'attente");
    const m4 = await createMission(store, authA, newCorr(), { request: "écrire (audit)" });
    const args4 = { subpath: subWrite, content: "KELYOS-AUDIT-PROOF", createOnly: true };
    const blocked = await executeMission({ store, registry, auth: authA, correlationId: newCorr(), missionId: m4.id, input: { tool: "file.write", args: args4 }, root, approvals });
    if (blocked.outcome !== "awaiting_approval") bad(`attendu awaiting_approval, reçu ${blocked.outcome}`);
    else ok("high-risk réellement bloqué (awaiting_approval)");

    const pend = await approvals.listForMission(authA.tenant.id, m4.id);
    await approvals.decide({ id: pend[0].id, tenantId: authA.tenant.id, decision: "approve", decidedBy: pA.id, now: new Date() });
    const resumed = await executeMission({ store, registry, auth: authA, correlationId: newCorr(), missionId: m4.id, input: { tool: "file.write", args: args4 }, root, approvals });
    if (resumed.outcome !== "completed") bad(`reprise attendue completed, reçu ${resumed.outcome}`);
    else ok("reprise manuelle → completed");

    const trail4 = await buildAuditTrail(store, approvals, authA, m4.id);
    if (!trail4.verdict.consistent) bad(`trace #09 attendue cohérente, issues = ${JSON.stringify(trail4.verdict.issues)}`);
    else ok("trace #09 `consistent=true`");
    const types4 = trail4.entries.map((e) => e.type).join(",");
    if (types4 !== "created,approval_required,started,completed") bad(`ordre #09 attendu created,approval_required,started,completed, reçu ${types4}`);
    else ok("transition `queued → awaiting_approval` réellement dans la chaîne");
    if (trail4.approvals.length !== 1 || trail4.approvals[0].status !== "approved" || trail4.approvals[0].tool !== "file.write")
      bad(`section approvals #09 inattendue : ${JSON.stringify(trail4.approvals)}`);
    else ok("section #09 additif : 1 décision `approved` (vue assainie)");
    const json4 = JSON.stringify(trail4);
    if (json4.includes("argsHash") || json4.includes("args_hash") || json4.includes("requestedBy") || json4.includes("decidedBy")) bad("FUITE : trace #09 expose args_hash/identifiants internes");
    else ok("section #09 assainie (ni args_hash, ni requestedBy/decidedBy)");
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

  console.log(`\n${failed === 0 ? "✅" : "❌"} PREUVE LIVE #24 — ${passed} PASS / ${failed} FAIL`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("✗ échec inattendu :", err instanceof Error ? err.stack || err.message : String(err));
  process.exit(1);
});
