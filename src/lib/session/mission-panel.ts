/**
 * Feature 013 (P048) — états d'un panneau de missions (PUR).
 *
 * Le défaut d'origine : une liste vide, une erreur réseau et un refus d'accès
 * aboutissaient tous au même écran. L'utilisateur ne savait pas si « il n'y a rien »
 * ou si « on ne lui montre rien ». Quatre états distincts, jamais confondus :
 *
 *   loading      — la lecture est en cours
 *   unauthorized — le runtime demande une session (401/403)
 *   unavailable  — le runtime ne peut pas répondre (503, réseau, inconnu)
 *   empty        — le runtime a répondu et il n'y a VRAIMENT rien
 *   data         — des éléments, avec l'indication de troncature si besoin
 *
 * Règle : une erreur ne produit JAMAIS `empty`. Seul un succès avec 0 élément le fait.
 */

export type PanelState<T> =
  | { kind: "loading" }
  | { kind: "unauthorized" }
  | { kind: "unavailable"; code: string; message: string }
  | { kind: "empty" }
  | { kind: "data"; items: T[]; count: number; truncated: boolean };

export interface PanelErrorFacts {
  status: number;
  code: string;
  message: string;
}

/** Extrait les faits d'une erreur quelconque (client gouverné, TypeError réseau, Error nue). */
export function panelErrorFacts(error: unknown): PanelErrorFacts {
  if (typeof error === "object" && error !== null) {
    const record = error as Record<string, unknown>;
    const status = typeof record.status === "number" ? record.status : 0;
    const code = typeof record.code === "string" && record.code.trim() !== "" ? record.code : "unknown";
    const message =
      typeof record.message === "string" && record.message.trim() !== ""
        ? record.message
        : "Le runtime n'a pas répondu.";
    return { status, code, message };
  }
  return { status: 0, code: "unknown", message: "Le runtime n'a pas répondu." };
}

/** Traduit une erreur en état d'écran. Ne renvoie jamais `empty`. */
export function panelStateFromError<T>(error: unknown): PanelState<T> {
  const { status, code, message } = panelErrorFacts(error);
  if (status === 401 || status === 403) return { kind: "unauthorized" };
  // 503, panne réseau (status 0 / code "network"), capacité absente : indisponible.
  return { kind: "unavailable", code: code === "network" && status === 0 ? "network" : code, message };
}

/** Construit l'état à partir d'un succès serveur. `count` = éléments effectivement rendus. */
export function panelStateFromResult<T>(items: T[], count: number, limit: number): PanelState<T> {
  if (items.length === 0) return { kind: "empty" };
  return { kind: "data", items, count, truncated: count >= limit };
}

export interface PanelCopy {
  title: string;
  detail: string | null;
}

/** Libellés français des états (aucune reformulation d'un message serveur). */
export function panelCopy<T>(state: PanelState<T>): PanelCopy {
  switch (state.kind) {
    case "loading":
      return { title: "Chargement…", detail: null };
    case "unauthorized":
      return { title: "Session requise", detail: "Ouvrez le panneau de session pour vous connecter." };
    case "unavailable":
      return { title: "Runtime indisponible", detail: state.message };
    case "empty":
      return { title: "Aucune mission", detail: "Le runtime a répondu : il n'y a rien à afficher." };
    case "data":
      return { title: "Missions", detail: null };
  }
}

/** Mention de troncature, uniquement quand la page est pleine. */
export function truncationLabel(count: number, limit: number): string | null {
  if (count < limit) return null;
  return `affichage limité à ${limit}`;
}
