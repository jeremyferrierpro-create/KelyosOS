/**
 * Feature 044 (C-123 / P068) T011–T013 — le pipeline **à dix étapes**.
 *
 * CE FICHIER NE TOUCHE PAS `pipeline.test.ts` (feature 016) : les six étapes et leurs
 * transitions sont un **acquis**, et la manière dont on prouve qu'un acquis n'a pas été
 * mangé est de le **rejouer**, pas de le réécrire. La dernière `it` de ce fichier est donc
 * une non-régression explicite.
 *
 * La borne est **duo** (décision D-7 de la spec) : dix valeurs ici **et** le
 * `crm_deals_stage_chk` de `drizzle/0032`. Un `CHECK` ne voit pas ce que le code refuse,
 * et le code ne voit pas ce que la base accepte — les deux moitiés sont nécessaires.
 */
import { describe, expect, it } from "vitest";
import {
  DEAL_STAGES,
  DEAL_STAGE_LABELS,
  DEAL_STAGE_PROBABILITY,
  OPEN_STAGES,
  allowedStagesFrom,
  canTransition,
  isDealStage,
  isRelanceStage,
  nextRelanceStage,
  relanceRank,
  type DealStage,
} from "./pipeline";

describe("DEAL_STAGES — liste bornée à dix", () => {
  it("nomme EXACTEMENT les dix étapes, dans l'ordre de lecture du pipeline", () => {
    expect([...DEAL_STAGES]).toEqual([
      "new",
      "qualified",
      "proposal",
      "negotiation",
      "relance_1",
      "relance_2",
      "relance_3",
      "won",
      "lost",
      "dead",
    ]);
  });

  it("donne à chaque étape un libellé français et une probabilité bornée", () => {
    for (const stage of DEAL_STAGES) {
      const label = DEAL_STAGE_LABELS[stage];
      expect(typeof label).toBe("string");
      expect(label.length).toBeGreaterThan(0);
      const p = DEAL_STAGE_PROBABILITY[stage];
      expect(Number.isInteger(p)).toBe(true);
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(100);
    }
    // Une veille sans réponse ne pèse pas plus qu'une affaire perdue dans un total pondéré.
    expect(DEAL_STAGE_PROBABILITY.dead).toBe(0);
    // Et les trois paliers de veille se suivent décroissants : relancer n'augmente pas une chance.
    expect(DEAL_STAGE_PROBABILITY.relance_1).toBeGreaterThan(DEAL_STAGE_PROBABILITY.relance_2);
    expect(DEAL_STAGE_PROBABILITY.relance_2).toBeGreaterThan(DEAL_STAGE_PROBABILITY.relance_3);
  });

  it("compte sept étapes ouvertes et trois issues", () => {
    expect([...OPEN_STAGES]).toEqual([
      "new",
      "qualified",
      "proposal",
      "negotiation",
      "relance_1",
      "relance_2",
      "relance_3",
    ]);
    const sorties = DEAL_STAGES.filter((s) => !OPEN_STAGES.includes(s as (typeof OPEN_STAGES)[number]));
    expect(sorties).toEqual(["won", "lost", "dead"]);
  });
});

describe("veilles — rangs et suite", () => {
  it("reconnaît les trois paliers de veille et les ordonne", () => {
    expect(isRelanceStage("relance_1")).toBe(true);
    expect(isRelanceStage("relance_3")).toBe(true);
    expect(isRelanceStage("proposal")).toBe(false);
    expect(isRelanceStage("won")).toBe(false);
    expect(isRelanceStage("pas_une_étape")).toBe(false);

    expect(relanceRank("relance_1")).toBe(1);
    expect(relanceRank("relance_3")).toBe(3);
    expect(relanceRank("new")).toBeNull();
  });

  it("donne le palier suivant, et `null` là où la veille est close", () => {
    expect(nextRelanceStage("relance_1")).toBe("relance_2");
    expect(nextRelanceStage("relance_2")).toBe("relance_3");
    expect(nextRelanceStage("relance_3")).toBeNull();
    expect(nextRelanceStage("proposal")).toBe("relance_1");
    expect(nextRelanceStage("negotiation")).toBe("relance_1");
    expect(nextRelanceStage("won")).toBeNull();
    expect(nextRelanceStage("dead")).toBeNull();
  });
});

describe("canTransition — la veille est ordonnée", () => {
  it("entre en veille depuis une proposition ou une négociation", () => {
    expect(canTransition("proposal", "relance_1").ok).toBe(true);
    expect(canTransition("negotiation", "relance_1").ok).toBe(true);
    expect(canTransition("qualified", "relance_1").ok).toBe(false);
  });

  it("avance d'un seul palier : sauter `relance_2` est refusé en nommant", () => {
    expect(canTransition("relance_1", "relance_2").ok).toBe(true);
    expect(canTransition("relance_2", "relance_3").ok).toBe(true);

    const saut = canTransition("relance_1", "relance_3");
    expect(saut.ok).toBe(false);
    if (!saut.ok) expect(saut.reason).toContain("relance_2");

    expect(canTransition("relance_2", "relance_1").ok).toBe(false);
    expect(canTransition("relance_3", "relance_2").ok).toBe(false);
  });

  it("sort de veille par une issue, et `dead` ne se mérite qu'au troisième palier", () => {
    for (const stage of ["relance_1", "relance_2", "relance_3"] as DealStage[]) {
      expect(canTransition(stage, "won").ok).toBe(true);
      expect(canTransition(stage, "lost").ok).toBe(true);
    }
    expect(canTransition("relance_3", "dead").ok).toBe(true);
    expect(canTransition("relance_1", "dead").ok).toBe(false);
    expect(canTransition("proposal", "dead").ok).toBe(false);

    const terminal = canTransition("dead", "negotiation");
    expect(terminal.ok).toBe(false);
    if (!terminal.ok) expect(terminal.reason.length).toBeGreaterThan(0);
    expect(allowedStagesFrom("dead")).toEqual(["dead"]);
    expect(allowedStagesFrom("relance_3")).toContain("won");
  });

  it("refuse une étape inconnue plutôt que de la laisser passer", () => {
    expect(isDealStage("relance_1")).toBe(true);
    expect(isDealStage("relance_4")).toBe(false);
  });
});

describe("non-régression — les six étapes acquises de la feature 016", () => {
  it("gardent leurs règles, assertion par assertion", () => {
    for (const stage of ["new", "qualified", "proposal", "negotiation", "won", "lost"] as DealStage[]) {
      expect(canTransition(stage, stage).ok).toBe(true);
    }
    expect(canTransition("won", "lost").ok).toBe(false);
    expect(canTransition("won", "negotiation").ok).toBe(false);
    expect(canTransition("lost", "negotiation").ok).toBe(true);
    expect(canTransition("lost", "qualified").ok).toBe(false);
    expect(canTransition("lost", "won").ok).toBe(false);
    for (const from of ["new", "qualified", "proposal", "negotiation"] as DealStage[]) {
      expect(canTransition(from, "won").ok).toBe(true);
      expect(canTransition(from, "lost").ok).toBe(true);
    }
    expect(canTransition("proposal", "qualified").ok).toBe(false);
    expect(canTransition("negotiation", "proposal").ok).toBe(false);
  });
});
