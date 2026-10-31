/**
 * Construction de l'index du dépôt — couche fidèle (I/O seul) du résolveur PUR
 * `./evidence-index`. Aucune logique de résolution ici : marcher l'arborescence, lire les
 * fichiers SQL committés, et rien d'autre.
 *
 * N'est importé QUE par le garde d'invariant (Vitest) et par l'audit du catalogue (script) :
 * jamais par le code applicatif, pour ne pas traîner `node:fs` dans le bundle.
 */
import fs from "node:fs";
import path from "node:path";
import type { RepoIndex, SqlSource } from "./evidence-index";

/** Artefacts de build et dépendances : hors sujet d'une preuve d'inventaire. */
const SKIP = new Set(["node_modules", ".next", ".git", "dist", "build", "coverage", "test-results"]);

/** Racines où une preuve d'inventaire a le droit de vivre. */
export const DEFAULT_INDEX_ROOTS = ["src", "drizzle", "docs", "e2e", "scripts", "public", "specs"];

export function buildRepoIndex(root: string, tops: readonly string[] = DEFAULT_INDEX_ROOTS): RepoIndex {
  const files: string[] = [];
  const dirs: string[] = [];

  const walk = (abs: string, rel: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIP.has(entry.name) || entry.name.startsWith(".next")) continue;
      const r = rel.length === 0 ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        dirs.push(r);
        walk(path.join(abs, entry.name), r);
      } else if (entry.isFile()) {
        files.push(r);
      }
    }
  };

  for (const top of tops) walk(path.join(root, top), top);

  const sql: SqlSource[] = files
    .filter((f) => f.endsWith(".sql"))
    .map((f) => {
      let text = "";
      try {
        text = fs.readFileSync(path.join(root, f), "utf8");
      } catch {
        text = "";
      }
      return { path: f, text };
    });

  return { files, dirs, sql };
}
