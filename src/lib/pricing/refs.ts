/**
 * specs/043 (C-122 / P067, moteur `#29`) — les **listes fermées** du domaine de tarification.
 *
 * Module **PUR** : aucune lecture de fichier, aucun `process`, aucun appel réseau, aucun import de
 * `@/lib/db`. (FR-003 : le chemin de calcul ne touche ni disque ni réseau ; la garde
 * `absence-io.test.ts` de cette unité le vérifie structurellement, pas par promesse.)
 *
 * POURQUOI CE FICHIER EXISTE — décision **D-7**. Une liste de `CHECK` n'est pas un détail de
 * validation : c'est la frontière entre « le prix d'une prestation est calculable » et « un
 * opérateur a écrit un mot que le moteur ne sait pas traiter ». La leçon est déjà payée dans ce
 * dépôt : `prd_deliverables_state_chk` (migration `0019`) et `DELIVERABLE_STATES`
 * (`src/lib/production/states.ts:26`) sont **la même liste écrite deux fois**, et un test
 * (`production-pure.test.ts`) les compare. Ici, la liste vit **en code** (ce fichier) **et en base**
 * (`drizzle/0031_pricing_engine.sql`) ; `refs.test.ts` échoue dans **les deux sens** :
 *  - code **plus large** que la base → le moteur calculerait un prix que l'écriture refuserait
 *    (`23514` à l'écran, et un devis perdu) ;
 *  - base **plus large** que le code → une valeur entre en base sans que le moteur sache la traiter :
 *    porte dérobée silencieuse.
 *
 * Les noms de contraintes sont portés ici (`PRICING_CHECK_NAMES`) parce que la garde a besoin de
 * **désigner** ce qu'elle compare : une liste « bornée quelque part » n'est pas mesurable.
 */

/** Prestations **vendables** — le vocabulaire de la décision D11 du propriétaire, borné. */
export const SERVICE_FAMILY_CODES = [
  "web_build",
  "web_rework",
  "web_maintenance",
  "training",
  "consulting",
  "support",
] as const;
export type ServiceFamilyCode = (typeof SERVICE_FAMILY_CODES)[number];

/** Rôles dont le temps se facture et se coûte. Un rôle hors liste n'a **aucun** TJM : refus, pas zéro. */
export const RATE_ROLE_CODES = ["dev", "designer", "pm", "trainer", "ops"] as const;
export type RateRoleCode = (typeof RATE_ROLE_CODES)[number];

/**
 * `bill` = ce qu'on **facture** (TJM). `cost` = ce qu'il **coûte** en interne.
 * Les deux vivent dans la même table parce que la différence des deux **est** la marge (FR-004) ;
 * les mélanger dans une seule carte serait rendre le calcul d'un devis indéterminé.
 */
export const RATE_KINDS = ["bill", "cost"] as const;
export type RateKind = (typeof RATE_KINDS)[number];

/** Unité du taux d'une carte. Le moteur convertit **en entier** vers cette unité, jamais en flottant. */
export const RATE_UNITS = ["day", "hour", "session", "attendee_day", "flat", "year"] as const;
export type RateUnit = (typeof RATE_UNITS)[number];

/** Modalité de paiement **par défaut**, posée dans Réglages (D14). Un `term_code` hors liste est refusé. */
export const PAYMENT_TERM_CODES = ["cash", "deposit_30", "deposit_50", "three_parts", "annual"] as const;
export type PaymentTermCode = (typeof PAYMENT_TERM_CODES)[number];

/** Déclencheur d'une échéance. `date` = date saisie ; les deux autres sont des événements **d'un autre chantier** (specs/044). */
export const SCHEDULE_TRIGGERS = ["on_acceptance", "on_delivery", "date"] as const;
export type ScheduleTrigger = (typeof SCHEDULE_TRIGGERS)[number];

/** Une version `issued` est une copie gelée (invariant 6) : plus aucun calcul ne la réécrit. */
export const PRICE_VERSION_STATUSES = ["draft", "issued"] as const;
export type PriceVersionStatus = (typeof PRICE_VERSION_STATUSES)[number];

/** Les sept listes que la garde croisée compare, sous le nom de leur contrainte en base. */
export const PRICING_LISTS = {
  family_code: SERVICE_FAMILY_CODES,
  role_code: RATE_ROLE_CODES,
  rate_kind: RATE_KINDS,
  rate_unit: RATE_UNITS,
  term_code: PAYMENT_TERM_CODES,
  schedule_trigger: SCHEDULE_TRIGGERS,
  price_version_status: PRICE_VERSION_STATUSES,
} as const satisfies Record<string, readonly string[]>;

/**
 * Noms **exactes** des contraintes `CHECK` qui bornent chaque liste dans `0031`. Une liste peut être
 * bornée en **plusieurs** endroits (l'unité de vente est bornée sur la prestation **et** sur la carte) :
 * la garde compare **chacune** des occurrences, sinon une des deux peut diverger sans être vue.
 * Un nom changé = test rouge : c'est voulu, le nom est une interface entre la base et le code.
 */
export const PRICING_CHECK_NAMES: Record<keyof typeof PRICING_LISTS, readonly string[]> = {
  family_code: ["erp_service_families_code_chk"],
  role_code: ["erp_rate_cards_role_chk"],
  rate_kind: ["erp_rate_cards_kind_chk"],
  rate_unit: ["erp_services_unit_chk", "erp_rate_cards_unit_chk", "erp_price_version_lines_unit_chk"],
  term_code: ["erp_payment_terms_code_chk"],
  schedule_trigger: ["erp_payment_term_lines_trigger_chk"],
  price_version_status: ["erp_price_versions_status_chk"],
};

export type ListDiff =
  | { ok: true }
  | { ok: false; onlyInCode: string[]; onlyInSql: string[]; message: string };

/**
 * Comparaison **symétrique** — la moitié de la garde D-7, isolée pour être jouable sur des listes
 * fabriquées par test (une liste trop large en code doit **être** signalée, sinon la garde est décorative).
 */
export function diffCodeAgainstSql(codeList: readonly string[], sqlList: readonly string[]): ListDiff {
  const onlyInCode = codeList.filter((v) => !sqlList.includes(v));
  const onlyInSql = sqlList.filter((v) => !codeList.includes(v));
  if (onlyInCode.length === 0 && onlyInSql.length === 0) return { ok: true };
  return {
    ok: false,
    onlyInCode,
    onlyInSql,
    message:
      `Liste de tarification divergente — code=[${codeList.join(", ")}] base=[${sqlList.join(", ")}]` +
      (onlyInCode.length ? ` · seulement en code : ${onlyInCode.join(", ")}` : "") +
      (onlyInSql.length ? ` · seulement en base : ${onlyInSql.join(", ")}` : ""),
  };
}

/** Les centimes sont entiers, les pourcentages en bps : une seule unité monétaire dans tout le moteur. */
export const BPS_FULL = 10_000;

/** Une marge de 10 000 bps = un prix sans coût : la division qui suit n'a plus de sens (FR-004). */
export const MARGIN_BPS_REFUSED = BPS_FULL;

export function isServiceFamilyCode(v: unknown): v is ServiceFamilyCode {
  return typeof v === "string" && (SERVICE_FAMILY_CODES as readonly string[]).includes(v);
}

export function isRateRoleCode(v: unknown): v is RateRoleCode {
  return typeof v === "string" && (RATE_ROLE_CODES as readonly string[]).includes(v);
}

/* --------------------------------------------------------------------------------------------
 * Le **vocabulaire des refus**. Posé ici (et non dans un dix-septième module) parce que
 * `plan.md` § 2.2 engage **seize** fichiers et qu'un refus sans nom est exactement ce que
 * D11 reproche au dépôt : « pas de prix des services » n'est pas « pas d'erreur ».
 * Chaque refus porte un **code**, une **colonne** et les **dates** en cause : l'écran affiche,
 * l'opérateur comprend, et la preuve live (`verify-pricing-live.ts`) peut nommer ce qu'elle joue.
 * ------------------------------------------------------------------------------------------ */

export const PRICING_REFUSAL_CODES = [
  "PRICING_INPUT_INVALID",
  "PRICING_TOTAL_OVERFLOW",
  "RATE_CARD_ABSENT",
  "RATE_CARD_OVERLAP",
  "RATE_CARD_IMMUTABLE",
  "MARGIN_FULL_REFUSED",
  "FX_RATE_ABSENT",
  "TAX_RATE_ABSENT",
  "TAX_PACK_INCOMPLETE",
  "SCHEDULE_SHARE_SUM",
  "SCHEDULE_LINE_KIND",
  "PRICE_VERSION_ISSUED",
  "PRICE_VERSION_TARGET_AMBIGUOUS",
  "FAMILY_CODE_UNKNOWN",
] as const;

export type PricingRefusalCode = (typeof PRICING_REFUSAL_CODES)[number];

/** Erreur **nominative** du moteur : jamais un `throw new Error("invalide")` muet. */
export class PricingError extends Error {
  readonly code: PricingRefusalCode;
  readonly details: Record<string, string | number | null>;

  constructor(code: PricingRefusalCode, message: string, details: Record<string, string | number | null> = {}) {
    super(`${code} — ${message}`);
    this.name = "PricingError";
    this.code = code;
    this.details = details;
  }
}

export function assertKnownFamilyCode(v: unknown): void {
  if (!isServiceFamilyCode(v)) {
    throw new PricingError("FAMILY_CODE_UNKNOWN", `famille de prestation hors liste fermée`, {
      recu: typeof v === "string" ? v : String(v),
      attendus: SERVICE_FAMILY_CODES.join(", "),
    });
  }
}

/* --------------------------------------------------------------------------------------------
 * Le **type de ligne partagé**. Ajout ici (et non dans un dix-septième module, que `plan.md`
 * § 2.2 n'engage pas) : une ligne chiffrée est du **vocabulaire**, comme les listes fermées.
 * Les modules de famille (`flat`, `regie`, `internal-cost`, …) produisent tous la **même** forme,
 * celle que `erp_price_version_lines` reçoit — colonne par colonne, nommée comme la base.
 * ------------------------------------------------------------------------------------------ */

/** Une ligne du calcul : la **copie gelée** de ce qui a produit le montant (invariant 6, D-5). */
export type PricingLine = {
  position: number;
  description: string;
  /** Prestation d'origine : **trace**, jamais chemin de résolution (D-5). */
  serviceId: string | null;
  rateCardId: string | null;
  /** La `valid_from` de la carte utilisée — c'est ce que FR-003 exige dans la trace. */
  cardValidFrom: string | null;
  quantityHundredths: number;
  rateCents: number;
  /** Une des `RATE_UNITS` bornées en base (`erp_price_version_lines_unit_chk`). */
  rateUnit: string;
  lineTotalCents: number;
  /** Ce que le moteur a utilisé, en clair : famille, rôle, monnaie, date. */
  resolvedFrom?: {
    familyCode: string | null;
    roleCode: string | null;
    rateKind: string;
    currency: string;
    at: string | null;
  };
};

/** Les totaux d'une version, dans les colonnes que la base reçoit. */
export type PricingTotals = {
  subtotalCents: number;
  taxBps: number;
  taxCents: number;
  totalCents: number;
  costCents: number | null;
  marginBps: number | null;
  currency: string;
};

/** La trace re-calculable (FR-003) : ce qui, rejoué, rend le même montant. */
export type PriceTrace = {
  engineVersion: string;
  roundingRule: string;
  lines: PricingLine[];
  cards: Array<Record<string, string | number | null>>;
  inputs: Record<string, unknown>;
  totals: PricingTotals;
};
