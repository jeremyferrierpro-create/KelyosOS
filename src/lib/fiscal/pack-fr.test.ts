/**
 * Feature 027 — test 4 du plan : le **pack France**, lu comme une donnée.
 *
 * Les fixtures ci-dessous ne sont pas des attentes inventées : elles reproduisent ligne à ligne la
 * semence de `drizzle/0022_party_and_seller.sql` (blocs 6 et 7), **mesurée** le 30/10/2026 par
 * `scripts/apply-0022.mjs` :
 *   `PACK FR status=complete devise=EUR formats=[factur-x,ubl,cii] motif=aucun (non imposé)`
 *   `TAUX: … FR/standard=2000 FR/reduced_1=1000 FR/reduced_2=550 FR/super_reduced=210 FR/zero=0`
 *   `✓ verified_on = 2026-10-30 sur les 9 lignes`
 *
 * Ce que le test prouve vraiment : `2000` n'existe que comme **ligne de pack** (et comme fixture de
 * test), jamais comme branche d'un module — la vérification statique est exercée dans
 * `category.test.ts`, qui bannit `FR` et `2000` des fichiers non tests de `src/lib/fiscal/`.
 */
import { describe, it, expect } from "vitest";
import {
  packNumberingPattern,
  resolvePack,
  validatePack,
  isCountryCode,
  missingPackMessage,
  type PackLike,
} from "./pack";
import { pickRate, standardRate, type TaxRateLike } from "./tax";

const SOURCE_FR = "https://www.service-public.fr/professionnels-entreprises/vosdroits/A15683";

/** La ligne `ref_country_packs` de la France, telle que semée par `0022`. */
export const FR_PACK: PackLike = {
  countryCode: "FR",
  currency: "EUR",
  locale: "fr-FR",
  eInvoicingRegime: "pdp_mandatory",
  formats: ["factur-x", "ubl", "cii"],
  numberingPattern: null,
  defaultDocumentTypeCode: "380",
  status: "complete",
  sourceUrl: SOURCE_FR,
  verifiedOn: "2026-10-30",
};

const FR_RATES: TaxRateLike[] = [
  ["standard", 2000, "TVA 20 % (taux normal)"],
  ["reduced_1", 1000, "TVA 10 % (taux intermédiaire)"],
  ["reduced_2", 550, "TVA 5,5 % (taux réduit)"],
  ["super_reduced", 210, "TVA 2,1 % (taux particulier)"],
  ["zero", 0, "Exonération (aucune TVA facturée)"],
].map(([kind, rateBps, label]) => ({
  countryCode: "FR",
  kind: kind as TaxRateLike["kind"],
  rateBps: rateBps as number,
  label: label as string,
  effectiveFrom: "2026-10-30",
  effectiveTo: null,
  sourceUrl:
    "https://www.economie.gouv.fr/particuliers/impots-et-fiscalite/gerer-mes-autres-impots-et-taxes/tva-quels-sont-les-taux-de-votre-quotidien",
  verifiedOn: "2026-10-30",
}));

describe("pack FR · complet et sourcé", () => {
  it("le pack France se résout et se déclare complet", () => {
    const result = resolvePack([FR_PACK], "FR");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.currency).toBe("EUR");
    expect(result.value.formats).toEqual(["factur-x", "ubl", "cii"]);
  });

  it("validatePack accepte la semence réelle — un pack complet sans source serait un mensonge en base", () => {
    expect(validatePack(FR_PACK).ok).toBe(true);
  });

  it("la source est une URL https assez longue pour être consultable", () => {
    expect(FR_PACK.sourceUrl.startsWith("https://")).toBe(true);
    const sansSource = validatePack({ ...FR_PACK, sourceUrl: "https://x.fr" });
    expect(sansSource.ok).toBe(false);
    if (sansSource.ok) return;
    expect(sansSource.invalid.join(" ")).toContain("source_url");
  });

  it("le motif de numérotation est bien ABSENT de la loi française (NULL), et le module le dit", () => {
    // Mesuré dans le log : `motif=aucun (non imposé)`. La France impose un numéro unique et
    // chronologique, pas un format. Le produit applique alors sa convention, et la distingue.
    expect(packNumberingPattern(FR_PACK)).toBeNull();
  });

  it("un pack 'partial' ne s'écrit pas en complet : l'émission est refusée, pack nommé", () => {
    const result = resolvePack([{ ...FR_PACK, status: "partial" }], "FR");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("country_pack_incomplete");
    expect(result.missing).toEqual(["pays:FR:status=partial"]);
  });

  it("un pays absent des packs refuse en nommant le pays — le message prêt à afficher aussi", () => {
    const result = resolvePack([FR_PACK], "ES");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("country_pack_missing");
    expect(result.missing).toEqual(["pays:ES"]);
    expect(missingPackMessage("ES")).toContain("pays:ES");
  });

  it("isCountryCode : la forme que la base contrôle (^\\[A-Z\\]\\{2\\}$)", () => {
    expect(isCountryCode("FR")).toBe(true);
    expect(isCountryCode("fr")).toBe(false);
    expect(isCountryCode("FRA")).toBe(false);
    expect(isCountryCode(null)).toBe(false);
  });
});

describe("pack FR · ses taux sont des lignes, pas des constantes", () => {
  it("les cinq lignes semées se relisent à la date de vérification", () => {
    for (const [kind, bps] of [
      ["standard", 2000],
      ["reduced_1", 1000],
      ["reduced_2", 550],
      ["super_reduced", 210],
      ["zero", 0],
    ] as const) {
      const picked = pickRate(FR_RATES, kind, "2026-10-30");
      expect(picked.ok).toBe(true);
      if (picked.ok) expect(picked.value.rateBps).toBe(bps);
    }
  });

  it("le taux normal est la référence des comparaisons du pack", () => {
    const std = standardRate(FR_RATES, "2026-10-30");
    expect(std.ok).toBe(true);
    if (std.ok) expect(std.value.rateBps).toBe(2000);
  });

  it("un kind que le pack ne couvre pas se refuse nommément — aucun taux par défaut (FR-006)", () => {
    // La France n'a pas de taux « parking » semé : le produit ne peut pas en inventer un.
    const result = pickRate(FR_RATES, "parking", "2026-10-30");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("tax_rate_not_in_pack");
    expect(result.missing).toEqual(["tax_rate:parking@2026-10-30"]);
  });

  it("une date antérieure à la fenêtre ne tombe sur aucune ligne : c'est un refus, pas une supposition", () => {
    const result = pickRate(FR_RATES, "standard", "2026-10-29");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("tax_rate_not_in_pack");
  });
});
