/**
 * Atelier maquettage — **générateur TSX + classes Tailwind** (`specs/032`, FR-012, FR-013, FR-014, T012/T013).
 *
 * Ce module produit du **texte** et rien d'autre : aucun fichier, aucune requête, aucune exécution. Il est
 * **pur** et **déterministe** (mêmes entrées → même texte au caractère près), donc **diffable** — c'est ce qui
 * rend l'export relisible avant décision humaine.
 *
 * **L'échappement est écrit avant le rendu joli** (patron `030`) : tout texte saisi passe par `escapeJsx`, et le
 * test le montre sur la **chaîne produite**, pas sur une intention. Un texte hostile (`</div><script>`, `${…}`,
 * accolades, backslash, guillemets) ne peut pas fermer une expression ni injecter du code.
 *
 * Le code émis est **autonome** : il n'importe aucun module interne de Kelyos (FR-014) — `@/components/ui` n'a
 * pas de primitif de mise en page (mesuré), l'exporter créerait un fichier qui ne compile pas chez le client.
 */

import { BLOCK_KIND_SPECS, isBlockKind } from "./blocks";
import type { BlockDefinition, MaquetteProject } from "./model";
import { definitionOf, effectiveColumns, effectiveLabel, effectiveOrder, effectiveText } from "./model";
import { WIDTH_IDS, prefixFor, widthSpec } from "./widths";
import type { MaquetteWidthId } from "./model";
import type { ProposalVerdict } from "./tokens";
import { divergentBlock } from "./tokens";
import { validateProject } from "./validate";

/**
 * Échappe un texte pour JSX. Les six caractères qui peuvent fermer une expression ou injecter du code sont
 * traités : `<` `>` `{` `}` `"` et le backslash. Les retours à la ligne deviennent des espaces (une ligne de
 * texte par bloc), et les caractères de contrôle sont neutralisés.
 */
export function escapeJsx(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/</g, "\\u003C")
    .replace(/>/g, "\\u003E")
    .replace(/\{/g, "\\u007B")
    .replace(/\}/g, "\\u007D")
    .replace(/"/g, "\\u0022")
    // Neutraliser les caractères de contrôle est le but : la plage est écrite en échappements Unicode.
    .replace(/[\u0000-\u001f\u007f]/g, " ");
}

/** Nom de composant dérivé du nom de maquette : PascalCase, borné, sans accent ni ponctuation. */
export function componentName(projectName: string): string {
  const mots = projectName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean);
  const base = mots.map((m) => m[0]!.toUpperCase() + m.slice(1)).join("");
  const nom = base.length > 0 ? base : "Maquette";
  return /^[0-9]/.test(nom) ? `M${nom}` : nom;
}

/** Les classes d'une définition sur une largeur : colonnes et espacement, en multiples de `--spacing`. */
export function classesFor(def: BlockDefinition, width: MaquetteWidthId, columns: 1 | 2 | 3): string {
  const prefix = prefixFor(width) ?? "";
  const classes: string[] = [];
  if (def.spacing > 0) classes.push(`${prefix}p-${def.spacing}`);
  if (columns > 1) classes.push(`${prefix}grid`, `${prefix}grid-cols-${columns}`, `${prefix}gap-${def.spacing}`);
  return classes.join(" ");
}

export interface GenerateOptions {
  /** Les propositions de jetons à déclarer divergentes dans le texte produit (FR-011). */
  readonly proposals?: readonly ProposalVerdict[];
}

export interface GeneratedCode {
  readonly ok: boolean;
  /** Le texte TSX. Vide si le modèle est invalide : un modèle bancal ne descend pas dans le code. */
  readonly text: string;
  /** Les violations qui ont bloqué la génération, pour que l'écran les affiche. */
  readonly violations: readonly string[];
  /** Le nom de composant exporté. */
  readonly componentName: string;
}

/**
 * Génère le TSX d'un projet. **Bloqué** si le modèle est invalide (FR-003 + FR-013) : on n'exporte pas un
 * modèle fautif, et le refus nomme ce qui bloque.
 */
export function generateTsx(project: MaquetteProject, options: GenerateOptions = {}): GeneratedCode {
  const validation = validateProject(project);
  const nom = componentName(project.name);
  if (!validation.ok) {
    return {
      ok: false,
      text: "",
      componentName: nom,
      violations: validation.violations.map((v) => `${v.code} · ${v.subject} · ${v.message}`),
    };
  }

  const lignes: string[] = [];
  lignes.push("// Généré par l'atelier Maquettes de Kelyos — texte autonome, aucun import interne.");
  lignes.push("// Aperçu = projection ; l'export = ce texte. Pas de parité de pixels (limite dite).");
  const divergents = divergentBlock(options.proposals ?? []);
  if (divergents) {
    lignes.push(divergents);
  }
  lignes.push("");
  lignes.push(`export default function ${nom}() {`);
  lignes.push("  return (");
  lignes.push('    <main className="mx-auto flex max-w-5xl flex-col gap-6 p-6">');

  for (const width of WIDTH_IDS) {
    const ordre = effectiveOrder(project, width);
    if (ordre.length === 0) continue;
    lignes.push(`      {/* ${widthSpec(width)?.px ?? "?"} px — ${widthSpec(width)?.breakpoint ?? ""} */}`);
    for (const instanceId of ordre) {
      const instance = project.instances.find((i) => i.id === instanceId);
      if (!instance) continue;
      const def = definitionOf(project, instance);
      if (!def) continue;
      const label = escapeJsx(effectiveLabel(project, instance) ?? "");
      const text = escapeJsx(effectiveText(project, instance) ?? "");
      const columns = effectiveColumns(project, def, width);
      const classes = classesFor(def, width, columns);
      const balise = baliseFor(def);
      const kindLabel = isBlockKind(def.kind) ? BLOCK_KIND_SPECS[def.kind].label : def.kind;
      lignes.push(`      {/* ${kindLabel} · ${instanceId} */}`);
      lignes.push(`      <${balise}${classes ? ` className="${classes}"` : ""}>`);
      lignes.push(`        <h2 className="text-lg font-semibold">${label}</h2>`);
      lignes.push(`        <p className="text-sm text-text1">${text}</p>`);
      lignes.push(`      </${balise}>`);
    }
  }

  lignes.push("    </main>");
  lignes.push("  );");
  lignes.push("}");
  lignes.push("");

  return { ok: true, text: lignes.join("\n"), componentName: nom, violations: [] };
}

/** La balise HTML d'une nature de bloc. Toutes sont des balises sémantiques standard. */
function baliseFor(def: BlockDefinition): string {
  switch (def.kind) {
    case "header":
      return "header";
    case "nav":
      return "nav";
    case "footer":
      return "footer";
    case "aside":
      return "aside";
    case "form":
      return "form";
    case "table":
      return "table";
    case "list":
      return "ul";
    case "card_grid":
      return "div";
    case "hero":
      return "section";
    case "section":
      return "section";
    default:
      return "div";
  }
}

/** Une ligne de diff : inchangée, ajoutée ou retirée. */
export interface DiffLine {
  readonly kind: "same" | "add" | "del";
  readonly text: string;
  /** Numéro de ligne dans le texte **précédent** (1-based), `null` pour un ajout. */
  readonly beforeLine: number | null;
  /** Numéro de ligne dans le texte **nouveau**, `null` pour une suppression. */
  readonly afterLine: number | null;
}

/**
 * Diff ligne à ligne, **déterministe**, sans dépendance. Algorithme LCS classique : suffisant pour un fichier
 * généré de quelques dizaines de lignes, et il rend un résultat stable (aucun tri, aucune Map non ordonnée).
 */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const n = a.length;
  const m = b.length;
  // Table LCS (n+1) x (m+1) : bornée par la taille d'un fichier généré.
  const table: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i]!, beforeLine: i + 1, afterLine: j + 1 });
      i += 1;
      j += 1;
    } else if (table[i + 1]![j]! >= table[i]![j + 1]!) {
      out.push({ kind: "del", text: a[i]!, beforeLine: i + 1, afterLine: null });
      i += 1;
    } else {
      out.push({ kind: "add", text: b[j]!, beforeLine: null, afterLine: j + 1 });
      j += 1;
    }
  }
  while (i < n) {
    out.push({ kind: "del", text: a[i]!, beforeLine: i + 1, afterLine: null });
    i += 1;
  }
  while (j < m) {
    out.push({ kind: "add", text: b[j]!, beforeLine: null, afterLine: j + 1 });
    j += 1;
  }
  return out;
}

/** Le compte d'un diff, pour l'affichage : ce qui a été ajouté, retiré, laissé. */
export function diffSummary(lines: readonly DiffLine[]): { added: number; removed: number; same: number } {
  return {
    added: lines.filter((l) => l.kind === "add").length,
    removed: lines.filter((l) => l.kind === "del").length,
    same: lines.filter((l) => l.kind === "same").length,
  };
}

/** Le préfixe lisible d'une ligne de diff, comme un patch unifié. */
export function diffToPatch(lines: readonly DiffLine[]): string {
  return lines
    .map((l) => (l.kind === "add" ? `+ ${l.text}` : l.kind === "del" ? `- ${l.text}` : `  ${l.text}`))
    .join("\n");
}
