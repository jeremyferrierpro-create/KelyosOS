/**
 * Feature 016 — règles du pipeline, testées SANS base et SANS réseau.
 *
 * Ce que ces tests figent, et pourquoi chacun compte :
 *   - les transitions d'étape : `won` est terminal, `lost` ne rouvre qu'en négociation,
 *     on n'avance jamais en arrière. C'est la seule autorité sur l'état commercial ;
 *   - l'argent : formatage déterministe (U+202F, virgule) et saisie bornée, jamais de
 *     flottant ;
 *   - le calcul du pipeline : total pondéré, et surtout **pas de mélange de devises**,
 *     qui produirait un total faux sans que personne ne s'en aperçoive.
 */
import { describe, it, expect } from "vitest";
import {
  DEAL_STAGES,
  OPEN_STAGES,
  allowedStagesFrom,
  buildPipelineView,
  canTransition,
  formatAmountCents,
  formatDealAmount,
  formatIsoDateFr,
  isDealStage,
  isIsoDate,
  normalizeLabel,
  parseAmountToCents,
  validateContactName,
  type PipelineDeal,
} from "./pipeline";

const deal = (over: Partial<PipelineDeal>): PipelineDeal => ({
  id: over.id ?? "d1",
  title: over.title ?? "Affaire",
  amountCents: over.amountCents ?? 0,
  currency: over.currency ?? "EUR",
  stage: over.stage ?? "new",
  contactName: over.contactName ?? "Contact",
  expectedCloseDate: over.expectedCloseDate ?? null,
});

describe("canTransition", () => {
  it("même étape : toujours accepté (réenregistrer n'est pas un recul)", () => {
    for (const stage of DEAL_STAGES) expect(canTransition(stage, stage).ok).toBe(true);
  });

  it("won est TERMINAL : aucune sortie, pas même vers lost", () => {
    expect(canTransition("won", "lost").ok).toBe(false);
    expect(canTransition("won", "negotiation").ok).toBe(false);
    expect(allowedStagesFrom("won")).toEqual(["won"]);
  });

  it("lost ne se rouvre QU'EN négociation", () => {
    expect(canTransition("lost", "negotiation").ok).toBe(true);
    expect(canTransition("lost", "qualified").ok).toBe(false);
    expect(canTransition("lost", "won").ok).toBe(false);
    expect(allowedStagesFrom("lost")).toEqual(["negotiation", "lost"]);
  });

  it("les deux issues sont atteignables depuis toute étape ouverte", () => {
    for (const from of OPEN_STAGES) {
      expect(canTransition(from, "won").ok).toBe(true);
      expect(canTransition(from, "lost").ok).toBe(true);
    }
  });

  it("on avance dans les étapes ouvertes, jamais en arrière", () => {
    expect(canTransition("new", "qualified").ok).toBe(true);
    expect(canTransition("new", "negotiation").ok).toBe(true);
    expect(canTransition("qualified", "proposal").ok).toBe(true);
    expect(canTransition("proposal", "qualification" as never).ok).toBe(false);
    expect(canTransition("proposal", "new").ok).toBe(false);
    expect(canTransition("negotiation", "qualified").ok).toBe(false);
  });

  it("un recul refusé porte un motif lisible, pas un code", () => {
    const check = canTransition("proposal", "new");
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.reason).toContain("Recul d'étape refusé");
  });

  it("allowedStagesFrom('new') liste l'avancement ouvert et les issues — ni plus ni moins", () => {
    // Attestation **rejouée le 03/11/2026** à l'ouverture de `specs/044` (C-123) : elle écrivait
    // `toEqual([...DEAL_STAGES])` quand la liste en comptait six. Elle en compte dix, et la règle
    // nouvelle refuse `new → relance_1` (on ne relance pas avant d'avoir proposé). L'assertion est
    // donc resserrée sur les **six** étapes de la feature 016 : depuis une affaire neuve, la veille
    // n'est **pas** atteignable — c'est l'exact contraire d'un affaiblissement.
    expect(allowedStagesFrom("new")).toEqual(["new", "qualified", "proposal", "negotiation", "won", "lost"]);
  });
});

describe("isDealStage / isIsoDate", () => {
  it("reconnaît les étapes connues et rien d'autre", () => {
    expect(isDealStage("won")).toBe(true);
    expect(isDealStage("gagnee")).toBe(false);
    expect(isDealStage(42)).toBe(false);
  });

  it("refuse un jour inexistant que la regex accepterait", () => {
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("2026-13-01")).toBe(false);
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2028-02-29")).toBe(true);
    expect(isIsoDate("2026-2-3")).toBe(false);
  });
});

describe("argent — entiers de centimes", () => {
  it("formate en français, déterministe (espace fine insécable)", () => {
    expect(formatAmountCents(0)).toBe("0,00");
    expect(formatAmountCents(5)).toBe("0,05");
    expect(formatAmountCents(123456)).toBe("1\u202f234,56");
    expect(formatAmountCents(100000000)).toBe("1\u202f000\u202f000,00");
    expect(formatAmountCents(-5)).toBe("-0,05");
  });

  it("formate avec la devise", () => {
    expect(formatDealAmount(1250000, "EUR")).toBe("12\u202f500,00 EUR");
  });

  it("accepte les saisies humaines et rejette le reste", () => {
    expect(parseAmountToCents("12 500,00")).toBe(1250000);
    expect(parseAmountToCents("12500.5")).toBe(1250050);
    expect(parseAmountToCents("12 500,5 €")).toBe(1250050);
    expect(parseAmountToCents("0")).toBe(0);
    expect(parseAmountToCents("")).toBeNull();
    expect(parseAmountToCents("abc")).toBeNull();
    expect(parseAmountToCents("12,345")).toBeNull();
    // Au-delà de la borne : refusé, pas tronqué en silence.
    expect(parseAmountToCents("10 000 000,01")).toBeNull();
  });

  it("formatIsoDateFr lit une date réelle et laisse passer le reste tel quel", () => {
    expect(formatIsoDateFr("2026-11-30")).toBe("30 novembre 2026");
    expect(formatIsoDateFr("2026-01-01")).toBe("1 janvier 2026");
    expect(formatIsoDateFr("pas-une-date")).toBe("pas-une-date");
    expect(formatIsoDateFr(null)).toBe("—");
  });
});

describe("buildPipelineView", () => {
  const deals: PipelineDeal[] = [
    deal({ id: "a", amountCents: 100000, stage: "new" }),
    deal({ id: "b", amountCents: 50000, stage: "qualified" }),
    deal({ id: "c", amountCents: 20000, stage: "won" }),
    deal({ id: "d", amountCents: 999, stage: "proposal", currency: "USD" }),
  ];

  it("regroupe par étape et calcule le pondéré", () => {
    const view = buildPipelineView(deals);
    const byStage = Object.fromEntries(view.columns.map((c) => [c.stage, c]));
    expect(byStage.new.deals).toHaveLength(1);
    expect(byStage.new.weightedCents).toBe(10000); // 10 %
    expect(byStage.qualified.weightedCents).toBe(12500); // 25 %
    expect(view.openCount).toBe(3);
    expect(view.weightedTotalCents).toBe(22500);
  });

  it("ne mélange JAMAIS deux devises dans un total", () => {
    const view = buildPipelineView(deals);
    // EUR est majoritaire (3 affaires) : les totaux ne comptent que l'EUR.
    expect(view.currency).toBe("EUR");
    expect(view.openTotalCents).toBe(150000);
    expect(view.wonTotalCents).toBe(20000);
    expect(view.lostCount).toBe(0);
    // L'affaire USD reste visible dans sa colonne, simplement hors total.
    const proposal = view.columns.find((c) => c.stage === "proposal");
    expect(proposal?.deals).toHaveLength(1);
    expect(proposal?.totalCents).toBe(0);
  });

  it("résume l'état ouvert dans une phrase lisible", () => {
    expect(buildPipelineView(deals).headline).toBe("3 affaires ouvertes · 1\u202f500,00 EUR");
  });

  it("pipeline vide : aucune colonne remplie, titre honnête", () => {
    const view = buildPipelineView([]);
    expect(view.openCount).toBe(0);
    expect(view.openTotalCents).toBe(0);
    expect(view.currency).toBe("EUR");
    expect(view.headline).toBe("Pipeline vide");
  });

  it("une étape inconnue (impossible en base) est montrée comme « Nouveau », pas cachée", () => {
    const view = buildPipelineView([deal({ id: "x", stage: "etape-fantome" })]);
    expect(view.columns[0].deals).toHaveLength(1);
    expect(view.openCount).toBe(1);
  });
});

describe("validateContactName", () => {
  const existing = [{ id: "1", name: "Société Générale" }];

  it("normalise les espaces et compare sans accent ni casse", () => {
    expect(normalizeLabel("Société  Générale")).toBe("societe generale");
    const check = validateContactName("  societe generale ", existing);
    expect(check.ok).toBe(false);
  });

  it("ignore le contact en cours d'édition", () => {
    expect(validateContactName("Société Générale", existing, "1").ok).toBe(true);
  });

  it("refuse un nom vide ou trop long", () => {
    expect(validateContactName("   ", existing).ok).toBe(false);
    expect(validateContactName("a".repeat(151), existing).ok).toBe(false);
  });
});
