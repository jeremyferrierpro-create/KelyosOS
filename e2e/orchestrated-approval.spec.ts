/**
 * Feature 045 (C-124, D-FK-11) T018 — CÉRÉMONIE NAVIGATEUR de la garde d'approbation
 * PAR PAS du chemin orchestré, jouée contre `:3777` + Neon RÉELS (aucun mock) :
 *
 *  A. pause → **Approuver (clic)** → **Reprendre (clic)** → `succeeded` + effet RÉEL
 *     dans l'atelier (hors dépôt) ; preuves intermédiaires : 0 effet avant décision,
 *     `approve` seul n'exécute rien (principe II), l'empreinte (`argsHash`) n'apparaît
 *     JAMAIS dans le DOM (C5/principe IV) ;
 *  B. pause → **Refuser (clic)** → mission `failed` motif `denied` rendu tel quel,
 *     0 effet sur disque.
 *
 * Le cockpit lance la démonstration via le bouton dédié `orchestrated-risky-launch`
 * (plan : `system.info` low + `file.write` high dans l'atelier de démo semé — T019).
 * Traçabilité : goals préfixés « 045-E2E- ». Nettoyage STRICTEMENT borné aux missions
 * créées par ce run (+ journal + demandes) et aux fichiers d'atelier produits.
 */
import { test, expect, type Page } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as dotenv from "dotenv";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const goalFor = (tag: string) => `045-E2E-${Date.now()}-${tag}`;
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

/** Atelier de démo NAVIGATEUR — sous la mère KELYOS_WORKSHOP_ROOT, HORS dépôt (semis T019, tenant session démo). */
function atelierDir(): string {
  const parsed = dotenv.config({ path: ".env.local" }).parsed ?? {};
  const mother = process.env.KELYOS_WORKSHOP_ROOT ?? parsed["KELYOS_WORKSHOP_ROOT"] ?? "";
  return path.join(mother, "demo-browser");
}
function effectFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.startsWith("approbation-045-"));
}

async function openCockpit(page: Page): Promise<void> {
  await page.goto(BASE);
  await page.waitForTimeout(4000); // séquence de boot → bureau
  await page.locator("[data-dock-item='agents']").click();
  await expect(page.getByPlaceholder("Give the team a mission")).toBeVisible({ timeout: 10_000 });
}

/** Lance la démonstration à garde et attend la PAUSE humaine (panneau C9). */
async function launchAndAwaitPause(page: Page, goal: string): Promise<void> {
  await page.getByPlaceholder("Give the team a mission").fill(goal);
  await page.getByTestId("orchestrated-risky-launch").click();
  // Le polling du cockpit s'arrête sur `awaiting_approval` relu du kernel ; le panneau
  // additif C9 apparaît alors — jamais avant (la pause est au POINT d'effet, C1).
  await expect(page.getByTestId("orchestrated-approvals-panel")).toBeVisible({ timeout: 40_000 });
  // ROUGE JOUÉE en suite à deux workers (`log/v9-gate-g7-rouge.log`) : le panneau était visible, la
  // ligne absente à 5 000 ms. Le même spec rejoué SEUL passe (`log/v9-g7-approval-seul.log`, A 22,9 s).
  // Le panneau se monte sur l'ÉTAT de la mission, ses lignes viennent d'une **autre** lecture
  // (`approvals`, `src/components/apps/Agents.tsx:528`) : la seconde source est plus lente sous charge.
  // **Aucun budget n'est relevé ici** — `specs/030/plan.md` § 5.8 l'interdit pour une rouge de
  // contention : l'attribution se joue par `--workers=1`, et elle est consignée à T027.
  await expect(page.getByTestId("orchestrated-approval-item").first()).toBeVisible();
}

const createdMissionIds: string[] = [];
let residualBefore = 0;

test.describe.configure({ mode: "serial" });

test.describe("045 — garde d'approbation par pas : cérémonie navigateur", () => {
  test.setTimeout(150_000);

  test.beforeAll(() => {
    residualBefore = effectFiles(atelierDir()).length;
  });

  test("A : pause 0 effet → Approuver (clic) → Reprendre (clic) → succeeded + effet dans l'atelier", async ({
    page,
  }) => {
    const dir = atelierDir();
    expect(fs.existsSync(dir), "atelier démo semé (T019) requis — jouer scripts/seed-kernel.ts").toBe(true);
    await openCockpit(page);
    const goal = goalFor("approve-resume");
    await launchAndAwaitPause(page, goal);

    // C1 mesuré à l'écran : l'attente est DITE (pas un faux « en cours »), et AUCUN
    // effet n'a été produit avant la décision.
    await expect(page.getByText(/Garde d.approbation par pas — aucune exécution en cours/)).toBeVisible();
    expect(effectFiles(dir).length).toBe(residualBefore);
    // C5/principe IV : l'empreinte interne n'est JAMAIS exposée dans le DOM.
    expect(await page.content()).not.toContain("argsHash");

    // L'item rendu porte le pas et l'outil réels (vue assainie de la route T011).
    const item = page.getByTestId("orchestrated-approval-item").first();
    await expect(item).toContainText("s2");
    await expect(item).toContainText("file.write");

    // Décision humaine : approuver ne relance RIEN (principe II, `resumed:false`).
    // La mission restant en pause, le panneau demeure monté et l'issue est rendue.
    await item.getByTestId("orchestrated-approval-approve").click();
    await expect(page.getByTestId("orchestrated-approval-outcome")).toContainText(
      /Le kernel n.a rien relancé/,
      { timeout: 15_000 },
    );
    expect(effectFiles(dir).length).toBe(residualBefore); // toujours 0 effet

    // Reprise humaine explicite : seul le clic `/resume` exécute le pas approuvé.
    // Le panneau se démonte quand la mission quitte la pause (rendering conditionnel
    // `awaitingApproval`) — la preuve est donc mesurée sur le DISQUE puis le RAPPORT.
    await page.getByTestId("orchestrated-resume").click();
    await expect
      .poll(() => effectFiles(dir).length, { timeout: 90_000, intervals: [1000, 2000] })
      .toBe(residualBefore + 1);

    // Effet RÉEL dans l'atelier, rien hors atelier.
    const files = effectFiles(dir);
    const content = fs.readFileSync(path.join(dir, files[files.length - 1]), "utf-8");
    expect(content).toContain("Feature 045");
    expect(fs.existsSync(path.join(process.cwd(), "approbation-045-" + files[files.length - 1]))).toBe(false);

    // Le rapport rendu corrige l'état : `réussie`, jamais l'attente persistée.
    await expect(page.locator("main, div").filter({ hasText: "État serveur relu" }).first()).toContainText(
      "réussie",
      { timeout: 20_000 },
    );
    // Le renderer Markdown retire les backticks inline → texte nu « Mission <uuid> ».
    const idMatch = (await page.textContent("body"))?.match(/Mission ([0-9a-f-]{36})/);
    if (idMatch && UUID_RE.test(idMatch[1])) createdMissionIds.push(idMatch[1]);
  });

  test("B : pause → Refuser (clic) → failed `denied` rendu tel quel, 0 effet", async ({ page }) => {
    const dir = atelierDir();
    const before = effectFiles(dir).length;
    await openCockpit(page);
    const goal = goalFor("deny");
    await launchAndAwaitPause(page, goal);

    await page
      .getByTestId("orchestrated-approval-item")
      .first()
      .getByTestId("orchestrated-approval-deny")
      .click();

    // Mission `failed` motif `denied` — rendue par relecture du kernel, tel quel.
    // (La carte visible rend le sous-tâche : le rapport est réécrit après décision.)
    await expect(page.getByText("échouée", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    const body = await page.textContent("body");
    expect(body).toContain("denied");
    // 0 effet : le pas refusé n'a jamais été exécuté.
    expect(effectFiles(dir).length).toBe(before);

    const idMatch = body?.match(/Mission ([0-9a-f-]{36})/);
    if (idMatch && UUID_RE.test(idMatch[1])) createdMissionIds.push(idMatch[1]);
  });
});

/**
 * Nettoyage STRICTEMENT borné : missions créées par ce run (+ steps en cascade FK,
 * demandes d'approbation par mission), et fichiers d'atelier produits par ces missions.
 * Autres données intactes.
 */
test.afterAll(async () => {
  dotenv.config({ path: ".env.local" });
  // Fichiers d'effet produits par les cérémonies (prefixe traçable 045 uniquement).
  try {
    const dir = atelierDir();
    for (const f of effectFiles(dir)) {
      const full = path.join(dir, f);
      const st = fs.statSync(full).mtimeMs;
      if (Date.now() - st < 2 * 3600_000) fs.rmSync(full, { force: true });
    }
  } catch (e) {
    console.error("[045 e2e] nettoyage atelier échoué :", e instanceof Error ? e.message : String(e));
  }
  if (createdMissionIds.length === 0) return;
  try {
    const { getDb, isDatabaseConfigured } = await import("../src/lib/db");
    const { orchestratedMissions, orchestratedMissionSteps, kernelOrchestratedMissionApprovals } =
      await import("../src/lib/db/schema");
    if (!isDatabaseConfigured()) {
      console.warn(`[045 e2e] DATABASE_URL absent — ${createdMissionIds.length} mission(s) de test non nettoyées (goals 045-E2E-*).`);
      return;
    }
    const { inArray } = await import("drizzle-orm");
    const db = getDb();
    await db
      .delete(kernelOrchestratedMissionApprovals)
      .where(inArray(kernelOrchestratedMissionApprovals.missionId, createdMissionIds));
    await db
      .delete(orchestratedMissionSteps)
      .where(inArray(orchestratedMissionSteps.missionId, createdMissionIds));
    const del = await db
      .delete(orchestratedMissions)
      .where(inArray(orchestratedMissions.id, createdMissionIds))
      .returning({ id: orchestratedMissions.id });
    console.log(`[045 e2e] nettoyage : ${del.length} mission(s) de test supprimée(s) (+ journal + demandes).`);
  } catch (e) {
    console.error("[045 e2e] nettoyage échoué :", e instanceof Error ? e.message : String(e));
  }
});
