/**
 * Feature 016 — contrats d'entrée du CRM (module PUR, sans I/O).
 *
 * Ce fichier ne décide que d'une chose : ce qu'un client a le DROIT de proposer.
 * Aucune notion de tenant, aucun identifiant d'appartenance : le tenant vient de la
 * session résolue et le dépôt l'impose comme premier argument. Un `tenantId` dans le
 * corps serait ignoré par construction, faute d'être lu quelque part.
 *
 * Les champs vides sont NORMALISÉS plutôt que refusés : une zone de formulaire laissée
 * vide vaut « pas de valeur » (`null`), pas une erreur de validation. Les fonctions de
 * normalisation sont exportées pour que le dépôt applique exactement la même règle.
 */
import { z } from "zod";
import {
  CONTACT_STATUSES,
  DEAL_STAGES,
  MAX_AMOUNT_CENTS,
  isIsoDate,
} from "./pipeline";

export const CONTACT_NAME_MAX = 150;
export const CONTACT_COMPANY_MAX = 150;
export const CONTACT_EMAIL_MAX = 200;
export const CONTACT_PHONE_MAX = 40;
export const CONTACT_NOTES_MAX = 2000;
export const DEAL_TITLE_MAX = 200;
export const DEAL_NOTES_MAX = 2000;

/**
 * Le refus d'une étape inconnue nomme la borne, pas seulement le champ : `specs/044`
 * (C-123) ajoute trois paliers de veille et une issue, et un visiteur qui propose
 * `relance_4` doit lire **pourquoi** ce n'est pas une étape.
 */
export const STAGE_ENUM_MESSAGE = `Étape de pipeline inconnue : le pipeline est borné à ${DEAL_STAGES.length} étapes (dont la veille « relance_1..3 »).`;

/**
 * Devises acceptées. Liste volontairement bornée : on ne prétend pas suivre une
 * devise qu'on ne saurait pas afficher, et le total du pipeline ne mélange jamais
 * deux devises (`buildPipelineView`).
 */
export const CURRENCIES = ["EUR", "USD", "GBP", "CHF", "CAD"] as const;
export type Currency = (typeof CURRENCIES)[number];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Trim, minuscules, chaîne vide → `null`. Un e-mail est comparé sans casse. */
export function normalizeEmail(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim().toLowerCase();
  return trimmed.length === 0 ? null : trimmed;
}

/** Trim, chaîne vide → `null` — pour société, téléphone, notes. */
export function normalizeOptionalText(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/** Date `AAAA-MM-JJ` ou `null`. Refuse un jour inexistant (`2026-02-30`). */
export function normalizeIsoDate(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

const EmailField = z
  .string()
  .max(CONTACT_EMAIL_MAX, "Adresse e-mail trop longue.")
  .nullable()
  .optional()
  .refine((v) => v == null || v.trim() === "" || EMAIL_RE.test(v.trim()), {
    message: "Adresse e-mail invalide.",
  });

const IsoDateField = z
  .string()
  .nullable()
  .optional()
  .refine((v) => v == null || v.trim() === "" || isIsoDate(v.trim()), {
    message: "Date attendue au format AAAA-MM-JJ (jour réel).",
  });

// Entier de centimes : un flottant est refusé explicitement, pas arrondi en silence.
const AmountField = z
  .number()
  .int("Le montant doit être un entier de centimes.")
  .min(0, "Le montant ne peut pas être négatif.")
  .max(MAX_AMOUNT_CENTS, "Montant au-delà de la borne autorisée.");

const ProjectIdField = z.string().uuid("ID d'espace invalide.").nullish();

export const ContactCreateInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Le nom du contact est requis.")
    .max(CONTACT_NAME_MAX, "Nom trop long."),
  company: z.string().trim().max(CONTACT_COMPANY_MAX, "Société trop longue.").nullish(),
  email: EmailField,
  phone: z.string().trim().max(CONTACT_PHONE_MAX, "Téléphone trop long.").nullish(),
  status: z.enum(CONTACT_STATUSES).optional(),
  notes: z.string().trim().max(CONTACT_NOTES_MAX, "Notes trop longues.").nullish(),
  projectId: ProjectIdField,
});
export type ContactCreateInput = z.infer<typeof ContactCreateInputSchema>;

/**
 * Modification d'un contact. Tous les champs sont facultatifs, mais un corps VIDE est
 * refusé : écrire une mise à jour qui ne modifie rien ferait croire à un succès.
 */
export const ContactUpdateInputSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Le nom du contact est requis.")
      .max(CONTACT_NAME_MAX, "Nom trop long.")
      .optional(),
    company: z.string().trim().max(CONTACT_COMPANY_MAX, "Société trop longue.").nullable().optional(),
    email: EmailField,
    phone: z.string().trim().max(CONTACT_PHONE_MAX, "Téléphone trop long.").nullable().optional(),
    status: z.enum(CONTACT_STATUSES).optional(),
    notes: z.string().trim().max(CONTACT_NOTES_MAX, "Notes trop longues.").nullable().optional(),
    projectId: ProjectIdField,
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Aucun champ à mettre à jour." });
export type ContactUpdateInput = z.infer<typeof ContactUpdateInputSchema>;

/**
 * Création d'une affaire. `contactId` est OBLIGATOIRE : une affaire sans contact n'a
 * pas de sens commercial, et la clé composite `(tenant_id, contact_id)` le rend de
 * toute façon inreprésentable en base.
 */
export const DealCreateInputSchema = z.object({
  contactId: z.string().uuid("Contact invalide."),
  title: z
    .string()
    .trim()
    .min(1, "Le titre de l'affaire est requis.")
    .max(DEAL_TITLE_MAX, "Titre trop long."),
  amountCents: AmountField.optional(),
  currency: z.enum(CURRENCIES).optional(),
  stage: z.enum(DEAL_STAGES, { message: STAGE_ENUM_MESSAGE }).optional(),
  expectedCloseDate: IsoDateField,
  notes: z.string().trim().max(DEAL_NOTES_MAX, "Notes trop longues.").nullish(),
  projectId: ProjectIdField,
});
export type DealCreateInput = z.infer<typeof DealCreateInputSchema>;

/**
 * Modification d'une affaire. `stage` passe par `canTransition` dans le dépôt : le
 * contrat valide la FORME de l'étape, la règle de progression est appliquée plus loin.
 */
export const DealUpdateInputSchema = z
  .object({
    contactId: z.string().uuid("Contact invalide.").optional(),
    title: z
      .string()
      .trim()
      .min(1, "Le titre de l'affaire est requis.")
      .max(DEAL_TITLE_MAX, "Titre trop long.")
      .optional(),
    amountCents: AmountField.optional(),
    currency: z.enum(CURRENCIES).optional(),
    stage: z.enum(DEAL_STAGES, { message: STAGE_ENUM_MESSAGE }).optional(),
    expectedCloseDate: IsoDateField,
    notes: z.string().trim().max(DEAL_NOTES_MAX, "Notes trop longues.").nullable().optional(),
    projectId: ProjectIdField,
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Aucun champ à mettre à jour." });
export type DealUpdateInput = z.infer<typeof DealUpdateInputSchema>;
