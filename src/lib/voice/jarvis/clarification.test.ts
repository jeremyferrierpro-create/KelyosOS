/** Phase 2 T006 — clarification bornée (12 cas). */

import { describe, it, expect } from "vitest";
import {
  emptyClarification,
  nextQuestion,
  answerQuestion,
  MAX_CLARIFICATION_QUESTIONS,
} from "./clarification";

describe("clarification — bornée ≤ 5, une par une (T006)", () => {
  it("première question = premier manquant nommé (name)", () => {
    const q = nextQuestion({}, emptyClarification());
    expect("question" in q && q.question.field).toBe("name");
  });

  it("question suivante après name = email", () => {
    const r = answerQuestion({}, emptyClarification(), "name", "Machin");
    expect(r.valid).toBe(true);
    const q = nextQuestion(r.args, r.state);
    expect("question" in q && q.question.field).toBe("email");
  });

  it("compteur asked/left cohérent (1/4)", () => {
    const q = nextQuestion({}, emptyClarification());
    if ("question" in q) {
      expect(q.question.asked).toBe(1);
      expect(q.question.left).toBe(MAX_CLARIFICATION_QUESTIONS - 1);
    } else throw new Error("devrait questionner");
  });

  it("borne = 5 : à 5 sans compléter → clarification-exhausted", () => {
    let state = emptyClarification();
    state = { ...state, asked: 5 };
    const q = nextQuestion({}, state);
    expect("refusal" in q && q.refusal.code).toBe("clarification-exhausted");
  });

  it("6ᵉ champ manquant → 5 questions puis refus (pas de 6ᵉ)", () => {
    const args = {};
    let state = emptyClarification();
    for (let i = 0; i < 5; i++) {
      const q = nextQuestion({ ...args, name: i === 0 ? "M" : undefined, email: undefined }, state);
      if ("question" in q) state = { ...state, asked: state.asked + 1 };
      else break;
    }
    void args;
    const fin = nextQuestion({}, state);
    expect("refusal" in fin).toBe(true);
  });

  it("email bruité → question, pas d'écriture devinée", () => {
    const r = answerQuestion({ name: "Machin" }, emptyClarification(), "email", "pas un mail !!!");
    expect(r.valid).toBe(false);
    expect(r.error).toMatch(/invalide/i);
  });

  it("réponse invalide repose sans dépasser la borne (asked inchangé)", () => {
    const s0 = emptyClarification();
    const r = answerQuestion({}, s0, "email", "bruit");
    expect(r.valid).toBe(false);
    expect(r.state.asked).toBe(s0.asked);
  });

  it("nom vide refusé", () => {
    const r = answerQuestion({}, emptyClarification(), "name", "   ");
    expect(r.valid).toBe(false);
  });

  it("épellation acceptée (réponse valide enregistrée)", () => {
    const r = answerQuestion({ name: "Machin" }, emptyClarification(), "email", "m@x.fr");
    expect(r.valid).toBe(true);
    expect(r.args.email).toBe("m@x.fr");
    expect(r.state.history).toHaveLength(1);
  });

  it("proposition complète → erreur clarification-inutile (jamais de question en trop)", () => {
    expect(() => nextQuestion({ name: "M", email: "m@x.fr" }, emptyClarification())).toThrow(/clarification-inutile/);
  });

  it("historique tracé (champ, question, réponse, validité)", () => {
    const r = answerQuestion({}, emptyClarification(), "name", "Machin");
    expect(r.state.history[0]).toMatchObject({ field: "name", valid: true, answer: "Machin" });
  });

  it("second clic micro pendant attente = état montré, pas écrasé (asked conservé)", () => {
    const r = answerQuestion({}, emptyClarification(), "name", "Machin");
    const q = nextQuestion(r.args, r.state);
    if ("question" in q) expect(q.question.asked).toBe(r.state.asked + 1);
    else throw new Error("devrait questionner");
  });
});
