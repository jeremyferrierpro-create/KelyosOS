/**
 * Spec 060 / T023 — clarification bornée ≤ 5 questions (US3.2, report de 051
 * D-3/FR-006 : « une question à la fois, champ nommé, au-delà = refus nommé,
 * jamais de boucle »).
 *
 * Module PUR et ÉPHÉMÈRE : l'état vit en mémoire de session (store client),
 * aucune table, perdu au reload — l'écran le dit. Ce module ne pose pas la
 * question à l'utilisateur : il DÉCIDE si la prochaine étape est « demander »,
 * « abandonner » ou « pas concerné », et formule la question qui nomme le
 * champ attendu.
 *
 * Compteur = questions POSÉES (pas de tentatives) : une réponse invalide
 * repose la question SANS consommer une question de plus — la borne porte
 * sur ce que l'humain a entendu, pas sur ce que le modèle a ré-émis.
 *
 * Clarifiable : `missing`, `invalid`, `too-long` — le modèle a besoin d'une
 * information que l'humain peut donner. NON clarifiable : `unknown-param`
 * (erreur du modèle) et intention hors catalogue — le refus reste sec.
 */
import type { VoiceParamFailure, VoiceTool } from "./catalog-voice";

export const CLARIFICATION_MAX_QUESTIONS = 5;

/** État éphémère d'une clarification en cours — une seule intention à la fois. */
export interface ClarificationState {
  /** Intent catalogue concerné (ex. `memory.remember`). */
  intent: string;
  /** Questions déjà posées pour cette intention — la borne porte là-dessus. */
  asked: number;
}

export type ClarificationAction =
  /** Poser la question `question` pour le champ `field` — `asked` est le nouveau compteur. */
  | { action: "ask"; field: string; question: string; asked: number; remaining: number }
  /** Borne atteinte : abandon propre avec motif — jamais tronqué en silence. */
  | { action: "exhausted"; reason: string }
  /** Échec non clarifiable : le refus standard s'applique. */
  | { action: "reject"; reason: string };

/** Libellés humains des champs du catalogue — la question nomme le champ, jamais le nom technique brut. */
const FIELD_LABELS: Record<string, string> = {
  text: "le texte à traiter",
  key: "la clé",
  value: "la valeur",
  query: "la recherche",
  app: "l'application",
  path: "le chemin du fichier",
  connector: "le connecteur",
  tool: "l'outil du connecteur",
  args: "les arguments",
  decision: "la décision (oui ou non)",
  approvalId: "la proposition concernée",
};

function fieldLabel(field: string | undefined): string {
  if (!field) return "le paramètre manquant";
  return FIELD_LABELS[field] ?? `« ${field} »`;
}

/** Formule la question — une seule, le champ attendu est nommé. */
export function clarificationQuestion(tool: VoiceTool, field: string | undefined): string {
  const label = fieldLabel(field);
  const hint = tool.description ? ` (${tool.description})` : "";
  return `Pour ${tool.id}, il me faut ${label}${hint} — pouvez-vous me le préciser ?`;
}

function isClarifiable(failure: VoiceParamFailure): boolean {
  return failure.code === "missing" || failure.code === "invalid" || failure.code === "too-long";
}

/**
 * Décide la prochaine étape d'une clarification.
 *
 * `state` = état courant (null = aucune clarification en cours). Un état
 * d'une AUTRE intention est abandonné proprement : on ne mélange pas deux
 * demandes dans le même fil de questions.
 *
 * Retourne aussi le nouvel état via `next` quand l'appelant doit le retenir —
 * `exhausted`/`reject` remettent l'état à null (abandon propre, pas de zombie).
 */
export function nextClarificationStep(
  state: ClarificationState | null,
  tool: VoiceTool,
  failure: VoiceParamFailure,
): { step: ClarificationAction; next: ClarificationState | null } {
  if (!isClarifiable(failure)) {
    // `unknown-param` : erreur du modèle — refus standard, aucune question.
    return { step: { action: "reject", reason: failure.reason }, next: null };
  }

  const current: ClarificationState =
    state && state.intent === tool.id ? state : { intent: tool.id, asked: 0 };

  if (current.asked >= CLARIFICATION_MAX_QUESTIONS) {
    return {
      step: {
        action: "exhausted",
        reason: `clarification épuisée : ${CLARIFICATION_MAX_QUESTIONS} questions posées pour ${tool.id} sans ${fieldLabel(failure.field)} — demande abandonnée`,
      },
      next: null,
    };
  }

  const asked = current.asked + 1;
  return {
    step: {
      action: "ask",
      field: failure.field ?? "",
      question: clarificationQuestion(tool, failure.field),
      asked,
      remaining: CLARIFICATION_MAX_QUESTIONS - asked,
    },
    next: { intent: tool.id, asked },
  };
}

/**
 * Réinitialise l'état quand l'intention aboutit (tout verdict non-rejeté)
 * ou change : une clarification ne survit pas à sa propre résolution.
 */
export function clarificationSettled(state: ClarificationState | null, intent: string): ClarificationState | null {
  return state && state.intent === intent ? null : state;
}
