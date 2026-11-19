/**
 * KelyOS — machine à états de la session vocale (spec 060, US1).
 *
 * Module PUR : aucune E/S, aucun effet de bord — testable unitairement.
 * La FSM décrit le cycle de vie d'UNE session vocale côté client/upstream :
 *
 *   idle ──start──▶ listening ──utterance-end──▶ thinking
 *                     ▲                            │
 *                     │                            ▼
 *              interrupted ◀──barge-in── speaking ◀──┘
 *                     │                            │
 *                     └────────── end ◀────────────┘
 *                              (waiting-approval est un état à part,
 *                               atteint quand un tool call attend #09)
 *
 * Règles dures :
 *  - `speaking` peut être interrompu par `barge-in` (SC-002) ou `end` ;
 *  - `thinking` peut être interrompu par `barge-in` (l'utilisateur parle
 *    pendant que le modèle réfléchit — la réponse est abandonnée) ;
 *  - `waiting-approval` ne sort que par `approve`, `reject` ou `end` —
 *    jamais par un événement vocal (une approbation ne s'improvise pas) ;
 *  - toute transition impossible retourne l'état courant INCHANGÉ et
 *    `accepted: false` — la FSM ne lève jamais, l'appelant décide.
 */

export type VoiceState =
  | "idle"
  | "listening"
  | "thinking"
  | "speaking"
  | "waiting-approval"
  | "interrupted"
  | "ended";

export type VoiceEvent =
  | "start" // session ouverte, micro armé
  | "utterance-end" // VAD : fin de parole → le modèle peut répondre
  | "response-start" // premier delta de réponse reçu
  | "response-end" // response.done reçu
  | "tool-call" // la réponse contient un appel d'outil
  | "approve" // consentement #09 accordé
  | "reject" // consentement #09 refusé
  | "barge-in" // l'utilisateur parle pendant speaking/thinking
  | "error" // erreur transport/modèle
  | "end"; // session fermée (utilisateur ou timeout)

export interface FsmResult {
  state: VoiceState;
  /** true si la transition a été appliquée. */
  accepted: boolean;
}

const TRANSITIONS: Record<VoiceState, Partial<Record<VoiceEvent, VoiceState>>> = {
  idle: {
    start: "listening",
    end: "ended",
  },
  listening: {
    "utterance-end": "thinking",
    error: "idle",
    end: "ended",
  },
  thinking: {
    "response-start": "speaking",
    "tool-call": "waiting-approval",
    "barge-in": "interrupted",
    error: "idle",
    end: "ended",
  },
  speaking: {
    "response-end": "listening",
    "barge-in": "interrupted",
    error: "idle",
    end: "ended",
  },
  "waiting-approval": {
    approve: "thinking", // la proposition validée repart en exécution
    reject: "listening", // refus : on réécoute une nouvelle demande
    end: "ended",
  },
  interrupted: {
    // après un barge-in, la parole de l'utilisateur est déjà captée :
    // on retourne en écoute puis la FSM avance normalement.
    "utterance-end": "thinking",
    end: "ended",
  },
  ended: {},
};

/**
 * Applique un événement à un état. Fonction pure — retourne le nouvel état
 * et si la transition était légale. `ended` est terminal.
 */
export function transition(state: VoiceState, event: VoiceEvent): FsmResult {
  const next = TRANSITIONS[state][event];
  if (!next) return { state, accepted: false };
  return { state: next, accepted: true };
}

/** Vrai si la session est dans un état où le micro peut capter de la parole. */
export function isListening(state: VoiceState): boolean {
  return state === "listening" || state === "interrupted";
}

/** Vrai si une sortie audio est en cours (à couper sur barge-in). */
export function isSpeaking(state: VoiceState): boolean {
  return state === "speaking";
}
