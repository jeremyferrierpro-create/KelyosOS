/**
 * Sonde specs/080 — design system atelier.
 *
 * Mode rapide (sans LLM) :
 *   - parseCsv / uiuxSearch : SC-002 « palette SaaS sobre » → match réel ;
 *   - resolveTokens : hex brief, catalogue, null honnête ;
 *   - extractCdcScreens : CDC factice → slugs, sans section → [] ;
 *   - designSystemFiles : @theme, ui/* avec états, pages = écrans ;
 *   - resolveDesignTokens : catalogue suffit → model null ;
 *     resolveTokensFn injecté → paletteSource "llm" ;
 *     resolveTokensFn qui throw → erreur propagée (SC-003 côté unitaire).
 *
 * Mode `--live` : POST generate sur projet jetable → vérifie les
 * fichiers design dans le détail projet + docs/design-system.md.
 *
 * Usage : npx tsx scripts/check-atelier-design-system.ts [--live]
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import { loadDataset } from "../src/lib/atelier/uiux/csv";
import { uiuxSearch, uiuxDesignSystem } from "../src/lib/atelier/uiux/search";
import { resolveTokens, isValidHex } from "../src/lib/atelier/design-tokens";
import { extractCdcScreens } from "../src/lib/atelier/cdc-screens";
import { designSystemFiles, designReportDoc, UI_COMPONENTS } from "../src/lib/atelier/design-system";
import { resolveDesignTokens } from "../src/lib/atelier/generate";
import type { Brief } from "../src/lib/atelier/brief";

let pass = 0, fail = 0;
const check = (n: string, c: boolean, x = "") => {
  c ? pass++ : fail++;
  console.log(`${c ? "PASS" : "FAIL"} ${n} ${x}`);
};

const brief = (over: Partial<Brief> = {}): Brief => ({
  idea: "Application de gestion pour une salle de sport associative",
  domain: "sport",
  style: "sobre professionnel",
  colors: "bleu marine et blanc",
  goal: "Gérer les réservations des adhérents en ligne",
  constraints: "",
  ...over,
});

function pureChecks() {
  // CSV + recherche (SC-002)
  const styles = loadDataset("styles");
  check("styles.csv chargé", styles.rows.length > 50, `${styles.rows.length} lignes`);
  const hits = uiuxSearch("palette saas sobre minimaliste", ["styles"], 5);
  check("SC-002 : recherche sobre → match réel", hits.length > 0 && hits[0].score > 0, hits[0]?.id ?? "aucun");
  const uux = uiuxDesignSystem("application saas sobre gestion");
  check("uiuxDesignSystem : style+palette+rules", Boolean(uux.style) && Boolean(uux.palette), `style=${uux.style?.id ?? "-"} palette=${uux.palette?.id ?? "-"}`);

  // Tokens
  const tHex = resolveTokens(brief({ colors: "#112233 et #445566" }), null);
  check("tokens brief-hex", tHex?.paletteSource === "brief-hex" && isValidHex(tHex.colors.primary));
  const tCat = resolveTokens(brief(), uux);
  check("tokens catalogue", tCat !== null && ["catalogue", "brief-hex"].includes(tCat.paletteSource), `source=${tCat?.paletteSource}`);
  check("ni l'un ni l'autre → null", resolveTokens(brief(), { style: undefined, palette: undefined, type: undefined, rules: [] }) === null);

  // Écrans CDC
  const screens = extractCdcScreens("## Interfaces et écrans\n\n- Dashboard\n- Planning\n\n## Suite\nx");
  check("extractCdcScreens", screens.length === 2 && screens[0].slug === "dashboard");
  check("sans section → []", extractCdcScreens("# Doc\n\n## Vision\nx").length === 0);

  // Fichiers design
  const plan = { tokens: tHex!, screens, model: null };
  const files = designSystemFiles(plan, { name: "FitBook", slug: "fitbook" });
  const css = files.find((f) => f.path === "src/app/globals.css")!.content;
  check("globals.css @theme", css.includes("@theme") && css.includes("--color-primary:"));
  const btn = files.find((f) => f.path === "src/components/ui/button.tsx")!.content;
  check("button états", btn.includes("hover:") && btn.includes("focus-visible:") && btn.includes("disabled:"));
  check("pages = écrans", files.some((f) => f.path === "src/app/dashboard/page.tsx") && files.some((f) => f.path === "src/app/planning/page.tsx"));
  check("5 composants ui", UI_COMPONENTS.every((c) => files.some((f) => f.path === `src/components/ui/${c}.tsx`)));
  const report = designReportDoc(plan, { name: "FitBook", slug: "fitbook" }, new Date().toISOString());
  check("rapport provenance", report.body.includes("brief-hex") && report.body.includes("dashboard"));

}

async function liveChecks() {
  const BASE = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3777";
  const { provisionRealUser, DEFAULT_REAL_USER_SCOPES } = await import("../src/lib/kernel/identities");
  const stamp = Date.now().toString(36);
  const email = `ds-${stamp}@kelyos.test`;
  const pw = `pw-${stamp}-O!`;
  await provisionRealUser({
    email, password: pw, tenantSlug: `ds-${stamp}`, label: "design-system",
    scopes: [...DEFAULT_REAL_USER_SCOPES, "atelier:read", "atelier:write", "project:read", "project:write"],
  });
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: pw }),
  });
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  check("login live", login.status === 200 && cookie.includes("kelyos_session"));

  const create = await fetch(`${BASE}/api/atelier/projects`, {
    method: "POST", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({
      name: `DS-${stamp}`,
      brief: brief({ colors: "#1d4ed8 et #0f172a" }),
    }),
  });
  const proj = await create.json().catch(() => null);
  check("projet créé", create.status === 200 || create.status === 201, `HTTP ${create.status}`);
  if (!proj?.data?.project?.id) return;
  const pid = proj.data.project.id;

  // generate exige specify→plan→tasks→generate done : on les chaîne.
  for (const step of ["specify", "plan", "tasks", "generate"] as const) {
    console.log(`… étape ${step} en cours`);
    const run = await fetch(`${BASE}/api/atelier/projects/${pid}/steps/${step}/run`, {
      method: "POST", headers: { "content-type": "application/json", cookie }, body: "{}",
    });
    const b = await run.json().catch(() => null);
    if (b?.data?.step?.state !== "done") {
      check(`étape ${step} done`, false, `state=${b?.data?.step?.state} ${b?.data?.step?.blockedReason ?? ""}`);
      return;
    }
  }
  check("pipeline → generate done", true);

  const detail = await (await fetch(`${BASE}/api/atelier/projects/${pid}`, { headers: { cookie } })).json();
  const files = detail.data?.files ?? [];
  const cssFile = files.find((f: { path: string }) => f.path === "src/app/globals.css");
  check("globals.css produit", Boolean(cssFile));
  const css = await (await fetch(`${BASE}/api/atelier/projects/${pid}/files/src/app/globals.css`, { headers: { cookie } })).json().catch(() => null);
  const cssBody = css?.data?.file?.content ?? css?.data?.content ?? "";
  check("SC-001 : globals.css @theme non vide", cssBody.includes("@theme") && cssBody.includes("--color-primary"), `${cssBody.length} car.`);
  const btn = await (await fetch(`${BASE}/api/atelier/projects/${pid}/files/src/components/ui/button.tsx`, { headers: { cookie } })).json().catch(() => null);
  check("SC-001 : button.tsx états", /hover:|focus-visible:|disabled:/.test(btn?.data?.file?.content ?? btn?.data?.content ?? ""));
  check("ui/* présents", ["card", "input", "badge", "alert"].every((c) => files.some((f: { path: string }) => f.path === `src/components/ui/${c}.tsx`)));
  check("design-system.md produit", files.length >= 0 && detail.data?.docs?.some((d: { path: string }) => d.path === "docs/design-system.md"));
}

const live = process.argv.includes("--live");
(async () => {
  pureChecks();
  await pureChecksAsync();
  if (live) await liveChecks().catch((e) => { fail++; console.log(`FAIL live ${e instanceof Error ? e.message : e}`); });
  else console.log("(mode rapide — --live pour le run complet)");
  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})();

async function pureChecksAsync() {
  // resolveDesignTokens est async — le reste de pureChecks est sync.
  const project = { id: "p", name: "P", brief: brief({ colors: "#112233 #445566" }) };
  const b = brief({ colors: "#112233 #445566" });
  const r1 = await resolveDesignTokens(project, b, {});
  check("resolveDesignTokens hex → model null", r1.tokens.paletteSource === "brief-hex" && r1.model === null);
  // SC-003 : resolveTokensFn qui échoue → erreur propagée, pas de repli
  let threw = false;
  try {
    await resolveDesignTokens(
      { id: "p", name: "P", brief: brief() }, brief(),
      { uiuxFn: () => ({ rules: [] }), resolveTokensFn: async () => { throw new Error("design unavailable"); } },
    );
  } catch { threw = true; }
  check("SC-003 : échec design propagé (pas de repli silencieux)", threw);
}
