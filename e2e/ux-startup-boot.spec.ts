/**
 * KELYOS LOT UX-STARTUP — E2E : moteur d'intégrité de démarrage (vérifications RÉELLES).
 *
 * Cible le serveur de dev déjà actif (reuseExistingServer du config Playwright,
 * port 3777) — aucun second serveur n'est lancé, aucun processus tué.
 *
 * Prouve trois choses, sans rien simuler :
 *  1. L'endpoint /api/runtime/diagnostic diffuse réellement un flux NDJSON de
 *     vérifications (plan + checks + done) — preuve d'un balayage serveur vivant.
 *  2. L'écran affiche la grille des sous-systèmes pilotée par ces états réels.
 *  3. Le "booted" n'est posé qu'après achèvement réel → le bureau est atteint
 *     (indice Spotlight), donc pas de faux « prêt » ni de boucle infinie.
 */
import { test, expect } from "@playwright/test";

test.describe("LOT UX-STARTUP: moteur d'intégrité", () => {
  test.setTimeout(60_000);
  test("le flux de diagnostic diffuse réellement des vérifications (NDJSON)", async ({
    request,
  }) => {
    const res = await request.get("/api/runtime/diagnostic");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("application/x-ndjson");

    const text = await res.text();
    const frames = text
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => JSON.parse(l));

    const plan = frames.find((f) => f.t === "plan");
    const done = frames.find((f) => f.t === "done");
    const checks = frames.filter((f) => f.t === "check").map((f) => f.check);

    expect(plan, "plan émis").toBeTruthy();
    expect(done, "signal done émis").toBeTruthy();
    expect(checks.length, "au moins 8 vérifications réelles").toBeGreaterThanOrEqual(8);
    expect(checks.map((c) => c.id)).toContain("runtime");
    expect(checks.map((c) => c.id)).toContain("database");

    // Honnêteté : le contrôle bloquant « runtime » est réellement ok.
    const runtime = checks.find((c) => c.id === "runtime");
    expect(runtime.status).toBe("ok");
    expect(runtime.blocking).toBe(true);

    // Assainissement : aucune chaîne de connexion / URL / valeur d'env ne fuit.
    const payload = JSON.stringify(checks);
    expect(payload).not.toMatch(/postgres(ql)?:\/\//i);
    expect(payload).not.toMatch(/DATABASE_URL/);
    expect(payload).not.toMatch(/C:\\Users/i);

    // Balayage 100 % du catalogue : UN point de contrôle par moteur (existant + à venir).
    const engineIds = checks.filter((c) => c.id.startsWith("engine:")).map((c) => c.id);
    expect(engineIds.length, "au moins 29 points de contrôle par moteur").toBeGreaterThanOrEqual(29);
    expect(engineIds).toContain("engine:integrity-engine");

    // Inventaire des skills enrichi : mobilisés / orphelins réellement croisés.
    const skills = checks.find((c) => c.id === "skills");
    expect(skills, "contrôle skills présent").toBeTruthy();
    expect(String(skills.detail), "détail mobilisés/orphelins").toMatch(/mobilisé\(s\).*orphelin\(s\)/);
  });

  test("l'écran affiche la grille des sous-systèmes puis atteint le bureau", async ({
    page,
  }) => {
    await page.goto("/");

    // Mot-valise de l'écran + aire de statut vivante présents dès le load.
    // Le sous-titre actuel est « BIOS · System Integrity POST — mesure temps
    // réel » (l'ancien « Integrity Engine » n'existe plus dans Boot.tsx).
    await expect(page.getByText("System Integrity POST", { exact: false })).toBeAttached();
    const status = page.getByRole("status");
    await expect(status).toBeAttached();

    // La grille des sous-systèmes est réellement rendue (libellés canoniques).
    await expect(page.getByText("Noyau KelyOS", { exact: false }).first()).toBeAttached();
    await expect(page.getByText("Base de données", { exact: false }).first()).toBeAttached();

    // La section dédiée au balayage du catalogue des moteurs est présente
    // (titre « Moteurs », hint « catalogue complet + futurs » — renommée depuis
    // la rédaction de ce test qui attendait « Moteurs du catalogue »).
    await expect(page.getByText("catalogue complet + futurs", { exact: false }).first()).toBeAttached();

    // Capture « waouh » à midi-balayage (les cellules montrent des états réels).
    await page.screenshot({ path: "public/screenshots/ux-system-integrity.png" });

    // Le révélateur du bureau : l'indice « for Spotlight » n'existe plus —
    // le bureau post-boot est le dock à 6 espaces (`booted` n'existe qu'après
    // la séquence POST).
    await expect(page.locator("[data-testid='dock-space-wrap-gestion']")).toBeVisible({
      timeout: 45_000,
    });
    await page.screenshot({ path: "public/screenshots/ux-desktop-revealed.png" });
  });
});
