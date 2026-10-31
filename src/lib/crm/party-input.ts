/**
 * Feature 027 — contrat d'entrée de la **saisie d'identité acheteuse** (module PUR, sans I/O).
 *
 * Un contact CRM n'est pas une fiche d'annuaire : c'est l'ACHETEUR d'une facture. Pour qu'une
 * facture soit émettable en Factur‑X, sa partie acheteuse doit porter une identité complète —
 * type de partie, forme juridique (entreprise) ou prénom/nom (particulier), adresse de
 * facturation, identifiant fiscal exigé par le pays. Ces faits vivent dans `crm_contacts` et les
 * lignes `crm_party_addresses` / `crm_party_tax_ids` (migration 0022), que ce contrat permet
 * enfin de RENSEIGNER depuis l'application.
 *
 * CE QUE CE CONTRAT NE FAIT PAS :
 *   - il ne décide pas de la COMPLÉTUDE (c'est `party.ts::partyCompleteness`, regard d'ÉMISSION) ;
 *     ici on peut enregistrer une identité PARTIELLE — un contact en cours de qualification est un
 *     état légitime, pas une erreur. La facture restera refusée à l'émission tant que le manque
 *     persiste, et c'est l'émission qui le dira champ par champ.
 *   - il ne valide pas la BASE (le `CHECK` de la migration juge déjà la non-vacuité) ; il juge la
 *     FORME, en réutilisant `taxIdShapeIssue` de `party.ts` : un SIREN présent mais hors Luhn est
 *     REFUSÉ à la saisie (on n'écrit pas une valeur qu'on sait fausse), alors qu'un SIREN absent
 *     est simplement accepté (il sera exigé plus tard, à l'émission).
 *
 * Le TENANT n'apparaît jamais ici : il vient de la session résolue, et le dépôt l'impose comme
 * premier argument. Un `tenantId` dans le corps n'aurait aucun chemin de lecture.
 */
import { z } from "zod";
import { PARTY_TYPES, TAX_ID_SCHEMES, taxIdShapeIssue, type TaxIdScheme } from "./party";

/** Deux lettres, mises en capitales : le `CHECK` de la base exige `^[A-Z]{2}$`. */
const CountryField = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{2}$/, "Code pays attendu sur deux lettres (ex. FR, BE).")
  .transform((s) => s.toUpperCase());

/**
 * Adresse de FACTURATION : c'est le rôle que le gel et l'émission lisent (`role = 'billing'`).
 * La même FORME sert à l'adresse de LIVRAISON (`role = 'delivery'`, BG-14) : un pays, une ligne 1
 * obligatoire, le reste nul possible. Le rôle change, pas la structure.
 */
export const BillingAddressInputSchema = z.object({
  line1: z.string().trim().min(1, "La ligne 1 de l'adresse est requise.").max(200, "Adresse trop longue."),
  line2: z.string().trim().max(200, "Adresse trop longue.").nullish(),
  postalCode: z.string().trim().max(20, "Code postal trop long.").nullish(),
  city: z.string().trim().max(120, "Ville trop longue.").nullish(),
  // `NOT NULL` en base : une adresse sans pays n'est pas facturable.
  countryCode: CountryField,
});
export type BillingAddressInput = z.infer<typeof BillingAddressInputSchema>;

/**
 * Adresse électronique structurée de la partie (BT-34 schéma + BT-49 valeur). La base impose la
 * PAIRE (`crm_contacts_electronic_pair_chk`) : soit les deux absents, soit schéma présent ET valeur
 * non vide. Le schéma n'est pas un enum fermé ici — les identifiants (EM, 0202, 9914…) dépendent du
 * réseau d'échange ; on juge la FORME (non vide, bornée), jamais une liste qui exclurait un cas réel.
 */
export const ElectronicAddressInputSchema = z.object({
  scheme: z.string().trim().min(1, "Le schéma de l'adresse électronique est requis.").max(20, "Schéma trop long."),
  value: z.string().trim().min(1, "La valeur de l'adresse électronique est requise.").max(255, "Adresse électronique trop longue."),
});
export type ElectronicAddressInput = z.infer<typeof ElectronicAddressInputSchema>;

/**
 * Un identifiant fiscal. La FORME est jugée par `party.ts` (Luhn pour SIREN/SIRET, clé de TVA
 * intracommunautaire) ; `OTHER` n'est jugé que sur la non-vacuité — pretendre valider « un truc
 * d'ailleurs » produirait un faux sentiment de conformité.
 */
export const PartyTaxIdInputSchema = z
  .object({
    scheme: z.enum(TAX_ID_SCHEMES),
    value: z.string().trim().min(1, "La valeur de l'identifiant est requise.").max(40, "Identifiant trop long."),
    countryCode: CountryField.nullish(),
    isPrimary: z.boolean().optional(),
  })
  .superRefine((t, ctx) => {
    const issue = taxIdShapeIssue({ scheme: t.scheme as TaxIdScheme, value: t.value, countryCode: t.countryCode });
    if (issue !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["value"], message: `Identifiant invalide (${t.scheme}) : ${issue}.` });
    }
  });
export type PartyTaxIdInput = z.infer<typeof PartyTaxIdInputSchema>;

/**
 * Le patch d'identité. Tout est facultatif (on qualifie une partie par morceaux), mais un corps
 * VIDE est refusé : écrire une mise à jour qui ne change rien ferait croire à un succès.
 */
export const PartyIdentityInputSchema = z
  .object({
    partyType: z.enum(PARTY_TYPES).nullish(),
    legalForm: z.string().trim().max(80, "Forme juridique trop longue.").nullish(),
    firstName: z.string().trim().max(80, "Prénom trop long.").nullish(),
    lastName: z.string().trim().max(80, "Nom trop long.").nullish(),
    civility: z.enum(["mr", "mrs", "other"]).nullish(),
    /** Absente = on ne touche pas à l'adresse ; présente = upsert de l'adresse de facturation. */
    billingAddress: BillingAddressInputSchema.nullish(),
    /**
     * Adresse de LIVRAISON (BG-14). La base tolère plusieurs adresses `delivery`, mais l'écran
     * porte UNE adresse de livraison « de référence » : le dépôt REMPLACE donc le lot existant
     * (absent = on ne touche pas, null = effacement, objet = une seule adresse posée).
     */
    deliveryAddress: BillingAddressInputSchema.nullish(),
    /** Absent = on ne touche pas ; null = effacement de la paire (BT-34/49) ; objet = pose des deux. */
    electronicAddress: ElectronicAddressInputSchema.nullish(),
    // Contact de la partie (BG-5 : BT-41 nom / BT-42 téléphone / BT-43 courriel). Un `null` efface,
    // une valeur pose ; le courriel est jugé sur sa forme, la base exigeant au moins un « @ ».
    contactName: z.string().trim().max(150, "Nom de contact trop long.").nullish(),
    contactPhone: z.string().trim().max(40, "Téléphone trop long.").nullish(),
    contactEmail: z.string().trim().email("Courriel de contact invalide.").max(200, "Courriel trop long.").nullish(),
    /** Absent = on ne touche pas ; présent = upsert de CHAQUE schéma fourni (un par schéma). */
    taxIds: z.array(PartyTaxIdInputSchema).max(4, "Au plus quatre identifiants par partie.").nullish(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Aucun champ d'identité à mettre à jour." });
export type PartyIdentityInput = z.infer<typeof PartyIdentityInputSchema>;

/** La vue d'identité relue pour l'écran (projection serveur ; le client ne recalcule rien). */
export interface PartyIdentityView {
  contactId: string;
  name: string;
  company: string | null;
  partyType: string | null;
  legalForm: string | null;
  firstName: string | null;
  lastName: string | null;
  civility: string | null;
  billingAddress: {
    line1: string;
    line2: string | null;
    postalCode: string | null;
    city: string | null;
    countryCode: string;
  } | null;
  deliveryAddress: {
    line1: string;
    line2: string | null;
    postalCode: string | null;
    city: string | null;
    countryCode: string;
  } | null;
  electronicAddress: { scheme: string; value: string } | null;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  taxIds: Array<{ scheme: string; value: string; countryCode: string | null; isPrimary: boolean }>;
}
