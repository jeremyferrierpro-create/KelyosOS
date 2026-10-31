/**
 * Feature 022 (P057) — validation d'adresse, PURE et fail-fermée.
 *
 * Pourquoi un module et pas une regex dans la route : une adresse entre dans un EN-TÊTE SMTP. Un
 * CR ou un LF y fabrique des en-têtes que personne n'a écrits (« injection d'en-têtes »), et c'est
 * le premier risque d'un formulaire de contact comme celui-ci. La base le refuse aussi
 * (`CHECK … NOT LIKE chr(10)`) ; ici, on refuse AVANT d'avoir quoi que ce soit à écrire.
 *
 * Ce que ce module ne prétend pas : valider la RFC 5322 dans son entier (commentaires, littéraux,
 * domaines internationaux). Il valide ce que le produit SERT : une adresse simple `local@domaine.tld`,
 * et il REFUSE le reste au lieu de le deviner.
 */
import { MAX_ADDRESS_LEN, MAX_NAME_LEN } from './limits';

export type AddressRefusal = 'empty' | 'too_long' | 'control_chars' | 'shape' | 'local' | 'domain' | 'tld';

export type AddressVerdict =
  | { ok: true; email: string; local: string; domain: string }
  | { ok: false; reason: AddressRefusal };

/** Caractères de contrôle : CR, LF, NUL, tabulation… aucun n'a sa place dans une adresse. */
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const LOCAL_RE = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+$/;
const LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const TLD_RE = /^[A-Za-z]{2,}$/;

/**
 * Valide et normalise une adresse. Le DOMAINE est mis en minuscules (insensible à la casse par
 * construction), la partie locale est LAISSÉE TELLE QUELLE : l'abaisser changerait l'identité du
 * destinataire chez certains fournisseurs, donc on ne le fait pas « pour faire propre ».
 */
export function parseAddress(raw: unknown): AddressVerdict {
  if (typeof raw !== 'string') return { ok: false, reason: 'shape' };
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { ok: false, reason: 'empty' };
  if (trimmed.length > MAX_ADDRESS_LEN) return { ok: false, reason: 'too_long' };
  if (CONTROL_RE.test(trimmed)) return { ok: false, reason: 'control_chars' };

  const parts = trimmed.split('@');
  if (parts.length !== 2) return { ok: false, reason: 'shape' };
  const [local, rawDomain] = parts;
  if (local.length === 0 || local.length > 64 || !LOCAL_RE.test(local)) return { ok: false, reason: 'local' };
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return { ok: false, reason: 'local' };

  const domain = rawDomain.toLowerCase();
  if (domain.length === 0 || domain.length > 255) return { ok: false, reason: 'domain' };
  const labels = domain.split('.');
  if (labels.length < 2) return { ok: false, reason: 'domain' };
  if (!labels.every((label) => LABEL_RE.test(label))) return { ok: false, reason: 'domain' };
  const tld = labels[labels.length - 1];
  if (!TLD_RE.test(tld)) return { ok: false, reason: 'tld' };

  return { ok: true, email: `${local}@${domain}`, local, domain };
}

export type NameVerdict = { ok: true; value: string | null } | { ok: false; reason: 'control_chars' };

/**
 * Nom d'affichage : il finit dans l'objet du message et dans l'écran, jamais dans une adresse.
 * Les caractères de contrôle sont REFUSÉS (pas nettoyés en silence : un nom « corrigé » sans le
 * dire serait une donnée que l'utilisateur n'a pas écrite). Vide → `null`, ce qui est licite.
 */
export function sanitizeDisplayName(raw: unknown): NameVerdict {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, reason: 'control_chars' };
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { ok: true, value: null };
  if (CONTROL_RE.test(trimmed)) return { ok: false, reason: 'control_chars' };
  return { ok: true, value: trimmed.slice(0, MAX_NAME_LEN) };
}
