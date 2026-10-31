/**
 * Feature 013 (P048) — magasin d'état de session (client).
 *
 * Source de vérité : le SERVEUR. Le client ne déduit jamais une identité d'un cookie
 * ou d'un stockage local ; il relit `GET /api/session` après chaque action.
 *
 * Pas de `persist` : un état d'authentification ne se réhydrate pas depuis
 * `localStorage` (il serait falsifiable et pourrait survivre à une révocation).
 *
 * `epoch` est le signal d'invalidation consommé par les panneaux de missions : il
 * change quand le couple identité/raison change, à chaque déconnexion, et dès qu'une
 * session pourtant authentifiée devient illisible. Les panneaux vident alors leur
 * contenu au lieu d'afficher les données d'une identité qui n'est plus la bonne.
 */
import { create } from "zustand";
import type { SessionState } from "./session-state";
import type { SessionClientError } from "./sessionClient";
import { activateDemo, deactivateDemo, loginReal, logoutReal, readSessionState, registerFirstOperator } from "./sessionClient";

export type SessionStatus = "idle" | "loading" | "ready" | "unknown" | "error";

/** Sondage de cohérence : détecte l'expiration et la révocation depuis un autre onglet. */
export const SESSION_POLL_INTERVAL_MS = 60_000;

export interface SessionActionResult {
  ok: boolean;
  /** Message SERVEUR, jamais reformulé. */
  message?: string;
}

interface SessionStore {
  status: SessionStatus;
  state: SessionState | null;
  error: SessionClientError | null;
  epoch: number;
  refresh: () => Promise<void>;
  login: (email: string, password: string) => Promise<SessionActionResult>;
  register: (email: string, password: string) => Promise<SessionActionResult>;
  logout: () => Promise<SessionActionResult>;
  activateDemo: () => Promise<SessionActionResult>;
  reset: () => void;
}

/** Signature de visibilité : deux états de même signature montrent la même chose. */
function identitySignature(state: SessionState | null): string {
  if (!state) return "∅";
  return [
    state.authenticated ? "1" : "0",
    state.mode,
    state.principal?.label ?? "-",
    state.tenant?.slug ?? "-",
    state.reason ?? "-",
  ].join("|");
}

let pollTimer: ReturnType<typeof setInterval> | null = null;
let refreshing = false;

function stopPolling(): void {
  if (pollTimer !== null) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function syncPolling(authenticated: boolean): void {
  if (!authenticated) {
    stopPolling();
    return;
  }
  if (pollTimer !== null) return;
  pollTimer = setInterval(() => {
    void useSession.getState().refresh();
  }, SESSION_POLL_INTERVAL_MS);
  // En environnement node (tests) on ne bloque pas la sortie du processus.
  (pollTimer as unknown as { unref?: () => void }).unref?.();
}

export const useSession = create<SessionStore>()((set, get) => ({
  status: "idle",
  state: null,
  error: null,
  epoch: 0,

  /** Relit l'état côté serveur. Un échec de lecture ne devient JAMAIS « déconnecté ». */
  refresh: async () => {
    if (refreshing) return;
    refreshing = true;
    const previousAuthenticated = get().state?.authenticated === true;
    set({ status: "loading" });
    try {
      const res = await readSessionState();
      if (res.ok) {
        const changed = identitySignature(get().state) !== identitySignature(res.data);
        set({
          status: "ready",
          state: res.data,
          error: null,
          epoch: changed ? get().epoch + 1 : get().epoch,
        });
        syncPolling(res.data.authenticated);
        return;
      }
      // Illisible ou injoignable : ni connecté, ni « non connecté » → état inconnu.
      stopPolling();
      set({
        status: "unknown",
        state: null,
        error: res.error,
        epoch: previousAuthenticated ? get().epoch + 1 : get().epoch,
      });
    } finally {
      refreshing = false;
    }
  },

  /**
   * Connexion réelle. Garde anti-double-soumission, message serveur rendu tel quel,
   * et aucune trace du mot de passe au-delà de l'appel.
   */
  login: async (email, password) => {
    if (get().status === "loading") {
      return { ok: false, message: "Une requête de session est déjà en cours." };
    }
    const previous = get().state;
    set({ status: "loading", error: null });
    const res = await loginReal(email, password);
    if (!res.ok) {
      set({ status: previous ? "ready" : "idle", state: previous, error: res.error });
      return { ok: false, message: res.error.message };
    }
    await get().refresh();
    const failure = get().error;
    if (failure) return { ok: false, message: failure.message };
    return { ok: true };
  },

  /**
   * Amorçage du PREMIER compte opérateur (013bis). Ce magasin ne pré-juge pas
   * l'ouverture : le serveur est seul juge (aucun compte + réseau autorisé), son refus
   * est rendu tel quel, et l'état est relu après succès — jamais déduit du 201.
   */
  register: async (email, password) => {
    if (get().status === "loading") {
      return { ok: false, message: "Une requête de session est déjà en cours." };
    }
    const previous = get().state;
    set({ status: "loading", error: null });
    const res = await registerFirstOperator(email, password);
    if (!res.ok) {
      set({ status: previous ? "ready" : "idle", state: previous, error: res.error });
      return { ok: false, message: res.error.message };
    }
    await get().refresh();
    const failure = get().error;
    if (failure) return { ok: false, message: failure.message };
    return { ok: true };
  },

  /** Déconnexion : route choisie selon le mode, puis RELECTURE serveur systématique. */
  logout: async () => {
    const mode = get().state?.mode ?? "none";
    set({ status: "loading" });
    const res = mode === "demo" ? await deactivateDemo() : await logoutReal();
    await get().refresh();
    set({ epoch: get().epoch + 1 });
    if (!res.ok) {
      set({ error: res.error });
      return { ok: false, message: res.error.message };
    }
    return { ok: true };
  },

  /** Activation de la démo : refusée côté client si le serveur l'a déclarée indisponible. */
  activateDemo: async () => {
    const demo = get().state?.capabilities.demo;
    if (demo && demo.available === false) {
      return { ok: false, message: demo.reason ?? "Mode démonstration indisponible." };
    }
    const res = await activateDemo();
    if (!res.ok) {
      set({ error: res.error });
      return { ok: false, message: res.error.message };
    }
    await get().refresh();
    return { ok: true };
  },

  /** Remise à zéro (démontage, tests) : arrête le sondage et invalide la visibilité. */
  reset: () => {
    stopPolling();
    set({ status: "idle", state: null, error: null, epoch: get().epoch + 1 });
  },
}));
