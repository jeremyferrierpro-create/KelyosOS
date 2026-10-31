/**
 * Feature 027 — modèle CANONIQUE EN 16931 + garde des mentions (module PUR, sans I/O).
 *
 * C'est le cœur du défaut D-FK-03 : « rien ne s'émet, donc aucune facture n'est opposable ».
 * Avant d'écrire un octet de XML ou de PDF, un document doit passer la **garde des mentions**
 * — l'ensemble minimal que la norme et la loi française rendent obligatoires. La règle
 * gouvernante (Décision P-D3) : **un refus est un objet typé, pas un `false`**, et il NOMME le
 * champ manquant. Un `403` muet ou un « Erreur » n'est pas réparable par l'opérateur ;
 * « il manque l'adresse de livraison » l'est.
 *
 * Aucune valeur n'est inventée pour combler un manque : si le vendeur n'a pas de pays, le
 * module refuse (`country_pack_missing`) — il ne suppose jamais la France. C'est exactement ce
 * que la réforme interdit (appliquer un régime fiscal par défaut).
 *
 * Les montants viennent de `erp/money.ts` (entiers de centimes, arrondi demi-supériorité) et la
 * catégorie de TVA de `fiscal/category.ts` (calculée, jamais recopiée) — une seule implémentation
 * du cycle, deux chemins (émission et affichage) ne pouvant se contredire.
 */
import {
  computeTaxBreakdown,
  type BreakdownLineInput,
  type BreakdownAllowanceInput,
  type TaxBreakdownLine,
} from "@/lib/erp/tax-breakdown";
import { resolveAllowanceAmountCents } from "@/lib/erp/money";
import { resolveTaxCategory, type OperationNature, type BuyerVatStatus, type VatCategory } from "@/lib/fiscal/category";
import { refusal, type Guarded } from "@/lib/fiscal/refusal";

/** Une des deux parties (vendeur ou acheteur) d'un document. Les champs sont bruts, non validés. */
export interface CanonicalParty {
  readonly name: string;
  readonly line1: string;
  readonly line2?: string;
  readonly postalCode: string;
  readonly city: string;
  /** ISO 3166-1 alpha-2, en capitales. Aucun repli : absent = refus. */
  readonly countryCode: string;
  /** Schéma d'identifiant fiscal (ex. `VAT`, `FC` pour SIREN français). Optionnel selon le régime. */
  readonly taxScheme?: string;
  readonly taxId?: string;
  /** SIREN (9 chiffres) — mention obligatoire du client depuis la réforme française. */
  readonly siren?: string;
  // --- Additif EN 16931 (BG-5/BG-6) : contact, coordonnée électronique, identifiant d'organe ---
  readonly email?: string;
  readonly phone?: string;
  readonly contactName?: string;
  /** BT-34 (schéma) / BT-49 (valeur) : adresse électronique structurée de la partie. */
  readonly electronicScheme?: string;
  readonly electronicValue?: string;
  /** BT-30 : identifiant de l'organe légal (SIRET, numéro RCS…). */
  readonly legalOrgId?: string;
  // --- Rôles spécifiques (payeur BG-17, représentant fiscal BG-11) ---
  readonly iban?: string;
  readonly bic?: string;
  readonly accountName?: string;
}

/** Une référence document (BG-17..24 / BT-17 commande, BT-24 commande client, BT-23 vente, BT-11 projet…). */
export interface CanonicalReference {
  readonly kind: string;
  readonly value?: string;
  readonly uri?: string;
}

/** Une remise ou surtaxe (BG-20/BG-21 document ; BG-27 ligne quand `lineIndex` présent). */
export interface CanonicalAllowanceInput {
  readonly kind: "allowance" | "charge";
  readonly amountCents?: number;
  readonly percentageBps?: number;
  readonly taxBps: number;
  readonly lineIndex?: number;
  readonly reasonCode?: string;
  readonly reasonText?: string;
}

/**
 * Remise/surtaxe RÉSOLUE (sortie). `resolvedAmountCents` et `basisAmountCents` sont recalculés
 * serveur par le MÊME helper que le moteur de breakdown — le sérialiseur ne refait pas l'arithmétique.
 */
export interface CanonicalAllowance extends CanonicalAllowanceInput {
  readonly vatCategory: VatCategory;
  readonly resolvedAmountCents: number;
  readonly basisAmountCents: number;
}

/** Une pièce jointe (BG-24). Le binaire vit dans `artifacts` ; ici, seulement le descripteur. */
export interface CanonicalAttachment {
  readonly code?: string;
  readonly filename: string;
  readonly mimeType?: string;
  readonly description?: string;
  readonly artifactRef?: string;
  readonly sha256?: string;
}

/** Un article du document, aux unités du dépôt ERP (centièmes / centimes / points de base). */
export interface CanonicalLineInput {
  readonly description: string;
  readonly quantityHundredths: number;
  readonly unitPriceCents: number;
  readonly taxBps: number;
  // --- Additif EN 16931 (BG-23/BG-25/BG-31/BG-32) : tous optionnels, jamais devinés ---
  /** BT-130 : code unité (UN/ECE Rec 20, `H87` défaut d'article). Absent = non émis. */
  readonly unitCode?: string;
  readonly itemName?: string; // BT-153
  readonly itemDescription?: string; // BT-154
  readonly sellerItemId?: string; // BT-185
  readonly buyerItemId?: string; // BT-186
  readonly gtin?: string; // BT-156
  readonly originCountryCode?: string; // BT-171
  readonly grossWeightGrams?: number;
  readonly netWeightGrams?: number;
  readonly note?: string;
}

/** En-tête logique du document, indépendant de la table qui l'a porté. */
export interface CanonicalDocumentMeta {
  readonly number: string;
  /** `invoice` émis → mention de test + type 380 ; `quote` reste un brouillon commercial. */
  readonly kind: "quote" | "invoice";
  readonly issuedOn: string; // AAAA-MM-JJ
  readonly dueOn?: string; // AAAA-MM-JJ
  readonly currency: string; // ISO 4217 (EUR, BEU…)
  readonly operationNature: OperationNature;
  /** BT-3, code UN/CEFACT (380 = facture). Il voyage, il n'est pas deviné. */
  readonly documentTypeCode: string;
  readonly buyerReference?: string;
  readonly vatOnDebits: boolean;
  readonly buyerVatStatus: BuyerVatStatus;
  /** Drapeau `is_test_data` : la mention « DOCUMENT DE TEST » descend jusqu'au XML. */
  readonly isTestData: boolean;
  readonly paymentMeansCode?: string;
  // --- Additif EN 16931 : livraison (BG-13) et conditions de paiement (BG-19/BG-18/BG-20) ---
  readonly deliveryDate?: string; // BT-72
  readonly deliveryPeriodStart?: string; // BT-73
  readonly deliveryPeriodEnd?: string; // BT-74
  readonly paymentTerms?: string; // BT-20
  readonly paymentGuideline?: string; // BT-83
  readonly latePaymentInterestBps?: number; // BT-93
  readonly latePenaltyFlatCents?: number; // BT-95
  readonly latePenaltyPercentBps?: number; // BT-96
}

/** Ligne canonique, totaux calculés et catégorie résolue (la sortie, pas l'entrée). */
export interface CanonicalLine {
  readonly position: number;
  readonly description: string;
  readonly quantityHundredths: number;
  readonly unitPriceCents: number;
  readonly taxBps: number;
  readonly lineTotalCents: number;
  readonly lineTaxCents: number;
  readonly vatCategory: VatCategory;
  /** Net de ligne APRÈS remises/surtaxes de ligne (BG-27) ; = `lineTotalCents` sans remise. */
  readonly netLineTotalCents: number;
  // --- Champs d'article propagés depuis l'entrée (jamais inventés) ---
  readonly unitCode?: string;
  readonly itemName?: string;
  readonly itemDescription?: string;
  readonly sellerItemId?: string;
  readonly buyerItemId?: string;
  readonly gtin?: string;
  readonly originCountryCode?: string;
  readonly grossWeightGrams?: number;
  readonly netWeightGrams?: number;
  readonly note?: string;
}

/** Collections structurées que le dépôt peut fournir en plus de (meta, vendeur, acheteur, lignes). */
export interface CanonicalExtras {
  readonly references?: readonly CanonicalReference[];
  readonly allowances?: readonly CanonicalAllowanceInput[];
  readonly attachments?: readonly CanonicalAttachment[];
  readonly shipTo?: CanonicalParty;
  readonly payee?: CanonicalParty;
  readonly taxRepresentative?: CanonicalParty;
}

/** Le document normalisé, prêt à sérialiser. Aucun champ monétaire flottant n'y entre. */
export interface CanonicalDocument {
  readonly meta: CanonicalDocumentMeta;
  readonly seller: CanonicalParty;
  readonly buyer: CanonicalParty;
  readonly lines: readonly CanonicalLine[];
  readonly subtotalCents: number;
  readonly taxCents: number;
  readonly totalCents: number;
  // --- Additif EN 16931 : le découpage par (catégorie, taux) est LA source des `ApplicableTradeTax` ---
  readonly taxBreakdown: readonly TaxBreakdownLine[];
  readonly allowances: readonly CanonicalAllowance[];
  readonly references: readonly CanonicalReference[];
  readonly attachments: readonly CanonicalAttachment[];
  readonly shipTo?: CanonicalParty;
  readonly payee?: CanonicalParty;
  readonly taxRepresentative?: CanonicalParty;
}

function blank(value: string | undefined): boolean {
  return value === undefined || value.trim() === "";
}

/** Un pays exploitable = deux capitales (le champ porte déjà cette garde en base, on la redit ici). */
function isCountry(value: string): boolean {
  return /^[A-Z]{2}$/.test(value);
}

/**
 * Garde des mentions obligatoires. Renvoie le PREMIER manque rencontré, nommé, ou la liste
 * complète des champs manquants quand ils sont multiples pour un même motif. L'ordre est
 * contractuel : vendeur → acheteur → opération → dates → lignes (on répare du plus global au
 * plus détail).
 */
/**
 * Garde des mentions obligatoires. Renvoie le PREMIER manque rencontré, nommé, ou la liste
 * complète des champs manquants quand ils sont multiples pour un même motif. L'ordre est
 * contractuel : vendeur → acheteur → opération → dates → lignes → mentions addititives (on répare
 * du plus global au plus détail). Les mentions addititives ne sont jugées QUE si elles sont
 * fournies : la saisie partielle reste tolérée, la COMPLÉTUDE se juge à l'émission (décision D-k).
 */
function assertMentions(
  meta: CanonicalDocumentMeta,
  seller: CanonicalParty,
  buyer: CanonicalParty,
  lines: readonly CanonicalLineInput[],
  extras: CanonicalExtras,
): Guarded<null> {
  // --- Le vendeur : l'identité qui n'existait nulle part avant la feature 027 ---
  const sellerMissing: string[] = [];
  if (blank(seller.name)) sellerMissing.push("seller.name");
  if (blank(seller.line1)) sellerMissing.push("seller.line1");
  if (blank(seller.postalCode)) sellerMissing.push("seller.postalCode");
  if (blank(seller.city)) sellerMissing.push("seller.city");
  if (sellerMissing.length > 0) return refusal("seller_identity_incomplete", sellerMissing, []);
  if (!isCountry(seller.countryCode)) return refusal("seller_country_missing", [], [`seller.countryCode:${seller.countryCode}`]);
  if (blank(seller.taxId) && blank(seller.siren)) return refusal("seller_tax_id_missing", ["seller.taxId", "seller.siren"], []);
  if (typeof meta.vatOnDebits !== "boolean") return refusal("vat_on_debits_undeclared", ["vatOnDebits"], []);

  // --- L'acheteur ---
  const buyerMissing: string[] = [];
  if (blank(buyer.name)) buyerMissing.push("buyer.name");
  if (blank(buyer.line1)) buyerMissing.push("buyer.line1");
  if (blank(buyer.postalCode)) buyerMissing.push("buyer.postalCode");
  if (blank(buyer.city)) buyerMissing.push("buyer.city");
  if (buyerMissing.length > 0) return refusal("buyer_party_incomplete", buyerMissing, []);
  if (!isCountry(buyer.countryCode)) return refusal("country_pack_missing", [], [`buyer.countryCode:${buyer.countryCode}`]);
  // Un acheteur assujetti en transfrontalier sans n° de TVA : l'exonération ne peut être réclamée.
  const crossBorder = seller.countryCode !== buyer.countryCode;
  if (crossBorder && meta.buyerVatStatus === "taxable" && blank(buyer.taxId)) {
    return refusal("buyer_tax_id_missing", ["buyer.taxId"], []);
  }
  // SIREN du client : mention obligatoire française (à partir de 2026/2027 selon le régime).
  if (meta.kind === "invoice" && seller.countryCode === "FR" && blank(buyer.siren) && blank(buyer.taxId)) {
    return refusal("buyer_tax_id_missing", ["buyer.siren"], []);
  }

  // --- L'opération, la devise, les dates ---
  if (blank(meta.operationNature)) return refusal("operation_nature_missing", ["operationNature"], []);
  if (!/^[A-Z]{3}$/.test(meta.currency)) return refusal("currency_minor_unit_unsupported", [], [`currency:${meta.currency}`]);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.issuedOn)) return refusal("operation_nature_missing", ["issuedOn"], []);
  // Date de livraison : mention française. Jugée à l'émission, donc seulement validée si présente.
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  if (meta.deliveryDate !== undefined && !DATE.test(meta.deliveryDate)) {
    return refusal("operation_nature_missing", [], [`deliveryDate:${meta.deliveryDate}`]);
  }
  if (meta.deliveryPeriodStart !== undefined && !DATE.test(meta.deliveryPeriodStart)) {
    return refusal("operation_nature_missing", [], [`deliveryPeriodStart:${meta.deliveryPeriodStart}`]);
  }
  if (meta.deliveryPeriodEnd !== undefined && !DATE.test(meta.deliveryPeriodEnd)) {
    return refusal("operation_nature_missing", [], [`deliveryPeriodEnd:${meta.deliveryPeriodEnd}`]);
  }
  if (meta.deliveryPeriodStart !== undefined && meta.deliveryPeriodEnd !== undefined) {
    if (meta.deliveryPeriodStart > meta.deliveryPeriodEnd) {
      return refusal("operation_nature_missing", [], ["deliveryPeriod:start>end"]);
    }
  }

  // --- Les lignes ---
  if (lines.length === 0) return refusal("buyer_party_incomplete", ["lines"], []);
  for (let i = 0; i < lines.length; i += 1) {
    const code = lines[i].unitCode;
    if (code !== undefined && !/^[A-Z0-9]{2,3}$/.test(code)) {
      return refusal("tax_category_unsupported", [], [`line[${i}].unitCode:${code}`]);
    }
    const origin = lines[i].originCountryCode;
    if (origin !== undefined && !isCountry(origin)) {
      return refusal("country_pack_missing", [], [`line[${i}].originCountryCode:${origin}`]);
    }
  }

  // --- Mentions addititives (uniquement si fournies) ---
  // Adresse de livraison (BG-14/BG-15) : si un destinataire est déclaré, il doit être posé.
  if (extras.shipTo !== undefined) {
    const shipMissing: string[] = [];
    if (blank(extras.shipTo.name)) shipMissing.push("shipTo.name");
    if (blank(extras.shipTo.line1)) shipMissing.push("shipTo.line1");
    if (blank(extras.shipTo.postalCode)) shipMissing.push("shipTo.postalCode");
    if (blank(extras.shipTo.city)) shipMissing.push("shipTo.city");
    if (shipMissing.length > 0) return refusal("delivery_address_missing", shipMissing, []);
    if (!isCountry(extras.shipTo.countryCode)) {
      return refusal("delivery_address_missing", [], [`shipTo.countryCode:${extras.shipTo.countryCode}`]);
    }
  }
  // Compte du bénéficiaire (BG-17) : si un payee est déclaré, il doit au moins être nommé.
  if (extras.payee !== undefined && blank(extras.payee.name)) {
    return refusal("buyer_party_incomplete", ["payee.name"], []);
  }
  // Représentant fiscal (BG-11) : partie complète s'il est présent.
  if (extras.taxRepresentative !== undefined) {
    if (blank(extras.taxRepresentative.name) || blank(extras.taxRepresentative.taxId)) {
      return refusal("seller_tax_id_missing", ["taxRepresentative.name", "taxRepresentative.taxId"], []);
    }
  }
  // Remises/surtaxes (BG-20/21/27) : la référence de ligne doit exister (l'arithmétique valide la forme).
  for (const a of extras.allowances ?? []) {
    if (a.lineIndex !== undefined && (a.lineIndex < 0 || a.lineIndex >= lines.length)) {
      return refusal("tax_rate_not_in_pack", [], [`allowance.lineIndex:${a.lineIndex}`]);
    }
  }
  // Pièces jointes (BG-24) : un nom de fichier est requis pour toute pièce déclarée.
  for (const att of extras.attachments ?? []) {
    if (blank(att.filename)) return refusal("inbound_file_unreadable", ["attachment.filename"], []);
  }
  return { ok: true, value: null };
}

/**
 * Construit le document canonique. Échoue en nommant le manque (garde) ou en refusant un total
 * hors borne / une remise incohérente (arithmétique `tax-breakdown.ts`) ; sinon résout la catégorie
 * de TVA et renvoie un modèle où aucun champ de l'entrée n'est perdu (propriété test 10). Les
 * totaux et le découpage viennent du RECALCUL serveur — jamais d'une valeur déclarée.
 */
export function toCanonical(
  meta: CanonicalDocumentMeta,
  seller: CanonicalParty,
  buyer: CanonicalParty,
  lines: readonly CanonicalLineInput[],
  extras: CanonicalExtras = {},
): Guarded<CanonicalDocument> {
  const guard = assertMentions(meta, seller, buyer, lines, extras);
  if (!guard.ok) return guard;

  // Une seule catégorie par document (déjà le comportement historique) : résolue, jamais recopiée.
  const category = resolveTaxCategory({
    sellerCountry: seller.countryCode,
    buyerCountry: buyer.countryCode,
    buyerVatStatus: meta.buyerVatStatus,
    nature: meta.operationNature,
  });
  if (!category.ok) {
    return refusal(category.reason, category.missing, category.invalid);
  }

  const breakdownLines: BreakdownLineInput[] = lines.map((l) => ({
    quantityHundredths: l.quantityHundredths,
    unitPriceCents: l.unitPriceCents,
    taxBps: l.taxBps,
    vatCategory: category.value,
  }));
  const allowanceInputs: BreakdownAllowanceInput[] = (extras.allowances ?? []).map((a) => ({
    kind: a.kind,
    amountCents: a.amountCents,
    percentageBps: a.percentageBps,
    taxBps: a.taxBps,
    vatCategory: category.value,
    lineIndex: a.lineIndex,
  }));

  const totals = computeTaxBreakdown(breakdownLines, allowanceInputs);
  if (!totals.ok) {
    // Un échec arithmétique devient un refus nommé, jamais une exception non typée.
    if (totals.reason === "categorie_tva_invalide") {
      return refusal("tax_category_unsupported", [], [`breakdown:${totals.reason}`]);
    }
    return refusal("tax_rate_not_in_pack", [], [`breakdown:${totals.reason}`]);
  }

  const nets = totals.totals.lines;
  const resolved: CanonicalLine[] = lines.map((l, i) => {
    const net = nets[i];
    return {
      position: i + 1,
      description: l.description,
      quantityHundredths: l.quantityHundredths,
      unitPriceCents: l.unitPriceCents,
      taxBps: l.taxBps,
      lineTotalCents: net.lineTotalCents,
      lineTaxCents: net.lineTaxCents,
      vatCategory: category.value,
      netLineTotalCents: net.lineTotalCents,
      unitCode: l.unitCode,
      itemName: l.itemName,
      itemDescription: l.itemDescription,
      sellerItemId: l.sellerItemId,
      buyerItemId: l.buyerItemId,
      gtin: l.gtin,
      originCountryCode: l.originCountryCode,
      grossWeightGrams: l.grossWeightGrams,
      netWeightGrams: l.netWeightGrams,
      note: l.note,
    };
  });

  // Remises/surtaxes résolues : la MÊME helper que le moteur donne le montant en tiers (BT-93/104)
  // et sa base (BT-98/108). Le sérialiseur n'arithmétise rien — il rend ce calcul.
  const linesTotal = nets.reduce((sum, n) => sum + n.lineTotalCents, 0);
  const resolvedAllowances: CanonicalAllowance[] = (extras.allowances ?? []).map((a) => {
    const base = a.lineIndex !== undefined ? nets[a.lineIndex].grossCents : linesTotal;
    const resolved = resolveAllowanceAmountCents(base, a) ?? 0;
    return { ...a, vatCategory: category.value, resolvedAmountCents: resolved, basisAmountCents: base };
  });

  return {
    ok: true,
    value: {
      meta,
      seller,
      buyer,
      lines: resolved,
      subtotalCents: totals.totals.subtotalCents,
      taxCents: totals.totals.taxCents,
      totalCents: totals.totals.totalCents,
      taxBreakdown: totals.totals.breakdown,
      allowances: resolvedAllowances,
      references: extras.references ?? [],
      attachments: extras.attachments ?? [],
      shipTo: extras.shipTo,
      payee: extras.payee,
      taxRepresentative: extras.taxRepresentative,
    },
  };
}
