/**
 * Feature 018 — taux de TVA (module PUR, sans I/O).
 *
 * Liste AUTORISÉE, pas saisie libre. Inventer un taux en face d'un client est un risque
 * fiscal, pas une liberté de l'opérateur : un taux qui n'existe pas dans la loi ne se
 * rattrape pas en écrivant une nouvelle ligne. La liste est donc fermée, et la base la
 * répète (`erp_document_lines_tax_chk`) — si le code et la base divergeaient sur ce
 * point, l'écriture serait refusée par `23514` avant d'être comptable.
 *
 * POINTS DE BASE : `550` signifie 5,5 %. Un taux en flottant recréerait exactement le
 * problème que la monnaie en entiers supprime, et 5,5 % de 1800 centimes doit donner
 * 99 centimes **exactement**, pas 98,99999.
 */

/** Taux autorisés, en points de base. 0 = exonéré / hors champ. */
export const TAX_RATES_BPS = [0, 550, 1000, 2000] as const;
export type TaxRateBps = (typeof TAX_RATES_BPS)[number];

export const DEFAULT_TAX_BPS: TaxRateBps = 2000;

const TAX_LABELS: Record<TaxRateBps, string> = {
  0: "0 %",
  550: "5,5 %",
  1000: "10 %",
  2000: "20 %",
};

export function isTaxRateBps(value: unknown): value is TaxRateBps {
  return typeof value === "number" && (TAX_RATES_BPS as readonly number[]).includes(value);
}

/** Libellé lisible. Une valeur hors liste est rendue telle quelle : on ne masque pas. */
export function taxRateLabel(bps: number): string {
  return isTaxRateBps(bps) ? TAX_LABELS[bps] : `${bps} bp`;
}

/** Les taux autorisés, en objets prêts pour un `<select>` (valeur + libellé français). */
export function taxRateOptions(): Array<{ value: TaxRateBps; label: string }> {
  return TAX_RATES_BPS.map((bps) => ({ value: bps, label: TAX_LABELS[bps] }));
}
