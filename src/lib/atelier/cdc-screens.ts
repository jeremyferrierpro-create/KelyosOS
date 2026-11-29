/**
 * specs/080 — extraction DÉTERMINISTE des écrans depuis le CDC (079).
 *
 * Lit la section « Interfaces et écrans » (ou « Interfaces ») du CDC
 * multi-passes et en tire les items de liste → slugs de pages.
 * Aucun écran n'est inventé : section absente ou vide → `[]`.
 */

export interface CdcScreen {
  slug: string;
  title: string;
}

const MAX_SCREENS = 12;

function slugify(title: string): string {
  return title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/** Extrait les écrans listés dans la section interfaces du CDC. */
export function extractCdcScreens(cdcMarkdown: string): CdcScreen[] {
  if (!cdcMarkdown) return [];
  // Section « ## Interfaces… » jusqu'à la prochaine section `##`.
  const lines = cdcMarkdown.split("\n");
  const start = lines.findIndex((l) => /^##\s+Interfaces\b/i.test(l.trim()));
  if (start < 0) return [];
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s/.test(lines[i].trim())) { end = i; break; }
  }
  const section = lines.slice(start + 1, end).join("\n");
  const items: string[] = [];
  for (const line of section.split("\n")) {
    const t = line.trim();
    const item = /^(?:[-*•]|\d+[.)])\s+(.+)$/.exec(t)?.[1]?.trim();
    if (item && item.length >= 3 && item.length <= 120) items.push(item);
  }
  const seen = new Set<string>();
  const out: CdcScreen[] = [];
  for (const title of items) {
    // Nettoie le markdown résiduel (**, `code`, liens).
    const clean = title.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[*_`[\]()]/g, "").trim();
    const slug = slugify(clean);
    if (!slug || slug.length < 2 || seen.has(slug)) continue;
    seen.add(slug);
    out.push({ slug, title: clean.slice(0, 80) });
    if (out.length >= MAX_SCREENS) break;
  }
  return out;
}
