/**
 * specs/043 (P067 / C-122) T018-T021 — les **contrats d'entrée** des routes de tarification.
 *
 * Même nature que `src/lib/erp/erp-input.ts` (le précédent mesuré) : ce fichier ne décide qu'une
 * chose, ce qu'un client a le **DROIT** de proposer. Trois clés y sont donc absentes par
 * construction — `tenantId` (il vient de la session et le dépôt l'impose en premier argument),
 * `number` (alloué par `nextVersionNumber`, jamais déclaré) et tout **total** : un chiffrage reçoit
 * `items`, pas `totalCents`. Le contrat ne refuse pas un total envoyé : il ne le **lit pas**, et le
 * test de T021 le prouve par l'écriture (`le dossier passé au dépôt porte le total du moteur`).
 *
 * Les bornes ne sont pas redessinées ici : les listes viennent de `refs.ts` (D-7, même vocabulaire
 * que `drizzle/0031`) et le plafond d'un `integer` de `money.ts` (`DB_INTEGER_MAX`). Une borne écrite
 * à deux endroits est une borne qui diverge.
 *
 * Le refus **sémantique** (une récurrence posée sur une prestation qui n'est pas annuelle, une carte
 * qu'on tente de modifier) est rendu ici par un `PricingError`, donc par un **422 nommé** — le 400
 * reste la forme invalide, le 422 reste le fond refusé (acquis `specs/046`, `unprocessable`).
 */
import { z } from "zod";

import { DB_INTEGER_MAX } from "@/lib/pricing/money";
import {
  PricingError,
  PAYMENT_TERM_CODES,
  RATE_KINDS,
  RATE_ROLE_CODES,
  RATE_UNITS,
  SERVICE_FAMILY_CODES,
  type RateUnit,
} from "@/lib/pricing/refs";

/** Une date au format de la colonne `date`, et **existante** (le `[)` d'une période ne pardonne pas un 31 juin). */
function champDate(nom: string) {
  return z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, `${nom} : date attendue au format AAAA-MM-JJ.`)
    .refine((v) => {
      const lue = new Date(`${v}T00:00:00Z`);
      return !Number.isNaN(lue.getTime()) && lue.toISOString().slice(0, 10) === v;
    }, `${nom} : cette date n'existe pas dans le calendrier.`);
}

/** `varchar(3)` + `CHECK ~ '^[A-Z]{3}$'` (`erp_price_versions_currency_chk`). */
const Devise = z.string().regex(/^[A-Z]{3}$/, "Une devise est un code de trois lettres majuscules.");

/** Un `integer` de centimes : entier, positif, sous le plafond de la colonne. */
const Centimes = z
  .number()
  .int("Un montant est un entier de centimes.")
  .min(0, "Un montant ne peut pas être négatif.")
  .max(DB_INTEGER_MAX, "Montant au-delà de la borne de la colonne `integer`.");

/** Centièmes d'unité (`quantity_hundredths > 0`, `erp_price_version_lines_quantity_chk`). */
const Centiemes = z
  .number()
  .int("Une quantité est un entier de centièmes d'unité.")
  .min(1, "Une quantité doit être strictement positive.")
  .max(DB_INTEGER_MAX, "Quantité au-delà de la borne de la colonne `integer`.");

/**
 * Les six familles de la liste fermée (D11) avec leur libellé. Une ligne de famille dans ce tenant
 * naît quand l'atelier **pose une marge** dessus : le `code` vient de la liste, le libellé aussi —
 * aucune des deux n'est laissée à l'imagination du client (`label` est `NOT NULL` en base).
 */
export const SERVICE_FAMILY_LABELS: Record<(typeof SERVICE_FAMILY_CODES)[number], string> = {
  web_build: "Création web",
  web_rework: "Reprise de site web",
  web_maintenance: "Maintenance web",
  training: "Formation",
  consulting: "Conseil",
  support: "Support",
};

/* ------------------------------------------------------------------ Réglages (T018) */

export const PricingSettingsPatchSchema = z.object({
  defaultCurrency: Devise.optional(),
  defaultPaymentTermCode: z.enum(PAYMENT_TERM_CODES).optional(),
  familyMargins: z
    .array(
      z.object({
        code: z.enum(SERVICE_FAMILY_CODES),
        // `erp_service_families_margin_chk` borne `BETWEEN 0 AND 9999` : 10 000 est **hors colonne**,
        // et `MARGIN_FULL_REFUSED` en dit la raison (`margin.ts`) — le contrat tient la borne.
        targetMarginBps: z
          .number()
          .int("Une marge cible est un entier de points de base.")
          .min(0, "Une marge cible ne peut pas être négative.")
          .max(9_999, "Une marge cible est un entier de 0 à 9 999 bps (`erp_service_families_margin_chk`)."),
      }),
    )
    .min(1, "Au moins une famille.")
    .max(SERVICE_FAMILY_CODES.length, "Une marge par famille de la liste fermée.")
    .optional(),
});
export type PricingSettingsPatchBody = z.infer<typeof PricingSettingsPatchSchema>;

/* ------------------------------------------------------------------ Cartes de taux (T019) */

/** Filtres de lecture des cartes : les mêmes clés de scope que `cardScopeKey`, plus une borne. */
export const RateCardQuerySchema = z.object({
  rateKind: z.enum(RATE_KINDS).optional(),
  familyCode: z.enum(SERVICE_FAMILY_CODES).optional(),
  roleCode: z.enum(RATE_ROLE_CODES).optional(),
  limit: z.coerce
    .number()
    .int("Limite entière.")
    .min(1, "Limite positive.")
    .max(100, "Au plus 100 cartes par lecture.")
    .optional(),
});

export const RateCardCreateSchema = z.object({
  rateKind: z.enum(RATE_KINDS),
  familyCode: z.enum(SERVICE_FAMILY_CODES),
  roleCode: z.enum(RATE_ROLE_CODES).nullish(),
  rateCents: Centimes,
  currency: Devise,
  unit: z.enum(RATE_UNITS),
  validFrom: champDate("validFrom"),
  validTo: champDate("validTo").nullable().optional(),
  note: z.string().trim().max(300, "Note trop longue (300 caractères).").nullish(),
});
export type RateCardCreateBody = z.infer<typeof RateCardCreateSchema>;

/**
 * **D-3bis**, rendu structurel : les seules clés qu'un `PATCH` sur une carte existante est admis à
 * porter. Le contrôle se fait **sur les clés**, avant toute lecture de la carte — `assertCardMutation`
 * (`rate-card.ts`) applique la même règle mais a besoin de la **ligne** existante, donc d'un SQL ;
 * or c'est précisément ce que T019 exige de prouver : un `PATCH { rateCents }` ne doit **jamais**
 * atteindre la base.
 */
export const RATE_CARD_PATCH_ADMIS = ["id", "validTo"] as const;

export const RateCardCloseSchema = z.object({
  id: z.string().uuid("Identifiant de carte invalide."),
  validTo: champDate("validTo"),
});
export type RateCardCloseBody = z.infer<typeof RateCardCloseSchema>;

export function assertCloseOnlyKeys(body: unknown): void {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return;
  const fautif = Object.keys(body).find((k) => !(RATE_CARD_PATCH_ADMIS as readonly string[]).includes(k));
  if (fautif !== undefined) {
    throw new PricingError("RATE_CARD_IMMUTABLE", "une carte de taux ne se modifie pas : la seule écriture admise est la clôture de `validTo`", {
      champ: fautif,
      admis: RATE_CARD_PATCH_ADMIS.join(", "),
      remplacement: "POST /api/settings/pricing/rate-cards avec une nouvelle valid_from",
    });
  }
}

/* ------------------------------------------------------------------ Prestations (T020) */

export const ServiceCreateSchema = z.object({
  code: z.string().trim().min(1, "Code requis.").max(60, "Code trop long (60 caractères)."),
  title: z.string().trim().min(1, "Titre requis.").max(200, "Titre trop long (200 caractères)."),
  familyCode: z.enum(SERVICE_FAMILY_CODES),
  unit: z.enum(RATE_UNITS),
  description: z.string().trim().max(1000, "Description trop longue (1 000 caractères).").nullish(),
  active: z.boolean().optional(),
  // La borne `1…10` est celle de `erp_services_recurrence_chk` ; le **sens** (une récurrence n'existe
  // que sur une prestation annuelle) est le refus sémantique de `assertRecurrenceCoherent`.
  recurrenceYears: z
    .number()
    .int("Une récurrence est un nombre entier d'années.")
    .min(1, "Une récurrence est d'au moins un an.")
    .max(10, "Une récurrence est d'au plus dix ans (`erp_services_recurrence_chk`).")
    .nullish(),
});
export type ServiceCreateBody = z.infer<typeof ServiceCreateSchema>;

/** Un `unit` de prestation vu comme la liste fermée (le contrat l'a déjà borné). */
export type ServiceUnit = RateUnit;

export function assertRecurrenceCoherent(entree: { unit: string; recurrenceYears?: number | null }): void {
  if (entree.recurrenceYears == null) return;
  if (entree.unit !== "year") {
    throw new PricingError(
      "PRICING_INPUT_INVALID",
      "une récurrence n'a de sens que sur une prestation annuelle : la prestation est facturée à l'unité choisie, pas à l'année",
      {
        champ: "recurrence_years",
        recu: String(entree.recurrenceYears),
        unite: entree.unit,
        contrainte: "erp_services_recurrence_chk",
        attendre: "unit = year",
      },
    );
  }
}

/* ------------------------------------------------------------------ Chiffrage (T021) */

export const MAX_ESTIMATE_LINES = 100;

export const EstimateInputSchema = z.object({
  at: champDate("at"),
  taxBps: z
    .number()
    .int("Le taux de TVA est un entier de points de base.")
    .min(0, "Un taux de TVA ne peut pas être négatif.")
    .max(10_000, "Un taux de TVA est un entier de 0 à 10 000 bps."),
  currency: Devise.optional(),
  dealId: z.string().uuid("Identifiant d'affaire invalide.").optional(),
  documentId: z.string().uuid("Identifiant de document invalide.").optional(),
  items: z
    .array(
      z.discriminatedUnion("kind", [
        z.object({
          kind: z.literal("service"),
          serviceId: z.string().uuid("Identifiant de prestation invalide."),
          quantityHundredths: Centiemes.optional(),
        }),
        z.object({
          kind: z.literal("custom"),
          description: z.string().trim().min(1, "Une ligne libre a un libellé.").max(500, "Libellé trop long (500 caractères)."),
          rateCents: Centimes,
          unit: z.enum(RATE_UNITS),
          quantityHundredths: Centiemes,
        }),
      ]),
    )
    .min(1, "Un chiffrage sans ligne n'est pas un devis à 0 : c'est une entrée incomplète.")
    .max(MAX_ESTIMATE_LINES, "Trop de lignes pour un chiffrage."),
});
export type EstimateInputBody = z.infer<typeof EstimateInputSchema>;
