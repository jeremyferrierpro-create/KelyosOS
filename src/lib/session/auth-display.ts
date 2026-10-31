/**
 * KelyOS — libellé PRODUIT des messages d'échec d'authentification (module PUR).
 *
 * Écart mesuré en navigateur (30/10/2026) : cinq écrans gouvernés (Espaces, CRM,
 * Facturation, Production, Audit de mission) rendaient le message TECHNIQUE brut du
 * noyau — « Jeton d'accès requis. » — là où l'opérateur doit lire ce qu'il doit FAIRE.
 *
 * Ce module est purement une TRADUCTION D'AFFICHAGE. Il ne décide d'aucune autorisation
 * et n'affaiblit aucune règle :
 *   - seuls les messages d'authentification **connus et fermés** produits par
 *     `resolveAuth` sont remplacés ;
 *   - tout AUTRE message serveur (un 409 de conflit d'état, un 403 de portée, un motif
 *     comptable) passe **tel quel** : ces messages sont contractuels et l'écran ne les
 *     réécrit jamais ;
 *   - aucune matière secrète n'est introduite : le libellé renvoie vers la barre de
 *     menus, jamais vers un jeton.
 */
import { reasonOfAuthenticationFailure } from "./session-state";

/**
 * Table fermée message-noyau → consigne produit. L'ordre importe : la première
 * sous-chaîne reconnue gagne. Les clefs `match` sont les textes EXACTS émis par
 * `src/lib/kernel/auth.ts` (`resolveAuth`) — on ne traduit que ce qu'on est sûr de
 * reconnaître, on n'invente jamais une catégorie.
 */
const AUTH_MESSAGE_LABELS: ReadonlyArray<{ readonly match: string; readonly label: string }> = [
  {
    match: "Jeton d'accès requis",
    label: "Session requise — ouvrez une session dans la barre de menus (bouton « Non connecté », en haut à droite).",
  },
  { match: "Session expirée", label: "Session expirée — reconnectez-vous dans la barre de menus." },
  { match: "Session révoquée", label: "Session révoquée — reconnectez-vous dans la barre de menus." },
  { match: "Session invalide", label: "Session non reconnue — reconnectez-vous dans la barre de menus." },
  { match: "Identité irrésolue", label: "Session non reconnue — reconnectez-vous dans la barre de menus." },
  {
    match: "Authentification du runtime non configurée",
    label: "Authentification indisponible sur ce serveur (secret du runtime manquant).",
  },
  {
    match: "Persistance du runtime indisponible",
    label: "Service indisponible : la base de données du runtime n'est pas joignable.",
  },
];

/**
 * Renvoie le libellé produit si `message` est un échec d'authentification connu,
 * sinon `null` (l'appelant garde alors le message serveur intact). La décision
 * « est-ce un échec d'authentification ? » s'appuie sur le même mappeur fermé que la
 * projection d'état (`reasonOfAuthenticationFailure`) — une seule source de vérité.
 */
export function authMessageLabel(message: unknown): string | null {
  const text = typeof message === "string" ? message.trim() : "";
  if (!text) return null;
  // Motif « générique » (not_authenticated) = message inconnu du noyau : on ne le
  // reformule pas, on le laisse passer tel quel.
  if (reasonOfAuthenticationFailure(text) === "not_authenticated") return null;
  const hit = AUTH_MESSAGE_LABELS.find((entry) => text.includes(entry.match));
  return hit ? hit.label : null;
}

/**
 * Message DESTINÉ À L'ÉCRAN : le libellé produit si c'est un échec d'authentification
 * connu, sinon la chaîne d'origine intacte (409/403/motifs métier restent contractuels).
 */
export function displayServerMessage(message: unknown): string {
  return authMessageLabel(message) ?? (typeof message === "string" ? message : String(message ?? ""));
}
