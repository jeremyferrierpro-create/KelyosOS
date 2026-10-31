/**
 * Feature 013 (P048) — modèle de vue de la session (PUR).
 *
 * Aucun import React, aucun accès réseau : tout ce qui décide de ce que l'utilisateur
 * LIT est ici et se teste en environnement `node`. `SessionMenu.tsx` ne fait que
 * rendre ces structures — il ne décide de rien.
 *
 * Règle cardinale : une lecture impossible produit « État inconnu », JAMAIS
 * « Non connecté ». Confondre les deux ferait croire à une déconnexion réelle.
 */
import type { AnonymousReason, SessionState } from "./session-state";

export type SessionViewStatus = "idle" | "loading" | "ready" | "unknown" | "error";

export type SessionIndicatorTone = "anonymous" | "real" | "demo" | "unknown";

export interface SessionIndicator {
  /** Étiquette courte affichée dans la barre de menus. */
  label: string;
  /** Suffixe de mode (`· réel`, `· démo`), vide pour l'anonyme. */
  modeLabel: string;
  tone: SessionIndicatorTone;
  /** Explication d'une ligne, jamais un message d'erreur brut du noyau. */
  hint: string;
}

export interface LoginFormView {
  canSubmit: boolean;
  /** Motif SERVEUR à afficher sous le bouton quand la soumission est impossible. */
  disabledReason: string | null;
  passwordHelp: string;
}

export interface DemoRowView {
  available: boolean;
  label: string;
  reason: string | null;
}

export interface IdentityRow {
  key: string;
  label: string;
  value: string;
}

/** Longueur de libellé affichable dans la barre (au-delà, ellipse). */
const LABEL_MAX = 18;

export function truncateLabel(label: string, max = LABEL_MAX): string {
  const clean = label.trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

/** Traduction des motifs d'anonymat — vocabulaire produit, jamais le message du noyau. */
export function anonymousReasonLabel(reason: AnonymousReason | null): string {
  switch (reason) {
    case "no_cookie":
      return "Aucune session présentée.";
    case "not_authenticated":
      return "Identifiants non fournis.";
    case "expired":
      return "Session expirée.";
    case "revoked":
      return "Session révoquée.";
    case "invalid":
      return "Jeton de session invalide.";
    case "unresolvable":
      return "Identité irrésolvable.";
    case "unavailable":
      return "Persistance du runtime indisponible.";
    default:
      return "Session absente.";
  }
}

export function sessionIndicator(state: SessionState | null, status: SessionViewStatus): SessionIndicator {
  if (status === "unknown" || (status === "error" && state === null)) {
    return {
      label: "État inconnu",
      modeLabel: "",
      tone: "unknown",
      hint: "Le runtime n'a pas pu être interrogé : ni connecté, ni déconnecté.",
    };
  }
  if (status === "loading" && state === null) {
    return { label: "Vérification…", modeLabel: "", tone: "unknown", hint: "Lecture de l'état de session." };
  }
  if (state === null || !state.authenticated) {
    return {
      label: "Non connecté",
      modeLabel: "",
      tone: "anonymous",
      hint: state === null ? "Connexion requise pour lire les missions." : anonymousReasonLabel(state.reason),
    };
  }
  const label = truncateLabel(state.principal?.label ?? "Session");
  if (state.mode === "demo") {
    return { label, modeLabel: "· démo", tone: "demo", hint: "Démonstration bornée : données de démonstration." };
  }
  return { label, modeLabel: "· réel", tone: "real", hint: "Session opérateur réelle." };
}

/** États de soumission du formulaire de connexion. */
export function loginFormView(state: SessionState | null, status: SessionViewStatus): LoginFormView {
  const login = state?.capabilities.login;
  const passwordHelp = "12 caractères minimum.";

  if (login && login.available === false) {
    // Le motif est celui du serveur, rendu tel quel (aucune reformulation).
    return { canSubmit: false, disabledReason: login.reason, passwordHelp };
  }
  if (status === "loading") {
    return { canSubmit: false, disabledReason: "Requête de session en cours…", passwordHelp };
  }
  if (state === null && status === "unknown") {
    // Capacités inconnues : on n'ouvre pas un formulaire qui échouerait en silence.
    return { canSubmit: false, disabledReason: "État de session inconnu : reconnectez le runtime.", passwordHelp };
  }
  return { canSubmit: true, disabledReason: null, passwordHelp };
}

/**
 * Ligne « Démonstration ». Fail-closed : tant que les capacités ne sont pas connues,
 * on n'expose PAS un bouton actif.
 */
export function demoRowView(state: SessionState | null): DemoRowView {
  const demo = state?.capabilities.demo;
  if (!demo) {
    return {
      available: false,
      label: "Indisponible",
      reason: "État de session inconnu : disponibilité de la démonstration non déterminée.",
    };
  }
  if (demo.available === false) {
    return { available: false, label: "Indisponible", reason: demo.reason };
  }
  return { available: true, label: "Activer la démonstration", reason: null };
}

/**
 * Lignes d'identité prêtes à afficher. Aucune valeur interne (identifiant de tenant,
 * de principal ou de session) n'y figure : uniquement ce que le serveur projette.
 */
export function identityRows(state: SessionState | null): IdentityRow[] {
  if (state === null) return [];
  if (!state.authenticated) {
    return [{ key: "reason", label: "Motif", value: anonymousReasonLabel(state.reason) }];
  }
  return [
    {
      key: "principal",
      label: "Identité",
      value: `${state.principal?.label ?? "—"} (${state.principal?.kind ?? "—"})`,
    },
    {
      key: "tenant",
      label: "Espace",
      value: state.tenant ? `${state.tenant.slug}${state.tenant.isDemo ? " · démo" : ""}` : "—",
    },
    { key: "scopes", label: "Portées", value: state.scopes.length > 0 ? state.scopes.join(", ") : "—" },
    // Valeur ISO brute : le composant la formate localement (fuseau de l'utilisateur).
    { key: "expiresAt", label: "Expire", value: state.expiresAt ?? "—" },
  ];
}

/** Saisie du formulaire d'amorçage (feature 013bis). Tout est injecté : aucune I/O ici. */
export interface RegisterFormInput {
  /** `null` = sonde non aboutie → formulaire masqué (fail-closed). */
  available: boolean | null;
  /** Motif serveur quand la porte est close. */
  reason: string | null;
  email: string;
  password: string;
  confirmation: string;
  submitting: boolean;
}

export interface RegisterFormView {
  visible: boolean;
  canSubmit: boolean;
  disabledReason: string | null;
  help: string;
}

/** Longueur minimale, alignée sur `REGISTER_MIN_PASSWORD_LENGTH` du serveur. */
const REGISTER_MIN = 12;

/**
 * Vue du formulaire d'amorçage du PREMIER compte.
 *
 * La visibilité suit STRICTEMENT la sonde serveur : `available` faux ou inconnu ⇒
 * formulaire masqué. Les règles locales (adresse, longueur, confirmation) évitent un
 * aller-retour inutile mais ne remplacent jamais le verdict du serveur — elles ne
 * l'élargissent jamais.
 */
export function registerFormView(input: RegisterFormInput): RegisterFormView {
  const help = "Compte propriétaire de cette instance : la création se referme définitivement après lui.";
  const visible = input.available === true;
  if (!visible) return { visible: false, canSubmit: false, disabledReason: input.reason, help };

  const email = input.email.trim();
  if (email === "") return { visible, canSubmit: false, disabledReason: "Adresse e-mail requise.", help };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { visible, canSubmit: false, disabledReason: "Adresse e-mail incomplète.", help };
  }
  if (input.password.length < REGISTER_MIN) {
    return { visible, canSubmit: false, disabledReason: `${REGISTER_MIN} caractères minimum.`, help };
  }
  if (input.confirmation !== input.password) {
    return { visible, canSubmit: false, disabledReason: "Les deux mots de passe diffèrent.", help };
  }
  if (input.submitting) return { visible, canSubmit: false, disabledReason: "Création en cours…", help };
  return { visible, canSubmit: true, disabledReason: null, help };
}
