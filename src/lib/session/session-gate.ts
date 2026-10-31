/**
 * KelyOS — porte de session pour l'EXÉCUTION (module PUR, sans aucune I/O).
 *
 * Écart mesuré en navigateur (30/10/2026) : les six voies d'exécution du cockpit
 * commençaient toutes par `POST /api/session`, qui ne fabrique qu'une session de
 * DÉMONSTRATION. Sans `KELYOS_DEMO_ENABLED` (la configuration par défaut hors
 * production), cette route répond 403 et **l'application devient inexécutable**, y
 * compris pour un opérateur réellement connecté : la session réelle n'était jamais
 * consultée. Ce module referme l'écart SANS affaiblir une seule règle :
 *
 *   1. le serveur reste seul juge de l'identité et des portées — ce module ne lit
 *      que la projection **assainie** déjà servie par `GET /api/session` ;
 *   2. une session réelle qui porte les portées requises est **utilisée telle quelle** :
 *      aucune émission de cookie, aucun élargissement, aucune dérivation ;
 *   3. le repli sur la démonstration n'intervient que si le serveur l'a **déclarée
 *      disponible** (`capabilities.demo.available`) — sinon c'est un refus nommé ;
 *   4. le refus énonce ce qui manque (portée par son nom, ou motif d'anonymat) et la
 *      voie d'entrée pour y remédier. Il n'invente jamais un droit.
 *
 * Le contenu du verrou est donc **décidé par des faits serveur**, pas par ce module.
 */
import type { SessionCapability, SessionMode, SessionState } from "./session-state";

/** Portées minimales d'une voie d'exécution gouvernée (le noyau les re-vérifie). */
export interface SessionGateRequirement {
  /** Voie en cause — sert au message et au test, jamais à une autorisation. */
  readonly action: string;
  readonly scopes: readonly string[];
}

export type SessionGate =
  | { readonly kind: "use-existing"; readonly mode: SessionMode }
  /** La démonstration est déclarée disponible et non ouverte : c'est la voie à prendre. */
  | { readonly kind: "activate-demo" }
  | { readonly kind: "refused"; readonly code: SessionRefusalCode; readonly message: string };

/** Codes de refus — fermés, pour que l'écran puisse les traduire sans comparer des phrases. */
export const SESSION_REFUSAL_CODES = ["session_required", "insufficient_scope", "state_unreadable"] as const;
export type SessionRefusalCode = (typeof SESSION_REFUSAL_CODES)[number];

/**
 * Traduction produit d'un motif d'anonymat, côté porte d'exécution. Volontairement
 * distincte de `anonymousReasonLabel` (celle-ci décrit un ÉTAT, celle-là prescrit une
 * ACTION) et sans dépendance d'affichage — ce module doit rester importable d'un script.
 */
export function sessionRequiredMessage(reason: unknown): string {
  const action = "Ouvrez une session dans la barre de menus (bouton « Non connecté », en haut à droite).";
  switch (reason) {
    case "expired":
      return `Session expirée. ${action}`;
    case "revoked":
      return `Session révoquée. ${action}`;
    case "invalid":
    case "unresolvable":
      return `Session non reconnue. ${action}`;
    case "unavailable":
      return "La session est indisponible : la persistance ou le secret du runtime manque côté serveur.";
    default:
      return `Aucune session présentée. ${action}`;
  }
}

/** Liste des portées manquantes, dans l'ordre demandé, sans doublon. */
export function missingScopesOf(granted: readonly string[], required: readonly string[]): string[] {
  const have = new Set(granted);
  return required.filter((s) => !have.has(s));
}

/**
 * Décide de la voie d'exécution depuis l'état de session SERVEUR.
 * `state === null` = état illisible : on ne confond jamais « illisible » et « déconnecté »,
 * et on n'émet pas de cookie de démonstration sur une lecture qui a échoué.
 */
export function decideSessionGate(state: SessionState | null, requirement: SessionGateRequirement): SessionGate {
  if (state === null) {
    return {
      kind: "refused",
      code: "state_unreadable",
      message: "L'état de session n'a pas pu être lu côté serveur — aucune exécution n'est déclenchée là-dessus.",
    };
  }

  if (state.authenticated) {
    const missing = missingScopesOf(state.scopes, requirement.scopes);
    if (missing.length === 0) return { kind: "use-existing", mode: state.mode };
    return {
      kind: "refused",
      code: "insufficient_scope",
      message:
        `Votre session (${state.mode === "demo" ? "démonstration" : "réelle"}) ne porte pas ` +
        `la portée ${missing.join(", ")} requise pour « ${requirement.action} ». ` +
        `Elle est accordée par l'administration du compte, jamais par l'application.`,
    };
  }

  const demo: SessionCapability | undefined = state.capabilities?.demo;
  if (demo?.available === true) return { kind: "activate-demo" };
  const why = demo?.reason?.trim() || "la démonstration n'est pas activée sur ce serveur";
  return {
    kind: "refused",
    code: "session_required",
    message: `Aucune session exploitable pour « ${requirement.action} » (${why}). ${sessionRequiredMessage(state.reason)}`,
  };
}
