/** Phase 2 — clarification bornée (051) : une question à la fois, ≤ 5, éphémère. */

import type { JarvisArgs } from "./proposal";
import { missingFieldsFor } from "./proposal";

/** Borne D-3 : au-delà = refus nommé, jamais de boucle ni de troncature silencieuse. */
export const MAX_CLARIFICATION_QUESTIONS = 5;

export const CLARIFICATION_QUESTIONS: Record<string, string> = {
  name: "Quel est le nom du client ?",
  email: "Quelle est l'adresse e-mail du client ?",
  company: "Quelle est la société du client ? (optionnel)",
  phone: "Quel est le numéro de téléphone ? (optionnel)",
  projectId: "Pour quel projet (espace) ? (optionnel)",
};

export interface ClarificationState {
  asked: number;
  history: { field: string; question: string; answer?: string; valid: boolean }[];
}

export function emptyClarification(): ClarificationState {
  return { asked: 0, history: [] };
}

/** Question suivante : premier champ manquant nommé, compteur +1. */
export function nextQuestion(
  args: JarvisArgs,
  state: ClarificationState,
): { question: { field: string; text: string; asked: number; left: number } } | { refusal: { code: "clarification-exhausted"; message: string } } {
  const missing = missingFieldsFor(args);
  if (missing.length === 0) {
    throw new Error("clarification-inutile : la proposition est déjà complète.");
  }
  if (state.asked >= MAX_CLARIFICATION_QUESTIONS) {
    return {
      refusal: {
        code: "clarification-exhausted",
        message: `Il me manque encore : ${missing.join(", ")} — je ne devine pas, reformule avec ces informations.`,
      },
    };
  }
  const field = missing[0];
  return {
    question: {
      field,
      text: CLARIFICATION_QUESTIONS[field] ?? `Quelle est la valeur de « ${field} » ?`,
      asked: state.asked + 1,
      left: MAX_CLARIFICATION_QUESTIONS - state.asked - 1,
    },
  };
}

/** Enregistre une réponse : validée par le fragment zod du champ, sinon question reposée. */
export function answerQuestion(
  args: JarvisArgs,
  state: ClarificationState,
  field: string,
  rawAnswer: string,
): { args: JarvisArgs; state: ClarificationState; valid: boolean; error?: string } {
  const answer = rawAnswer.trim();
  if (field === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(answer)) {
    return {
      args,
      state: { asked: state.asked, history: [...state.history, { field, question: CLARIFICATION_QUESTIONS.email, answer, valid: false }] },
      valid: false,
      error: "Adresse e-mail invalide — reformule.",
    };
  }
  if (field === "name" && !answer) {
    return {
      args,
      state: { asked: state.asked, history: [...state.history, { field, question: CLARIFICATION_QUESTIONS.name, answer, valid: false }] },
      valid: false,
      error: "Le nom du contact est requis.",
    };
  }
  const next = { ...args, [field]: answer || undefined } as JarvisArgs;
  return {
    args: next,
    state: { asked: state.asked + 1, history: [...state.history, { field, question: CLARIFICATION_QUESTIONS[field] ?? field, answer, valid: true }] },
    valid: true,
  };
}
