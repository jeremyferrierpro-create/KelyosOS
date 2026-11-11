/**
 * Feature 048 (P072 / chantier C-125, T025) — le smoke porte sur l'**artefact de production servi**,
 * pas sur le serveur de développement.
 *
 * Pourquoi cette jambe existe : la porte retirée en T023 publiait un export statique dont les routes
 * d'API avaient été **déplacées hors du build** par `scripts/build-static.sh` (`mv "$API_DIR" "$STASH"`
 * + `trap restore EXIT`). Un E2E joué contre `next dev` ne voit jamais cette amputation : le dev
 * server compile les routes à la demande, qu'elles soient dans l'artefact publié ou non. Ce qui doit
 * être prouvé survit au `next build` — donc doit être joué contre `next start`.
 *
 * Trois assertions, chacune choisie pour ce qu'elle **attrape** :
 *  1. le mode du serveur est **déterminé**, pas supposé — un mode indéterminé est un échec, jamais un
 *     saut silencieux (une preuve qui ne prouve rien vaut mieux marquée comme telle) ;
 *  2. `/api/session` rend **200** avec une projection **assainie** : la promesse de P013 (FR-004) est
 *     une promesse sur le *corps de la réponse*, donc elle doit tenir sur le build servi ;
 *  3. une voie d'API gouvernée rend son code **réel** (401 sans cookie) et non un 200 à liste vide —
 *     exactement le défaut que `specs/046` a fermé à l'écran, et ce qu'un export statique ne peut pas
 *     rendre : ses routes n'y sont pas.
 *
 * Forme de jeu (T026, mesurée) : `next build` **sans** `--env-file` (avec : `ERR_WORKER_INVALID_EXEC_ARGV`),
 * puis `KELYOS_DEMO_ENABLED=1 next start --port 3877`, puis ce fichier avec `E2E_BASE_URL=http://127.0.0.1:3877`.
 * `playwright.config.ts` n'est **pas** modifié : `reuseExistingServer` réutilise le serveur déjà à l'écoute.
 */
import { test, expect, request as apiRequest } from "@playwright/test";
import { FORBIDDEN_KEYS } from "@/lib/session/session-state";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";

type Mode = "production" | "development" | "indeterminé";

/**
 * Détermine le mode du serveur **à partir de ce qu'il rend**, et non de la variable d'environnement
 * de celui qui lance le test : `E2E_BASE_URL` peut pointer n'importe qui.
 *
 * Marqueurs **mesurés les deux 03/11** sur ce dépôt (Next 16.2.6, HTML de `/`) :
 *  - le payload de flight porte le champ `"b"` (identifiant de build) : `\"b\":\"development\"` sous
 *    `next dev`, `\"b\":\"on5B2Hc6akhe6at1uJzI_\"` sur le build servi ;
 *  - le dév embarque des chunks que la production n'a pas : `…next-devtools_index…js`,
 *    `%5Bturbopack%5D_browser_dev_hmr-client…` et `%5Broot-of-the-server%5D…` ;
 *  - écarté après mesure : `/_next/webpack-hmr` répond **404 des deux côtés** — ce n'est donc **pas**
 *    un discriminant ici, et l'avoir pris pour l'indice aurait fabriqué le verdict.
 */
async function determineMode(): Promise<{ mode: Mode; indices: string[] }> {
  const ctx = await apiRequest.newContext({ baseURL: BASE });
  const indices: string[] = [];
  try {
    const res = await ctx.get("/");
    // `APIResponse.body()` rend un Buffer (mesuré : `.replace is not a function`) ; c'est `.text()`
    // qui donne le HTML. Le HTML échappe les guillemets du payload (`\"b\":\"…\"`) : on les retire
    // avant de lire.
    const plat = (await res.text()).replace(/\\/g, "");
    const buildId = plat.match(/"b":"([^"]*)"/)?.[1] ?? null;
    const chunksDev = ["next-devtools", "browser_dev_hmr-client", "root-of-the-server"].filter((marqueur) =>
      plat.includes(marqueur),
    );
    const statiqueHache = /\/_next\/static\/chunks\/[A-Za-z0-9._~%-]{6,}/.test(plat);

    indices.push(`HTML / : statut ${res.status()} · buildId lu ${JSON.stringify(buildId)}`);
    indices.push(`chunks de développement repérés : ${chunksDev.length ? chunksDev.join(", ") : "aucun"}`);
    indices.push(`référence à /_next/static/chunks/ : ${statiqueHache ? "oui" : "non"}`);

    if (buildId === "development" || chunksDev.length > 0) return { mode: "development", indices };
    if (buildId !== null && statiqueHache && res.status() === 200) return { mode: "production", indices };
    return { mode: "indeterminé", indices };
  } finally {
    await ctx.dispose();
  }
}

/** Toutes les clés du corps, à profondeur quelconque, en minuscules. */
function cleCorps(valeur: unknown, acc: string[] = []): string[] {
  if (Array.isArray(valeur)) for (const v of valeur) cleCorps(v, acc);
  else if (valeur && typeof valeur === "object") {
    for (const [c, v] of Object.entries(valeur as Record<string, unknown>)) {
      acc.push(c.toLowerCase());
      cleCorps(v, acc);
    }
  }
  return acc;
}

test.describe("smoke artefact de production servi (P072 / T025)", () => {
  let mode: Mode = "indeterminé";
  let indices: string[] = [];

  test.beforeAll(async () => {
    const determine = await determineMode();
    mode = determine.mode;
    indices = determine.indices;
    console.log(`mode du serveur à l'écoute (${BASE}) : ${mode}`);
    for (const i of indices) console.log(`  indice : ${i}`);
  });

  test("le serveur interrogé est un build servi, pas next dev", async () => {
    test.skip(
      mode === "development",
      `serveur de DÉVELOPPEMENT détecté sur ${BASE} — ce spec n'a de sens que contre l'artefact servi (T026)`,
    );
    expect(mode, `mode déterminé d'après les indices : ${indices.join(" · ")}`).toBe("production");
  });

  test("la page ouvre sur l'artefact servi", async ({ page }) => {
    test.skip(mode !== "production", `le serveur à l'écoute n'est pas un build servi (${mode})`);
    const erreurs: string[] = [];
    page.on("pageerror", (err) => erreurs.push(String(err)));
    const res = await page.goto(BASE, { waitUntil: "domcontentloaded" });
    expect(res?.status(), "statut de la page d'accueil").toBe(200);
    // Le bureau n'existe qu'après hydratation : c'est exactement ce que le build doit rendre vivant.
    await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
    await expect(page.locator("[data-dock-item='workspaces']")).toBeVisible();
    expect(erreurs, `erreurs de page sur l'artefact servi : ${erreurs.join(" | ")}`).toEqual([]);
  });

  test("/api/session rend 200 et une projection assainie (la promesse de P013 survit au build)", async ({
    request,
  }) => {
    test.skip(mode !== "production", `le serveur à l'écoute n'est pas un build servi (${mode})`);
    const res = await request.get("/api/session");
    expect(res.status(), "GET /api/session sans cookie : 200, pas de 401").toBe(200);
    const enveloppe = await res.json();
    expect(enveloppe.ok, "enveloppe de succès gouvernée").toBe(true);
    const corps = enveloppe.data;

    // La vue assainie telle que P013 la gouverne : un état, pas un secret.
    expect(corps.authenticated, "absence de session = état lu, pas erreur").toBe(false);
    expect(corps.mode).toBe("none");
    expect(corps.reason, `motif d'anonymat dans l'ensemble fermé : ${JSON.stringify(corps.reason)}`).toBe(
      "no_cookie",
    );
    expect(typeof corps.observedAt).toBe("string");
    expect(corps.capabilities, "les capacités d'entrée sont rendues").toBeTruthy();
    // Mesuré 03/11 sur le build servi : la démo est refusée EN PRODUCTION par `demoEnabled()`
    // (`src/lib/kernel/config.ts:57`), flag ou pas flag. La capacité doit le DIRE, pas se taire.
    expect(corps.capabilities.demo.available, "démo indisponible en production").toBe(false);
    expect(corps.capabilities.demo.reason, "le motif est écrit, jamais nul quand available=false").toBeTruthy();

    const clees = cleCorps(enveloppe);
    const fuites = clees.filter((c) => FORBIDDEN_KEYS.includes(c));
    expect(fuites, `clés secrètes dans la projection (${FORBIDDEN_KEYS.join(", ")}) : ${fuites.join(", ")}`).toEqual(
      [],
    );
    const brut = JSON.stringify(enveloppe);
    expect(brut, "aucune chaîne de connexion dans le corps").not.toMatch(/postgres(ql)?:\/\//i);
  });

  test("une voie d'API gouvernée rend son code réel, pas un 200 à liste vide", async ({ request }) => {
    test.skip(mode !== "production", `le serveur à l'écoute n'est pas un build servi (${mode})`);
    const res = await request.get("/api/missions");
    // Le défaut historique (D-FK-02) rendait l'absence de session LISIBLE COMME un inventaire vide.
    expect(res.status(), "GET /api/missions sans cookie : 401 réel, pas 200 vide").toBe(401);
    const corps = await res.json();
    expect(corps.ok, "enveloppe d'erreur, pas enveloppe de succès").toBe(false);
    expect(
      ["unauthorized", "unauthenticated", "forbidden"],
      `code de refus nommé, obtenu ${JSON.stringify(corps.error?.code)}`,
    ).toContain(corps.error?.code);
    expect(corps.correlationId, "corrélation rendue : la voie est bien gouvernée").toBeTruthy();
    expect(corps.correlationId).not.toBe("unknown");
  });
});
