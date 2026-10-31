/**
 * Feature 027 — numérotation **par motif de pack** (module PUR, sans I/O).
 *
 * Avant 0027, le numéro était `DE-{année}-{compteur}` écrit en dur dans `src/lib/erp/numbering.ts`
 * et répété dans l'écran. C'était une **convention française** prise pour une règle : un vendeur
 * belge n'a rien à faire d'un préfixe `FA`, et une loi qui imposerait un autre masque serait
 * simplement impossible. Le `plan.md` appelle ça la décision **D12 renversée** : le motif vit dans
 * `ref_country_packs.numbering_pattern`, et le code ne fait que le **lire**.
 *
 * TROIS ÉTATS, et ils ne sont pas équivalents :
 *   - `NULL`  : la loi du pays n'impose **rien**. On applique alors la convention produit
 *               (`DE-2026-0001` / `FA-2026-0001`), héritée de `src/lib/erp/numbering.ts`, et le
 *               module le dit dans `source: "convention"`. Ce n'est pas un repli français : c'est
 *               l'absence de règle légale, documentée par la base elle-même.
 *   - motif   : on le déploie (`{prefix}`, `{country}`, `{year}`, `{seq}`), `source: "pack"`.
 *   - motif   **illisible** : refus `numbering_pattern_invalid`. La colonne est écrite par un
 *               humain : un `{s}` au lieu d'un `{seq}` ne doit pas devenir un numéro inventé sur
 *               des milliers de factures.
 *
 * La réexportation des utilitaires `erp/numbering` est volontaire : un seul code calcule la
 * séquence, deux modules ne peuvent pas la formater différemment.
 */
import {
  DOC_KINDS,
  NUMBER_PREFIX,
  docKindLabel,
  formatDocumentNumber,
  isDocKind,
  parseDocumentNumber,
  documentYear,
  MAX_SEQUENCE_VALUE,
  type DocKind,
} from "@/lib/erp/numbering";
import { refusal, type Guarded } from "./refusal";

export {
  DOC_KINDS,
  NUMBER_PREFIX,
  docKindLabel,
  formatDocumentNumber,
  isDocKind,
  parseDocumentNumber,
  documentYear,
  MAX_SEQUENCE_VALUE,
  type DocKind,
};

/** Les jetons qu'un motif peut employer. Tout autre jeton est refusé, pas ignoré. */
export const PATTERN_TOKENS = ["prefix", "country", "year", "seq"] as const;
export type PatternToken = (typeof PATTERN_TOKENS)[number];

export type PatternPiece =
  | { type: "literal"; text: string }
  | { type: "token"; token: PatternToken };

const TOKEN_RE = /\{([a-zA-Z_]*)\}/g;
/** Un motif doit au moins porter le compteur : sans `{seq}`, deux factures porteraient le même numéro. */
export const REQUIRED_PATTERN_TOKEN: PatternToken = "seq";

/**
 * Décompose un motif en littéraux et jetons. Le refuser est le sujet du module : un motif qui
 * n'est pas déployable ne doit jamais produire un numéro « à peu près ».
 */
export function parseNumberingPattern(pattern: string): Guarded<PatternPiece[]> {
  const trimmed = (pattern ?? "").trim();
  if (trimmed.length === 0) {
    return refusal("numbering_pattern_invalid", [], ["motif_vide"]);
  }

  const pieces: PatternPiece[] = [];
  const unknown: string[] = [];
  let cursor = 0;
  TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN_RE.exec(trimmed)) !== null) {
    if (match.index > cursor) {
      pieces.push({ type: "literal", text: trimmed.slice(cursor, match.index) });
    }
    const name = match[1];
    if ((PATTERN_TOKENS as readonly string[]).includes(name)) {
      pieces.push({ type: "token", token: name as PatternToken });
    } else {
      unknown.push(`{${name}}`);
    }
    cursor = match.index + match[0].length;
  }
  if (cursor < trimmed.length) pieces.push({ type: "literal", text: trimmed.slice(cursor) });

  // Accolades non fermées : `{seq` n'est pas un jeton, c'est une faute de frappe qui passerait
  // silencieusement en littéral si on ne la disait pas.
  if (/\{(?![^}]*\})/.test(trimmed)) unknown.push("{accolade_fermée_absente");
  if (unknown.length > 0) {
    return refusal("numbering_pattern_invalid", [], unknown);
  }
  if (!pieces.some((p) => p.type === "token" && p.token === REQUIRED_PATTERN_TOKEN)) {
    return refusal("numbering_pattern_invalid", [REQUIRED_PATTERN_TOKEN], []);
  }
  return { ok: true, value: pieces };
}

export interface NumberFormatInput {
  /** `ref_country_packs.numbering_pattern`. `null` = la loi du pays n'impose aucun motif. */
  numberingPattern: string | null;
  /** Code ISO 2 du pays du pack, déployé dans `{country}`. */
  countryCode: string;
  kind: DocKind;
  year: number;
  value: number;
}

export interface FormattedNumber {
  number: string;
  /** D'où vient le masque : la loi du pack, ou la convention produit quand la loi ne dit rien. */
  source: "pack" | "convention";
}

/**
 * Formate le numéro **du pack**. `null` en sortie n'existe pas : soit un numéro, soit un refus
 * nommé. La borne de compteur reste celle de `erp/numbering` (le `CHECK` de la base), le motif ne
 * change pas l'arithmétique de la séquence.
 */
export function formatNumberByPack(input: NumberFormatInput): Guarded<FormattedNumber> {
  const { numberingPattern, countryCode, kind, year, value } = input;
  if (!isDocKind(kind)) {
    return refusal("numbering_pattern_invalid", [], [`kind:${String(kind)}`]);
  }

  if (numberingPattern === null || numberingPattern.trim() === "") {
    const fallback = formatDocumentNumber(kind, year, value);
    if (fallback === null) {
      return refusal("numbering_pattern_invalid", [], [
        `convention:${kind}-${year}-${value}hors_borne`,
      ]);
    }
    return { ok: true, value: { number: fallback, source: "convention" } };
  }

  const parsed = parseNumberingPattern(numberingPattern);
  if (!parsed.ok) return parsed;

  const seq = String(value).padStart(4, "0");
  const rendered = parsed.value
    .map((piece) =>
      piece.type === "literal"
        ? piece.text
        : piece.token === "prefix"
          ? NUMBER_PREFIX[kind]
          : piece.token === "country"
            ? countryCode
            : piece.token === "year"
              ? String(year)
              : seq,
    )
    .join("");

  // Le masque ne doit pas produire un numéro que la base refuserait ensuite : la colonne
  // `erp_documents.number` porte une longueur et une unicité. On borne donc la longueur et le
  // compteur ici, avant d'écrire, plutôt que de découvrir un `23514` en pleine émission.
  if (rendered.trim().length === 0) {
    return refusal("numbering_pattern_invalid", [], ["motif_produit_un_numéro_vide"]);
  }
  if (rendered.length > 40) {
    return refusal("numbering_pattern_invalid", [], [`longueur:${rendered.length}>40`]);
  }
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_SEQUENCE_VALUE) {
    return refusal("numbering_pattern_invalid", [], [`compteur:${value}hors_borne`]);
  }
  return { ok: true, value: { number: rendered, source: "pack" } };
}
