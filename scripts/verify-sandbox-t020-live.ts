/**
 * 039 · T020 — preuve LIVE du CONFINEMENT du CHEMIN DIRECT (C-118 / D-FK-12).
 *
 * Le défaut fermé ici : les 2 routes `api/cockpit/missions/[id]/execute` et
 * `api/runtime/missions/[id]/execute` passaient `root: process.cwd()` (le dépôt Kelyos
 * lui-même) au moteur Phase 3 (`executeMission`), qui le transmet aux outils — dont
 * `file.write`. Une écriture approuvée pouvait donc atteindre le dépôt. `kernel_missions`
 * n'avait AUCUNE ancre projet. T020 branche ces deux sites, comme T007 l'a fait pour
 * l'orchestré, sur `resolveRootForMission(tenantId, mission.projectId)` : la racine est LUE
 * depuis `kernel_projects.workspace_root`, CONFINÉE par le module pur, et un échec est un
 * refus NOMMÉ levé AVANT dispatch (la machine à états interdit `queued → failed`, donc la
 * mission reste `queued`, 0 outil exécuté, 0 octet écrit).
 *
 * Le script compose EXACTEMENT ce que la route compose (fidèle au point de production) :
 * `resolveConfinedRootOrRefuse(store, auth, missionId)` → `executeMission({ root, projectId })`.
 * Il ne simule RIEN : base Neon réelle + vrai disque + `file.write` réel, avec la vraie
 * garde d'approbation high-risk (feature 008).
 *
 * Preuves, dans l'ordre :
 *   D0  ancre mission → projet persiste et se relit (migration 0028 + missionstore) ; une
 *       mission sans projet rend `projectId === null` ;
 *   D1  CONFINEMENT : mission ancrée au projet A + `file.write` approuvé (cérémonie 008
 *       complète : pending → decide approve → reprise manuelle) → le fichier atterrit DANS
 *       l'atelier du projet A, RIEN dans le dépôt, `src/` à 0 octet (SC-002) ;
 *   D2  REFUS : mission SANS atelier ancrée, capacité `file.write` → `resolveConfinedRootOrRefuse`
 *       LÈVE `unprocessable` portant `project_root_missing`, mission reste `queued`, 0 fichier ;
 *   D3  ISOLATION : mission du tenant A relue par le tenant B → `not_found` (existence non révélée) ;
 *   D4  LIAISON SC-005 : l'empreinte d'un `file.write` porte le `projectId` — un hash sans
 *       scope est DISTINCT du hash scopé, donc une approbation hors projet ne rejoue jamais ;
 *   D5  discriminant FR-007 : `system.info` (lecture dépôt) N'EST PAS une capacité (racine non confinée) ;
 *   ACC test d'acquittement : les 2 routes ne contiennent plus le littéral `root: process.cwd()`.
 *
 * La racine mère est volontairement posée HORS du dépôt (FR-010 / D2). Aucun secret n'est
 * journalisé. Les tenants, projets, missions, événements et approbations sont supprimés à la fin.
 *
 * Usage : node node_modules/tsx/dist/cli.mjs scripts/verify-sandbox-t020-live.ts
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as dotenv from "dotenv";
import { inArray } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "../src/lib/db";
import {
  kernelCredentials,
  kernelIdentities,
  kernelMissionApprovals,
  kernelMissionEvents,
  kernelMissions,
  kernelPrincipals,
  kernelProjects,
  kernelSessions,
  kernelTenants,
} from "../src/lib/db/schema";
import { provisionRealUser } from "../src/lib/kernel/identities";
import { postgresMissionStore } from "../src/lib/kernel/missionstore";
import { postgresApprovalStore } from "../src/lib/kernel/approvalstore";
import { createMission, getMission } from "../src/lib/kernel/operator";
import { executeMission } from "../src/lib/kernel/execution";
import { buildDefaultRegistry } from "../src/lib/kernel/tools";
import { requiresProjectRoot, resolveConfinedRootOrRefuse } from "../src/lib/kernel/direct-root";
import { argsHash, approvalScopeForTool } from "../src/lib/kernel/approval";
import { KernelError } from "../src/lib/kernel/errors";
import type { AuthContext } from "../src/lib/kernel/types";

const PASSWORD = "verification-t020-2026";
// mission:write + tool:execute couvrent `file.write` (permissions [mission:write]) ; project:* pour la garde.
const OPERATOR_SCOPES = ["identity:read", "mission:read", "mission:write", "tool:execute", "project:read", "project:write"];

let failures = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) console.log(`[${label}] OK${detail ? ` — ${detail}` : ""}`);
  else {
    failures += 1;
    console.error(`[${label}] KO${detail ? ` — ${detail}` : ""}`);
  }
}

/** AuthContext minimal mais suffisant : le magasin lit tenant.id/principal.id, le moteur lit principal.scopes. */
function buildAuth(tenantId: string, principalId: string): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: tenantId, slug: tenantId, name: "t020", isDemo: false, createdAt: now },
    principal: { id: principalId, tenantId, label: "op", kind: "human", scopes: OPERATOR_SCOPES },
    session: { id: "s-t020", principalId, tenantId, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  } as unknown as AuthContext;
}

/** Nombre de fichiers sous `src/` — la jauge « dépôt à 0 octet » (SC-002), avant/après. */
function countFiles(dir: string): number {
  let n = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) n += countFiles(path.join(dir, entry.name));
    else n += 1;
  }
  return n;
}

async function main(): Promise<number> {
  dotenv.config({ path: path.resolve(__dirname, "..", ".env.local") });

  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL absent : preuve live impossible (exit 2).");
    return 2;
  }
  const db = getDb();
  const store = postgresMissionStore();
  const approvals = postgresApprovalStore();
  const registry = buildDefaultRegistry();
  const repo = process.cwd();
  const srcDir = path.join(repo, "src");
  const srcBefore = fs.existsSync(srcDir) ? countFiles(srcDir) : -1;

  // Racine mère de l'atelier : un répertoire RÉEL, HORS du dépôt (FR-010 / D2).
  const workshop = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "kelyos-t020-atelier-")));
  check("SETUP", !workshop.startsWith(repo + path.sep) && workshop !== repo, `atelier hors dépôt (${workshop})`);
  process.env.KELYOS_WORKSHOP_ROOT = workshop;

  const stamp = Date.now().toString(36);
  const slugA = `t020-a-${stamp}`;
  const slugB = `t020-b-${stamp}`;
  const tenants: string[] = [];
  const projectADir = path.join(workshop, "projetA");
  const projectBDir = path.join(workshop, "projetB");
  fs.mkdirSync(projectADir, { recursive: true });
  fs.mkdirSync(projectBDir, { recursive: true });

  let projectAId = "";
  const missionIds: string[] = [];

  try {
    const uA = await provisionRealUser({ email: `a-${stamp}@t020.test`, password: PASSWORD, tenantSlug: slugA, label: "Opérateur A", scopes: OPERATOR_SCOPES });
    const uB = await provisionRealUser({ email: `b-${stamp}@t020.test`, password: PASSWORD, tenantSlug: slugB, label: "Opérateur B", scopes: OPERATOR_SCOPES });
    tenants.push(uA.tenantId, uB.tenantId);
    const authA = buildAuth(uA.tenantId, uA.principalId);
    const authB = buildAuth(uB.tenantId, uB.principalId);

    const [projA] = await db.insert(kernelProjects).values({ tenantId: uA.tenantId, slug: `pa-${stamp}`, name: "Projet A", workspaceRoot: projectADir }).returning();
    await db.insert(kernelProjects).values({ tenantId: uB.tenantId, slug: `pb-${stamp}`, name: "Projet B", workspaceRoot: projectBDir }).returning();
    projectAId = projA.id;

    /* ── D0 — l'ancre mission → projet persiste et se relit (migration 0028 + missionstore) ── */
    const mAnchor = await createMission(store, authA, `c-${stamp}-anchor`, { request: "ancrage projet", projectId: projectAId });
    missionIds.push(mAnchor.id);
    const reread = await getMission(store, authA, mAnchor.id);
    check("D0", reread.projectId === projectAId, `projectId relu = ${reread.projectId}`);

    const mNoProject = await createMission(store, authA, `c-${stamp}-np`, { request: "sans projet" });
    missionIds.push(mNoProject.id);
    const rereadNp = await getMission(store, authA, mNoProject.id);
    check("D0", rereadNp.projectId === null, "mission sans ancre → projectId null");

    /* ── D1 — CONFINEMENT : file.write approuvé atterrit dans l'atelier, RIEN dans le dépôt ── */
    const m1 = await createMission(store, authA, `c-${stamp}-1`, { request: "écrire dans l'atelier", projectId: projectAId });
    missionIds.push(m1.id);
    // Ce que la ROUTE compose pour une capacité : résoudre la racine confinée + transmettre l'ancre.
    const confined = await resolveConfinedRootOrRefuse(store, authA, m1.id);
    check("D1", confined.projectId === projectAId && confined.root === fs.realpathSync(projectADir), `racine confinée = ${confined.root}`);

    const args1 = { subpath: "confine-direct.txt", content: "confiné-t020", createOnly: true };
    // 1ʳᵉ invocation : high-risk → awaiting_approval, outil jamais appelé, 0 écriture.
    const p1 = await executeMission({ store, registry, auth: authA, correlationId: `c-${stamp}-1a`, missionId: m1.id, input: { tool: "file.write", args: args1 }, root: confined.root, projectId: confined.projectId, approvals });
    check("D1", p1.outcome === "awaiting_approval" && p1.approvalRequired === true, `1ʳᵉ passe → ${p1.outcome}`);
    check("D1", !fs.existsSync(path.join(projectADir, "confine-direct.txt")), "0 écriture AVANT approbation");
    const pend = await approvals.listForMission(authA.tenant.id, m1.id);
    check("D1", pend.length === 1 && pend[0].status === "pending", "demande pending réellement persistée");
    // Décision HUMAINE puis REPRISE manuelle (nouvel appel, mêmes args, même empreinte scopée).
    await approvals.decide({ id: pend[0].id, tenantId: authA.tenant.id, decision: "approve", decidedBy: uA.principalId, now: new Date() });
    const p2 = await executeMission({ store, registry, auth: authA, correlationId: `c-${stamp}-1b`, missionId: m1.id, input: { tool: "file.write", args: args1 }, root: confined.root, projectId: confined.projectId, approvals });
    check("D1", p2.outcome === "completed", `reprise approuvée → ${p2.outcome}`);
    const landed = path.join(projectADir, "confine-direct.txt");
    check("D1", fs.existsSync(landed) && fs.readFileSync(landed, "utf8") === "confiné-t020", "fichier écrit DANS l'atelier du projet");
    check("D1", !fs.existsSync(path.join(repo, "confine-direct.txt")), "aucun confine-direct.txt à la racine du dépôt (process.cwd non utilisé)");

    /* ── D2 — REFUS : mission sans atelier + capacité → refus nommé AVANT dispatch, 0 octet ── */
    const m2 = await createMission(store, authA, `c-${stamp}-2`, { request: "écrire sans atelier" }); // projectId null
    missionIds.push(m2.id);
    let refusalCode: string | undefined;
    try {
      await resolveConfinedRootOrRefuse(store, authA, m2.id);
    } catch (e) {
      if (e instanceof KernelError) {
        refusalCode = e.code;
        check("D2", e.details?.refusal === "project_root_missing", `refus nommé = ${String(e.details?.refusal)}`);
      }
    }
    check("D2", refusalCode === "unprocessable", `levé un 422 unprocessable (${refusalCode})`);
    const m2State = await getMission(store, authA, m2.id);
    check("D2", m2State.state === "queued", `mission reste queued (${m2State.state}) — jamais dispatchée`);
    check("D2", !fs.existsSync(path.join(projectADir, "shadow.txt")) && !fs.existsSync(path.join(repo, "shadow.txt")), "0 octet écrit nulle part (0 outil exécuté)");

    /* ── D3 — ISOLATION : mission du tenant A relue par le tenant B → not_found ── */
    let isolation = false;
    try {
      await resolveConfinedRootOrRefuse(store, authB, m1.id);
    } catch (e) {
      isolation = e instanceof KernelError && e.code === "not_found";
    }
    check("D3", isolation, "cross-tenant → not_found (existence non révélée)");

    /* ── D4 — LIAISON SC-005 : l'empreinte porte le projet (un hash hors scope ne rejoue pas) ── */
    const scoped = approvalScopeForTool("file.write", projectAId);
    const hashScoped = argsHash("file.write", args1, scoped);
    const hashUnscoped = argsHash("file.write", args1, undefined);
    check("D4", scoped?.projectId === projectAId, "approvalScopeForTool porte le projectId");
    check("D4", hashScoped !== hashUnscoped, "empreinte scopée projet ≠ empreinte hors scope");

    /* ── D5 — discriminant FR-007 : les lectures dépôt ne sont pas des capacités ── */
    check("D5", requiresProjectRoot("file.write") && requiresProjectRoot("code.execute") && requiresProjectRoot("test.run"), "capacités FR-007 → racine confinée");
    check("D5", !requiresProjectRoot("system.info") && !requiresProjectRoot("project.analyze"), "lectures dépôt → non confinées (exemption T006)");

    /* ── ZERO — dépôt src/ à 0 octet (SC-002), avant == après ── */
    const srcAfter = fs.existsSync(srcDir) ? countFiles(srcDir) : -2;
    check("ZERO", srcBefore === srcAfter, `src/ = ${srcBefore} fichiers avant = ${srcAfter} après`);
    check("ZERO", !fs.existsSync(path.join(srcDir, "confine-direct.txt")), "aucun écrit dans src/");

    /* ── ACC — test d'acquittement : les 2 routes ne contiennent plus `root: process.cwd()` littéral ── */
    const routeFiles = [
      path.join(repo, "src/app/api/cockpit/missions/[id]/execute/route.ts"),
      path.join(repo, "src/app/api/runtime/missions/[id]/execute/route.ts"),
    ];
    for (const rf of routeFiles) {
      const src = fs.readFileSync(rf, "utf8");
      check("ACC", !/root:\s*process\.cwd\(\)/.test(src), `${path.basename(path.dirname(path.dirname(path.dirname(rf))))} : plus de \`root: process.cwd()\` littéral`);
    }
  } finally {
    try {
      if (tenants.length > 0) {
        if (missionIds.length > 0) await db.delete(kernelMissionEvents).where(inArray(kernelMissionEvents.missionId, missionIds));
        await db.delete(kernelMissionApprovals).where(inArray(kernelMissionApprovals.tenantId, tenants));
        await db.delete(kernelMissions).where(inArray(kernelMissions.tenantId, tenants));
        await db.delete(kernelProjects).where(inArray(kernelProjects.tenantId, tenants));
        const principals = await db.select({ id: kernelPrincipals.id }).from(kernelPrincipals).where(inArray(kernelPrincipals.tenantId, tenants));
        const pids = principals.map((p) => p.id);
        await db.delete(kernelSessions).where(inArray(kernelSessions.tenantId, tenants));
        if (pids.length > 0) await db.delete(kernelCredentials).where(inArray(kernelCredentials.principalId, pids));
        await db.delete(kernelIdentities).where(inArray(kernelIdentities.tenantId, tenants));
        await db.delete(kernelPrincipals).where(inArray(kernelPrincipals.tenantId, tenants));
        await db.delete(kernelTenants).where(inArray(kernelTenants.id, tenants));
      }
      fs.rmSync(workshop, { recursive: true, force: true });
      const residualTenants = await db.select({ id: kernelTenants.id }).from(kernelTenants).where(inArray(kernelTenants.id, tenants));
      const residualMissions = await db.select({ id: kernelMissions.id }).from(kernelMissions).where(inArray(kernelMissions.tenantId, tenants));
      check("NET", residualTenants.length === 0 && residualMissions.length === 0 && !fs.existsSync(workshop), "aucun résidu (tenants + missions + atelier supprimés)");
    } catch (e) {
      console.error(`[nettoyage] échec : ${(e as Error).message}`);
    }
  }

  console.log(failures === 0 ? "RÉSULTAT : 100 % OK" : `RÉSULTAT : ${failures} échec(s)`);
  return failures === 0 ? 0 : 1;
}

void main().then((code) => {
  process.exitCode = code;
});
