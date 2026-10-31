/**
 * Feature 027 (additif) — découpage TVA par (catégorie, taux) ET totaux intégrant les
 * remises/surtaxes (module PUR, sans I/O). Migration 0025 / FR-028, FR-029.
 *
 * C'est LA source de `erp_document_tax_breakdown`. Le serveur l'applique avant toute écriture ;
 * le client ne peut pas déclarer un total — le total se **recalcule** ici, depuis des lignes et des
 * remises dont chacune porte sa catégorie et son taux. La discipline est celle de `money.ts` :
 * entiers de centimes, arrondi demi-supériorité, bornes explicites, aucun flottant.
 *
 * La chaîne EN 16931 reproduite, en entiers :
 *   1. total de chaque ligne = quantité × prix (BT-106 par ligne) ;
 *   2. remises/surtaxes DE LIGNE (BG-27) : montant EN TIERS OU pourcentage de la ligne ; elles
 *      ajustent la base du (catégorie, taux) de LA REMISE (qui peut différer de celui de la ligne) ;
 *   3. total des lignes HT ;
 *   4. remises/surtaxes DE DOCUMENT (BG-20/21) : montant OU pourcentage du total des lignes ; même
 *      règle, elles pèsent sur leur propre (catégorie, taux) ;
 *   5. pour chaque groupe : base HT et TVA = demi-supériorité(base × bps / 10000) (BT-116/BT-117) ;
 *   6. BT-109 (HT) = somme des bases des groupes ; BT-112 (TTC) = HT + TVA.
 *
 * Aucun taux n'est deviné : une catégorie ou un taux absent est une ENTRÉE invalide, refusée par
 * nom, jamais comblée par un « 20 % » implicite. Le `CHECK` en base (`erp_doc_tax_breakdown_*`)
 * contre-vérifie indépendamment les bornes écrites ici.
 */
import {
  MAX_TOTAL_CENTS,
  computeLineTotalCents,
  computeLineTaxCents,
  isHundredths,
  isCents,
  isTaxBpsValue,
  resolveAllowanceAmountCents,
  type AllowanceBase,
} from "./money";
import type { VatCategory } from "@/lib/fiscal/category";

/** Une ligne, avec la catégorie de TVA RÉSOLUE en amont (par `model.ts`, jamais ici). */
export interface BreakdownLineInput {
  readonly quantityHundredths: number;
  readonly unitPriceCents: number;
  readonly taxBps: number;
  readonly vatCategory: VatCategory;
}

/** Une remise/surtaxe. `lineIndex` présent ⇒ ligne (BG-27) ; absent ⇒ document (BG-20/21). */
export interface BreakdownAllowanceInput extends AllowanceBase {
  readonly kind: "allowance" | "charge";
  readonly taxBps: number;
  readonly vatCategory: VatCategory;
  readonly lineIndex?: number;
}

export interface TaxBreakdownLine {
  readonly vatCategory: VatCategory;
  readonly taxBps: number;
  readonly taxableBaseCents: number;
  readonly taxAmountCents: number;
}

/** Vue par ligne du net après remises de ligne — sert au BT-131 (`LineTotalAmount`) du CII/UBL. */
export interface BreakdownLineNet {
  readonly quantityHundredths: number;
  readonly unitPriceCents: number;
  readonly taxBps: number;
  readonly vatCategory: VatCategory;
  readonly grossCents: number;
  readonly lineTotalCents: number;
  readonly lineTaxCents: number;
}

export interface BreakdownTotals {
  readonly subtotalCents: number;
  readonly taxCents: number;
  readonly totalCents: number;
  readonly lines: readonly BreakdownLineNet[];
  readonly breakdown: readonly TaxBreakdownLine[];
}

export type BreakdownFailure =
  | { ok: false; reason: "quantite_invalide"; message: string }
  | { ok: false; reason: "prix_invalide"; message: string }
  | { ok: false; reason: "ligne_hors_borne"; message: string }
  | { ok: false; reason: "total_hors_borne"; message: string }
  | { ok: false; reason: "remise_invalide"; message: string }
  | { ok: false; reason: "categorie_tva_invalide"; message: string };

export type BreakdownResult = { ok: true; totals: BreakdownTotals } | BreakdownFailure;

const VAT_CATEGORIES: readonly string[] = ["S", "Z", "E", "AE", "K", "G", "O", "L", "M"];

function groupKey(category: VatCategory, bps: number): string {
  return `${category}|${bps}`;
}

function isVatCategory(value: string): value is VatCategory {
  return (VAT_CATEGORIES as readonly string[]).includes(value);
}

/**
 * Calcule le découpage et les totaux. Le vecteur d'agrégation est un `Map` ordonné par première
 * apparition (déterminisme de l'ordre émis, important pour la relecture à blanc).
 */
export function computeTaxBreakdown(
  lines: readonly BreakdownLineInput[],
  allowances: readonly BreakdownAllowanceInput[] = [],
): BreakdownResult {
  // --- 1 + 2 : lignes et remises/surtaxes de ligne -------------------------------------------
  const groups = new Map<string, { category: VatCategory; bps: number; baseCents: number }>();
  type Bump = "ok" | "neg" | "max";
  const bump = (category: VatCategory, bps: number, delta: number): Bump => {
    const key = groupKey(category, bps);
    const g = groups.get(key) ?? { category, bps, baseCents: 0 };
    g.baseCents += delta;
    if (g.baseCents < 0) return "neg";
    if (g.baseCents > MAX_TOTAL_CENTS) return "max";
    groups.set(key, g);
    return "ok";
  };

  const grossByIndex: number[] = [];
  const nets: BreakdownLineNet[] = [];

  for (const line of lines) {
    if (!isHundredths(line.quantityHundredths)) {
      return { ok: false, reason: "quantite_invalide", message: "Quantité invalide sur une ligne." };
    }
    if (!isCents(line.unitPriceCents)) {
      return { ok: false, reason: "prix_invalide", message: "Prix unitaire invalide sur une ligne." };
    }
    if (!isTaxBpsValue(line.taxBps)) {
      return { ok: false, reason: "prix_invalide", message: "Taux de TVA invalide sur une ligne." };
    }
    if (!isVatCategory(line.vatCategory)) {
      return { ok: false, reason: "categorie_tva_invalide", message: `Catégorie de TVA inconnue : ${line.vatCategory}.` };
    }
    const gross = computeLineTotalCents(line.quantityHundredths, line.unitPriceCents);
    if (gross === null) {
      return { ok: false, reason: "ligne_hors_borne", message: "Total de ligne hors borne." };
    }
    grossByIndex.push(gross);
    const gb = bump(line.vatCategory, line.taxBps, gross);
    if (gb === "max") {
      return { ok: false, reason: "total_hors_borne", message: "Base de groupe TVA hors borne." };
    }
    const index = nets.length;
    nets.push({
      quantityHundredths: line.quantityHundredths,
      unitPriceCents: line.unitPriceCents,
      taxBps: line.taxBps,
      vatCategory: line.vatCategory,
      grossCents: gross,
      lineTotalCents: gross,
      lineTaxCents: computeLineTaxCents(gross, line.taxBps) ?? 0,
    });
    // Résolve le net plus bas, après application des remises de ligne.
    void index;
  }

  // Les remises/surtaxes de LIGNE ajustent le net de la ligne et la base de leur propre groupe.
  const lineAdjust = new Map<number, number>();
  for (const a of allowances) {
    if (a.lineIndex === undefined) continue;
    if (a.lineIndex < 0 || a.lineIndex >= nets.length) {
      return { ok: false, reason: "remise_invalide", message: "Remise de ligne rattachée à une ligne inexistante." };
    }
    if (!isVatCategory(a.vatCategory) || !isTaxBpsValue(a.taxBps)) {
      return { ok: false, reason: "remise_invalide", message: "Catégorie ou taux d'une remise de ligne invalide." };
    }
    const base = grossByIndex[a.lineIndex];
    const amount = resolveAllowanceAmountCents(base, a);
    if (amount === null) {
      return { ok: false, reason: "remise_invalide", message: "Forme de remise invalide (montant OU pourcentage, borné)." };
    }
    const signed = a.kind === "allowance" ? -amount : amount;
    const lb = bump(a.vatCategory, a.taxBps, signed);
    if (lb === "neg") {
      return { ok: false, reason: "remise_invalide", message: "Une remise dépasse la base taxable de son groupe." };
    }
    if (lb === "max") {
      return { ok: false, reason: "total_hors_borne", message: "Base de groupe TVA hors borne après remise." };
    }
    lineAdjust.set(a.lineIndex, (lineAdjust.get(a.lineIndex) ?? 0) + signed);
  }

  // Recalcule le net de chaque ligne (gross + ajustements de remise) et sa TVA d'affichage.
  for (let i = 0; i < nets.length; i += 1) {
    const adjust = lineAdjust.get(i) ?? 0;
    const net = nets[i].grossCents + adjust;
    if (net < 0) {
      return { ok: false, reason: "remise_invalide", message: "Une remise de ligne dépasse le total de sa ligne." };
    }
    const lineTax = computeLineTaxCents(net, nets[i].taxBps) ?? 0;
    nets[i] = { ...nets[i], lineTotalCents: net, lineTaxCents: lineTax };
  }

  // --- 3 + 4 : total des lignes HT, puis remises/surtaxes de DOCUMENT ------------------------
  const linesTotal = nets.reduce((sum, l) => sum + l.lineTotalCents, 0);
  if (linesTotal > MAX_TOTAL_CENTS) {
    return { ok: false, reason: "total_hors_borne", message: "Total des lignes hors borne." };
  }
  for (const a of allowances) {
    if (a.lineIndex !== undefined) continue;
    if (!isVatCategory(a.vatCategory) || !isTaxBpsValue(a.taxBps)) {
      return { ok: false, reason: "remise_invalide", message: "Catégorie ou taux d'une remise de document invalide." };
    }
    const amount = resolveAllowanceAmountCents(linesTotal, a);
    if (amount === null) {
      return { ok: false, reason: "remise_invalide", message: "Forme de remise de document invalide (montant OU pourcentage, borné)." };
    }
    const signed = a.kind === "allowance" ? -amount : amount;
    const db = bump(a.vatCategory, a.taxBps, signed);
    if (db === "neg") {
      return { ok: false, reason: "remise_invalide", message: "Une remise de document dépasse la base taxable de son groupe." };
    }
    if (db === "max") {
      return { ok: false, reason: "total_hors_borne", message: "Base de groupe TVA hors borne après remise de document." };
    }
  }

  // --- 5 : pour chaque groupe, base et TVA (demi-supériorité entière) ------------------------
  const breakdown: TaxBreakdownLine[] = [];
  let subtotalCents = 0;
  let taxCents = 0;
  for (const g of groups.values()) {
    if (g.baseCents < 0) {
      return { ok: false, reason: "remise_invalide", message: "Une remise dépasse la base taxable de son groupe." };
    }
    const tax = computeLineTaxCents(g.baseCents, g.bps);
    if (tax === null) {
      return { ok: false, reason: "ligne_hors_borne", message: "TVA d'un groupe hors borne." };
    }
    subtotalCents += g.baseCents;
    taxCents += tax;
    if (subtotalCents > MAX_TOTAL_CENTS || taxCents > MAX_TOTAL_CENTS) {
      return { ok: false, reason: "total_hors_borne", message: "Total du document hors borne." };
    }
    breakdown.push({
      vatCategory: g.category,
      taxBps: g.bps,
      taxableBaseCents: g.baseCents,
      taxAmountCents: tax,
    });
  }

  return {
    ok: true,
    totals: {
      subtotalCents,
      taxCents,
      totalCents: subtotalCents + taxCents,
      lines: nets,
      breakdown,
    },
  };
}
