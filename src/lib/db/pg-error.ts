/**
 * Classification des erreurs PostgreSQL derrière l'embrayage de Drizzle.
 *
 * ORIGINE RÉELLEMENT CONSTATÉE (P051, preuve live CRM) : le pilote Neon HTTP rend un
 * `NeonDbError` porteur de `code`, mais Drizzle le relance dans un `DrizzleQueryError` dont
 * le code vit sur `.cause`. Lire seulement la racine transformait un doublon d'e-mail
 * légitime en **500** au lieu d'un 409 — et les tests à dépôt moqué ne pouvaient pas le voir.
 *
 * La marche est BORNÉE (`MAX_CAUSE_DEPTH`) : une chaîne `cause` circulaire ne doit pas
 * transformer un refus en boucle infinie. Une erreur sans code remonte telle quelle ; le dépôt
 * ne devine jamais une cause qu'il ne peut pas lire.
 *
 * Ce module est partagé (CRM, ERP, et les domaines suivants) parce que la leçon est une : une
 * copie locale de cette règle est une règle qui divergera au premier domaine ajouté.
 */

const MAX_CAUSE_DEPTH = 4;

function walk(err: unknown, pick: (node: Record<string, unknown>) => unknown): string | null {
  let current: unknown = err;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth += 1) {
    if (typeof current !== "object" || current === null) return null;
    const value = pick(current as Record<string, unknown>);
    if (typeof value === "string" && value.length > 0) return value;
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

/** Code SQLSTATE (`23505`, `23503`, `23514`…), y compris quand il est sur `.cause`. */
export function pgErrorCode(err: unknown): string | null {
  return walk(err, (node) => node.code);
}

/** Nom de la CONTRAINTE en cause — seul moyen de distinguer « numéro épuisé » de « total faux ». */
export function pgErrorConstraint(err: unknown): string | null {
  return walk(err, (node) => node.constraint ?? node.constraint_name);
}

/** Violation d'unicité : un refus métier (409), pas un incident (500). */
export function isUniqueViolation(err: unknown): boolean {
  return pgErrorCode(err) === "23505";
}

/** Violation de clé étrangère : la cible n'existe pas dans ce tenant (404). */
export function isForeignKeyViolation(err: unknown): boolean {
  return pgErrorCode(err) === "23503";
}

/** Violation de `CHECK` : la base a refusé une écriture incohérente. */
export function isCheckViolation(err: unknown): boolean {
  return pgErrorCode(err) === "23514";
}
