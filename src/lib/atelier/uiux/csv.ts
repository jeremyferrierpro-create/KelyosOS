/**
 * specs/080 — parseur CSV minimal pour le catalogue ui-ux-pro-max.
 *
 * Les CSV du skill contiennent des virgules et guillemets dans les
 * champs (`"Clean, simple, spacious…"`) : le parseur gère `"…"` et
 * `""` internes, ignore les lignes vides, borne à MAX_ROWS. Module
 * serveur uniquement (lit via `fs` avec dataDir injectable).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface CsvTable {
  headers: string[];
  rows: Record<string, string>[];
}

export const MAX_CSV_ROWS = 5_000;
export const DEFAULT_UIUX_DATA_DIR = ".qoder/skills/ui-ux-pro-max/data";

/** Parse un texte CSV : séparateur `,`, guillemets `"`, `""` = guillemet littéral. */
export function parseCsv(text: string, maxRows = MAX_CSV_ROWS): CsvTable {
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field); field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
      if (rows.length > maxRows) break;
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    if (row.some((c) => c.trim() !== "")) rows.push(row);
  }
  const headers = (rows.shift() ?? []).map((h) => h.trim());
  const out = rows.slice(0, maxRows).map((r) => {
    const rec: Record<string, string> = {};
    headers.forEach((h, i) => { rec[h] = (r[i] ?? "").trim(); });
    return rec;
  });
  return { headers, rows: out };
}

/** Charge un dataset `<name>.csv` depuis `dataDir` (défaut = skill ui-ux). */
export function loadDataset(name: string, dataDir = DEFAULT_UIUX_DATA_DIR): CsvTable {
  if (!/^[a-z0-9-]+$/i.test(name)) throw new Error(`Dataset ui-ux invalide : ${name}`);
  const text = readFileSync(join(dataDir, `${name}.csv`), "utf8");
  return parseCsv(text);
}
