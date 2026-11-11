import { test, expect, request as apiRequest } from "@playwright/test";
import path from "node:path";
import * as dotenv from "dotenv";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { kernelTenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { provisionRealUser } from "@/lib/kernel/identities";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "probe-t028-2026";

test("sonde : noms accessibles des champs du chiffrage", async ({ page, context }) => {
  dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
  if (!isDatabaseConfigured()) throw new Error("pas de base");
  const stamp = Date.now().toString(36);
  const user = await provisionRealUser({
    email: `probe-t028-${stamp}@e2e.test`,
    password: PASSWORD,
    tenantSlug: `probe-t028-${stamp}`,
    label: "probe",
    scopes: [
      "identity:read",
      "mission:read",
      "erp:read",
      "erp:write",
      "settings:read",
      "settings:write",
      "company:read",
      "company:write",
    ],
  });
  const api = await apiRequest.newContext({ baseURL: BASE });
  const login = await api.post("/api/auth/login", { data: { email: `probe-t028-${stamp}@e2e.test`, password: PASSWORD } });
  const token = (login.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1] ?? "";
  await api.dispose();
  await context.addCookies([{ name: "kelyos_session", value: token, domain: new URL(BASE).hostname, path: "/" }]);
  await page.goto(BASE);
  await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
  await page.locator("[data-dock-item='erp']").click();
  await page.getByTestId("erp-module-services").click();
  await page.getByTestId("services-section").waitFor({ timeout: 20_000 });

  const champs = await page.locator("select, input").evaluateAll((els) =>
    els.map((e) => ({
      tag: e.tagName,
      type: (e as HTMLInputElement).type ?? "",
      id: e.id,
      textes: (e as HTMLElement).textContent?.slice(0, 40) ?? "",
    })),
  );
  console.log("CHAMPS =", JSON.stringify(champs));

  const textsLabels = await page.locator("label").evaluateAll((els) => els.map((e) => e.textContent ?? ""));
  console.log("TEXTES DES LABELS =", JSON.stringify(textsLabels));

  for (const libelle of ["prestation", "à la date du", "TVA (points de base)", "quantité (centièmes d’unité, 100 = 1)"]) {
    const exact = await page.getByLabel(libelle, { exact: true }).count();
    const souple = await page.getByLabel(libelle).count();
    console.log(`LIBELLE « ${libelle} » : exact=${exact} contient=${souple}`);
  }

  const i = await page.locator("select").count();
  for (let n = 0; n < i; n += 1) {
    const s = page.locator("select").nth(n);
    console.log(`SNAPSHOT SELECT ${n} =`, JSON.stringify(await s.ariaSnapshot()), "| id =", await s.getAttribute("id"));
  }
  const parId = page.locator("#chiffrage-service-id");
  console.log("SELECT PAR id : count =", await parId.count(), "| nom accessible =", JSON.stringify(await parId.ariaSnapshot()));
  console.log("getByLabel(\"prestation\") designe =", await page.getByLabel("prestation").count(),
    "| premier nom =", JSON.stringify(await page.getByLabel("prestation").first().ariaSnapshot().catch(() => "erreur")));
  console.log("combobox \"prestation\" par rôle =", await page.getByRole("combobox", { name: "prestation" }).count(),
    "| exact =", await page.getByRole("combobox", { name: "prestation", exact: true }).count());

  await getDb().delete(kernelTenants).where(eq(kernelTenants.id, user.tenantId)).catch(() => {});
  expect(true).toBe(true);
});
