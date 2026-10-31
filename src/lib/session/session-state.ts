/**
 * KelyOS — état de session PROJETÉ (module PUR, sans aucune I/O).
 *
 * Feature 013 (P048) — déverrouillage P0.
 *
 * Ce module ne lit ni l'environnement, ni la base, ni le cookie : il **projette**
 * des faits déjà résolus (un acteur issu de `resolveAuth`, ou l'absence d'acteur)
 * vers une vue **assainie** destinée au navigateur. Conséquences recherchées :
 *
 *   1. testable sans Neon ni secret (aucune dépendance serveur) ;
 *   2. aucune matière secrète ne PEUT être recopiée : la projection ne recopie que
 *      les champs explicitement listés, et `findForbiddenKeys` sert de garde
 *      mécanique vérifiée en test ET sur la réponse HTTP réelle (FR-004) ;
 *   3. les invariants I-1/I-2 (authentifié ⇔ mode réel/démo, anonyme ⇔ mode none
 *      avec motif) sont garantis par construction, pas par convention.
 *
 * Gouvernance : ADR-0001 (aucun LLM), FR-002/FR-003/FR-004/FR-005 de la spec 013.
 */

/** Modes de session — fermés. `none` est le seul mode anonyme (invariant I-1). */
export const SESSION_MODES = ["real", "demo", "none"] as const;
export type SessionMode = (typeof SESSION_MODES)[number];

/**
 * Motifs d'anonymat — fermés. Un motif inconnu est normalisé en
 * `"not_authenticated"` afin que le client ne reçoive jamais un texte libre
 * provenant d'une erreur interne.
 */
export const ANONYMOUS_REASONS = [
  "no_cookie",
  "not_authenticated",
  "expired",
  "revoked",
  "invalid",
  "unresolvable",
  "unavailable",
] as const;
export type AnonymousReason = (typeof ANONYMOUS_REASONS)[number];

/**
 * Clés interdites dans toute projection d'état (FR-004). La comparaison est
 * insensible à la casse : `Token`, `token`, `TOKEN` sont équivalents.
 */
export const FORBIDDEN_KEYS: readonly string[] = [
  "token",
  "tokenhash",
  "password",
  "passwordhash",
  "secret",
  "authorization",
  "cookie",
  "sessionid",
  "principalid",
  "tenantid",
];

export interface SessionCapability {
  /** Vrai si l'entrée correspondante peut aboutir aujourd'hui. */
  available: boolean;
  /** Motif EXACT et actionnable ; jamais nul quand `available === false` (I-3). */
  reason: string | null;
}

export interface SessionCapabilities {
  /** Connexion réelle (e-mail + mot de passe) — exige secret runtime ET base. */
  login: SessionCapability;
  /** Démonstration bornée — exige le drapeau serveur ET un hôte autorisé. */
  demo: SessionCapability;
}

export interface SessionState {
  authenticated: boolean;
  mode: SessionMode;
  /** Identité AFFICHABLE — jamais d'identifiant interne. */
  principal: { label: string; kind: string } | null;
  /** Tenant AFFICHABLE — jamais d'identifiant interne. */
  tenant: { slug: string; isDemo: boolean } | null;
  /** Droits effectifs décidés par le serveur. */
  scopes: string[];
  /** Expiration ISO de la session, ou null. */
  expiresAt: string | null;
  /** Motif d'anonymat — renseigné si et seulement si `authenticated === false`. */
  reason: AnonymousReason | null;
  capabilities: SessionCapabilities;
  /** Horodatage serveur de la lecture (le client ne le fabrique jamais). */
  observedAt: string;
}

/**
 * Forme STRUCTURELLE d'un acteur résolu (sous-ensemble de `AuthContext`).
 * Volontairement structurel pour éviter tout import du noyau dans ce module pur.
 */
export interface ActorLike {
  principal: { label: string; kind: string; scopes: readonly string[] };
  tenant: { slug: string; isDemo: boolean };
  session: { expiresAt: string | null };
}

/** Faits dont dépendent les capacités (injectés : aucune lecture d'env ici). */
export interface CapabilityFacts {
  authConfigured: boolean;
  dbConfigured: boolean;
  demoFlag: boolean;
  demoReachable: boolean;
  /** Motif réseau fourni par l'appelant quand `demoReachable === false`. */
  demoUnreachableReason?: string | null;
}

const LOGIN_REASON_SECRET = "KELYOS_RUNTIME_SECRET absent ou invalide (32 caractères minimum requis).";
const LOGIN_REASON_DB = "DATABASE_URL absent ou invalide : la persistance du runtime est indisponible.";
const DEMO_REASON_FLAG = "Mode démonstration désactivé (KELYOS_DEMO_ENABLED requis, hors production).";
const DEMO_REASON_NETWORK = "Hôte non autorisé pour le mode démonstration (boucle locale uniquement).";

/**
 * Dérive les capacités d'entrée à partir de faits injectés.
 * Invariant I-3 : `available === false` ⇒ `reason` non vide.
 */
export function capabilitiesFor(facts: CapabilityFacts): SessionCapabilities {
  let loginReason: string | null = null;
  if (!facts.authConfigured) loginReason = LOGIN_REASON_SECRET;
  else if (!facts.dbConfigured) loginReason = LOGIN_REASON_DB;

  let demoReason: string | null = null;
  if (!facts.demoFlag) demoReason = DEMO_REASON_FLAG;
  else if (!facts.demoReachable) demoReason = facts.demoUnreachableReason?.trim() || DEMO_REASON_NETWORK;

  return {
    login: { available: loginReason === null, reason: loginReason },
    demo: { available: demoReason === null, reason: demoReason },
  };
}

/** Normalise un motif quelconque vers l'énumération fermée (défaut prudent). */
export function normalizeAnonymousReason(value: unknown): AnonymousReason {
  return typeof value === "string" && (ANONYMOUS_REASONS as readonly string[]).includes(value)
    ? (value as AnonymousReason)
    : "not_authenticated";
}

/**
 * Mappe le message typé du noyau (`resolveAuth`) vers un motif fermé.
 * Aucun message brut n'est renvoyé au client : seul le motif l'est.
 */
export function reasonOfAuthenticationFailure(message: unknown): AnonymousReason {
  const text = typeof message === "string" ? message.trim() : "";
  if (!text) return "not_authenticated";
  if (text.includes("Session expirée")) return "expired";
  if (text.includes("Session révoquée")) return "revoked";
  if (text.includes("Session invalide")) return "invalid";
  if (text.includes("Identité irrésolue")) return "unresolvable";
  if (text.includes("Authentification du runtime non configurée")) return "unavailable";
  if (text.includes("Persistance du runtime indisponible")) return "unavailable";
  if (text.includes("Jeton d'accès requis")) return "no_cookie";
  return "not_authenticated";
}

/** Vue anonyme — l'invariant I-1 est garanti ici, pas par l'appelant. */
export function anonymousSession(
  capabilities: SessionCapabilities,
  reason: unknown,
  observedAt: string,
): SessionState {
  return {
    authenticated: false,
    mode: "none",
    principal: null,
    tenant: null,
    scopes: [],
    expiresAt: null,
    reason: normalizeAnonymousReason(reason),
    capabilities,
    observedAt,
  };
}

/** Copie triée + dédoublonnée des scopes (ordre stable, aucune valeur inventée). */
function sortedUniqueScopes(scopes: readonly string[] | undefined): string[] {
  if (!Array.isArray(scopes)) return [];
  const set = new Set<string>();
  for (const s of scopes) if (typeof s === "string" && s.trim()) set.add(s.trim());
  return [...set].sort();
}

/**
 * Vue authentifiée — projection assainie d'un acteur réellement résolu.
 * Invariant I-2 : `authenticated === true` ⇒ `mode ∈ {real, demo}` et `reason === null`.
 */
export function projectSessionState(
  actor: ActorLike,
  capabilities: SessionCapabilities,
  observedAt: string,
): SessionState {
  return {
    authenticated: true,
    mode: actor.tenant.isDemo ? "demo" : "real",
    principal: { label: actor.principal.label, kind: actor.principal.kind },
    tenant: { slug: actor.tenant.slug, isDemo: actor.tenant.isDemo },
    scopes: sortedUniqueScopes(actor.principal.scopes),
    expiresAt: actor.session.expiresAt ?? null,
    reason: null,
    capabilities,
    observedAt,
  };
}

const MAX_SCAN_DEPTH = 12;

/**
 * Garde mécanique anti-fuite (FR-004) : renvoie les clés interdites TROUVÉES
 * dans la valeur fournie (vide = projection assainie). Parcours borné (profondeur
 * 12) pour rester sûr sur une structure inattendue.
 */
export function findForbiddenKeys(value: unknown): string[] {
  const found = new Set<string>();
  const walk = (node: unknown, depth: number): void => {
    if (depth > MAX_SCAN_DEPTH || node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
      const normalized = key.toLowerCase();
      if (FORBIDDEN_KEYS.includes(normalized)) found.add(normalized);
      walk(child, depth + 1);
    }
  };
  walk(value, 0);
  return [...found].sort();
}
