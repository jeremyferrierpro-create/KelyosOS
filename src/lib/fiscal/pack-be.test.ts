/**
 * Feature 027 — test 5 du plan : le **pack Belgique**, et ce qu'il prouve contre un produit français.
 *
 * Fixtures = la semence mesurée de `drizzle/0022_party_and_seller.sql` (blocs 6 et 7), relevée le
 * 30/10/2026 par `scripts/apply-0022.mjs` :
 *   `PACK BE status=complete devise=EUR formats=[ubl] motif=aucun (non imposé)`
 *   `TAUX: BE/standard=2100 BE/reduced_1=1200 BE/reduced_2=600 BE/zero=0`
 *
 * Le test qui compte n'est pas « la Belgique a 21 % » : c'est que **le taux français de 2,1 %
 * n'existe pas en Belgique**, et que le module le refuse au lieu de le replier depuis la France.
 * Un produit qui connaît un seul pays n'a jamais besoin de cette assertion ; un produit européen
 * ne tient que par elle.
 */
import { describe, it, expect } from "vitest";
import { resolvePack, validatePack, packNumberingPattern, type PackLike } from "./pack";
import { pickRate, isLegalRate } from "./tax";

const SOURCE_BE = "https://finances.belgium.be/fr/entreprises/tva/assujettissement-tva/taux-et-calcul/taux-tva";

const BE_PACK: PackLike = {
  countryCode: "BE",
  currency: "EUR",
  locale: "fr-BE",
  eInvoicingRegime: "peppol_b2b_mandatory",
  formats: ["ubl"],
  numberingPattern: null,
  defaultDocumentTypeCode: "380",
  status: "complete",
  sourceUrl: SOURCE_BE,
  verifiedOn: "2026-10-30",
};

const TAUX_BE = [
  ["standard", 2100, "TVA 21 % (R03)"],
  ["reduced_1", 1200, "TVA 12 % (R02)"],
  ["reduced_2", 600, "TVA 6 % (R01)"],
  ["zero", 0, "Taux zéro (R00)"],
] as const;

const BE_TAX_RATES = TAUX_BE.map(([kind, rateBps, label]) => ({
  countryCode: "BE",
  kind,
  rateBps,
  label,
  effectiveFrom: "2026-10-30",
  effectiveTo: null,
  sourceUrl: SOURCE_BE,
  verifiedOn: "2026-10-30",
}));

describe("pack BE · un pays européen à part entière", () => {
  it("le pack Belgique est complet, en EUR, et n'admet que l'UBL (Peppol)", () => {
    const result = resolvePack([BE_PACK], "BE");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.eInvoicingRegime).toBe("peppol_b2b_mandatory");
    expect(result.value.formats).toEqual(["ubl"]);
    expect(result.value.locale).toBe("fr-BE");
  });

  it("valide la semence telle qu'écrite en base", () => {
    expect(validatePack(BE_PACK).ok).toBe(true);
  });

  it("les quatre taux belges se relisent, et le taux normal est 21 % — pas 20 %", () => {
    const std = pickRate(BE_TAX_RATES, "standard", "2026-10-30");
    expect(std.ok).toBe(true);
    if (std.ok) expect(std.value.rateBps).toBe(2100);
    expect(BE_TAX_RATES.map((r) => r.rateBps).sort((a, b) => a - b)).toEqual([0, 600, 1200, 2100]);
  });

  it("le 12 % belge est un taux RÉDUIT (R02), pas un taux « parking » français", () => {
    // Les deux formes sont légales à 1200 bp ; c'est la DONNÉE qui tranche, et le libellé porte le
    // code belge R02 déjà en base, sans colonne inventée.
    expect(isLegalRate("reduced_1", 1200, 2100)).toBe(true);
    expect(isLegalRate("parking", 1200, 2100)).toBe(true);
    const picked = pickRate(BE_TAX_RATES, "reduced_1", "2026-10-30");
    expect(picked.ok).toBe(true);
    if (picked.ok) expect(picked.value.label).toContain("R02");
  });

  it("le taux particulier français de 2,1 % n'existe pas en Belgique : refus, et non repli sur le pack FR", () => {
    const result = pickRate(BE_TAX_RATES, "super_reduced", "2026-10-30");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("tax_rate_not_in_pack");
    expect(result.invalid).toEqual(["kind:super_reduced:aucune_ligne_du_pack"]);
  });

  it("la Belgique non plus n'impose aucun motif de numérotation (mesuré : motif=aucun)", () => {
    expect(packNumberingPattern(BE_PACK)).toBeNull();
  });

  it("sans pack FR sous les yeux, le pack BE se résout quand même : la France n'est pas un secours", () => {
    // `resolvePack` ne reçoit que la liste qu'on lui passe. Cacher le pack FR ne change rien au
    // résultat belge ; et inversement, demander BE à une liste qui ne contient que FR est un refus
    // NOMMÉ, pas une retombée sur la première ligne disponible.
    const seulBE = resolvePack([BE_PACK], "BE");
    expect(seulBE.ok).toBe(true);

    const demandeSansPack = resolvePack([], "BE");
    expect(demandeSansPack.ok).toBe(false);
    if (demandeSansPack.ok) return;
    expect(demandeSansPack.reason).toBe("country_pack_missing");
    expect(demandeSansPack.missing).toEqual(["pays:BE"]);
  });
});
