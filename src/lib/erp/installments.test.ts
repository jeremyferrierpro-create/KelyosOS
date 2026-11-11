/**
 * specs/044 E8·T023 — `src/lib/erp/installments.ts`. Module **PUR**.
 *
 * Le test important n'est pas la somme — elle est déjà jugée ailleurs. Ce fichier vérifie que la
 * somme est **rappelée** : si `installments.ts` réécrivait sa propre règle de 10 000 bps, le dépôt
 * aurait deux moteurs d'échéancier, et l'un des deux mentirait le jour où l'on en corrigerait un.
 */
import { describe, expect, it } from "vitest";

import { PricingError } from "@/lib/pricing/refs";
import { INSTALLMENT_TRIGGERS, assertInstallmentPlan, buildInstallments, resolveInstallmentDate } from "./installments";

describe("installments — la structure d'un échéancier posé sur une facture", () => {
  it("reprend la liste fermée des déclencheurs telle que l'écrit `0032`", () => {
    expect([...INSTALLMENT_TRIGGERS]).toEqual(["on_acceptance", "on_delivery", "date"]);
    expect(() =>
      assertInstallmentPlan({
        lines: [{ position: 1, label: "Acompte", shareBps: 10_000, amountCents: null, triggerCode: "on_signature", dueAfterDays: 30, dueOn: null }],
      }),
    ).toThrow(/INSTALLMENT_TRIGGER_UNKNOWN/);
  });

  it("refuse la ligne qui porte à la fois une part et un montant — et celle qui n'en porte aucune", () => {
    expect(() =>
      assertInstallmentPlan({
        lines: [{ position: 1, label: "Acompte", shareBps: 3000, amountCents: 300_000, triggerCode: "date", dueAfterDays: null, dueOn: "2026-12-01" }],
      }),
    ).toThrow(/INSTALLMENT_LINE_KIND/);
    expect(() =>
      assertInstallmentPlan({
        lines: [{ position: 1, label: "Acompte", shareBps: null, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn: "2026-12-01" }],
      }),
    ).toThrow(/INSTALLMENT_LINE_KIND/);
  });

  it("exige que le déclencheur et la forme de date se correspondent (`erp_document_installments_date_chk`)", () => {
    expect(() =>
      assertInstallmentPlan({
        lines: [{ position: 1, label: "Solde", shareBps: 10_000, amountCents: null, triggerCode: "date", dueAfterDays: 30, dueOn: null }],
      }),
    ).toThrow(/INSTALLMENT_DATE_SHAPE/);
    expect(() =>
      assertInstallmentPlan({
        lines: [{ position: 1, label: "Solde", shareBps: 10_000, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn: "2026-02-30" }],
      }),
    ).toThrow(/INSTALLMENT_DATE_SHAPE/);
    // une date `AAAA-MM-JJ` réelle, elle, passe
    expect(() =>
      assertInstallmentPlan({
        lines: [{ position: 1, label: "Solde", shareBps: 10_000, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn: "2026-12-01" }],
      }),
    ).not.toThrow();
  });

  it("borne l'intitulé et la position, et ne laisse pas deux lignes au même rang", () => {
    expect(() =>
      assertInstallmentPlan({ lines: [{ position: 1, label: "", shareBps: 10_000, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn: "2026-12-01" }] }),
    ).toThrow(/INSTALLMENT_LABEL_LENGTH/);
    expect(() =>
      assertInstallmentPlan({ lines: [{ position: 0, label: "A", shareBps: 10_000, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn: "2026-12-01" }] }),
    ).toThrow(/INSTALLMENT_POSITION/);
    expect(() =>
      assertInstallmentPlan({
        lines: [
          { position: 2, label: "A", shareBps: 5000, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn: "2026-12-01" },
          { position: 2, label: "B", shareBps: 5000, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn: "2027-01-01" },
        ],
      }),
    ).toThrow(/INSTALLMENT_POSITION/);
  });
});

describe("installments — la somme et le découpage sont **rappelés** de `pricing/schedule.ts`", () => {
  it("refuse une somme de parts autre que 10 000 bps avec le **code du moteur de 043**", () => {
    expect.assertions(2);
    try {
      buildInstallments({
        totalCents: 1_000_000,
        lines: [
          { position: 1, label: "Acompte", shareBps: 3000, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn: "2026-12-01" },
          { position: 2, label: "Solde", shareBps: 6000, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn: "2027-01-01" },
        ],
      });
    } catch (e) {
      // `SCHEDULE_SHARE_SUM` vient de `pricing/schedule.ts` : la preuve que ce module ne **re-décide** pas.
      expect(e).toBeInstanceOf(PricingError);
      expect((e as PricingError).code).toBe("SCHEDULE_SHARE_SUM");
    }
  });

  it("découpe au centime près : la dernière ligne prend le solde, la somme **est** le total", () => {
    const rendu = buildInstallments({
      totalCents: 100_001,
      lines: [
        { position: 1, label: "Acompte", shareBps: 3334, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn: "2026-12-01" },
        { position: 2, label: "Deuxième", shareBps: 3333, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn: "2027-01-01" },
        { position: 3, label: "Solde", shareBps: 3333, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn: "2027-02-01" },
      ],
    });
    expect(rendu.reduce((s, l) => s + l.amountCents, 0)).toBe(100_001);
    expect(rendu.map((l) => l.amountCents)).toEqual([33_340, 33_330, 33_331]);
    expect(rendu[2].label).toBe("Solde");
  });

  it("mélange parts et montants : les montants s'additionnent tels quels, les parts se calculent sur le total", () => {
    const rendu = buildInstallments({
      totalCents: 500_000,
      lines: [
        { position: 1, label: "Acompte", shareBps: null, amountCents: 150_000, triggerCode: "date", dueAfterDays: null, dueOn: "2026-12-01" },
        { position: 2, label: "Solde en part", shareBps: 10_000, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn: "2027-01-15" },
      ],
    });
    expect(rendu.map((l) => l.amountCents)).toEqual([150_000, 350_000]);
  });

  it("refuse un échéancier sans ligne et un total nul — par le code du moteur, pas par le sien", () => {
    expect(() => buildInstallments({ totalCents: 100_00, lines: [] })).toThrow(/SCHEDULE_SHARE_SUM|PRICING_INPUT_INVALID/);
    expect(() =>
      buildInstallments({
        totalCents: 0,
        lines: [{ position: 1, label: "A", shareBps: 10_000, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn: "2026-12-01" }],
      }),
    ).toThrow(/INSTALLMENT_TOTAL_MISSING/);
  });
});

describe("resolveInstallmentDate — la date se lit, elle ne se devine pas", () => {
  it("sur un déclencheur à date fixe, rend la date posée", () => {
    expect(
      resolveInstallmentDate({ triggerCode: "date", dueOn: "2026-12-01", dueAfterDays: null, anchorIso: null }),
    ).toBe("2026-12-01");
  });

  it("sur `on_acceptance` et `on_delivery`, décale **l'ancre injectée**", () => {
    expect(
      resolveInstallmentDate({ triggerCode: "on_acceptance", dueOn: null, dueAfterDays: 30, anchorIso: "2026-11-03" }),
    ).toBe("2026-12-03");
    expect(
      resolveInstallmentDate({ triggerCode: "on_delivery", dueOn: null, dueAfterDays: 0, anchorIso: "2026-11-03" }),
    ).toBe("2026-11-03");
  });

  it("refuse une échéance conditionnelle sans ancre : la date serait inventée", () => {
    expect(() =>
      resolveInstallmentDate({ triggerCode: "on_delivery", dueOn: null, dueAfterDays: 30, anchorIso: null }),
    ).toThrow(/INSTALLMENT_ANCHOR_MISSING/);
    expect(() =>
      resolveInstallmentDate({ triggerCode: "on_delivery", dueOn: null, dueAfterDays: 30, anchorIso: "pas-une-date" }),
    ).toThrow(/INSTALLMENT_ANCHOR_MISSING/);
  });
});
