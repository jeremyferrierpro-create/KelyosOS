/**
 * Feature 027 — vocabulaire des REFUS fiscaux (module PUR, sans I/O).
 *
 * Pourquoi un fichier pour des chaînes de caractères ? Parce qu'un refus qui n'est pas dans
 * l'union ne COMPILE pas : c'est la seule façon d'empêcher qu'une garde invente un motif au
 * moment du `throw` (« Erreur »), ou qu'un écran affiche un code que personne ne comprend.
 *
 * Règle héritée des features précédentes : **un refus est un objet, pas un `false`**. Toute
 * garde renvoie `{ ok: false; reason: FiscalRefusal; missing?: string[]; invalid?: string[] }`.
 * `missing` liste ce qui MANQUE (champ absent), `invalid` liste ce qui est MAL FORMÉ (valeur
 * présente et refusée). Les deux sont séparés : « vous n'avez pas saisi votre SIREN » et
 * « votre SIREN ne passe pas le contrôle de Luhn » n'appellent pas la même correction.
 *
 * Ce que ce module NE fait PAS : il ne décide jamais qu'un document est conforme. Il nomme des
 * manques. La conformité d'un PDF/A-3, par exemple, n'est pas prouvée ici — elle est déclarée
 * `NON EXÉCUTÉE` faute de validateur (veraPDF absent).
 */

/** Les états de refus qu'un document peut rencontrer, du vendeur au transport. */
export const FISCAL_REFUSALS = [
  // --- Le vendeur (l'identité qui n'existait nulle part avant 0022) ---
  "seller_identity_incomplete",
  "seller_country_missing",
  "seller_tax_id_missing",
  "vat_on_debits_undeclared",
  // --- L'acheteur (la partie, étendue en 0022) ---
  "buyer_party_missing",
  "buyer_party_type_missing",
  "buyer_party_incomplete",
  "buyer_tax_id_missing",
  "buyer_address_missing",
  "delivery_address_missing",
  // --- La nature de l'opération (mention obligatoire de la réforme) ---
  "operation_nature_missing",
  // --- Le pays (aucun repli sur la France, jamais) ---
  "country_pack_missing",
  "country_pack_incomplete",
  // --- Les taux et la catégorie (données sourcées, catégorie calculée) ---
  "tax_rate_not_in_pack",
  "tax_rate_ambiguous",
  "tax_category_unsupported",
  // --- La devise (unité mineure en données) ---
  "currency_minor_unit_unsupported",
  // --- La numérotation (le motif est une DONNÉE du pack, donc une chaîne qu'un humain peut faucher) ---
  "numbering_pattern_invalid",
  // --- La réception et le transport (contrats isolés) ---
  "inbound_file_unreadable",
  "pdp_not_configured",
  // --- Le rendu (dépendance présente, polices à bord) ---
  "pdf_writer_unavailable",
] as const;

export type FiscalRefusal = (typeof FISCAL_REFUSALS)[number];

/** Forme unique d'une garde : le succès porte la valeur, l'échec porte le motif et les listes. */
export type Guarded<T> =
  | { ok: true; value: T }
  | { ok: false; reason: FiscalRefusal; missing: string[]; invalid: string[] };

export function refusal(
  reason: FiscalRefusal,
  missing: string[] = [],
  invalid: string[] = [],
): { ok: false; reason: FiscalRefusal; missing: string[]; invalid: string[] } {
  return { ok: false, reason, missing, invalid };
}

export function isFiscalRefusal(value: unknown): value is FiscalRefusal {
  return typeof value === "string" && (FISCAL_REFUSALS as readonly string[]).includes(value);
}

/**
 * Libellé Français d'un motif, SANS détail. Source unique : un écran qui reformerait le texte
 * d'un refus en fabriquerait une seconde vérité, et les deux divergeraient. Les listes
 * `missing` / `invalid` sont ajoutées AU-DESSUS, jamais à la place.
 */
export function fiscalRefusalLabel(reason: FiscalRefusal): string {
  return FISCAL_REFUSAL_LABELS[reason];
}

/**
 * Message destiné à l'écran. Volontairement factuel : il dit ce qui manque, jamais « erreur
 * inattendue ». Un motif sans champ nommé obligerait l'utilisateur à deviner.
 */
export function fiscalRefusalMessage(
  reason: FiscalRefusal,
  missing: string[] = [],
  invalid: string[] = [],
): string {
  const detail = [
    missing.length > 0 ? `champs manquants : ${missing.join(", ")}` : null,
    invalid.length > 0 ? `valeurs invalides : ${invalid.join(", ")}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const base = fiscalRefusalLabel(reason);
  return detail ? `${base} (${detail})` : base;
}

const FISCAL_REFUSAL_LABELS: Record<FiscalRefusal, string> = {
  seller_identity_incomplete: "L'identité légale du vendeur est incomplète",
  seller_country_missing: "Le pays du vendeur n'est pas renseigné : aucun régime ne peut être appliqué",
  seller_tax_id_missing: "Le vendeur n'a aucun identifiant fiscal (SIREN, SIRET ou TVA)",
  vat_on_debits_undeclared:
    "L'option « TVA sur les débits » n'est pas déclarée : elle ne peut pas être supposée",
  buyer_party_missing: "Le document n'a pas d'acheteur",
  buyer_party_type_missing:
    "Le type d'acheteur n'est pas qualifié (particulier ou professionnel)",
  buyer_party_incomplete: "Les informations obligatoires de l'acheteur sont incomplètes",
  buyer_tax_id_missing: "L'acheteur professionnel n'a pas d'identifiant fiscal",
  buyer_address_missing: "L'acheteur n'a pas d'adresse de facturation",
  delivery_address_missing:
    "La nature de l'opération impose une adresse de livraison, qui manque",
  operation_nature_missing:
    "La nature des opérations n'est pas renseignée (biens, services ou mixte)",
  country_pack_missing: "Aucun pack de règles n'existe pour ce pays",
  country_pack_incomplete: "Le pack de ce pays est incomplet : l'émission est refusée",
  tax_rate_not_in_pack: "Ce taux n'existe pas dans le pack du pays",
  tax_rate_ambiguous: "Plusieurs taux correspondent : le choix ne peut pas être deviné",
  tax_category_unsupported: "La catégorie de TVA calculée n'est pas représentable",
  currency_minor_unit_unsupported:
    "Cette devise n'a pas 2 décimales : le moteur en centimes la refuserait à tort",
  numbering_pattern_invalid:
    "Le motif de numérotation du pack est illisible : mieux vaut refuser l'émission qu'inventer un numéro sur chaque facture",
  inbound_file_unreadable: "Le fichier reçu est illisible ou n'est pas un document conforme",
  pdp_not_configured: "Aucune plateforme de dématérialisation n'est configurée",
  pdf_writer_unavailable: "Le rendu PDF n'est pas disponible (police ou dépendance manquante)",
};
