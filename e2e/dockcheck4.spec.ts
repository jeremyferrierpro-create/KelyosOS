import { test } from "@playwright/test";
import path from "node:path";
import dotenv from "dotenv";
import { provisionRealUser } from "@/lib/kernel/identities";
import { getDb, kernelTenants } from "@/lib/db";
import { eq } from "drizzle-orm";
const BASE = "http://localhost:3777";
test.setTimeout(90_000);
test("qui recouvre le dock", async ({ page, context }) => {
  dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
  const stamp = Date.now().toString(36);
  const email = `dk4-${stamp}@e2e.test`;
  const user = await provisionRealUser({ email, password: "x", tenantSlug: `dk4-${stamp}`, label: "dk", scopes: ["identity:read"] });
  const lr = await context.request.post(`${BASE}/api/auth/login`, { data: { email, password: "x" } });
  const cookie = (lr.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1];
  await context.addCookies([{ name: "kelyos_session", value: cookie!, domain: "localhost", path: "/" }]);
  await page.goto(BASE);
  await page.waitForSelector("[data-dock-space]", { timeout: 60_000 });
  await page.waitForTimeout(1500);
  const box = await page.locator("[data-testid='dock-space-gestion']").boundingBox();
  const info = await page.evaluate(([x, y]) => {
    const stack: string[] = [];
    let el = document.elementFromPoint(x!, y!);
    while (el && stack.length < 8) {
      const html = el.outerHTML.slice(0, 220).replace(/\s+/g, " ");
      stack.push(`${el.tagName}#${el.id || ""}.${String((el as HTMLElement).className).slice(0, 50)} | ${html}`);
      el = el.parentElement;
    }
    return stack;
  }, [box!.x + box!.width / 2, box!.y + box!.height / 2]);
  info.forEach((s, i) => console.log(`[${i}]`, s));
  await context.close();
  await getDb().delete(kernelTenants).where(eq(kernelTenants.id, user.tenantId)).catch(() => null);
});
