/**
 * Moteur `#18` — **comptes de messagerie du tenant** (geste F du 08/11/2026).
 *
 * Le produit doit tenir **plusieurs boîtes** par tenant, configurées dans Réglages, sans qu'aucun jeton ne soit
 * jamais rendu au navigateur. Ce module est la **forme** de cette configuration et sa **validation pure** ; la
 * persistance vit dans `repository.ts` (une seule table, chiffrée).
 *
 * ## Ce que la configuration porte, et ce qu'elle ne porte PAS
 *
 * Une ligne = une **boîte connectée** : adresse, fournisseur (`gmail`), état, date de consentement, et un
 * **refresh token chiffré** (jamais en clair, jamais rendu par une lecture). L'état n'est pas un drapeau décoratif :
 * il **dérive** des faits stockés — `connected`, `reauth_required` (le refresh token a expiré ou a été révoqué :
 * mesuré, les applications en statut *Testing* expirent en 7 jours), `disabled` (décision humaine).
 *
 * Aucune valeur secrète ne traverse ce module : il reçoit des chaînes et rend des **verdicts**.
 */

/** Les fournisseurs supportés. **Liste fermée** : un fournisseur non déclaré n'a pas de connecteur. */
export const MAIL_PROVIDERS = ["gmail"] as const;
export type MailProvider = (typeof MAIL_PROVIDERS)[number];

/** Les états d'une boîte. `reauth_required` est un ÉTAT, pas une exception : l'écran le montre, la voix le dit. */
export const MAIL_ACCOUNT_STATES = ["connected", "reauth_required", "disabled"] as const;
export type MailAccountState = (typeof MAIL_ACCOUNT_STATES)[number];

/** Ce que l'écran peut afficher d'une boîte — **sans** le refresh token, jamais. */
export interface MailAccountView {
  readonly id: string;
  readonly email: string;
  readonly provider: MailProvider;
  readonly state: MailAccountState;
  /** Libellé libre choisi par l'opérateur (« Pro », « Perso »). */
  readonly label: string | null;
  /** Vrai si c'est la boîte utilisée par défaut quand la voix ne nomme rien. */
  readonly isDefault: boolean;
  /** Date du dernier consentement accordé (ISO), ou `null`. */
  readonly connectedAt: string | null;
  /** Dernière erreur d'authentification mesurée, assainie — `null` si la boîte est saine. */
  readonly lastAuthError: string | null;
  /** Scopes Google réellement accordés : l'écran diagnostique l'agenda manquant, jamais un jeton. */
  readonly scopes: readonly string[];
}

/** Scopes Google réellement accordés : l'écran diagnostique l'agenda manquant, jamais un jeton. */
export function grantedScopesOf(view: { scopes?: readonly string[] | string | null }): readonly string[] {
  if (Array.isArray(view.scopes)) return view.scopes;
  return String(view.scopes ?? "").split(/\s+/).filter(Boolean);
}

/** `true` si la boîte a accordé l'agenda (`calendar` complet OU `calendar.events`). */
export function hasAgendaScope(view: { scopes?: readonly string[] | string | null }): boolean {
  const granted = new Set(grantedScopesOf(view));
  return granted.has("https://www.googleapis.com/auth/calendar") || granted.has("https://www.googleapis.com/auth/calendar.events");
}

/** Ce qu'une lecture interne rend : la vue + le refresh token **déchiffré** pour l'appel Gmail. */
export interface MailAccountSecret extends MailAccountView {
  readonly refreshToken: string;
}

/** Validation d'une adresse : la même règle que le module `recipients.ts` (une adresse entre dans un en-tête). */
const EMAIL_RE = /^[^\s@<>()[\]\\,;:]+@[^\s@<>()[\]\\,;:]+\.[^\s@<>()[\]\\,;:]{2,}$/;

export function isValidEmail(raw: unknown): raw is string {
  return typeof raw === "string" && raw.length <= 320 && EMAIL_RE.test(raw.trim());
}

/** Verdict d'une saisie de compte : `ok`, ou refus **nommé** avec le champ fautif. */
export type AccountInputVerdict =
  | { readonly ok: true; readonly email: string; readonly label: string | null; readonly isDefault: boolean }
  | { readonly ok: false; readonly field: "email" | "label" | "provider"; readonly message: string };

/**
 * Valide la saisie d'un compte. On ne demande **jamais** le mot de passe : Gmail se connecte par OAuth, et un
 * champ « mot de passe » serait un mensonge de plus à afficher.
 */
export function validateAccountInput(raw: unknown): AccountInputVerdict {
  if (typeof raw !== "object" || raw === null) {
    return { ok: false, field: "email", message: "Corps invalide : un objet `{ email, label?, isDefault? }` est attendu." };
  }
  const body = raw as Record<string, unknown>;
  if (!isValidEmail(body.email)) {
    return { ok: false, field: "email", message: "Adresse invalide — attendu : une adresse e-mail complète (ex. contact@exemple.fr)." };
  }
  const label = typeof body.label === "string" ? body.label.trim().slice(0, 60) : "";
  if (typeof body.label !== "undefined" && typeof body.label !== "string") {
    return { ok: false, field: "label", message: "Le libellé doit être une chaîne." };
  }
  return { ok: true, email: (body.email as string).trim().toLowerCase(), label: label.length > 0 ? label : null, isDefault: body.isDefault === true };
}

/**
 * L'état **dérivé** d'une boîte : un consentement révoqué (ou expiré) prime sur tout le reste, puis une
 * désactivation humaine. Aucun état n'est stocké « à la main » sans un fait qui le justifie.
 */
export function deriveState(args: {
  disabledAt: string | null;
  lastAuthError: string | null;
}): MailAccountState {
  if (args.lastAuthError !== null && args.lastAuthError.length > 0) return "reauth_required";
  if (args.disabledAt !== null) return "disabled";
  return "connected";
}

/** La boîte par défaut : celle qui est marquée, sinon la plus anciennement connectée (ordre stable). */
export function pickDefaultAccount<T extends { isDefault: boolean; connectedAt: string | null; id: string }>(
  accounts: readonly T[],
): T | null {
  if (accounts.length === 0) return null;
  const marquee = accounts.find((a) => a.isDefault);
  if (marquee) return marquee;
  const triees = [...accounts].sort((a, b) => {
    const da = a.connectedAt ?? "";
    const db = b.connectedAt ?? "";
    if (da === db) return a.id.localeCompare(b.id);
    return da < db ? -1 : 1;
  });
  return triees[0] ?? null;
}

/** Scopes réellement accordés par Google, lus sur la ligne de la boîte. */
export function grantedScopes(row: { scopes?: string | null }): string[] {
  return String(row.scopes ?? "").split(/\s+/).filter(Boolean);
}

/** Exige les scopes Google requis AVANT tout appel réseau : un consentement partiel est un refus actionnable. */
export function requireGrantedScopes(row: { scopes?: string | null; email?: string }, needed: string | string[]): void {
  const want = Array.isArray(needed) ? needed : [needed];
  const granted = new Set(grantedScopes(row));
  const missing = want.filter((s) => !granted.has(s));
  if (missing.length > 0) {
    throw new Error(
      `La boîte ${row.email ?? ""} n'a pas accordé ${missing.join(", ")} : reconnectez-la (Réglages → Messagerie → Reconnecter) en cochant toutes les cases Google, dont l'agenda.`,
    );
  }
}

/** Une phrase que la voix peut dire : elle nomme la boîte et son état, sans jargon. */
export function describeAccount(view: MailAccountView): string {
  const nom = view.label ? `${view.label} (${view.email})` : view.email;
  switch (view.state) {
    case "connected":
      return `${nom} est connectée.`;
    case "reauth_required":
      return `${nom} demande une nouvelle autorisation : le consentement Google a expiré ou a été révoqué. Ouvre Réglages, section Messagerie, pour la renouveler.`;
    case "disabled":
      return `${nom} est désactivée.`;
  }
}
