/**
 * Feature 018 — monnaie et totaux d'un document commercial (module PUR, sans I/O).
 *
 * RÈGLE ÉCRITE, PAS INFÉRÉE : toute monnaie est un **entier de centimes**, toute
 * quantité un **entier de centièmes**. Aucun flottant binaire n'entre dans un total —
 * `0.1 + 0.2 !== 0.3` en IEEE-754 est exactement le genre d'écart qui, sur une facture,
 * devient un litige. La conséquence heureuse : la règle d'arrondi est déterministe et
 * testable, et le `CHECK` de la base (`erp_document_lines_rounding_chk`) applique la
 * même arithmétique que ce fichier.
 *
 * ARRONDI : **demi-supériorité** (`half-up`), la règle commerciale française usuelle.
 * `floor((n + 50) / 100)` pour un quotient de dénominateur 100, et la généralisation
 * `halfUpDiv(num, den) = floor((2·num + den) / (2·den))` — écrite en entiers, sans
 * passage par un flottant qui réintroduirait l'incertitude qu'on vient de bannir.
 *
 * LES BORNES NE SONT PAS DES DÉCORATIONS : elles existent pour que chaque produit
 * intermédiaire reste un entier sûr (`Number.isSafeInteger`) et tienne dans un
 * `integer` PostgreSQL. Sans elles, un prix et une quantité énormes produiraient un
 * total faux en silence — le pire résultat possible pour un document opposable.
 */

/** Une ligne ne peut pas dépasser 100 000,00 € l'unité. */
export const MAX_UNIT_PRICE_CENTS = 10_000_000;
/** Une ligne ne peut pas porter plus de 100 000,00 d'unités. */
export const MAX_QUANTITY_HUNDREDTHS = 10_000_000;
/**
 * Plafond d'un total de ligne comme d'un total de document : 10 000 000,00, la même
 * borne volontaire que le CRM (`MAX_AMOUNT_CENTS`). Elle tient dans un `integer`
 * PostgreSQL (2 147 483 647) et garde chaque multiplication intermédiaire sous
 * `Number.MAX_SAFE_INTEGER`.
 */
export const MAX_TOTAL_CENTS = 1_000_000_000;
/** Nombre de lignes maximum sur un document : au-delà, c'est un catalogue, pas une facture. */
export const MAX_DOCUMENT_LINES = 100;

export type MoneyFailure =
  | { ok: false; reason: "quantite_invalide"; message: string }
  | { ok: false; reason: "prix_invalide"; message: string }
  | { ok: false; reason: "ligne_hors_borne"; message: string }
  | { ok: false; reason: "total_hors_borne"; message: string }
  | { ok: false; reason: "lignes_trop_nombreuses"; message: string };

export interface MoneyLine {
  description: string;
  quantityHundredths: number;
  unitPriceCents: number;
  taxBps: number;
}

export interface DocumentTotals {
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
}

export type TotalsResult = { ok: true; totals: DocumentTotals; lines: LineComputation[] } | MoneyFailure;

/** Total d'une ligne, arrondi à la demi-supériorité. `null` si la borne est dépassée. */
export function computeLineTotalCents(
  quantityHundredths: number,
  unitPriceCents: number,
): number | null {
  if (!isHundredths(quantityHundredths) || !isCents(unitPriceCents)) return null;
  // `unitPriceCents` peut être nul (ligne gratuite offerte) : le total alors nul est
  // légal, ce qui n'est pas légal, c'est une quantité nulle ou un prix négatif.
  const product = quantityHundredths * unitPriceCents;
  if (!Number.isSafeInteger(product)) return null;
  const cents = halfUpDiv(product, 100);
  return cents > MAX_TOTAL_CENTS ? null : cents;
}

/**
 * Demi-supériorité entière de `num / den`, pour `den > 0` et `num >= 0`.
 * Écrite sans flottant : `floor((2·num + den) / (2·den))`.
 */
export function halfUpDiv(numerator: number, denominator: number): number {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator <= 0) {
    return 0;
  }
  const doubled = numerator * 2 + denominator;
  if (!Number.isSafeInteger(doubled)) return 0;
  const result = Math.floor(doubled / (denominator * 2));
  return Number.isSafeInteger(result) ? result : 0;
}

/** TVA d'une ligne, depuis son total HT et son taux en points de base. */
export function computeLineTaxCents(lineTotalCents: number, taxBps: number): number | null {
  if (!isCents(lineTotalCents) || !Number.isInteger(taxBps) || taxBps < 0) return null;
  const product = lineTotalCents * taxBps;
  if (!Number.isSafeInteger(product)) return null;
  const tax = halfUpDiv(product, 10_000);
  return tax > MAX_TOTAL_CENTS ? null : tax;
}

/** Une quantité : entier STRICTEMENT positif de centièmes. Zéro n'est pas une ligne. */
export function isHundredths(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/**
 * Une remise ou surtaxe (BG-20/21/27) porte EXACTEMENT une des deux formes de base : un montant
 * EN TIERS de centimes, OU un pourcentage en points de base appliqué à une base. `resolveAllowanceAmountCents`
 * rend le montant ENTIÈREMENT calculé (demi-supériorité), jamais un flottant. Les deux formes posées,
 * ni l'une ni l'autre, ou une base incohérente → `null` : le refus se nomme en amont (`tax-breakdown`).
 */
export interface AllowanceBase {
  readonly amountCents?: number | null;
  readonly percentageBps?: number | null;
}

export function resolveAllowanceAmountCents(baseCents: number, a: AllowanceBase): number | null {
  if (!isCents(baseCents)) return null;
  const hasAmount = a.amountCents !== undefined && a.amountCents !== null;
  const hasPercent = a.percentageBps !== undefined && a.percentageBps !== null;
  // Exactement une des deux formes : les deux = double comptage, aucune = base indéterminée.
  if (hasAmount === hasPercent) return null;
  if (hasAmount) {
    const amount = a.amountCents as number;
    return isCents(amount) && amount <= MAX_TOTAL_CENTS ? amount : null;
  }
  const pct = a.percentageBps as number;
  if (!Number.isInteger(pct) || pct < 0 || pct > 10_000) return null;
  const product = baseCents * pct;
  if (!Number.isSafeInteger(product)) return null;
  const amount = halfUpDiv(product, 10_000);
  return amount > MAX_TOTAL_CENTS ? null : amount;
}

/** Un montant : entier non négatif de centimes. La monnaie d'une facture n'est pas flottante. */
export function isCents(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Un taux de TVA en points de base, entier et non négatif (l'appartenance à la liste se juge ailleurs). */
export function isTaxBpsValue(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export interface LineComputation {
  description: string;
  quantityHundredths: number;
  unitPriceCents: number;
  taxBps: number;
  lineTotalCents: number;
  lineTaxCents: number;
  lineTotalTtcCents: number;
}

/**
 * Seule voie de calcul des totaux d'un document. Le serveur l'applique avant chaque
 * écriture ; le client l'applique pour afficher — la même fonction, deux chemins, et
 * aucun total que l'un pourrait montrer sans que l'autre l'ait produit.
 *
 * Un document SANS ligne rend des totaux nuls : c'est l'état `draft` autorisé (une
 * création en cours), et la règle « on n'envoie pas un devis vide » est une règle de
 * TRANSITION (`lib/erp/transitions.ts`), pas une règle d'arithmétique.
 */
export function computeDocumentTotals(lines: readonly MoneyLine[]): TotalsResult {
  if (lines.length > MAX_DOCUMENT_LINES) {
    return {
      ok: false,
      reason: "lignes_trop_nombreuses",
      message: `Un document ne peut pas porter plus de ${MAX_DOCUMENT_LINES} lignes.`,
    };
  }

  const computed: LineComputation[] = [];
  let subtotalCents = 0;
  let taxCents = 0;

  for (const line of lines) {
    if (!isHundredths(line.quantityHundredths)) {
      return {
        ok: false,
        reason: "quantite_invalide",
        message: `Quantité invalide sur la ligne « ${trim(line.description)} » : attendu un entier positif de centièmes.`,
      };
    }
    if (!isCents(line.unitPriceCents) || line.unitPriceCents > MAX_UNIT_PRICE_CENTS) {
      return {
        ok: false,
        reason: "prix_invalide",
        message: `Prix unitaire invalide sur la ligne « ${trim(line.description)} » (borné à ${MAX_UNIT_PRICE_CENTS} centimes).`,
      };
    }
    if (!isTaxBpsValue(line.taxBps)) {
      return {
        ok: false,
        reason: "prix_invalide",
        message: `Taux de TVA invalide sur la ligne « ${trim(line.description)} ».`,
      };
    }

    const lineTotal = computeLineTotalCents(line.quantityHundredths, line.unitPriceCents);
    if (lineTotal === null) {
      return {
        ok: false,
        reason: "ligne_hors_borne",
        message: `Total de ligne hors borne sur « ${trim(line.description)} ».`,
      };
    }
    const lineTax = computeLineTaxCents(lineTotal, line.taxBps);
    if (lineTax === null) {
      return {
        ok: false,
        reason: "ligne_hors_borne",
        message: `TVA de ligne hors borne sur « ${trim(line.description)} ».`,
      };
    }

    subtotalCents += lineTotal;
    taxCents += lineTax;
    if (subtotalCents > MAX_TOTAL_CENTS || taxCents > MAX_TOTAL_CENTS) {
      return {
        ok: false,
        reason: "total_hors_borne",
        message: `Le total du document dépasse la borne autorisée (${MAX_TOTAL_CENTS} centimes).`,
      };
    }

    computed.push({
      description: line.description,
      quantityHundredths: line.quantityHundredths,
      unitPriceCents: line.unitPriceCents,
      taxBps: line.taxBps,
      lineTotalCents: lineTotal,
      lineTaxCents: lineTax,
      lineTotalTtcCents: lineTotal + lineTax,
    });
  }

  return { ok: true, totals: { subtotalCents, taxCents, totalCents: subtotalCents + taxCents }, lines: computed };
}

/** `150` centièmes → `1,5`. Affichage de quantité, jamais un intermédiaire de calcul. */
export function formatQuantityHundredths(value: number): string {
  if (!Number.isSafeInteger(value)) return "—";
  const units = Math.floor(value / 100);
  const frac = value % 100;
  if (frac === 0) return String(units);
  // Zéro superflu retiré : une quantité n'est pas un montant, `1,50` se lit `1,5`.
  const decimals = String(frac).padStart(2, "0").replace(/0+$/, "");
  return `${units},${decimals}`;
}

/** Une saisie libre de quantité → centièmes. `null` si elle n'est pas exploitable. */
export function parseQuantityToHundredths(raw: string): number | null {
  const cleaned = raw.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [units, decimals = ""] = cleaned.split(".");
  const hundredths = Number(units) * 100 + Number(decimals.padEnd(2, "0"));
  if (!Number.isSafeInteger(hundredths) || hundredths <= 0 || hundredths > MAX_QUANTITY_HUNDREDTHS) {
    return null;
  }
  return hundredths;
}

const trim = (value: string): string => value.trim().slice(0, 40);
