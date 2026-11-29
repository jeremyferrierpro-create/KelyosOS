/**
 * specs/070 (R-7) — export PDF du briefing/débriefing.
 * Même pile qu'`atelier/pdf.ts` : Markdown→HTML sûr → gabarit KelyOS →
 * Playwright `page.pdf()` A4. Aucun stockage blob : rendu à la demande,
 * artefact relu depuis `voice_briefings` (jamais régénéré).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { KernelError } from "@/lib/kernel/errors";
import { markdownToHtml } from "@/lib/atelier/markdown";
import type { BriefingRecord } from "./types";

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

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const KIND_LABEL: Record<string, string> = {
  briefing: "Briefing du matin",
  debriefing: "Débriefing de fin de journée",
};

const FOOTER =
  "Édité par KelyOS — Briefing généré à partir des sources connectées, " +
  "à titre indicatif. Les informations ne valent ni contrat ni engagement.";

/** Corps Markdown du document : sections + rapport des sources. */
export function briefingToMarkdown(rec: BriefingRecord): string {
  const lines: string[] = [
    `# ${KIND_LABEL[rec.kind] ?? "Briefing"} — ${rec.localDate}`,
    "",
    `*Généré le ${rec.createdAt.slice(0, 16).replace("T", " ")} · version ${rec.version} · sources : ${rec.sources.filter((s) => s.ok).length}/${rec.sources.length} disponibles*`,
    "",
  ];
  for (const s of rec.sections) {
    lines.push(`## ${s.title}`, "");
    lines.push(s.ok && s.text ? s.text : `_Section indisponible${s.error ? ` : ${s.error}` : ""}._`, "");
  }
  lines.push("## Rapport des sources", "");
  for (const s of rec.sources) {
    lines.push(`- **${s.label}** — ${s.ok ? "disponible" : `indisponible (${s.error ?? "erreur"})`}`);
  }
  lines.push("");
  return lines.join("\n");
}

export function renderBriefingPdfHtml(rec: BriefingRecord): string {
  const logo = logoUri();
  const title = `${KIND_LABEL[rec.kind] ?? "Briefing"} — ${rec.localDate}`;
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8">
<title>${esc(title)}</title>
<style>
  @page { size: A4; margin: 18mm 16mm 20mm 16mm; }
  body { font-family: Georgia, 'Times New Roman', serif; color: #1a1a1a; line-height: 1.55; }
  .doc-header { display: flex; align-items: center; gap: 12px; border-bottom: 3px solid #e8622c; padding-bottom: 10px; margin-bottom: 24px; }
  .doc-header img { height: 44px; }
  .doc-header .titles h1 { font-size: 20px; margin: 0; }
  .doc-header .titles .sub { font-size: 12px; color: #666; font-family: system-ui, sans-serif; }
  h1 { font-size: 24px; } h2 { font-size: 16px; margin-top: 1.3em; color: #c2410c; }
  p { margin: 0.5em 0; }
  ul { padding-left: 1.4em; }
</style></head>
<body>
<header class="doc-header">
  ${logo ? `<img src="${logo}" alt="KelyOS">` : ""}
  <div class="titles">
    <h1>${esc(title)}</h1>
    <div class="sub">KelyOS · briefing vocal · v${rec.version}</div>
  </div>
</header>
${markdownToHtml(briefingToMarkdown(rec))}
</body></html>`;
}

/** Produit le PDF — erreur nommée si Chromium indisponible, jamais de faux PDF. */
export async function renderBriefingPdf(rec: BriefingRecord): Promise<Buffer> {
  const html = renderBriefingPdfHtml(rec);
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
      footerTemplate: `<div style="width:100%;font-size:8px;color:#888;text-align:center;font-family:sans-serif;">${FOOTER} — page <span class="pageNumber"></span>/<span class="totalPages"></span></div>`,
      margin: { top: "18mm", bottom: "20mm", left: "16mm", right: "16mm" },
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close().catch(() => undefined);
  }
}
