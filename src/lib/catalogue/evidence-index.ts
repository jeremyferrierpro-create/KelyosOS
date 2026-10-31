/**
 * Résolveur de preuves du catalogue — module PUR (FR-001).
 *
 * Pourquoi ce module existe : le catalogue des moteurs affirme des preuves (« ce fichier
 * prouve que le moteur marche »). Une affirmation d'inventaire n'a de valeur que si l'on
 * peut la vérifier sans bonne foi. Cet outil transforme une chaîne d'`evidence` en un état
 * parmi six, et rien d'autre : il ne juge ni la qualité d'un moteur, ni sa maturité.
 *
 * PURETÉ : aucune lecture de fichier, aucun `process`, aucun réseau. L'appelant injecte un
 * index du dépôt (`buildRepoIndex` côté script/test). C'est ce qui rend le résolveur testable
 * sur des index synthétiques ET partageable entre le test d'invariant et l'audit du catalogue
 * (FR-008 : une seule source de vérité pour les dénominateurs du §11.4).
 */
import type { EngineEntry } from "./types";

/* ── Index injecté ─────────────────────────────────────────────────────────────── */

export interface SqlSource {
  /** Chemin relatif POSIX, ex. `drizzle/0017_crm_governed.sql`. */
  path: string;
  /** Contenu texte, fourni par l'appelant (le module ne lit pas). */
  text: string;
}

export interface RepoIndex {
  /** Tous les fichiers, chemins relatifs POSIX (`src/lib/kernel/tools.ts`). */
  files: readonly string[];
  /** Tous les répertoires, chemins relatifs POSIX (`src/lib/kernel`). */
  dirs: readonly string[];
  /** Fichiers SQL committés, pour résoudre une table citée en preuve. */
  sql?: readonly SqlSource[];
}

/* ── États d'une entrée de preuve ──────────────────────────────────────────────── */

/**
 * - `exact`     : le CHEMIN cité désigne un artefact présent. Seule catégorie qui valide
 *                 vraiment la preuve déclarée.
 * - `table`     : aucune route de fichier, mais le nom de table cité apparaît dans un `.sql`
 *                 committé (preuve de schéma, donc preuve réelle).
 * - `external`  : l'entrée porte le marqueur `hors dépôt` et dit où elle vit. Admise, mais ne
 *                 compte pas comme preuve du dépôt.
 * - `prose`     : aucun jeton de chemin — une affirmation, pas une preuve.
 * - `imprecise` : seul le NOM du fichier est reconnaissable, trouvé ailleurs dans le dépôt.
 *                 Cela prouve que la citation est floue, pas que la capacité existe.
 * - `absent`    : jeton de chemin sans contrepartie dans le dépôt.
 */
export type EntryState = "exact" | "table" | "external" | "prose" | "imprecise" | "absent";

export interface EntryStatus {
  state: EntryState;
  /** Explication lisible : jeton → ce qui a été trouvé. */
  detail: string;
  /** Chemin résolu quand `state === "exact"` (sert à I3b). */
  resolvedPath?: string;
}

/** Marqueur explicite : la preuve vit dans un AUTRE dépôt (legacy ARIA, référence OS2). */
export const MARKER_HORS_DEPOT = "hors dépôt";

/* ── Extraction des jetons de chemin ───────────────────────────────────────────── */

/**
 * Une entrée d'`evidence` est souvent de la prose annotée (« kernel/auth.test.ts (181 tests) »,
 * « src/lib/rag/*.test.ts (unit) », voire une phrase entière). Seuls les jetons qui ressemblent
 * à un chemin ou à un nom de fichier sont vérifiables ; le reste est déclaré prose, ce qui est
 * un bucket distinct de l'absence — accuser la prose de « fantôme » serait une fausse accusation.
 *
 * Les classes incluent `,`, `[`, `]`, `{`, `}` parce que les preuves citent des routes App Router
 * (`[id]`) et des regroupements (`{contacts,deals,pipeline}`) : les exclure faisait passer des
 * routes RÉELLES pour des fantômes.
 */
const TOKEN_RE =
  /(?:[\w.\-,\[\]{}]+\/)+[\w.\-,\[\]{}*]+|\b[\w.-]+\.(?:ts|tsx|js|mjs|sql|md|json|py)\b|\/api\/[\w\-,[\]{}/*]+/g;

/** Vraie route : au moins un segment de deux caractères et des minuscules (un chemin). */
function looksLikePath(token: string): boolean {
  if (!/[a-zA-Z]/.test(token)) return false; // « 4/4 », « 18/18 » : compte, pas chemin
  const segments = token.split("/").filter((s) => s.length > 0);
  // « GET/POST », « A/B » : prose en majuscules ou segments d'un caractère — pas des chemins.
  if (segments.some((s) => s.length < 2)) return false;
  if (segments.every((s) => s === s.toUpperCase())) return false;
  return true;
}

export function extractPathTokens(entry: string): string[] {
  const tokens = new Set<string>();
  for (const m of entry.match(TOKEN_RE) ?? []) {
    const cleaned = m.replace(/[.,;:)]+$/, "");
    if (looksLikePath(cleaned)) tokens.add(cleaned);
  }
  return [...tokens];
}

/** `a/{b,c}/d` → [`a/b/d`, `a/c/d`]. */
export function expandBraces(token: string): string[] {
  const match = token.match(/\{([^{}]*)\}/);
  if (!match) return [token];
  const before = token.slice(0, match.index as number);
  const after = token.slice((match.index as number) + match[0].length);
  const out: string[] = [];
  for (const alternative of match[1].split(",")) {
    for (const tail of expandBraces(after)) out.push(`${before}${alternative.trim()}${tail}`);
  }
  return out;
}

/** Forme canonique : ponctuation de fin retirée, `/api/x` rattaché à l'App Router. */
export function normalize(token: string): string {
  const s = token
    .trim()
    .replace(/\*+$/, "")
    .replace(/\/+$/, "")
    .replace(/[.,;:]+$/, "");
  // Barre oblique initiale tolérée : les preuves citent « /api/stt » comme « api/stt ».
  const rooted = s.replace(/^\/+/, "");
  const api = rooted.match(/^(?:src\/app\/)?(api\/.+)$/);
  if (api) return `src/app/${api[1]}`;
  return rooted;
}

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\,]/g, "\\$&").replace(/\*+/g, ".*");
  return new RegExp(`^${escaped}$`);
}

const EXTS = ["", ".ts", ".tsx", ".md", ".sql", ".mjs", ".json", "/route.ts"];

/* ── Résolution d'un jeton ─────────────────────────────────────────────────────── */

export interface TokenHit {
  /** `exact` = le chemin cité est présent ; `name` = seul le nom est reconnaissable. */
  kind: "exact" | "name";
  where: string;
  /** Nombre d'artefacts correspondant au motif (>1 = citation ambiguë). */
  matches: number;
  /** Chemin résolu (pour `exact`). */
  path: string;
}

function basename(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? p : p.slice(i + 1);
}

export function resolveToken(index: RepoIndex, raw: string): TokenHit | null {
  const token = raw.trim();
  if (token.length === 0) return null;
  const files = index.files;
  const dirs = index.dirs;
  const fileSet = new Set(files);
  const dirSet = new Set(dirs);

  // 1. Glob (« src/lib/rag/*.test.ts ») : soldé par un fichier présent, ou par un répertoire
  //    réel quand le motif ne correspond à rien (« le dossier existe, le motif est ancien »).
  if (token.includes("*")) {
    const re = globToRegExp(normalize(token));
    const hits = files.filter((f) => re.test(f));
    if (hits.length > 0) return { kind: "exact", where: hits[0], matches: hits.length, path: hits[0] };
    const dir = token.replace(/\/[^/]*\*.*$/, "");
    if (dir.length > 0 && dirSet.has(dir)) {
      return { kind: "exact", where: `${dir}/ — répertoire présent, motif non soldé`, matches: 0, path: dir };
    }
  }

  const clean = normalize(token);

  // 2. Chemin exact, avec ou sans extension, répertoire, ou route App Router (`…/route.ts`).
  for (const ext of EXTS) {
    if (fileSet.has(`${clean}${ext}`)) return { kind: "exact", where: `${clean}${ext}`, matches: 1, path: `${clean}${ext}` };
  }
  if (dirSet.has(clean)) return { kind: "exact", where: `${clean}/ — répertoire`, matches: 1, path: clean };

  // 3. Chemin relatif à une racine non écrite : `kernel/execution.ts` désigne `src/lib/…`.
  //    La correspondance par SUFFIXE valide un CHEMIN, pas seulement un nom — elle n'a donc de
  //    sens QUE si le jeton contient un séparateur. Sans cette garde, un banal `route.test.ts`
  //    collerait à quatorze fichiers et gonflerait le compteur de preuves.
  if (clean.includes("/")) {
    const needle = `/${clean}`;
    const suffixFiles = files.filter((f) => EXTS.some((ext) => f.endsWith(`${needle}${ext}`)));
    if (suffixFiles.length > 0) {
      return { kind: "exact", where: `${suffixFiles[0]} (chemin relatif résolu)`, matches: suffixFiles.length, path: suffixFiles[0] };
    }
    const suffixDirs = dirs.filter((d) => d.endsWith(needle));
    if (suffixDirs.length > 0) {
      return { kind: "exact", where: `${suffixDirs[0]}/ — répertoire résolu`, matches: suffixDirs.length, path: suffixDirs[0] };
    }
  }

  // 4. Nom de fichier seul, trouvé n'importe où : citation imprécise, JAMAIS « exact ».
  const base = basename(clean);
  if (base.includes(".")) {
    const hits = files.filter((f) => basename(f) === base);
    if (hits.length > 0) return { kind: "name", where: hits[0], matches: hits.length, path: hits[0] };
    const withExt = files.filter((f) => basename(f) === `${base}.ts` || basename(f) === `${base}.tsx`);
    if (withExt.length > 0) return { kind: "name", where: withExt[0], matches: withExt.length, path: withExt[0] };
    return null;
  }
  return null;
}

/* ── Résolution d'une entrée complète ──────────────────────────────────────────── */

/** Artefact de preuve EXÉCUTABLE : ce qui prouve qu'une vérification a vraiment tourné. */
export function isLiveProofPath(p: string): boolean {
  return (
    /^scripts\/verify-[\w.-]+\.(ts|mjs)$/.test(p) ||
    /^e2e\/[\w.-]+\.spec\.ts$/.test(p) ||
    /\/[\w.-]*\.integration\.test\.ts$/.test(p) ||
    /^[\w.-]+\.integration\.test\.ts$/.test(p)
  );
}

function findSqlTable(index: RepoIndex, entry: string): { table: string; path: string } | null {
  const sources = index.sql ?? [];
  if (sources.length === 0) return null;
  const names = entry.match(/\b[a-z]+_[a-z_]{3,}\b/g) ?? [];
  for (const table of names) {
    const hit = sources.find((s) => s.text.includes(`"${table}"`) || s.text.includes(` ${table}`));
    if (hit) return { table, path: hit.path };
  }
  return null;
}

export function resolveEntry(index: RepoIndex, entry: string): EntryStatus {
  const tokens = extractPathTokens(entry);

  if (tokens.length === 0) {
    // Table de base citée en preuve (« kernel_projects (migration 0015) ») : vérifiée dans le SQL
    // réellement committé — c'est une preuve de schéma, donc une preuve réelle.
    const sql = findSqlTable(index, entry);
    if (sql) return { state: "table", detail: `${sql.table} → ${sql.path}`, resolvedPath: sql.path };
    if (entry.toLowerCase().includes(MARKER_HORS_DEPOT)) {
      return { state: "external", detail: entry.trim() };
    }
    return { state: "prose", detail: entry.trim() };
  }

  let imprecise: string | null = null;
  for (const raw of tokens) {
    for (const t of expandBraces(raw)) {
      const hit = resolveToken(index, t);
      if (!hit) continue;
      const label = hit.matches > 1 ? `${hit.where} (+${hit.matches - 1} autres)` : hit.where;
      if (hit.kind === "exact") return { state: "exact", detail: `${t} → ${label}`, resolvedPath: hit.path };
      if (imprecise === null) imprecise = `${t} → ${label} (même nom, ailleurs dans le dépôt)`;
    }
  }

  // Aucun chemin exact : la marque « hors dépôt » explique alors loyalement où est l'artefact.
  if (entry.toLowerCase().includes(MARKER_HORS_DEPOT)) {
    return { state: "external", detail: entry.trim() };
  }
  const sql = findSqlTable(index, entry);
  if (sql) return { state: "table", detail: `${sql.table} → ${sql.path}`, resolvedPath: sql.path };
  if (imprecise !== null) return { state: "imprecise", detail: imprecise };
  return { state: "absent", detail: tokens.join(" | ") };
}

/* ── Rapport par moteur et violations d'invariants ─────────────────────────────── */

export interface EvidenceReport {
  entries: { entry: string; status: EntryStatus }[];
  /** Entrées qui prouvent réellement la présence d'un artefact du dépôt. */
  proven: EntryStatus[];
  /** Entrées en violation d'I1 (nom seul, ou jeton introuvable, sans marqueur). */
  rejected: EntryStatus[];
  external: number;
  prose: number;
  /** Chemin d'un artefact de preuve exécutable, si une entrée exacte en désigne un (I3b). */
  liveProofPath: string | null;
}

export function reportEvidence(index: RepoIndex, entries: readonly string[]): EvidenceReport {
  const resolved = entries.map((entry) => ({ entry, status: resolveEntry(index, entry) }));
  const proven: EntryStatus[] = [];
  const rejected: EntryStatus[] = [];
  let external = 0;
  let prose = 0;
  let liveProofPath: string | null = null;
  for (const { status } of resolved) {
    if (status.state === "exact" || status.state === "table") {
      proven.push(status);
      if (status.state === "exact" && status.resolvedPath && isLiveProofPath(status.resolvedPath)) {
        liveProofPath ??= status.resolvedPath;
      }
    } else if (status.state === "imprecise" || status.state === "absent") {
      rejected.push(status);
    } else if (status.state === "external") {
      external += 1;
    } else {
      prose += 1;
    }
  }
  return { entries: resolved, proven, rejected, external, prose, liveProofPath };
}

/** Maturité qui AFFIRME un réel : elle ne peut reposer sur zéro preuve présente dans le dépôt. */
const MATURITY_REQUIRING_PROOF = new Set(["TESTED", "INTEGRATED", "PROVEN"]);
/** Validation qui affirme une exécution observée : elle doit citer l'artefact qui l'exécute. */
const VALIDATION_REQUIRING_LIVE_PROOF = new Set(["PROVEN-LIVE", "E2E-PASSED"]);

export type InvariantKind = "I1" | "I3a" | "I3b";

export interface InvariantViolation {
  engineId: string;
  legacyNumber: number | null;
  kind: InvariantKind;
  detail: string;
}

/**
 * I1 — toute entrée de preuve est exacte (ou table de schéma committé), ou prose, ou marquée
 *      `hors dépôt`.
 * I3a — une maturité affirmée (TESTED/INTEGRATED/PROVEN) exige ≥ 1 preuve du dépôt.
 * I3b — une validation « exécutée » (PROVEN-LIVE/E2E-PASSED) exige ≥ 1 artefact de preuve
 *        exécutable cité exactement.
 */
export function checkEvidenceInvariants(index: RepoIndex, engines: readonly EngineEntry[]): InvariantViolation[] {
  const out: InvariantViolation[] = [];
  for (const e of engines) {
    const report = reportEvidence(index, e.evidence);
    for (const r of report.rejected) {
      out.push({ engineId: e.id, legacyNumber: e.legacyNumber, kind: "I1", detail: r.detail });
    }
    if (MATURITY_REQUIRING_PROOF.has(e.implementationStatus) && report.proven.length === 0) {
      out.push({
        engineId: e.id,
        legacyNumber: e.legacyNumber,
        kind: "I3a",
        detail: `déclaré ${e.implementationStatus} sans aucune preuve présente dans le dépôt (${report.entries.length} entrée(s) d'evidence)`,
      });
    }
    if (VALIDATION_REQUIRING_LIVE_PROOF.has(e.validationStatus) && report.liveProofPath === null) {
      out.push({
        engineId: e.id,
        legacyNumber: e.legacyNumber,
        kind: "I3b",
        detail: `déclaré ${e.validationStatus} sans citer un artefact de preuve exécutable (scripts/verify-*, e2e/*.spec.ts, *.integration.test.ts)`,
      });
    }
  }
  return out;
}

/** Dénominateurs du §11.4 — produits par le MÊME code que le garde (FR-008). */
export interface EvidenceDenominators {
  engines: number;
  declared: number;
  exact: number;
  table: number;
  imprecise: number;
  absent: number;
  prose: number;
  external: number;
  complete: number;
  partial: number;
  withoutExactProof: string[];
}

export function computeDenominators(index: RepoIndex, engines: readonly EngineEntry[]): EvidenceDenominators {
  const d: EvidenceDenominators = {
    engines: engines.length,
    declared: 0,
    exact: 0,
    table: 0,
    imprecise: 0,
    absent: 0,
    prose: 0,
    external: 0,
    complete: 0,
    partial: 0,
    withoutExactProof: [],
  };
  for (const e of engines) {
    const r = reportEvidence(index, e.evidence);
    d.declared += e.evidence.length;
    d.prose += r.prose;
    d.external += r.external;
    for (const p of r.proven) {
      if (p.state === "table") d.table += 1;
      else d.exact += 1;
    }
    for (const x of r.rejected) {
      if (x.state === "imprecise") d.imprecise += 1;
      else d.absent += 1;
    }
    if (r.proven.length === 0) d.withoutExactProof.push(`#${e.legacyNumber ?? "-"} ${e.id}`);
    else if (r.rejected.length > 0) d.partial++;
    else d.complete++;
  }
  return d;
}
