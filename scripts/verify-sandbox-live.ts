/**
 * 039 · T014 — preuve LIVE de la sandbox par projet (C-118 / D-FK-06, SC-001..SC-005).
 *
 * Ce script touche Neon + le VRAI disque et prouve, un par un, ce que le catalogue promet :
 *   R1–R7  les SEPT refus nommés de FR-005, obtenus par la résolution réelle
 *          (`resolveRootForMission`) sur une racine déclarée volontairement fautive :
 *          absolute_path_refused · traversal_refused · root_not_a_directory ·
 *          root_outside_workshop · reserved_path_refused · project_not_found ·
 *          project_root_missing.
 *   ISO    isolation : un projet du tenant B, appelé depuis A, rend le MÊME refus qu'un id
 *          inventé (SC-004 / FR-006) ; sa racine reste invisible en LECTURE d'état.
 *   PRV    provisionnement confiné : `provisionWorkspaceRoot` crée le dossier SOUS la racine
 *          mère, jamais ailleurs ; un second provisionnement → `already_provisioned` (FR-008) ;
 *          un dossier préexistant non vide → `folder_not_empty` ; un refus n'écrit RIEN (FR-013).
 *   ILL    racine mère absente → état `unreadable` (FR-014), le système ne crée rien.
 *   ZERO   le dépôt Kelyos reçoit 0 octet pendant toute la preuve : comptage de fichiers `src/`
 *          comparé avant/après (SC-002).
 *
 * La racine mère est posée HORS du dépôt (FR-010 / D2). Aucun secret n'est journalisé. Les deux
 * tenants, leurs projets, sessions, identités et l'atelier sont supprimés en `finally` (résidu 0).
 *
 * Usage : node node_modules/tsx/dist/cli.mjs scripts/verify-sandbox-live.ts
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as dotenv from "dotenv";
import { eq, inArray } from "drizzle-orm";
import { getDb, isDatabaseConfigured, kernelProjects } from "../src/lib/db";
import {
  kernelCredentials,
  kernelIdentities,
  kernelPrincipals,
  kernelSessions,
  kernelTenants,
  orchestratedMissions,
} from "../src/lib/db/schema";
import { provisionRealUser } from "../src/lib/kernel/identities";
import { resolveRootForMission } from "../src/lib/workspace/service";
import { resolveProjectRoot } from "../src/lib/workspace/root";
import { provisionWorkspaceRoot, readWorkspaceState } from "../src/lib/workspace/admin";
import { statSync } from "node:fs";

const PASSWORD = "verification-sandbox-2026";
// Portées réelles d'un opérateur d'atelier : lecture + provisionnement gouverné.
const OPERATOR_SCOPES = ["identity:read", "mission:read", "project:read", "project:write"];

let failures = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) console.log(`[${label}] OK${detail ? ` — ${detail}` : ""}`);
  else {
    failures += 1;
    console.error(`[${label}] KO${detail ? ` — ${detail}` : ""}`);
  }
}

/** Compte les fichiers sous un répertoire (totalement, sans suivre les liens) ; stable pour `src/`. */
function countFiles(dir: string): number {
  let n = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) n += countFiles(p);
    else if (entry.isFile()) n += 1;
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
  const repo = process.cwd();
  const srcDir = path.join(repo, "src");

  // Atelier hors dépôt (FR-010 / D2) : une racine mère qui ne touche jamais le produit.
  const workshop = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "kelyos-sandbox-atelier-")));
  check("SETUP", workshop !== repo && !workshop.startsWith(repo + path.sep), `atelier hors dépôt (${workshop})`);
  process.env.KELYOS_WORKSHOP_ROOT = workshop;

  const filesBefore = countFiles(srcDir);
  const stamp = Date.now().toString(36);
  const tenants: string[] = [];
  let projectAId = "";
  let projectBId = "";

  /** Les callbacks réels branchés sur le disque, pour la résolution directe (module pur). */
  const isDir = (p: string): boolean => {
    try {
      return statSync(p).isDirectory();
    } catch {
      return false;
    }
  };
  const real = (p: string): string => fs.realpathSync(p);
  const probe = (declaredRoot: string) =>
    resolveProjectRoot({ workshopRoot: workshop, declaredRoot, isDirectory: isDir, realpath: real });

  try {
    const uA = await provisionRealUser({ email: `a-${stamp}@sandbox.test`, password: PASSWORD, tenantSlug: `sbx-a-${stamp}`, label: "Opérateur A", scopes: OPERATOR_SCOPES });
    const uB = await provisionRealUser({ email: `b-${stamp}@sandbox.test`, password: PASSWORD, tenantSlug: `sbx-b-${stamp}`, label: "Opérateur B", scopes: OPERATOR_SCOPES });
    tenants.push(uA.tenantId, uB.tenantId);

    const [projA] = await db.insert(kernelProjects).values({ tenantId: uA.tenantId, slug: `pa-${stamp}`, name: "Projet A", workspaceRoot: null }).returning();
    const [projB] = await db.insert(kernelProjects).values({ tenantId: uB.tenantId, slug: `pb-${stamp}`, name: "Projet B", workspaceRoot: null }).returning();
    projectAId = projA.id;
    projectBId = projB.id;

    // Les refus de FORME de chemin (R1–R5) sont jugés par la résolution RÉELLE : le module pur
    // branché sur le VRAI disque (atelier + fs réels). La base en AJOUTE une (check constraint) :
    // une racine relative/remontée est rejetée à la persistance — prouvé en STOCK ci-dessous.

    /* R1 — absolute_path_refused : une racine relative dépend d'où l'on parle */
    let res = probe("relative/projet");
    check("R1", !res.ok && res.refusal === "absolute_path_refused", `refus = ${res.ok ? "ok" : res.refusal}`);

    /* R2 — traversal_refused : une remontée hors de l'atelier (chaîne brute qui garde le « .. ») */
    res = probe([workshop, "..", "echappe"].join(path.sep));
    check("R2", !res.ok && res.refusal === "traversal_refused", `refus = ${res.ok ? "ok" : res.refusal}`);

    /* R3 — root_not_a_directory : la racine déclarée est un fichier */
    const aFile = path.join(workshop, "fichier.txt");
    fs.writeFileSync(aFile, "x");
    res = probe(aFile);
    check("R3", !res.ok && res.refusal === "root_not_a_directory", `refus = ${res.ok ? "ok" : res.refusal}`);

    /* R4 — root_outside_workshop : un dossier réel mais HORS de la racine mère */
    const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "kelyos-sandbox-outside-")));
    res = probe(outside);
    check("R4", !res.ok && res.refusal === "root_outside_workshop", `refus = ${res.ok ? "ok" : res.refusal}`);
    fs.rmSync(outside, { recursive: true, force: true });

    /* R5 — reserved_path_refused : un dossier réservé (.git / node_modules) DANS l'atelier */
    const reserved = path.join(workshop, "node_modules");
    fs.mkdirSync(reserved, { recursive: true });
    res = probe(reserved);
    check("R5", !res.ok && res.refusal === "reserved_path_refused", `refus = ${res.ok ? "ok" : res.refusal}`);

    /* R6 — project_not_found : projet d'un AUTRE tenant, même refus qu'un id inventé (SC-004) */
    const rForeign = await resolveRootForMission(uA.tenantId, projectBId);
    const rInvented = await resolveRootForMission(uA.tenantId, crypto.randomUUID());
    check("R6", !rForeign.ok && rForeign.refusal === "project_not_found" && !rInvented.ok && rInvented.refusal === "project_not_found",
      "cross-tenant ≡ inexistant (pas de fuite d'existence)");

    /* R7 — project_root_missing : mission sans projectId, puis projet à racine NULL (jamais provisionné) */
    const rNoProject = await resolveRootForMission(uA.tenantId, null);
    const rNullRoot = await resolveRootForMission(uA.tenantId, projectAId);
    check("R7", !rNoProject.ok && rNoProject.refusal === "project_root_missing" && !rNullRoot.ok && rNullRoot.refusal === "project_root_missing",
      "sans ancre / racine NULL → project_root_missing");

    /* STOCK — la base REJETTE une racine relative à la persistance (defense en profondeur) */
    let stockRefused = false;
    try {
      await db.update(kernelProjects).set({ workspaceRoot: "relative/projet" }).where(eq(kernelProjects.id, projectAId));
    } catch {
      stockRefused = true;
    }
    check("STOCK", stockRefused, "racine relative refusée par la contrainte kernel_projects_workspace_root_absolute");

    /* ISO — la LECTURE d'état d'un projet étranger est `found:false`, identique à un id inconnu */
    const sForeign = await readWorkspaceState(uA.tenantId, projectBId);
    const sUnknown = await readWorkspaceState(uA.tenantId, crypto.randomUUID());
    check("ISO", sForeign.found === false && sUnknown.found === false, "l'état d'un projet B est invisible depuis A");

    /* PRV — provisionnement confiné sous la racine mère */
    const missing = await readWorkspaceState(uA.tenantId, projectAId);
    check("PRV", missing.found && missing.state === "missing", "projet A sans racine → état 'missing'");
    const p1 = await provisionWorkspaceRoot(uA.tenantId, projectAId, "alpha");
    check("PRV", p1.kind === "provisioned", p1.kind === "provisioned" ? `racine = ${p1.root}` : `refus = ${p1.kind}`);
    const alphaDir = path.join(workshop, "alpha");
    check("PRV", p1.kind === "provisioned" && fs.existsSync(alphaDir) && fs.statSync(alphaDir).isDirectory(), "dossier créé SOUS l'atelier");
    const afterProvision = await readWorkspaceState(uA.tenantId, projectAId);
    check("PRV", afterProvision.found && afterProvision.state === "provisioned", "relecture → état 'provisioned'");

    /* PRV — un second provisionnement est refusé (FR-008, écriture unique) */
    const p2 = await provisionWorkspaceRoot(uA.tenantId, projectAId, "alpha");
    check("PRV", p2.kind === "already_provisioned", `second provisionnement → ${p2.kind}`);

    /* PRV — dossier préexistant NON vide → folder_not_empty, aucun octet écrit dedans */
    const [projC] = await db.insert(kernelProjects).values({ tenantId: uA.tenantId, slug: `pc-${stamp}`, name: "Projet C", workspaceRoot: null }).returning();
    const beta = path.join(workshop, "beta");
    fs.mkdirSync(beta, { recursive: true });
    fs.writeFileSync(path.join(beta, "present.txt"), "contenu");
    const markerBefore = fs.readFileSync(path.join(beta, "present.txt"), "utf8");
    const p3 = await provisionWorkspaceRoot(uA.tenantId, projC.id, "beta");
    check("PRV", p3.kind === "refusal" && p3.refusal === "folder_not_empty", `dossier non vide → ${p3.kind === "refusal" ? p3.refusal : p3.kind}`);
    check("PRV", fs.readFileSync(path.join(beta, "present.txt"), "utf8") === markerBefore && fs.readdirSync(beta).length === 1, "refus = 0 octet écrit (FR-013)");

    /* ILL — racine mère absente → l'état dit 'unreadable', il ne crée rien (FR-014) */
    process.env.KELYOS_WORKSHOP_ROOT = path.join(workshop, "inexistant-sous-atelier");
    const ill = await readWorkspaceState(uA.tenantId, projectAId);
    check("ILL", ill.found && ill.state === "unreadable", `atelier absent → ${ill.found ? ill.state : "found:false"}`);
    check("ILL", !fs.existsSync(path.join(workshop, "inexistant-sous-atelier")), "l'illisible ne crée AUCUN répertoire");
    process.env.KELYOS_WORKSHOP_ROOT = workshop;

    /* ZERO — le dépôt Kelyos n'a reçu AUCUN octet pendant la preuve (SC-002) */
    check("ZERO", countFiles(srcDir) === filesBefore, `src/ : ${filesBefore} fichiers avant/après, identiques`);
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
      const residualTenants = await db.select({ id: kernelTenants.id }).from(kernelTenants).where(inArray(kernelTenants.id, tenants));
      const residualProjects = tenants.length
        ? await db.select({ id: kernelProjects.id }).from(kernelProjects).where(inArray(kernelProjects.tenantId, tenants))
        : [];
      check("NET", residualTenants.length === 0 && residualProjects.length === 0 && !fs.existsSync(workshop),
        `résidu 0 (tenants/projets/atelier supprimés) — ${residualTenants.length}/${residualProjects.length}`);
    } catch (e) {
      console.error(`[nettoyage] échec : ${(e as Error).message}`);
      failures += 1;
    }
  }

  console.log(failures === 0 ? "RÉSULTAT : 100 % OK" : `RÉSULTAT : ${failures} échec(s)`);
  return failures === 0 ? 0 : 1;
}

void main().then((code) => {
  process.exitCode = code;
});
