/**
 * Feature 027 — test 6 du plan : les **bornes légales** de la directive 2006/112/CE.
 *
 * Le `CHECK` de la migration `0022` (`ref_tax_rates_bounds_chk`) borne chaque ligne isolément ; le
 * module borne la **même** ligne avant la saisie, et sait faire ce qu'un `CHECK` ne peut pas faire :
 * comparer deux lignes (`parking < standard`, article 98).
 *
 * Les deux attentes du plan sont reprises mot pour mot : `standard 100` illégal, `parking 2100`
 * illégal **si** ≥ standard. La seconde est la plus intéressante : 2100 est un nombre parfaitement
 * légal ailleurs — c'est la comparaison avec le taux normal du même pays qui le rend illégal ici.
 * Un `CHECK` de base ne verra jamais cette faute.
 */
import { describe, it, expect } from "vitest";
import {
  DIRECTIVE_BOUNDS,
  TAX_KINDS,
  illegalRateIssue,
  isLegalRate,
  isTaxKind,
  pickRate,
  type TaxRateLike,
} from "./tax";

function ligne(countryCode: string, kind: TaxRateLike["kind"], rateBps: number, from = "2026-10-30", to: string | null = null): TaxRateLike {
  return {
    countryCode,
    kind,
    rateBps,
    label: `${kind} ${rateBps}`,
    effectiveFrom: from,
    effectiveTo: to,
    sourceUrl: "https://example.gouv/source",
    verifiedOn: "2026-10-30",
  };
}

describe("tax-bounds · ce que la directive interdit", () => {
  it("un taux standard à 1 % est illégal — et le motif nomme la borne ET la valeur mesurée", () => {
    expect(isLegalRate("standard", 100)).toBe(false);
    const issue = illegalRateIssue("standard", 100);
    expect(issue).not.toBeNull();
    expect(String(issue)).toContain("1500");
    expect(String(issue)).toContain("mesuré 100");
  });

  it("un stationnement à 21 % est illégal dès qu'il est ≥ au taux normal du même pays", () => {
    expect(isLegalRate("parking", 2100, 2000)).toBe(false);
    // 12 % reste légal sous un taux normal de 21 % : ce n'est pas le nombre qui est en cause.
    expect(isLegalRate("parking", 1200, 2100)).toBe(true);
    expect(isLegalRate("parking", 1100, 2100)).toBe(false);
  });

  it("sans taux normal sous les yeux, la comparaison n'est pas exercée — elle n'est pas niée non plus", () => {
    // Choix assumé : `undefined` = « on ne sait pas encore ». Le dire évite qu'un appelant
    // distrait croie que 2100 a été validé contre un taux normal.
    expect(isLegalRate("parking", 2100)).toBe(true);
    expect(isLegalRate("parking", 2100, 2100)).toBe(false);
  });

  it("un super-réduit à 5 % pile est illégal (< 5 %, art. 98) ; une ligne « zero » à 20 % aussi", () => {
    expect(isLegalRate("super_reduced", 499)).toBe(true);
    expect(isLegalRate("super_reduced", 500)).toBe(false);
    expect(isLegalRate("zero", 0)).toBe(true);
    expect(isLegalRate("zero", 2000)).toBe(false);
  });

  it("les taux réduits sont strictement entre 0 et 15 % — ni 0, ni 15 %", () => {
    expect(isLegalRate("reduced_1", 550)).toBe(true);
    expect(isLegalRate("reduced_1", 0)).toBe(false);
    expect(isLegalRate("reduced_2", 1500)).toBe(false);
  });

  it("les neuf taux réellement semés passent la borne européenne", () => {
    // Les neuf lignes relevées dans le log `apply-0022.mjs` du 30/10/2026. Si l'une d'elles
    // échouait ici, le module et la base se contrediraient sur la légalité d'un taux en production.
    const graines = [
      ["FR", "standard", 2000],
      ["FR", "reduced_1", 1000],
      ["FR", "reduced_2", 550],
      ["FR", "super_reduced", 210],
      ["FR", "zero", 0],
      ["BE", "standard", 2100],
      ["BE", "reduced_1", 1200],
      ["BE", "reduced_2", 600],
      ["BE", "zero", 0],
    ] as const;
    expect(graines.length).toBe(9);
    for (const [, kind, bps] of graines) {
      expect(isLegalRate(kind, bps, 2100)).toBe(true);
    }
    // Un taux « parking » n'est semé dans AUCUN des deux packs : la forme reste légale, le produit
    // ne l'invente pas (voir le test `pickRate` ci-dessous).
  });

  it("aucun taux « parking » n'est semé — la forme est légale, le pays manque, et le produit ne devine pas", () => {
    expect(isLegalRate("parking", 1200, 2100)).toBe(true);
    // Mesuré : les 9 lignes semées sont FR(5) + BE(4), sans parking. Le module refuse donc un
    // parking belge, alors même que 12 % serait légal sous cette forme : c'est la DONNÉE qui dit ce
    // qu'un pays applique, pas la borne.
    const result = pickRate(
      [{ ...ligne("BE", "reduced_1", 1200) }],
      "parking",
      "2026-10-30",
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("tax_rate_not_in_pack");
    expect(result.invalid).toEqual(["kind:parking:aucune_ligne_du_pack"]);
  });

  it("les bornes du module sont la traduction du CHECK SQL, pas une invention", () => {
    expect(DIRECTIVE_BOUNDS).toEqual({
      standardMinBps: 1500,
      superReducedMaxBps: 500,
      parkingMinBps: 1200,
      reducedMinExclusive: 0,
      reducedMaxExclusive: 1500,
      zeroBps: 0,
    });
    expect(TAX_KINDS).toEqual([
      "standard",
      "reduced_1",
      "reduced_2",
      "super_reduced",
      "zero",
      "parking",
    ]);
  });

  it("une valeur hors intervalle physique (négative, flottante, > 50 %) est refusée avant toute chose", () => {
    expect(isLegalRate("standard", -1)).toBe(false);
    expect(isLegalRate("standard", 20.5)).toBe(false);
    expect(isLegalRate("standard", 5001)).toBe(false);
  });
});

describe("tax-bounds · pickRate et les fenêtres de validité", () => {
  it("une réforme crée une NOUVELLE ligne : l'ancienne fermée reste juste pour les documents passés", () => {
    // Convention `[from, to)` : la ligne fermée s'arrête LE JOUR de sa fermeture, donc `to` de
    // l'ancienne = `from` de la nouvelle. Ni trou, ni chevauchement.
    const avant = ligne("BE", "standard", 2100, "2010-01-01", "2027-01-01");
    const apres = ligne("BE", "standard", 2200, "2027-01-01");
    const rates = [avant, apres];

    const avantReforme = pickRate(rates, "standard", "2026-12-31");
    expect(avantReforme.ok).toBe(true);
    if (avantReforme.ok) expect(avantReforme.value.rateBps).toBe(2100);

    const jourReforme = pickRate(rates, "standard", "2027-01-01");
    expect(jourReforme.ok).toBe(true);
    if (jourReforme.ok) expect(jourReforme.value.rateBps).toBe(2200);
  });

  it("fermer une ligne sur son DERNIER jour d'application laisse un trou : refusé, pas comblé en silence", () => {
    // La faute de saisie la plus naturelle (« le 31/12 est le dernier jour ») ne doit jamais
    // produire un taux choisi au hasard. Le module refuse, et dit les fenêtres en cause.
    const rates = [
      ligne("BE", "standard", 2100, "2010-01-01", "2026-12-31"),
      ligne("BE", "standard", 2200, "2027-01-01"),
    ];
    const result = pickRate(rates, "standard", "2026-12-31");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("tax_rate_not_in_pack");
    expect(result.missing).toEqual(["tax_rate:standard@2026-12-31"]);
  });

  it("deux fenêtres qui se chevauchent = anomalie de saisie, refusée sans deviner", () => {
    const rates = [
      ligne("BE", "standard", 2100, "2026-01-01"),
      ligne("BE", "standard", 2000, "2026-06-01"),
    ];
    const result = pickRate(rates, "standard", "2026-10-30");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("tax_rate_ambiguous");
    expect(result.invalid.length).toBe(2);
  });

  it("un kind hors liste et une date mal formée se refusent séparément (missing ≠ invalid)", () => {
    const kindInconnu = pickRate([ligne("BE", "standard", 2100)], "normal" as TaxRateLike["kind"], "2026-10-30");
    expect(kindInconnu.ok).toBe(false);
    if (kindInconnu.ok) return;
    expect(kindInconnu.reason).toBe("tax_rate_not_in_pack");
    expect(kindInconnu.missing).toEqual(["kind:normal"]);
    expect(kindInconnu.invalid).toEqual([]);

    const mauvaiseDate = pickRate([ligne("BE", "standard", 2100)], "standard", "30/10/2026");
    expect(mauvaiseDate.ok).toBe(false);
    if (mauvaiseDate.ok) return;
    expect(mauvaiseDate.invalid).toEqual(["effectiveOn:30/10/2026"]);
    expect(mauvaiseDate.missing).toEqual([]);
    expect(isTaxKind("standard")).toBe(true);
    expect(isTaxKind("normal")).toBe(false);
  });

  it("passer deux pays à la fois EST une anomalie : pickRate refuse plutôt que de choisir", () => {
    // Contrat écrit ici : le module ne filtre PAS par pays, il présuppose que la liste qu'on lui
    // passe est celle d'un seul pack. Oublier ce contrat ne produit pas un taux « probable » : cela
    // produit `tax_rate_ambiguous`, donc un refus. Mieux vaut refuser qu'émettre au hasard.
    const rates = [
      ligne("BE", "standard", 2100),
      ligne("FR", "standard", 2000),
    ];
    const result = pickRate(rates, "standard", "2026-10-30");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("tax_rate_ambiguous");
    expect(result.invalid).toEqual(["standard:2100bp(2026-10-30→open)", "standard:2000bp(2026-10-30→open)"]);
  });
});
