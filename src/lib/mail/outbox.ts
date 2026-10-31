/**
 * Feature 022 (P057) — la machine à états de la boîte d'envoi, PURE et DÉRIVÉE.
 *
 * Trois règles, et elles tiennent le produit :
 *  1. **Rien ne part sans décision.** `approval_required` ne peut QUE être décidé ; `dispatch` y
 *     répond `approval_required`. Aucun chemin ne contourne la décision humaine.
 *  2. **La péremption n'est pas un état stocké.** `expires_at` porte la borne, `deriveState()` porte
 *     le verdict. Stocker « expiré » obligerait à une écriture de fond qui n'existe pas (aucun
 *     scheduler dans ce dépôt — mesuré en 021) : le drapeau se figerait faux dès la seconde suivante.
 *  3. **Un refus est une fin, pas une gêne.** `rejected` interdit l'envoi pour toujours sur cette
 *     ligne ; recommencer le même devis est une NOUVELLE demande (la clé de déduplication est
 *     libérée, cf. l'index partiel de `0021_mail_outbox.sql`).
 *
 * Aucune I/O, aucune horloge implicite : `now` et `expiresAt` sont injectés.
 */
import {
  SMTP_NOT_CONFIGURED,
  type MailAction,
  type MailRefusal,
  type MailState,
} from './limits';

export interface MessageFacts {
  state: MailState;
  expiresAt: Date;
  now: Date;
}

/**
 * L'état RENDU : les quatre états persistés, plus le verdict de péremption calculé à la lecture.
 *
 * DEUX ÉTATS PÉRIMENT, ET PAS UN : `approval_required` (personne n'a décidé à temps) et
 * `approved` (la décision a été prise mais l'envoi n'a pas été tenté dans la fenêtre). C'est FR-007
 * : une approbation périmée ne part pas. Laisser `approved` vivant pour toujours reviendrait à
 * autoriser l'envoi d'un devis approuvé il y a six mois sur des montants qui ont pu bouger depuis —
 * exactement le risque qu'une fenêtre existe pour fermer. `rejected` et `blocked` sont des FINS :
 * ils ne périment pas, une fin reste une fin.
 */
export type DerivedState = MailState | 'expired';

export function deriveState(facts: MessageFacts): DerivedState {
  const expired = facts.now.getTime() > facts.expiresAt.getTime();
  if (expired && (facts.state === 'approval_required' || facts.state === 'approved')) return 'expired';
  return facts.state;
}

export type DecisionVerdict = { ok: true; state: MailState } | { ok: false; reason: MailRefusal };

/**
 * Juge une décision. Une ligne déjà décidée (`approved`, `rejected`, `blocked`) refuse la seconde
 * décision (`already_decided`) : réécrire une décision effacerait la première, donc le récit.
 */
export function decide(facts: MessageFacts, action: MailAction): DecisionVerdict {
  if (facts.state !== 'approval_required') return { ok: false, reason: 'already_decided' };
  if (deriveState(facts) === 'expired') return { ok: false, reason: 'approval_expired' };
  return { ok: true, state: action === 'approve' ? 'approved' : 'rejected' };
}

export type DispatchVerdict = { ok: true } | { ok: false; reason: MailRefusal };

/**
 * Juge une expédition. L'ordre des refus est choisi : une demande périmée est dite PÉRIMÉE (plus
 * précis qu'« en attente »), et une demande jamais décidée est dite EN ATTENTE. Un message déjà
 * bloqué le dit aussi (`already_blocked`) plutôt que de rejouer une tentative identique — l'écran
 * n'a pas à croire à un nouvel essai qui ne changerait rien.
 */
export function canDispatch(facts: MessageFacts): DispatchVerdict {
  const derived = deriveState(facts);
  if (derived === 'expired') return { ok: false, reason: 'approval_expired' };
  if (facts.state === 'approval_required') return { ok: false, reason: 'approval_required' };
  if (facts.state === 'rejected') return { ok: false, reason: 'rejected' };
  if (facts.state === 'blocked') return { ok: false, reason: 'already_blocked' };
  return { ok: true };
}

/**
 * Clé de déduplication : `devis:destinataire`. Elle ne contient NI le jour, NI l'heure — sinon deux
 * demandes du même devis le même jour seraient « différentes » et la file se remplirait de doublons
 * que personne ne distinguerait. L'unicité n'est imposée que sur les états vivants (index partiel).
 */
export function dedupeKey(documentId: string, toEmail: string): string {
  const email = toEmail.trim().toLowerCase();
  return `${documentId}:${email}`;
}

/**
 * Le plan d'une tentative : l'état cible et l'incrément. `attempts` compte les tentatives
 * RÉELLEMENT faites, y compris celles qui se sont arrêtées au verdict de configuration — c'est un
 * fait mesuré, pas une intention.
 */
export interface AttemptPlan {
  state: MailState;
  attemptsDelta: 1;
  errorCode: typeof SMTP_NOT_CONFIGURED;
  providerMessageId: null;
}

export function blockedAttempt(): AttemptPlan {
  return { state: 'blocked', attemptsDelta: 1, errorCode: SMTP_NOT_CONFIGURED, providerMessageId: null };
}
