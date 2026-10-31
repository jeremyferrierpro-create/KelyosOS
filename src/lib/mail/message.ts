/**
 * Feature 022 (P057) — la composition du message, PURE et DÉTERMINISTE.
 *
 * Ce module ne lit rien : les faits du devis (numéro, contact, devise, TOTAL DÉJÀ CALCULÉ, dates)
 * lui sont DONNÉS. Il ne connaît ni base, ni horloge, ni réseau. Deux appels sur les mêmes faits
 * rendent le MÊME texte — c'est vérifié par test, et c'est ce qui rend le message relisible dans
 * six mois sans se demander ce que le code avait décidé ce jour-là.
 *
 * L'argent n'est pas recopié d'un champ client : il est passé ici en CENTIMES entiers, déjà calculé
 * par `erp/money.ts` sur les lignes réellement lues (feature 018). Ce module ne fait que le FORMATER.
 *
 * Aucune pièce jointe n'est promise : le corps ne dit pas « ci-joint le devis », il dit ce qu'il est
 * — un récapitulatif. Une phrase fausse dans un message destiné à un client coûte plus cher que
 * l'absence de pièce jointe.
 */
import { MAX_BODY_LEN, MAX_SUBJECT_LEN } from './limits';
import { sanitizeDisplayName } from './recipients';

export interface QuoteFacts {
  kind: string;
  number: string;
  contactName: string;
  currency: string;
  /** Total TTC en CENTIMES, calculé en amont (`erp/money.ts`), jamais reçu d'un client. */
  totalCents: number;
  issuedOn: string;
  dueOn: string | null;
}

export interface ComposedMessage {
  subject: string;
  body: string;
}

export type ComposeRefusal = 'not_a_quote' | 'invalid_facts' | 'control_chars' | 'too_long';

export type ComposeVerdict = { ok: true; message: ComposedMessage } | { ok: false; reason: ComposeRefusal };

const MAX_TOTAL_CENTS = 1_000_000_000;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

/**
 * Formate un montant en centimes. Volontairement SANS `Intl` : la forme rendue par `Intl` dépend
 * des données ICU de l'hôte (serveur, navigateur, Node), donc le texte du message changerait d'une
 * machine à l'autre — pour un message figé en base, c'est inacceptable. Séparateur de milliers
 * insécable (U+202F, comme la typographie française), virgule décimale, deux décimales.
 */
export function formatAmountCents(cents: number, currency: string): string | null {
  if (!Number.isInteger(cents) || cents < 0 || cents > MAX_TOTAL_CENTS) return null;
  if (typeof currency !== 'string' || !CURRENCY_RE.test(currency)) return null;
  const whole = Math.trunc(cents / 100).toString();
  const group = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
  const frac = (cents % 100).toString().padStart(2, '0');
  return `${group},${frac} ${currency}`;
}

/**
 * Compose le récapitulatif d'un devis.
 *
 * Refus explicites : ce n'est pas un devis (`not_a_quote` — on n'envoie pas une facture « comme un
 * devis »), les faits sont incomplets ou hors bornes (`invalid_facts`), un caractère de contrôle
 * s'est glissé dans l'objet (`control_chars`), le rendu dépasse les bornes (`too_long`).
 */
export function composeQuoteMessage(facts: QuoteFacts): ComposeVerdict {
  if (!facts || typeof facts !== 'object') return { ok: false, reason: 'invalid_facts' };
  if (facts.kind !== 'quote') return { ok: false, reason: 'not_a_quote' };

  const number = typeof facts.number === 'string' ? facts.number.trim() : '';
  if (number.length === 0 || number.length > 40) return { ok: false, reason: 'invalid_facts' };
  if (!ISO_DAY_RE.test(facts.issuedOn ?? '')) return { ok: false, reason: 'invalid_facts' };
  if (facts.dueOn !== null && !ISO_DAY_RE.test(facts.dueOn ?? '')) return { ok: false, reason: 'invalid_facts' };

  const amount = formatAmountCents(facts.totalCents, facts.currency);
  if (amount === null) return { ok: false, reason: 'invalid_facts' };

  const name = sanitizeDisplayName(facts.contactName);
  if (!name.ok) return { ok: false, reason: 'control_chars' };
  if (CONTROL_RE.test(number)) return { ok: false, reason: 'control_chars' };

  const subject = `Devis ${number} — récapitulatif (${amount})`;
  if (subject.length > MAX_SUBJECT_LEN) return { ok: false, reason: 'too_long' };

  const greeting = name.value ? `Bonjour ${name.value},` : 'Bonjour,';
  const deadline = facts.dueOn
    ? `Échéance indiquée sur le devis : ${facts.dueOn}.`
    : "Aucune date d'échéance n'est fixée sur ce devis.";
  const body = [
    greeting,
    '',
    `Voici le récapitulatif du devis ${number}, émis le ${facts.issuedOn}.`,
    '',
    `Montant total : ${amount}`,
    deadline,
    '',
    "Ce message est un récapitulatif : le document de référence reste le devis lui-même.",
    '',
    'Bien cordialement,',
    'Kelyos',
  ].join('\n');

  if (body.length > MAX_BODY_LEN) return { ok: false, reason: 'too_long' };
  return { ok: true, message: { subject, body } };
}
