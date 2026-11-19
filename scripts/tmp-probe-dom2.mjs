import { chromium } from "playwright";
const BASE = "http://localhost:3777";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
page.on("console", m => { if (m.type()==="error") console.log("CONSOLE_ERR:", m.text().slice(0,200)); });
page.on("pageerror", e => console.log("PAGE_ERR:", String(e).slice(0,300)));
await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(6000);
const enter = page.locator('button:has-text("Entrer")').first();
if (await enter.count()) { await enter.click(); await page.waitForTimeout(3000); }
const login = await page.request.post(BASE + "/api/auth/login", { data: { email: process.argv[2], password: process.argv[3] } });
const cookie = (login.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/)?.[1];
console.log("cookie:", cookie ? "ok" : "none", "login status", login.status());
if (cookie) await page.context().addCookies([{ name: "kelyos_session", value: cookie, url: BASE }]);
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(6000);
const info = await page.evaluate(() => ({
  text: document.body.innerText.slice(0, 1200),
  buttons: [...document.querySelectorAll("button")].slice(0,30).map(b => (b.getAttribute("aria-label")||b.textContent||"").trim().slice(0,40)),
  dockGroups: document.querySelectorAll("[data-dock-group]").length,
  testids: [...document.querySelectorAll("[data-testid]")].map(e=>e.getAttribute("data-testid")).slice(0,30),
}));
console.log(JSON.stringify(info, null, 1));
await browser.close();
