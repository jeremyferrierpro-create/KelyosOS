import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
let gl = 0;
page.on("console", (m) => { if (/INVALID_OPERATION|uniform/i.test(m.text())) gl++; });
await page.goto("http://127.0.0.1:3000/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(2500); // dans la fenêtre d'erreurs
console.log("à 2.5s:", gl);
const mark = gl;
await page.evaluate(() => { if (window.__orbDebug) window.__orbDebug.points.visible = false; });
await page.waitForTimeout(800);
console.log("points OFF → +", gl - mark);
await page.evaluate(() => { if (window.__orbDebug) { window.__orbDebug.lines.visible = false; window.__orbDebug.electronPoints.visible = false; } });
await page.waitForTimeout(800);
console.log("lines+electron OFF → +", gl - mark);
await page.waitForTimeout(4000);
console.log("total:", gl);
await browser.close();
