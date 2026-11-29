/**
 * specs/080 — recherche dans le catalogue ui-ux-pro-max, en TypeScript.
 *
 * Le skill d'origine est Python (`search.py`, BM25) : il n'est JAMAIS
 * exécuté (FR-003). Cette implémentation est un score **TF-light**
 * déclaré — matching de tokens normalisés sur les champs textuels —
 * pas une parité BM25. Honnêteté : le score est indicatif, le choix
 * final reste tracé dans docs/design-system.md.
 */
import { loadDataset, DEFAULT_UIUX_DATA_DIR, type CsvTable } from "./csv";

export type UiUxDataset =
  | "styles"
  | "colors"
  | "typography"
  | "ux-guidelines"
  | "products"
  | "landing"
  | "motion";

export interface UiUxMatch {
  dataset: UiUxDataset;
  /** Identifiant lisible de la ligne (1re colonne ou n° de ligne). */
  id: string;
  score: number;
  fields: Record<string, string>;
}

export interface UiUxDesignResult {
  style?: UiUxMatch;
  palette?: UiUxMatch;
  type?: UiUxMatch;
  rules: UiUxMatch[];
}

const SEARCHABLE_FIELDS = /keywords|style|category|mood|best for|primary|secondary|accent|description|issue|product type|font|pairing|pattern|considerations|landing|dashboard|color palette|notes/i;

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokens(text: string): string[] {
  return normalize(text).split(" ").filter((t) => t.length > 1);
}

function haystack(row: Record<string, string>): string {
  return Object.entries(row)
    .filter(([k]) => SEARCHABLE_FIELDS.test(k))
    .map(([, v]) => v)
    .join(" ");
}

/** Score TF-light : somme des occurrences des tokens de la requête. */
export function scoreRow(queryTokens: string[], row: Record<string, string>): number {
  const hay = ` ${normalize(haystack(row))} `;
  let score = 0;
  for (const t of queryTokens) {
    if (t.length < 2) continue;
    const re = new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g");
    const hits = hay.match(re);
    if (hits) score += hits.length * (t.length >= 5 ? 2 : 1);
  }
  return score;
}

/**
 * Recherche bornée dans un ou plusieurs datasets.
 * `dataDir` injectable (tests) ; datasets absents ignorés avec warn.
 */
export function uiuxSearch(
  query: string,
  datasets: UiUxDataset[] = ["styles", "colors", "typography", "ux-guidelines"],
  limit = 5,
  dataDir = DEFAULT_UIUX_DATA_DIR,
): UiUxMatch[] {
  const q = tokens(query);
  if (q.length === 0) return [];
  const capped = Math.min(Math.max(1, limit), 10);
  const out: UiUxMatch[] = [];
  for (const ds of datasets) {
    let table: CsvTable;
    try {
      table = loadDataset(ds, dataDir);
    } catch {
      continue; // dataset absent → ignoré, jamais bloquant
    }
    const scored = table.rows
      .map((row, i) => ({ row, score: scoreRow(q, row), id: row["Style Category"] ?? row["Product Type"] ?? row["Font Pairing Name"] ?? row["Category"] ?? `#${i + 1}` }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, capped);
    for (const r of scored) out.push({ dataset: ds, id: String(r.id).slice(0, 120), score: r.score, fields: r.row });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, capped);
}

/**
 * Résultat « design system » pour un brief : meilleur style, palette,
 * typo et règles UX. Requête composée style+domaine+objectif.
 */
export function uiuxDesignSystem(
  query: string,
  dataDir = DEFAULT_UIUX_DATA_DIR,
): UiUxDesignResult {
  const q = tokens(query).join(" ");
  if (!q) return { rules: [] };
  const styles = uiuxSearch(q, ["styles"], 1, dataDir);
  const palettes = uiuxSearch(q, ["colors"], 1, dataDir);
  const types = uiuxSearch(q, ["typography"], 1, dataDir);
  const rules = uiuxSearch(q, ["ux-guidelines", "landing", "products"], 3, dataDir);
  return {
    style: styles[0],
    palette: palettes[0],
    type: types[0],
    rules,
  };
}
