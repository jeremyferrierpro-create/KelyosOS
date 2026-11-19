/**
 * specs/069 T036 — Markdown → PDF KelyOS via Playwright `page.pdf()`
 * (décision research D-3 : rendu HTML→PDF réel, pas pdfkit).
 *
 * Chaîne : doc Markdown → fragment HTML sûr (`markdownToHtml`) →
 * gabarit HTML KelyOS (CSS inline, logo PNG embarqué en data URI,
 * en-tête projet + charte du brief, pied de page mentions fixes via
 * `footerTemplate` Chromium) → `page.pdf()` A4.
 *
 * Cache borné en mémoire par (projectId, path, version) — un doc édité
 * (version++) produit un PDF neuf ; le cache ne survit pas au process,
 * ce qui est assumé pour le MVP (pas de stockage blob).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { markdownToHtml } from "./markdown";
import type { Brief } from "./brief";
import { KernelError } from "@/lib/kernel/errors";

const CACHE_MAX = 20;
const pdfCache = new Map<string, Buffer>();

function cacheGet(key: string): Buffer | null {
  const hit = pdfCache.get(key);
  if (hit) {
    pdfCache.delete(key);
    pdfCache.set(key, hit); // LRU : le plus récent en fin
  }
  return hit ?? null;
}
function cacheSet(key: string, buf: Buffer): void {
  if (pdfCache.size >= CACHE_MAX) {
    const oldest = pdfCache.keys().next().value;
    if (oldest) pdfCache.delete(oldest);
  }
  pdfCache.set(key, buf);
}

let logoDataUri: string | null = null;
function logoUri(): string {
  if (!logoDataUri) {
    try {
      const png = readFileSync(join(process.cwd(), "public", "logo.png"));
      logoDataUri = `data:image/png;base64,${png.toString("base64")}`;
    } catch {
      logoDataUri = "";
    }
  }
  return logoDataUri;
}

export interface PdfInput {
  projectId: string;
  projectName: string;
  brief: Brief;
  docPath: string;
  docTitle: string;
  docVersion: number;
  body: string;
}

const FOOTER_MENTIONS =
  "Édité par KelyOS — Document généré par l'Atelier, à titre de documentation de projet. " +
  "Les informations sont fournies à titre indicatif et ne valent ni contrat ni engagement.";

/** Gabarit HTML complet (testable sans navigateur). */
export function renderPdfHtml(input: PdfInput): string {
  const logo = logoUri();
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>${escapeAttr(input.docTitle)} — ${escapeAttr(input.projectName)}</title>
<style>
  @page { size: A4; margin: 18mm 16mm 20mm 16mm; }
  body { font-family: Georgia, 'Times New Roman', serif; color: #1a1a1a; line-height: 1.55; }
  .doc-header { display: flex; align-items: center; gap: 12px; border-bottom: 3px solid #e8622c; padding-bottom: 10px; margin-bottom: 24px; }
  .doc-header img { height: 44px; }
  .doc-header .titles h1 { font-size: 20px; margin: 0; }
  .doc-header .titles .sub { font-size: 12px; color: #666; font-family: system-ui, sans-serif; }
  .charte { font-size: 11px; color: #444; font-family: system-ui, sans-serif; margin-bottom: 20px; }
  h1 { font-size: 24px; } h2 { font-size: 18px; margin-top: 1.4em; } h3 { font-size: 15px; }
  p { margin: 0.5em 0; }
  code { font-family: ui-monospace, Consolas, monospace; font-size: 0.9em; background: #f4f4f4; padding: 1px 4px; border-radius: 3px; }
  pre { background: #f6f6f6; border: 1px solid #e5e5e5; border-radius: 6px; padding: 10px 12px; overflow-x: auto; font-size: 11px; }
  pre code { background: none; padding: 0; }
  blockquote { border-left: 3px solid #e8622c; margin: 0.8em 0; padding: 2px 12px; color: #444; }
  ul, ol { padding-left: 1.4em; }
  a { color: #c2410c; }
</style>
</head>
<body>
<header class="doc-header">
  ${logo ? `<img src="${logo}" alt="KelyOS">` : ""}
  <div class="titles">
    <h1>${escapeHtml(input.projectName)}</h1>
    <div class="sub">${escapeHtml(input.docTitle)} · ${escapeHtml(input.docPath)} · v${input.docVersion}</div>
  </div>
</header>
<div class="charte">Charte du projet : ${escapeHtml(input.brief.style)} — ${escapeHtml(input.brief.colors)}</div>
${markdownToHtml(input.body)}
</body>
</html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/'/g, "&#39;");
}

/**
 * Produit le PDF du document. Lève une erreur nommée si Chromium est
 * indisponible — jamais de faux PDF.
 */
export async function renderDocPdf(input: PdfInput): Promise<Buffer> {
  const key = `${input.projectId}:${input.docPath}:v${input.docVersion}`;
  const hit = cacheGet(key);
  if (hit) return hit;

  const html = renderPdfHtml(input);
  let browser;
  try {
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ headless: true });
  } catch (e) {
    throw KernelError.unavailable(
      `PDF indisponible : navigateur Chromium introuvable (${e instanceof Error ? e.message.slice(0, 120) : "inconnu"}).`,
    );
  }
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "load" });
    const pdf = await page.pdf({
      format: "A4",
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: "<div></div>",
      footerTemplate: `<div style="width:100%;font-size:8px;color:#888;text-align:center;font-family:sans-serif;">${FOOTER_MENTIONS} — page <span class="pageNumber"></span>/<span class="totalPages"></span></div>`,
      margin: { top: "18mm", bottom: "20mm", left: "16mm", right: "16mm" },
    });
    const buf = Buffer.from(pdf);
    cacheSet(key, buf);
    return buf;
  } finally {
    await browser.close().catch(() => undefined);
  }
}
