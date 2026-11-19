import { chromium } from "playwright";

const themes = process.argv[2] ? process.argv[2].split(",") : ["default","nexus","echo","spectra"];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const glErrors = [];
page.on("console", (m) => {
  const t = m.text();
  if (/WebGL|INVALID|uniform/i.test(t)) glErrors.push(t.slice(0, 120));
});
page.on("pageerror", (e) => console.log("PAGEERROR", e.message.slice(0, 200)));

for (const theme of themes) {
  await page.goto("http://127.0.0.1:3000/", { waitUntil: "domcontentloaded" });
  await page.evaluate((t) => {
    window.localStorage.setItem("kelyos-orb-active", t);
    window.localStorage.setItem("kelyos-orbs-removed", "[]");
  }, theme);
  await page.reload({ waitUntil: "domcontentloaded" });
  // attendre le boot (~autre fin possible) puis l'orbe
  await page.waitForTimeout(9000);
  const info = await page.evaluate(() => {
    const c = document.querySelector("canvas");
    return { canvas: !!c, w: c?.width, h: c?.height };
  });
  console.log(`theme=${theme}`, JSON.stringify(info));
  await page.screenshot({ path: `scripts/tmp/orb-${theme}.png` });
}
console.log("GL_ERRORS", glErrors.length);
const uniq = [...new Set(glErrors)];
uniq.slice(0, 5).forEach((e) => console.log(" -", e));
await browser.close();
