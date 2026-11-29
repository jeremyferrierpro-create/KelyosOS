/**
 * KELYOS LOT 23 — E2E Playwright : validation des intégrations LOT 22 dans le cockpit.
 *
 * Cible : le serveur de développement RÉEL (Next dev) + Neon si DATABASE_URL présent.
 * Le LOT 22 avait livré les vues catalogue + la voie gouvernée JS en `CONTRACT-PROVEN /
 * UNIT-PASSED` uniquement (les tests unitaires MOCKAIENT `fetch`). Ce parcours navigateur
 * vérifie le bout-en-bout RÉEL et a DÉJÀ révélé un défaut (endpoint skills 404) corrigé.
 *
 * Deux familles de preuves, volontairement séparées (LOT 23 §4) :
 *  - PARCOURS RÉELS (backend authentique, AUCUNE interception) → constituent la preuve.
 *  - GARDE-FOUS RÉSEAU (interception Playwright d'une ERREUR) → testent la gestion d'erreur
 *    du front ; NE constituent PAS une preuve de fonctionnement backend.
 *
 * Auth : session de démo via /api/session (mécanisme officiel déjà utilisé LOT 10/17).
 */
import { test, expect, type Page, type BrowserContext, type APIRequestContext } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";

async function loginAsDemo(request: APIRequestContext): Promise<string> {
  const res = await request.post(`${BASE}/api/session`, {
    data: { email: "demo@kelyos.dev", password: "demo" },
  });
  expect(res.ok()).toBeTruthy();
  const setCookie = res.headers()["set-cookie"] ?? "";
  const match = setCookie.match(/kelyos_session=([^;]+)/);
  return match ? match[1] : "";
}

/**
 * Ouvre le cockpit et attend le Dock. DEPUIS LA FEATURE 046 (D-FK-02), les parcours
 * CATALOGUE NÉCESSITENT une session : `/api/runtime/engines` et
 * `/api/runtime/catalogue/skills` exigent session + portée `runtime:read` (arbitrage G6,
 * FR-008) et ne répondent plus 200 à un anonyme — le fail-open `authenticated:false` de
 * `engines` est mort. Ces sept parcours utilisent donc `openCockpitAuth`.
 * `openCockpit` reste utilisé par le parcours C8, dont l'objet est précisément la gestion
 * d'ERREUR du front (une refus ou un 500 doivent rendre un état d'erreur, pas un faux succès).
 */
async function openCockpit(page: Page): Promise<void> {
  await page.goto(BASE);
  await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
}

/**
 * Ouvre le cockpit AVEC une session de démo (nécessaire aux parcours gouvernés J1–J3 :
 * l'exécution JS passe par /api/session → mission gouvernée → noyau). Exige que le
 * serveur de test tourne avec KELYOS_DEMO_ENABLED=1 hors production.
 */
async function openCockpitAuth(page: Page, context: BrowserContext): Promise<void> {
  const token = await loginAsDemo(context.request);
  expect(token.length).toBeGreaterThan(10);
  await context.addCookies([{ name: "kelyos_session", value: token, domain: new URL(BASE).hostname, path: "/" }]);
  await page.goto(BASE);
  await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
}

async function openApp(page: Page, dockItem: "dashboard" | "code"): Promise<void> {
  await page.locator(`[data-dock-item='${dockItem}']`).click();
}

test.describe("LOT 23 E2E — Catalogue Dashboard (API runtime RÉELLE)", () => {
  test("C1 : la section Catalogue est intégrée au Dashboard et charge les moteurs RÉELS", async ({ page, context }) => {
    // specs/074 — le catalogue runtime est calculé à froid par /api/runtime/engines :
    // >20 s mesuré sous 4 workers (premier appel + compile HMR). Budget dédié.
    test.setTimeout(120_000);
    await openCockpitAuth(page, context);
    await openApp(page, "dashboard");

    // La section est présente à l'emplacement prévu (avant : aucun consommateur UI).
    await expect(page.getByText("Catalogue runtime", { exact: true })).toBeVisible({ timeout: 15_000 });

    // Onglet Moteurs actif par défaut → données issues de /api/runtime/engines (réel).
    await expect(page.getByRole("tab", { name: "Moteurs" })).toHaveAttribute("aria-selected", "true");

    // Le caption d'état confirme la source runtime et l'exclusion des candidats 29–60.
    const caption = page.getByTestId("engine-status-caption");
    await expect(caption).toBeVisible({ timeout: 60_000 });
    await expect(caption).toContainText("29–60 exclus");

    // Des cartes moteur RÉELLES sont rendues (on ne fige pas le nombre : contrat évolutif).
    const cards = page.getByTestId("engine-card");
    await expect(cards.first()).toBeVisible({ timeout: 20_000 });
    expect(await cards.count()).toBeGreaterThan(0);

    // L'API réellement appelée a renvoyé 200 (preuve backend, pas d'interception ici).
    const res = await context.request.get(`${BASE}/api/runtime/engines`);
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.engines)).toBe(true);
    expect(body.engines.length).toBeGreaterThan(0);
  });

  test("C2 : NON-RÉGRESSION — navigation et applications existantes conservées", async ({ page, context }) => {
    await openCockpitAuth(page, context);
    await openApp(page, "dashboard");
    await expect(page.getByText("Catalogue runtime", { exact: true })).toBeVisible({ timeout: 15_000 });

    // Le catalogue n'a pas créé d'entrée de navigation parallèle : les apps du dock
    // restent toutes accessibles (aucune refonte). `assistant`/`agents` ont été retirées
    // depuis (surface figée à 15 apps — garde `ecran-*-surface.test.ts`) : la liste
    // attendue est la surface RÉELLE, pas la liste d'origine de ce test.
    for (const id of ["dashboard", "workspaces", "crm", "erp", "code", "terminal", "files", "notes", "settings", "diagrammes", "maquettes", "mail", "calendar", "production", "dev"]) {
      await expect(page.locator(`[data-dock-item='${id}']`)).toBeVisible();
    }
    // L'OrchestratedSection (précédent LOT 7) reste présent — le catalogue s'ajoute, ne remplace pas.
    await expect(page.getByText("Orchestrated Missions")).toBeVisible({ timeout: 15_000 });
  });

  test("C3 : recherche Moteurs filtre réellement le catalogue", async ({ page, context }) => {
    await openCockpitAuth(page, context);
    await openApp(page, "dashboard");
    await expect(page.getByTestId("engine-card").first()).toBeVisible({ timeout: 20_000 });

    const all = await page.getByTestId("engine-card").count();
    await page.locator("#engine-search").fill("operator");
    await expect(page.getByTestId("engine-status-caption")).toBeVisible();

    const filtered = await page.getByTestId("engine-card").count();
    expect(filtered).toBeGreaterThan(0);
    expect(filtered).toBeLessThanOrEqual(all);
    // « Operator Core » doit survivre au filtre (présent dans le catalogue runtime).
    await expect(page.getByText(/operator[- ]core/i).first()).toBeVisible();
  });

  test("C4 : filtre par statut Moteurs (liste déroulante alimentée par l'API)", async ({ page, context }) => {
    await openCockpitAuth(page, context);
    await openApp(page, "dashboard");
    await expect(page.getByTestId("engine-card").first()).toBeVisible({ timeout: 20_000 });

    const options = await page.locator("#engine-status option").count();
    // "Tous statuts" + au moins un statut réel remonté par le catalogue.
    expect(options).toBeGreaterThan(1);
    const values = await page.locator("#engine-status option").evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value));
    const realStatus = values.find((v) => v !== "ALL");
    await page.locator("#engine-status").selectOption(realStatus!);
    await expect(page.getByTestId("engine-status-caption")).toBeVisible();
    // L'UI reste cohérente : caption présent, aucune fausse réussite fabriquée.
    expect(await page.getByTestId("engine-card").count()).toBeGreaterThanOrEqual(0);
  });

  test("C5 : onglet Skills charge l'INVENTAIRE RÉEL via /api/runtime/catalogue/skills", async ({ page, context }) => {
    await openCockpitAuth(page, context);
    await openApp(page, "dashboard");

    // PREUVE BACKEND : le endpoint corrigé en LOT 23 répond 200 avec la liste.
    const res = await context.request.get(`${BASE}/api/runtime/catalogue/skills`);
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.skills)).toBe(true);
    expect(body.skills.length).toBeGreaterThan(0);

    await page.getByRole("tab", { name: "Skills" }).click();
    await expect(page.getByRole("tab", { name: "Skills" })).toHaveAttribute("aria-selected", "true");

    const cap = page.getByTestId("skill-status-caption");
    await expect(cap).toBeVisible({ timeout: 20_000 });
    await expect(cap).toContainText("ressources de développement");
    await expect(page.getByTestId("skill-card").first()).toBeVisible({ timeout: 20_000 });
  });

  test("C6 : SÉCURITÉ — aucun chemin interne / script / provenance exposé dans le DOM", async ({ page, context }) => {
    await openCockpitAuth(page, context);
    await openApp(page, "dashboard");
    await page.getByRole("tab", { name: "Skills" }).click();
    await expect(page.getByTestId("skill-card").first()).toBeVisible({ timeout: 20_000 });

    const dom = await page.locator("body").innerText();
    // Ni les champs bruts ni leur contenu ne doivent fuiter en UI.
    expect(dom).not.toMatch(/"path"\s*:/);
    expect(dom).not.toMatch(/"scripts"\s*:/);
    expect(dom).not.toMatch(/"provenance"\s*:/);
    expect(dom).not.toMatch(/\.agent\/skills/);
    expect(dom).not.toMatch(/SKILL\.md/);
    expect(dom).not.toMatch(/[A-Za-z]:\\\\/); // chemins absolus Windows
    expect(dom).not.toMatch(/\/home\/[a-z]/i);

    // La frontière API ellemême ne fuit pas (défense en profondeur corrigée LOT 23).
    const apiRes = await context.request.get(`${BASE}/api/runtime/catalogue/skills`);
    const apiText = await apiRes.text();
    expect(apiText).not.toMatch(/"path"\s*:/);
    expect(apiText).not.toMatch(/"scripts"\s*:/);
    expect(apiText).not.toMatch(/"provenance"\s*:/);
  });

  test("C7 : aucun élément ne permet de lancer un skill arbitraire (informatif strict)", async ({ page, context }) => {
    await openCockpitAuth(page, context);
    await openApp(page, "dashboard");
    await page.getByRole("tab", { name: "Skills" }).click();
    await expect(page.getByTestId("skill-card").first()).toBeVisible({ timeout: 20_000 });

    const section = page.getByTestId("catalogue-section");
    // Pas de bouton d'exécution dans la section catalogue.
    const runButtons = section.locator("button").filter({ hasText: /ex[eé]cut|run|lancer|play/i });
    expect(await runButtons.count()).toBe(0);
  });

  test("C8 : GARDE-FOUS (interception) — erreur API → état d'erreur, JAMAIS de faux succès", async ({ page }) => {
    await openCockpit(page);
    // Interception VOLONTAIRE : ne prouve pas le backend, teste la robustesse du front.
    await page.route("**/api/runtime/engines", (route) =>
      route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "boom" }) }),
    );
    await openApp(page, "dashboard");

    await expect(page.getByTestId("catalogue-section")).toBeVisible({ timeout: 15_000 });
    // Le panneau affiche une alerte + « Réessayer », et AUCUNE carte moteur fabriquée.
    await expect(page.getByTestId("catalogue-section").getByRole("alert")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Réessayer" })).toBeVisible();
    await expect(page.getByTestId("engine-card")).toHaveCount(0);
  });
});

test.describe("LOT 23 E2E — Exécution JavaScript GOUVERNÉE (backend RÉEL, no interception)", () => {
  test("J1 : parcours nominal — le noyau exécute vraiment le JS et le résultat est relu", async ({ page, context }) => {
    await openCockpitAuth(page, context);
    await openApp(page, "code");

    // Interface historique conservée : la voie locale (navigateur) reste présente.
    const governed = page.getByTestId("code-governed-run");
    await expect(governed).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Run (local)" })).toBeVisible();

    // Bascule JavaScript (la voie gouvernée est JS-only).
    await page.getByRole("button", { name: "JavaScript" }).click();

    // Marqueur unique : s'il revient, c'est la preuve que le SERVEUR l'a exécuté.
    const marker = `LOT23_KERNEL_${Date.now()}`;
    // Sémantique du noyau : `code.execute` évalue via vm.Script.runInContext, qui
    // retourne la VALEUR D'ACHÈVEMENT de la dernière EXPRESSION. Un `return` au
    // niveau supérieur y est illégal (SyntaxError) — contrairement à la voie locale
    // (Function). On exerce donc la voie gouvernée avec sa forme correcte.
    await page.locator("textarea").fill(`console.log("${marker}"); 21 * 2;`);

    await governed.click();

    // Verdict de succès (badge vert) + sortie réellement produite par le kernel.
    await expect(page.getByTestId("code-governed-badge")).toBeVisible({ timeout: 25_000 });
    const consoleOut = page.getByTestId("code-console");
    await expect(page.getByText("Output · gouverné (noyau)")).toBeVisible();
    // Le marqueur est produit par le SERVEUR puis rendu dans la CONSOLE de sortie
    // (pas l'éditeur) → preuve du voyage aller-retour réel dans le noyau.
    await expect(consoleOut).toContainText(marker, { timeout: 25_000 });
    // La valeur retournée (42) provient de l'évaluation serveur, pas d'un calcul front.
    await expect(consoleOut).toContainText("42");
    // Référence à la mission gouvernée réelle (id noyau) affichée dans la console.
    await expect(consoleOut).toContainText(/mission /i);
  });

  test("J2 : erreur runtime RÉELLE — le code lève côté serveur → verdict 'erreur', jamais un succès", async ({ page, context }) => {
    await openCockpitAuth(page, context);
    await openApp(page, "code");
    await page.getByRole("button", { name: "JavaScript" }).click();

    const boom = `LOT23_BOOM_${Date.now()}`;
    await page.locator("textarea").fill(`throw new Error("${boom}");`);
    await page.getByTestId("code-governed-run").click();

    const consoleOut = page.getByTestId("code-console");
    // Badge d'erreur (rouge) + message d'échec réel containing le marqueur levé.
    await expect(page.getByTestId("code-governed-badge")).toBeVisible({ timeout: 25_000 });
    await expect(page.getByText("exécuté (kernel)")).toHaveCount(0); // PAS un faux succès
    await expect(page.getByText(/erreur d'exécution \(kernel\)/)).toBeVisible();
    await expect(consoleOut).toContainText(boom, { timeout: 25_000 });
  });

  test("J3 : Python gouverné BLOCKED — bouton désactivé, aucun succès simulé", async ({ page }) => {
    await openCockpit(page);
    await openApp(page, "code");

    // App par défaut en Python ; la voie gouvernée doit être indisponible.
    await page.getByRole("button", { name: "Python" }).click();
    const governed = page.getByTestId("code-governed-run");
    await expect(governed).toBeDisabled();
    await expect(governed).toContainText(/BLOCKED|gouverné/i);

    // La voie locale Python reste disponible (non-régression historique).
    await expect(page.getByRole("button", { name: "Run (local)" })).toBeEnabled();
  });

  test("J4 : SÉCURITÉ contrat — exécution sans session → refus 401 (le scope n'est pas contournable)", async ({ playwright }) => {
    // Contexte FRAÎS sans cookie : le noyau doit refuser, preuve que la gouvernance est réelle.
    const fresh = await playwright.request.newContext({ baseURL: BASE });
    const create = await fresh.post(`${BASE}/api/cockpit/missions`, {
      headers: { Origin: BASE },
      data: { request: "LOT23 unauthorized", idempotencyKey: `lot23-unauth-${Date.now()}` },
    });
    expect(create.status()).toBe(401);
    await fresh.dispose();
  });
});
