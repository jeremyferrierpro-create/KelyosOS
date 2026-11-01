/**
 * 039 · T007 — preuve LIVE de la RÉSOLUTION RÉELLE de la racine (C-118 / D-FK-06).
 *
 * Le défaut fermé ici : `orchestrated-store.ts` fabriquait son contexte d'exécution avec
 * `root: process.cwd()` (2 sites). Une écriture approuvée atteignait donc le dépôt Kelyos
 * lui-même. T007 branche ces deux sites sur `resolveRootForMission(tenantId, projectId)` :
 * la racine est LUE depuis `kernel_projects.workspace_root`, CONFINÉE par le module pur, et
 * un échec est un refus TERMINAL qui n'exécute AUCUN outil.
 *
 * Ce script touche Neon + le vrai disque et prouve, dans l'ordre :
 *   L1  une mission dont le projet est provisionné résout sa racine SUR l'atelier, pas sur cwd ;
 *   L2  une mission sans `projectId` → refus nommé `project_root_missing` (fail-closed, D3) ;
 *   L3  un projet d'UN AUTRE TENANT → `project_not_found` (anti-énumération, FR-006) ;
 *   L4  CONFINEMENT : un `file.write` approuvé atterrit dans le workspace du projet et NE
 *       laisse RIEN dans le dépôt (la preuve que `process.cwd()` ne sert plus de racine) ;
 *   L5  REFUS TERMINAL : une mission non confinable portant un `file.write` passe en `failed`
 *       en nommant `project_root_missing`, `report` nul, et AUCUN fichier n'est écrit nulle
 *       part (0 outil exécuté).
 *
 * La racine mère est volontairement posée HORS du dépôt (FR-010 / D2). Aucun secret n'est
 * journalisé. Les deux tenants, leurs projets et leurs missions sont supprimés à la fin.
 *
 * Usage : node node_modules/tsx/dist/cli.mjs scripts/verify-sandbox-t007-live.ts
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
  kernelPrincipals,
  kernelProjects,
  kernelSessions,
  kernelTenants,
  orchestratedMissions,
} from "../src/lib/db/schema";
import { provisionRealUser } from "../src/lib/kernel/identities";
import { executeOrchestratedMission } from "../src/lib/kernel/orchestrated-store";
import { resolveRootForMission } from "../src/lib/workspace/service";
import type { AuthContext } from "../src/lib/kernel/types";
import type { MissionDef } from "../src/lib/kernel/orchestrator";

const PASSWORD = "verification-t007-2026";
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
    tenant: { id: tenantId, slug: tenantId, name: "t007", isDemo: false, createdAt: now },
    principal: { id: principalId, tenantId, label: "op", kind: "human", scopes: OPERATOR_SCOPES },
    session: { id: "s-t007", principalId, tenantId, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  } as unknown as AuthContext;
}

function missionWithFileWrite(projectId: string | undefined, subpath: string, content: string): MissionDef {
  return {
    id: crypto.randomUUID(),
    goal: "T007 confinement",
    ...(projectId ? { projectId } : {}),
    steps: [{ id: "w", tool: "file.write", args: { subpath, content, createOnly: true }, dependsOn: [] }],
  };
}

async function main(): Promise<number> {
  dotenv.config({ path: path.resolve(__dirname, "..", ".env.local") });

  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL absent : preuve live impossible (exit 2).");
    return 2;
  }
  const db = getDb();
  const repo = process.cwd();

  // Racine mère de l'atelier : un répertoire RÉEL, HORS du dépôt (FR-010 / D2).
  const workshop = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "kelyos-t007-atelier-")));
  check("SETUP", !workshop.startsWith(repo + path.sep) && workshop !== repo, `atelier hors dépôt (${workshop})`);
  process.env.KELYOS_WORKSHOP_ROOT = workshop;

  const stamp = Date.now().toString(36);
  const slugA = `t007-a-${stamp}`;
  const slugB = `t007-b-${stamp}`;
  const emailA = `a-${stamp}@t007.test`;
  const emailB = `b-${stamp}@t007.test`;
  const tenants: string[] = [];
  const projectADir = path.join(workshop, "projetA");
  const projectBDir = path.join(workshop, "projetB");
  fs.mkdirSync(projectADir, { recursive: true });
  fs.mkdirSync(projectBDir, { recursive: true });

  let projectAId = "";
  let projectBId = "";

  try {
    const uA = await provisionRealUser({ email: emailA, password: PASSWORD, tenantSlug: slugA, label: "Opérateur A", scopes: OPERATOR_SCOPES });
    const uB = await provisionRealUser({ email: emailB, password: PASSWORD, tenantSlug: slugB, label: "Opérateur B", scopes: OPERATOR_SCOPES });
    tenants.push(uA.tenantId, uB.tenantId);
    const authA = buildAuth(uA.tenantId, uA.principalId);

    const [projA] = await db.insert(kernelProjects).values({ tenantId: uA.tenantId, slug: `pa-${stamp}`, name: "Projet A", workspaceRoot: projectADir }).returning();
    const [projB] = await db.insert(kernelProjects).values({ tenantId: uB.tenantId, slug: `pb-${stamp}`, name: "Projet B", workspaceRoot: projectBDir }).returning();
    projectAId = projA.id;
    projectBId = projB.id;

    /* L1 — mission d'un projet provisionné : racine résolue SUR l'atelier */
    const r1 = await resolveRootForMission(uA.tenantId, projectAId);
    check("L1", r1.ok === true, r1.ok ? `racine = ${r1.root}` : `refus = ${r1.refusal}`);
    check("L1", r1.ok && r1.root === fs.realpathSync(projectADir), "racine = workspace du projet A");

    /* L2 — mission sans projet : fail-closed, jamais de repli */
    const r2 = await resolveRootForMission(uA.tenantId, null);
    check("L2", !r2.ok && r2.refusal === "project_root_missing", "sans projectId → project_root_missing");

    /* L3 — projet d'un autre tenant : refus indistinguable de l'inexistant */
    const r3 = await resolveRootForMission(uB.tenantId, projectAId);
    check("L3", !r3.ok && r3.refusal === "project_not_found", "cross-tenant → project_not_found");

    /* L4 — CONFINEMENT : écriture approuvée rangée dans le workspace, RIEN dans le dépôt */
    const m4 = await executeOrchestratedMission(authA, `c-${stamp}-4`, missionWithFileWrite(projectAId, "confine.txt", "confiné"));
    check("L4", m4.state === "succeeded", `mission A → ${m4.state}`);
    const landed = path.join(projectADir, "confine.txt");
    check("L4", fs.existsSync(landed) && fs.readFileSync(landed, "utf8") === "confiné", "fichier écrit DANS le workspace");
    check("L4", !fs.existsSync(path.join(repo, "confine.txt")), "aucun confine.txt à la racine du dépôt (process.cwd non utilisé)");

    /* L5 — REFUS TERMINAL, 0 outil exécuté : même avec un file.write, rien n'est écrit */
    const m5 = await executeOrchestratedMission(authA, `c-${stamp}-5`, missionWithFileWrite(undefined, "shadow.txt", "jamais"));
    check("L5", m5.state === "failed" && m5.error?.code === "project_root_missing", `refus nommé (${m5.error?.code})`);
    check("L5", m5.report === null, "aucun rapport → orchestrateMission jamais lancé");
    check("L5", !fs.existsSync(path.join(repo, "shadow.txt")) && !fs.existsSync(path.join(projectADir, "shadow.txt")), "0 octet écrit nulle part (0 outil exécuté)");

    /* Le projet B (mislivraison volontaire d'un `projectId` étranger à un tenant A) est refusé à la persistance */
    let refused = false;
    try {
      await executeOrchestratedMission(authA, `c-${stamp}-6`, missionWithFileWrite(projectBId, "x.txt", "x"));
    } catch (e) {
      const named = (e as { details?: { code?: string } }).details?.code;
      refused = named === "project_not_owned";
    }
    check("L6", refused, "ancre d'un projet étranger → refus à la création (project_not_owned)");
  } finally {
    try {
      if (tenants.length > 0) {
        await db.delete(orchestratedMissions).where(inArray(orchestratedMissions.tenantId, tenants));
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
      const residual = await db.select({ id: kernelTenants.id }).from(kernelTenants).where(inArray(kernelTenants.id, tenants));
      check("NET", residual.length === 0 && !fs.existsSync(workshop), "aucun résidu (tenants + atelier supprimés)");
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
