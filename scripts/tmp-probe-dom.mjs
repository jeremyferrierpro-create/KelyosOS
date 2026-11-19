import { chromium } from "playwright";
const BASE = "http://localhost:3777";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(6000);
const enter = page.locator('button:has-text("Entrer")').first();
if (await enter.count()) { await enter.click(); await page.waitForTimeout(3000); }
// login via API pour récupérer le cookie plus vite
const login = await page.request.post(BASE + "/api/auth/login", { data: { email: process.argv[2], password: process.argv[3] } });
const cookie = (login.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1];
if (cookie) await page.context().addCookies([{ name: "kelyos_session", value: cookie, url: BASE }]);
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(5000);
const info = await page.evaluate(() => {
  const groups = [...document.querySelectorAll("[data-dock-group]")].map(e => e.getAttribute("data-dock-group"));
  const dock = document.querySelector("[data-testid='dock-e2e-apps'], nav, [aria-label*='Dock']");
  const dockRect = dock?.getBoundingClientRect();
  const dialogs = [...document.querySelectorAll("[role=dialog]")].map(d => d.getAttribute("aria-label"));
  return { groups, dockFound: !!dock, dockRect: dockRect ? {x: dockRect.x, y: dockRect.y, w: dockRect.width, h: dockRect.height} : null, dialogs, url: location.href, title: document.title };
});
console.log(JSON.stringify(info, null, 1));
await page.screenshot({ path: "C:/Users/jerem/AppData/Local/Temp/kelyos-audit-060-067/probe.png" });
await browser.close();
