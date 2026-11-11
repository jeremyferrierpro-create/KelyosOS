/**
 * Feature 021 / P056 — la dérivation des signaux (module PUR, étage 2 du patron).
 *
 * CE QUE CE MODULE NE FAIT PAS, et c'est son intérêt : il ne lit rien, n'écrit rien, ne
 * déclenche rien. Il ne demande pas l'heure au système — `todayIso` et `now` lui sont
 * **injectés** (ADR-0001), donc le même état produit le même relevé hier, aujourd'hui et
 * dans un test. Il ne prend aucune décision : son output est le contrat `ProactiveAction`
 * du catalogue `#8` — une action **suggérée** et une **urgence** — et rien qui approuve,
 * relance ou exécute (FR-007, gouvernance « pas de relance automatique »).
 *
 * FR-003, la règle qui compte ici : l'arithmétique de retard n'est PAS réécrite. Le module
 * RAPPELLE `erp/schedule.ts` (`settlementOf`, `isOverdue`, `overdueDays`, `daysBetween`) et
 * `production/progress.ts` (`isDeliverableOverdue`), déjà prouvées en vif par les features
 * 018 et 019. Un test l'établit (`signals.delegation.test.ts`) : le nombre de jours rendu
 * vient de la fonction rappelée, pas d'une formule locale.
 *
 * UNE DATE ILLISIBLE N'EST PAS UN RETARD. `due_on` NULL = pas d'échéance = aucun signal.
 * Une date présente mais illisible = ligne **non dérivable**, comptée et rendue : inventer
 * « 0 jour » ou « aujourd'hui » ferait naître un fait que personne n'a écrit.
 *
 * LES CONTENUS SONT BORNÉS ET NON SENSIBLES (FR-015) : un numéro de document, un titre,
 * un état, une date, un nombre de jours. Jamais un montant, jamais une adresse, jamais le
 * corps d'un document, jamais la requête d'une mission.
 *
 * FEATURE 044 (P068), DEUX SOURCES DE PLUS, MÊMES LOIS. `fromFollowups` et `fromInstallments`
 * ne calculent pas leur propre arithmétique : la relance RAPPELLE `crm/followups.ts :: dueStateOf`
 * (qui dit `overdue` / `today` / `scheduled` depuis `due_on`, le résultat et le jour injecté) et
 * l'échéance RAPPELLE `daysBetween` de `erp/schedule.ts`. Un `retard` stocké serait faux dès le
 * lendemain — c'est la loi de `erp/schedule.ts`, rappelée ici aussi. Un retard d'**argent** reste
 * dit par `invoice_overdue` au niveau du document : `installment_due` ne réveille qu'une échéance
 * **à venir** dans l'horizon, parce que deux alertes sur le même fait divisent l'attention au lieu
 * de la donner (même raison que le livrable bloqué, plus bas).
 */
import { DEAL_STAGE_LABELS, isIsoDate, isOpenStage } from "@/lib/crm/pipeline";
import { dueStateOf, followupChannelLabel } from "@/lib/crm/followups";
import { daysBetween, isCollectable, isOverdue, overdueDays, settlementLabel, settlementOf } from "@/lib/erp/schedule";
import type { DocKind } from "@/lib/erp/numbering";
import { isDeliverableOverdue } from "@/lib/production/progress";
import {
  APPROVAL_EXPIRING_LIFE_DIVISOR,
  HORIZON_DEFAULT_DAYS,
  HORIZON_MAX_DAYS,
  KIND_META,
  MAX_BODY_CHARS,
  MAX_SIGNALS_PER_SCAN,
  MAX_TITLE_CHARS,
  clipLabel,
  dedupeKeyOf,
  type NotificationKind,
  type NotificationSeverity,
  type NotificationSource,
} from "./limits";

// --- Entrées : la projection minimale dont la dérivation a besoin ------------
//
// Des types volontairement plus petits que les lignes des dépôts : `signals.ts` ne doit pas
// dépendre de ce qu'une projection ajoutera demain, et le dépôt a le droit de ne transmettre
// que ces champs-là — c'est aussi ce qui empêche une matière sensible de traverser le bord
// par accident (FR-015).

export interface ErpDocInput {
  id: string;
  kind: DocKind;
  number: string;
  status: string;
  dueOn: string | null;
  paidCents: number;
  totalCents: number;
  projectId: string | null;
}

export interface DeliverableInput {
  id: string;
  projectId: string | null;
  title: string;
  state: string;
  dueOn: string | null;
}

export interface MissionInput {
  id: string;
  state: string;
}

export interface ApprovalInput {
  id: string;
  missionId: string;
  tool: string;
  status: string;
  /** ISO horodatage, NULLABLE : une demande sans fin de validité se dit quand même. */
  expiresAt: string | null;
  /**
   * ISO horodatage de la DEMANDE, lu avec `expiresAt` (`ApprovalRecord.requestedAt`, non null
   * côté magasin). La fenêtre de fin de validité se juge en FRACTION de la durée réellement
   * accordée (`expiresAt - requestedAt`) : une durée absolue dépendrait d'une configuration
   * (`APPROVAL_TTL_MS`) que le réveil ne lit pas, et se tromperait de côté à la changer.
   */
  requestedAt: string | null;
}

export interface OrchMissionInput {
  id: string;
  goal: string;
  state: string;
}

export interface DealInput {
  id: string;
  projectId: string | null;
  title: string;
  stage: string;
  expectedCloseDate: string | null;
}

/**
 * Une relance **ouverte** (`crm_followups`, feature 044). La projection volontairement minimale
 * de `0032:55-105` : `id`, l'affaire, le jour attendu, le canal et la clôture humaine.
 * NI le contenu du message, NI l'adresse du destinataire, NI un montant — FR-015, et la table
 * n'en porte pas non plus (`template_code` est un code, le texte vit dans `crm/followup-message.ts`).
 */
export interface FollowupInput {
  id: string;
  dealId: string;
  projectId: string | null;
  title: string;
  channel: string;
  /** `due_on NOT NULL` en base ; `null` ici rend la projection honnête sur ce qui n'a pas été lu. */
  dueOn: string | null;
  /** Le résultat posé par un humain. Non `null` = la relance est faite, donc ne signale plus. */
  result: string | null;
}

/**
 * Une échéance d'un document (`erp_document_installments`, feature 044). Le **rang** et le
 * **numéro du document** sont cités ; le **montant ne traverse pas le bord** — un rappel qui
 * chiffre une échéance serait une facture bis dans le réveil, et la somme se relit sur l'écran
 * de l'échéancier.
 */
export interface InstallmentInput {
  id: string;
  documentId: string;
  documentNumber: string;
  projectId: string | null;
  label: string;
  position: number;
  /**
   * `NULL` tant que l'événement déclencheur (`on_acceptance`, `on_delivery`) n'est pas constaté
   * par un humain : pas de jour, donc rien à rappeler — et surtout pas un jour inventé.
   */
  dueOn: string | null;
}

export interface SignalsInput {
  /** `AAAA-MM-JJ` en UTC — la passerelle du jour, injectée (jamais `new Date()` ici). */
  todayIso: string;
  /** Horodatage du scan, pour les seuils en heures (fin de validité d'une approbation). */
  now: Date;
  /** Horizon de veille, borné par `limits.ts`. */
  horizonDays?: number;
  erpDocuments?: readonly ErpDocInput[];
  deliverables?: readonly DeliverableInput[];
  missions?: readonly MissionInput[];
  approvals?: readonly ApprovalInput[];
  orchestrated?: readonly OrchMissionInput[];
  deals?: readonly DealInput[];
  followups?: readonly FollowupInput[];
  installments?: readonly InstallmentInput[];
}

/** Le contrat de sortie de `#8` : action suggérée + urgence, plus tout ce qu'il faut pour persister. */
export interface ProactiveAction {
  source: NotificationSource;
  kind: NotificationKind;
  dedupeKey: string;
  severity: NotificationSeverity;
  entityKind: NotificationEntityKindOf;
  entityId: string;
  projectId: string | null;
  /** Le JOUR du jugement. Un chiffre dérivé se date, sinon il se relit faux. */
  asOf: string;
  title: string;
  /** Le fait constaté, daté. */
  constat: string;
  /** Le second terme du contrat : ce que l'humain est invité à faire. Aucune exécution. */
  suggestedAction: string;
  /** `constat` + `suggestedAction`, ramené dans la borne de la colonne `body`. */
  body: string;
  daysOverdue: number | null;
  daysRemaining: number | null;
}

// Type dérivé de la table `KIND_META` de `limits.ts` : une seule source du vocabulaire des
// natures d'objet, ce module ne peut pas en inventer une hors de cette table.
type NotificationEntityKindOf = (typeof KIND_META)[NotificationKind]["entityKind"];

export interface SignalsResult {
  signals: ProactiveAction[];
  /** Lignes portant une date que le code ne sait pas lire — rendues, jamais fondues dans « rien ». */
  undatable: number;
  /** Vrai si le plafond de `MAX_SIGNALS_PER_SCAN` a été atteint : la sélection est dite, pas cachée. */
  truncated: boolean;
  /** `todayIso` invalide : AUCUN signal n'est dérivé, et ce n'est pas un « rien à signaler ». */
  refused: string | null;
}

const SEVERITY_RANK: Record<NotificationSeverity, number> = { urgent: 0, warning: 1, info: 2 };

/**
 * Ordre déterministe avant le plafond : urgence d'abord, retard le plus ancien ensuite, puis
 * la clé. Sans cette stabilité, deux scans qui dépassent le plafond ne conserveraient pas la
 * même sélection — et `created = 0` du second scan (SC-003) dépend de cette stabilité.
 */
function compareSignals(a: ProactiveAction, b: ProactiveAction): number {
  const sev = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
  if (sev !== 0) return sev;
  const over = (b.daysOverdue ?? -1) - (a.daysOverdue ?? -1);
  if (over !== 0) return over;
  return a.dedupeKey < b.dedupeKey ? -1 : a.dedupeKey > b.dedupeKey ? 1 : 0;
}

function pluralDays(n: number): string {
  return n > 1 ? `${n} jours` : `${n} jour`;
}

/** « dans N jours », sauf le jour même — un relevé qui dit « dans 0 jour » n'est pas lu. */
function remainingLabel(n: number): string {
  return n === 0 ? "aujourd'hui" : `dans ${pluralDays(n)}`;
}

/**
 * Fabrique UNE action à partir du `kind` : la sévérité et la nature d'objet viennent de
 * `KIND_META`, jamais de l'appelant. Le body se compose du constat puis du suggéré, dans la
 * borne de la colonne — une alerte coupée sans marque mentirait sur son contenu.
 */
function action(args: {
  source: NotificationSource;
  kind: NotificationKind;
  entityId: string;
  projectId: string | null;
  asOf: string;
  title: string;
  constat: string;
  suggestedAction: string;
  daysOverdue?: number | null;
  daysRemaining?: number | null;
}): ProactiveAction {
  const meta = KIND_META[args.kind];
  const body = clipLabel(`${args.constat} ${args.suggestedAction}`, MAX_BODY_CHARS);
  return {
    source: args.source,
    kind: args.kind,
    dedupeKey: dedupeKeyOf(args.source, args.entityId, args.kind),
    severity: meta.severity,
    entityKind: meta.entityKind,
    entityId: args.entityId,
    projectId: args.projectId,
    asOf: args.asOf,
    title: clipLabel(args.title, MAX_TITLE_CHARS),
    constat: args.constat,
    suggestedAction: args.suggestedAction,
    body,
    daysOverdue: args.daysOverdue ?? null,
    daysRemaining: args.daysRemaining ?? null,
  };
}

// --- Dérivation par source ---------------------------------------------------

/**
 * ERP : le retard et le règlement se jugent avec `erp/schedule.ts`, pas ici. Un devis n'est
 * pas une somme due (`settlementOf` répond `none`), une brouillon non plus, et une facture
 * soldée cesse d'être signalable sans qu'aucune écriture ne le décide — c'est exactement ce
 * qui fera naître la RÉVOCATION au scan suivant.
 */
function fromErp(rows: readonly ErpDocInput[], todayIso: string, horizon: number, out: SignalSink): void {
  for (const row of rows) {
    if (row.dueOn !== null && !isIsoDate(row.dueOn)) {
      out.undatable += 1;
      continue;
    }
    const base = { kind: row.kind, status: row.status, totalCents: row.totalCents, paidCents: row.paidCents };
    const settlement = settlementOf(base);
    if (!isCollectable(settlement)) continue; // `none` : rien à recouvrer, donc rien à signaler.

    const overdue = isOverdue({ ...base, dueOn: row.dueOn, todayIso });
    if (overdue) {
      // LE NOMBRE VIENT DE `overdueDays()`. Toute formule locale ici serait un défaut FR-003.
      const days = overdueDays({ ...base, dueOn: row.dueOn, todayIso });
      out.push(
        action({
          source: "erp_documents",
          kind: "invoice_overdue",
          entityId: row.id,
          projectId: row.projectId,
          asOf: todayIso,
          title: `Facture ${row.number} en retard de paiement`,
          constat: `Échéance du ${row.dueOn}, ${settlementLabel(settlement).toLowerCase()} : retard de ${pluralDays(days)} constaté le ${todayIso}.`,
          suggestedAction: "Ouvrir la facture pour enregistrer l'encaissement ou relancer le règlement.",
          daysOverdue: days,
        }),
      );
      continue;
    }

    const remaining = row.dueOn === null ? null : daysBetween(todayIso, row.dueOn);
    if (remaining !== null && remaining >= 0 && remaining <= horizon) {
      out.push(
        action({
          source: "erp_documents",
          kind: "invoice_due_soon",
          entityId: row.id,
          projectId: row.projectId,
          asOf: todayIso,
          title: `Facture ${row.number} : échéance ${remainingLabel(remaining)}`,
          constat: `Échéance du ${row.dueOn}, ${remainingLabel(remaining)} du relevé du ${todayIso}.`,
          suggestedAction: "Préparer le suivi avant l'échéance.",
          daysRemaining: remaining,
        }),
      );
    }
  }
}

/**
 * Production : `isDeliverableOverdue` décide du retard (un livrable `done` sort du calcul —
 * la production dit ce qui RESTE à faire), l'état `blocked` se signale sans date.
 */
function fromDeliverables(rows: readonly DeliverableInput[], todayIso: string, horizon: number, out: SignalSink): void {
  for (const row of rows) {
    if (row.dueOn !== null && !isIsoDate(row.dueOn)) {
      out.undatable += 1;
      continue;
    }
    const label = clipLabel(row.title, 80);

    if (row.state === "blocked") {
      out.push(
        action({
          source: "prd_deliverables",
          kind: "deliverable_blocked",
          entityId: row.id,
          projectId: row.projectId,
          asOf: todayIso,
          title: `Livrable bloqué : ${label}`,
          constat: `État « blocked » relevé le ${todayIso}.`,
          suggestedAction: "Ouvrir le livrable pour lever le blocage ou replanifier.",
        }),
      );
      // Un livrable bloqué est déjà signalé : son échéance ne produit pas une seconde alerte
      // sur le même objet — deux alertes pour une seule action attendue diviseraient l'urgence
      // au lieu de la dire.
      continue;
    }

    if (isDeliverableOverdue({ state: row.state, dueOn: row.dueOn, todayIso }) && row.dueOn !== null) {
      const days = daysBetween(row.dueOn, todayIso);
      out.push(
        action({
          source: "prd_deliverables",
          kind: "deliverable_overdue",
          entityId: row.id,
          projectId: row.projectId,
          asOf: todayIso,
          title: `Livrable en retard : ${label}`,
          constat: `Échéance du ${row.dueOn} dépassée de ${pluralDays(days)} au relevé du ${todayIso} (état ${row.state}).`,
          suggestedAction: "Ouvrir l'espace de travail pour avancer ou replanifier le livrable.",
          daysOverdue: days,
        }),
      );
      continue;
    }

    const remaining = row.dueOn === null ? null : daysBetween(todayIso, row.dueOn);
    if (row.state !== "done" && remaining !== null && remaining >= 0 && remaining <= horizon) {
      out.push(
        action({
          source: "prd_deliverables",
          kind: "deliverable_due_soon",
          entityId: row.id,
          projectId: row.projectId,
          asOf: todayIso,
          title: `Livrable à échéance proche : ${label}`,
          constat: `Échéance du ${row.dueOn} ${remainingLabel(remaining)} (relevé du ${todayIso}, état ${row.state}).`,
          suggestedAction: "Vérifier que le livrable pourra être terminé à temps.",
          daysRemaining: remaining,
        }),
      );
    }
  }
}

/**
 * Missions simples : le noyau écrit `awaiting_approval`, le réveil le DIT. Il n'y a ni
 * relance, ni approbation, ni commentaire sur la requête de l'opérateur — une notification
 * ne recopie pas la demande de travail.
 */
function fromMissions(rows: readonly MissionInput[], todayIso: string, out: SignalSink): void {
  for (const row of rows) {
    if (row.state !== "awaiting_approval") continue;
    out.push(
      action({
        source: "kernel_missions",
        kind: "mission_awaiting_approval",
        entityId: row.id,
        projectId: null,
        asOf: todayIso,
        title: `Mission ${row.id.slice(0, 8)} attend une approbation`,
        constat: `État « awaiting_approval » relevé le ${todayIso}.`,
        suggestedAction: "Ouvrir la mission dans le cockpit pour décider — aucune décision n'est prise ici.",
      }),
    );
  }
}

/**
 * Approbations : UN signal par demande. `pending` dans la fenêtre de fin de validité →
 * `approval_expiring` (le plus précis des deux) ; sinon `approval_pending`. Une demande
 * `approved`, `denied` ou `expired` ne signale rien : c'est ce qui fera naître la révocation
 * de l'alerte vivante, sans qu'aucune reprise ne soit déclenchée (US3.3 — le signal dit que
 * c'est expiré et s'arrête là, la relance appartient à l'humain).
 *
 * UNE DEMANDE `pending` DONT LA FIN DE VALIDITÉ EST DÉPASSÉE reste `pending` en base : mesuré
 * dans `approvalstore.ts`, le noyau ne bascule sur `expired` qu'à la tentative de décision
 * (`:294-297`), jamais à la lecture (`listForMission` rend le statut stocké). Le réveil ne peut
 * donc ni se taire (la demande n'est plus décidable et personne n'en avertit l'opérateur) ni
 * mentir (le statut stocké n'est pas `expired`). La liste des `kind` étant fermée et sans
 * `approval_expired`, l'alerte rend le `pending` ET la date dépassée, et l'action suggérée
 * renvoie au cockpit : c'est là, sous la main de l'humain, que le noyau requalifiera la demande.
 */
function fromApprovals(rows: readonly ApprovalInput[], todayIso: string, now: Date, out: SignalSink): void {
  const nowMs = now.getTime();
  for (const row of rows) {
    if (row.status !== "pending") continue;
    const label = clipLabel(row.tool, 60);
    // `Date.parse` sur une chaîne illisible donne `NaN` : la ligne est comptée non dérivable,
    // mais l'attente reste un fait lu — elle est donc signalée SANS mention d'expiration.
    const expiryMs = row.expiresAt === null ? null : Date.parse(row.expiresAt);
    const readable = expiryMs !== null && Number.isFinite(expiryMs);
    if (row.expiresAt !== null && !readable) out.undatable += 1;

    // `pending` dont la fin de validité est dépassée : le noyau ne bascule sur `expired` qu'à la
    // tentative de décision (`approvalstore.ts:294-297`), jamais à la lecture. Le fait lu est donc
    // double — statut `pending` ET date dépassée — et le rendre comme une simple attente cacherais
    // une demande que plus personne ne peut décider sans requalification du noyau.
    const lapsed = readable && expiryMs <= nowMs;
    if (lapsed) {
      out.push(
        action({
          source: "kernel_mission_approvals",
          kind: "approval_pending",
          entityId: row.id,
          projectId: null,
          asOf: todayIso,
          title: `Approbation en attente à requalifier : ${label}`,
          constat: `Statut « pending » relevé le ${todayIso} pour l'outil « ${label} », fin de validité du ${row.expiresAt} dépassée sans requalification par le noyau.`,
          suggestedAction: "Ouvrir la demande dans le cockpit pour la requalifier par une décision — aucune décision n'est prise ici.",
        }),
      );
      continue;
    }

    // Dernier TIERS de la durée de validité réellement accordée (et pas encore atteinte) : le
    // signal le plus précis. La durée se relit sur la ligne (`requestedAt` → `expiresAt`) plutôt
    // que d'être supposée, donc la fenêtre suit le `APPROVAL_TTL_MS` effectif au lieu d'un
    // 24 h figé qui recouvrirait toute demande vivante. `lifetime` nul ou illicite (horodatage de
    // demande non lisible, demande postérieure à sa propre fin de validité) : le réveil NE PRÉTEND
    // PAS savoir quand ça expire — il rend l'attente, sans mention d'expiration.
    const requestedMs = row.requestedAt === null ? null : Date.parse(row.requestedAt);
    // Les deux gardes `Number.isFinite` tiennent dans l'expression (et non dans `readable`) pour
    // que le compilateur prouve que la soustraction porte sur des nombres — la même condition que
    // `readable`, écrite deux fois exprès plutôt qu'un `!` qui masquerait le `null`.
    const lifetime =
      expiryMs !== null && Number.isFinite(expiryMs) && requestedMs !== null && Number.isFinite(requestedMs)
        ? expiryMs - requestedMs
        : null;
    const remaining = expiryMs !== null && Number.isFinite(expiryMs) ? expiryMs - nowMs : null;
    const expiring =
      readable && lifetime !== null && lifetime > 0 && remaining !== null && remaining > 0 && remaining <= lifetime / APPROVAL_EXPIRING_LIFE_DIVISOR;
    if (expiring) {
      out.push(
        action({
          source: "kernel_mission_approvals",
          kind: "approval_expiring",
          entityId: row.id,
          projectId: null,
          asOf: todayIso,
          title: `Approbation sur le point d'expirer : ${label}`,
          constat: `Demande en attente pour l'outil « ${label} », fin de validité le ${row.expiresAt} (relevé du ${todayIso}).`,
          suggestedAction: "Décider dans le cockpit avant la fin de validité — aucune décision n'est prise ici.",
        }),
      );
      continue;
    }
    out.push(
      action({
        source: "kernel_mission_approvals",
        kind: "approval_pending",
        entityId: row.id,
        projectId: null,
        asOf: todayIso,
        title: `Approbation en attente : ${label}`,
        // UNE DATE ILLISIBLE NE SE RECOPIE PAS COMME SI ELLE ÉTAIT LUE. Défaut révélé par le test
        // T019 : la mention `row.expiresAt ?` rendait le texte brut (`valide jusqu'au bientôt`), ce
        // qui aurait fait dire à l'alerte une validité que le module vient pourtant de compter non
        // lisible. La ligne est donc dite non lisible, sans repasser par la valeur.
        constat: `Demande en attente pour l'outil « ${label} », relevé du ${todayIso}${
          readable ? `, valide jusqu'au ${row.expiresAt}` : row.expiresAt !== null ? ", fin de validité non lisible" : ""
        }.`,
        suggestedAction: "Ouvrir la demande pour approuver ou refuser.",
      }),
    );
  }
}

/**
 * Orchestrées : `blocked` et `timed_out` sont des états ÉCRITS par le noyau (LOT 7/15), pas
 * des déductions sur un horodatage. Le relevé cite le but tronqué — un but non tronqué
 * dépasserait la borne du titre, et une coupure sans marque serait une citation fausse.
 */
function fromOrchestrated(rows: readonly OrchMissionInput[], todayIso: string, out: SignalSink): void {
  for (const row of rows) {
    const goal = clipLabel(row.goal, 90);
    if (row.state === "blocked") {
      out.push(
        action({
          source: "kernel_orchestrated_missions",
          kind: "orchestrated_blocked",
          entityId: row.id,
          projectId: null,
          asOf: todayIso,
          title: `Mission orchestrée bloquée : ${goal}`,
          constat: `État « blocked » relevé le ${todayIso} (mission ${row.id.slice(0, 8)}).`,
          suggestedAction: "Ouvrir la mission pour traiter l'étape bloquée — aucune reprise automatique n'est demandée.",
        }),
      );
    } else if (row.state === "timed_out") {
      out.push(
        action({
          source: "kernel_orchestrated_missions",
          kind: "orchestrated_timed_out",
          entityId: row.id,
          projectId: null,
          asOf: todayIso,
          title: `Mission orchestrée expirée : ${goal}`,
          constat: `État « timed_out » relevé le ${todayIso} (mission ${row.id.slice(0, 8)}).`,
          suggestedAction: "Ouvrir la mission pour décider de la suite.",
        }),
      );
    }
  }
}

/**
 * CRM : `deal_expected_close` parle d'une clôture ATTENDUE — une date dans l'horizon, sur une
 * affaire encore ouverte. Une date déjà passée n'est PAS ce signal (la liste des kinds est
 * fermée et le litige d'une affaire glissante n'est pas une échéance qui arrive) ; rien n'est
 * émis, et l'alerte précédente sera révoquée faute d'objet.
 */
function fromDeals(rows: readonly DealInput[], todayIso: string, horizon: number, out: SignalSink): void {
  for (const row of rows) {
    if (!isOpenStage(row.stage)) continue;
    if (row.expectedCloseDate === null) continue;
    if (!isIsoDate(row.expectedCloseDate)) {
      out.undatable += 1;
      continue;
    }
    const remaining = daysBetween(todayIso, row.expectedCloseDate);
    if (remaining < 0 || remaining > horizon) continue;
    const stage = (DEAL_STAGE_LABELS as Record<string, string>)[row.stage] ?? row.stage;
    out.push(
      action({
        source: "crm_deals",
        kind: "deal_expected_close",
        entityId: row.id,
        projectId: row.projectId,
        asOf: todayIso,
        title: `Clôture attendue : ${clipLabel(row.title, 90)}`,
        constat: `Date de clôture prévue le ${row.expectedCloseDate}, ${remainingLabel(remaining)} (affaire en étape « ${stage} », relevé du ${todayIso}).`,
        suggestedAction: "Ouvrir l'affaire pour préparer la suite du pipeline.",
        daysRemaining: remaining,
      }),
    );
  }
}

/**
 * CRM — feature 044 : une relance **ouverte** dont le jour est venu ou passé.
 *
 * L'état n'est PAS calculé ici : `dueStateOf` de `crm/followups.ts` le rend déjà pour l'écran, et
 * deux formules du même retard finiraient par se contredire entre la liste et le réveil. Une
 * relance **clos** par un humain (`result` non `null`) ne signale rien — c'est ce qui éteindra son
 * alerte au scan suivant, sans qu'aucune reprise ni aucun cron ne soit requis.
 *
 * Aucun montant, aucune adresse, aucun contenu de message : `title` est celui que l'humain a saisi,
 * ramené dans la borne, et le canal se nomme par son libellé (`followupChannelLabel`).
 */
function fromFollowups(rows: readonly FollowupInput[], todayIso: string, horizon: number, out: SignalSink): void {
  for (const row of rows) {
    if (row.result !== null) continue;
    if (row.dueOn !== null && !isIsoDate(row.dueOn)) {
      out.undatable += 1;
      continue;
    }
    if (row.dueOn === null) continue; // pas de jour lu = pas de jour à rappeler : rien est un rendu, pas un 0.

    const state = dueStateOf({ result: row.result, dueOn: row.dueOn, todayIso });
    const label = clipLabel(row.title, 90);
    const channel = followupChannelLabel(row.channel);

    if (state === "overdue") {
      const days = daysBetween(row.dueOn, todayIso);
      out.push(
        action({
          source: "crm_followups",
          kind: "followup_due",
          entityId: row.id,
          projectId: row.projectId,
          asOf: todayIso,
          title: `Relance en retard : ${label}`,
          constat: `Jour attendu du ${row.dueOn} dépassé de ${pluralDays(days)} au relevé du ${todayIso} (canal ${channel}, affaire ${row.dealId.slice(0, 8)}).`,
          suggestedAction: "Ouvrir l'affaire pour faire la relance ou la replanifier — aucune relance n'est exécutée ici.",
          daysOverdue: days,
        }),
      );
      continue;
    }

    const remaining = daysBetween(todayIso, row.dueOn);
    if (remaining > horizon) continue;
    out.push(
      action({
        source: "crm_followups",
        kind: "followup_due",
        entityId: row.id,
        projectId: row.projectId,
        asOf: todayIso,
        title: remaining === 0 ? `Relance du jour : ${label}` : `Relance ${remainingLabel(remaining)} : ${label}`,
        constat: `Relance prévue le ${row.dueOn}, ${remainingLabel(remaining)} du relevé du ${todayIso} (canal ${channel}, affaire ${row.dealId.slice(0, 8)}).`,
        suggestedAction: "Préparer le geste de relance — la décision et l'exécution restent humaines.",
        daysRemaining: remaining,
      }),
    );
  }
}

/**
 * ERP — feature 044 : une échéance **à venir** dans l'horizon.
 *
 * Le retard d'argent n'est PAS ce signal : `invoice_overdue` le dit déjà au niveau du document, et
 * une seconde alerte plus urgente sur le même fait partagerait l'attention au lieu de la donner.
 * Une échéance sans `due_on` est une échéance dont l'événement déclencheur n'a pas été constaté :
 * le réveil ne devine pas le jour, il se tait sur cette ligne (loi de `0032:131-136`).
 * Aucun montant ne traverse le bord — le rang et le numéro du document suffisent à retrouver la
 * ligne sur l'écran de l'échéancier.
 */
function fromInstallments(rows: readonly InstallmentInput[], todayIso: string, horizon: number, out: SignalSink): void {
  for (const row of rows) {
    if (row.dueOn !== null && !isIsoDate(row.dueOn)) {
      out.undatable += 1;
      continue;
    }
    if (row.dueOn === null) continue;
    const remaining = daysBetween(todayIso, row.dueOn);
    if (remaining < 0 || remaining > horizon) continue;
    out.push(
      action({
        source: "erp_document_installments",
        kind: "installment_due",
        entityId: row.id,
        projectId: row.projectId,
        asOf: todayIso,
        title: `Échéance ${row.position} de ${row.documentNumber} : ${clipLabel(row.label, 60)}`,
        constat: `Rang ${row.position} de l'échéancier de ${row.documentNumber}, attendu le ${row.dueOn}, ${remainingLabel(remaining)} du relevé du ${todayIso}.`,
        suggestedAction: "Ouvrir l'échéancier pour préparer le rappel avant le jour.",
        daysRemaining: remaining,
      }),
    );
  }
}

/** Accumulateur interne : les signaux et le compteur de lignes non dérivables. */
interface SignalSink {
  signals: ProactiveAction[];
  undatable: number;
  push(a: ProactiveAction): void;
}

function makeSink(): SignalSink {
  const signals: ProactiveAction[] = [];
  return {
    signals,
    undatable: 0,
    push(a) {
      signals.push(a);
    },
  };
}

/**
 * Le scan pur : lignes lues + jour + horodatage → actions suggérées.
 *
 * `todayIso` invalide est un REFUS typé, pas un vide : rendre « aucun signal » sur une date
 * illisible ferait croire que rien ne presse (FR-016). Le plafond de signaux est appliqué
 * APRÈS ordre déterministe et est rendu par `truncated`.
 */
export function deriveSignals(input: SignalsInput): SignalsResult {
  const horizon = input.horizonDays ?? HORIZON_DEFAULT_DAYS;
  if (!isIsoDate(input.todayIso)) {
    return { signals: [], undatable: 0, truncated: false, refused: "todayIso doit être un AAAA-MM-JJ valide." };
  }
  if (!Number.isInteger(horizon) || horizon < 1 || horizon > HORIZON_MAX_DAYS) {
    return { signals: [], undatable: 0, truncated: false, refused: `horizon hors borne : 1..${HORIZON_MAX_DAYS} jours.` };
  }

  const out = makeSink();
  fromErp(input.erpDocuments ?? [], input.todayIso, horizon, out);
  fromDeliverables(input.deliverables ?? [], input.todayIso, horizon, out);
  fromMissions(input.missions ?? [], input.todayIso, out);
  fromApprovals(input.approvals ?? [], input.todayIso, input.now, out);
  fromOrchestrated(input.orchestrated ?? [], input.todayIso, out);
  fromDeals(input.deals ?? [], input.todayIso, horizon, out);
  fromFollowups(input.followups ?? [], input.todayIso, horizon, out);
  fromInstallments(input.installments ?? [], input.todayIso, horizon, out);

  const ordered = [...out.signals].sort(compareSignals);
  const truncated = ordered.length > MAX_SIGNALS_PER_SCAN;
  return {
    signals: ordered.slice(0, MAX_SIGNALS_PER_SCAN),
    undatable: out.undatable,
    truncated,
    refused: null,
  };
}
