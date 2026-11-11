/**
 * specs/043 (P067 / C-122) T021 — l'**assemblage d'un chiffrage** : les données du tenant → les
 * lignes du moteur → la version écrite.
 *
 * Le fichier est coupé en deux, et la coupure est le sujet :
 *  - `assembleEstimate` ne **lit et n'écrit rien** : il reçoit les lignes du tenant (prestations,
 *    cartes, changes, pack de TVA, numéros déjà pris) et rend le dossier. Tous les refus de cette
 *    unité — TVA inventée, carte absente, change absent, cible double — sortent d'ici, donc se
 *    jouent sans base ;
 *  - `priceEstimate` apporte les lectures, appelle l'assemblage, puis écrit. Le test de T021
 *    mocke le **dépôt** : le moteur, `rate-card.ts`, `fx.ts` et la SHA-256 restent réels, ce qui est
 *    la seule façon de prouver que c'est **le calcul** qui refuse et pas une réécriture du test.
 *
 * **Où passe le change (D-6)** : un taux de carte est converti **avant** le calcul de la ligne, pas
 * le total après coup. Un forfait à 4 500 € converti à 655,957 XAF donne une ligne à
 * `30 000 × taux_converti / 100` par **la** règle d'arrondi (D-1) — et l'empreinte porte la carte
 * telle que les lignes l'ont utilisée, plus la ligne de change dans `inputs`. Convertir le total
 * après coup laisserait une trace dont le produit ne rend plus le montant.
 *
 * Les **cartes mélangées** sont refusées : deux cartes de devises différentes dans un même chiffrage
 * voudraient dire deux bases de conversion pour une seule ligne de TVA. L'atelier corrige sa carte,
 * le moteur ne choisit pas à sa place.
 */
import { createHash } from "node:crypto";

import { PRICE_ENGINE_VERSION, computePriceVersion } from "@/lib/pricing/engine";
import { convertCents, type FxRateRow } from "@/lib/pricing/fx";
import { lineTotalCents } from "@/lib/pricing/money";
import { forfaitLine } from "@/lib/pricing/flat";
import { resolveCardAt, type RateCardLike } from "@/lib/pricing/rate-card";
import { assertCurrencyCode, assertTarget, nextVersionNumber } from "@/lib/pricing/versions";
import { PricingError, type PricingLine } from "@/lib/pricing/refs";
import { sellerTaxRatesBps } from "@/lib/erp/repository";

import {
  listFxRates,
  listRateCards,
  listServices,
  listVersionNumbers,
  readPricingSettings,
  writePriceVersion,
  type PricingSettingsView,
  type PriceVersionDossier,
  type RateCardRow,
  type ServiceRow,
} from "./store";
import type { EstimateInputBody } from "./services-input";

export type EstimateContexte = {
  settings: PricingSettingsView;
  services: readonly ServiceRow[];
  cards: readonly RateCardRow[];
  fx: readonly FxRateRow[];
  taxPack: readonly number[];
  numeros: readonly number[];
};

/** Le change **apporté** est une donnée, jamais un appel : la ligne `erp_fx_rates` dit d'où elle vient. */
function sha256hex(payload: string): string {
  return createHash("sha256").update(payload).digest("hex");
}

/**
 * Le taux de TVA demandé fait-il partie du **pack du vendeur** ? C'est la traduction du fail-closed
 * déjà écrit dans `erp/repository.ts :: sellerTaxRatesBps` : le contrat borne la *forme* (0…10 000),
 * l'appartenance au pack légal se juge là où le pack est lisible. Un pack vide (vendeur sans pays,
 * pays sans pack sourcé) refuse **tout** taux — le défaut `2 000` n'existe pas ici.
 */
export function assertTaxBpsDuVendeur(taxBps: number, pack: readonly number[]): void {
  if (pack.includes(taxBps)) return;
  throw new PricingError("TAX_RATE_ABSENT", "ce taux de TVA n'est pas du pack légal du vendeur : il serait inventé", {
    champ: "tax_bps",
    recu: taxBps,
    pack: pack.length === 0 ? "vide" : pack.join(", "),
    source: "ref_tax_rates (pays déclaré du vendeur, en vigueur à ce jour)",
  });
}

/** Les cartes du scope `bill` de la famille, résolue **à la date jouée** (D14). */
function carteFacturable(cartes: readonly RateCardRow[], service: ServiceRow, at: string): RateCardRow {
  const critere = { at, rateKind: "bill", familyId: service.familyId, roleCode: null };
  return resolveCardAt(cartes as unknown as RateCardLike[], critere) as RateCardRow;
}

/** Le taux d'une carte, **dans la devise rendue**, avec la ligne de change qui l'a apporté. */
function carteConvertie(carte: RateCardRow, devise: string, at: string, fx: readonly FxRateRow[]): { carte: RateCardRow; change: FxRateRow } {
  const { amountCents, rateUsed } = convertCents({
    amountCents: carte.rateCents,
    from: carte.currency,
    to: devise,
    at,
    rates: fx,
  });
  return { carte: { ...carte, rateCents: amountCents, currency: devise }, change: rateUsed };
}

/**
 * L'assemblage **pur**. Ne touche ni la base, ni l'horloge, ni l'environnement : la date du chiffrage
 * est `entree.at`, apportée par l'appelant (un chiffrage rejouable ne dépend pas du jour où on le relit).
 */
export function assembleEstimate(entree: EstimateInputBody, c: EstimateContexte): PriceVersionDossier {
  assertTarget({ dealId: entree.dealId ?? null, documentId: entree.documentId ?? null });

  const devise = assertCurrencyCode(entree.currency ?? c.settings.defaultCurrency);
  assertTaxBpsDuVendeur(entree.taxBps, c.taxPack);

  const changes: FxRateRow[] = [];
  const devisesSourcesBrutes: string[] = [];
  const converties = new Map<string, RateCardRow>();
  const lignes: PricingLine[] = entree.items.map((item, index) => {
    const position = index + 1;
    if (item.kind === "custom") {
      // Une ligne **libre** est un taux déclaré par l'atelier, déjà dans la devise rendue : c'est le
      // seul cas où le client propose un `rateCents`, et il ne propose toujours aucun total.
      return {
        position,
        description: item.description,
        serviceId: null,
        rateCardId: null,
        cardValidFrom: null,
        quantityHundredths: item.quantityHundredths,
        rateCents: item.rateCents,
        rateUnit: item.unit,
        lineTotalCents: lineTotalCents(item.quantityHundredths, item.rateCents),
        resolvedFrom: {
          familyCode: null,
          roleCode: null,
          rateKind: "bill",
          currency: devise,
          at: entree.at,
        },
      };
    }

    const service = c.services.find((s) => s.id === item.serviceId);
    if (!service) {
      throw new PricingError("PRICING_INPUT_INVALID", "cette prestation n'existe pas dans ce tenant", {
        champ: "serviceId",
        recu: item.serviceId,
        colonne: "erp_services.tenant_id",
      });
    }

    const carteTrouvee = carteFacturable(c.cards, service, entree.at);
    devisesSourcesBrutes.push(carteTrouvee.currency);
    const { carte, change } = carteConvertie(carteTrouvee, devise, entree.at, c.fx);
    changes.push(change);
    converties.set(carte.id, carte);

    return forfaitLine({
      service: { id: service.id, code: service.code, title: service.title, unit: service.unit },
      card: carte as unknown as RateCardLike,
      unitsHundredths: item.quantityHundredths,
      position,
    });
  });

  // La **source** est contrôlée, pas le résultat : après conversion, toutes les cartes ont la devise
  // rendue et un mélange de devises ne se verrait plus.
  const devisesApportees = [...new Set(devisesSourcesBrutes)];
  if (devisesApportees.length > 1) {
    throw new PricingError("PRICING_INPUT_INVALID", "deux cartes de devises différentes dans un même chiffrage", {
      champ: "currency",
      recues: devisesApportees.join(", "),
      detail: "la conversion se joue une seule fois : l'atelier harmonise ses cartes",
    });
  }

  // Les cartes **utilisées**, telles que les lignes les ont vues (taux converti) : c'est l'empreinte
  // du calcul, pas l'inventaire de la table (`engine.ts` les filtre sur les ids désignés et les trie).
  const cartesUtilisees = [...converties.values()] as unknown as RateCardLike[];

  // Les changes **utilisés**, triés : l'ordre d'un tableau entre dans l'empreinte, il ne doit rien au hasard.
  const changesTries = changes
    .filter((r) => !(r.fromCurrency === r.toCurrency && r.source === "même_devise"))
    .slice()
    .sort((a, b) => (a.fromCurrency + a.toCurrency + a.validOn < b.fromCurrency + b.toCurrency + b.validOn ? -1 : 1))
    .map((r) => ({
      from: r.fromCurrency,
      to: r.toCurrency,
      rateMillionths: r.rateMillionths,
      validOn: r.validOn,
      source: r.source,
    }));

  const calcule = computePriceVersion({
    lines: lignes,
    cards: cartesUtilisees,
    currency: devise,
    taxBps: entree.taxBps,
    inputs: {
      at: entree.at,
      currency: devise,
      taxBps: entree.taxBps,
      items: entree.items,
      fx: changesTries,
    },
    hash: sha256hex,
  });

  return {
    number: nextVersionNumber(c.numeros),
    currency: devise,
    status: "draft",
    engineVersion: PRICE_ENGINE_VERSION,
    totals: calcule.totals,
    lines: calcule.lines,
    trace: calcule.trace,
    digest: calcule.digest,
    target: { dealId: entree.dealId ?? null, documentId: entree.documentId ?? null },
    createdBy: null,
  };
}

/**
 * Lecture → assemblage → **écriture**, dans cet ordre et uniquement celui-là : aucun des refus
 * d'`assembleEstimate` ne peut avoir touché la base, parce que `writePriceVersion` est la dernière
 * ligne de cette fonction.
 */
export async function priceEstimate(
  tenantId: string,
  entree: EstimateInputBody,
  principalId: string | null,
): Promise<{ dossier: PriceVersionDossier; ecrite: { id: string; number: number } }> {
  const [settings, services, cartes, fx, taxPack] = await Promise.all([
    readPricingSettings(tenantId),
    listServices(tenantId, {}),
    listRateCards(tenantId, { rateKind: "bill" }),
    listFxRates(tenantId),
    sellerTaxRatesBps(tenantId),
  ]);

  const numeros = await listVersionNumbers(tenantId, {
    dealId: entree.dealId ?? null,
    documentId: entree.documentId ?? null,
  });

  const dossier = assembleEstimate(entree, { settings, services, cards: cartes, fx, taxPack, numeros });
  const avecAuteur: PriceVersionDossier = { ...dossier, createdBy: principalId };
  const ecrite = await writePriceVersion(tenantId, avecAuteur);
  return { dossier: avecAuteur, ecrite };
}
