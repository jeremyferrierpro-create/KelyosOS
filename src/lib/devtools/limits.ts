/**
 * Kelyos — bornes d'arguments du shell de développement (module **PUR**, aucune I/O).
 *
 * Feature 020 (P055) · FR-009.
 *
 * Ces valeurs sont la **seule source** côté navigateur des bornes appliquées avant
 * tout appel réseau. Elles doivent rester **identiques** aux schémas zod serveur des
 * outils (`src/lib/kernel/tools-dev.ts`, `tools.ts`, `tools-specialized.ts`) : c'est
 * un test, pas une promesse (`src/lib/devtools/limits.parity.test.ts`, T018/FR-009).
 * Le serveur reste le **seul juge** — une borne client est un refus *anticipé*, jamais
 * une autorisation.
 *
 * Aucun import de `node:*` ici : le module est bundlé dans le navigateur.
 */

export interface NumBound {
  readonly min: number;
  readonly max: number;
  readonly def: number;
}

/** Bornes copiées **telles quelles** des schémas serveur (source commentée en face). */
export const BOUNDS = {
  /** `code.execute` — `code` min(1).max(10_000), `timeoutMs` int [100, 30_000] def 5_000. */
  codeExecute: {
    codeMin: 1,
    codeMax: 10_000,
    timeoutMs: { min: 100, max: 30_000, def: 5_000 } as NumBound,
  },
  /** `test.run` — `path` max(200), `testNamePattern` max(200), `timeoutMs` [5_000, 120_000] def 60_000. */
  testRun: {
    pathMax: 200,
    patternMax: 200,
    timeoutMs: { min: 5_000, max: 120_000, def: 60_000 } as NumBound,
  },
  /** `file.write` — `subpath` min(1).max(200), `content` max(500_000). */
  fileWrite: {
    subpathMin: 1,
    subpathMax: 200,
    contentMax: 500_000,
  },
  /** `project.analyze` — `subpath` max(200), `maxEntries` int [1, 50_000] def 5_000. */
  projectAnalyze: {
    subpathMax: 200,
    maxEntries: { min: 1, max: 50_000, def: 5_000 } as NumBound,
  },
  /** `code.analyze` — `subpath` min(1).max(300), `maxDepth` int [1, 10] def 3. */
  codeAnalyze: {
    subpathMin: 1,
    subpathMax: 300,
    maxDepth: { min: 1, max: 10, def: 3 } as NumBound,
  },
} as const;

/** Identifiants des outils que le shell peut piloter (liste verrouillée par test). */
export const PILOTED_TOOLS = [
  "code.execute",
  "test.run",
  "file.write",
  "project.analyze",
  "code.analyze",
  "system.info",
] as const;

export type BoundViolation = {
  ok: false;
  /** Cause fermée — rendue telle quelle à l'écran. */
  reason: "vide" | "trop_long" | "absolu" | "hors_perimetre" | "nombre_hors_borne";
  message: string;
};

export type BoundResult<T> = { ok: true; value: T } | BoundViolation;

/**
 * Une chaîne est-elle un chemin **relatif sûr** au sens du serveur ?
 * Le noyau refuse `path.isAbsolute` et tout ce qui remonte hors de `root`
 * (`resolveWithinRoot`). La garde client reprend ces deux interdictions, de façon
 * **plateforme-indépendante** (le navigateur ne connaît pas le root du serveur) :
 * séparateurs `/` et `\`, lettres de lecteur (`C:`), UNC (`\\serveur`).
 */
export function checkRelativePath(
  raw: string,
  opts: { label: string; min?: number; max: number },
): BoundResult<string> {
  const value = raw ?? "";
  const min = opts.min ?? 0;
  if (value.trim().length === 0) {
    // `min === 0` = la cible vide est licite (le serveur a un `.default("")` : tout le dépôt).
    if (min === 0) return { ok: true, value: "" };
    return { ok: false, reason: "vide", message: `${opts.label} : chemin requis.` };
  }
  if (value.length < min) {
    return { ok: false, reason: "vide", message: `${opts.label} : au moins ${min} caractère(s) attendu(s).` };
  }
  if (value.length > opts.max) {
    return {
      ok: false,
      reason: "trop_long",
      message: `${opts.label} : ${value.length} caractères, borne serveur ${opts.max}.`,
    };
  }
  // Absolute POSIX / Windows / UNC
  if (value.startsWith("/") || value.startsWith("\\") || /^[a-zA-Z]:/.test(value)) {
    return { ok: false, reason: "absolu", message: `${opts.label} : chemin absolu interdit.` };
  }
  const segments = value.split(/[/\\]/);
  if (segments.some((s) => s === "..")) {
    return {
      ok: false,
      reason: "hors_perimetre",
      message: `${opts.label} : remontée hors du périmètre du dépôt (« .. »).`,
    };
  }
  return { ok: true, value };
}

/** Chaîne bornée (longueur), sans interprétation d'échappements — contenu littéral. */
export function checkText(
  value: string,
  opts: { label: string; min?: number; max: number },
): BoundResult<string> {
  const v = value ?? "";
  const min = opts.min ?? 0;
  if (v.length < min) {
    return { ok: false, reason: "vide", message: `${opts.label} : au moins ${min} caractère(s) attendu(s).` };
  }
  if (v.length > opts.max) {
    return {
      ok: false,
      reason: "trop_long",
      message: `${opts.label} : ${v.length} caractères, borne serveur ${opts.max}.`,
    };
  }
  return { ok: true, value: v };
}

/** Entier dans sa fenêtre (le serveur fait `z.coerce.number().int()` : on refuse le flottant). */
export function checkInt(
  raw: string,
  opts: { label: string; bound: NumBound },
): BoundResult<number> {
  const t = (raw ?? "").trim();
  if (!/^-?\d+$/.test(t)) {
    return {
      ok: false,
      reason: "nombre_hors_borne",
      message: `${opts.label} : entier requis (reçu « ${t} »).`,
    };
  }
  const n = Number(t);
  if (!Number.isSafeInteger(n) || n < opts.bound.min || n > opts.bound.max) {
    return {
      ok: false,
      reason: "nombre_hors_borne",
      message: `${opts.label} : hors borne serveur [${opts.bound.min}, ${opts.bound.max}].`,
    };
  }
  return { ok: true, value: n };
}
