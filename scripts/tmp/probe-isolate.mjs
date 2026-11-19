import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });

// Test 1 : bloquer orb.js → les erreurs persistent-elles ?
let page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
let gl = 0;
page.on("console", (m) => { if (/INVALID_OPERATION|uniform/i.test(m.text())) gl++; });
await page.route("**/orb/orb.js", (r) => r.abort());
await page.route("**/orb/orb_models.js", (r) => r.abort());
await page.route("**/orb/three.min.js", (r) => r.abort());
await page.goto("http://127.0.0.1:3000/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(8000);
console.log("SANS ORB → erreurs WebGL:", gl);
await page.close();

// Test 2 : tout charger, mais sans voice worklet/ort ?
page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
gl = 0;
const byUrl = {};
page.on("console", (m) => {
  const t = m.text();
  if (/INVALID_OPERATION|uniform/i.test(t)) gl++;
});
await page.route("**/ort/**", (r) => r.abort());
await page.goto("http://127.0.0.1:3000/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(8000);
console.log("SANS ORT (orb actif) → erreurs WebGL:", gl);
await page.close();
await browser.close();
