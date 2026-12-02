/**
 * specs/081 — vérification structurelle du code généré (FR-005).
 *
 * Module PUR : analyse le texte des fichiers, jamais le système de
 * fichiers. Déterministe — un projet cohérent donne le même rapport.
 *
 * Vérifie : imports relatifs résolus, alias `@/` → `src/`, packages
 * externes whitelistés (deps du package.json), routes déclarées,
 * fichiers orphelins (hors points d'entrée).
 */

export interface CodeFile {
  path: string;
  content: string;
}

export interface MissingImport {
  file: string;
  specifier: string;
}

export interface UnknownPackage {
  file: string;
  specifier: string;
}

export interface CodeCheckResult {
  ok: boolean;
  filesScanned: number;
  importsChecked: number;
  missingImports: MissingImport[];
  unknownPackages: UnknownPackage[];
  orphanFiles: string[];
}

/** Extensions candidates pour résoudre un import relatif. */
const RESOLVE_EXTS = [".ts", ".tsx", ".js", ".jsx", ".css"];
const INDEX_FILES = ["index.ts", "index.tsx", "index.js", "index.jsx"];

/** Retire commentaires et gabarits pour ne pas analyser du bruit. */
function stripNoise(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1")
    .replace(/`(?:\\.|[^`\\])*`/g, "``");
}

/** Extrait les specifiers d'imports statiques et dynamiques. */
export function extractImports(content: string): string[] {
  const src = stripNoise(content);
  const out: string[] = [];
  const re = /(?:import|export)[^'"]*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|import\s*["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

function dirOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

function posixJoin(base: string, rel: string): string {
  const parts = `${base}/${rel}`.split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "" || p === ".") continue;
    if (p === "..") out.pop();
    else out.push(p);
  }
  return out.join("/");
}

/** `true` si `path` existe dans l'ensemble des fichiers produits. */
function fileExists(path: string, set: Set<string>): boolean {
  if (set.has(path)) return true;
  for (const ext of RESOLVE_EXTS) if (set.has(`${path}${ext}`)) return true;
  for (const idx of INDEX_FILES) if (set.has(`${path}/${idx}`)) return true;
  return false;
}

/** Point d'entrée Next.js ou fichier toujours légitime non importé. */
function isEntryPoint(path: string): boolean {
  return (
    /(^|\/)app\/(?:.*\/)?(page|layout|route|loading|error|not-found|template|default)\.(tsx?|jsx?)$/.test(path) ||
    /(^|\/)app\/(globals\.css|favicon\.ico)$/.test(path) ||
    path === "src/lib/site-content.ts" ||
    path === "src/db/schema.ts"
  );
}

/** Racine d'un package externe depuis un specifier (`next/font/google` → `next`). */
function packageRoot(spec: string): string {
  if (spec.startsWith("@")) return spec.split("/").slice(0, 2).join("/");
  return spec.split("/")[0];
}

/** Noms des deps déclarées dans un package.json (dependencies + devDependencies). */
export function packageDeps(packageJsonContent: string): string[] {
  try {
    const pkg = JSON.parse(packageJsonContent) as Record<string, unknown>;
    const names = new Set<string>();
    for (const key of ["dependencies", "devDependencies"] as const) {
      const block = pkg[key];
      if (block && typeof block === "object") {
        for (const name of Object.keys(block as Record<string, unknown>)) names.add(name);
      }
    }
    return [...names];
  } catch {
    return [];
  }
}

/**
 * Analyse un ensemble de fichiers `{path, content}` (paths relatifs
 * style `src/...`) + la liste des deps autorisées (package.json).
 */
export function checkCodeCoherence(files: CodeFile[], deps: string[]): CodeCheckResult {
  const set = new Set(files.map((f) => f.path));
  const depSet = new Set(deps);
  const missingImports: MissingImport[] = [];
  const unknownPackages: UnknownPackage[] = [];
  const imported = new Set<string>();
  let importsChecked = 0;

  for (const f of files) {
    if (!/\.(ts|tsx|js|jsx)$/.test(f.path)) continue;
    for (const spec of extractImports(f.content)) {
      importsChecked++;
      if (spec.startsWith(".")) {
        const target = posixJoin(dirOf(f.path), spec);
        if (!fileExists(target, set)) missingImports.push({ file: f.path, specifier: spec });
        else imported.add(target);
      } else if (spec.startsWith("@/")) {
        const target = `src/${spec.slice(2)}`;
        if (!fileExists(target, set)) missingImports.push({ file: f.path, specifier: spec });
        else imported.add(target);
      } else {
        const root = packageRoot(spec);
        if (!depSet.has(root)) unknownPackages.push({ file: f.path, specifier: spec });
      }
    }
  }

  const orphanFiles = files
    .filter((f) => /\.(ts|tsx)$/.test(f.path) && !isEntryPoint(f.path) && !imported.has(f.path) && !imported.has(`${f.path.replace(/\.tsx?$/, "")}`))
    .map((f) => f.path)
    .sort();

  return {
    ok: missingImports.length === 0 && unknownPackages.length === 0,
    filesScanned: files.length,
    importsChecked,
    missingImports,
    unknownPackages,
    orphanFiles,
  };
}

/** Section Markdown pour `verification.md` — checks nommés et mesurés. */
export function codeCheckMarkdown(r: CodeCheckResult): string {
  const lines = [
    "## Cohérence code",
    "",
    `- [${r.ok ? "x" : " "}] imports résolus — ${r.importsChecked} import(s) vérifié(s) sur ${r.filesScanned} fichier(s)`,
    `- [${r.missingImports.length === 0 ? "x" : " "}] aucun import manquant — ${r.missingImports.length} manquant(s)`,
    ...r.missingImports.slice(0, 10).map((m) => `  - ${m.file} → ${m.specifier}`),
    `- [${r.unknownPackages.length === 0 ? "x" : " "}] packages connus — ${r.unknownPackages.length} inconnu(s)`,
    ...r.unknownPackages.slice(0, 10).map((u) => `  - ${u.file} → ${u.specifier}`),
    `- [x] orphelins comptés — ${r.orphanFiles.length} fichier(s) non importé(s) hors points d'entrée`,
    ...r.orphanFiles.slice(0, 10).map((o) => `  - ${o}`),
    "",
  ];
  return lines.join("\n");
}
