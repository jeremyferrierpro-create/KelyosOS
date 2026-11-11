/**
 * Atelier — natures de diagrammes TENUES par le moteur local (`specs/030`, FR-003, décision D-2).
 *
 * La liste est la SEULE source vivante : l'écran la lit, il ne la re-déclare pas (patron `RELANCE_STAGES`
 * de `specs/044`). Une syntaxe réelle de Mermaid mais absente de cette liste est **refusée avec son motif**,
 * jamais rendue à peu près : un rectangle vide sur une syntaxe incomprise est une réussite fausse.
 *
 * `usecase` est `held: false` parce que Mermaid n'a **aucune** syntaxe native pour les cas d'usage
 * (mesuré à l'ouverture, `spec.md` § 1 ligne 9 et décision **D-1**) : l'afficher « grisé avec son motif »
 * vaut mieux que d'écrire en silence un second moteur de mise en page.
 */

export type DiagramKindId =
  | "flowchart"
  | "class"
  | "sequence"
  | "er"
  | "c4"
  | "usecase";

export interface DiagramKind {
  id: DiagramKindId;
  /** Libellé rendu à l'écran (le produit est en français). */
  label: string;
  /** En-tête Mermaid reconnu par l'analyseur (plusieurs alias possibles). */
  headers: readonly string[];
  /** Ce que le sous-ensemble tenu couvre, écrit pour être lu par l'opérateur. */
  couvre: string;
  /** `false` = la nature est demandée par le produit mais ne peut pas être tenue ici. */
  held: boolean;
  /** Motif du refus, rendu à l'écran quand `held` est `false`. */
  motif?: string;
}

export const DIAGRAM_KINDS: readonly DiagramKind[] = [
  {
    id: "flowchart",
    label: "Flux",
    headers: ["flowchart TD", "flowchart LR", "flowchart BT", "flowchart RL", "graph TD", "graph LR", "graph BT", "graph RL"],
    couvre: "nœuds `[carré]`, `(arrondi)`, `{losange}`, `([stade])`, arêtes `-->`, `---`, `-.->`, `==>`, étiquette par `|texte|` ou `-- texte -->`",
    held: true,
  },
  {
    id: "class",
    label: "Classes UML",
    headers: ["classDiagram"],
    couvre: "`class Nom { +champ: Type }`, relations `<|--`, `*--`, `o--`, `-->`, `..>` et membre libre `Nom : +champ`",
    held: true,
  },
  {
    id: "sequence",
    label: "Séquence",
    headers: ["sequenceDiagram"],
    couvre: "`participant` / `actor`, messages `->>`, `-->`, `->`, `-->>`, blocs `loop` / `alt` + `else` + `end`",
    held: true,
  },
  {
    id: "er",
    label: "Entité-relations (ERD)",
    headers: ["erDiagram"],
    couvre: "relations `||--o{`, `}o--o{`, `||--|{` avec étiquette, blocs d'attributs `Type nom [PK|FK|UK]`",
    held: true,
  },
  {
    id: "c4",
    label: "C4",
    headers: ["C4Context", "C4_Container", "C4Component", "C4Container", "C4Component "],
    couvre: "`Person(…, \"…\")`, `System`/`System_Boundary`/`Container`/`Container_Boundary`/`Component`, `Rel(de, vers, \"libellé\")`",
    held: true,
  },
  {
    id: "usecase",
    label: "Cas d'usage",
    headers: [],
    couvre: "—",
    held: false,
    motif:
      "Mermaid n'a aucune syntaxe native de cas d'usage. Le rendre exigerait un second moteur de mise en page " +
      "(ellipses et associations), ce que la décision D-1 refuse d'écrire sans commande du produit.",
  },
] as const;

/** Seules les natures tenues sont rendables ; la liste est dérivée, jamais recopiée ailleurs. */
export const HELD_KINDS: readonly DiagramKind[] = DIAGRAM_KINDS.filter((k) => k.held);

export function findKindByHeader(line: string): DiagramKind | undefined {
  const normalise = line.trim().replace(/\s+/g, " ");
  return DIAGRAM_KINDS.find((k) =>
    k.headers.some((h) => normalise === h || normalise.toLowerCase() === h.toLowerCase()),
  );
}

export function kindById(id: DiagramKindId): DiagramKind {
  const found = DIAGRAM_KINDS.find((k) => k.id === id);
  if (!found) throw new Error(`nature inconnue : ${id}`);
  return found;
}
