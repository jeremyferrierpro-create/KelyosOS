/**
 * Feature 027 — test 7 du plan : la **catégorie de TVA calculée**, et surtout la preuve que le
 * calcul ne connaît aucun pays.
 *
 * Les quatre attentes du plan, mot pour mot : FR→FR assujetti `S` ; BE→DE assujetti `K` ; FR→CH
 * `G` ; exonéré `E`. Ce qui les rend intéressantes n'est pas leur résultat : c'est que la Belgique
 * et l'Allemagne y figurent sans que `category.ts` contienne une seule ligne de règle française
 * (SC-009). Le test le vérifie **statiquement** — après retrait de la liste des 27 États membres,
 * le module ne doit plus contenir aucun code pays entre guillemets, et les modules de `fiscal/`
 * aucun `2000` hors commentaires.
 *
 * L'invariant « 27 membres distincts » est lui aussi testé, pas supposé : la liste a été relevée
 * sur europa.eu le 30/10/2026, et une liste obsolète (avec `GB`) produirait une facture fausse.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import {
  BUYER_VAT_STATUSES,
  EN16931_VAT_CATEGORIES,
  EU_MEMBER_STATES,
  OPERATION_NATURES,
  isEuMember,
  resolveTaxCategory,
  vatCategoryLabel,
  type CategoryInput,
} from "./category";

function entree(overrides: Partial<CategoryInput> = {}): CategoryInput {
  return {
    sellerCountry: "FR",
    buyerCountry: "FR",
    buyerVatStatus: "taxable",
    nature: "goods",
    ...overrides,
  };
}

describe("category · les quatre attentes du plan", () => {
  it("FR → FR assujetti = S (taxation intérieure)", () => {
    expect(resolveTaxCategory(entree())).toEqual({ ok: true, value: "S" });
  });

  it("BE → DE assujetti, marchandises = K (livraison intracommunautaire exonérée)", () => {
    const result = resolveTaxCategory(
      entree({ sellerCountry: "BE", buyerCountry: "DE", nature: "goods" }),
    );
    expect(result).toEqual({ ok: true, value: "K" });
  });

  it("BE → DE assujetti, services = AE (autoliquidation), et non K", () => {
    // Le couple (frontière, nature) décide : mêmes pays, même statut fiscal, autre catégorie.
    const result = resolveTaxCategory(
      entree({ sellerCountry: "BE", buyerCountry: "DE", nature: "services" }),
    );
    expect(result).toEqual({ ok: true, value: "AE" });
  });

  it("FR → CH = G (hors champ : la Suisse n'est pas dans l'UE)", () => {
    const result = resolveTaxCategory(entree({ buyerCountry: "CH" }));
    expect(result).toEqual({ ok: true, value: "G" });
  });

  it("exonéré = E, quel que soit le lieu de taxation", () => {
    expect(resolveTaxCategory(entree({ buyerVatStatus: "exempt" }))).toEqual({ ok: true, value: "E" });
    expect(
      resolveTaxCategory(entree({ sellerCountry: "BE", buyerCountry: "DE", buyerVatStatus: "exempt" })),
    ).toEqual({ ok: true, value: "E" });
  });

  it("B2C transfrontalier = O (guichet unique), pas d'autoliquidation", () => {
    const result = resolveTaxCategory(
      entree({ sellerCountry: "FR", buyerCountry: "DE", buyerVatStatus: "nonTaxable" }),
    );
    expect(result).toEqual({ ok: true, value: "O" });
  });

  it("un vendeur hors UE vers un client de l'UE relève aussi de G (la règle est symétrique)", () => {
    expect(resolveTaxCategory(entree({ sellerCountry: "CH", buyerCountry: "FR" }))).toEqual({
      ok: true,
      value: "G",
    });
  });
});

describe("category · ce que le module refuse plutôt que de deviner", () => {
  it("transfrontalier avec acheteur non qualifié = buyer_tax_id_missing (le numéro manque)", () => {
    const result = resolveTaxCategory(
      entree({ sellerCountry: "BE", buyerCountry: "DE", buyerVatStatus: "unknown" }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("buyer_tax_id_missing");
    expect(result.missing).toEqual(["buyerVatNumber"]);
  });

  it("nature mixte en transfrontalier = tax_category_unsupported : la catégorie est PAR LIGNE", () => {
    const result = resolveTaxCategory(
      entree({ sellerCountry: "BE", buyerCountry: "DE", nature: "mixed" }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("tax_category_unsupported");
    expect(result.invalid.join(" ")).toContain("par_ligne");
  });

  it("pays mal formé = country_pack_missing, avec le champ fautif en invalid", () => {
    const bas = resolveTaxCategory(entree({ buyerCountry: "fr" }));
    expect(bas.ok).toBe(false);
    if (bas.ok) return;
    expect(bas.reason).toBe("country_pack_missing");
    expect(bas.invalid).toEqual(["buyerCountry:fr"]);

    const vide = resolveTaxCategory(entree({ sellerCountry: "" }));
    expect(vide.ok).toBe(false);
    if (vide.ok) return;
    expect(vide.invalid).toEqual(["sellerCountry:"]);
  });

  it("une nature hors liste = operation_nature_missing (FR-007, mention obligatoire)", () => {
    const result = resolveTaxCategory(entree({ nature: "prestige" as CategoryInput["nature"] }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("operation_nature_missing");
  });

  it("L et M sont dans la norme mais ne sortent jamais d'ici (territoires non modélisés)", () => {
    expect(EN16931_VAT_CATEGORIES).toContain("L");
    expect(EN16931_VAT_CATEGORIES).toContain("M");
    // Aucune combinaison des quatre entrées ne peut produire L ou M : le module ne connaît pas les
    // territoires exclus du champ TVA, et le dit au lieu de les deviner.
    const possibles: string[] = [];
    for (const seller of ["FR", "BE", "DE", "ES", "IT", "NL", "CH", "GB"] as const) {
      for (const buyer of ["FR", "BE", "DE", "ES", "IT", "NL", "CH", "GB"] as const) {
        for (const status of BUYER_VAT_STATUSES) {
          for (const nature of OPERATION_NATURES) {
            const r = resolveTaxCategory({ sellerCountry: seller, buyerCountry: buyer, buyerVatStatus: status, nature });
            if (r.ok) possibles.push(r.value);
          }
        }
      }
    }
    expect([...new Set(possibles)].sort()).toEqual(["AE", "E", "G", "K", "O", "S"]);
  });
});

describe("category · l'UE à 27, mesurée et non supposée", () => {
  it("27 entrées, 27 membres DISTINCTS (liste relevée sur europa.eu le 30/10/2026)", () => {
    expect(EU_MEMBER_STATES.length).toBe(27);
    expect(new Set(EU_MEMBER_STATES).size).toBe(27);
  });

  it("tous les codes sont ISO 3166-1 alpha-2 et aucun vide", () => {
    for (const code of EU_MEMBER_STATES) expect(code).toMatch(/^[A-Z]{2}$/);
  });

  it("le Royaume-Uni n'y est plus — une liste obsolète rendrait une facture britannique fausse", () => {
    expect(isEuMember("GB")).toBe(false);
    expect(isEuMember("HR")).toBe(true); // adhésion 2013, la plus récente
    expect(isEuMember("fr")).toBe(false); // minuscule = non reconnu, pas « français »
  });

  it("BE → DE donne K sans qu'aucune ligne de code non commentée ne contienne « FR » ni « 2000 »", () => {
    // PREUVE STATIQUE (SC-009). Deux listes citent des littéraux à deux lettres — les 27 États
    // membres (dont la France) et les catégories EN 16931 (dont `AE`) : ce sont des DONNÉES, pas des
    // règles. Une fois ces deux listes retirées, le module ne doit plus contenir UN SEUL code à
    // deux lettres entre guillemets : la règle s'écrit uniquement comme « intérieur /
    // transfrontalier » et « dans l'UE / hors UE ».
    const source = readFileSync(new URL("./category.ts", import.meta.url), "utf8")
      .replace(/export const EU_MEMBER_STATES = \[[\s\S]*?\];/, "/* membres retirés */")
      .replace(/export const EN16931_VAT_CATEGORIES = \[[\s\S]*?\] as const;/, "/* catégories retirées */");
    const horsCommentaires = stripComments(source);
    const litterauxPays = horsCommentaires.match(/["'][A-Z]{2}["']/g) ?? [];
    expect(litterauxPays).toEqual([]);
    // Et la comparaison explicite à un pays n'existe pas : seule `sellerCountry === buyerCountry`
    // décide de l'intériorité.
    expect(horsCommentaires).not.toMatch(/sellerCountry\s*===?\s*["']/);
    expect(horsCommentaires).not.toMatch(/buyerCountry\s*===?\s*["']/);
  });

  it("aucun module de fiscal/ (hors tests) ne porte le taux français 2000 en dur", () => {
    const dossier = new URL("./", import.meta.url);
    const fichiers = readdirSync(dossier).filter(
      (n) => n.endsWith(".ts") && !n.includes(".test."),
    );
    expect(fichiers.length).toBeGreaterThan(0);
    for (const nom of fichiers) {
      const code = stripComments(readFileSync(new URL(nom, dossier), "utf8"));
      expect({ nom, contient2000: /\b2000\b/.test(code) }).toEqual({ nom, contient2000: false });
    }
  });
});

describe("category · libellés français", () => {
  it("chaque catégorie a un libellé, pour qu'un écran n'invente pas sa traduction d'une norme", () => {
    for (const categorie of EN16931_VAT_CATEGORIES) {
      expect(vatCategoryLabel(categorie).length).toBeGreaterThan(3);
    }
    expect(vatCategoryLabel("K")).toBe("Livraison intracommunautaire exonérée");
    expect(vatCategoryLabel("AE")).toContain("reverse charge");
  });
});

/** Retire les commentaires (blocs puis lignes) : une preuve statique ne doit pas juger un texte explicatif. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/[^\n]*$/gm, "");
}
