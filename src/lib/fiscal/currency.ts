/**
 * Feature 027 — la **devise dite par la donnée** (module PUR, sans I/O).
 *
 * `src/lib/erp/money.ts` écrit tous les montants en **centimes** : c'est juste pour l'euro, et
 * faux ailleurs. Un yen n'a pas de sous-unité (unité mineure `0`), un dinar koweïtien en a trois
 * (unité mineure `3`). Le `× 100` universel est donc un **défaut** caché dans une fonction
 * d'arithmétique — et un écart monétaire sur une facture ne se rattrape pas.
 *
 * La migration `0022` a posé la réponse en base : `ref_currencies.minor_unit`, `CHECK BETWEEN 0
 * AND 3`, **41** devises semées dont les 7 monnaies non-euro de l'UE (toutes en unité 2, mesuré
 * le 30/10/2026 : `DEVISES semées: 41 (unité 0: 5, unité 3: 2)`). Ce module ne fait qu'une chose,
 * indispensable avant toute écriture : **vérifier que la devise du document est représentable par
 * le moteur**, et refuser nommément celle qui ne l'est pas.
 *
 * CE QUE LE MODULE NE DÉCIDE PAS : il ne convertit rien (aucun taux de change n'est sourcé ici),
 * il n'arrondit pas pour faire passer une devise à 3 décimales (une conversion de unité serait une
 * seconde vérité sur chaque total). Il refuse, en disant quelle unité le moteur attend et quelle
 * unité la donnée déclare.
 */
import { refusal, type Guarded } from "./refusal";

/** L'unité mineure que le moteur sait compter : les centimes (`money.ts`, entiers de /100). */
export const MONEY_MINOR_UNIT = 2 as const;

/** Une ligne de `ref_currencies`, telle que le dépôt la lit. */
export interface CurrencyLike {
  code: string;
  minorUnit: number;
  numericCode?: string;
  nameEn?: string;
}

export function isCurrencyCode(value: unknown): value is string {
  return typeof value === "string" && /^[A-Z]{3}$/.test(value);
}

/**
 * La devise est-elle représentable par un moteur en centimes ?
 * Le refus nomme **l'écart mesuré**, jamais « devise non supportée » : la question que l'écran
 * doit poser est « le JPY n'a pas de décimales, que fais-tu ? », pas « pourquoi ça a échoué ? ».
 */
export function assertMinorUnit(
  currency: CurrencyLike,
  engineMinorUnit: number = MONEY_MINOR_UNIT,
): Guarded<CurrencyLike> {
  if (!isCurrencyCode(currency.code)) {
    return refusal("currency_minor_unit_unsupported", [], [`code:${String(currency.code)}`]);
  }
  if (!Number.isInteger(currency.minorUnit) || currency.minorUnit < 0 || currency.minorUnit > 3) {
    return refusal("currency_minor_unit_unsupported", [], [
      `minor_unit:${String(currency.minorUnit)}hors_iso_4217`,
    ]);
  }
  if (currency.minorUnit !== engineMinorUnit) {
    return refusal("currency_minor_unit_unsupported", [], [
      `${currency.code}:unité_mineure_${currency.minorUnit}_attendue_${engineMinorUnit}`,
    ]);
  }
  return { ok: true, value: currency };
}

/**
 * Le nombre de décimales qu'un affichage doit employer pour cette devise. Séparé du refus parce
 * qu'un AFFICHAGE n'a pas le droit d'inventer deux décimales à une devise qui n'en a pas :
 * `0` signifie « nombre entier de unités », pas « .00 ».
 */
export function currencyDecimals(currency: CurrencyLike): Guarded<number> {
  if (!Number.isInteger(currency.minorUnit) || currency.minorUnit < 0 || currency.minorUnit > 3) {
    return refusal("currency_minor_unit_unsupported", [], [
      `${String(currency.code)}:unité_mineure_invalide`,
    ]);
  }
  return { ok: true, value: currency.minorUnit };
}
