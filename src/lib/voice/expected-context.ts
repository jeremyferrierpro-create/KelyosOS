/**
 * KelyOS — EXPECTED_CONTEXT de la session vocale (spec 060 phase 2, B2 —
 * inspiré de Jarvis `EXPECTED_CONTEXT`/`EXPECTED_TIMESTAMP`).
 *
 * Module PUR : quand Kelyos pose une question dont la réponse EST la
 * prochaine phrase de l'utilisateur (« Change mon prénom », « Lequel ? »),
 * ce module capture la prochaine utterance comme CONTEXTE — pas comme une
 * nouvelle commande. TTL borné : passé le délai, l'attente expire et la
 * phrase repart dans le pipeline normal.
 *
 * Jamais d'attente infinie : `consume()` retourne `expired` au-delà du TTL
 * et l'appelant traite le texte comme une demande ordinaire.
 */

export type ExpectedContextKind =
  | "user_name" // « change mon prénom » → réponse = le nouveau nom
  | "choice" // question à choix (« Lequel ? » — bureau/downloads/…)
  | "confirm"; // confirmation explicite en attente

export interface ExpectedContext {
  kind: ExpectedContextKind;
  /** Libellé de la question posée — affiché dans l'audit. */
  prompt: string;
  /** Epoch ms auquel l'attente expire. */
  expiresAt: number;
}

export type ConsumeResult =
  | { type: "consumed"; kind: ExpectedContextKind; value: string }
  | { type: "expired" }
  | { type: "none" }; // aucune attente armée — traiter comme commande

export interface ExpectedContextStore {
  current: ExpectedContext | null;
}

/** Arme une attente. `ttlMs` borné à [1s, 120s] — jamais d'attente éternelle. */
export function arm(store: ExpectedContextStore, kind: ExpectedContextKind, prompt: string, now: number, ttlMs = 60_000): ExpectedContext {
  const bounded = Math.min(Math.max(ttlMs, 1_000), 120_000);
  store.current = { kind, prompt, expiresAt: now + bounded };
  return store.current;
}

/**
 * Consomme la prochaine utterance si une attente est armée et vivante.
 *  - `consumed` : la phrase est la RÉPONSE au contexte (ex: le prénom).
 *  - `expired`  : attente trop vieille → elle est purgée, le texte repart
 *    dans le pipeline normal (l'appelant décide — jamais de perte silencieuse).
 *  - `none`     : rien d'armé.
 */
export function consume(store: ExpectedContextStore, text: string, now: number): ConsumeResult {
  const ctx = store.current;
  if (!ctx) return { type: "none" };
  if (now > ctx.expiresAt) {
    store.current = null;
    return { type: "expired" };
  }
  store.current = null; // une attente = une seule réponse
  return { type: "consumed", kind: ctx.kind, value: text.trim() };
}

/** Purge explicite (fin de session, barge-in, annulation). */
export function clear(store: ExpectedContextStore): void {
  store.current = null;
}

/** Vrai si une attente est armée et vivante à `now`. */
export function isPending(store: ExpectedContextStore, now: number): boolean {
  return store.current !== null && now <= store.current.expiresAt;
}
