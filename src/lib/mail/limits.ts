/**
 * Feature 022 (P057) — les BORNES du mail gouverné, en un seul endroit.
 *
 * Règle du dépôt (héritée de 018/019/021) : une borne recopiée est une borne qui divergera. Ce
 * module est la SEULE source des longueurs, de la fenêtre de décision et des listes fermées ; les
 * `CHECK` de `drizzle/0021_mail_outbox.sql` les reprennent, et `scripts/apply-0021.mjs` compare
 * RÉELLEMENT la liste des états de ce fichier à celle relue en base (`pg_get_constraintdef`).
 *
 * Ce module est PUR : aucun import de base, d'horloge, ni de réseau. `now` est toujours injecté.
 */

/**
 * Les états RÉELLEMENT atteignables. `sent` et `failed` en sont ABSENTS, et c'est une décision
 * écrite : aucun fournisseur SMTP n'existe, donc aucune ligne ne pourrait les porter. Les déclarer
 * serait une promesse que le produit ne tient pas (mandat §11.3). Une migration ÉLARGIRA cette
 * liste le jour où un transport existera.
 */
export const MAIL_STATES = ['approval_required', 'approved', 'rejected', 'blocked'] as const;
export type MailState = (typeof MAIL_STATES)[number];

/** Les décisions humaines possibles. Aucune décision par défaut, aucun envoi implicite. */
export const MAIL_ACTIONS = ['approve', 'reject'] as const;
export type MailAction = (typeof MAIL_ACTIONS)[number];

/** Les gestes d'expédition. Un seul aujourd'hui : demander l'envoi (et recevoir le verdict). */
export const MAIL_VERBS = ['dispatch'] as const;
export type MailVerb = (typeof MAIL_VERBS)[number];

/** Codes de refus typés du domaine mail. Le code est STABLE : un écran peut le traduire. */
export const MAIL_REFUSALS = [
  'not_found',
  'approval_required',
  'approval_expired',
  'already_decided',
  'rejected',
  'already_blocked',
  'no_recipient',
  'not_a_quote',
  'scope_missing',
  'invalid_input',
] as const;
export type MailRefusal = (typeof MAIL_REFUSALS)[number];

/** Motif persisté quand aucun fournisseur n'est configuré. Seul code atteignable aujourd'hui. */
export const SMTP_NOT_CONFIGURED = 'smtp_not_configured' as const;

/** Bornes de contenu. Elles sont reprises par les `CHECK` de la table, pas seulement par zod. */
export const MAX_SUBJECT_LEN = 200;
export const MAX_BODY_LEN = 20_000;
export const MAX_ADDRESS_LEN = 320; // borne RFC 5321 pour un chemin inverse
export const MAX_NAME_LEN = 200;
export const MAX_LIST = 100;

/**
 * La fenêtre de décision. Elle est PROPRE au mail et n'emprunte pas `approvalTtlMs()` du noyau
 * (15 min par défaut) : la garde `#09` arbitre l'exécution d'un OUTIL à risque dans une mission,
 * alors qu'ici l'objet jugé est un document commercial destiné à un tiers. Une heure par défaut,
 * bornée de 5 minutes à 7 jours ; toute valeur hors bornes est REFUSÉE, jamais rognée en silence.
 */
export const DECISION_WINDOW_DEFAULT_MS = 60 * 60 * 1000;
export const DECISION_WINDOW_MIN_MS = 5 * 60 * 1000;
export const DECISION_WINDOW_MAX_MS = 7 * 24 * 60 * 60 * 1000;

export type WindowVerdict =
  | { ok: true; ms: number; source: 'default' | 'requested' }
  | { ok: false; reason: 'invalid_input' };

/** Résout la fenêtre demandée. `undefined`/`null` = défaut ; toute autre valeur hors bornes = refus typé.
 *  `requested` est `unknown` À DESSEIN : la valeur vient d'un corps HTTP (`z.unknown()`), et c'est
 *  ici — pas dans zod — que la borne est jugée (FR-004). Une chaîne, un flottant ou un objet sont
 *  donc refusés par la même règle que 299 999 ms, sans seconde autorité pour les contredire. */
export function resolveDecisionWindowMs(requested?: unknown): WindowVerdict {
  if (requested === undefined || requested === null) {
    return { ok: true, ms: DECISION_WINDOW_DEFAULT_MS, source: 'default' };
  }
  if (typeof requested !== 'number' || !Number.isInteger(requested)) return { ok: false, reason: 'invalid_input' };
  if (requested < DECISION_WINDOW_MIN_MS || requested > DECISION_WINDOW_MAX_MS) {
    return { ok: false, reason: 'invalid_input' };
  }
  return { ok: true, ms: requested, source: 'requested' };
}

export function isMailState(value: unknown): value is MailState {
  return typeof value === 'string' && (MAIL_STATES as readonly string[]).includes(value);
}

export function isMailAction(value: unknown): value is MailAction {
  return typeof value === 'string' && (MAIL_ACTIONS as readonly string[]).includes(value);
}

/**
 * Libellés rendus à l'écran. `blocked` dit le motif : « bloqué » seul laisserait croire à une panne
 * temporaire du produit, alors que c'est l'ABSENCE DE FOURNISSEUR qui est mesurée.
 *
 * `expired` est ici alors qu'il n'est PAS un état stocké : c'est un verdict de lecture (FR-007 :
 * une demande dont la fenêtre est passée ne se décide ni ne s'expédie). Un écran qui n'aurait pas
 * de mot pour lui afficherait « en attente » sur une demande morte — le mensonge exact que la
 * dérivation évite côté données.
 */
export const MAIL_STATE_LABELS: Record<MailState | 'expired', string> = {
  approval_required: 'En attente de ta décision',
  approved: 'Approuvé — envoi non tenté',
  rejected: 'Refusé',
  blocked: 'Bloqué — aucun fournisseur configuré',
  expired: 'Expirée — la fenêtre de décision est passée',
};
