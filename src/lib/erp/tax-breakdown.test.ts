/**
 * Feature 027 (additif) — test du découpage TVA multi-taux + remises/surtaxes (FR-028, FR-029).
 *
 * Verrou n°1 : sans remise, `computeTaxBreakdown` doit retrouver EXACTEMENT les totaux de
 * `computeDocumentTotals` (aucune régression du chemin existant de `model.test.ts`).
 * Verrou n°2 : les remises de ligne ET de document, en montant OU en pourcentage, pèsent sur leur
 * PROPRE (catégorie, taux) — c'est ce que la norme exige et qu'un total agrégé unique ne sait pas dire.
 */
import { describe, it, expect } from "vitest";
import { computeDocumentTotals } from "./money";
import { computeTaxBreakdown, type BreakdownLineInput, type BreakdownAllowanceInput } from "./tax-breakdown";

const L = (q: number, u: number, bps: number, cat: BreakdownLineInput["vatCategory"]): BreakdownLineInput => ({
  quantityHundredths: q,
  unitPriceCents: u,
  taxBps: bps,
  vatCategory: cat,
});

describe("tax-breakdown · parité avec computeDocumentTotals (aucune remise)", () => {
  const lines = [L(150, 2000, 2000, "S"), L(100, 1000, 550, "S")];

  it("retrouve subtotal/tax/total du moteur existant", () => {
    const legacy = computeDocumentTotals(
      lines.map((l) => ({ description: "x", quantityHundredths: l.quantityHundredths, unitPriceCents: l.unitPriceCents, taxBps: l.taxBps })),
    );
    expect(legacy.ok).toBe(true);
    const r = computeTaxBreakdown(lines);
    expect(r.ok).toBe(true);
    if (!r.ok || !legacy.ok) return;
    expect(r.totals.subtotalCents).toBe(legacy.totals.subtotalCents);
    expect(r.totals.taxCents).toBe(legacy.totals.taxCents);
    expect(r.totals.totalCents).toBe(legacy.totals.totalCents);
  });

  it("regroupe par (catégorie, taux) : deux groupes S|2000 et S|550", () => {
    const r = computeTaxBreakdown(lines);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const byKey = Object.fromEntries(
      r.totals.breakdown.map((b) => [`${b.vatCategory}|${b.taxBps}`, [b.taxableBaseCents, b.taxAmountCents]]),
    );
    expect(byKey["S|2000"]).toEqual([3000, 600]);
    expect(byKey["S|550"]).toEqual([1000, 55]);
  });
});

describe("tax-breakdown · remises et surtaxes", () => {
  it("remise de ligne en pourcentage (10 %) réduit la base du groupe du taux de la remise", () => {
    const lines = [L(150, 2000, 2000, "S")]; // gross 3000
    const al: BreakdownAllowanceInput[] = [{ kind: "allowance", percentageBps: 1000, taxBps: 2000, vatCategory: "S", lineIndex: 0 }];
    const r = computeTaxBreakdown(lines, al);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.totals.lines[0].lineTotalCents).toBe(2700); // net de ligne
    const g = r.totals.breakdown.find((b) => b.taxBps === 2000)!;
    expect(g.taxableBaseCents).toBe(2700);
    expect(g.taxAmountCents).toBe(540);
    expect(r.totals.subtotalCents).toBe(2700);
  });

  it("remise de document en montant, même groupe (S|2000) : abat la base, le taux suit", () => {
    const lines = [L(100, 10000, 2000, "S")]; // 10000 → groupe S|2000 base 10000
    const al: BreakdownAllowanceInput[] = [{ kind: "allowance", amountCents: 1000, taxBps: 2000, vatCategory: "S" }];
    const r = computeTaxBreakdown(lines, al);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const s = r.totals.breakdown.find((b) => b.vatCategory === "S" && b.taxBps === 2000)!;
    expect(s.taxableBaseCents).toBe(9000); // 10000 - 1000
    expect(s.taxAmountCents).toBe(1800); // demi-supériorité(9000 × 2000 / 10000)
    expect(r.totals.subtotalCents).toBe(9000);
    expect(r.totals.totalCents).toBe(10800);
  });

  it("remise de document sur un groupe sans base (K|0) → remise_invalide (base négative refusée)", () => {
    const lines = [L(100, 10000, 2000, "S")]; // aucune ligne K
    const al: BreakdownAllowanceInput[] = [{ kind: "allowance", amountCents: 1000, taxBps: 0, vatCategory: "K" }];
    const r = computeTaxBreakdown(lines, al);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("remise_invalide");
  });

  it("surtaxe de document en pourcentage augmente la base et le total", () => {
    const lines = [L(100, 10000, 2000, "S")];
    const al: BreakdownAllowanceInput[] = [{ kind: "charge", percentageBps: 500, taxBps: 2000, vatCategory: "S" }];
    const r = computeTaxBreakdown(lines, al);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const g = r.totals.breakdown.find((b) => b.taxBps === 2000)!;
    expect(g.taxableBaseCents).toBe(10500);
    expect(r.totals.totalCents).toBe(10500 + 2100);
  });
});

describe("tax-breakdown · refus bornés, nommés", () => {
  it("remise avec montant ET pourcentage → remise_invalide", () => {
    const r = computeTaxBreakdown([L(100, 10000, 2000, "S")], [
      { kind: "allowance", amountCents: 500, percentageBps: 100, taxBps: 2000, vatCategory: "S" },
    ]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("remise_invalide");
  });

  it("remise de ligne dépassant le total de la ligne → remise_invalide", () => {
    const r = computeTaxBreakdown([L(100, 1000, 2000, "S")], [
      { kind: "allowance", amountCents: 5000, taxBps: 2000, vatCategory: "S", lineIndex: 0 },
    ]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("remise_invalide");
  });

  it("catégorie de TVA inconnue sur une ligne → categorie_tva_invalide", () => {
    const r = computeTaxBreakdown([{ quantityHundredths: 100, unitPriceCents: 1000, taxBps: 2000, vatCategory: "X" as never }]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("categorie_tva_invalide");
  });
});
