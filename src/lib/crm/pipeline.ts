/**
 * Feature 016 — pipeline CRM (module PUR, sans I/O ni base).
 *
 * Trois responsabilités, et rien d'autre :
 *   1. nommer les étapes et les états d'un contact, en français, à un seul endroit ;
 *   2. décider si une transition d'étape est LÉGALE — règle testable, pas une
 *      convention d'interface : `won` est terminal, `lost` ne se rouvre que vers
 *      `negotiation`, et on n'avance jamais en arrière dans les étapes ouvertes ;
 *   3. calculer la vue du pipeline (totaux par colonne, total pondéré).
 *
 * L'argent est un ENTIER de centimes. Aucun flottant n'entre ici : `formatAmountCents`
 * est déterministe (séparateur de milliers U+202F, virgule décimale) et ne dépend
 * ni de la locale du serveur ni de celle du navigateur.
 *
 * Feature 044 (C-123) : la liste est passée de **six** à **dix** étapes — trois paliers de
 * veille (`relance_1..3`, la « veille de prospection » de D11) et une troisième issue
 * (`dead`, après trois relances closes sans réponse). La borne est **duo** : ces dix valeurs
 * **et** `crm_deals_stage_chk` dans `drizzle/0032`, comparés par `pipeline-relances.test.ts`.
 */

export const DEAL_STAGES = [
  "new",
  "qualified",
  "proposal",
  "negotiation",
  "relance_1",
  "relance_2",
  "relance_3",
  "won",
  "lost",
  "dead",
] as const;
export type DealStage = (typeof DEAL_STAGES)[number];

/** Étapes encore « ouvertes » : le pipeline, par opposition aux trois issues. */
export const OPEN_STAGES = [
  "new",
  "qualified",
  "proposal",
  "negotiation",
  "relance_1",
  "relance_2",
  "relance_3",
] as const;
export type OpenDealStage = (typeof OPEN_STAGES)[number];

/**
 * Les trois paliers de VEILLE (décision D11 du propriétaire) : le devis est parti, la
 * réponse tarde. Ils sont ordonnés et on n'en saute pas un — un saut effacerait la
 * trace de ce qui a réellement été demandé au client.
 */
export const RELANCE_STAGES = ["relance_1", "relance_2", "relance_3"] as const;
export type RelanceStage = (typeof RELANCE_STAGES)[number];

export const CONTACT_STATUSES = ["lead", "prospect", "client", "archived"] as const;
export type ContactStatus = (typeof CONTACT_STATUSES)[number];

export const DEAL_STAGE_LABELS: Record<DealStage, string> = {
  new: "Nouveau",
  qualified: "Qualifié",
  proposal: "Proposition",
  negotiation: "Négociation",
  relance_1: "Relance 1",
  relance_2: "Relance 2",
  relance_3: "Relance 3",
  won: "Gagnée",
  lost: "Perdue",
  dead: "Sans réponse",
};

export const CONTACT_STATUS_LABELS: Record<ContactStatus, string> = {
  lead: "Prospect entrant",
  prospect: "Prospect qualifié",
  client: "Client",
  archived: "Archivé",
};

/**
 * Probabilité conventionnelle par étape, en pourcentage entier. Sert UNIQUEMENT au
 * total pondéré affiché : ce n'est pas une prévision, c'est une moyenne de lecture.
 */
export const DEAL_STAGE_PROBABILITY: Record<DealStage, number> = {
  new: 10,
  qualified: 25,
  proposal: 50,
  negotiation: 75,
  relance_1: 45,
  relance_2: 35,
  relance_3: 25,
  won: 100,
  lost: 0,
  dead: 0,
};

export function isDealStage(value: unknown): value is DealStage {
  return typeof value === "string" && (DEAL_STAGES as readonly string[]).includes(value);
}

export function isRelanceStage(value: unknown): value is RelanceStage {
  return typeof value === "string" && (RELANCE_STAGES as readonly string[]).includes(value);
}

/** Rang d'un palier de veille (1, 2, 3), `null` pour toute autre étape. */
export function relanceRank(stage: string): number | null {
  const index = RELANCE_STAGES.indexOf(stage as RelanceStage);
  return index === -1 ? null : index + 1;
}

/**
 * Le palier de veille qui suit une étape. `proposal` et `negotiation` entrent en
 * veille (`relance_1`) ; `relance_3` n'a pas de palier suivant — la sortie s'appelle
 * alors `won`, `lost` ou `dead`, et c'est un humain qui la demande.
 */
export function nextRelanceStage(from: DealStage): RelanceStage | null {
  if (from === "proposal" || from === "negotiation") return "relance_1";
  const rank = relanceRank(from);
  if (rank === null || rank >= RELANCE_STAGES.length) return null;
  return RELANCE_STAGES[rank] ?? null;
}

export function isOpenStage(value: unknown): value is OpenDealStage {
  return typeof value === "string" && (OPEN_STAGES as readonly string[]).includes(value);
}

export function isContactStatus(value: unknown): value is ContactStatus {
  return typeof value === "string" && (CONTACT_STATUSES as readonly string[]).includes(value);
}

export function contactStatusLabel(status: string): string {
  return isContactStatus(status) ? CONTACT_STATUS_LABELS[status] : status;
}

export function dealStageLabel(stage: string): string {
  return isDealStage(stage) ? DEAL_STAGE_LABELS[stage] : stage;
}

// --- Transitions -------------------------------------------------------------

export type TransitionCheck = { ok: true } | { ok: false; reason: string };

/**
 * Une transition d'étape est-elle légale ?
 *
 *   * même étape              → oui (réenregistrer un formulaire n'est pas un recul) ;
 *   * `won`                   → TERMINAL : plus aucune sortie, pas même vers `lost` ;
 *   * `dead`                  → TERMINAL aussi : une affaire sans réponse ne se décrète
 *                               pas vivante, elle repasse par une relance demandée à
 *                               l'humain (et donc par `lost → negotiation`, pas par un
 *                               retour libre) ;
 *   * `lost`                  → une seule réouverture, vers `negotiation` ;
 *   * vers `dead`             → **seulement** depuis `relance_3` : trois relances closes
 *                               sans réponse, sinon ce n'est pas un sans-réponse, c'est
 *                               une abandonnée prétextée ;
 *   * vers un palier de veille → `relance_1` depuis `proposal` ou `negotiation` **seules**,
 *                               et `relance_N` depuis `relance_{N-1}` **seul** : on ne
 *                               saute pas un palier ;
 *   * vers `won` ou `lost`    → permis depuis N'IMPORTE quelle étape ouverte, veille
 *                               comprise ;
 *   * entre étapes ouvertes   → AVANCER seulement. Un recul demandé est refusé : il
 *                              effacerait le sens du suivi commercial.
 *
 * Refuser ici plutôt qu'à l'écran : le serveur est la seule autorité, l'interface
 * ne fait que griser ce que cette fonction interdit.
 */
export function canTransition(from: DealStage, to: DealStage): TransitionCheck {
  if (from === to) return { ok: true };

  if (from === "won") {
    return { ok: false, reason: "Une affaire gagnée est close : son étape ne change plus." };
  }

  if (from === "dead") {
    return {
      ok: false,
      reason: `« ${DEAL_STAGE_LABELS.dead} » est terminal : une affaire sans réponse ne se réactive pas d'elle-même.`,
    };
  }

  if (from === "lost") {
    if (to === "negotiation") return { ok: true };
    return { ok: false, reason: "Une affaire perdue ne se rouvre qu'en négociation." };
  }

  if (to === "dead") {
    if (from === "relance_3") return { ok: true };
    return {
      ok: false,
      reason:
        `Un sans-réponse se mérite : on n'y passe que depuis « ${DEAL_STAGE_LABELS.relance_3} » ` +
        `(étape courante : « ${DEAL_STAGE_LABELS[from]} »).`,
    };
  }

  const rangCible = relanceRank(to);
  if (rangCible !== null) {
    const admissible =
      rangCible === 1 ? from === "proposal" || from === "negotiation" : relanceRank(from) === rangCible - 1;
    if (!admissible) {
      const parOu = rangCible === 1 ? "« Proposition » ou « Négociation »" : `« ${RELANCE_STAGES[rangCible - 2]} »`;
      return {
        ok: false,
        reason:
          `On entre en veille par ${DEAL_STAGE_LABELS[to]} (${to}) depuis ${parOu} : ` +
          `on ne saute pas un palier de relance.`,
      };
    }
    return { ok: true };
  }

  // `from` est ici une étape ouverte, `to` une issue.
  if (to === "won" || to === "lost") return { ok: true };

  const fromIndex = OPEN_STAGES.indexOf(from as OpenDealStage);
  const toIndex = OPEN_STAGES.indexOf(to as OpenDealStage);
  if (toIndex <= fromIndex) {
    return {
      ok: false,
      reason: `Recul d'étape refusé : « ${DEAL_STAGE_LABELS[from]} » ne revient pas à « ${DEAL_STAGE_LABELS[to]} ».`,
    };
  }
  return { ok: true };
}

/** Étapes proposables depuis une étape donnée — ce que l'interface peut afficher. */
export function allowedStagesFrom(from: DealStage): DealStage[] {
  return DEAL_STAGES.filter((to) => canTransition(from, to).ok);
}

// --- Argent ------------------------------------------------------------------

export const MAX_AMOUNT_CENTS = 1_000_000_000; // 10 000 000,00 — borne volontaire

/**
 * `1234567` → `12 345,67`. Déterministe : espace fine insécable (U+202F) pour les
 * milliers, virgule pour les décimales, signe conservé.
 */
export function formatAmountCents(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.trunc(cents) : 0;
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const units = Math.floor(abs / 100);
  const decimals = abs % 100;
  const grouped = String(units).replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f");
  return `${negative ? "-" : ""}${grouped},${String(decimals).padStart(2, "0")}`;
}

/** `1234567` + `EUR` → `12 345,67 EUR`. */
export function formatDealAmount(cents: number, currency: string): string {
  return `${formatAmountCents(cents)} ${currency}`;
}

/**
 * Saisie libre → centimes. Accepte `12 500`, `12 500,00`, `12500.5`, `12 500,5 €`.
 * Renvoie `null` si la chaîne n'est pas un montant exploitable (jamais 0 par défaut :
 * un montant illisible doit être signalé, pas silencieusement ramené à zéro).
 */
export function parseAmountToCents(raw: string): number | null {
  const cleaned = raw
    .replace(/[\s\u00a0\u202f]/g, "")
    .replace(/€|EUR/gi, "")
    .replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;

  const [units, decimals = ""] = cleaned.split(".");
  const cents = Number(units) * 100 + Number(decimals.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > MAX_AMOUNT_CENTS) return null;
  return cents;
}

// --- Dates -------------------------------------------------------------------

/**
 * `AAAA-MM-JJ` réellement existant. `2026-02-30` est refusé : la regex seule
 * accepterait un jour inexistant que PostgreSQL rejetterait plus tard, en 500.
 */
export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
  );
}

const MONTHS_FR = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];

/** `2026-11-30` → `30 novembre 2026`. Chaîne invalide → renvoyée telle quelle. */
export function formatIsoDateFr(value: string | null): string {
  if (!value || !isIsoDate(value)) return value ?? "—";
  const [y, m, d] = value.split("-").map(Number);
  return `${d} ${MONTHS_FR[m - 1]} ${y}`;
}

// --- Vue du pipeline ---------------------------------------------------------

export interface PipelineDeal {
  id: string;
  title: string;
  amountCents: number;
  currency: string;
  stage: string;
  contactName: string;
  expectedCloseDate: string | null;
}

export interface PipelineColumn {
  stage: OpenDealStage;
  label: string;
  probability: number;
  deals: PipelineDeal[];
  /** Somme brute des montants de la colonne (0 si vide). */
  totalCents: number;
  /** Somme pondérée par la probabilité conventionnelle de l'étape. */
  weightedCents: number;
}

export interface PipelineOutcome {
  stage: "won" | "lost" | "dead";
  label: string;
  deals: PipelineDeal[];
  totalCents: number;
}

export interface PipelineView {
  columns: PipelineColumn[];
  outcomes: PipelineOutcome[];
  openCount: number;
  openTotalCents: number;
  weightedTotalCents: number;
  wonCount: number;
  wonTotalCents: number;
  lostCount: number;
  /** Affaires closes **sans réponse** (trois relances jouées, aucun retour du client). */
  deadCount: number;
  /** Devise dominante des affaires affichées (`EUR` si aucune). */
  currency: string;
  headline: string;
}

const DEFAULT_CURRENCY = "EUR";

/**
 * Construit la vue du pipeline. Les montants de devises différentes ne sont PAS
 * additionnés entre eux : un total mélangeant EUR et USD serait un chiffre faux.
 * Le total n'est donc calculé que sur les affaires de la devise dominante, et
 * `headline` dit laquelle. Les autres restent visibles dans les colonnes.
 */
export function buildPipelineView(deals: PipelineDeal[]): PipelineView {
  const normalized: PipelineDeal[] = deals.map((d) => ({
    ...d,
    // Étape inconnue : impossible (CHECK en base). Si cela arrivait, la montrer comme
    // « Nouveau » vaut mieux que la faire disparaître du pipeline.
    stage: isDealStage(d.stage) ? d.stage : "new",
  }));

  const counts = new Map<string, number>();
  for (const d of normalized) counts.set(d.currency, (counts.get(d.currency) ?? 0) + 1);
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const currency = ranked.length > 0 ? ranked[0][0] : DEFAULT_CURRENCY;

  const sameCurrency = (d: PipelineDeal) => d.currency === currency;

  const columns: PipelineColumn[] = OPEN_STAGES.map((stage) => {
    const columnDeals = normalized.filter((d) => d.stage === stage);
    const probability = DEAL_STAGE_PROBABILITY[stage];
    const totalCents = columnDeals.filter(sameCurrency).reduce((sum, d) => sum + d.amountCents, 0);
    return {
      stage,
      label: DEAL_STAGE_LABELS[stage],
      probability,
      deals: columnDeals,
      totalCents,
      weightedCents: Math.round((totalCents * probability) / 100),
    };
  });

  const outcomes: PipelineOutcome[] = (["won", "lost", "dead"] as const).map((stage) => {
    const outcomeDeals = normalized.filter((d) => d.stage === stage);
    return {
      stage,
      label: DEAL_STAGE_LABELS[stage],
      deals: outcomeDeals,
      totalCents: outcomeDeals.filter(sameCurrency).reduce((sum, d) => sum + d.amountCents, 0),
    };
  });

  const openCount = columns.reduce((n, c) => n + c.deals.length, 0);
  const openTotalCents = columns.reduce((sum, c) => sum + c.totalCents, 0);
  const weightedTotalCents = columns.reduce((sum, c) => sum + c.weightedCents, 0);
  const won = outcomes[0];
  const lost = outcomes[1];
  const dead = outcomes[2];

  const headline =
    openCount === 0
      ? "Pipeline vide"
      : `${openCount} affaire${openCount > 1 ? "s" : ""} ouverte${openCount > 1 ? "s" : ""} · ${formatDealAmount(openTotalCents, currency)}`;

  return {
    columns,
    outcomes,
    openCount,
    openTotalCents,
    weightedTotalCents,
    wonCount: won.deals.length,
    wonTotalCents: won.totalCents,
    lostCount: lost.deals.length,
    deadCount: dead.deals.length,
    currency,
    headline,
  };
}

// --- Validation d'interface ---------------------------------------------------

/** Comparaison accent- et casse-insensible : « Société Générale » = « societe generale ». */
export function normalizeLabel(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export type NameCheck = { ok: true; value: string } | { ok: false; error: string };

/**
 * Un contact homonyme dans le même tenant est presque toujours un doublon de saisie.
 * On prévient avant l'appel réseau, mais c'est le serveur qui reste l'autorité (il
 * ne peut y avoir d'unicité sur le nom : deux « Jean Martin » existent vraiment).
 */
export function validateContactName(
  raw: string,
  existing: ReadonlyArray<{ id: string; name: string }>,
  ignoreId?: string,
): NameCheck {
  const value = raw.trim().replace(/\s+/g, " ");
  if (value.length === 0) return { ok: false, error: "Le nom du contact est requis." };
  if (value.length > 150) return { ok: false, error: "Nom trop long (150 caractères maximum)." };

  const target = normalizeLabel(value);
  const clash = existing.find((c) => c.id !== ignoreId && normalizeLabel(c.name) === target);
  if (clash) {
    return { ok: false, error: `Un contact nommé « ${clash.name} » existe déjà.` };
  }
  return { ok: true, value };
}
