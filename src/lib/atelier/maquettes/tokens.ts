/**
 * Atelier maquettage — **lecteur de jetons** (`specs/032`, FR-009, FR-010, FR-011, T010).
 *
 * Les jetons sont **lus à la source** — les variables CSS du document, elles-mêmes posées par
 * `src/app/globals.css` — et **jamais** recopiés dans une table TypeScript. Ce module ne touche pas `document` :
 * il reçoit un **lecteur injecté** (`TokenReader`), ce qui le rend pur, testable sans navigateur, et vérifiable
 * par la garde `absence-io.test.ts`.
 *
 * Trois choses sont dites à l'écran et pas sous-entendues (FR-010) :
 *  - les **4** valeurs `:root` **sans alias** Tailwind (`--line-strong`, `--accent-soft`, `--radius`,
 *    `--shadow-win`) ne sont **pas** proposées comme classe utilitaire ;
 *  - les **2** noms **redéclarés** avec une autre valeur (`--font-sans`, `--font-mono`) affichent **les deux
 *    valeurs en regard** — la pile de secours est perdue dans l'utilitaire ;
 *  - les **espacements** viennent du framework (`--spacing: 0.25rem`), l'atelier n'invente pas de barème.
 *
 * Une **proposition** de valeur (FR-011) est stockée dans la maquette, **marquée divergente** tant qu'elle n'est
 * pas dans la source, et exportée comme **bloc explicite**. La divergence est nommée, jamais fondue.
 */

/**
 * Ce que l'appelant injecte : une fonction qui rend la valeur d'une variable CSS du `:root`, ou `null` si elle
 * n'est pas définie. En navigateur : `(n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || null`.
 * En test : une table. Le module ne sait pas laquelle des deux on lui donne.
 */
export type TokenReader = (name: string) => string | null;

/** Les noms de `:root` que l'atelier connaît. Ce sont des **noms**, jamais des valeurs. */
export const ROOT_TOKEN_NAMES = [
  "--bg-0",
  "--bg-1",
  "--bg-2",
  "--bg-3",
  "--line",
  "--line-strong",
  "--text-0",
  "--text-1",
  "--text-2",
  "--text-3",
  "--accent",
  "--accent-2",
  "--accent-soft",
  "--good",
  "--warn",
  "--bad",
  "--radius",
  "--shadow-win",
  "--font-sans",
  "--font-mono",
] as const;

/**
 * Les alias `@theme inline` : nom d'alias → variable `:root` qu'il référence. C'est une **carte de noms**,
 * pas une table de valeurs — une valeur recopiée ici serait le défaut que FR-009 interdit.
 */
export const THEME_ALIASES: ReadonlyArray<{ alias: string; target: string }> = [
  { alias: "--color-bg0", target: "--bg-0" },
  { alias: "--color-bg1", target: "--bg-1" },
  { alias: "--color-bg2", target: "--bg-2" },
  { alias: "--color-bg3", target: "--bg-3" },
  { alias: "--color-line", target: "--line" },
  { alias: "--color-text0", target: "--text-0" },
  { alias: "--color-text1", target: "--text-1" },
  { alias: "--color-text2", target: "--text-2" },
  { alias: "--color-text3", target: "--text-3" },
  { alias: "--color-accent", target: "--accent" },
  { alias: "--color-accent2", target: "--accent-2" },
  { alias: "--color-good", target: "--good" },
  { alias: "--color-warn", target: "--warn" },
  { alias: "--color-bad", target: "--bad" },
  { alias: "--font-sans", target: "--font-sans" },
  { alias: "--font-mono", target: "--font-mono" },
];

/**
 * Les **4** valeurs `:root` qu'aucun alias n'expose : elles ne peuvent pas devenir une classe utilitaire, et le
 * panneau le **dit** (FR-010). La liste est gelée : la mesure du 08/11 en rend quatre, pas trois ni cinq.
 */
export const UNEXPOSED_TOKENS = ["--line-strong", "--accent-soft", "--radius", "--shadow-win"] as const;

/**
 * Les **2** noms redéclarés : l'alias porte le même nom mais **une autre valeur** (la pile de secours est
 * perdue). Les deux valeurs sont affichées **en regard**.
 */
export const REDECLARED_TOKENS = ["--font-sans", "--font-mono"] as const;

/** L'échelle d'espacement vient du framework : cette valeur est **lue**, pas inventée. */
export const SPACING_VAR = "--spacing";

export interface TokenValue {
  readonly name: string;
  /** Valeur lue dans le document, ou `null` si la variable n'est pas définie. */
  readonly value: string | null;
}

export interface RedecldaredToken {
  readonly name: string;
  /** Valeur `:root` (celle du document). */
  readonly rootValue: string | null;
  /** Valeur portée par l'alias `@theme inline` (la seconde lecture, avec le même nom). */
  readonly aliasValue: string | null;
  /** Vrai quand les deux valeurs diffèrent — c'est le cas mesuré des deux polices. */
  readonly diverges: boolean;
}

export interface TokenReading {
  /** Les 20 valeurs `:root`, dans l'ordre déclaré. */
  readonly roots: readonly TokenValue[];
  /** Les 16 alias, avec la valeur qu'ils portent réellement. */
  readonly aliases: readonly TokenValue[];
  /** Les 4 non exposées, avec leur valeur lue (elles existent, elles ne sont simplement pas exportables). */
  readonly unexposed: readonly TokenValue[];
  /** Les 2 redéclarées, les deux valeurs en regard. */
  readonly redeclared: readonly RedecldaredToken[];
  /** L'échelle d'espacement lue du framework. */
  readonly spacing: string | null;
  /** Les limites, dites — l'écran les affiche telles quelles. */
  readonly limits: readonly string[];
}

/** Lit les 20 valeurs `:root`. Une variable absente est rendue `null` : aucune valeur de repli inventée. */
export function readRoots(read: TokenReader): TokenValue[] {
  return ROOT_TOKEN_NAMES.map((name) => ({ name, value: read(name) }));
}

/** Lit les 16 alias. */
export function readAliases(read: TokenReader): TokenValue[] {
  return THEME_ALIASES.map(({ alias }) => ({ name: alias, value: read(alias) }));
}

/** Lit les 4 non exposées, en disant pourquoi elles le sont. */
export function readUnexposed(read: TokenReader): TokenValue[] {
  return UNEXPOSED_TOKENS.map((name) => ({ name, value: read(name) }));
}

/**
 * Lit les 2 redéclarées **deux fois** : la valeur `:root` et la valeur portée par l'alias du même nom. Le lecteur
 * injecté reçoit le nom tel quel — c'est l'appelant qui sait distinguer `:root` de `@theme inline` (il lit
 * `getComputedStyle` sur `documentElement` pour l'un et la règle de thème pour l'autre).
 */
export function readRedecldared(
  read: TokenReader,
  readAliasValue: TokenReader = read,
): RedecldaredToken[] {
  return REDECLARED_TOKENS.map((name) => {
    const rootValue = read(name);
    const aliasValue = readAliasValue(name);
    return { name, rootValue, aliasValue, diverges: rootValue !== aliasValue };
  });
}

/** Les phrases de limite, écrites une fois, affichées telles quelles par le panneau. */
export function tokenLimits(read: TokenReader): string[] {
  const spacing = read(SPACING_VAR);
  return [
    `4 valeurs ne sont exposées à aucun alias Tailwind (${UNEXPOSED_TOKENS.join(", ")}) : elles ne deviennent pas une classe utilitaire.`,
    `2 noms sont redéclarés avec une autre valeur (${REDECLARED_TOKENS.join(", ")}) : la pile de secours est perdue dans l'utilitaire, les deux valeurs sont montrées en regard.`,
    spacing
      ? `Les espacements viennent du framework (${SPACING_VAR} = ${spacing}) : l'atelier émet des multiples de cette échelle, il n'invente pas de barème.`
      : `Les espacements viennent du framework (${SPACING_VAR}), dont la valeur n'a pas pu être lue : aucune valeur de repli n'est inventée.`,
    "L'atelier ne modifie aucun jeton : la source reste src/app/globals.css.",
  ];
}

/** Lecture complète : un seul appel pour l'écran, une seule forme pour les tests. */
export function readTokens(read: TokenReader, readAliasValue?: TokenReader): TokenReading {
  return {
    roots: readRoots(read),
    aliases: readAliases(read),
    unexposed: readUnexposed(read),
    redeclared: readRedecldared(read, readAliasValue),
    spacing: read(SPACING_VAR),
    limits: tokenLimits(read),
  };
}

/** Une proposition de valeur portée par la maquette (FR-011). */
export interface TokenProposal {
  /** Le nom de variable visé (existant ou non : une proposition peut créer un nom). */
  readonly name: string;
  /** La valeur proposée. */
  readonly value: string;
}

export interface ProposalVerdict extends TokenProposal {
  /** Vrai si la source porte **déjà** cette valeur — alors la proposition n'est pas une divergence. */
  readonly matchesSource: boolean;
  /** La valeur de la source, pour que la divergence soit lisible. */
  readonly sourceValue: string | null;
}

/**
 * Juge une proposition contre la source : elle est **divergente** tant que la source ne porte pas la même
 * valeur. Aucune proposition n'est jamais écrite dans la source — la divergence est **nommée**, pas appliquée.
 */
export function judgeProposal(proposal: TokenProposal, read: TokenReader): ProposalVerdict {
  const sourceValue = read(proposal.name);
  return {
    ...proposal,
    sourceValue,
    matchesSource: sourceValue !== null && sourceValue.trim() === proposal.value.trim(),
  };
}

/**
 * Le **bloc explicite** émis pour les propositions divergentes (FR-011) : du texte, pas une mutation de thème.
 * Il est destiné à être inclus dans le TSX généré, sous forme de commentaire lisible.
 */
export function divergentBlock(verdicts: readonly ProposalVerdict[]): string {
  const divergentes = verdicts.filter((v) => !v.matchesSource);
  if (divergentes.length === 0) return "";
  const lignes = divergentes.map(
    (v) => ` *   ${v.name}: ${v.value} (source : ${v.sourceValue ?? "absente"})`,
  );
  return ["/* Jetons proposés — DIVERGENTS de src/app/globals.css, non appliqués :", ...lignes, " */"].join("\n");
}
