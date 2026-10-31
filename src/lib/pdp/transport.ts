/**
 * PDP — le **contrat de transport** (module PUR, sans I/O). C'est la « préparation » demandée :
 * une couture typée, pas une implémentation qui ferait sembl.
 *
 * Aujourd'hui, Kelyos sait ÉMETTRE un Factur-X (PDF/A-3 + XML CII) et le rendre téléchargeable.
 * Le dépôt chez une Plateforme de Dématérialisation Partenaire, lui, exige une immatriculation
 * réelle et un compte bancaire compatible que Kelyos n'a pas encore (voir `readiness.ts`). Ce
 * fichier pose donc la SEULE chose honnête : l'interface vers laquelle le reste branchera le jour
 * venu, et une implémentation volontairement inerte qui refuse au lieu d'inventer un envoi.
 *
 * Règle de gouvernance reprise ailleurs dans le projet : **un refus est un objet nommé**. Ici,
 * `pdp_not_configured`. Aucun `fetch`, aucun secret, aucun identifiant de plateforme codé en dur :
 * appeler ce transport ne peut PAS produire de faux positif « transmis ».
 */
import { refusal, type Guarded } from "@/lib/fiscal/refusal";

/** Ce qu'une PDP reçoit pour une facture : le conteneur déjà émis, pas une re-création du modèle. */
export interface PdpSubmission {
  /** Identifiant interne du document émis (UUID `erp_documents`). */
  documentId: string;
  /** Numéro opposable porté sur la facture. */
  documentNumber: string;
  /** Conteneur Factur-X déjà rendu, en octets. Le transport ne le fabrique pas, il le DÉPOSE. */
  payload: Uint8Array;
  /** Schéma d'adresse électronique du destinataire, si connue (point d'échange). */
  electronicScheme?: string | null;
  electronicValue?: string | null;
}

/** Ce qu'une PDP renvoie une fois la pièce acceptée — un reçu, jamais un simple `true`. */
export interface PdpReceipt {
  /** Identifiant de dépôt attribué par la plateforme. */
  depositionId: string;
  /** Horodatage ISO du dépôt, tel que la plateforme l'a signé. */
  depositedAt: string;
  /** Statut brut renvoyé par la PDP (acceptée, en attente, rejetée) — le tiers reste seul juge. */
  status: string;
}

/** La couture unique. Une implémentation réelle n'ajoutera RIEN au reste du code : elle IMPLÉMENTE ceci. */
export interface PdpTransport {
  /** Le nom de la plateforme, pour que l'écran puisse dire OÙ irait une facture. */
  readonly provider: string;
  /** Dépose une facture émise. Échoue en nommant le motif (`pdp_not_configured` tant qu'aucun branchement). */
  submit(submission: PdpSubmission): Promise<Guarded<PdpReceipt>>;
}

/**
 * L'implémentation d'aujourd'hui : volontairement inerte. Elle matérialise le contrat sans jamais
 * prétendre transporter. Brancher une vraie PDP = fournir un autre objet respectant `PdpTransport`,
 * et le rendre conditionnel au verdict `ready` de `readiness.ts`.
 */
export const notConfiguredPdpTransport: PdpTransport = {
  provider: "aucune",
  // Aucune soumission n'est transportée : le paramètre est volontairement absent (rien ne passe).
  async submit(): Promise<Guarded<PdpReceipt>> {
    return refusal("pdp_not_configured", ["pdp_choice", "registration", "bank"], []);
  },
};
