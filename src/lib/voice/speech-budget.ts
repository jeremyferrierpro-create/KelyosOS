/**
 * KelyOS — budget de parole par réponse (audit B3, specs/060).
 *
 * Problème constaté : le modèle peut produire des monologues de 30-60 s
 * ( Ollama « 3 phrases max » ignoré, réponses locales longues) — la voix
 * devient inaudible. Ce module borne ce qui est ENFILÉ vers le TTS :
 *
 * - `maxSentences` : nb de phrases parlées par réponse ;
 * - `maxChars` : budget caractères (~15 car./s de parole → 560 ≈ 37 s) ;
 * - au dépassement, les phrases restantes sont SILENCIEUSEMENT abandonnées
 *   et une notice unique est parlée une fois — le texte complet reste
 *   affiché à l'écran (honnêteté : jamais de coupe invisible sans trace
 *   parlée, jamais de perte du transcript).
 *
 * Module PUR : aucune I/O, testable unitairement.
 */

export interface SpeechBudgetLimits {
  maxSentences: number;
  maxChars: number;
}

/** Conversation vocale : ~4 phrases / 560 car. ≈ 35-40 s de parole max. */
export const SPEECH_BUDGET_CONVERSATION: SpeechBudgetLimits = {
  maxSentences: 4,
  maxChars: 560,
};

/** Réponses système (brief, gouvernance, résolveurs) : plus généreux
 *  mais borné — le briefing de lancement reste intégral sous ~8 phrases. */
export const SPEECH_BUDGET_SYSTEM: SpeechBudgetLimits = {
  maxSentences: 8,
  maxChars: 1100,
};

const NOTICE = "(Je fais court — la réponse complète est affichée à l'écran.)";

export class SpeechBudget {
  private sentences = 0;
  private chars = 0;
  private noticeSent = false;

  constructor(private readonly limits: SpeechBudgetLimits = SPEECH_BUDGET_CONVERSATION) {}

  /** Budget atteint ? (chars OU phrases) */
  get exceeded(): boolean {
    return this.sentences >= this.limits.maxSentences || this.chars >= this.limits.maxChars;
  }

  /**
   * Tente d'accepter une phrase. `true` = à enfiler dans la file TTS ;
   * `false` = budget atteint, la phrase est abandonnée (notice gérée
   * par `notice()`).
   */
  accept(sentence: string): boolean {
    if (this.exceeded) return false;
    this.sentences += 1;
    this.chars += sentence.length;
    return true;
  }

  /**
   * Notice de troncature — retournée UNE seule fois, à appeler quand
   * `accept` vient de refuser pour la première fois.
   */
  notice(): string | null {
    if (this.noticeSent) return null;
    this.noticeSent = true;
    return NOTICE;
  }

  /** Nouveau tour de parole → budget neuf. */
  reset(): void {
    this.sentences = 0;
    this.chars = 0;
    this.noticeSent = false;
  }
}
