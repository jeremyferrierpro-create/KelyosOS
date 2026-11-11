/**
 * specs/030 (C-109 / P073) **T026** — atelier › diagrammes, parcours navigateur (P1 de la case).
 *
 * La case : « ouvrir → gabarit → rendre → **corriger une faute** → enregistrer → recharger », plus les
 * deux gestes que seul un navigateur peut prouver : le **PNG** (couture `new Image()` → `drawImage` →
 * `toBlob`, T022, volontairement hors du module pur) et la **cloison** (le voisin ne voit pas l'artefact).
 *
 * CIBLE RÉELLE : serveur de dev + base réelle, **aucune interception réseau**. Ce que les 271 tests du
 * socle ne peuvent pas dire :
 *  - que le `<img>` de la figure porte bien les dimensions **du canevas du moteur** et non celles de la
 *    fenêtre (l'attente est recalculée ici par `renderDiagram`, pas recopiée d'un log) ;
 *  - qu'un clic sur « Exporter PNG » produit **un fichier non vide** — `png.test.ts` prouve le calcul,
 *    seul le navigateur prouve la rastérisation ;
 *  - que la nature `diagram` **passe en base** (le `CHECK` absent est rejoué en T024, pas supposé) et que
 *    le contenu relu est octet pour octet le texte de la `textarea`.
 *
 * La correction de faute est jugée **avant et après** : la liste `atelier-errors` doit nommer le code et
 * sa position (`SHAPE_UNCLOSED`, ligne et colonne), puis disparaître quand la source est réparée. Un
 * écran qui rendrait « rien » sur une source fausse serait la faute que la case cherche.
 *
 * ACTE DE BASE : ce fichier **écrit** dans la base de l'atelier (artefacts + tenants éphémères, résidu
 * vérifié à 0 en `afterAll`). Il n'est donc joué qu'après la confirmation **datée** du propriétaire.
 */
import path from "node:path";
import { statSync } from "node:fs";
import {
  test,
  expect,
  request as apiRequest,
  type APIRequestContext,
  type BrowserContext,
  type Download,
  type Page,
} from "@playwright/test";
import * as dotenv from "dotenv";
import { and, eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured, kernelTenants } from "@/lib/db";
import { artifacts } from "@/lib/db/schema";
import { provisionRealUser } from "@/lib/kernel/identities";
import { renderDiagram } from "@/lib/atelier/diagrams/render";
import { DIAGRAM_TEMPLATES } from "@/lib/atelier/diagrams/templates";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "t026-atelier-2026";

/** `mission:read` + `mission:write` = la voie `/api/artifacts` (T017) ; `project:read` = la relecture (T018). */
const SCOPES = ["identity:read", "mission:read", "mission:write", "project:read"];

interface Actor {
  tenantId: string;
  token: string;
  api: APIRequestContext;
}

async function actor(email: string, slug: string, label: string): Promise<Actor> {
  const user = await provisionRealUser({ email, password: PASSWORD, tenantSlug: slug, label, scopes: SCOPES });
  const bootstrap = await apiRequest.newContext({ baseURL: BASE });
  let token = "";
  try {
    const login = await bootstrap.post("/api/auth/login", { data: { email, password: PASSWORD } });
    token = (login.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1] ?? "";
    if (!login.ok() || token.length < 10) {
      throw new Error(`session réelle refusée → ${login.status()} ${(await login.text()).slice(0, 300)}`);
    }
  } finally {
    await bootstrap.dispose();
  }
  const api = await apiRequest.newContext({
    baseURL: BASE,
    extraHTTPHeaders: { cookie: `kelyos_session=${token}` },
  });
  return { tenantId: user.tenantId, token, api };
}

async function ouvrirAtelier(page: Page, context: BrowserContext, who: Actor): Promise<void> {
  await context.addCookies([{ name: "kelyos_session", value: who.token, domain: new URL(BASE).hostname, path: "/" }]);
  await page.goto(BASE);
  await page.waitForSelector("[data-dock-item='diagrammes']", { timeout: 30_000 });
  await page.locator("[data-dock-item='diagrammes']").click();
  await expect(page.getByTestId("atelier-root")).toBeVisible({ timeout: 20_000 });
}

/** Ce que la voie `/api/artifacts` a réellement écrit pour ce tenant, par titre. */
async function ligneEnBase(tenantId: string, titre: string) {
  const db = getDb();
  const [row] = await db
    .select({
      id: artifacts.id,
      type: artifacts.type,
      content: artifacts.content,
      filePath: artifacts.filePath,
      checksum: artifacts.checksum,
      version: artifacts.version,
      metadata: artifacts.metadata,
    })
    .from(artifacts)
    .where(and(eq(artifacts.tenantId, tenantId), eq(artifacts.title, titre)));
  return row ?? null;
}

const TITRE = `t026-flux-${Date.now().toString(36)}`;
/** Le gabarit réellement livré par le moteur — et sa source réellement rendue. */
const GABARIT = DIAGRAM_TEMPLATES.find((t) => t.id === "flux-devis")!;
const RENDU_ATTENDU = renderDiagram(GABARIT.source);

test.describe("T026 E2E — atelier · diagrammes (gabarit, refus nommé, enregistrement, PNG, cloison)", () => {
  test.describe.configure({ mode: "serial" });

  let who: Actor;
  let voisin: Actor;

  test.beforeAll(async () => {
    dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
    if (!isDatabaseConfigured()) {
      throw new Error("DATABASE_URL absent : la preuve navigateur ne peut pas provisionner d'opérateur.");
    }
    const stamp = Date.now().toString(36);
    who = await actor(`t026-atelier-${stamp}@e2e.test`, `t026-atelier-${stamp}`, "Opérateur E2E T026");
    voisin = await actor(`t026-voisin-${stamp}@e2e.test`, `t026-voisin-${stamp}`, "Voisin E2E T026");
  });

  test.afterAll(async () => {
    for (const un of [who, voisin]) {
      await un?.api?.dispose();
      if (un?.tenantId) {
        const db = getDb();
        await db.delete(kernelTenants).where(eq(kernelTenants.id, un.tenantId));
        const reste = await db.select({ id: artifacts.id }).from(artifacts).where(eq(artifacts.tenantId, un.tenantId));
        expect(reste, `résidu d'artefacts après suppression du tenant ${un.tenantId}`).toEqual([]);
      }
    }
  });

  test("gabarit → rendu aux dimensions du moteur → faute nommée → correction → enregistrer → recharger → base", async ({
    page,
    context,
  }) => {
    // Budget de parcours, pas de geste : ce jeu écrit un artefact réel, relit la liste, puis demande une
    // rastérisation navigateur — et le premier rendu de l'écran en `next dev` est compté dans le même
    // temps. Mesuré (`log/v9-g7-e2e-atelier.log`) : l'attente du `download` expirait à 30 s alors que les
    // six étapes précédentes venaient seulement de se terminer.
    test.setTimeout(150_000);
    expect(RENDU_ATTENDU.ok, "le gabarit de la preuve doit se rendre hors navigateur").toBeTruthy();
    await ouvrirAtelier(page, context, who);

    // ── 1. Gabarit LU depuis le moteur, choisi par sa valeur réelle (aucune source recopiée dans le test).
    await page.getByTestId("atelier-template").selectOption(GABARIT.id);
    const source = page.getByTestId("atelier-source");
    await expect(source).toHaveValue(GABARIT.source);

    // ── 2. Rendu : l'`<img>` porte les dimensions **du canevas du moteur**, pas celles de la fenêtre.
    const figure = page.getByTestId("atelier-render");
    await expect(figure).toBeVisible({ timeout: 15_000 });
    const image = page.getByTestId("atelier-img");
    if (RENDU_ATTENDU.ok) {
      await expect(image).toHaveAttribute("width", String(RENDU_ATTENDU.canvas.width));
      await expect(image).toHaveAttribute("height", String(RENDU_ATTENDU.canvas.height));
    }

    // ── 3. Faute : la liste nomme le code, la ligne et la colonne ; le rendu a déserté.
    const fautive = `${GABARIT.source}\nZ[`;
    const renduFautif = renderDiagram(fautive);
    await source.fill(fautive);
    const erreurs = page.getByTestId("atelier-errors");
    await expect(erreurs).toBeVisible({ timeout: 15_000 });
    if (!renduFautif.ok) {
      const premier = renduFautif.diagnostics[0]!;
      await expect(erreurs).toContainText(premier.code);
      await expect(erreurs).toContainText(`ligne ${premier.ligne}`);
      await expect(erreurs).toContainText(`colonne ${premier.colonne}`);
    }
    await expect(page.getByTestId("atelier-render")).toHaveCount(0);

    // ── 4. Correction : la même source réparée rend de nouveau, et la liste d'erreurs disparaît.
    await source.fill(GABARIT.source);
    await expect(erreurs).toHaveCount(0);
    await expect(page.getByTestId("atelier-render")).toBeVisible();

    // ── 5. Enregistrer, puis RECHARGER : la liste vient du serveur, pas de la mémoire de l'écran.
    await page.getByTestId("atelier-titre").fill(TITRE);
    await page.getByTestId("atelier-action-save").click();
    await expect(page.getByTestId("atelier-notice")).toContainText("Enregistré", { timeout: 20_000 });

    await page.getByTestId("atelier-action-reload").click();
    await expect(page.getByTestId("atelier-artefacts")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("atelier-artefacts")).toContainText(TITRE);

    // ── 6. La base, jugée en SQL : type `diagram`, contenu = la textarea, checksum posé.
    const relu = await ligneEnBase(who.tenantId, TITRE);
    expect(relu, "l'artefact est écrit en base, pas seulement affiché").not.toBeNull();
    expect(relu!.type).toBe("diagram");
    expect(relu!.content).toBe(GABARIT.source);
    expect(String(relu!.filePath)).toMatch(/^atelier\//);
    expect(String(relu!.checksum)).toHaveLength(64);
    // La nature est portée par les clés **déclarées** du contrat (mesure T016 : le reste est retiré).
    expect((relu!.metadata as Record<string, unknown>)?.language).toBe("mermaid");

    // ── 7 et 8 (les deux exports) sont **un autre parcours** : `Exporter PNG` est la couture
    //    navigateur que `png.test.ts` ne peut pas voir, et un export qui bloque ne doit pas affamer
    //    les six étapes ci-dessus — mesuré, c'est exactement ce qui arrivait avec le budget partagé.
    console.log("T026 · parcours A terminé (gabarit → refus → correction → enregistrer → recharger → base).");
  });

  /**
   * Les deux exports, jugés là où ils n'existent que l'un et l'autre : dans une fenêtre. Le PNG est la
   * couture `Image` → `drawImage` → `toBlob` de `png.ts` (le calcul des dimensions et les refus sont
   * déjà joués hors fenêtre, `png.test.ts`) ; le SVG est le **même texte** que celui affiché.
   */
  test("les deux exports sortent du navigateur : PNG rastérisé et SVG texte", async ({ page, context }) => {
    test.setTimeout(120_000);
    const journal: string[] = [];
    page.on("pageerror", (e) => journal.push(`pageerror : ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error" || m.type() === "warning") journal.push(`${m.type()} : ${m.text().slice(0, 200)}`);
    });

    await ouvrirAtelier(page, context, who);
    await page.getByTestId("atelier-template").selectOption(GABARIT.id);
    await expect(page.getByTestId("atelier-render")).toBeVisible({ timeout: 20_000 });
    // L'image affichée et l'export partent de la **même** URL de données : si elle ne se charge pas à
    // l'écran, l'export ne peut pas réussir non plus. L'état de l'image est donc mesuré, pas supposé.
    const etatImage = await page.getByTestId("atelier-img").evaluate((el) => {
      const img = el as HTMLImageElement;
      return { complete: img.complete, naturelle: img.naturalWidth, longueur: img.src.length, debut: img.src.slice(0, 70) };
    });
    console.log(`T026 · image à l'écran : ${JSON.stringify(etatImage)}`);

    /** Un clic d'export qui ne produit rien se **raconte** : écran + navigateur, pas un « timeout » sec. */
    const exporte = async (action: string, suffixe: RegExp): Promise<Download> => {
      const bouton = page.getByTestId(action);
      // Le dock (`fixed bottom-2 z-[110]`, src/components/os/Dock.tsx) est une **surcouche qui grossit
      // sous le pointeur** : le scroll minimal de Playwright laisse le bouton dans sa bande (mesuré :
      // rangée à 631 px pour une bande qui remonte à ~606 px dans une fenêtre de 720). L'écran réserve
      // `pb-36` : un opérateur qui défile jusqu'en bas voit la rangée au-dessus de la bande. Le jeu
      // centre donc l'élément, comme le ferait la main, et exige ensuite le **vrai** binaire.
      await bouton.evaluate((el) => el.scrollIntoView({ block: "center", inline: "nearest" }));
      const geometrie = await bouton.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const scroller = el.closest("[data-testid='atelier-root']");
        const w = scroller?.getBoundingClientRect();
        return {
          bouton: `${Math.round(r.top)}→${Math.round(r.bottom)} × ${Math.round(r.left)}→${Math.round(r.right)}`,
          fenetre: w ? `${Math.round(w.top)}→${Math.round(w.bottom)}` : "hors fenêtre",
          defile: scroller
            ? `${(scroller as HTMLElement).scrollTop} dans ${scroller.clientHeight}/${scroller.scrollHeight}, bas ${getComputedStyle(scroller).paddingBottom}`
            : "aucun défilement",
          viewport: window.innerHeight,
        };
      });
      const attend = page.waitForEvent("download", { timeout: 25_000 }).catch(() => null);
      let clicBloque: string | null = null;
      try {
        await bouton.click({ timeout: 12_000 });
      } catch (e) {
        clicBloque = e instanceof Error ? e.message.split("\n").filter((l) => /Timeout|intercepts|not visible|not stable|outside/.test(l)).join(" ").slice(0, 300) : String(e);
      }
      const download = await attend;
      if (download === null || clicBloque !== null) {
        const refus = page.getByTestId("atelier-error-global");
        const dit = (await refus.count()) > 0 ? await refus.innerText() : "aucun refus affiché à l'écran";
        throw new Error(
          `aucun téléchargement pour ${action} · géométrie ${JSON.stringify(geometrie)} · clic : ${clicBloque ?? "accepté"} · ` +
            `écran : ${dit} · navigateur : ${journal.slice(-8).join(" | ") || "aucun message"}`,
        );
      }
      expect(download.suggestedFilename(), action).toMatch(suffixe);
      return download;
    };

    const png = await exporte("atelier-action-png", /\.png$/);
    const fichier = await png.path();
    if (fichier === null) throw new Error("aucun fichier produit : le PNG n'a pas été téléchargé");
    const taille = statSync(fichier).size;
    expect(taille, "un PNG de 0 octet est une fausse réussite").toBeGreaterThan(100);

    await exporte("atelier-action-svg", /\.svg$/);
    console.log(`T026 · parcours B terminé, PNG de ${taille} octets.`);
  });

  test("le voisin ne voit pas l'artefact, et la voie le lui rend vide sans lever", async ({ page, context }) => {
    await ouvrirAtelier(page, context, voisin);
    await page.getByTestId("atelier-action-reload").click();
    await expect(page.getByTestId("atelier-artefacts")).toHaveCount(0);
    await expect(page.getByTestId("atelier-artefacts-vide")).toBeVisible({ timeout: 20_000 });

    // La voie, appelée directement avec la session du voisin : la portée est suffisante, le tenant non.
    const liste = await voisin.api.get("/api/artifacts?limit=50");
    expect(liste.ok(), `GET /api/artifacts voisin → ${liste.status()}`).toBeTruthy();
    const corps = (await liste.json()) as { data: { artifacts: Array<{ title: string; tenant?: string }> } };
    expect(corps.data.artifacts.filter((a) => a.title === TITRE), "aucun titre de l'autre tenant").toEqual([]);

    // Et en base, la ligne existe toujours — c'est la lecture qui est cloisonnée, pas l'écriture perdue.
    expect(await ligneEnBase(who.tenantId, TITRE), "l'artefact du premier tenant est intact").not.toBeNull();
  });

  test("sans session, la relecture du schéma refuse et ne dit rien du tenant", async ({ request }) => {
    const reponse = await request.get(`${BASE}/api/atelier/reverse-schema`);
    expect(reponse.status(), "401 sans session").toBe(401);
    const corps = JSON.stringify(await reponse.json());
    expect(corps).not.toContain(who.tenantId);
    expect(corps).not.toContain(voisin.tenantId);
  });
});
