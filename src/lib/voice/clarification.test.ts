/**
 * Spec 060 / T023 — tests de la clarification bornée ≤ 5 questions.
 *
 * Prouvé ici (module PUR) :
 *   - une question à la fois, le champ attendu est NOMMÉ dans la question ;
 *   - la borne porte sur les questions POSÉES : une réponse invalide repose
 *     la question sans consommer une question de plus ;
 *   - 6ᵉ étape → `exhausted` avec motif — abandon propre, jamais de boucle ;
 *   - `unknown-param` (erreur du modèle) → `reject`, jamais clarifiable ;
 *   - une autre intention repart à zéro ; une intention soldée perd son état ;
 *   - état éphémère : rien n'est persisté, `next` est la seule sortie d'état.
 */
import { describe, it, expect } from "vitest";
import {
  CLARIFICATION_MAX_QUESTIONS,
  clarificationQuestion,
  clarificationSettled,
  nextClarificationStep,
  type ClarificationState,
} from "./clarification";
import { voiceTool, type VoiceParamFailure } from "./catalog-voice";

const remember = voiceTool("memory.remember")!;
const missingValue: VoiceParamFailure = { code: "missing", field: "value", reason: "paramètre requis manquant: value" };
const missingKey: VoiceParamFailure = { code: "missing", field: "key", reason: "paramètre requis manquant: key" };
const tooLong: VoiceParamFailure = { code: "too-long", field: "value", reason: "paramètre trop long: value" };
const unknownParam: VoiceParamFailure = { code: "unknown-param", field: "bidule", reason: "paramètre inconnu: bidule" };

describe("clarificationQuestion", () => {
  it("nomme le champ attendu en langage humain", () => {
    const q = clarificationQuestion(remember, "value");
    expect(q).toContain("memory.remember");
    expect(q).toContain("la valeur");
  });

  it("champ inconnu du référentiel → cite le nom technique entre guillemets", () => {
    const q = clarificationQuestion(remember, "champ_exotique");
    expect(q).toContain("« champ_exotique »");
  });
});

describe("nextClarificationStep — borne ≤ 5", () => {
  it("première question : ask, asked=1, état initialisé", () => {
    const { step, next } = nextClarificationStep(null, remember, missingValue);
    expect(step.action).toBe("ask");
    if (step.action === "ask") {
      expect(step.asked).toBe(1);
      expect(step.remaining).toBe(CLARIFICATION_MAX_QUESTIONS - 1);
      expect(step.question).toContain("la valeur");
    }
    expect(next).toEqual({ intent: "memory.remember", asked: 1 });
  });

  it("compteur = questions posées : une réponse invalide (too-long) REPOSE sans doubler", () => {
    let state: ClarificationState | null = null;
    const steps: number[] = [];
    // 5 tours : le modèle ré-émet avec une valeur trop longue à chaque fois —
    // chaque étape pose UNE question, compteur 1..5.
    for (let i = 0; i < CLARIFICATION_MAX_QUESTIONS; i++) {
      const { step, next } = nextClarificationStep(state, remember, tooLong);
      if (step.action === "ask") steps.push(step.asked);
      state = next;
    }
    expect(steps).toEqual([1, 2, 3, 4, 5]);
  });

  it("6ᵉ étape → exhausted avec motif, état remis à null (abandon propre)", () => {
    const state: ClarificationState = { intent: "memory.remember", asked: CLARIFICATION_MAX_QUESTIONS };
    const { step, next } = nextClarificationStep(state, remember, missingValue);
    expect(step.action).toBe("exhausted");
    if (step.action === "exhausted") {
      expect(step.reason).toContain("clarification épuisée");
      expect(step.reason).toContain("memory.remember");
    }
    expect(next).toBeNull();
  });

  it("un autre champ manquant continue le MÊME fil (mémoire.remember key PUIS value)", () => {
    const first = nextClarificationStep(null, remember, missingKey);
    const second = nextClarificationStep(first.next, remember, missingValue);
    expect(second.step.action).toBe("ask");
    expect(second.next?.asked).toBe(2);
  });
});

describe("nextClarificationStep — non clarifiable", () => {
  it("unknown-param → reject sec, jamais de question (erreur du modèle)", () => {
    const { step, next } = nextClarificationStep(null, remember, unknownParam);
    expect(step.action).toBe("reject");
    expect(next).toBeNull();
  });

  it("une autre intention repart à zéro — pas de mélange de fils", () => {
    const state: ClarificationState = { intent: "memory.remember", asked: 4 };
    const search = voiceTool("web.search")!;
    const { step, next } = nextClarificationStep(state, search, { code: "missing", field: "query", reason: "x" });
    expect(step.action).toBe("ask");
    expect(next).toEqual({ intent: "web.search", asked: 1 });
  });
});

describe("clarificationSettled", () => {
  it("même intention soldée → état effacé", () => {
    const state: ClarificationState = { intent: "memory.remember", asked: 2 };
    expect(clarificationSettled(state, "memory.remember")).toBeNull();
  });

  it("autre intention → état conservé", () => {
    const state: ClarificationState = { intent: "memory.remember", asked: 2 };
    expect(clarificationSettled(state, "web.search")).toBe(state);
  });
});
