/**
 * Feature 018 — numérotation commerciale (module PUR, sans I/O).
 *
 * La séquence est **par tenant, par type et par année** : c'est la règle française
 * usuelle (`DE-2026-0001`, on reprend à 1 en janvier), et elle rend deux espaces
 * parfaitement libres de leurs compteurs — un voisin qui crée son premier devis la même
 * année obtient `DE-2026-0001` **lui aussi**, ce qui est légal et non un doublon.
 *
 * Ce module ne distribue RIEN : il formate. L'allocation vit dans le dépôt
 * (`erp_number_sequences`, un seul `UPSERT … RETURNING` atomique), parce que deux
 * écritures concurrentes qui se croiraient séparées est précisément le défaut que
 * l'`UNIQUE (tenant_id, number)` de la base interdit — fichier par fichier.
 *
 * Le préfixe est dans le numéro : `DE` (devis) et `FA` (facture) se trient et se
 * lisent sans avoir à rejoindre la colonne `kind`.
 */

export const DOC_KINDS = ["quote", "invoice"] as const;
export type DocKind = (typeof DOC_KINDS)[number];

export const NUMBER_PREFIX: Record<DocKind, "DE" | "FA"> = { quote: "DE", invoice: "FA" };

export const DOC_KIND_LABELS: Record<DocKind, string> = { quote: "Devis", invoice: "Facture" };

/** Valeur maximale d'un compteur : le `CHECK` de la base borne le numéro à 6 chiffres. */
export const MAX_SEQUENCE_VALUE = 999_999;

const NUMBER_RE = /^(DE|FA)-(\d{4})-(\d{4,6})$/;

export function isDocKind(value: unknown): value is DocKind {
  return typeof value === "string" && (DOC_KINDS as readonly string[]).includes(value);
}

export function docKindLabel(kind: string): string {
  return isDocKind(kind) ? DOC_KIND_LABELS[kind] : kind;
}

/**
 * `("quote", 2026, 1)` → `DE-2026-0001`. `null` si la valeur sortirait de la forme
 * acceptée par la base : mieux vaut refuser avant d'écrire qu'un `400` en plein vol.
 */
export function formatDocumentNumber(kind: DocKind, year: number, value: number): string | null {
  if (!isDocKind(kind)) return null;
  if (!Number.isSafeInteger(year) || year < 2000 || year > 2999) return null;
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_SEQUENCE_VALUE) return null;
  return `${NUMBER_PREFIX[kind]}-${year}-${String(value).padStart(4, "0")}`;
}

/** Relit un numéro. Utilisé par la vérification et par le test qui compare les deux bords. */
export function parseDocumentNumber(number: string): { kind: DocKind; year: number; value: number } | null {
  const match = NUMBER_RE.exec(number ?? "");
  if (!match) return null;
  const kind: DocKind = match[1] === "DE" ? "quote" : "invoice";
  return { kind, year: Number(match[2]), value: Number(match[3]) };
}

/** Année calendaire UTC d'une date `AAAA-MM-JJ` — la séquence est annuelle, en UTC. */
export function documentYear(issuedOnIso: string): number {
  const year = Number((issuedOnIso ?? "").slice(0, 4));
  return Number.isSafeInteger(year) && year >= 2000 && year <= 2999 ? year : 1970;
}
