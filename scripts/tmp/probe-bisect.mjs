import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
let gl = 0;
page.on("console", (m) => { if (/INVALID_OPERATION|uniform/i.test(m.text())) gl++; });
await page.goto("http://127.0.0.1:3000/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(6000);
console.log("baseline erreurs:", gl);

const steps = [
  ["points OFF", "window.__orbDebug.points.visible=false"],
  ["lines OFF", "window.__orbDebug.lines.visible=false"],
  ["electron OFF", "window.__orbDebug.electronPoints.visible=false"],
  ["rings ON (shader)", "window.__orbDebug.ringsMesh.visible=true"],
];
for (const [label, js] of steps) {
  const before = gl;
  await page.evaluate(js);
  await page.waitForTimeout(2500);
  console.log(label, "→ +", gl - before, "erreurs");
}
await browser.close();
