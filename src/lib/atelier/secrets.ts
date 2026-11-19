/**
 * specs/069 — garde anti-secret, module PUR (anticipé T028/US3, utilisé
 * dès US2 par le rapport `verify` et réutilisable à l'écriture).
 *
 * Règle : un document ou un fichier produit ne doit JAMAIS contenir de
 * credential. Le scan est une liste de motifs FERMÉE et bornée — il ne
 * prétend pas tout détecter (un secret inventé hors motifs passe), il
 * refuse les formes connues : clés API, blobs PEM, URLs de bases avec
 * credentials, tokens courants.
 */

export interface SecretFinding {
  /** Nom du motif déclenché (machine, pas de valeur). */
  pattern: string;
  /** Position approximative dans le texte (caractères). */
  at: number;
}

const SECRET_PATTERNS: ReadonlyArray<{ name: string; re: RegExp }> = [
  { name: "openai-style-key", re: /\bsk-[A-Za-z0-9_-]{16,}\b/ },
  { name: "aws-access-key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "pem-private-key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "database-url", re: /(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:@/]+:[^\s:@/]+@/i },
  { name: "generic-token", re: /\b(?:api[_-]?key|secret|token|password)\s*[:=]\s*["'][^"'\s]{8,}["']/i },
];

/**
 * Cherche une forme de secret dans `content`. Renvoie la PREMIÈRE
 * occurrence trouvée (pattern + position), `null` si propre.
 * Volontairement conservateur : les faux positifs sont acceptables (mieux
 * vaut un refus qu'une fuite), les faux négatifs sont documentés.
 */
export function findSecretLike(content: string): SecretFinding | null {
  for (const { name, re } of SECRET_PATTERNS) {
    const m = re.exec(content);
    if (m) return { pattern: name, at: m.index };
  }
  return null;
}

/** Raccourci booléen pour les gardes d'écriture. */
export function containsSecret(content: string): boolean {
  return findSecretLike(content) !== null;
}
