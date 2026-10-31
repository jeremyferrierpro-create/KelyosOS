/**
 * KelyOS — amorçage du PREMIER compte opérateur (module PUR, sans aucune I/O).
 *
 * Feature 013bis — ouverture de l'inscription initiale, depuis l'interface.
 *
 * Règle de sûreté, une seule et non négociable : la porte ne s'ouvre que si **aucun**
 * compte n'existe encore. Dès le premier compte créé elle est close **définitivement** :
 * il n'y a aucune inscription publique, donc aucune instance déjà revendiquée ne peut
 * être rejointe par un visiteur. Second verrou : par défaut l'amorçage n'est joignable
 * que depuis la boucle locale, afin qu'un déploiement exposé ne soit pas revendiqué par
 * la première personne qui trouve l'URL ; `KELYOS_BOOTSTRAP_ENABLED=1` lève ce verrou
 * de façon explicite et tracée.
 *
 * Ce module ne lit ni l'environnement, ni la base : les faits sont injectés. C'est ce
 * qui rend la règle vérifiable en `node`, sans Neon.
 */

export interface BootstrapFacts {
  /** Nombre de justificatifs de connexion existants (0 = instance neuve). */
  credentialCount: number;
  /** La requête arrive sur la boucle locale. */
  loopback: boolean;
  /** `KELYOS_BOOTSTRAP_ENABLED=1` — autorise l'amorçage hors boucle locale. */
  flagEnabled: boolean;
  /** La persistance est configurée. */
  dbConfigured: boolean;
}

export interface BootstrapAvailability {
  available: boolean;
  /** Motif exact et actionnable quand `available === false` ; jamais null dans ce cas. */
  reason: string | null;
}

export const REGISTER_CLOSED_REASON =
  "Un compte existe déjà : l'inscription initiale est close définitivement.";
export const REGISTER_DB_REASON = "DATABASE_URL absent ou invalide : aucun compte ne peut être créé.";
export const REGISTER_NETWORK_REASON =
  "Inscription initiale limitée à la boucle locale (KELYOS_BOOTSTRAP_ENABLED=1 pour un déploiement distant).";

/** Longueur minimale imposée à l'amorçage (alignée sur `MIN_PASSWORD_LENGTH` du noyau). */
export const REGISTER_MIN_PASSWORD_LENGTH = 12;
export const REGISTER_MAX_EMAIL_LENGTH = 320;

/**
 * Décide si l'inscription initiale est ouverte. Ordre des refus : persistance, puis
 * revendication, puis réseau — du plus définitif au plus contingent.
 */
export function bootstrapAvailability(facts: BootstrapFacts): BootstrapAvailability {
  if (!facts.dbConfigured) return { available: false, reason: REGISTER_DB_REASON };
  // `!== 0` et non `> 0` : un décompte incohérent (négatif, NaN) ferme la porte.
  if (facts.credentialCount !== 0) return { available: false, reason: REGISTER_CLOSED_REASON };
  if (!facts.loopback && !facts.flagEnabled) return { available: false, reason: REGISTER_NETWORK_REASON };
  return { available: true, reason: null };
}

/**
 * Slug d'espace dérivé de l'adresse : minuscules, chiffres, tirets, 2 à 63 caractères.
 *
 * Un slug commençant par « demo » est préfixé : `provisionRealUser` est idempotent sur
 * le slug, et rejoindre le tenant de démonstration rendrait le compte non connectable
 * (`isLoginable` refuse un tenant démo). Le garde-fou est donc structurel, pas cosmétique.
 */
export function deriveTenantSlug(email: string): string {
  const local = (email.split("@")[0] ?? "").toLowerCase();
  const cleaned = local.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);
  const base = cleaned.length >= 2 ? cleaned : "operateur";
  const guarded = base.startsWith("demo") ? `espace-${base}` : base;
  return guarded.slice(0, 63);
}

/** Libellé affichable dérivé de l'adresse (jamais l'adresse complète dans l'interface). */
export function deriveLabel(email: string): string {
  const local = (email.split("@")[0] ?? "").trim();
  return local.length > 0 ? local.slice(0, 80) : "Opérateur";
}
