/**
 * Feature 027 — taux de TVA **en données** (module PUR, sans I/O).
 *
 * Ce module remplace `src/lib/erp/tax.ts`, dont la liste `[0, 550, 1000, 2000]` était vraie
 * **en France** et fausse partout ailleurs : elle interdisait la Belgique avant même la Belgique
 * (21 % absent, parking 12 % absent, 6 % absent). Ici, un taux n'est plus un nombre qu'on
 * reconnaît : c'est une **ligne** de `ref_tax_rates` qui porte une **forme légale** (`kind`) et
 * une **source**.
 *
 * POURQUOI `isLegalRate` existe alors que la base a déjà un `CHECK` :
 *   1. le `CHECK` `ref_tax_rates_bounds_chk` borne chaque ligne **isolément** — il ne peut pas
 *      comparer deux lignes ; or l'article 98 de la directive 2006/112/CE conditionne le taux
 *      « parking » à une comparaison avec le taux normal du même pays (`parking < normal`) ;
 *   2. une valeur refusée en base arrive **après** la saisie, avec un message PostgreSQL. Le
 *      module, lui, refuse **avant**, en nommant la règle. Les deux jouent : la garde d'entrée
 *      est conviviale, le `CHECK` est intraversable.
 *
 * Les bornes ci-dessous sont la **traduction code** du `CHECK` de la migration `0022`. Si les
 * deux divergeaient, ce sont les tests `tax-bounds.test.ts` et les épreuves
 * `scripts/apply-0022.mjs` qui tombent — pas un document émis de travers.
 */
import { refusal, type Guarded } from "./refusal";

/** Les formes légales de taux, telles que la `CHECK` de `ref_tax_rates` les admet. */
export const TAX_KINDS = [
  "standard",
  "reduced_1",
  "reduced_2",
  "super_reduced",
  "zero",
  "parking",
] as const;

export type TaxKind = (typeof TAX_KINDS)[number];

export function isTaxKind(value: unknown): value is TaxKind {
  return typeof value === "string" && (TAX_KINDS as readonly string[]).includes(value);
}

/**
 * Bornes de la directive 2006/112/CE, articles 97 et 98, en points de base :
 *   - `standard` ≥ 1500 (15 %) ;
 *   - `super_reduced` < 500 (5 %) ;
 *   - `parking` ≥ 1200 (12 %), ET inférieur au taux normal du pays ;
 *   - `zero` exactement 0 ;
 *   - `reduced_1` / `reduced_2` entre 0 exclus et 1500 exclus.
 * Ce ne sont pas des réglages : un taux hors ces bornes n'est pas légal dans l'UE.
 */
export const DIRECTIVE_BOUNDS = {
  standardMinBps: 1500,
  superReducedMaxBps: 500,
  parkingMinBps: 1200,
  reducedMinExclusive: 0,
  reducedMaxExclusive: 1500,
  zeroBps: 0,
} as const;

/** Une ligne de `ref_tax_rates`, telle que le dépôt la lit. Dates en `AAAA-MM-JJ`. */
export interface TaxRateLike {
  countryCode: string;
  kind: TaxKind;
  rateBps: number;
  label: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  sourceUrl: string;
  verifiedOn: string;
}

/**
 * La ligne est-elle **légalement** formée pour son `kind` ?
 * `standardBps` (le taux normal du même pack) n'est demandé que pour `parking` : c'est la seule
 * règle qui compare deux lignes, donc la seule qu'un `CHECK` ne peut pas écrire.
 */
export function isLegalRate(kind: TaxKind, rateBps: number, standardBps?: number): boolean {
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > 5000) return false;
  const b = DIRECTIVE_BOUNDS;
  switch (kind) {
    case "standard":
      return rateBps >= b.standardMinBps;
    case "super_reduced":
      return rateBps < b.superReducedMaxBps;
    case "zero":
      return rateBps === b.zeroBps;
    case "parking":
      if (rateBps < b.parkingMinBps) return false;
      // Sans taux normal sous les yeux, on ne peut pas affirmer la comparaison : on ne la nie pas
      // non plus. `undefined` = « la comparaison n'est pas exercée ici », et le dit.
      return standardBps === undefined ? true : rateBps < standardBps;
    case "reduced_1":
    case "reduced_2":
      return rateBps > b.reducedMinExclusive && rateBps < b.reducedMaxExclusive;
  }
}

/** Le motif de refus d'une illégalité, en nomnant la borne franchie. */
export function illegalRateIssue(
  kind: TaxKind,
  rateBps: number,
  standardBps?: number,
): string | null {
  if (isLegalRate(kind, rateBps, standardBps)) return null;
  const b = DIRECTIVE_BOUNDS;
  switch (kind) {
    case "standard":
      return `un taux standard ne peut être inférieur à ${b.standardMinBps} bp (15 %, art. 97 directive 2006/112/CE) — mesuré ${rateBps} bp`;
    case "super_reduced":
      return `un taux super-réduit doit être inférieur à ${b.superReducedMaxBps} bp (5 %, art. 98) — mesuré ${rateBps} bp`;
    case "zero":
      return `une ligne « zero » doit porter 0 bp — mesuré ${rateBps} bp`;
    case "parking":
      return rateBps < b.parkingMinBps
        ? `un taux parking doit être au moins de ${b.parkingMinBps} bp (12 %, art. 98) — mesuré ${rateBps} bp`
        : `un taux parking doit rester inférieur au taux normal du pays (${rateBps} bp ≥ ${String(standardBps)} bp)`;
    default:
      return `un taux réduit doit être strictement entre 0 et ${b.reducedMaxExclusive} bp — mesuré ${rateBps} bp`;
  }
}

/**
 * Choisit LA ligne de taux d'un `kind` pour une date donnée.
 *
 * Les dates ne sont pas décoratives : `effective_from = verified_on` affirme « en vigueur à cette
 * date », `effective_to` ferme la ligne quand une réforme la remplace. Une réforme crée donc une
 * **nouvelle** ligne : les documents déjà émis restent justes, et `pickRate` sur la date
 * d'émission retombe sur le taux qui était légal ce jour-là.
 *
 * Deux refus distincts, parce que les deux situations ne se réparent pas pareil :
 *   - aucune ligne → `tax_rate_not_in_pack` (le pack ne couvre pas ce `kind`, ou la date tombe
 *     hors de toute fenêtre) ;
 *   - plusieurs lignes applicables le même jour → `tax_rate_ambiguous` : deux fenêtres qui se
 *     chevauchent sont une **anomalie de saisie**, et deviner laquelle utiliser fabriquerait une
 *     facture fausse au hasard.
 *
 * CONVENTION DE FENÊTRE, écrite parce qu'elle décide de la légalité d'un jour : l'intervalle
 * `[effective_from, effective_to)` est **ouvert à droite**. La ligne fermée ne s'applique plus LE
 * JOUR de sa fermeture, ce qui permet d'écrire une réforme d'un trait : `to` = `from` de la
 * nouvelle ligne, sans trou ni chevauchement. Une saisie « à l'envers » (fermer sur le DERNIER jour
 * d'application) ne passe pas inaperçue : elle laisse un trou d'un jour, donc un refus, pas un
 * choix implicite.
 */
export function pickRate(
  rates: readonly TaxRateLike[],
  kind: TaxKind,
  onDate: string,
): Guarded<TaxRateLike> {
  if (!isTaxKind(kind)) {
    return refusal("tax_rate_not_in_pack", [`kind:${String(kind)}`], []);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(onDate ?? "")) {
    return refusal("tax_rate_not_in_pack", [], [`effectiveOn:${onDate}`]);
  }

  const candidates = rates.filter(
    (r) =>
      r.kind === kind &&
      r.effectiveFrom <= onDate &&
      (r.effectiveTo === null || onDate < r.effectiveTo),
  );

  if (candidates.length === 0) {
    const window = rates
      .filter((r) => r.kind === kind)
      .map((r) => `${r.effectiveFrom}→${r.effectiveTo ?? "open"}`)
      .join(", ");
    return refusal(
      "tax_rate_not_in_pack",
      [`tax_rate:${kind}@${onDate}`],
      window ? [] : [`kind:${kind}:aucune_ligne_du_pack`],
    );
  }
  if (candidates.length > 1) {
    return refusal(
      "tax_rate_ambiguous",
      [],
      candidates.map((r) => `${kind}:${r.rateBps}bp(${r.effectiveFrom}→${r.effectiveTo ?? "open"})`),
    );
  }
  return { ok: true, value: candidates[0] };
}

/** Le taux normal d'un pack à une date — la référence de la comparaison `parking < standard`. */
export function standardRate(
  rates: readonly TaxRateLike[],
  onDate: string,
): Guarded<TaxRateLike> {
  return pickRate(rates, "standard", onDate);
}
