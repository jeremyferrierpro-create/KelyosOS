/**
 * specs/043 T014 — famille 9 de FR-004 : la **TVA par pack pays**. Module **PUR** (FR-003).
 *
 * Ce module **n'invente et ne redessine aucun taux**. Il lit les lignes de `ref_tax_rates` et
 * `ref_country_packs` déjà posées, écrites et **sourcées** par `specs/027`
 * (`drizzle/0022_party_and_seller.sql:350` et `:276`) — colonnes par colonnes, avec leurs trois
 * faits mesurés :
 *  - `ref_country_packs.status` ∈ `complete | partial | absent`, et le commentaire de la migration
 *    dit de `partial` qu'il est **« émission interdite »** ;
 *  - `effective_from` / `effective_to` : une réforme crée une **nouvelle ligne** et ferme l'ancienne,
 *    donc le taux d'un document se relit **à sa date**, jamais au « taux du jour » ;
 *  - `rate_bps` est un entier : 2 000 = 20 %.
 *
 * Un pays sans ligne, un pack incomplet, une date hors validité : **refus nommé**. Le défaut
 * `2 000` n'existe pas ici — ce serait une TVA inventée, exactement ce que la limite déjà écrite
 * de `specs/027` refuse (« le moteur calcule, il ne garantit pas la TVA »).
 */

import { bpsOfCents, sumCents } from "./money";
import { PricingError } from "./refs";

/** Miroir des colonnes lues (`ref_tax_rates`). */
export type TaxRateRow = {
  countryCode: string;
  kind: string;
  rateBps: number;
  label: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  sourceUrl: string;
  verifiedOn: string;
};

/** Miroir des colonnes lues (`ref_country_packs`, seulement ce que le calcul regarde). */
export type CountryPackRow = {
  countryCode: string;
  currency: string;
  status: string;
};

/**
 * Le taux **en vigueur à la date du document**, pour le pack **complet** de ce pays.
 * `kind` par défaut `standard`, comme la ligne que la France et ses voisins exposent pour un
 * service presté — mais c'est **la ligne lue** qui décide du nombre, jamais ce module.
 */
export function resolveTaxRate(o: {
  rates: readonly TaxRateRow[];
  pack: CountryPackRow | null;
  country: string;
  at: string;
  kind?: string;
}): TaxRateRow {
  if (!/^[A-Z]{2}$/.test(o.country)) {
    throw new PricingError("PRICING_INPUT_INVALID", "un code pays est `^[A-Z]{2}$` (`ref_country_packs_country_chk`)", {
      champ: "country",
      recu: o.country,
    });
  }
  if (!o.pack) {
    throw new PricingError("TAX_RATE_ABSENT", "aucun pack pays pour ce code : la TVA n'est pas calculée", {
      country: o.country,
      at: o.at,
    });
  }
  if (o.pack.countryCode !== o.country) {
    throw new PricingError("TAX_RATE_ABSENT", "le pack lu ne correspond pas au pays demandé", {
      country: o.country,
      pack: o.pack.countryCode,
    });
  }
  if (o.pack.status !== "complete") {
    throw new PricingError("TAX_PACK_INCOMPLETE", "pack pays incomplet : le taux n'est pas vérifié, l'émission est interdite", {
      country: o.country,
      status: o.pack.status,
      contrainte: "ref_country_packs_status_chk",
    });
  }

  const kind = o.kind ?? "standard";
  const candidates = o.rates
    .filter((r) => r.countryCode === o.country && r.kind === kind)
    .filter((r) => r.effectiveFrom <= o.at && (r.effectiveTo === null || o.at < r.effectiveTo));
  if (candidates.length === 0) {
    throw new PricingError("TAX_RATE_ABSENT", `aucun taux \`${kind}\` en vigueur au ${o.at} pour ${o.country}`, {
      country: o.country,
      kind,
      at: o.at,
      lignes_lues: o.rates.filter((r) => r.countryCode === o.country).length,
    });
  }
  if (candidates.length > 1) {
    throw new PricingError("TAX_RATE_ABSENT", `deux taux en vigueur pour le même pays et le même kind : la base est ambiguë`, {
      country: o.country,
      kind,
      at: o.at,
      lignes: candidates.map((c) => `${c.label}@${c.effectiveFrom}`).join(", "),
    });
  }
  const retenu = candidates[0];
  if (!Number.isInteger(retenu.rateBps) || retenu.rateBps < 0 || retenu.rateBps > 10_000) {
    throw new PricingError("PRICING_INPUT_INVALID", "le taux lu dépasse la borne des points de base", {
      champ: "rate_bps",
      recu: String(retenu.rateBps),
      pays: retenu.countryCode,
    });
  }
  return retenu;
}

/** La TVA d'un sous-total, par la **même** règle d'argent (D-1), et le total qui va avec. */
export function applyVat(o: { subtotalCents: number; taxBps: number }): { taxCents: number; totalCents: number } {
  if (!Number.isInteger(o.taxBps) || o.taxBps < 0 || o.taxBps > 10_000) {
    throw new PricingError("PRICING_INPUT_INVALID", "un taux de TVA est un entier de 0 à 10 000 bps", {
      champ: "tax_bps",
      recu: String(o.taxBps),
    });
  }
  const taxCents = bpsOfCents(o.subtotalCents, o.taxBps, "tax_cents");
  return { taxCents, totalCents: sumCents([o.subtotalCents, taxCents], "total_cents") };
}
