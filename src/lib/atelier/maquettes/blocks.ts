/**
 * Atelier maquettage — **liste fermée des natures de bloc** (`specs/032`, FR-002, T005).
 *
 * Une seule liste vivante : l'écran **la lit**, il ne la redéclare pas. Toute nature hors de cette liste
 * produit un **refus nommé** (`validate.ts`) — jamais un bloc vide rendu « pour faire joli ».
 *
 * Pour chaque nature, trois choses et pas une de plus : son **libellé FR**, ce qu'elle **couvre** (ce qu'un
 * bloc de cette nature peut porter dans une maquette de page), et ce qu'elle **ne couvre pas** (la limite
 * affichée à l'écran pour que l'export ne promette pas autre chose que ce qu'il émet).
 *
 * Ce module est **pur** : aucune I/O, aucune horloge, aucun hasard (garde `absence-io.test.ts`).
 */

/** Les natures de bloc. **Liste fermée** — l'ajout d'une nature est un acte d'unité, pas une extension d'écran. */
export const BLOCK_KINDS = [
  "header",
  "nav",
  "hero",
  "section",
  "card_grid",
  "form",
  "table",
  "list",
  "aside",
  "footer",
] as const;

export type BlockKind = (typeof BLOCK_KINDS)[number];

export interface BlockKindSpec {
  /** Libellé français affiché à l'écran. */
  readonly label: string;
  /** Ce que la nature **couvre** : ce qu'un bloc de cette nature peut porter. */
  readonly covers: string;
  /** Ce que la nature **ne couvre pas** : la limite, dite à l'écran. */
  readonly notCovers: string;
}

export const BLOCK_KIND_SPECS: Readonly<Record<BlockKind, BlockKindSpec>> = {
  header: {
    label: "En-tête",
    covers: "un titre, un sous-titre et une zone d'action",
    notCovers: "aucun menu déroulant, aucune barre de recherche fonctionnelle",
  },
  nav: {
    label: "Navigation",
    covers: "des liens alignés, horizontaux ou verticaux",
    notCovers: "aucun routage : les liens sont du texte, pas des routes",
  },
  hero: {
    label: "Bandeau d'accroche",
    covers: "un titre fort, un paragraphe court, un appel à l'action",
    notCovers: "aucune image de fond gérée : le fond reste un jeton lu",
  },
  section: {
    label: "Section",
    covers: "un titre de section et un paragraphe",
    notCovers: "aucune imbrication récursive : la profondeur est bornée à un niveau",
  },
  card_grid: {
    label: "Grille de cartes",
    covers: "N cartes de même forme, en une à trois colonnes",
    notCovers: "aucune carte de taille différente, aucune mosaïque",
  },
  form: {
    label: "Formulaire",
    covers: "des champs libellés et un bouton de soumission",
    notCovers: "aucune validation de saisie : la maquette n'exécute rien",
  },
  table: {
    label: "Tableau",
    covers: "un en-tête et des lignes de texte",
    notCovers: "aucun tri, aucune pagination, aucune donnée réelle",
  },
  list: {
    label: "Liste",
    covers: "des éléments ordonnés ou non",
    notCovers: "aucun filtrage, aucun état de sélection",
  },
  aside: {
    label: "Colonne latérale",
    covers: "un encart complémentaire, à droite du flux principal",
    notCovers: "aucune position fixe ni flottante : elle reste dans le flux",
  },
  footer: {
    label: "Pied de page",
    covers: "une mention, des liens secondaires",
    notCovers: "aucune gestion de langue ni de version",
  },
};

/** Les natures, dans l'ordre d'affichage de la palette. Rendues **dérivées** de la constante, pas recopiées. */
export function blockKindList(): readonly BlockKind[] {
  return BLOCK_KINDS;
}

/** Vrai si `kind` est une nature **connue**. Ne lève pas : le refus est le métier de `validate.ts`. */
export function isBlockKind(kind: unknown): kind is BlockKind {
  return typeof kind === "string" && (BLOCK_KINDS as readonly string[]).includes(kind);
}

/** Le libellé FR d'une nature connue, ou `null` si elle ne l'est pas (aucun libellé inventé). */
export function blockKindLabel(kind: unknown): string | null {
  return isBlockKind(kind) ? BLOCK_KIND_SPECS[kind].label : null;
}
