/**
 * Feature 021 / P056 — dépôt du réveil borné (SERVER-ONLY, tenant-first).
 *
 * LE SCAN NE LIT RIEN DE NOUVEAU : il RAPPELLE les lectures déjà gouvernées des domaines (FR-001).
 * Aucune SQL directe sur `erp_documents`, `prd_deliverables`, `kernel_missions`,
 * `kernel_mission_approvals`, `kernel_orchestrated_missions` ou `crm_deals` n'est écrite ici — une
 * seconde projection par domaine serait un second chemin d'accès, avec ses propres oublis de
 * `WHERE tenant_id`. Ce dépôt n'a donc pas le choix du filtre : il est déjà dans la fonction appelée.
 *
 * LECTURES ET ÉCRITURES SÉPARÉES, ET C'EST VOLONTAIRE : toutes les lectures de domaine passent
 * D'ABORD, puis la dérivation, puis les écritures. Si une lecture échoue, le scan échoue (FR-016)
 * et **rien n'a été écrit** — un scan partiellement lu qui aurait déjà posé des alertes rendrait
 * un état qu'il ne peut plus juger. Un scan qui n'a pas pu lire ne dit pas « rien à signaler ».
 *
 * LA SOURCE NON LUE EST DITE, JAMAIE TUE (FR-010, décision 4) : `notification:read` n'ouvre aucun
 * domaine. Une source dont le principal n'a pas la portée de domaine est rendue dans
 * `skippedSources[{ source, reason }]`, et AUCUNE alerte de ce domaine ne naît. Inversement, une
 * source lue mais **tronquée** par une borne est exclue des révocations : éteindre une alerte au
 * motif « l'objet n'était pas dans les 50 lignes relues » serait effacer un fait réel à cause d'un
 * plafond.
 *
 * IDEMPOTENCE ARBITRÉE PAR LA BASE, PAS PAR LE CODE : `kernel_notifications_dedupe_active_unique`
 * (index unique PARTIEL `WHERE revoked_at IS NULL`, prouvé en vif par `apply-0020.mjs` : doublon
 * vivant refusé `23505`, clé libérée après révocation) tient la règle. Le dépôt pré-lit les clés
 * vivantes pour distinguer « nouveauté » de « rafraîchissement », mais DEUX SCANS CONCURRENTS
 * peuvent tous deux croire à une nouveauté : l'un insère, l'autre voit `ON CONFLICT DO NOTHING`
 * ne rien rendre et le compte `alreadyPresent`. C'est la raison pour laquelle le comptage ne vient
 * JAMAIS du pré-lecture seul.
 *
 * UNE ALERTEN'EST PAS UNE REFONTE : si le fait est toujours là, la ligne est **rafraîchie**
 * (`title`, `body`, `as_of`), jamais recréée, et `read_at` / `dismissed_at` ne sont pas touchés.
 * Sans cela, FR-009 (« une alerte lue ne reparaît pas ») et SC-003 (`created = 0` au second scan)
 * s'excluraient mutuellement, et le relevé daté pourrirait.
 *
 * CONTRAINTE MESURÉE : le pilote `drizzle-orm/neon-http` n'offre aucun `db.transaction(` (0
 * occurrence dans `src`). Chaque écriture ci-dessous tient donc dans UNE SEULE instruction, garde
 * comprise (`WHERE … revoked_at IS NULL`), et une écriture qui ne rend aucune ligne est rendue
 * comme telle au lieu d'être devinée.
 *
 * DESTINATAIRE : la ligne est adressée au principal de la session, résolue SERVEUR. La clé de
 * déduplication est unique **par tenant**, donc un second opérateur du même tenant ne crée pas sa
 * copie du même fait — il retrouve la clé prise (`alreadyPresent`) et l'alerte reste lisible par
 * celui à qui elle a été adressée. Hypothèse écrite du spec (§ Hypothèses) : un opérateur par
 * tenant. Le jour où deux opérateurs coexistent, c'est la clé qui doit changer de granularité —
 * pas la lecture.
 */
import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { kernelNotifications } from "@/lib/db/schema";
import type { KernelNotification } from "@/lib/db/schema";
import { KernelError } from "@/lib/kernel/errors";
import { defaultApprovalStore, type ApprovalRecord } from "@/lib/kernel/approvalstore";
import { defaultMissionStore, type MissionStore } from "@/lib/kernel/missionstore";
import { listOrchestratedMissions } from "@/lib/kernel/orchestrated-store";
import { listDocuments, type DocumentRow } from "@/lib/erp/repository";
import { todayIsoUtc } from "@/lib/erp/schedule";
import { listProjects } from "@/lib/projects/repository";
import { listDeliverables, type DeliverableRow } from "@/lib/production/repository";
import { listDeals, type DealRow } from "@/lib/crm/repository";
// Moteur `#30` — geste D du 08/11/2026 : les deux sources qui n'avaient AUCUN producteur. La relance et
// l'échéance sont LUES ici, bornées comme les autres, et passées au module pur qui les dérive déjà
// (`signals.ts` → `fromFollowups` / `fromInstallments`, écrits en `specs/044` et jamais alimentés).
import { listFollowups, type FollowupRow } from "@/lib/crm/followups-store";
import { listInstallments, type InstallmentRow } from "@/lib/erp/installments-store";
import type { MissionRecord } from "@/lib/kernel/mission";
import type { OrchestratedMission } from "@/lib/db/schema";
import { deriveSignals, type ProactiveAction } from "./signals";
import { stateOf, assertMarkRead, assertDismiss, isVisible, shouldRevoke, type NotificationState } from "./state";
import {
  HORIZON_DEFAULT_DAYS,
  MAX_APPROVAL_LOOKUPS,
  MAX_LIVE_ALERTS_JUDGED,
  MAX_PROJECTS_SCANNED,
  MAX_ROWS_PER_SOURCE,
  SOURCE_REQUIRED_SCOPE,
  resolveHorizonDays,
  sourceOfDedupeKey,
  type NotificationSource,
} from "./limits";

// --- Rendu -------------------------------------------------------------------

/** Une ligne de notification telle que la route la rend : l'état est DÉRIVÉ, jamais une colonne. */
export interface NotificationRow {
  id: string;
  kind: string;
  dedupeKey: string;
  title: string;
  body: string | null;
  severity: string;
  entityKind: string;
  entityId: string;
  projectId: string | null;
  asOf: string;
  createdAt: string;
  readAt: string | null;
  dismissedAt: string | null;
  revokedAt: string | null;
  state: NotificationState;
}

export interface SkippedSource {
  source: NotificationSource;
  reason: string;
}

export interface ScanCounters {
  /** Lignes de domaine réellement lues, toutes sources confondues. */
  read: number;
  /** Alertes nées de ce scan. */
  created: number;
  /** Alertes vivantes dont le relevé a été redaté sans recréer de ligne. */
  refreshed: number;
  /** Signaux dont la clé était déjà prise (par cette lecture ou par un scan concurrent). */
  alreadyPresent: number;
  /** Alertes éteintes parce que le fait signalé a cessé. */
  revoked: number;
  /** Lignes portant une date que le code ne sait pas lire. */
  undatable: number;
}

export interface ScanResult {
  /** Le jour sur lequel le relevé a été jugé — tout chiffre dérivé se relit contre lui. */
  asOf: string;
  horizonDays: number;
  counters: ScanCounters;
  skippedSources: SkippedSource[];
  /** Sources dont la lecture a été bornée : aucune révocation n'y a été jugée, et c'est dit. */
  truncatedSources: NotificationSource[];
  /**
   * Une révocation qui n'a PAS pu être jugée sur l'ensemble du stock, et pourquoi. `null` = le
   * stock tenait dans la borne. Rendu plutôt que tu : « rien à éteindre » et « je n'ai pas pu
   * juger » sont deux états différents, et les confondre laisserait croire à un stock assaini.
   */
  revocationSkipped: string | null;
  /** Signaux dérivés (avant écriture) — le total rendu par `counters.created + refreshed + alreadyPresent`. */
  signals: number;
}

function toRow(n: KernelNotification): NotificationRow {
  return {
    id: n.id,
    kind: n.kind,
    dedupeKey: n.dedupeKey,
    title: n.title,
    body: n.body,
    severity: n.severity,
    entityKind: n.entityKind,
    entityId: n.entityId,
    projectId: n.projectId,
    asOf: n.asOf,
    createdAt: n.createdAt.toISOString(),
    readAt: n.readAt ? n.readAt.toISOString() : null,
    dismissedAt: n.dismissedAt ? n.dismissedAt.toISOString() : null,
    revokedAt: n.revokedAt ? n.revokedAt.toISOString() : null,
    state: stateOf({ readAt: n.readAt ? n.readAt.toISOString() : null, dismissedAt: n.dismissedAt ? n.dismissedAt.toISOString() : null, revokedAt: n.revokedAt ? n.revokedAt.toISOString() : null }),
  };
}

// --- Lecture des domaines ----------------------------------------------------

/**
 * Ce que le scan a sous la main après ses lectures : les lignes par source, et ce que chaque
 * lecture a dû dire sur elle-même (portée absente, borne atteinte).
 */
interface DomainRead {
  erpDocuments: DocumentRow[];
  deliverables: DeliverableRow[];
  missions: MissionRecord[];
  approvals: ApprovalRecord[];
  orchestrated: OrchestratedMission[];
  deals: DealRow[];
  /** Relances ouvertes (moteur #30) — `result === null`, triées par jour attendu. */
  followups: FollowupRow[];
  /** Échéances des documents en recouvrement (moteur #30) — mêmes documents que `erpDocuments`. */
  installments: Array<InstallmentRow & { projectId: string | null; documentNumber: string }>;
  skipped: SkippedSource[];
  truncated: NotificationSource[];
  /** Sources dont la population lue est COMPLÈTE — seules jugeables pour une révocation. */
  judged: Set<NotificationSource>;
  rowsRead: number;
}

function hasScope(scopes: readonly string[], required: string): boolean {
  return scopes.includes(required);
}

/**
 * Les six lectures de domaine, chacune gardée par SA portée. Le magasin du noyau est requis pour
 * les trois sources noyau : absent, la source est dite non lue plutôt que devinée.
 */
async function readDomains(tenantId: string, scopes: readonly string[], todayIso: string): Promise<DomainRead> {
  const skipped: SkippedSource[] = [];
  const truncated: NotificationSource[] = [];
  const judged = new Set<NotificationSource>();

  const out: DomainRead = {
    erpDocuments: [],
    deliverables: [],
    missions: [],
    approvals: [],
    orchestrated: [],
    deals: [],
    followups: [],
    installments: [],
    skipped,
    truncated,
    judged,
    rowsRead: 0,
  };

  // --- ERP -------------------------------------------------------------------
  if (!hasScope(scopes, SOURCE_REQUIRED_SCOPE.erp_documents)) {
    skipped.push({ source: "erp_documents", reason: `portée ${SOURCE_REQUIRED_SCOPE.erp_documents} absente` });
  } else {
    // Seuls les documents en recouvrement peuvent signaler : un devis n'est pas une somme due.
    // Filtrer à la lecture est un gain de bornes, pas une décision — `settlementOf` juge encore.
    out.erpDocuments = await listDocuments(tenantId, MAX_ROWS_PER_SOURCE, { kind: "invoice" });
    out.rowsRead += out.erpDocuments.length;
    if (out.erpDocuments.length >= MAX_ROWS_PER_SOURCE) truncated.push("erp_documents");
    else judged.add("erp_documents");
  }

  // --- Production ------------------------------------------------------------
  if (!hasScope(scopes, SOURCE_REQUIRED_SCOPE.prd_deliverables)) {
    skipped.push({ source: "prd_deliverables", reason: `portée ${SOURCE_REQUIRED_SCOPE.prd_deliverables} absente` });
  } else {
    const projects = await listProjects(tenantId, MAX_PROJECTS_SCANNED);
    // `listDeliverables` est scopée sur un projet (mesure `production/repository.ts:143`) : la
    // population du tenant s'obtient espace par espace. Le budget est donc 1 + N lectures, N borné.
    let complete = projects.length < MAX_PROJECTS_SCANNED;
    for (const project of projects) {
      const rows = await listDeliverables(tenantId, project.id, MAX_ROWS_PER_SOURCE);
      out.rowsRead += rows.length;
      // La borne de 50 lignes est PAR ESPACE ; la source n'est jugée complète que si AUCUN espace
      // n'a été coupé et que la liste des espaces elle-même n'a pas été coupée.
      if (rows.length >= MAX_ROWS_PER_SOURCE) complete = false;
      out.deliverables.push(...rows);
    }
    if (!complete) truncated.push("prd_deliverables");
    else judged.add("prd_deliverables");
  }

  // --- Noyau : missions, approbations, orchestrées --------------------------
  const missionStore: MissionStore | null = hasScope(scopes, SOURCE_REQUIRED_SCOPE.kernel_missions)
    ? defaultMissionStore()
    : null;
  if (!hasScope(scopes, SOURCE_REQUIRED_SCOPE.kernel_missions)) {
    skipped.push({ source: "kernel_missions", reason: `portée ${SOURCE_REQUIRED_SCOPE.kernel_missions} absente` });
    skipped.push({
      source: "kernel_mission_approvals",
      reason: `portée ${SOURCE_REQUIRED_SCOPE.kernel_mission_approvals} absente`,
    });
  } else if (!missionStore) {
    skipped.push({ source: "kernel_missions", reason: "persistance du runtime indisponible" });
    skipped.push({ source: "kernel_mission_approvals", reason: "persistance du runtime indisponible" });
  } else {
    out.missions = await missionStore.listForTenant(tenantId, MAX_ROWS_PER_SOURCE);
    out.rowsRead += out.missions.length;
    const missionsComplete = out.missions.length < MAX_ROWS_PER_SOURCE;
    if (missionsComplete) judged.add("kernel_missions");
    else truncated.push("kernel_missions");

    // Les approbations ne se lisent QUE par mission (`approvalstore.ts:304`). Une demande `pending`
    // n'existe que pendant que sa mission attend la décision : ce sont ces missions-là qui sont
    // relues, dans la limite de MAX_APPROVAL_LOOKUPS lectures.
    const awaiting = out.missions.filter((m) => m.state === "awaiting_approval");
    const approvalStore = defaultApprovalStore();
    if (!approvalStore) {
      skipped.push({ source: "kernel_mission_approvals", reason: "persistance du runtime indisponible" });
    } else if (!missionsComplete) {
      // La liste des missions a été coupée : des missions en attente ont pu échapper au scan, donc
      // la source n'est pas jugée complète — aucune de ses alertes ne sera révoquée.
      truncated.push("kernel_mission_approvals");
    } else {
      const looked = awaiting.slice(0, MAX_APPROVAL_LOOKUPS);
      if (awaiting.length > MAX_APPROVAL_LOOKUPS) truncated.push("kernel_mission_approvals");
      else {
        let overflow = false;
        for (const mission of looked) {
          const rows = await approvalStore.listForMission(tenantId, mission.id);
          out.rowsRead += rows.length;
          // `listForMission` ne prend pas de `limit` : la borne est appliquée ici, côté cumul.
          if (out.approvals.length + rows.length > MAX_ROWS_PER_SOURCE) {
            overflow = true;
            break;
          }
          out.approvals.push(...rows);
        }
        if (overflow) truncated.push("kernel_mission_approvals");
        else judged.add("kernel_mission_approvals");
      }
    }

    if (!hasScope(scopes, SOURCE_REQUIRED_SCOPE.kernel_orchestrated_missions)) {
      skipped.push({
        source: "kernel_orchestrated_missions",
        reason: `portée ${SOURCE_REQUIRED_SCOPE.kernel_orchestrated_missions} absente`,
      });
    } else {
      out.orchestrated = await listOrchestratedMissions(tenantId, MAX_ROWS_PER_SOURCE);
      out.rowsRead += out.orchestrated.length;
      if (out.orchestrated.length >= MAX_ROWS_PER_SOURCE) truncated.push("kernel_orchestrated_missions");
      else judged.add("kernel_orchestrated_missions");
    }
  }

  // --- CRM -------------------------------------------------------------------
  if (!hasScope(scopes, SOURCE_REQUIRED_SCOPE.crm_deals)) {
    skipped.push({ source: "crm_deals", reason: `portée ${SOURCE_REQUIRED_SCOPE.crm_deals} absente` });
    skipped.push({ source: "crm_followups", reason: `portée ${SOURCE_REQUIRED_SCOPE.crm_followups} absente` });
  } else {
    out.deals = await listDeals(tenantId, MAX_ROWS_PER_SOURCE);
    out.rowsRead += out.deals.length;
    if (out.deals.length >= MAX_ROWS_PER_SOURCE) truncated.push("crm_deals");
    else judged.add("crm_deals");

    // Moteur `#30` — RELANCES OUVERTES (geste D). `openOnly` filtre à la lecture ; la dérivation juge
    // encore le jour, et une relance faite (`result` posé) ne signale plus.
    if (!hasScope(scopes, SOURCE_REQUIRED_SCOPE.crm_followups)) {
      skipped.push({ source: "crm_followups", reason: `portée ${SOURCE_REQUIRED_SCOPE.crm_followups} absente` });
    } else {
      out.followups = await listFollowups(tenantId, { limit: MAX_ROWS_PER_SOURCE, openOnly: true, todayIso });
      out.rowsRead += out.followups.length;
      if (out.followups.length >= MAX_ROWS_PER_SOURCE) truncated.push("crm_followups");
      else judged.add("crm_followups");
    }
  }

  // --- Moteur `#30` : ÉCHÉANCES des documents en recouvrement (geste D) ------
  //
  // `listInstallments` se lit PAR DOCUMENT (`installments-store.ts:92`). La population s'obtient donc en
  // parcourant les factures déjà lues pour `#8` — pas de seconde lecture des documents, et le budget reste
  // borné par `MAX_ROWS_PER_SOURCE`. Un document sans plan ne rend rien : ce n'est pas une erreur.
  if (!hasScope(scopes, SOURCE_REQUIRED_SCOPE.erp_document_installments)) {
    skipped.push({
      source: "erp_document_installments",
      reason: `portée ${SOURCE_REQUIRED_SCOPE.erp_document_installments} absente`,
    });
  } else if (!judged.has("erp_documents")) {
    // Les documents ont été coupés ou non lus : des échéances ont pu échapper au scan, la source n'est pas
    // jugée complète — aucune de ses alertes ne sera révoquée sur ce relevé.
    truncated.push("erp_document_installments");
  } else {
    let complet = true;
    for (const doc of out.erpDocuments) {
      const lignes = await listInstallments(tenantId, doc.id);
      out.rowsRead += lignes.length;
      if (out.installments.length + lignes.length > MAX_ROWS_PER_SOURCE) {
        complet = false;
        break;
      }
      out.installments.push(...lignes.map((l) => ({ ...l, projectId: doc.projectId, documentNumber: doc.number })));
    }
    if (complet) judged.add("erp_document_installments");
    else truncated.push("erp_document_installments");
  }

  return out;
}

/** Projection MINIMALE sur l'entrée du module pur : ce qui traverse le bord est voulu, pas subi. */
function toSignalsInput(read: DomainRead, todayIso: string, now: Date, horizonDays: number) {
  return {
    todayIso,
    now,
    horizonDays,
    erpDocuments: read.erpDocuments.map((d) => ({
      id: d.id,
      kind: d.kind,
      number: d.number,
      status: d.status,
      dueOn: d.dueOn,
      paidCents: d.paidCents,
      totalCents: d.totalCents,
      projectId: d.projectId,
    })),
    deliverables: read.deliverables.map((d) => ({
      id: d.id,
      projectId: d.projectId,
      title: d.title,
      state: d.state,
      dueOn: d.dueOn,
    })),
    missions: read.missions.map((m) => ({ id: m.id, state: m.state })),
    approvals: read.approvals.map((a) => ({
      id: a.id,
      missionId: a.missionId,
      tool: a.tool,
      status: a.status,
      expiresAt: a.expiresAt,
      // Lu avec `expiresAt` pour que la fenêtre d'expiration se juge en FRACTION de la durée
      // réellement accordée au moment de la demande — pas sur une supposition côté réveil.
      requestedAt: a.requestedAt,
    })),
    orchestrated: read.orchestrated.map((m) => ({ id: m.id, goal: m.goal, state: m.state })),
    deals: read.deals.map((d) => ({
      id: d.id,
      projectId: d.projectId,
      title: d.title,
      stage: d.stage,
      expectedCloseDate: d.expectedCloseDate,
    })),
    // Moteur `#30` — geste D : les deux sources qui n'avaient aucun producteur sont désormais alimentées.
    followups: read.followups.map((f) => ({
      id: f.id,
      dealId: f.dealId,
      projectId: null,
      title: f.title,
      channel: f.channel,
      dueOn: f.dueOn,
      result: f.result,
    })),
    installments: read.installments.map((i) => ({
      id: i.id,
      documentId: i.documentId,
      documentNumber: i.documentNumber,
      projectId: i.projectId,
      label: i.label,
      position: i.position,
      dueOn: i.dueOn,
    })),
  };
}

// --- Le scan -----------------------------------------------------------------

/**
 * Un scan borné : lectures de domaine → dérivation pure → écritures.
 *
 * `requestedHorizon` vient du CLIENT (paramètre de query) et passe par `resolveHorizonDays` :
 * une valeur hors borne est un refus typé de la route, jamais une réduction silencieuse.
 */
export async function scanTenant(args: {
  tenantId: string;
  principalId: string;
  scopes: readonly string[];
  requestedHorizon?: unknown;
  now?: Date;
}): Promise<ScanResult> {
  if (!isDatabaseConfigured()) throw KernelError.unavailable("Persistance du runtime indisponible.");
  const resolved = resolveHorizonDays(args.requestedHorizon);
  if (!resolved.ok) throw KernelError.invalidInput(resolved.reason);

  const now = args.now ?? new Date();
  const todayIso = todayIsoUtc(now);

  // 1. TOUTES les lectures d'abord. Une qui échoue fait échouer le scan avant la première écriture.
  const read = await readDomains(args.tenantId, args.scopes, todayIso);

  // 2. La dérivation est un module PUR : le même relevé se rejoue à l'identique.
  const derived = deriveSignals(toSignalsInput(read, todayIso, now, resolved.days));
  if (derived.refused) throw KernelError.invalidInput(derived.refused);

  const counters: ScanCounters = {
    read: read.rowsRead,
    created: 0,
    refreshed: 0,
    alreadyPresent: 0,
    revoked: 0,
    undatable: derived.undatable,
  };

  // 3. Confrontation au stock vivant, bornée. Au-delà de la borne, AUCUNE révocation n'est jugée.
  const live = await getDb()
    .select()
    .from(kernelNotifications)
    .where(
      and(
        eq(kernelNotifications.tenantId, args.tenantId),
        eq(kernelNotifications.principalId, args.principalId),
        isNull(kernelNotifications.revokedAt),
      ),
    )
    .orderBy(desc(kernelNotifications.createdAt))
    .limit(MAX_LIVE_ALERTS_JUDGED);

  const canJudgeRevocation = live.length < MAX_LIVE_ALERTS_JUDGED;
  const revocationSkipped = canJudgeRevocation
    ? null
    : `${live.length} alertes vivantes lues, borne de ${MAX_LIVE_ALERTS_JUDGED} atteinte : aucune révocation jugée sur ce scan`;

  const byKey = new Map(live.map((row) => [row.dedupeKey, row]));
  const signalledKeys = new Set(derived.signals.map((s) => s.dedupeKey));

  // 4a. Nouveautés et rafraîchissements, en UNE boucle sur le relevé dérivé.
  for (const signal of derived.signals) {
    const existing = byKey.get(signal.dedupeKey);
    if (!existing) {
      // Une INSERTION par nouveauté, arbitrée par l'index unique partiel : deux scans concurrents
      // qui croient tous deux à une nouveauté n'écrivent qu'UNE ligne, et l'autre compte redite.
      const inserted = await insertAlert(args.tenantId, args.principalId, signal, now);
      if (inserted > 0) counters.created += 1;
      else counters.alreadyPresent += 1;
      continue;
    }
    // Fait toujours là : le relevé est redaté, la ligne et son cycle restent les mêmes.
    if (existing.title === signal.title && existing.body === signal.body && existing.asOf === signal.asOf) {
      counters.alreadyPresent += 1;
      continue;
    }
    const changed = await refreshAlert(existing.id, args.tenantId, signal);
    if (changed) counters.refreshed += 1;
    else counters.alreadyPresent += 1;
  }

  // 4b. Vivantes non retrouvées : révocation, UNIQUEMENT si la source a été jugée complète.
  for (const row of live) {
    if (signalledKeys.has(row.dedupeKey)) continue;
    const source = sourceOfDedupeKey(row.dedupeKey);
    const state = stateOf({
      readAt: row.readAt ? row.readAt.toISOString() : null,
      dismissedAt: row.dismissedAt ? row.dismissedAt.toISOString() : null,
      revokedAt: null,
    });
    const verdict = shouldRevoke({
      state,
      sourceJudged: canJudgeRevocation && source !== null && read.judged.has(source),
      stillSignalled: false,
    });
    if (!verdict.revoke) continue;
    const revoked = await revokeAlert(row.id, args.tenantId, now);
    if (revoked) counters.revoked += 1;
  }

  return {
    asOf: todayIso,
    horizonDays: resolved.days,
    counters,
    skippedSources: read.skipped,
    truncatedSources: read.truncated,
    revocationSkipped,
    signals: derived.signals.length,
  };
}

/**
 * Le nombre de lignes posées par CETTE instruction : 1, ou 0 si la clé était déjà prise. La base
 * arbitre (`kernel_notifications_dedupe_active_unique`, index unique PARTIEL), jamais le code : le
 * pré-lecture du stock vivant sert à distinguer rafraîchissement de nouveauté, pas à décréter
 * qu'une insertion est licite.
 *
 * `ON CONFLICT DO NOTHING` SANS CIBLE, et c'est le précédent du dépôt (`approvalstore.ts:127-128`) :
 * une cible `(tenant_id, dedupe_key)` ne correspondrait pas à l'index PARTIEL, et Postgres refuserait
 * la requête (`42923`, « il n'y a aucune contrainte unique correspondant à la commande ON CONFLICT »).
 */
async function insertAlert(
  tenantId: string,
  principalId: string,
  signal: ProactiveAction,
  now: Date,
): Promise<number> {
  const inserted = await getDb()
    .insert(kernelNotifications)
    .values({
      tenantId,
      principalId,
      kind: signal.kind,
      dedupeKey: signal.dedupeKey,
      title: signal.title,
      body: signal.body,
      severity: signal.severity,
      entityKind: signal.entityKind,
      entityId: signal.entityId,
      projectId: signal.projectId,
      asOf: signal.asOf,
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: kernelNotifications.id });
  return inserted.length;
}

/**
 * Rafraîchit le relevé SANS toucher au cycle : `read_at` et `dismissed_at` ne sont pas dans le
 * `SET`. La garde `revoked_at IS NULL` couvre l'extinction intervenue entre la lecture et l'écriture
 * : une ligne éteinte ne se ré-écrit pas.
 */
async function refreshAlert(id: string, tenantId: string, signal: ProactiveAction): Promise<boolean> {
  const updated = await getDb()
    .update(kernelNotifications)
    .set({ title: signal.title, body: signal.body, asOf: signal.asOf })
    .where(
      and(
        eq(kernelNotifications.id, id),
        eq(kernelNotifications.tenantId, tenantId),
        isNull(kernelNotifications.revokedAt),
      ),
    )
    .returning({ id: kernelNotifications.id });
  return updated.length > 0;
}

/** Éteint l'alerte dont le fait a cessé. Rien n'est effacé : `revoked_at` reste daté. */
async function revokeAlert(id: string, tenantId: string, now: Date): Promise<boolean> {
  const updated = await getDb()
    .update(kernelNotifications)
    .set({ revokedAt: now })
    .where(
      and(
        eq(kernelNotifications.id, id),
        eq(kernelNotifications.tenantId, tenantId),
        isNull(kernelNotifications.revokedAt),
      ),
    )
    .returning({ id: kernelNotifications.id });
  return updated.length > 0;
}

// --- Lecture et gestes humains ----------------------------------------------

/**
 * Ce qu'un geste humain refuse, en CODE et non en seule prose. La route traduit un statut HTTP
 * depuis ce discriminant : déduire un `404` d'une chaîne (« introuvable ») serait lier le contrat
 * HTTP au mot choisi par le dépôt — et un mot qui change serait un statut qui change en silence.
 *   * `not_found`  = absence OU ligne d'un autre tenant (même réponse, FR-012) ;
 *   * `transition` = la transition est interdite par le cycle (le `CHECK` de base dit pareil) ;
 *   * `concurrent` = le cycle a bougé entre la lecture et l'écriture : la garde n'a rien touché.
 */
export type GestureRefusalCode = "not_found" | "transition" | "concurrent";

export type GestureResult =
  | { ok: true; notification: NotificationRow }
  | { ok: false; code: GestureRefusalCode; reason: string };

/**
 * Liste persistée du principal. Le `tenantId` est le PREMIER filtre ; un tenant voisin ne répond
 * rien, mot pour mot comme une absence (FR-012). Les alertes éteintes ne sont pas rendues : elles
 * ont servi, leur date reste en base.
 */
export async function listNotifications(args: {
  tenantId: string;
  principalId: string;
  limit: number;
}): Promise<{ notifications: NotificationRow[]; count: number; truncated: boolean; unread: number }> {
  if (!isDatabaseConfigured()) throw KernelError.unavailable("Persistance du runtime indisponible.");
  const rows = await getDb()
    .select()
    .from(kernelNotifications)
    .where(
      and(
        eq(kernelNotifications.tenantId, args.tenantId),
        eq(kernelNotifications.principalId, args.principalId),
        isNull(kernelNotifications.revokedAt),
      ),
    )
    .orderBy(desc(kernelNotifications.createdAt))
    .limit(args.limit);
  const notifications = rows.map(toRow);
  return {
    notifications,
    count: notifications.length,
    truncated: notifications.length >= args.limit,
    // Le compteur non lus se lit sur la fenêtre servie, et la route le dit comme tel.
    unread: notifications.filter((n) => n.state === "unread").length,
  };
}

/**
 * Marquer lu : le garde est dans l'INSTRUCTION, pas seulement dans le module. `assertMarkRead`
 * refuse une lecture sur une alerte écartée (le `CHECK` de cycle de la base dit la même chose) ;
 * le `WHERE dismissed_at IS NULL` empêche qu'un scan concurrent ait écarté l'alerte entre-temps.
 * Aucune ligne rendue = la transition n'a pas eu lieu, et l'appelant le traduit en 409/404.
 */
export async function markNotificationRead(args: {
  tenantId: string;
  principalId: string;
  id: string;
  now: Date;
}): Promise<GestureResult> {
  const existing = await readAlert(args.tenantId, args.principalId, args.id);
  if (!existing) return { ok: false, code: "not_found", reason: "Notification introuvable." };
  const check = assertMarkRead(existing.state);
  if (!check.ok) return { ok: false, code: "transition", reason: check.reason };
  if (existing.state === "read") return { ok: true, notification: existing }; // idempotent, aucune écriture

  const updated = await getDb()
    .update(kernelNotifications)
    .set({ readAt: args.now })
    .where(
      and(
        eq(kernelNotifications.id, args.id),
        eq(kernelNotifications.tenantId, args.tenantId),
        eq(kernelNotifications.principalId, args.principalId),
        isNull(kernelNotifications.revokedAt),
        isNull(kernelNotifications.dismissedAt),
      ),
    )
    .returning();
  if (!updated.length) {
    return { ok: false, code: "concurrent", reason: "La notification a changé de cycle entre la lecture et l'écriture." };
  }
  return { ok: true, notification: toRow(updated[0]) };
}

/** Écarter : geste humain. `read_at` n'est pas effacé — l'ordre des deux reste relisible. */
export async function dismissNotification(args: {
  tenantId: string;
  principalId: string;
  id: string;
  now: Date;
}): Promise<GestureResult> {
  const existing = await readAlert(args.tenantId, args.principalId, args.id);
  if (!existing) return { ok: false, code: "not_found", reason: "Notification introuvable." };
  const check = assertDismiss(existing.state);
  if (!check.ok) return { ok: false, code: "transition", reason: check.reason };
  if (existing.state === "dismissed") return { ok: true, notification: existing };

  const updated = await getDb()
    .update(kernelNotifications)
    .set({ dismissedAt: args.now })
    .where(
      and(
        eq(kernelNotifications.id, args.id),
        eq(kernelNotifications.tenantId, args.tenantId),
        eq(kernelNotifications.principalId, args.principalId),
        isNull(kernelNotifications.revokedAt),
        isNull(kernelNotifications.dismissedAt),
      ),
    )
    .returning();
  if (!updated.length) {
    return { ok: false, code: "concurrent", reason: "La notification a changé de cycle entre la lecture et l'écriture." };
  }
  return { ok: true, notification: toRow(updated[0]) };
}

/** Lecture d'UNE alerte, dans CE tenant et pour CE principal — le reste est une absence. */
async function readAlert(tenantId: string, principalId: string, id: string): Promise<NotificationRow | null> {
  if (!isDatabaseConfigured()) throw KernelError.unavailable("Persistance du runtime indisponible.");
  const [row] = await getDb()
    .select()
    .from(kernelNotifications)
    .where(
      and(
        eq(kernelNotifications.tenantId, tenantId),
        eq(kernelNotifications.principalId, principalId),
        eq(kernelNotifications.id, id),
      ),
    )
    .limit(1);
  return row ? toRow(row) : null;
}

/** Ce que l'écran peut montrer : la liste vivante, écartées et éteintes comprises hors champ. */
export function isNotificationVisible(state: NotificationState): boolean {
  return isVisible(state);
}

/** Le défaut rappelé quand le client ne demande pas d'horizon — une seule source, pas un `7` local. */
export const DEFAULT_HORIZON_DAYS = HORIZON_DEFAULT_DAYS;
