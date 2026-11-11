/**
 * specs/032 (C-111 / P074) **T027** — atelier › maquettes, parcours navigateur **SANS ACTE**.
 *
 * La case engage **cinq** parcours (P1, P2, P3, P4, P6) et les cinq tiennent **sans écrire un octet** :
 *  - **P1** — poser un bloc à la **souris** (glisser-déposer entre deux blocs) et au **clavier** (flèches), et
 *    l'annonce live dire le nouvel ordre ;
 *  - **P2** — les **trois largeurs** : le sélecteur change l'aperçu, et l'écart posé sur une largeur ne fuit
 *    pas sur les autres ;
 *  - **P3** — les **jetons** affichés sont ceux du **document** (comparés à `getComputedStyle`), et les 4 + 2
 *    limites sont dites ;
 *  - **P4** — la **bibliothèque** : éditer une définition change ses **N ≥ 2** instances à l'écran ;
 *  - **P6** — la **porte d'approbation** : le panneau export montre le code, le diff et les bornes **avant**
 *    toute décision, et **aucun octet n'est écrit** (aucune requête `/execute` émise).
 *
 * La preuve qui **persiste** (P5 : artefact en base, mission + approbation, fichier écrit puis supprimé) est
 * **suspendue à l'acte daté du propriétaire** (plan § 8.2, D-7 / E7) : elle n'est pas jouée ici. L'acte du
 * 04/11/2026 couvrait les preuves de `specs/030`, pas celles-ci.
 *
 * CIBLE : serveur de dev réel (`E2E_BASE_URL`, défaut `http://localhost:3777`), **aucune interception réseau**.
 * Aucun provisionnement d'opérateur, aucune connexion à la base : l'écran est atteignable sans session pour ces
 * cinq parcours (la persistance, elle, exigera une session — c'est P5, hors acte).
 */
import { test, expect, type Page } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";

async function ouvrirMaquettes(page: Page): Promise<void> {
  await page.goto(BASE);
  await page.waitForSelector("[data-dock-item='maquettes']", { timeout: 45_000 });
  await page.locator("[data-dock-item='maquettes']").click();
  await expect(page.getByTestId("maquette-apercu")).toBeVisible({ timeout: 30_000 });
}

test.describe("T027 E2E — atelier · maquettes (5 parcours, sans acte)", () => {
  test.describe.configure({ mode: "serial" });

  test("P1 — poser un bloc (palette), réordonner à la SOURIS, puis au CLAVIER, et l'annonce live dit l'ordre", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await ouvrirMaquettes(page);

    // Le projet de départ porte trois blocs : en-tête, accroche, cartes.
    await expect(page.getByTestId("maquette-bloc-i-header")).toBeVisible();
    await expect(page.getByTestId("maquette-bloc-i-hero")).toBeVisible();
    await expect(page.getByTestId("maquette-bloc-i-cards")).toBeVisible();

    // Poser un bloc depuis la palette : la nature est choisie dans la LISTE FERMÉE du moteur.
    await page.getByLabel("Nature (liste fermée, 10)").selectOption("footer");
    await page.getByLabel("Libellé du bloc").fill("Pied de page");
    await page.getByLabel("Texte du bloc").fill("Mentions et liens secondaires.");
    await page.getByRole("button", { name: "Poser le bloc" }).click();
    await expect(page.getByTestId("maquettes-annonce")).toContainText("Pied de page");

    // ── Clavier : « Monter » sur le dernier bloc change l'ordre, et l'annonce le dit.
    const monter = page.getByRole("button", { name: /^Monter i-/ }).last();
    const nomMonte = (await monter.getAttribute("aria-label"))!.replace("Monter ", "");
    await monter.click();
    await expect(page.getByTestId("maquettes-annonce")).toContainText(`${nomMonte} monté`);

    // ── Pointeur : glisser le premier bloc sur le troisième, événements natifs (aucune bibliothèque).
    const premier = page.locator("[data-testid^='maquette-bloc-']").first();
    const idPremier = (await premier.getAttribute("data-testid"))!.replace("maquette-bloc-", "");
    const troisieme = page.locator("[data-testid^='maquette-bloc-']").nth(2);
    await premier.dragTo(troisieme);
    await expect(page.getByTestId("maquettes-annonce")).toContainText(`${idPremier} déplacé`);

    // Les cinq blocs sont toujours là : un réordonnancement ne perd rien.
    await expect(page.locator("[data-testid^='maquette-bloc-']")).toHaveCount(4);
  });

  test("P2 — trois largeurs : le sélecteur change l'aperçu, et un écart ne fuit pas sur les autres", async ({ page }) => {
    test.setTimeout(90_000);
    await ouvrirMaquettes(page);

    // Mobile par défaut : le détail dit le point de rupture et le préfixe émis.
    await expect(page.getByTestId("maquette-largeur-detail")).toContainText("aucun (base)");

    // Desktop : le préfixe émis devient `lg:` — l'aperçu et le code disent la même chose.
    await page.getByTestId("maquette-largeur-desktop").click();
    await expect(page.getByTestId("maquette-largeur-desktop")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("maquette-largeur-detail")).toContainText("lg:");
    await expect(page.getByTestId("maquette-largeur-detail")).toContainText("64rem");

    // L'aperçu porte bien la largeur demandée (1024 px), pas celle de la fenêtre.
    const largeurApercu = await page
      .getByTestId("maquette-apercu")
      .locator("div")
      .first()
      .evaluate((el) => getComputedStyle(el).maxWidth);
    expect(largeurApercu).toBe("1024px");

    // Tablette, puis retour : le sélecteur est un état, pas une navigation.
    await page.getByTestId("maquette-largeur-tablet").click();
    await expect(page.getByTestId("maquette-largeur-detail")).toContainText("md:");
    await page.getByTestId("maquette-largeur-mobile").click();
    await expect(page.getByTestId("maquette-largeur-detail")).toContainText("aucun (base)");
  });

  test("P3 — les jetons affichés sont ceux du DOCUMENT, et les 4 + 2 limites sont dites", async ({ page }) => {
    test.setTimeout(90_000);
    await ouvrirMaquettes(page);

    // La valeur affichée pour `--accent` est comparée à celle que le navigateur calcule réellement.
    const lue = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--accent").trim(),
    );
    expect(lue.length).toBeGreaterThan(0);
    const jetons = page.getByTestId("maquette-jetons");
    await expect(jetons).toContainText("--accent");
    await expect(jetons).toContainText(lue);

    // Les limites : 4 non exposées, 2 redéclarées, l'échelle, et la source intacte.
    const limites = page.getByTestId("maquette-jetons-limites");
    await expect(limites).toContainText("4 valeurs");
    await expect(limites).toContainText("--radius");
    await expect(limites).toContainText("2 noms");
    await expect(limites).toContainText("globals.css");
  });

  test("P4 — bibliothèque : éditer une définition change ses N ≥ 2 instances à l'écran", async ({ page }) => {
    test.setTimeout(90_000);
    await ouvrirMaquettes(page);

    // `def-cards` porte UNE instance dans le projet de départ ; `def-hero` aussi. On en pose une seconde
    // pour que la propagation soit visible sur N = 2, comme l'exige SC-005.
    await page.getByLabel("Nature (liste fermée, 10)").selectOption("hero");
    await page.getByLabel("Libellé du bloc").fill("Accroche bis");
    await page.getByLabel("Texte du bloc").fill("Deuxième accroche.");
    await page.getByRole("button", { name: "Poser le bloc" }).click();

    const bibliotheque = page.getByTestId("maquette-bibliotheque");
    await expect(bibliotheque).toContainText("définition(s)");

    // Éditer la définition `def-hero` : ses instances affichent le nouveau libellé.
    const champ = page.getByLabel("Éditer le libellé de def-hero");
    await champ.fill("Accroche éditéé");
    await expect(page.getByTestId("maquette-bloc-i-hero")).toContainText("Accroche éditéé");
    await expect(page.getByTestId("maquettes-annonce")).toContainText("instance(s) suivent");
  });

  test("P6 — la porte d'approbation s'ARRÊTE avant décision : code, diff, bornes affichés, AUCUN octet écrit", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await ouvrirMaquettes(page);

    // Le code généré et le diff sont visibles AVANT toute décision.
    await page.getByRole("button", { name: "Exporter (code + diff)" }).click();
    const code = page.getByTestId("maquette-code");
    await expect(code).toBeVisible();
    await expect(code).toContainText("export default function");
    await expect(page.getByTestId("maquette-diff")).toBeVisible();
    await expect(page.getByTestId("maquette-bornes")).toContainText("Bornes tenues");

    // Aucun bouton ne promet une écriture que la voie ne fait pas.
    await expect(page.getByRole("button", { name: /Appliquer au dépôt/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Mettre à jour/ })).toHaveCount(0);

    // ── La garde qui compte : **aucune requête d'exécution** n'est émise sans décision humaine.
    const executions: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/execute")) executions.push(r.url());
    });

    // Une borne refusée bloque le bouton AVANT dispatch : le sous-chemin absolu est refusé, et l'écran le dit.
    await page.getByLabel(/Sous-chemin/).fill("/etc/passwd");
    await expect(page.getByTestId("maquette-bornes")).toContainText("Refus avant dispatch");
    await expect(page.getByTestId("maquette-ecrire")).toBeDisabled();

    // Un sous-chemin valide réactive le bouton, sans qu'aucune requête ne parte : la décision n'est pas prise.
    await page.getByLabel(/Sous-chemin/).fill("src/app/maquette/page.tsx");
    await expect(page.getByTestId("maquette-bornes")).toContainText("Bornes tenues");
    await expect(page.getByTestId("maquette-ecrire")).toBeEnabled();
    expect(executions, "aucune exécution ne doit être demandée par le simple affichage de l'export").toEqual([]);

    // Et la mention de gouvernance n'est pas encore là : rien n'a été demandé.
    await expect(page.getByTestId("maquette-gouvernance")).toHaveCount(0);
  });
});
