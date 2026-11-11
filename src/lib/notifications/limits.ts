/**
 * Feature 021 / P056 — les bornes du réveil, en UN SEUL ENDROIT (FR-006).
 *
 * Pourquoi ce module existe séparément alors qu'il ne contient que des constantes : un scan
 * non borné est un scan qui ne finit pas, et une borne déclarée à trois endroits finit par en
 * contredire un. Tout ce qui plafonne et tout ce qui liste les `kind` licites vit ici ; la
 * route, le dépôt, l'écran et les tests le RAPPELLENT au lieu de le recopier.
 *
 * LE DUO CODE ↔ BASE est vérifié, pas affirmé : `scripts/apply-0020.mjs` relit les trois
 * CHECK de `kernel_notifications` dans `pg_get_constraintdef` et compare aux listes ci
 * -dessous. Sortie mesurée du 29/10/2026 : `KINDS base=[…] code=[…]` identiques, et idem
 * pour `SEVERITIES` et `ENTITY_KINDS`. Un `kind` ajouté ici sans migration serait refusé
 * par la base (`23514`), et un `kind` présent en base sans entrée ici serait une alerte
 * que le code ne saurait ni nommer ni traduire.
 *
 * Module PUR : aucun import de la base, aucune date système, aucun I/O.
 */
import type { DocKind } from "@/lib/erp/numbering";

/** Horizon par défaut d'un scan : les échéances des 7 prochains jours (et le déjà-passé). */
export const HORIZON_DEFAULT_DAYS = 7;
/**
 * Horizon minimum accepté : un horizon de zéro jour ne « réveille » rien, il ne regarde que le
 * passé. Écrit en CONSTANTE et non en littéral parce que la route, l'écran et le client doivent
 * afficher la MÊME borne que le juge — deux écritures du même `1` finissent par se contredire.
 */
export const HORIZON_MIN_DAYS = 1;
/**
 * Horizon maximum accepté. La borne est basse délibérément : « dans onze mois » n'est pas
 * une alerte, c'est un calendrier. Une demande hors borne est refusée (`400`), pas réduite
 * en silence — réduire sans le dire serait mentir sur ce qui a été regardé.
 */
export const HORIZON_MAX_DAYS = 30;
/** Lignes lues par source. Au-delà, la source est dite tronquée et AUCUNE révocation n'y est jugée. */
export const MAX_ROWS_PER_SOURCE = 50;
/** Signaux retenus par scan, toutes sources confondues. */
export const MAX_SIGNALS_PER_SCAN = 100;
/**
 * Espaces de travail traversés par scan. Justification mesurée : `listDeliverables` est
 * SCOPÉE SUR UN PROJET (`production/repository.ts:143`), donc parcourir les livrables de
 * tout le tenant oblige à une lecture par espace. Sans borne, un scan serait O(espaces).
 */
export const MAX_PROJECTS_SCANNED = 20;
/**
 * Demandes d'approbation relues par scan. Même justification que ci-dessus, mesurée :
 * la seule lecture existante des approbations est **par mission** (`approvalstore.ts:304`,
 * `listForMission(tenantId, missionId)`), donc parcourir les demandes du tenant oblige à une
 * lecture par mission en attente. Au-delà de la borne, la source est DITE tronquée et aucune
 * révocation n'y est jugée — le plafond est une limite de lecture, pas une preuve que le fait
 * a cessé.
 */
export const MAX_APPROVAL_LOOKUPS = 20;
/**
 * Alertes vivantes relues par scan (le stock à confronter au relevé). Au-delà, AUCUNE
 * révocation n'est jugée sur qui que ce soit et le scan le dit : trier les 200 plus récentes
 * pour éteindre les autres serait une extinction décidée par un plafond de lecture.
 */
export const MAX_LIVE_ALERTS_JUDGED = 200;
/**
 * Fin de validité d'une demande d'approbation : une demande `pending` est dite « sur le point
 * d'expirer » quand il lui reste au plus `1 / APPROVAL_EXPIRING_LIFE_DIVISOR` de sa propre durée
 * de validité (fraction du temps VÉCU, non d'une durée absolue).
 *
 * UNE MESURE A CORRIGÉ L'ÉCRITURE INITIALE : la borne était une fenêtre ABSOLUE de 24 heures.
 * Relue dans `kernel/approval.ts:103-118`, la durée réelle accordée par le noyau vaut **15 min par
 * défaut** (`DEFAULT_APPROVAL_TTL_MS`) et est **bornée à [1 min, 24 h]** (`MIN_/MAX_APPROVAL_TTL_MS`,
 * appliquée à l'écriture par `execution.ts:166`). Une fenêtre absolue de 24 h couvrait donc
 * TOUJOURS une demande vivante : `approval_expiring` devenait l'étiquette par défaut et
 * `approval_pending` une **branche morte en production** — un signal qui s'applique à tout ne
 * signale rien. La fraction est la seule forme qui reste juste quel que soit le `TTL` configuré.
 *
 * C'est ICI que le seuil est décidé, et nulle part ailleurs : `signals.ts` compare le reste à
 * `expiresAt - requestedAt` divisé par cette constante, donc changer le tiers se fait en un
 * endroit et se relit dans le test.
 */
export const APPROVAL_EXPIRING_LIFE_DIVISOR = 3;

/** Colonnes `varchar` de `kernel_notifications`, bornées EN BASE par un CHECK. */
export const MAX_TITLE_CHARS = 200;
export const MAX_BODY_CHARS = 500;
export const MAX_DEDUPE_KEY_CHARS = 160;

/**
 * Les treize signaux licites — liste fermée, DUO avec le CHECK `kernel_notifications_kind_chk`.
 * Chaque entrée est un fait que le noyau a DÉJÀ écrit : aucun de ces kinds n'invente un état.
 *
 * LES DEUX DERNIÈRES ENTRÉES VIENNENT DE `0032`, ET LE DUO EST EN SUSPENSION tant que
 * l'acte D-1 n'est pas joué. La liste **mesurée** en base le 29/10/2026 (`limits.test.ts`,
 * relue dans `pg_get_constraintdef`) en portait **onze** ; `drizzle/0032_pipeline_followups_
 * schedules.sql` § 5 en déclare **treize** et n'est **pas appliqué** (`log/v7-probe-0032.log`).
 * Écrire ici dans le sens code → base est le seul ordre qui ne casse rien : la base refuse
 * aujourd'hui une ligne `followup_due` (`23514`), et `0032` n'est pas rejoué pour faire passer
 * un compte. L'état est NOMMÉ (invariant 15), pas ravalé.
 */
export const NOTIFICATION_KINDS = [
  "invoice_overdue",
  "invoice_due_soon",
  "deliverable_overdue",
  "deliverable_due_soon",
  "deliverable_blocked",
  "approval_pending",
  "approval_expiring",
  "mission_awaiting_approval",
  "orchestrated_blocked",
  "orchestrated_timed_out",
  "deal_expected_close",
  "followup_due",
  "installment_due",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Les trois degrés d'urgence, DUO avec `kernel_notifications_severity_chk`. */
export const NOTIFICATION_SEVERITIES = ["info", "warning", "urgent"] as const;
export type NotificationSeverity = (typeof NOTIFICATION_SEVERITIES)[number];

/**
 * Les huit natures d'objet signalable, DUO avec `kernel_notifications_entity_kind_chk`.
 * Même suspension que `NOTIFICATION_KINDS` : `followup` et `installment` sont déclarées par
 * `0032` § 5, pas encore par la base.
 */
export const NOTIFICATION_ENTITY_KINDS = [
  "document",
  "deliverable",
  "mission",
  "approval",
  "orchestrated",
  "deal",
  "followup",
  "installment",
] as const;
export type NotificationEntityKind = (typeof NOTIFICATION_ENTITY_KINDS)[number];

/**
 * Les sources que le scan sait lire. Chaque source porte la portée de domaine dont elle a
 * BESOIN pour être lue — c'est la mécanique de la décision 4 : `notification:read` n'ouvre
 * aucun domaine, donc une source sans la portée adéquate est DECLARÉE non lue (`skippedSources`)
 * au lieu d'être lue par surprise ou passée sous silence.
 */
export const NOTIFICATION_SOURCES = [
  "erp_documents",
  "prd_deliverables",
  "kernel_missions",
  "kernel_mission_approvals",
  "kernel_orchestrated_missions",
  "crm_deals",
  "crm_followups",
  "erp_document_installments",
] as const;
export type NotificationSource = (typeof NOTIFICATION_SOURCES)[number];

/** Source du scan → portée de domaine requise. `mission:read` suffit aux trois sources noyau. */
export const SOURCE_REQUIRED_SCOPE: Record<NotificationSource, string> = {
  erp_documents: "erp:read",
  prd_deliverables: "production:read",
  kernel_missions: "mission:read",
  kernel_mission_approvals: "mission:read",
  kernel_orchestrated_missions: "mission:read",
  crm_deals: "crm:read",
  crm_followups: "crm:read",
  erp_document_installments: "erp:read",
};

/**
 * `kind` → nature d'objet + urgence portée. La sévérité n'est PAS une couleur d'écran :
 * c'est le second terme du contrat `ProactiveAction` du catalogue `#8` (« action suggérée +
 * urgence »). Le jugement écrit ici est simple et relisible :
 *   * `urgent` = une somme due est en retard, ou le noyau est **arrêté** en attendant un
 *     humain (approbation en attente ou sur le point d'expirer, mission orchestrée bloquée
 *     ou expirée) ;
 *   * `warning` = ça glisse (livrable en retard ou bloqué, mission en attente dont
 *     l'approbation se lit par sa propre alerte) ;
 *   * `info` = ça arrive (échéance dans l'horizon, clôture attendue).
 *
 * LES DEUX LIGNES `0032`, ET POURQUOI ELLES NE SONT PAS `urgent`. Une relance due n'est ni une
 * somme due en retard ni le noyau arrêté : c'est une tâche humaine qui **glisse** si on ne la
 * fait pas, donc `warning`. Et une échéance de règlement **dans l'horizon** est un rappel, donc
 * `info` : le retard d'argent sur un document est déjà dit par `invoice_overdue`, et une seconde
 * alerte plus urgente sur le même fait divis l'attention au lieu de la donner (même raison que
 * le livrable bloqué qui ne produit pas sa propre alerte d'échéance, `signals.ts:299`).
 */
export const KIND_META: Record<NotificationKind, { entityKind: NotificationEntityKind; severity: NotificationSeverity }> = {
  invoice_overdue: { entityKind: "document", severity: "urgent" },
  invoice_due_soon: { entityKind: "document", severity: "info" },
  deliverable_overdue: { entityKind: "deliverable", severity: "warning" },
  deliverable_due_soon: { entityKind: "deliverable", severity: "info" },
  deliverable_blocked: { entityKind: "deliverable", severity: "warning" },
  approval_pending: { entityKind: "approval", severity: "urgent" },
  approval_expiring: { entityKind: "approval", severity: "urgent" },
  mission_awaiting_approval: { entityKind: "mission", severity: "warning" },
  orchestrated_blocked: { entityKind: "orchestrated", severity: "urgent" },
  orchestrated_timed_out: { entityKind: "orchestrated", severity: "urgent" },
  deal_expected_close: { entityKind: "deal", severity: "info" },
  followup_due: { entityKind: "followup", severity: "warning" },
  installment_due: { entityKind: "installment", severity: "info" },
};

/** Les kinds qui portent un chiffre de temps (et donc un `as_of` qui date le jugement). */
const TIME_BEARING_KINDS: readonly NotificationKind[] = [
  "invoice_overdue",
  "invoice_due_soon",
  "deliverable_overdue",
  "deliverable_due_soon",
  "approval_expiring",
  "deal_expected_close",
  "followup_due",
  "installment_due",
];

export function isNotificationKind(value: unknown): value is NotificationKind {
  return typeof value === "string" && (NOTIFICATION_KINDS as readonly string[]).includes(value);
}

export function isNotificationSeverity(value: unknown): value is NotificationSeverity {
  return typeof value === "string" && (NOTIFICATION_SEVERITIES as readonly string[]).includes(value);
}

export function isNotificationEntityKind(value: unknown): value is NotificationEntityKind {
  return typeof value === "string" && (NOTIFICATION_ENTITY_KINDS as readonly string[]).includes(value);
}

export function isNotificationSource(value: unknown): value is NotificationSource {
  return typeof value === "string" && (NOTIFICATION_SOURCES as readonly string[]).includes(value);
}

/** Un signal se date s'il énonce un nombre de jours ; un blocage se date aussi, mais ne compte pas. */
export function kindCarriesTime(kind: NotificationKind): boolean {
  return TIME_BEARING_KINDS.includes(kind);
}

/** Sévérité du kind, source unique. `null` si le kind n'est pas connu du code. */
export function severityOf(kind: NotificationKind): NotificationSeverity {
  return KIND_META[kind].severity;
}

export function entityKindOf(kind: NotificationKind): NotificationEntityKind {
  return KIND_META[kind].entityKind;
}

/**
 * Horizon demandé → valeur effective, ou erreur explicite. `undefined` = le défaut.
 * Le refus est typé et non silencieux : une valeur écrasée sans le dire ferait croire à
 * l'opérateur que tout a été regardé (FR-006, SC-007).
 */
export function resolveHorizonDays(requested: unknown): { ok: true; days: number } | { ok: false; reason: string } {
  if (requested === undefined || requested === null || requested === "") {
    return { ok: true, days: HORIZON_DEFAULT_DAYS };
  }
  const n = typeof requested === "number" ? requested : Number(requested);
  if (!Number.isInteger(n)) {
    return { ok: false, reason: "horizon doit être un nombre entier de jours." };
  }
  if (n < HORIZON_MIN_DAYS || n > HORIZON_MAX_DAYS) {
    return { ok: false, reason: `horizon hors borne : ${HORIZON_MIN_DAYS}..${HORIZON_MAX_DAYS} jours.` };
  }
  return { ok: true, days: n };
}

/**
 * Ramène une étiquette dans la borne de la colonne, SANS la tronquer en silence : le
 * résultat porte `…` quand il a été coupé, et la longueur d'origine est mesurable. Une
 * étiquette coupée sans marque serait un mensonge sur la source.
 */
export function clipLabel(value: string, max: number): string {
  if (value.length <= max) return value;
  if (max <= 1) return value.slice(0, max);
  return `${value.slice(0, max - 1).trimEnd()}…`;
}

/** Clé de déduplication : `{source}:{entité}:{kind}`. Stable, lisible, bornée. */
export function dedupeKeyOf(source: NotificationSource, entityId: string, kind: NotificationKind): string {
  return clipLabel(`${source}:${entityId}:${kind}`, MAX_DEDUPE_KEY_CHARS);
}

/**
 * LECTURE INVERSE de la clé : quelle source jugerait une révocation sur cette alerte. Elle vit
 * ici, à côté de la fabrique, parce que deux moitiés d'un même format écrites séparément sont
 * deux formats. Une clé dont le premier segment n'est pas une source connue rend `null` : le
 * dépôt ne révoque jamais sur une source qu'il ne sait pas nommer.
 *
 * LIMITE MESURÉE ET ASSUMÉE : la clé est tronquée à 160 caractères, donc un identifiant
 * démesurément long pourrait avaler le `:kind` final. La source reste toujours lisible : le
 * premier segment survit à la troncature (6 à 30 caractères). Une clé tronquée ne peut PAS être
 * départagée entre deux objets d'une même source ; la base refuserait alors la seconde insertion
 * (`23505`), et l'identifiant d'objet en base tient dans un `uuid` (36) - jamais le cas en pratique.
 */
export function sourceOfDedupeKey(key: string): NotificationSource | null {
  const segment = key.split(":")[0];
  return isNotificationSource(segment) ? segment : null;
}

/**
 * Le type d'une source ERP, rappelé depuis le module qui le possède. Écrit ici plutôt que
 * recopié : `signals.ts` ne doit pas pouvoir accepter un `kind` de document que l'ERP ne
 * produit pas.
 */
export type ErpDocKind = DocKind;
