import { test } from "@playwright/test";
import path from "node:path";
import dotenv from "dotenv";
import { provisionRealUser } from "@/lib/kernel/identities";
import { getDb, kernelTenants } from "@/lib/db";
import { eq } from "drizzle-orm";
const BASE = "http://localhost:3777";
test.setTimeout(90_000);
test("dock click menu", async ({ page, context }) => {
  dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
  const stamp = Date.now().toString(36);
  const email = `dk3-${stamp}@e2e.test`;
  const user = await provisionRealUser({ email, password: "x", tenantSlug: `dk3-${stamp}`, label: "dk", scopes: ["identity:read"] });
  const lr = await context.request.post(`${BASE}/api/auth/login`, { data: { email, password: "x" } });
  const cookie = (lr.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1];
  await context.addCookies([{ name: "kelyos_session", value: cookie!, domain: "localhost", path: "/" }]);
  await page.goto(BASE);
  await page.waitForSelector("[data-dock-space]", { timeout: 60_000 });
  await page.waitForTimeout(1500);
  const btn = page.locator("[data-testid='dock-space-gestion']");
  console.log("btn count:", await btn.count(), "box:", JSON.stringify(await btn.boundingBox().catch(() => null)));
  await btn.click({ timeout: 8000 }).catch((e) => console.log("click err:", String(e).slice(0, 200)));
  await page.waitForTimeout(800);
  console.log("aria-expanded:", await btn.getAttribute("aria-expanded"));
  console.log("menu count:", await page.locator("[data-testid='dock-space-menu-gestion']").count());
  console.log("app-crm count:", await page.locator("[data-testid='dock-app-crm']").count());
  // qu'est-ce qui est sous le point du clic ?
  const box = await btn.boundingBox();
  if (box) {
    const el = await page.evaluate(([x, y]) => {
      const e = document.elementFromPoint(x, y);
      return e ? `${e.tagName}.${(e as HTMLElement).className?.toString().slice(0, 60)} testid=${e.getAttribute("data-testid")}` : "none";
    }, [box.x + box.width / 2, box.y + box.height / 2]);
    console.log("elementFromPoint:", el);
  }
  await context.close();
  await getDb().delete(kernelTenants).where(eq(kernelTenants.id, user.tenantId)).catch(() => null);
});
