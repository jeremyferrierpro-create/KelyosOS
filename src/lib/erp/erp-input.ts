/**
 * Feature 018 — contrats d'entrée de l'ERP (module PUR, sans I/O).
 *
 * Ce fichier ne décide qu'une chose : ce qu'un client a le DROIT de proposer. Sa forme est
 * donc plus parlante que ce qu'il contient — trois clés sont **absentes par construction** :
 *
 *   - `tenantId`   : le tenant vient de la session résolue, et le dépôt l'impose comme
 *                    premier argument ; une clé envoyée n'est pas refusée, elle n'existe
 *                    nulle part en aval (`mustParse` supprime l'inconnu) ;
 *   - `number`     : le numéro est alloué par la séquence du tenant. Le laisser dans le
 *                    contrat, ce serait laisser deux tenants (ou deux requêtes) se battre
 *                    pour le même numéro ;
 *   - `subtotalCents` / `taxCents` / `totalCents` — FR-004 : un total ne se déclare pas,
 *                    il se **recalcule** depuis les lignes par `computeDocumentTotals`.
 *
 * Les bornes ne sont pas recopiées ici : elles viennent de `money.ts`, `tax.ts`,
 * `schedule.ts` et `transitions.ts`. Une borne écrite à deux endroits est une borne qui
 * diverge, et la divergence se découvre sur une facture client.
 *
 * Les quantités et les montants n'entrent qu'en **entiers** (centièmes, centimes). La
 * conversion d'une saisie libre « 1,5 » ou « 1 200,00 » se fait côté écran, par les mêmes
 * fonctions que le serveur (`parseQuantityToHundredths`, `parseAmountToCents`) — le contrat
 * d'API n'accepte pas de flottant, et un `400` sur `1.5` vaut mieux qu'un arrondi silencieux.
 */
import { z } from "zod";
import { isIsoDate } from "@/lib/crm/pipeline";
import { CURRENCIES } from "@/lib/crm/crm-input";
import {
  MAX_DOCUMENT_LINES,
  MAX_QUANTITY_HUNDREDTHS,
  MAX_TOTAL_CENTS,
  MAX_UNIT_PRICE_CENTS,
} from "./money";
import { MAX_PAYMENT_TERM_DAYS, DEFAULT_PAYMENT_TERM_DAYS } from "./schedule";
import { DOC_KINDS, type DocKind } from "./numbering";
import { DOC_STATUSES } from "./transitions";

/** `varchar(500)` + `CHECK (char_length … BETWEEN 1 AND 500)` côté base. */
export const LINE_DESCRIPTION_MAX = 500;
export const DOCUMENT_NOTES_MAX = 2000;
export const PAYMENT_REFERENCE_MAX = 120;

/**
 * Nature de l'opération (mention obligatoire de la réforme) — liste fermée du
 * `CHECK` de la base (`erp_documents_operation_nature_chk`). Elle n'a AUCUNE valeur par défaut :
 * la garde d'émission (T015) refuse l'envoi tant qu'elle manque ; un défaut inventé serait
 * un défaut fiscal.
 */
export const OPERATION_NATURES = ["goods", "services", "mixed"] as const;
export type OperationNature = (typeof OPERATION_NATURES)[number];

/** Modes de règlement — liste fermée, comme la base (`erp_payments_method_chk`). */
export const PAYMENT_METHODS = ["card", "transfer", "cheque", "cash", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  card: "Carte",
  transfer: "Virement",
  cheque: "Chèque",
  cash: "Espèces",
  other: "Autre",
};

export function isPaymentMethod(value: unknown): value is PaymentMethod {
  return typeof value === "string" && (PAYMENT_METHODS as readonly string[]).includes(value);
}

export function paymentMethodLabel(method: string): string {
  return (PAYMENT_METHOD_LABELS as Record<string, string>)[method] ?? method;
}

/**
 * TVA à l'entrée : bornée, plus LISTÉE. La liste hexagonale fermée `{0,550,1000,2000}` est
 * remplacée par une borne d'arithmétique (0 à 10000 points de base) : le contrat juge la FORME
 * d'un nombre, le DÉPÔT juge l'APPARTENANCE au pack du vendeur (`ref_tax_rates`). Un taux qui
 * n'existe pas dans le pack reste refusé — mais jugé là où le pack est LISIBLE (la base), pas ici
 * où il ne peut pas l'être (module pur sans I/O). C'est la décision « fail-closed au dépôt ».
 */
export const MAX_TAX_BPS = 10000;

/** Types de référence documentaire (BG-13..24) — la liste fermée du `CHECK` de la migration 0025. */
export const REFERENCE_KINDS = [
  "order",
  "order_response",
  "contract",
  "sales_order",
  "project",
  "tender",
  "accounting_reference",
  "delivery_note",
  "receipt",
  "previous_invoice",
] as const;
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];

/** Une référence document (commande BT-17, contrat BT-1, projet BT-11, appel d'offres…). */
export const DocumentReferenceInputSchema = z.object({
  kind: z.enum(REFERENCE_KINDS, { message: "Type de référence document inconnu." }),
  value: z.string().trim().min(1, "La valeur de la référence est requise.").max(150, "Référence trop longue."),
  uri: z.string().trim().max(500, "URI trop longue.").nullish(),
});
export type DocumentReferenceInput = z.infer<typeof DocumentReferenceInputSchema>;

/**
 * Remise ou surtaxe (BG-20/21 au document, BG-27 à la ligne quand `lineIndex` est présent). La
 * BASE est soit un montant EN TIERS, soit un pourcentage — jamais les deux, jamais aucun (`CHECK`
 * de la base). Le montant n'est JAMAIS un total : c'est un fait déclaré, pas une somme recomptée.
 */
export const DocumentAllowanceInputSchema = z
  .object({
    kind: z.enum(["allowance", "charge"], { message: "Une remise (`allowance`) ou une surtaxe (`charge`)." }),
    amountCents: z
      .number()
      .int("Le montant de la remise doit être un entier de centimes.")
      .min(0, "Une remise ne peut pas être négative.")
      .max(MAX_TOTAL_CENTS, "Montant de remise au-delà de la borne autorisée.")
      .optional(),
    percentageBps: z
      .number()
      .int("Le pourcentage doit être un entier de points de base.")
      .min(0, "Un pourcentage de remise négatif n'a pas de sens.")
      .max(MAX_TAX_BPS, "Pourcentage au-delà de 100 %.")
      .optional(),
    taxBps: z
      .number()
      .int("Le taux de TVA de la remise doit être un entier de points de base.")
      .min(0, "Le taux de TVA ne peut pas être négatif.")
      .max(MAX_TAX_BPS, "Taux de TVA au-delà de la borne autorisée."),
    lineIndex: z
      .number()
      .int("Référence de ligne : entier.")
      .min(0, "Index de ligne invalide.")
      .optional(),
    reasonCode: z.string().trim().regex(/^[0-9A-Z]{1,3}$/, "Code motif : 1 à 3 caractères alphanumriques majuscules.").nullish(),
    reasonText: z.string().trim().max(150, "Motif trop long.").nullish(),
  })
  .refine((a) => (a.amountCents !== undefined) !== (a.percentageBps !== undefined), {
    message: "Une remise porte un montant EN TIERS ou un pourcentage, jamais les deux, jamais aucun.",
  });
export type DocumentAllowanceInput = z.infer<typeof DocumentAllowanceInputSchema>;

/**
 * Pièce jointe (BG-24). Le binaire vit dans `kernel_artifacts` (#25) ; ici SEULEMENT le descripteur.
 * `artifactId` référence un artefact du MÊME tenant — la route d'upload l'a posé avant.
 */
export const DocumentAttachmentInputSchema = z.object({
  code: z.string().trim().regex(/^[0-9A-Z]{1,3}$/, "Code pièce : 1 à 3 caractères alphanumriques majuscules.").nullish(),
  filename: z.string().trim().min(1, "Le nom de fichier est requis.").max(250, "Nom de fichier trop long."),
  description: z.string().trim().max(250, "Description trop longue.").nullish(),
  mimeType: z.string().trim().max(100, "Type MIME trop long.").nullish(),
  artifactId: z.string().uuid("Artefact invalide.").nullish(),
  sha256: z.string().trim().regex(/^[0-9a-f]{64}$/, "empreinte SHA-256 attendue (64 hexadécimales).").nullish(),
});
export type DocumentAttachmentInput = z.infer<typeof DocumentAttachmentInputSchema>;

/** Date `AAAA-MM-JJ` réelle, ou absence de date. Un format toléré n'est pas une date. */
const IsoDateField = z
  .string()
  .refine((v) => isIsoDate(v.trim()), { message: "Date attendue au format AAAA-MM-JJ (jour réel)." })
  .nullable()
  .optional();

const ProjectIdField = z.string().uuid("ID d'espace invalide.").nullish();

/**
 * Champs d'enrichissement du document (additif EN 16931, migration 0025) — communs à la création
 * et à la modification. Aucun n'est un total : la date de livraison, les conditions, l'escompte,
 * les pénalités et les collections typées restent des FAITS déclarés, jugés à l'émission.
 */
const DocumentEnrichmentFields = {
  operationNature: z.enum(OPERATION_NATURES, { message: "Nature d'opération inconnue : `goods`, `services` ou `mixed`." }).nullish(),
  deliveryDate: IsoDateField,
  deliveryPeriodStart: IsoDateField,
  deliveryPeriodEnd: IsoDateField,
  paymentTerms: z.string().trim().max(DOCUMENT_NOTES_MAX, "Conditions de paiement trop longues.").nullish(),
  discountTermsBps: z.number().int("Escompte : entier de points de base.").min(0).max(MAX_TAX_BPS, "Escompte au-delà de 100 %.").nullish(),
  discountDueDate: IsoDateField,
  latePaymentInterestBps: z.number().int("Intérêt de retard : entier de points de base.").min(0).max(MAX_TAX_BPS).nullish(),
  latePenaltyFlatCents: z.number().int("Pénalité forfaitaire : entier de centimes.").min(0).max(MAX_TOTAL_CENTS).nullish(),
  latePenaltyPercentBps: z.number().int("Pénalité en pourcentage : entier de points de base.").min(0).max(MAX_TAX_BPS).nullish(),
  paymentReference: z.string().trim().max(PAYMENT_REFERENCE_MAX, "Référence de paiement trop longue.").nullish(),
  references: z.array(DocumentReferenceInputSchema).max(20, "Au plus vingt références par document.").optional(),
  allowances: z.array(DocumentAllowanceInputSchema).max(50, "Au plus cinquante remises/surtaxes par document.").optional(),
  attachments: z.array(DocumentAttachmentInputSchema).max(20, "Au plus vingt pièces jointes par document.").optional(),
};

/**
 * Une ligne de document. Aucun total de ligne n'est accepté : `line_total_cents` est calculé
 * par le dépôt, et le `CHECK` de la base (`erp_document_lines_rounding_chk`) refuse toute
 * valeur qui ne serait pas l'application exacte de la règle d'arrondi.
 */
export const DocumentLineInputSchema = z.object({
  description: z
    .string()
    .trim()
    .min(1, "La description de la ligne est requise.")
    .max(LINE_DESCRIPTION_MAX, "Description de ligne trop longue."),
  quantityHundredths: z
    .number()
    .int("La quantité doit être un entier de centièmes (1,5 → 150).")
    .min(1, "Une quantité nulle n'est pas une ligne de document.")
    .max(MAX_QUANTITY_HUNDREDTHS, "Quantité au-delà de la borne autorisée."),
  unitPriceCents: z
    .number()
    .int("Le prix unitaire doit être un entier de centimes.")
    .min(0, "Le prix unitaire ne peut pas être négatif.")
    .max(MAX_UNIT_PRICE_CENTS, "Prix unitaire au-delà de la borne autorisée."),
  taxBps: z
    .number()
    .int("Le taux de TVA doit être un entier de points de base.")
    .min(0, "Le taux de TVA ne peut pas être négatif.")
    .max(MAX_TAX_BPS, `Taux de TVA au-delà de la borne autorisée (${MAX_TAX_BPS} points de base).`),
  // --- Additif EN 16931 (article normé + unité) : tous facultatifs, jamais devinés ---
  unitCode: z
    .string()
    .trim()
    .regex(/^[A-Z0-9]{2,3}$/, "Code d'unité invalide (UN/ECE Rec 20, 2 à 3 caractères).")
    .nullish(),
  itemName: z.string().trim().min(1, "Désignation trop courte.").max(200, "Désignation trop longue.").nullish(),
  itemDescription: z.string().trim().max(500, "Description d'article trop longue.").nullish(),
  sellerItemId: z.string().trim().max(80, "Identifiant vendeur trop long.").nullish(),
  buyerItemId: z.string().trim().max(80, "Identifiant acheteur trop long.").nullish(),
  gtin: z.string().trim().regex(/^[0-9]{8,14}$/, "GTIN : 8 à 14 chiffres.").nullish(),
  originCountryCode: z.string().trim().regex(/^[A-Z]{2}$/, "Code pays d'origine sur deux lettres.").nullish(),
  grossWeightGrams: z.number().int("Poids brut : entier de grammes.").min(0).nullish(),
  netWeightGrams: z.number().int("Poids net : entier de grammes.").min(0).nullish(),
});
export type DocumentLineInput = z.infer<typeof DocumentLineInputSchema>;

const LinesField = z
  .array(DocumentLineInputSchema)
  .max(MAX_DOCUMENT_LINES, `Un document ne peut pas porter plus de ${MAX_DOCUMENT_LINES} lignes.`);

/**
 * Création d'un document commercial : TOUJOURS un brouillon, numéroté et daté par le
 * serveur. Un `status` transmis serait supprimé par `mustParse` — et non pas ignoré en
 * silence une fois arrivé au dépôt, ce qui est la vraie garantie.
 */
export const DocumentCreateInputSchema = z.object({
  kind: z.enum(DOC_KINDS, { message: "Type de document inconnu : devis (`quote`) ou facture (`invoice`)." }),
  contactId: z.string().uuid("Contact invalide."),
  currency: z.enum(CURRENCIES).optional(),
  issuedOn: IsoDateField,
  paymentTermDays: z
    .number()
    .int("Le délai de paiement se compte en jours entiers.")
    .min(0, "Un délai de paiement négatif n'a pas de sens.")
    .max(MAX_PAYMENT_TERM_DAYS, `Délai de paiement au-delà de ${MAX_PAYMENT_TERM_DAYS} jours.`)
    .optional(),
  notes: z.string().trim().max(DOCUMENT_NOTES_MAX, "Notes trop longues.").nullish(),
  projectId: ProjectIdField,
  lines: LinesField.optional(),
  ...DocumentEnrichmentFields,
});
export type DocumentCreateInput = z.infer<typeof DocumentCreateInputSchema>;

/**
 * Modification. Les lignes, si elles sont fournies, sont **remplacées en bloc** et les
 * totaux recalculés : il n'existe pas de voie d'incrément. Le dépôt juge la transition et
 * le caractère modifiable du document — ce contrat ne valide que la FORME.
 */
export const DocumentUpdateInputSchema = z
  .object({
    contactId: z.string().uuid("Contact invalide.").optional(),
    currency: z.enum(CURRENCIES).optional(),
    issuedOn: IsoDateField,
    paymentTermDays: z
      .number()
      .int("Le délai de paiement se compte en jours entiers.")
      .min(0, "Un délai de paiement négatif n'a pas de sens.")
      .max(MAX_PAYMENT_TERM_DAYS, `Délai de paiement au-delà de ${MAX_PAYMENT_TERM_DAYS} jours.`)
      .optional(),
    notes: z.string().trim().max(DOCUMENT_NOTES_MAX, "Notes trop longues.").nullable().optional(),
    projectId: ProjectIdField,
    status: z.enum(DOC_STATUSES, { message: "Statut de document inconnu." }).optional(),
    lines: LinesField.optional(),
    ...DocumentEnrichmentFields,
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Aucun champ à mettre à jour." });
export type DocumentUpdateInput = z.infer<typeof DocumentUpdateInputSchema>;

/** Conversion devis → facture : le devis se nomme, rien d'autre ne se re-saisit. */
export const ConvertInputSchema = z.object({
  quoteId: z.string().uuid("Devis invalide."),
  issuedOn: IsoDateField,
  paymentTermDays: z
    .number()
    .int("Le délai de paiement se compte en jours entiers.")
    .min(0, "Un délai de paiement négatif n'a pas de sens.")
    .max(MAX_PAYMENT_TERM_DAYS, `Délai de paiement au-delà de ${MAX_PAYMENT_TERM_DAYS} jours.`)
    .optional(),
});
export type ConvertInput = z.infer<typeof ConvertInputSchema>;

/**
 * Forme d'écriture INTERNE d'un document : ce que le dépôt accepte, après que le contrat
 * d'entrée a été validé et que les valeurs par défaut ont été prises. Deux différences avec
 * `DocumentCreateInput`, et elles comptent :
 *   - `currency` n'est plus un enum mais une chaîne : la conversion d'un devis déjà en base
 *     doit garder SA devise, même si cette devise ne fait pas partie de la liste de saisie. La
 *     base juge (`^[A-Z]{3}$`), et une conversion qui changerait de devise en chemin
 *     produirait une facture différente du devis accepté ;
 *   - `sourceQuoteId` existe : la trace du devis d'origine se pose dans la MÊME instruction
 *     que la création, donc une conversion ne peut pas produire une facture orpheline.
 */
export interface DocumentDraft {
  kind: DocKind;
  contactId: string;
  currency: string;
  issuedOn: string | null;
  paymentTermDays: number;
  notes: string | null;
  projectId: string | null;
  lines: DocumentLineInput[];
  sourceQuoteId: string | null;
  // --- Additif EN 16931 (migration 0025) : nature, livraison, paiement, conditions, collections ---
  operationNature: OperationNature | null;
  deliveryDate: string | null;
  deliveryPeriodStart: string | null;
  deliveryPeriodEnd: string | null;
  paymentTerms: string | null;
  discountTermsBps: number | null;
  discountDueDate: string | null;
  latePaymentInterestBps: number | null;
  latePenaltyFlatCents: number | null;
  latePenaltyPercentBps: number | null;
  paymentReference: string | null;
  references: DocumentReferenceInput[];
  allowances: DocumentAllowanceInput[];
  attachments: DocumentAttachmentInput[];
}

/** Le contrat d'entrée, rendu en écriture interne — les défauts se prennent ICI, une fois. */
export function draftFromCreate(input: DocumentCreateInput): DocumentDraft {
  return {
    kind: input.kind,
    contactId: input.contactId,
    currency: input.currency ?? "EUR",
    issuedOn: input.issuedOn ?? null,
    paymentTermDays: input.paymentTermDays ?? DEFAULT_PAYMENT_TERM_DAYS,
    notes: input.notes ?? null,
    projectId: input.projectId ?? null,
    lines: input.lines ?? [],
    sourceQuoteId: null,
    operationNature: input.operationNature ?? null,
    deliveryDate: input.deliveryDate ?? null,
    deliveryPeriodStart: input.deliveryPeriodStart ?? null,
    deliveryPeriodEnd: input.deliveryPeriodEnd ?? null,
    paymentTerms: input.paymentTerms ?? null,
    discountTermsBps: input.discountTermsBps ?? null,
    discountDueDate: input.discountDueDate ?? null,
    latePaymentInterestBps: input.latePaymentInterestBps ?? null,
    latePenaltyFlatCents: input.latePenaltyFlatCents ?? null,
    latePenaltyPercentBps: input.latePenaltyPercentBps ?? null,
    paymentReference: input.paymentReference ?? null,
    references: input.references ?? [],
    allowances: input.allowances ?? [],
    attachments: input.attachments ?? [],
  };
}

/**
 * Enregistrement d'un règlement. `amountCents` est STRICTEMENT positif : « payé 0 » est une
 * écriture qui ne règle rien et qui fausse la détection de l'impayé. Le plafond par facture
 * (la somme ne peut dépasser le total, FR-008) n'est pas une borne de forme : il se juge
 * dans le dépôt, en une seule instruction, sur la somme réellement en base.
 */
export const PaymentCreateInputSchema = z.object({
  documentId: z.string().uuid("Facture invalide."),
  // Feature 044 (FR-007) — additif et **nullable** : un règlement sans cible d'échéance reste la
  // normale (facture à échéance unique). La capacité par échéance n'est jugée qu'en présence de
  // cette cible, et la cible doit être une échéance DU MÊME document et du même tenant (`0032`,
  // FK composite `erp_payments_installment_fk`, `RESTRICT`).
  installmentId: z.string().uuid("Échéance invalide.").nullish(),
  amountCents: z
    .number()
    .int("Le montant doit être un entier de centimes.")
    .min(1, "Un règlement doit être d'un montant positif.")
    .max(MAX_TOTAL_CENTS, "Montant au-delà de la borne autorisée."),
  method: z.enum(PAYMENT_METHODS).optional(),
  reference: z
    .string()
    .trim()
    .max(PAYMENT_REFERENCE_MAX, "Référence de paiement trop longue.")
    .nullish(),
  paidOn: IsoDateField,
});
export type PaymentCreateInput = z.infer<typeof PaymentCreateInputSchema>;
