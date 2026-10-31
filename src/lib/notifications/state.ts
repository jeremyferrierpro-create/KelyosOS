/**
 * Feature 021 / P056 — le cycle de vie d'une alerte (module PUR, étage 2 du patron).
 *
 * Quatre états, et un seul sens de lecture : `unread → read → dismissed`, plus `revoked`,
 * qui n'est PAS un geste humain — c'est l'extinction du fait signalé (facture soldée,
 * livrable terminé, demande expirée). Confondre les deux serait laisser croire qu'un
 * opérateur a « traité » une alerte que le système a lui-même éteinte.
 *
 * LES TRANSITIONS INTERDITES SONT DITES, pas tues (FR-008) : un `markRead` sur une alerte
 * écartée est un refus typé, et la raison n'est pas une préférence — la base tient l'ordre
 * par `kernel_notifications_cycle_chk` (`dismissed_at IS NULL OR read_at IS NULL OR
 * dismissed_at >= read_at`). Une « lecture » postérieure à l'écartement reconstituerait un
 * récit faux du geste humain ; le module refuse donc AVANT d'écrire, et le CHECK garde si
 * jamais ce module était contourné. Deux garde-fous qui disent la même chose.
 *
 * `revoked` est TERMINAL par construction : rien ne se ré-ouvre. Si l'objet redevient
 * signalable, le scan suivant crée une alerte NEUVE (l'index unique partiel libère la clé,
 * voir `drizzle/0020_notifications.sql`) — avec ses horodatages à elle. Réactiver une ligne
 * éteinte écraserait l'histoire de la première.
 *
 * Aucun I/O, aucune date système : ce module ne CALCULE aucun horodatage, il juge des
 * transitions. L'horodatage à poser vient de l'appelant, injecté (ADR-0001).
 */
import type { NotificationSource } from "./limits";

export const NOTIFICATION_STATES = ["unread", "read", "dismissed", "revoked"] as const;
export type NotificationState = (typeof NOTIFICATION_STATES)[number];

/** Ce que le cycle retient des horodatages persistés. Les trois colonnes, pas d'autre autorité. */
export interface NotificationStamps {
  readAt: string | null;
  dismissedAt: string | null;
  revokedAt: string | null;
}

export type TransitionCheck = { ok: true } | { ok: false; reason: string };

/**
 * L'état se DÉDUIT des horodatages, il n'est pas stocké : une cinquième colonne d'état serait
 * cinq valeurs à mettre d'accord avec trois horodatages, et l'une mentirait avant l'autre.
 * La priorité entre les horodatages suit le sens réel : l'extinction du fait prime sur le
 * geste humain, puis la lecture prime sur l'écartement (un écartement suppose une ligne vue).
 */
export function stateOf(stamps: NotificationStamps): NotificationState {
  if (stamps.revokedAt !== null) return "revoked";
  if (stamps.dismissedAt !== null) return "dismissed";
  if (stamps.readAt !== null) return "read";
  return "unread";
}

/** Tables de transitions autorisées, écrites une seule fois et relues par les tests. */
const ALLOWED: Record<NotificationState, NotificationState[]> = {
  unread: ["read", "dismissed", "revoked"],
  read: ["dismissed", "revoked"],
  dismissed: ["revoked"],
  revoked: [],
};

export function canTransition(from: NotificationState, to: NotificationState): boolean {
  return ALLOWED[from].includes(to);
}

/** Marquer lu : `unread` seulement. Sur `dismissed`, la base refuserait (CHECK du cycle). */
export function assertMarkRead(from: NotificationState): TransitionCheck {
  if (from === "read") return { ok: true }; // idempotent : relire une alerte déjà lue ne fait rien
  if (from === "revoked") {
    return { ok: false, reason: "Alerte éteinte par le système : il n'y a plus rien à lire." };
  }
  if (from === "dismissed") {
    return {
      ok: false,
      reason:
        "Alerte déjà écartée : une lecture postérieure à l'écartement est refusée par `kernel_notifications_cycle_chk`.",
    };
  }
  if (!canTransition(from, "read")) {
    return { ok: false, reason: `Transition d'alerte interdite : ${from} → read.` };
  }
  return { ok: true };
}

/** Écarter : geste humain sur une alerte vivante, lue ou non. Idempotent sur `dismissed`. */
export function assertDismiss(from: NotificationState): TransitionCheck {
  if (from === "dismissed") return { ok: true };
  if (from === "revoked") {
    return { ok: false, reason: "Alerte déjà éteinte par le système : un écartement n'aurait plus d'objet." };
  }
  if (!canTransition(from, "dismissed")) {
    return { ok: false, reason: `Transition d'alerte interdite : ${from} → dismissed.` };
  }
  return { ok: true };
}

/** Éteindre : décidé par le scan, jamais par l'écran. Idempotent sur `revoked`. */
export function assertRevoke(from: NotificationState): TransitionCheck {
  if (from === "revoked") return { ok: true };
  if (!canTransition(from, "revoked")) {
    return { ok: false, reason: `Transition d'alerte interdite : ${from} → revoked.` };
  }
  return { ok: true };
}

/**
 * La règle qui distingue un centre de notifications d'une liste qui revient sans fin :
 * une alerte LUE ou ÉCARTÉE ne reparaît pas au scan suivant (FR-009). Ce n'est pas qu'elle
 * disparaît — elle n'est plus proposée comme « nouveauté ». Le scan ne la recrée pas (la clé
 * est prise en base) et ne la réaffiche pas dans la pile à traiter.
 */
export function isStillPending(state: NotificationState): boolean {
  return state === "unread";
}

/** Ce que l'écran montre par défaut : les alertes vivantes, lues ou non, jamais éteintes. */
export function isVisible(state: NotificationState): boolean {
  return state === "unread" || state === "read";
}

/**
 * La révocation se juge, elle ne se devine. Elle n'est licite que si la SOURCE a été lue
 * ET sans troncature : éteindre une alerte au motif « l'objet n'est plus dans les 50 lignes
 * lues » serait effacer un fait réel à cause d'un plafond. `sourceJudged` porte cette
 * condition, et le dépôt la calcule depuis `skippedSources`/`truncated`.
 */
export function shouldRevoke(args: {
  state: NotificationState;
  /** La source de cette alerte a été réellement lue, en population entière. */
  sourceJudged: boolean;
  /** Le scan a retrouvé l'objet dans l'état signalé. */
  stillSignalled: boolean;
}): { revoke: boolean; reason: string | null } {
  if (args.state === "revoked") return { revoke: false, reason: null };
  if (!args.sourceJudged) return { revoke: false, reason: "source non jugée (portée absente ou troncature)" };
  if (args.stillSignalled) return { revoke: false, reason: null };
  return { revoke: true, reason: "le fait signalé a cessé" };
}

/**
 * Quelles sources sont en jeu dans un jeu de clés de déduplication. Le dépôt s'en sert pour
 * ne révoquer QUE ce qu'il a lu : la source est portée par la clé (`{source}:{entité}:{kind}`),
 * donc rien n'est à maintenir à la main — et une clé d'une source non lue ne peut pas faire
 * naître une révocation.
 */
export function sourcesOfDedupeKeys(keys: readonly string[]): NotificationSource[] {
  const found = new Set<string>();
  for (const key of keys) {
    const source = key.split(":")[0];
    if (source) found.add(source);
  }
  return [...found] as NotificationSource[];
}
