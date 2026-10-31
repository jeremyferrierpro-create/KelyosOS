/**
 * Feature 022 (P057) — les contrats D'ENTRÉE de la route gouvernée (module PUR).
 *
 * Ce fichier décide QUOI un client a le droit de proposer, et rien d'autre. Trois choix y sont
 * écrits parce qu'ils sont contestables :
 *
 * 1. `windowMs` est `z.unknown()` : la borne appartient à `resolveDecisionWindowMs` (`limits.ts`),
 *    qui est LE juge. Un `z.number().min(300000).max(...)` ici serait une SECONDE autorité pouvant
 *    contredire la première — exactement ce que FR-004 interdit.
 *
 * 2. **Aucune adresse, aucun nom, aucun objet, aucun corps** dans le corps de `POST /api/mail` :
 *    le destinataire vient du contact du devis, le texte vient de `message.ts`. Une adresse libre
 *    transformerait le cockpit en relais ouvert (D4), et un objet libre rouvrirait l'injection
 *    d'en-têtes par un champ que la base refuserait ensuite — mieux vaut ne pas l'accepter du tout.
 *    Seul `documentId` est proposable, et il est relu en base sous le tenant de la session.
 *
 * 3. Les objets sont NON stricts (défaut zod) : une clé inconnue est **strippée**, pas refusée.
 *    `tenantId`, `principalId`, `to`, `from`, `state` envoyés par un client n'atteignent pas le
 *    dépôt. C'est le précédent du dépôt (`erp-input.ts`, `production-input.ts`, `notifications-input.ts`) :
 *    deux contrats d'entrée qui se contrediraient sur ce point seraient un défaut.
 *
 * Module PUR : `zod` seulement, aucun import de la base, aucune horloge.
 */
import { z } from 'zod';

/** Corps de `POST /api/mail` (composer depuis un devis). Une clé hors de cette liste n'est pas lue. */
export const MailComposeSchema = z.object({
  documentId: z.string().uuid(),
  windowMs: z.unknown().optional(),
});
export type MailComposeBody = z.infer<typeof MailComposeSchema>;

/**
 * Corps de `PATCH /api/mail/[id]` : la décision humaine. Deux gestes, fermés. Il n'existe
 * volontairement ni « annuler », ni « renvoyer » : annuler effacerait le récit, et renvoyer est une
 * NOUVELLE demande.
 */
export const MailDecisionSchema = z.object({
  action: z.enum(['approve', 'reject']),
});
export type MailDecision = z.infer<typeof MailDecisionSchema>['action'];

/**
 * Les verbes HTTP exposés, et ceux qui ne le sont PAS. Déclaré importable parce qu'un contrat
 * « les verbes absents sont déclarés absents » ne se prouve pas en prose : le test de contrat
 * compare cette liste aux fonctions réellement exportées par les modules de route.
 */
export const MAIL_ROUTE_VERBS = {
  collection: ['GET', 'POST'] as const,
  item: ['PATCH'] as const,
  dispatch: ['POST'] as const,
  /** `DELETE` et `PUT` sont absents VOLONTAIREMENT : aucune voie n'efface ni ne remplace un message. */
  absent: ['DELETE', 'PUT'] as const,
};
