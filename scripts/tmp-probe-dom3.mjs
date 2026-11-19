import { chromium } from "playwright";
const BASE = "http://localhost:3777";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
page.on("pageerror", e => console.log("PAGE_ERR:", String(e).slice(0,300)));
await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
// attendre la fin du POST (bouton Entrer visible)
const enter = page.locator('button:has-text("Entrer dans Kelyos")');
await enter.waitFor({ state: "visible", timeout: 90000 }).catch(() => console.log("pas de bouton Entrer"));
const disabled = await enter.isDisabled().catch(() => null);
console.log("enter disabled:", disabled);
await enter.click({ timeout: 5000 }).catch(e => console.log("click err", String(e).slice(0,120)));
await page.waitForTimeout(5000);
const login = await page.request.post(BASE + "/api/auth/login", { data: { email: process.argv[2], password: process.argv[3] } });
const cookie = (login.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1];
if (cookie) await page.context().addCookies([{ name: "kelyos_session", value: cookie, url: BASE }]);
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(6000);
const enter2 = page.locator('button:has-text("Entrer dans Kelyos")');
if (await enter2.count()) { await enter2.click().catch(()=>{}); await page.waitForTimeout(4000); }
const info = await page.evaluate(() => ({
  dockGroups: [...document.querySelectorAll("[data-dock-group]")].map(e=>e.getAttribute("data-dock-group")),
  dockApps: [...document.querySelectorAll("[data-testid^='dock-app-']")].map(e=>e.getAttribute("data-testid")),
  bodyStart: document.body.innerText.slice(0, 300),
}));
console.log(JSON.stringify(info, null, 1));
await page.screenshot({ path: "C:/Users/jerem/AppData/Local/Temp/kelyos-audit-060-067/desk.png" });
await browser.close();
