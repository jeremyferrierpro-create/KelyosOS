/**
 * Feature 025 — assainissement des secrets et erreurs (module PUR, sans I/O).
 *
 * T003 : caviardage de la clé, troncature bornée, assainissement des erreurs upstream.
 * La clé ne survit à aucun chemin (data, message, trace).
 */
const SECRET_REPLACEMENT = "[REDACTED]";

/**
 * Caviarde toutes les occurrences de secrets dans une chaîne.
 * Ne cherche que les patterns typiques de clés API.
 */
export function redactSecrets(text: string, secrets: string[]): string {
  let result = text;
  for (const secret of secrets) {
    if (!secret) continue;
    // Échapper les caractères regex spéciaux
    const escaped = secret.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, "gi");
    result = result.replace(regex, SECRET_REPLACEMENT);
  }
  return result;
}

/**
 * Vérifie qu'un texte ne porte AUCUNE valeur de secret (contrat § 4.10 : réponse, trace,
 * message — zéro occurrence). Le détecteur ne nomme que le pattern, jamais la valeur.
 */
export function containsSecret(text: string, secrets: string[]): boolean {
  return secrets.some((s) => s !== "" && text.toLowerCase().includes(s.toLowerCase()));
}

/**
 * Garde de dernière sortie : si un secret survit à tous les caviardages, on ne rend RIEN
 * qui le contienne — c'est une faille de conception, pas un arrêt doux. Message typé.
 */
export function assertNoSecret(text: string, secrets: string[]): void {
  if (containsSecret(text, secrets)) {
    throw new Error("fuite de secret détectée — contenu refusé à la sortie (secret_leak_blocked)");
  }
}

/**
 * Vérifie qu'un corps ne dépasse pas la borne autorisée.
 * Si dépassement → erreur typée `upstream_too_large`, jamais de troncature muette.
 */
export function boundBody(bytes: number, maxBytes: number): { ok: true } | { ok: false; reason: "upstream_too_large" } {
  if (bytes > maxBytes) {
    return { ok: false, reason: "upstream_too_large" };
  }
  return { ok: true };
}

/**
 * Assainit une erreur upstream pour qu'elle ne contienne ni clé ni URL sensible.
 * L'URL sortante est retirée, les codes d'erreur sont conservés.
 */
export function sanitizeUpstreamError(
  status: number,
  body: string,
  secrets: string[],
): { status: number; body: string } {
  // Caviarder les secrets
  const safeBody = redactSecrets(body, secrets);
  
  // Supprimer les URLs potentielles (http://, https://)
  const withoutUrls = safeBody.replace(/https?:\/\/[^\s<>"']+/gi, "[URL]");
  
  return { status, body: withoutUrls };
}
