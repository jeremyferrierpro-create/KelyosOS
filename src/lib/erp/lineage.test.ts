/**
 * Feature 023 (P058) — FR-008 : la lignée devis ↔ facture ne s'invente pas.
 *
 * Le rapprochement se fait sur `sourceQuoteId`, et seulement sur ce que la liste LUE
 * contient. Une pièce absente rend `null` / `[]` : l'écran dira « hors de la liste
 * chargée » au lieu d'afficher un numéro fabriqué.
 */
import { describe, expect, it } from "vitest";
import { lineageOf, type LineageDocument } from "./lineage";

const quote: LineageDocument = { id: "q1", kind: "quote", number: "DE-2026-0001", sourceQuoteId: null };
const invoice: LineageDocument = {
  id: "f1",
  kind: "invoice",
  number: "FA-2026-0001",
  sourceQuoteId: "q1",
};
const other: LineageDocument = { id: "f2", kind: "invoice", number: "FA-2026-0002", sourceQuoteId: null };

describe("lignée d'une facture", () => {
  it("trouve le devis d'origine quand il est dans la liste lue", () => {
    const l = lineageOf([invoice, quote, other], invoice);
    expect(l.quote?.number).toBe("DE-2026-0001");
    expect(l.invoices).toEqual([]);
  });

  it("ne fabrique pas un devis absent de la liste", () => {
    const l = lineageOf([invoice, other], invoice);
    expect(l.quote).toBeNull();
  });
});

describe("lignée d'un devis", () => {
  it("liste les factures issues, et seulement celles qui le désignent", () => {
    const l = lineageOf([invoice, other, quote], quote);
    expect(l.invoices.map((d) => d.number)).toEqual(["FA-2026-0001"]);
    expect(l.quote).toBeNull();
  });

  it("une pièce ne se déclare pas sa propre origine", () => {
    const self: LineageDocument = { id: "x", kind: "invoice", number: "FA-X", sourceQuoteId: "x" };
    expect(lineageOf([self], self)).toEqual({ quote: null, invoices: [] });
  });

  it("une facture dont le devis n'est pas dans la liste ne fabrique rien, mais reste listable ailleurs", () => {
    const l = lineageOf([invoice], { ...invoice, id: "f3", number: "FA-2026-0003", sourceQuoteId: "absent" });
    expect(l.quote).toBeNull();
    expect(l.invoices).toEqual([]);
  });
});
