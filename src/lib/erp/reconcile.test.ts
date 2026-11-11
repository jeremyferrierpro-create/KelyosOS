/**
 * specs/044 E9·T024 — `src/lib/erp/reconcile.ts`. Module **PUR**.
 *
 * Le risque de ce fichier n'est pas de se tromper de soustraction : c'est de **redire** ce que
 * `erp/schedule.ts` (feature 018) calcule déjà, dans un autre vocabulaire et avec un autre arrondi.
 * Les tests mesurent donc l'**égalité** des deux chemins sur les mêmes nombres, pas la seule justesse
 * du nouveau.
 */
import { describe, expect, it } from "vitest";

import { outstandingCents, settlementOf } from "@/lib/erp/schedule";
import {
  ReconcileError,
  installmentCapacityCents,
  installmentStateOf,
  reconcileDocument,
} from "./reconcile";

const LIGNES = [
  { id: "e1", amountCents: 300_000 },
  { id: "e2", amountCents: 700_000 },
];

describe("reconcile — l'état d'une échéance se DÉRIVE, exactement comme celui du document", () => {
  it("rend la capacité restante de `schedule.ts`, pas une seconde soustraction", () => {
    for (const [montant, paye] of [
      [300_000, 0],
      [300_000, 120_000],
      [300_000, 300_000],
      [300_000, 400_000],
    ] as const) {
      expect(installmentCapacityCents(montant, paye)).toBe(outstandingCents(montant, paye));
      expect(installmentCapacityCents(montant, paye)).toBeGreaterThanOrEqual(0);
    }
  });

  it("nomme l'état de chaque ligne : rien payé, à moitié, solde", () => {
    expect(installmentStateOf(300_000, 0)).toBe("unpaid");
    expect(installmentStateOf(300_000, 299_999)).toBe("partial");
    expect(installmentStateOf(300_000, 300_000)).toBe("paid");
    expect(installmentStateOf(300_000, 300_001)).toBe("paid");
    expect(installmentStateOf(0, 0)).toBe("paid");
  });

  it("un trop-perçu est une anomalie **dite**, jamais un solde créditeur soustrait", () => {
    const rendu = reconcileDocument({
      kind: "invoice",
      status: "sent",
      totalCents: 1_000_000,
      lines: LIGNES,
      payments: [
        { installmentId: "e1", amountCents: 300_000 },
        { installmentId: "e1", amountCents: 40_000 },
      ],
      todayIso: "2026-11-03",
    });
    const e1 = rendu.perInstallment.find((l) => l.id === "e1")!;
    expect(e1.state).toBe("paid");
    expect(e1.capacityCents).toBe(0);
    expect(e1.paidCents).toBe(340_000);
    expect(rendu.overPaidLines).toEqual([{ id: "e1", overCents: 40_000 }]);
  });
});

describe("reconcile — la répartition des encaissements et l'égalité avec la feature 018", () => {
  it("un règlement sans échéance reste au document : rien n'est réparti d'office", () => {
    const rendu = reconcileDocument({
      kind: "invoice",
      status: "sent",
      totalCents: 1_000_000,
      lines: LIGNES,
      payments: [
        { installmentId: "e2", amountCents: 700_000 },
        { installmentId: null, amountCents: 50_000 },
      ],
      todayIso: "2026-11-03",
    });
    expect(rendu.unassignedCents).toBe(50_000);
    expect(rendu.paidCents).toBe(750_000);
    expect(rendu.outstandingCents).toBe(outstandingCents(1_000_000, 750_000));
    expect(rendu.perInstallment.map((l) => l.state)).toEqual(["unpaid", "paid"]);
    // l'identité comptable, écrite : ce qui est réparti plus ce qui ne l'est pas égale le total encaissé
    const reparti = rendu.perInstallment.reduce((s, l) => s + l.paidCents, 0);
    expect(reparti + rendu.unassignedCents).toBe(rendu.paidCents);
  });

  it("rend le **même** état de règlement que `settlementOf` sur les mêmes nombres", () => {
    const cas = [
      { kind: "invoice", status: "sent", paye: 0 },
      { kind: "invoice", status: "sent", paye: 400_000 },
      { kind: "invoice", status: "sent", paye: 1_000_000 },
      { kind: "invoice", status: "draft", paye: 0 },
      { kind: "quote", status: "sent", paye: 0 },
    ] as const;
    for (const c of cas) {
      const rendu = reconcileDocument({
        kind: c.kind,
        status: c.status,
        totalCents: 1_000_000,
        lines: LIGNES,
        payments: [{ installmentId: null, amountCents: c.paye }],
        todayIso: "2026-11-03",
      });
      expect(rendu.settlement).toBe(
        settlementOf({ kind: c.kind, status: c.status, totalCents: 1_000_000, paidCents: c.paye }),
      );
    }
  });

  it("refuse par son nom un encaissement qui pointe une échéance absente du plan", () => {
    expect(() =>
      reconcileDocument({
        kind: "invoice",
        status: "sent",
        totalCents: 1_000_000,
        lines: LIGNES,
        payments: [{ installmentId: "e9", amountCents: 100_000 }],
        todayIso: "2026-11-03",
      }),
    ).toThrow(ReconcileError);
    try {
      reconcileDocument({
        kind: "invoice",
        status: "sent",
        totalCents: 1_000_000,
        lines: LIGNES,
        payments: [{ installmentId: "e9", amountCents: 100_000 }],
        todayIso: "2026-11-03",
      });
    } catch (e) {
      expect((e as ReconcileError).code).toBe("RECONCILE_INSTALLMENT_UNKNOWN");
      expect((e as ReconcileError).details.recu).toBe("e9");
    }
  });

  it("signale une échéance rapprochée **après** le jour attendu, sans jamais stocker ce retard", () => {
    const rendu = reconcileDocument({
      kind: "invoice",
      status: "sent",
      totalCents: 300_000,
      lines: [{ id: "e1", amountCents: 300_000, dueOn: "2026-10-01" }],
      payments: [],
      todayIso: "2026-11-03",
    });
    expect(rendu.perInstallment[0].daysLate).toBe(33);
    expect(rendu.overdueCount).toBe(1);
    expect(rendu.overdueCents).toBe(300_000);
  });

  it("refuse un total qui ne correspond pas à la somme des lignes (l'échéancier **est** le document)", () => {
    expect(() =>
      reconcileDocument({
        kind: "invoice",
        status: "sent",
        totalCents: 900_000,
        lines: LIGNES,
        payments: [],
        todayIso: "2026-11-03",
      }),
    ).toThrow(/RECONCILE_PLAN_TOTAL/);
  });
});
