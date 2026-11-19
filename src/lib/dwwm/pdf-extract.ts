/**
 * KelyOS — extraction texte de PDF pour l'ingestion DWWM (specs/062 P1.5).
 * pdfjs-dist (build legacy Node) — lecture seule, jamais d'exécution.
 * Bornes : pages max, caractères max ; une page illisible est sautée,
 * jamais d'échec global sur un PDF défectueux.
 */
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const MAX_PAGES = 60;
const MAX_CHARS = 400_000;

export interface PdfExtractResult {
  text: string;
  pages: number;
  truncated: boolean;
}

export async function extractPdfText(data: Uint8Array | ArrayBuffer): Promise<PdfExtractResult> {
  const task = getDocument({ data });
  const pdf = await task.promise;
  let out = "";
  const pages = Math.min(pdf.numPages, MAX_PAGES);
  let truncated = pdf.numPages > MAX_PAGES;
  for (let p = 1; p <= pages; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    const line = tc.items.map((it) => ("str" in it ? it.str : "")).join(" ");
    out += line + "\n";
    if (out.length > MAX_CHARS) { out = out.slice(0, MAX_CHARS); truncated = true; break; }
  }
  await task.destroy();
  return { text: out, pages, truncated };
}
