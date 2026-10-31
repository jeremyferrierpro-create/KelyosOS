/**
 * Feature 021 / P056 — les contrats D'ENTRÉE de la route gouvernée (module PUR).
 *
 * CE QUE CE FICHIER DÉCIDE, et rien d'autre : quelles clés un client a le droit de proposer.
 * Deux choix y sont écrits parce qu'ils sont tous les deux contestables :
 *
 * 1. `horizonDays` est `z.unknown()`, PAS un nombre borné en zod. La borne n'appartient pas au
 *    contrat HTTP, elle appartient à `resolveHorizonDays` (`limits.ts`), qui est LE juge : un
 *    second encodage de `1..30` ici serait une seconde autorité pouvant contredire la première —
 *    exactement ce que FR-006 (« les bornes en un seul endroit ») interdit. Ce que le schéma tient
 *    donc est l'EXISTENCE des clés, pas leur valeur.
 *
 * 2. Les objets sont NON stricts (défaut zod) : une clé inconnue est **strippée**, pas refusée.
 *    `tenantId`, `principalId`, `scopes`, `state`, `revokedAt` envoyés par un client ne disparaissent
 *    pas dans un message d'erreur — ils n'atteignent tout simplement pas le dépôt (FR-012). Un
 *    `.strict()` aurait le même effet de sécurité et casserait en plus un client ancien pour une
 *    clé que le serveur n'a jamais lue ; le précédent du dépôt (`erp-input.ts`, `production-input.ts`)
 *    est le strip, et deux contrats d'entrée qui se contredisent sur ce point seraient un défaut.
 *
 * Module PUR : `zod` seulement, aucun import de la base, aucune date système.
 */
import { z } from "zod";

/** Corps de `POST /api/notifications` (scan). Une clé hors de cette liste n'est pas lue. */
export const NotificationScanSchema = z.object({
  horizonDays: z.unknown().optional(),
});
export type NotificationScanBody = z.infer<typeof NotificationScanSchema>;

/**
 * Corps de `PATCH /api/notifications/[id]` (geste humain). Deux gestes, fermés : le troisième
 * verbe possible — effacer — n'existe pas, parce que ce feature n'efface rien (`revoked_at` et
 * `dismissed_at` restent relisibles, FR-009).
 */
export const NotificationGestureSchema = z.object({
  action: z.enum(["read", "dismiss"]),
});
export type NotificationGesture = z.infer<typeof NotificationGestureSchema>["action"];

/**
 * Les verbes HTTP que la route expose, et ceux qu'elle n'expose PAS. Déclaré comme une constante
 * importable parce qu'un contrat « les verbes absents sont déclarés absents » (T024) ne se prouve
 * pas en prose : le test compare cette liste aux fonctions exportées par le module de route.
 */
export const NOTIFICATION_VERBS = {
  collection: ["GET", "POST"] as const,
  item: ["PATCH"] as const,
  /** `DELETE` est absent VOLONTAIREMENT : aucune voie du produit n'efface une alerte. */
  absent: ["DELETE", "PUT"] as const,
};
