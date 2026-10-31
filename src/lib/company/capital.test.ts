/**
 * Feature 027 — preuves de la saisie du capital (euros ↔ centimes).
 *
 * Le seul défaut que ce fichier empêche est silencieux : un capital arrondi à un centime près par
 * une opération flottante s'ENREGISTRE et sort sur la mention légale, sans qu'aucun contrôle ne
 * rouge. On teste donc l'exactitude, la refusabilité, et le round-trip.
 */
import { describe, expect, it } from "vitest";
import { MAX_CAPITAL_CENTS } from "./company-input";
import { centsToEuroInput, parseEuroAmount } from "./capital";

const cents = (raw: string): number | null => {
  const parsed = parseEuroAmount(raw);
  if (!parsed.ok) throw new Error(`refusé : ${parsed.error}`);
  return parsed.cents;
};

describe("exactitude — l'écriture d'un humain devient le centime exact", () => {
  it("les quatre écritures d'un même montant donnent le même nombre de centimes", () => {
    for (const raw of ["1000,50", "1 000,50", "1000.50", "1000,5"]) {
      expect(cents(raw), raw).toBe(100050);
    }
  });

  it("l'espace insécable et l'espace fin d'un collage Word sont retirés", () => {
    expect(cents("1\u00A0000,50")).toBe(100050);
    expect(cents("1\u202F000,50")).toBe(100050);
  });

  it("zéro décimale et zéro tout court ne sont pas la même chose", () => {
    expect(cents("0")).toBe(0); // un capital de 0 € est une valeur, pas une absence
    expect(cents("0,00")).toBe(0);
    expect(cents("")).toBeNull(); // effacement
    expect(cents("   ")).toBeNull();
  });

  // Le piège que ce module existe pour refermer, MESURÉ sur ce runtime : la voie la plus courte
  // (`Number(x) * 100` puis troncature) rend 819 centimes pour « 8,20 € ».
  it("la voie flottante rate des centimes que la voie chaînes rend exacts", () => {
    const naive = (raw: string): number => Math.floor(Number(raw.replace(",", ".")) * 100);
    expect(naive("8,20")).toBe(819); // un centime perdu sur une mention légale
    expect(0.07 * 100).not.toBe(7);
    expect(cents("8,20")).toBe(820);
    expect(cents("0,07")).toBe(7);
    expect(cents("1,05")).toBe(105);
  });

  it("un montant hors borne est refusé pour la borne, pas tronqué", () => {
    const parsed = parseEuroAmount("99999999999"); // 1e11 € = 1e13 centimes, exact mais hors borne
    expect(Number.isSafeInteger(9999999999900)).toBe(true);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toMatch(/borne autorisée/);
  });

  it("un montant qui cesserait d'être exact en centimes est refusé AVANT d'être comparé à la borne", () => {
    expect(Number.isSafeInteger(999999999999999 * 100)).toBe(false);
    const parsed = parseEuroAmount("999999999999999");
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toMatch(/trop grand pour être exact/);
  });
});

describe("refus nommé — jamais un arrondi silencieux", () => {
  const REFUSED = ["12,345", "1.2.3", "0,0,0", "abc", "12€", "-100", "1 000,505", "1e3", ",50", "."];

  for (const raw of REFUSED) {
    it(`« ${raw} » est refusé, pas arrondi`, () => {
      const parsed = parseEuroAmount(raw);
      expect(parsed.ok, raw).toBe(false);
      if (parsed.ok === false) expect(parsed.error.length).toBeGreaterThan(0);
    });
  }

  it("la borne haute est celle du contrat d'entrée, et elle n'est pas redéclarée ici", () => {
    const maxEuros = String(MAX_CAPITAL_CENTS / 100);
    expect(cents(maxEuros)).toBe(MAX_CAPITAL_CENTS);
    const above = parseEuroAmount(`${maxEuros},01`);
    expect(above.ok).toBe(false);
    if (!above.ok) expect(above.error).toMatch(/borne autorisée/);
  });
});

describe("round-trip — ce que l'écran affiche se relit à l'identique", () => {
  for (const value of [0, 1, 5, 99, 100, 105, 820, 100050, 123456789, MAX_CAPITAL_CENTS]) {
    it(`centime ${value} revient à ${value}`, () => {
      const displayed = centsToEuroInput(value);
      expect(cents(displayed)).toBe(value);
      expect(displayed).toMatch(/^[0-9]+,[0-9]{2}$/);
    });
  }

  it("null s'affiche vide, et vide se relit null", () => {
    expect(centsToEuroInput(null)).toBe("");
    expect(cents("")).toBeNull();
  });

  it("un centime négatif affiché reste refusé à la relecture (la base le refuserait aussi)", () => {
    expect(centsToEuroInput(-100)).toBe("-1,00");
    expect(parseEuroAmount("-1,00").ok).toBe(false);
  });
});
