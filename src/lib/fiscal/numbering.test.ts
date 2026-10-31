/**
 * Feature 027 — test 9 du plan : la **numérotation suit le motif du pack**, pas `DE/FA` écrit en dur.
 *
 * État mesuré de la base au 30/10/2026 : les deux packs semés ont `numbering_pattern = NULL`
 * (`PACK FR … motif=aucun (non imposé)`, `PACK BE … motif=aucun`). La loi française comme la loi
 * belge exigent un numéro **unique et chronologique**, pas un format. Le chemin « motif non nul »
 * n'est donc PAS exercé par une semence réelle : il l'est ici par un pack **synthétique**, et le
 * test le dit — prétendre le contraire serait une preuve truquée.
 *
 * Ce que le test fige de plus important : les trois états ne sont pas équivalents.
 *   - `NULL`  → convention produit, `source: "convention"` (ce n'est pas une règle légale, et le
 *     document peut donc le dire) ;
 *   - motif   → `source: "pack"` ;
 *   - motif **illisible** → refus. La colonne est écrite par un humain : un `{s}` au lieu d'un
 *     `{seq}` ne doit pas devenir un numéro inventé sur des milliers de factures.
 */
import { describe, it, expect } from "vitest";
import {
  DOC_KINDS,
  MAX_SEQUENCE_VALUE,
  NUMBER_PREFIX,
  PATTERN_TOKENS,
  REQUIRED_PATTERN_TOKEN,
  documentYear,
  formatDocumentNumber,
  formatNumberByPack,
  isDocKind,
  parseDocumentNumber,
  parseNumberingPattern,
} from "./numbering";

describe("numbering · le motif vient de la donnée", () => {
  it("motif NULL (cas réel des packs FR et BE semés) = convention produit, et le document le sait", () => {
    const result = formatNumberByPack({ numberingPattern: null, countryCode: "BE", kind: "invoice", year: 2026, value: 1 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.number).toBe("FA-2026-0001");
    expect(result.value.source).toBe("convention");
  });

  it("un motif de pack se déploie, et le pays du pack entre dans le numéro", () => {
    // Pack SYNTHÉTIQUE : aucun des deux pays semés n'impose de motif (mesuré ci-dessus).
    const result = formatNumberByPack({
      numberingPattern: "FA-{country}-{year}-{seq}",
      countryCode: "BE",
      kind: "invoice",
      year: 2026,
      value: 7,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.number).toBe("FA-BE-2026-0007");
    expect(result.value.source).toBe("pack");
  });

  it("{prefix} rend le préfixe du type, et non une chaîne recopiée à la main", () => {
    const facture = formatNumberByPack({
      numberingPattern: "{prefix}{year}-{seq}",
      countryCode: "FR",
      kind: "invoice",
      year: 2027,
      value: 42,
    });
    expect(facture.ok).toBe(true);
    if (facture.ok) expect(facture.value.number).toBe("FA2027-0042");

    const devis = formatNumberByPack({
      numberingPattern: "{prefix}{year}-{seq}",
      countryCode: "FR",
      kind: "quote",
      year: 2027,
      value: 42,
    });
    expect(devis.ok).toBe(true);
    if (devis.ok) expect(devis.value.number).toBe("DE2027-0042");
  });

  it("le compteur au-delà de quatre chiffres n'est PAS tronqué : il est écrit tel quel", () => {
    const result = formatNumberByPack({
      numberingPattern: "X-{seq}",
      countryCode: "FR",
      kind: "invoice",
      year: 2026,
      value: MAX_SEQUENCE_VALUE,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.number).toBe(`X-${MAX_SEQUENCE_VALUE}`);
  });

  it("parseNumberingPattern connaît les quatre jetons, et REQUIRED est le compteur", () => {
    expect(PATTERN_TOKENS).toEqual(["prefix", "country", "year", "seq"]);
    expect(REQUIRED_PATTERN_TOKEN).toBe("seq");
    const parsed = parseNumberingPattern("FA-{country}-{year}-{seq}");
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.filter((p) => p.type === "token").length).toBe(3);
      expect(parsed.value[0]).toEqual({ type: "literal", text: "FA-" });
    }
  });
});

describe("numbering · un motif illisible se refuse, il ne s'invente pas", () => {
  it("un jeton inconnu est refusé avec le jeton fautif nommé", () => {
    const result = parseNumberingPattern("FA-{s}-{year}-{seq}");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("numbering_pattern_invalid");
    expect(result.invalid).toContain("{s}");
  });

  it("une accolade non fermée est dite : sinon le motif passerait silencieusement en littéral", () => {
    const result = parseNumberingPattern("FA-{seq");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.invalid.join(" ")).toContain("accolade_fermée_absente");
  });

  it("un motif sans compteur est incomplet : deux factures porteraient le même numéro", () => {
    const result = parseNumberingPattern("FA-{year}");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("numbering_pattern_invalid");
    expect(result.missing).toEqual(["seq"]);
    expect(result.invalid).toEqual([]);
  });

  it("un motif vide (autre chose que NULL) se refuse — la distinction NULL / vide compte", () => {
    const result = parseNumberingPattern("   ");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.invalid).toEqual(["motif_vide"]);
    // … alors qu'un NULL ou une chaîne blanche côté colonne se lit « la loi n'impose rien » :
    const convention = formatNumberByPack({
      numberingPattern: "  ",
      countryCode: "FR",
      kind: "invoice",
      year: 2026,
      value: 3,
    });
    expect(convention.ok).toBe(true);
    if (convention.ok) expect(convention.value.source).toBe("convention");
  });

  it("un numéro à plus de quarante caractères est refusé avant écriture", () => {
    // 38 littéraux + `-` + 4 chiffres du compteur = 43 : au-delà de la longueur admise par la
    // colonne `erp_documents.number`. La base aurait refusé après coup ; le module refuse avant.
    const tropLong = "A".repeat(38) + "-{seq}";
    const result = formatNumberByPack({
      numberingPattern: tropLong,
      countryCode: "FR",
      kind: "invoice",
      year: 2026,
      value: 1,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.invalid).toEqual(["longueur:43>40"]);
  });

  it("un compteur hors la borne de la base se refuse, motif valide par ailleurs", () => {
    for (const value of [0, MAX_SEQUENCE_VALUE + 1, 1.5]) {
      const result = formatNumberByPack({
        numberingPattern: "FA-{seq}",
        countryCode: "FR",
        kind: "invoice",
        year: 2026,
        value,
      });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.invalid.join(" ")).toContain("hors_borne");
    }
  });

  it("un type de document inconnu se refuse au lieu de fabriquer un préfixe", () => {
    const result = formatNumberByPack({
      numberingPattern: null,
      countryCode: "FR",
      kind: "credit" as "invoice",
      year: 2026,
      value: 1,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.invalid).toEqual(["kind:credit"]);
  });
});

describe("numbering · un seul code formate la séquence, deux modules ne peuvent pas la diverger", () => {
  it("la réexportation de `erp/numbering` est bien le même module", () => {
    expect(DOC_KINDS).toEqual(["quote", "invoice"]);
    expect(NUMBER_PREFIX).toEqual({ quote: "DE", invoice: "FA" });
    expect(isDocKind("invoice")).toBe(true);
    expect(formatDocumentNumber("invoice", 2026, 1)).toBe("FA-2026-0001");
    expect(parseDocumentNumber("FA-2026-0001")).toEqual({ kind: "invoice", year: 2026, value: 1 });
    expect(documentYear("2026-10-30T00:00:00.000Z")).toBe(2026);
    expect(MAX_SEQUENCE_VALUE).toBe(999_999);
  });

  it("convention et pack produisent le même numéro quand le pack imite la convention", () => {
    // Preuve que la bascule vers un motif écrit ne change pas les numéros déjà émis : le motif
    // `{prefix}-{year}-{seq}` reproduit exactement la convention historique.
    const pack = formatNumberByPack({
      numberingPattern: "{prefix}-{year}-{seq}",
      countryCode: "FR",
      kind: "invoice",
      year: 2026,
      value: 12,
    });
    expect(pack.ok).toBe(true);
    if (pack.ok) {
      expect(pack.value.number).toBe(formatDocumentNumber("invoice", 2026, 12));
      expect(pack.value.source).toBe("pack");
    }
  });
});
