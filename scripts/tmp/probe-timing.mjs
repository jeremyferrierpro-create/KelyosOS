import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const t0 = Date.now();
const buckets = {};
page.on("console", (m) => {
  if (/INVALID_OPERATION|uniform/i.test(m.text())) {
    const s = Math.floor((Date.now() - t0) / 1000);
    buckets[s] = (buckets[s] || 0) + 1;
  }
});
await page.goto("http://127.0.0.1:3000/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(15000);
console.log(JSON.stringify(buckets));
await browser.close();
