/**
 * Atelier maquettage — **largeurs fermées** (`specs/032`, FR-004, FR-007, T008).
 *
 * Trois largeurs, et **trois seulement** : mobile **390**, tablette **768**, desktop **1024**. Elles sont
 * alignées sur l'échelle **mesurée** du framework (`theme.css:327-331` : `sm 40rem · md 48rem · lg 64rem ·
 * xl 80rem · 2xl 96rem`, Tailwind 4.3.0) pour que le préfixe émis (`md:`, `lg:`) signifie **exactement** ce
 * que l'aperçu montre. Inventer un barème produirait un export qui ment.
 *
 * La correspondance largeur → préfixe est une **constante testée**, pas une coïncidence (FR-007).
 *
 * Ce module est **pur** : aucune I/O, aucune horloge.
 */

import type { MaquetteWidthId } from "./model";

export interface WidthSpec {
  readonly id: MaquetteWidthId;
  /** Libellé FR affiché par le sélecteur. */
  readonly label: string;
  /** Largeur d'aperçu en pixels CSS. */
  readonly px: number;
  /**
   * Préfixe Tailwind émis à partir de cette largeur. `""` = aucune media query : la largeur mobile est la
   * base, les deux autres **élargissent** (mobile-first, comme le framework).
   */
  readonly prefix: "" | "md:" | "lg:";
  /** Le point de rupture du framework dont ce préfixe est le nom, avec sa valeur mesurée. */
  readonly breakpoint: string;
}

/** Les trois largeurs, dans l'ordre du sélecteur (du plus étroit au plus large). **Liste fermée.** */
export const WIDTHS: readonly WidthSpec[] = [
  { id: "mobile", label: "Mobile", px: 390, prefix: "", breakpoint: "base — sous sm (40rem)" },
  { id: "tablet", label: "Tablette", px: 768, prefix: "md:", breakpoint: "md — 48rem (768 px)" },
  { id: "desktop", label: "Bureau", px: 1024, prefix: "lg:", breakpoint: "lg — 64rem (1024 px)" },
] as const;

/** Les identifiants, dans l'ordre. Rendus **dérivés** de `WIDTHS`. */
export const WIDTH_IDS: readonly MaquetteWidthId[] = WIDTHS.map((w) => w.id);

/** Vrai si `id` est une largeur connue. Ne lève pas : le refus est le métier de `validate.ts`. */
export function isWidthId(id: unknown): id is MaquetteWidthId {
  return typeof id === "string" && WIDTH_IDS.includes(id as MaquetteWidthId);
}

/** La spécification d'une largeur, ou `null` si elle n'est pas connue (aucun barème inventé). */
export function widthSpec(id: unknown): WidthSpec | null {
  return isWidthId(id) ? (WIDTHS.find((w) => w.id === id) ?? null) : null;
}

/**
 * Le préfixe Tailwind émis pour une largeur. Rend `null` pour une largeur inconnue : l'appelant **refuse**
 * plutôt que d'émettre une classe sans media query par défaut.
 */
export function prefixFor(id: unknown): "" | "md:" | "lg:" | null {
  return widthSpec(id)?.prefix ?? null;
}

/**
 * Le préfixe à émettre pour une largeur donnée **en fonction de la largeur de référence** (`base`). Utile au
 * générateur : une valeur posée sur mobile n'a pas besoin de préfixe ; la même posée sur tablette en a un.
 */
export function classFor(base: MaquetteWidthId, id: MaquetteWidthId, utility: string): string {
  const prefix = prefixFor(id);
  if (prefix === null) return utility;
  if (base === "mobile") return `${prefix}${utility}`;
  return prefix ? `${prefix}${utility}` : utility;
}
