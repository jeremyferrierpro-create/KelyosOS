/**
 * KelyOS — quota manager / routage multi-provider (spec 060 phase 2, B3 —
 * inspiré de Jarvis `APIQuotaManager` + cascade `demander_ia`).
 *
 * Module PUR : horloge injectable, aucune I/O. Chaque provider a un état
 * (disponible / cooldown jusqu'à T) — un 429 ou une erreur quota marque un
 * cooldown exponentiel ; le succès le remet à zéro.
 *
 * Règle : le routeur demande `isAvailable()` AVANT d'appeler — un provider
 * en cooldown est sauté sans coût. `nextAvailable()` donne l'ordre de
 * repli à tenter.
 */

export type ProviderId = "local" | "ollama" | "gemini" | "groq" | "openai" | "anthropic" | "xai" | "serpapi";

export interface ProviderQuota {
  /** Epoch ms jusqu'auquel le provider est en cooldown (0 = disponible). */
  cooldownUntil: number;
  /** Cooldown de base (ms) — doublé à chaque quota successif, plafonné. */
  baseCooldownMs: number;
  /** Nombre de quotas consécutifs (reset au succès). */
  strikes: number;
}

const MAX_COOLDOWN_MS = 15 * 60_000; // 15 min plafond

export class QuotaManager {
  private quotas = new Map<ProviderId, ProviderQuota>();

  constructor(private readonly now: () => number = Date.now) {}

  private q(id: ProviderId): ProviderQuota {
    let q = this.quotas.get(id);
    if (!q) {
      q = { cooldownUntil: 0, baseCooldownMs: 60_000, strikes: 0 };
      this.quotas.set(id, q);
    }
    return q;
  }

  /** Vrai si le provider peut être appelé maintenant. */
  isAvailable(id: ProviderId): boolean {
    return this.now() >= this.q(id).cooldownUntil;
  }

  /** Marque un succès → reset des strikes et cooldown. */
  markSuccess(id: ProviderId): void {
    const q = this.q(id);
    q.strikes = 0;
    q.cooldownUntil = 0;
  }

  /**
   * Marque un quota dépassé (429 / quota error) → cooldown exponentiel :
   * base × 2^strikes, plafonné à 15 min. Retourne le cooldown appliqué.
   */
  markQuotaExceeded(id: ProviderId): number {
    const q = this.q(id);
    q.strikes += 1;
    const cooldown = Math.min(q.baseCooldownMs * 2 ** (q.strikes - 1), MAX_COOLDOWN_MS);
    q.cooldownUntil = this.now() + cooldown;
    return cooldown;
  }

  /** Cooldown restant en ms (0 si disponible). */
  remainingCooldown(id: ProviderId): number {
    return Math.max(0, this.q(id).cooldownUntil - this.now());
  }

  /**
   * Ordre de repli : les providers disponibles dans l'ordre donné.
   * `order` = préférence (ex. ["local","ollama","gemini","serpapi"]).
   */
  nextAvailable(order: readonly ProviderId[]): ProviderId[] {
    return order.filter((id) => this.isAvailable(id));
  }
}

/** Détecte si une erreur ressemble à un dépassement de quota (429, quota, rate limit). */
export function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /429|quota|rate.?limit|too many requests|resource_exhausted/i.test(msg);
}
