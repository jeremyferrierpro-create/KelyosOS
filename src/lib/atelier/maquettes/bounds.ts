/**
 * Atelier maquettage — **bornes vérifiées avant dispatch** (`specs/032`, FR-014, T014).
 *
 * Les bornes ne sont **pas recopiées** : elles sont **lues** dans `src/lib/devtools/limits.ts`, qui est la seule
 * source côté navigateur des bornes appliquées avant tout appel réseau. Une borne recopiée serait une seconde
 * vérité qui diverge au premier changement — exactement le défaut que le module `limits` évite déjà par un test
 * de parité avec les schémas serveur.
 *
 * Un refus **nomme l'objet et la mesure**, et **aucun appel** n'est fait. Le serveur reste le seul juge : ces
 * bornes sont un refus *anticipé*, jamais une autorisation.
 */

import { BOUNDS } from "@/lib/devtools/limits";

/** Les deux bornes de `file.write`, lues à la source (pas de littéral ici). */
export const FILE_WRITE_BOUNDS = {
  subpathMax: BOUNDS.fileWrite.subpathMax,
  subpathMin: BOUNDS.fileWrite.subpathMin,
  contentMax: BOUNDS.fileWrite.contentMax,
} as const;

/** Les préfixes de chemin interdits en plus du confinement : ils sont hors du périmètre d'un projet. */
export const FORBIDDEN_PREFIXES = ["node_modules/", ".git/", "../", "/"] as const;

export interface ExportRequest {
  /** Le sous-chemin relatif demandé pour le fichier exporté. */
  readonly subpath: string;
  /** Le contenu TSX généré. */
  readonly content: string;
}

export type BoundsVerdict =
  | { readonly ok: true }
  | { readonly ok: false; readonly subject: string; readonly message: string };

/**
 * Vérifie les bornes **avant dispatch**. Refuse, en nommant l'objet et la mesure :
 *  - un sous-chemin vide ou trop long ;
 *  - un contenu vide (l'outil refuse un contenu vide : la borne basse est 1) ou trop long ;
 *  - un chemin absolu, remontant, ou visant `node_modules/` / `.git/`.
 */
export function checkExportBounds(request: ExportRequest): BoundsVerdict {
  const { subpath, content } = request;

  if (typeof subpath !== "string" || subpath.trim().length === 0) {
    return { ok: false, subject: "subpath", message: "sous-chemin vide — attendu : un chemin relatif non vide" };
  }
  if (subpath.length > FILE_WRITE_BOUNDS.subpathMax) {
    return {
      ok: false,
      subject: "subpath",
      message: `sous-chemin de ${subpath.length} caractères — borne : ${FILE_WRITE_BOUNDS.subpathMax}`,
    };
  }
  for (const prefixe of FORBIDDEN_PREFIXES) {
    if (subpath.startsWith(prefixe)) {
      return {
        ok: false,
        subject: "subpath",
        message: `sous-chemin refusé « ${subpath} » — préfixe interdit : ${prefixe}`,
      };
    }
  }
  if (subpath.includes("..")) {
    return { ok: false, subject: "subpath", message: `sous-chemin refusé « ${subpath} » — remontée interdite` };
  }

  if (typeof content !== "string" || content.length === 0) {
    return { ok: false, subject: "content", message: "contenu vide — l'outil refuse un contenu vide" };
  }
  if (content.length > FILE_WRITE_BOUNDS.contentMax) {
    return {
      ok: false,
      subject: "content",
      message: `contenu de ${content.length} caractères — borne : ${FILE_WRITE_BOUNDS.contentMax}`,
    };
  }

  return { ok: true };
}

/**
 * Le refus de confinement, dit **avant** l'appel : le serveur le refera (`resolveWithinRoot`), mais l'écran ne
 * doit pas envoyer une requête qui sera refusée. Rend `null` si le chemin est acceptable côté client.
 */
export function confinementWarning(subpath: string): string | null {
  if (subpath.startsWith("/")) return `chemin absolu refusé : ${subpath}`;
  if (subpath.includes("..")) return `remontée de répertoire refusée : ${subpath}`;
  for (const prefixe of FORBIDDEN_PREFIXES) {
    if (subpath.startsWith(prefixe)) return `préfixe interdit ${prefixe} : ${subpath}`;
  }
  return null;
}
