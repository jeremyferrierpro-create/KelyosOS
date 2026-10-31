/**
 * Feature 018 — règles de l'ERP, testées SANS base et SANS réseau.
 *
 * Ce que ces tests figent, et pourquoi chacun compte :
 *   - l'arithmétique monétaire : le cas de la spec (`1,5 × 1 200 c = 1 800 c`), l'arrondi à la
 *     **demi-supériorité**, et les échecs de borne qui doivent être dits et non arrondis ;
 *   - la numérotation : un numéro qui sortirait du masque accepté par la base ne doit pas
 *     être proposé ;
 *   - les états DÉRIVÉS : règlement et retard se recalculent sur un jour fixe — un test sur
 *     l'horloge du jour serait vert aujourd'hui et faux demain ;
 *   - le cycle commercial : la matrice de transition, y compris ce qui est terminal ;
 *   - l'agrégat financier : jamais de mélange de devises, jamais de total général ;
 *   - les contrats d'entrée : un client ne peut pas proposer de total ni de numéro.
 */
import { describe, it, expect } from "vitest";
import {
  MAX_DOCUMENT_LINES,
  MAX_TOTAL_CENTS,
  MAX_UNIT_PRICE_CENTS,
  computeDocumentTotals,
  computeLineTaxCents,
  computeLineTotalCents,
  formatQuantityHundredths,
  halfUpDiv,
  parseQuantityToHundredths,
  type MoneyLine,
} from "./money";
import { TAX_RATES_BPS, isTaxRateBps, taxRateLabel, taxRateOptions } from "./tax";
import {
  DOC_KINDS,
  MAX_SEQUENCE_VALUE,
  documentYear,
  formatDocumentNumber,
  isDocKind,
  parseDocumentNumber,
} from "./numbering";
import {
  DEFAULT_PAYMENT_TERM_DAYS,
  MAX_PAYMENT_TERM_DAYS,
  addDaysIso,
  computeDueOn,
  daysBetween,
  isCollectable,
  isOverdue,
  outstandingCents,
  settlementLabel,
  settlementOf,
  todayIsoUtc,
} from "./schedule";
import {
  DOC_STATUSES,
  STATUS_BY_KIND,
  allowedTransitions,
  canConvertToInvoice,
  canReceivePayment,
  canTransition,
  docStatusLabel,
  isDocStatus,
  isDocumentEditable,
  isStatusForKind,
} from "./transitions";
import { buildFinanceView, emptyFinanceView, filterByPeriod, type FinanceDocument } from "./finance-view";
import {
  DocumentCreateInputSchema,
  PaymentCreateInputSchema,
  ConvertInputSchema,
  isPaymentMethod,
  paymentMethodLabel,
} from "./erp-input";

const line = (over: Partial<MoneyLine> = {}): MoneyLine => ({
  description: over.description ?? "Prestation",
  quantityHundredths: over.quantityHundredths ?? 100,
  unitPriceCents: over.unitPriceCents ?? 1000,
  taxBps: over.taxBps ?? 2000,
});

// --------------------------------------------------------------------------- money

describe("money — arithmétique en entiers", () => {
  it("le cas de la spec : quantité 1,50 × 1 200 centimes = 1 800 centimes", () => {
    expect(computeLineTotalCents(150, 1_200)).toBe(1_800);
  });

  it("l'arrondi est à la demi-supériorité, pas au pair le plus proche", () => {
    // 150 centièmes × 1 centime = 1,5 centime → 2, jamais 1 (arrondi bancaire) ni 1,5.
    expect(computeLineTotalCents(150, 1)).toBe(2);
    expect(computeLineTotalCents(105, 1)).toBe(1);
    expect(computeLineTotalCents(50, 1)).toBe(1); // 0,5 → 1
    expect(halfUpDiv(5, 10)).toBe(1);
    expect(halfUpDiv(4, 10)).toBe(0);
    expect(halfUpDiv(15, 10)).toBe(2);
  });

  it("5,5 % de 1 800 centimes = 99 centimes exactement, sans flottant", () => {
    expect(computeLineTaxCents(1_800, 550)).toBe(99);
    expect(computeLineTaxCents(1, 550)).toBe(0);
    expect(computeLineTaxCents(1_800, 0)).toBe(0);
  });

  it("les totaux d'un document sont la somme des lignes, TTC = HT + TVA", () => {
    const result = computeDocumentTotals([
      line({ quantityHundredths: 150, unitPriceCents: 1_200, taxBps: 550 }),
      line({ quantityHundredths: 100, unitPriceCents: 50_000, taxBps: 2000 }),
    ]);
    if (!result.ok) throw new Error(`Calcul refusé : ${result.message}`);
    // 1 800 + 50 000 = 51 800 HT ; TVA = 99 + 10 000 = 10 099 ; TTC = 61 899.
    expect(result.totals).toEqual({ subtotalCents: 51_800, taxCents: 10_099, totalCents: 61_899 });
    expect(result.totals.totalCents).toBe(result.totals.subtotalCents + result.totals.taxCents);
    expect(result.lines).toHaveLength(2);
  });

  it("un document sans ligne rend des zéros — l'état brouillon, pas une erreur", () => {
    const result = computeDocumentTotals([]);
    if (!result.ok) throw new Error("Un brouillon vide doit se calculer.");
    expect(result.totals).toEqual({ subtotalCents: 0, taxCents: 0, totalCents: 0 });
  });

  it("chaque refus est typé et lisible, jamais un total faux", () => {
    expect(computeDocumentTotals([line({ quantityHundredths: 0 })])).toMatchObject({
      ok: false,
      reason: "quantite_invalide",
    });
    expect(computeDocumentTotals([line({ quantityHundredths: 1.5 })])).toMatchObject({
      reason: "quantite_invalide",
    });
    expect(computeDocumentTotals([line({ unitPriceCents: -1 })])).toMatchObject({
      reason: "prix_invalide",
    });
    expect(computeDocumentTotals([line({ taxBps: -1 })])).toMatchObject({ reason: "prix_invalide" });
    // 100 000 d'unités à 100 000,00 € l'unité : le total de ligne sort de la borne.
    expect(
      computeDocumentTotals([line({ quantityHundredths: 10_000_000, unitPriceCents: MAX_UNIT_PRICE_CENTS })]),
    ).toMatchObject({ reason: "ligne_hors_borne" });

    const tooMany = Array.from({ length: MAX_DOCUMENT_LINES + 1 }, () => line());
    expect(computeDocumentTotals(tooMany)).toMatchObject({ reason: "lignes_trop_nombreuses" });

    // Deux lignes licites chacune, mais dont la somme dépasse la borne du document.
    const big = [
      line({ quantityHundredths: 10_000_000, unitPriceCents: 10_000, taxBps: 0 }),
      line({ quantityHundredths: 10_000_000, unitPriceCents: 10_000, taxBps: 0 }),
    ];
    expect(computeDocumentTotals(big)).toMatchObject({ reason: "total_hors_borne" });
  });

  it("aucun total intermédiaire ne dépasse un entier sûr", () => {
    const worst = computeLineTotalCents(10_000_000, MAX_UNIT_PRICE_CENTS);
    expect(worst).toBeNull(); // hors borne : la fonction refuse au lieu de déborder
    expect(Number.isSafeInteger(MAX_TOTAL_CENTS * 2)).toBe(true);
  });

  it("quantités : formatage et saisie libre, dans les deux sens", () => {
    expect(formatQuantityHundredths(150)).toBe("1,5");
    expect(formatQuantityHundredths(100)).toBe("1");
    expect(formatQuantityHundredths(175)).toBe("1,75");
    expect(formatQuantityHundredths(1_000)).toBe("10");

    expect(parseQuantityToHundredths("1,5")).toBe(150);
    expect(parseQuantityToHundredths("1 000")).toBe(100_000);
    expect(parseQuantityToHundredths("2")).toBe(200);
    expect(parseQuantityToHundredths("1,555")).toBeNull();
    expect(parseQuantityToHundredths("0")).toBeNull();
    expect(parseQuantityToHundredths("-1")).toBeNull();
    expect(parseQuantityToHundredths("abc")).toBeNull();
    expect(parseQuantityToHundredths("")).toBeNull();
  });
});

// --------------------------------------------------------------------------- tax

describe("tax — liste fermée des taux", () => {
  it("la liste autorisée est exactement celle du CHECK de la base", () => {
    // Copie ASSUMÉE de `erp_document_lines_tax_chk` (migration 0018) ; la comparaison avec la
    // base réelle se fait en preuve live (`verify-erp-live.ts`, T-F), pas seulement ici.
    expect([...TAX_RATES_BPS].sort((a, b) => a - b)).toEqual([0, 550, 1000, 2000]);
  });

  it("un taux inventé n'est pas un taux", () => {
    expect(isTaxRateBps(700)).toBe(false);
    expect(isTaxRateBps(5.5)).toBe(false);
    expect(isTaxRateBps("550")).toBe(false);
    for (const bps of TAX_RATES_BPS) expect(isTaxRateBps(bps)).toBe(true);
  });

  it("les libellés sont français et les options couvrent la liste", () => {
    expect(taxRateLabel(550)).toBe("5,5 %");
    expect(taxRateLabel(2000)).toBe("20 %");
    expect(taxRateLabel(700)).toBe("700 bp"); // on ne masque pas une valeur hors liste
    expect(taxRateOptions()).toHaveLength(TAX_RATES_BPS.length);
  });
});

// --------------------------------------------------------------------------- numbering

describe("numbering — masque et séquence", () => {
  it("DE pour les devis, FA pour les factures, à quatre chiffres minimum", () => {
    expect(formatDocumentNumber("quote", 2026, 1)).toBe("DE-2026-0001");
    expect(formatDocumentNumber("invoice", 2026, 42)).toBe("FA-2026-0042");
    expect(formatDocumentNumber("invoice", 2026, 10_000)).toBe("FA-2026-10000");
  });

  it("relit ce qu'il formate, dans les deux sens", () => {
    for (const kind of DOC_KINDS) {
      const number = formatDocumentNumber(kind, 2026, 7);
      expect(number).not.toBeNull();
      expect(parseDocumentNumber(number!)).toEqual({ kind, year: 2026, value: 7 });
    }
    expect(parseDocumentNumber("XX-2026-0001")).toBeNull();
    expect(parseDocumentNumber("DE-26-0001")).toBeNull();
    expect(parseDocumentNumber("DE-2026-001")).toBeNull();
  });

  it("refuse ce que la base refuserait", () => {
    expect(formatDocumentNumber("quote", 2026, 0)).toBeNull();
    expect(formatDocumentNumber("quote", 2026, MAX_SEQUENCE_VALUE + 1)).toBeNull();
    expect(formatDocumentNumber("quote", 1999, 1)).toBeNull();
    expect(formatDocumentNumber("proforma" as never, 2026, 1)).toBeNull();
    expect(isDocKind("proforma")).toBe(false);
    expect(documentYear("2026-12-31")).toBe(2026);
    expect(documentYear("pas-une-date")).toBe(1970);
  });
});

// --------------------------------------------------------------------------- schedule

describe("schedule — règlement et retard DÉRIVÉS", () => {
  const invoice = { kind: "invoice" as const, totalCents: 1_200_000, paidCents: 0, status: "sent", dueOn: "2026-10-01" };

  it("un devis n'est jamais une somme due, une brouillon non plus", () => {
    expect(settlementOf({ ...invoice, kind: "quote" })).toBe("none");
    expect(settlementOf({ ...invoice, status: "draft" })).toBe("none");
    expect(settlementOf({ ...invoice, status: "cancelled" })).toBe("none");
  });

  it("l'état de règlement suit la somme des règlements", () => {
    expect(settlementOf(invoice)).toBe("unpaid");
    expect(settlementOf({ ...invoice, paidCents: 500_000 })).toBe("partial");
    expect(settlementOf({ ...invoice, paidCents: 1_200_000 })).toBe("paid");
    expect(isCollectable("unpaid")).toBe(true);
    expect(isCollectable("partial")).toBe(true);
    expect(isCollectable("paid")).toBe(false);
    expect(isCollectable("none")).toBe(false);
    expect(settlementLabel("unpaid")).toBe("Impayée");
  });

  it("le retard se juge sur le jour passé en paramètre, jamais sur l'horloge", () => {
    expect(isOverdue({ ...invoice, todayIso: "2026-09-15" })).toBe(false);
    expect(isOverdue({ ...invoice, todayIso: "2026-10-01" })).toBe(false); // jour même : pas encore de retard
    expect(isOverdue({ ...invoice, todayIso: "2026-10-02" })).toBe(true);
    expect(daysBetween("2026-10-01", "2026-10-11")).toBe(10);
    // Soldée le 15 : elle n'est plus en retard le 16, sans qu'aucune écriture n'ait décidé.
    expect(isOverdue({ ...invoice, paidCents: 1_200_000, todayIso: "2026-10-16" })).toBe(false);
    expect(isOverdue({ ...invoice, dueOn: null, todayIso: "2026-10-16" })).toBe(false);
  });

  it("un encours n'est jamais négatif", () => {
    expect(outstandingCents(1_000, 400)).toBe(600);
    expect(outstandingCents(1_000, 1_000)).toBe(0);
    expect(outstandingCents(1_000, 5_000)).toBe(0); // un trop-perçu n'est pas un crédit inventé
  });

  it("échéances : additions en UTC, jours réels, bornes respectées", () => {
    expect(computeDueOn("2026-01-31", 30)).toBe("2026-03-02"); // 2026 n'est pas bissextile
    expect(computeDueOn("2026-12-15", 30)).toBe("2027-01-14");
    expect(computeDueOn("2026-02-01", 0)).toBe("2026-02-01");
    expect(computeDueOn("2026-02-30", 30)).toBeNull();
    expect(computeDueOn("2026-01-01", MAX_PAYMENT_TERM_DAYS + 1)).toBeNull();
    expect(addDaysIso("2028-02-28", 1)).toBe("2028-02-29");
    expect(DEFAULT_PAYMENT_TERM_DAYS).toBe(30);
    expect(todayIsoUtc(new Date(Date.UTC(2026, 9, 27, 23, 59)))).toBe("2026-10-27");
  });

  it("retard en jours : 0 à jour, positif ensuite", () => {
    const input = { ...invoice, todayIso: "2026-10-31" };
    expect(daysBetween("2026-10-01", input.todayIso)).toBe(30);
    expect(isOverdue(input)).toBe(true);
  });
});

// --------------------------------------------------------------------------- transitions

describe("transitions — cycle commercial", () => {
  it("la matrice par type est exactement celle du CHECK de la base", () => {
    // Copie assumée de `erp_documents_kind_status_chk` ; la base réelle est comparée en preuve
    // live (T-F). Un écart entre les deux rendrait l'écriture impossible, ou une porte ouverte.
    expect([...STATUS_BY_KIND.quote].sort()).toEqual([...DOC_STATUSES].sort());
    expect([...STATUS_BY_KIND.invoice].sort()).toEqual(["cancelled", "draft", "sent"]);
    expect(isStatusForKind("invoice", "accepted")).toBe(false);
    expect(isStatusForKind("quote", "accepted")).toBe(true);
    expect(isDocStatus("sent")).toBe(true);
    expect(isDocStatus("payée")).toBe(false);
    expect(docStatusLabel("draft")).toBe("Brouillon");
  });

  it("devis : draft → sent → accepté/refusé, et annulation possible avant la fin", () => {
    expect(canTransition({ kind: "quote", from: "draft", to: "sent", lineCount: 1 }).ok).toBe(true);
    expect(canTransition({ kind: "quote", from: "sent", to: "accepted" }).ok).toBe(true);
    expect(canTransition({ kind: "quote", from: "sent", to: "refused" }).ok).toBe(true);
    expect(canTransition({ kind: "quote", from: "sent", to: "cancelled" }).ok).toBe(true);
    expect(canTransition({ kind: "quote", from: "draft", to: "cancelled" }).ok).toBe(true);
  });

  it("un document vide ne s'envoie pas", () => {
    const check = canTransition({ kind: "quote", from: "draft", to: "sent", lineCount: 0 });
    expect(check.ok).toBe(false);
    expect(check.ok === false && check.reason).toContain("sans ligne");
  });

  it("aucun retour en arrière, et rien après `refused` ou `cancelled`", () => {
    expect(canTransition({ kind: "quote", from: "sent", to: "draft" }).ok).toBe(false);
    expect(canTransition({ kind: "quote", from: "refused", to: "sent" }).ok).toBe(false);
    expect(canTransition({ kind: "quote", from: "cancelled", to: "draft" }).ok).toBe(false);
    expect(allowedTransitions("quote", "refused")).toEqual([]);
    expect(allowedTransitions("quote", "accepted")).toEqual([]);
  });

  it("un statut terminal est dit COMME terminal", () => {
    const check = canTransition({ kind: "quote", from: "accepted", to: "sent" });
    expect(check.ok).toBe(false);
    expect(check.ok === false && check.reason).toContain("terminal");
  });

  it("une facture n'est pas un devis : elle s'émet et s'annule, elle ne s'accepte pas", () => {
    expect(canTransition({ kind: "invoice", from: "draft", to: "sent", lineCount: 2 }).ok).toBe(true);
    expect(canTransition({ kind: "invoice", from: "sent", to: "accepted" }).ok).toBe(false);
    expect(canTransition({ kind: "invoice", from: "sent", to: "cancelled" }).ok).toBe(true);
    expect(canTransition({ kind: "invoice", from: "draft", to: "draft" }).ok).toBe(false);
  });

  it("un statut inconnu du système est refusé, pas traité comme vide", () => {
    expect(canTransition({ kind: "quote", from: "expiré", to: "sent" }).ok).toBe(false);
  });

  it("modificabilité, conversion et encaissement", () => {
    expect(isDocumentEditable("draft")).toBe(true);
    expect(isDocumentEditable("sent")).toBe(false);

    expect(canConvertToInvoice({ kind: "quote", status: "accepted", alreadyConverted: false }).ok).toBe(true);
    expect(canConvertToInvoice({ kind: "quote", status: "sent", alreadyConverted: false }).ok).toBe(false);
    expect(canConvertToInvoice({ kind: "quote", status: "accepted", alreadyConverted: true }).ok).toBe(false);
    expect(canConvertToInvoice({ kind: "invoice", status: "sent", alreadyConverted: false }).ok).toBe(false);

    expect(canReceivePayment({ kind: "invoice", status: "sent" }).ok).toBe(true);
    expect(canReceivePayment({ kind: "invoice", status: "draft" }).ok).toBe(false);
    expect(canReceivePayment({ kind: "quote", status: "accepted" }).ok).toBe(false);
  });
});

// --------------------------------------------------------------------------- finance-view

const doc = (over: Partial<FinanceDocument> = {}): FinanceDocument => ({
  kind: over.kind ?? "invoice",
  status: over.status ?? "sent",
  currency: over.currency ?? "EUR",
  issuedOn: over.issuedOn ?? "2026-09-01",
  dueOn: over.dueOn ?? "2026-10-01",
  totalCents: over.totalCents ?? 1_200_000,
  paidCents: over.paidCents ?? 0,
});

describe("finance-view — agrégats groupés par devise", () => {
  it("les montants se groupent par devise et ne se mélangent jamais", () => {
    const view = buildFinanceView([doc(), doc({ currency: "USD", totalCents: 500_000 })], "2026-10-27");
    expect(view.currencies).toHaveLength(2);
    const eur = view.currencies.find((b) => b.currency === "EUR")!;
    const usd = view.currencies.find((b) => b.currency === "USD")!;
    expect(eur.invoicedCents).toBe(1_200_000);
    expect(usd.invoicedCents).toBe(500_000);
    // Aucune clé « tout devises confondues » n'existe dans la vue, et c'est voulu.
    expect(view).not.toHaveProperty("totalCents");
    expect(view.currencies.map((b) => b.currency)).toEqual(["EUR", "USD"]); // ordre déterministe
  });

  it("encaissé, encours et retard se calculent depuis les règlements et le jour dit", () => {
    const view = buildFinanceView(
      [
        doc({ paidCents: 500_000 }),
        doc({ totalCents: 200_000, paidCents: 200_000 }),
        doc({ currency: "USD", dueOn: "2026-12-01", totalCents: 100_000 }),
      ],
      "2026-10-27",
    );
    const eur = view.currencies.find((b) => b.currency === "EUR")!;
    expect(eur.invoicedCents).toBe(1_400_000);
    expect(eur.collectedCents).toBe(700_000);
    expect(eur.outstandingCents).toBe(700_000);
    expect(eur.overdueCents).toBe(700_000);
    expect(eur.overdueCount).toBe(1); // la facture soldée n'est pas en retard
    const usd = view.currencies.find((b) => b.currency === "USD")!;
    expect(usd.overdueCents).toBe(0);
    expect(usd.outstandingCents).toBe(100_000);
  });

  it("un brouillon, une annulée et un devis ne sont pas des créances", () => {
    const view = buildFinanceView(
      [
        doc({ status: "draft" }),
        doc({ status: "cancelled", totalCents: 999 }),
        doc({ kind: "quote", status: "sent", totalCents: 300_000 }),
        doc({ kind: "quote", status: "refused", totalCents: 400_000 }),
      ],
      "2026-10-27",
    );
    const eur = view.currencies.find((b) => b.currency === "EUR")!;
    expect(eur.invoicedCents).toBe(0);
    expect(eur.invoicedCount).toBe(0);
    expect(eur.quotesCents).toBe(300_000);
    expect(eur.quotesCount).toBe(1);
  });

  it("période et vue vide", () => {
    const docs = [doc({ issuedOn: "2026-01-05" }), doc({ issuedOn: "2026-06-05" })];
    expect(filterByPeriod(docs, "2026-02-01", "2026-12-31")).toHaveLength(1);
    expect(filterByPeriod(docs)).toHaveLength(2);
    expect(buildFinanceView([], "2026-10-27")).toEqual(emptyFinanceView("2026-10-27"));
  });
});

// --------------------------------------------------------------------------- erp-input

describe("erp-input — ce qu'un client a le droit de proposer", () => {
  const valid = {
    kind: "quote",
    contactId: "3b8f1c9a-5f2e-4c7a-9a1a-2f3e4d5c6b70",
    lines: [{ description: "Prestation", quantityHundredths: 150, unitPriceCents: 1_200, taxBps: 550 }],
  };

  it("accepte la ligne exacte de la spec", () => {
    const parsed = DocumentCreateInputSchema.parse(valid);
    expect(parsed.kind).toBe("quote");
    expect(parsed.lines?.[0]).toMatchObject({ quantityHundredths: 150, unitPriceCents: 1_200, taxBps: 550 });
  });

  it("supprime ce qui ne se déclare pas : total, numéro, tenant, statut", () => {
    const parsed = DocumentCreateInputSchema.parse({
      ...valid,
      totalCents: 1,
      subtotalCents: 1,
      taxCents: 1,
      number: "DE-2026-0001",
      tenantId: "another-tenant",
      status: "sent",
    });
    expect(parsed).not.toHaveProperty("totalCents");
    expect(parsed).not.toHaveProperty("number");
    expect(parsed).not.toHaveProperty("tenantId");
    expect(parsed).not.toHaveProperty("status");
  });

  it("refuse un flottant à la place d'un entier de centièmes", () => {
    const floatQty = DocumentCreateInputSchema.safeParse({
      ...valid,
      lines: [{ ...valid.lines[0], quantityHundredths: 1.5 }],
    });
    expect(floatQty.success).toBe(false);
    expect(DocumentCreateInputSchema.safeParse({ ...valid, kind: "proforma" }).success).toBe(false);
    expect(DocumentCreateInputSchema.safeParse({ ...valid, contactId: "pas-un-uuid" }).success).toBe(false);
  });

  it("borne le taux de TVA sans juger l'appartenance au pack (celle-ci se fait au dépôt)", () => {
    // Le contrat d'entrée juge la FORME d'un taux (entier de points de base dans 0..10000), jamais
    // l'appartenance au pack fiscal du vendeur : c'est la ROUTE qui refuse un taux hors `ref_tax_rates`
    // (fail-closed au dépôt, décision gouvernée). Un taux en forme mais hors pack (700) passe donc ici.
    expect(
      DocumentCreateInputSchema.safeParse({ ...valid, lines: [{ ...valid.lines[0], taxBps: 700 }] }).success,
    ).toBe(true);
    // Un taux hors borne (négatif, ou > 100 %) est refusé par la forme, sans consultation d'aucun pack.
    expect(
      DocumentCreateInputSchema.safeParse({ ...valid, lines: [{ ...valid.lines[0], taxBps: -1 }] }).success,
    ).toBe(false);
    expect(
      DocumentCreateInputSchema.safeParse({ ...valid, lines: [{ ...valid.lines[0], taxBps: 10001 }] }).success,
    ).toBe(false);
    expect(
      DocumentCreateInputSchema.safeParse({ ...valid, lines: [{ ...valid.lines[0], description: "  " }] }).success,
    ).toBe(false);
  });

  it("refuse plus de lignes que la borne du document", () => {
    const lines = Array.from({ length: MAX_DOCUMENT_LINES + 1 }, () => valid.lines[0]);
    expect(DocumentCreateInputSchema.safeParse({ ...valid, lines }).success).toBe(false);
  });

  it("refuse une date inexistante et un règlement nul", () => {
    expect(DocumentCreateInputSchema.safeParse({ ...valid, issuedOn: "2026-02-30" }).success).toBe(false);
    expect(
      PaymentCreateInputSchema.safeParse({
        documentId: valid.contactId,
        amountCents: 0,
        paidOn: "2026-10-01",
      }).success,
    ).toBe(false);
    expect(ConvertInputSchema.safeParse({ quoteId: "pas-un-uuid" }).success).toBe(false);
  });

  it("les modes de règlement sont une liste fermée, libellée en français", () => {
    expect(isPaymentMethod("cheque")).toBe(true);
    expect(isPaymentMethod("bitcoin")).toBe(false);
    expect(paymentMethodLabel("transfer")).toBe("Virement");
    expect(paymentMethodLabel("bitcoin")).toBe("bitcoin"); // on ne masque pas une valeur inconnue
  });
});
