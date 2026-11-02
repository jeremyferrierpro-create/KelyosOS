/**
 * KelyOS — LOT 7 · Service de persistance des missions orchestrées.
 *
 * Point d'accès unique entre l'orchestrateur gouverné (LOT 6) et la base de données.
 * Gère : création, exécution asynchrone, lecture, mise à jour d'état.
 * Respecte le périmètre tenant/principal et ne contourne JAMAIS le catalogue.
 *
 * L'exécution est SYNCHRONE dans la requête HTTP (modèle serverless Neon + timeout
 * Next.js), bornée par les limites de la mission. Si la base n'est pas disponible,
 * le mode "memory fallback" conserve les rapports pour la session en cours sans
 * les revendiquer comme persistés durablement.
 */
import { eq, and, or, desc, inArray, lt, ne, isNull, sql } from "drizzle-orm";
import { getDb, isDatabaseConfigured, orchestratedMissions, kernelProjects } from "@/lib/db";
import type { OrchestratedMission } from "@/lib/db/schema";
import { validateMission, orchestrateMission, MissionValidationError } from "@/lib/kernel/orchestrator";
import type { MissionDef, MissionReport, StepResult } from "@/lib/kernel/orchestrator";
import { buildDefaultRegistry, type ToolRegistry } from "@/lib/kernel/tools";
import { resolveRootForMission, type MissionRootResolution } from "@/lib/workspace/service";
import { KernelError } from "@/lib/kernel/errors";
import type { AuthContext } from "@/lib/kernel/types";
import { initJournal, claimStep, completeStep } from "@/lib/kernel/step-journal";
import { listStepJournal, detectMissionJournalInconsistencies } from "@/lib/kernel/step-journal";
// Feature 045 (C-124, D-FK-11) — garde d'approbation PAR PAS du chemin orchestré.
import { riskRequiresApproval, argsHash, orchestratedApprovalScope, approvalTtlMs } from "./approval";
import { defaultOrchestratedApprovalStore, type OrchestratedApprovalStore } from "./orchestrated-approvalstore";
// LOT 17 (SM1) : les tables de transition sont une autorité UNIQUE, définie dans
// state-machine.ts. Ce module les importe et ne les redéfinit pas. Ré-export du
// type OrchMissionState pour les consommateurs existants (kernel/index.ts).
import {
  type OrchMissionState,
  MISSION_TERMINAL_STATES as TERMINAL_STATES,
  MISSION_VALID_TRANSITIONS as VALID_TRANSITIONS,
  MISSION_VALID_SOURCES as VALID_SOURCES,
  reportCoversAllDeclaredSteps,
  verdictToJournalState,
} from "./state-machine";

export type { OrchMissionState };

// LOT 17 (SM3) : le mapping verdict-moteur → état-journal est UNIQUE (state-machine).
// mapStepState (local) est supprimé : TIMED_OUT ↦ uncertain (non plus blocked),
// UNCERTAIN/CANCELLED/SKIPPED gérés par verdictToJournalState.

/**
 * LOT 16: Builds the journal hooks shared by the async and sync execution paths.
 * Both paths initialize the journal then feed these callbacks to orchestrateMission,
 * guaranteeing identical, idempotent step transitions regardless of entry point.
 * claimStep/completeStep are atomic and tenant-scoped, so a double invocation is a no-op.
 */
function buildJournalHooks(missionId: string, tenantId: string) {
  return {
    onStepStart: async (stepId: string) => {
      await claimStep(missionId, tenantId, stepId);
    },
    onStepComplete: async (result: StepResult) => {
      const journalState = verdictToJournalState(result.state);
      if (journalState) {
        await completeStep(missionId, tenantId, result.stepId, journalState, {
          result: result.output ?? undefined,
          error: result.error ?? undefined,
        });
      }
    },
  };
}

/** Max JSON body size for mission declarations (~100 KB). */
export const MAX_DECLARATION_SIZE = 100_000;

/** In-memory fallback store (used when DB unavailable). */
const memoryStore = new Map<string, OrchestratedMission>();

/** Returns the current storage mode: 'database' or 'memory'. */
export function storageMode(): "database" | "memory" {
  return isDatabaseConfigured() ? "database" : "memory";
}

/**
 * In-flight AbortController registry: maps missionId → controller.
 * Exists ONLY for the lifetime of the process. Used for cancellation propagation.
 * NOT a distributed mechanism — single-process only.
 */
const inflightControllers = new Map<string, AbortController>();

/** Tracks cancellation request timestamps for instrumentation. */
const cancelRequestedAt = new Map<string, number>();

/**
 * LOT 13: Per-process executor ID.
 * Generated once at module load. Used to identify which process owns a running mission.
 * On reconciliation, only missions with a DIFFERENT executor are considered stale.
 */
export const EXECUTOR_ID = `proc-${process.pid}-${Date.now().toString(36)}`;

/**
 * LOT 13: Minimum age (ms) before a 'running' mission can be considered stale.
 * Prevents reconciling a mission recently claimed by this or another process.
 * LOT 16: Shared with step-journal reconciliation so both use the same threshold.
 */
export const STALE_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes

// In-memory guard: prevents concurrent reconciliation within same process
let reconciling = false;

/** Records the timestamp when cancellation was requested (for metrics). */
export function recordCancelRequested(missionId: string, ts: number): void {
  cancelRequestedAt.set(missionId, ts);
  // Bound the map
  if (cancelRequestedAt.size > 200) {
    const first = cancelRequestedAt.keys().next().value;
    if (first) cancelRequestedAt.delete(first);
  }
}

/** Requests cancellation of an in-flight orchestrated mission. */
export function requestCancellation(missionId: string): boolean {
  const ctrl = inflightControllers.get(missionId);
  if (ctrl) {
    ctrl.abort(new KernelError("canceled", "Mission annulée par demande explicite."));
    return true;
  }
  return false; // not in-flight (already finished or running in another process)
}

/** Checks if a mission is currently executing in this process. */
export function isInflight(missionId: string): boolean {
  return inflightControllers.has(missionId);
}

// reconciling flag defined above with LOT 13 additions

/**
 * LOT 17 : les définitions d'états et de transitions (OrchMissionState,
 * TERMINAL_STATES, VALID_TRANSITIONS, VALID_SOURCES) ont été centralisées dans
 * `state-machine.ts` et sont importées en tête de fichier (règle SM1). Elles
 * étaient auparavant redéfinies ici ; leur contenu est identique (non-régression).
 */

/** Maps MissionReport.overallState to a DB state.
 * Feature 045 : `AWAITING_APPROVAL` n'est PAS projeté ici — la pause n'écrit AUCUN
 * rapport (C4) et le transitionneur est traité en amont par `decideFinalOnCancel`.
 * Le `never` du switch garantit qu'un futur verdict sera traité à la compilation. */
function reportToState(report: MissionReport): OrchMissionState {
  switch (report.overallState) {
    case "SUCCEEDED": return "succeeded";
    case "PARTIAL": return "partial";
    case "FAILED": return "failed";
    case "BLOCKED": return "blocked";
    case "TIMED_OUT": return "timed_out";
    case "AWAITING_APPROVAL": return "awaiting_approval";
  }
}

/**
 * Feature 045 (C-124, D-FK-11) — fabrique de la garde PAR PAS injectée dans
 * l'orchestrateur (patron `cancelCheck` : l'orchestrateur reste sans I/O, tout ce
 * qui touche la base vit ici).
 *
 * Séquence exacte du pause (miroir de la garde mono `execution.ts` L149–208) :
 *  1. palier `low`/`medium` → `auto` — la garde ne regarde même pas la base ;
 *  2. empreinte = `argsHash(tool, args RÉSOLUS, scope {projectId?, stepId})` — liée au
 *     pas, jamais à la mission entière ; une approbation de s1 ne franchit jamais s2 ;
 *  3. approbation valide (approved, non expirée, même empreinte de pas) → `auto` — la
 *     reprise explicite consomme la décision ; la même empreinte n'est consommée
 *     qu'UNE fois par passe (`consumed` : sinon boucle d'attente jamais satisfaite) ;
 *  4. sinon demande `pending` persistée + CAS `running → awaiting_approval` + journal
 *     de l'événement par un log non sensible ; la persistance manquée → `unavailable`
 *     FAIL-CLOSED (on ne poursuit jamais sans preuve de la demande) ;
 *  5. l'outil n'est JAMAIS appelé sur la branche `awaiting` (C1 — mesuré par test).
 */
export function buildOrchestratedApprovalGate(deps: {
  missionId: string;
  auth: AuthContext;
  registry: ToolRegistry;
  /** `null` explicite = persistance indisponible (mémoire sans injection) : un pas
   * `high` atteint la garde → `unavailable` FAIL-CLOSED (D8). Les paliers low/medium
   * restent exécutable — c'est le périmètre d'avant, non régressé (C8). */
  approvals: OrchestratedApprovalStore | null;
  /** Empreintes déjà consommées dans la passe en cours (anti-rerejeu intra-passe). */
  consumedFingerprints?: Set<string>;
  now?: () => Date;
}): { gate: NonNullable<Parameters<typeof orchestrateMission>[1]["approvalGate"]>; lastPause: { awaiting: { stepId: string; tool: string } | null } } {
  const { missionId, auth, registry, approvals } = deps;
  const now = deps.now ?? (() => new Date());
  const consumed = deps.consumedFingerprints ?? new Set<string>();
  const lastPause = { awaiting: null as { stepId: string; tool: string } | null };
  const gate: NonNullable<Parameters<typeof orchestrateMission>[1]["approvalGate"]> = async ({ stepId, tool, resolvedArgs, projectId }) => {
    const def = registry.get(tool);
    // Outil inconnu : le dispatch lui-même rendra FAILED `unknown_tool` — la garde
    // n'a rien à approuver sur une invocation que le registre refuse déjà.
    if (!def) return { decision: "auto" };
    if (!riskRequiresApproval(def.risk)) return { decision: "auto" };
    if (!approvals) {
      // D8 fail-closed : exiger une pause humaine sans savoir l'écrire = refuser.
      throw KernelError.unavailable("Persistance des approbations indisponible : étape à effet refusée.");
    }

    const scope = orchestratedApprovalScope(projectId, stepId);
    const hash = argsHash(tool, resolvedArgs, scope);
    const at = now();
    const valid = await approvals.findValidApproved(auth.tenant.id, missionId, stepId, tool, hash, at);
    if (valid) {
      // Reprise approuvée : la décision ne vaut que pour LA passe qui la consomme.
      // Deux pas `high` aux mêmes args ont des empreintes distinctes (stepId) — seul
      // celui qui a été approuvé passe ; le même pas rejoué dans la MÊME passe ne se
      // re-consomme pas (sinon pause infinie après expiration pendant l'exécution).
      if (!consumed.has(hash)) {
        consumed.add(hash);
        return { decision: "auto" };
      }
    }

    // Pause : demande persistée AVANT le changement d'état (sinon une attente sans
    // trace écrite serait ingouvernable — échec fail-closed sur `unavailable`).
    const rec = await approvals.ensurePendingRequest({
      tenantId: auth.tenant.id,
      missionId,
      stepId,
      correlationId: missionId,
      tool,
      argsHash: hash,
      risk: def.risk,
      requestedBy: auth.principal.id,
      expiresAt: new Date(at.getTime() + approvalTtlMs()),
    });
    const moved = await updateMissionState(missionId, auth.tenant.id, "awaiting_approval");
    if (!moved.ok) {
      // La mission a été annulée/terminée pendant la rédaction de la demande : on ne
      // force rien (CAS), la boucle rendra son verdict et la réconciliation gardera.
      console.log(`[orchestrated-approval] CAS refusé ${missionId}/${stepId}: ${moved.reason}`);
    } else {
      // Événement d'audit du même nom que le mono (`approval_required`), rendu par
      // log structuré non sensible : le journal d'events mission vivait kernel_missions,
      // le chemin orchestré n'en a pas — mesuré, consigné research.md R6.
      console.log(JSON.stringify({ event: "approval_required", missionId, stepId, tool, approvalId: rec.id }));
    }
    lastPause.awaiting = { stepId, tool };
    return { decision: "awaiting" };
  };
  return { gate, lastPause };
}

/**
 * LOT 17 (§2, T009) — Décide de l'état FINAL d'une mission annulée SANS jamais
 * revendiquer un arrêt non démontré.
 * - Pas d'annulation → état dérivé du rapport (comportement LOT 7–16).
 * - Annulation et AUCUNE étape d'issue incertaine (tous les outils coopératifs
 *   ONT honoré le signal) → `cancelled` (arrêt DÉMONTRÉ).
 * - Annulation mais étapes `UNCERTAIN` (outils non coopératifs) → état PRUDENT
 *   dérivé du rapport (jamais un `cancelled` propre) + nuance dans l'erreur.
 */
function decideFinalOnCancel(
  wasCancelled: boolean,
  report: MissionReport,
): { state: OrchMissionState; error?: { code: string; message: string } } {
  // Feature 045 (C4) — pause d'approbation : AUCUNE annulation en cours, l'état est
  // `awaiting_approval` (non terminal) et le rapport de pause N'EST PAS écrit (SM6).
  if (!wasCancelled && report.overallState === "AWAITING_APPROVAL") {
    return { state: "awaiting_approval" };
  }
  if (!wasCancelled) return { state: reportToState(report) };
  const uncertain = report.uncertainSteps ?? 0;
  if (uncertain === 0) {
    return { state: "cancelled", error: { code: "cancelled", message: "Mission annulée pendant l'exécution." } };
  }
  // Arrêt de certaines opérations NON démontré : on ne déclare pas la mission
  // proprement annulée ; l'état prudent vient du rapport et la nuance est consignée.
  return {
    state: reportToState(report),
    error: {
      code: "cancelled_uncertain",
      message: `Annulation demandée ; ${uncertain} étape(s) d'issue inconnue (outil non coopératif, arrêt non démontré).`,
    },
  };
}

/** Generates a UUID (uses crypto.randomUUID available in Node 19+/Edge). */
function generateId(): string {
  return crypto.randomUUID();
}

/**
 * Feature 004 (PHASE MOTEUR 07) — Liaison d'une mission enfant à sa reprise
 * contrôlée : parent dont elle rejoue les étapes + conversation filée.
 * Strictement additif — une mission sans lignée reste la norme.
 */
export interface MissionLineage {
  parentMissionId: string;
  conversationId: string;
}

/** Creates a new orchestrated mission record in the DB (or memory fallback). */
export async function createOrchestratedMission(
  auth: AuthContext,
  correlationId: string,
  def: MissionDef,
  idempotencyKey?: string,
  lineage?: MissionLineage,
): Promise<OrchestratedMission> {
  // Idempotency check
  if (idempotencyKey) {
    const existing = await findByIdempotencyKey(auth.tenant.id, idempotencyKey);
    if (existing) return existing;
  }

  const id = generateId();
  const now = new Date();

  // Feature 039 (C-118) — ancre mission → projet. La FK ne vérifie que l'EXISTENCE, pas le
  // tenant : persister tel quel un `def.projectId` venu du corps serait une FUITE d'isolation
  // (une mission pourrait porter le projet d'un autre tenant). En mode DB, l'appartenance est
  // DONC contrôlée ICI, fail-closed : un `projectId` qui n'est pas un projet DU TENANT du
  // porteur refuse la création plutôt que de stocker une ancre étrangère. En mode mémoire
  // (tests), la valeur est conservée telle quelle — il n'y a pas de base à consulter.
  const kernelProjectId: string | null = def.projectId ?? null;
  if (kernelProjectId && isDatabaseConfigured()) {
    const owned = await getDb()
      .select({ id: kernelProjects.id })
      .from(kernelProjects)
      .where(and(eq(kernelProjects.id, kernelProjectId), eq(kernelProjects.tenantId, auth.tenant.id)))
      .limit(1);
    if (owned.length !== 1) {
      throw KernelError.invalidInput(
        "Le projet indiqué n'existe pas ou n'appartient pas à ce tenant.",
        { code: "project_not_owned" },
      );
    }
  }

  const record: OrchestratedMission = {
    id,
    tenantId: auth.tenant.id,
    principalId: auth.principal.id,
    kernelProjectId,
    correlationId,
    goal: def.goal,
    state: "pending",
    declaration: def as unknown as Record<string, unknown>,
    report: null,
    error: null,
    idempotencyKey: idempotencyKey ?? null,
    contractVersion: 1,
    executorId: null,
    parentMissionId: lineage?.parentMissionId ?? null,
    conversationId: lineage?.conversationId ?? null,
    createdAt: now,
    startedAt: null,
    finishedAt: null,
    updatedAt: now,
  };

  if (isDatabaseConfigured()) {
    const db = getDb();
    await db.insert(orchestratedMissions).values({
      id: record.id,
      tenantId: record.tenantId,
      principalId: record.principalId,
      kernelProjectId: record.kernelProjectId,
      correlationId: record.correlationId,
      goal: record.goal,
      state: record.state,
      declaration: record.declaration,
      idempotencyKey: record.idempotencyKey,
      contractVersion: record.contractVersion,
      parentMissionId: record.parentMissionId,
      conversationId: record.conversationId,
    });
  } else {
    memoryStore.set(id, record);
  }
  return record;
}

/**
 * LOT 17 (SM6) : relit les IDs d'étapes déclarées d'une mission EN MODE MÉMOIRE
 * (coût nul, l'enregistrement est déjà en RAM). En mode DB, retourne null pour ne
 * pas ajouter de SELECT au chemin atomique ; l'appelant passe alors declaredStepIds.
 */
function readDeclaredStepIds(id: string): readonly string[] | null {
  if (isDatabaseConfigured()) return null;
  const rec = memoryStore.get(id);
  const steps = (rec?.declaration as { steps?: Array<{ id: string }> } | undefined)?.steps;
  return steps ? steps.map((s) => s.id) : null;
}

/**
 * LOT 17 (SM5) : compteur de module des écritures TARDIVES refusées parce que la
 * cible était déjà un état terminal (`already_terminal:*`). Un outil en retard ne
 * peut JAMAIS écraser un résultat terminal déjà enregistré (§3 LOT 17) ; ce compteur
 * rend observable le nombre de tentatives bloquées. Lecture seule exportée.
 */
let lateWritesRejected = 0;
export function getLateWritesRejected(): number {
  return lateWritesRejected;
}
/** Reset (exclusif aux tests). */
export function _resetLateWritesRejected(): void {
  lateWritesRejected = 0;
}

/**
 * ATOMIC state transition via single conditional UPDATE.
 * Uses UPDATE ... WHERE state IN (valid_sources) RETURNING — no SELECT-then-UPDATE race.
 * PostgreSQL guarantees row-level atomicity for a single UPDATE statement.
 * Returns { ok, reason? } — if 0 rows updated, transition was rejected.
 *
 * LOT 17 : refus `already_terminal:*` incrémente `lateWritesRejected` (SM5) ;
 * écriture d'un terminal avec rapport incomplet → refus `incomplete_report` (SM6).
 */
export async function updateMissionState(
  id: string,
  tenantId: string,
  newState: OrchMissionState,
  patch?: { report?: MissionReport; error?: { code: string; message: string }; executorId?: string; declaredStepIds?: readonly string[] },
): Promise<{ ok: boolean; reason?: string }> {
  const now = new Date();

  // LOT 17 (SM6, FR-004) : une mission ne passe à un état TERMINAL que si le
  // rapport couvre TOUTES les étapes déclarées (§1 : « ne passe à un état terminal
  // qu'après prise en compte de tous les résultats d'étapes disponibles »). La
  // déclaration est fournie par l'appelant (declaredStepIds) ; en mode mémoire on
  // sait aussi la relire depuis l'enregistrement. Non applicable aux transitions
  // non terminales — aucune régression des chemins LOT 7–16.
  if (TERMINAL_STATES.has(newState) && patch?.report) {
    const declared = patch.declaredStepIds ?? readDeclaredStepIds(id);
    if (declared && declared.length > 0 && !reportCoversAllDeclaredSteps(declared, patch.report)) {
      return { ok: false, reason: "incomplete_report" };
    }
  }

  if (isDatabaseConfigured()) {
    const db = getDb();
    // Compute valid source states for this target
    const validSources = VALID_SOURCES[newState];
    if (!validSources || validSources.length === 0) {
      return { ok: false, reason: `no_valid_source_for:${newState}` };
    }
    const updates: Record<string, unknown> = { state: newState, updatedAt: now };
    if (newState === "running") updates.startedAt = now;
    if (TERMINAL_STATES.has(newState)) updates.finishedAt = now;
    if (patch?.report) updates.report = patch.report;
    if (patch?.error) updates.error = patch.error;
    if (patch?.executorId) updates.executorId = patch.executorId;

    // ATOMIC: single UPDATE with WHERE ... AND state IN (...)
    const result = await db
      .update(orchestratedMissions)
      .set(updates)
      .where(
        and(
          eq(orchestratedMissions.id, id),
          eq(orchestratedMissions.tenantId, tenantId),
          inArray(orchestratedMissions.state, validSources as unknown as string[]),
        )
      )
      .returning({ state: orchestratedMissions.state });

    if (result.length === 0) {
      // Either not_found, wrong tenant, or state not in valid sources
      // Diagnostic read (best-effort, NOT used for the decision):
      const check = await db
        .select({ state: orchestratedMissions.state })
        .from(orchestratedMissions)
        .where(and(eq(orchestratedMissions.id, id), eq(orchestratedMissions.tenantId, tenantId)))
        .limit(1);
      if (!check[0]) return { ok: false, reason: "not_found" };
      const actual = check[0].state as string;
      if (TERMINAL_STATES.has(actual)) {
        lateWritesRejected++; // SM5 : écriture tardive refusée sur terminal
        return { ok: false, reason: `already_terminal:${actual}` };
      }
      return { ok: false, reason: `invalid_transition:${actual}->${newState}` };
    }
    return { ok: true };
  } else {
    // Memory store: JS single-thread means no true race, but we enforce same logic
    const existing = memoryStore.get(id);
    if (!existing) return { ok: false, reason: "not_found" };
    if (existing.tenantId !== tenantId) return { ok: false, reason: "not_found" };
    const current = existing.state;
    if (TERMINAL_STATES.has(current)) {
      lateWritesRejected++; // SM5 : écriture tardive refusée sur terminal
      return { ok: false, reason: `already_terminal:${current}` };
    }
    const allowed = VALID_TRANSITIONS[current];
    if (!allowed || !allowed.has(newState)) {
      return { ok: false, reason: `invalid_transition:${current}->${newState}` };
    }
    memoryStore.set(id, {
      ...existing,
      state: newState,
      updatedAt: now,
      startedAt: newState === "running" ? now : existing.startedAt,
      finishedAt: TERMINAL_STATES.has(newState) ? now : existing.finishedAt,
      report: patch?.report ? (patch.report as unknown as Record<string, unknown>) : existing.report,
      error: patch?.error ?? existing.error,
      executorId: patch?.executorId ?? existing.executorId,
    });
    return { ok: true };
  }
}

/**
 * Checks whether a mission has been externally cancelled or cancellation requested.
 * Used by the orchestrator between steps for cross-process cancellation.
 */
export async function isCancellationRequested(id: string, tenantId: string): Promise<boolean> {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const rows = await db
      .select({ state: orchestratedMissions.state })
      .from(orchestratedMissions)
      .where(and(eq(orchestratedMissions.id, id), eq(orchestratedMissions.tenantId, tenantId)))
      .limit(1);
    if (!rows[0]) return false;
    return rows[0].state === "cancel_requested" || rows[0].state === "cancelled";
  }
  const record = memoryStore.get(id);
  if (!record || record.tenantId !== tenantId) return false;
  return record.state === "cancel_requested" || record.state === "cancelled";
}

/** Gets a mission by ID, scoped to tenant. Throws notFound if absent or cross-tenant. */
export async function getOrchestratedMission(id: string, tenantId: string): Promise<OrchestratedMission> {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const rows = await db
      .select()
      .from(orchestratedMissions)
      .where(and(eq(orchestratedMissions.id, id), eq(orchestratedMissions.tenantId, tenantId)))
      .limit(1);
    if (!rows[0]) throw KernelError.notFound("Mission orchestrée introuvable.");
    return rows[0];
  }
  const record = memoryStore.get(id);
  if (!record || record.tenantId !== tenantId) throw KernelError.notFound("Mission orchestrée introuvable.");
  return record;
}

/** Lists missions for the tenant, newest first. */
export async function listOrchestratedMissions(tenantId: string, limit = 50): Promise<OrchestratedMission[]> {
  if (isDatabaseConfigured()) {
    const db = getDb();
    return db
      .select()
      .from(orchestratedMissions)
      .where(eq(orchestratedMissions.tenantId, tenantId))
      .orderBy(desc(orchestratedMissions.createdAt))
      .limit(limit);
  }
  return [...memoryStore.values()]
    .filter((m) => m.tenantId === tenantId)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, limit);
}

/**
 * Finds a mission by idempotency key within a tenant.
 * Feature 004 : exportée — la route de continuation consulte la clé
 * `continuation:<parentId>` pour refuser/servir sans re-déclencher l'exécution.
 */
export async function findByIdempotencyKey(tenantId: string, key: string): Promise<OrchestratedMission | null> {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const rows = await db
      .select()
      .from(orchestratedMissions)
      .where(and(eq(orchestratedMissions.tenantId, tenantId), eq(orchestratedMissions.idempotencyKey, key)))
      .limit(1);
    return rows[0] ?? null;
  }
  for (const m of memoryStore.values()) {
    if (m.tenantId === tenantId && m.idempotencyKey === key) return m;
  }
  return null;
}

/**
 * Instrumentation timing for a single mission execution.
 */
export interface CancellationMetrics {
  missionId: string;
  requestedAt?: number;    // Date.now() when cancel was requested
  signalSentAt?: number;   // when abort() was called
  signalObservedAt?: number; // when the orchestrator loop detected it
  executionStoppedAt?: number; // when orchestrateMission returned
  stateFinalizedAt?: number;  // when the final DB write completed
  method: "inprocess" | "db_check" | "direct";
}

/** Metrics store (in-process, bounded, non-durable). */
const metricsStore = new Map<string, CancellationMetrics>();
/** Keep metrics for last 100 missions only. */
function recordMetrics(m: CancellationMetrics): void {
  metricsStore.set(m.missionId, m);
  if (metricsStore.size > 100) {
    const first = metricsStore.keys().next().value;
    if (first) metricsStore.delete(first);
  }
}

/** Retrieves cancellation metrics for a mission (if available). */
export function getCancellationMetrics(id: string): CancellationMetrics | undefined {
  return metricsStore.get(id);
}

/**
 * LOT 12 — Asynchronous execution split:
 *
 * 1. submitOrchestratedMission: validate + persist in 'pending' + return immediately.
 * 2. runOrchestratedMission: atomically claim, orchestrate, finalize.
 *
 * Compatible with persistent process deployment (next dev / next start).
 * NOT compatible with serverless cold-start (function killed after response).
 * Reconciliation at startup handles crashed executions.
 */

/**
 * Feature 039 (C-118) — un refus de résolution de racine devient un **refus terminal** de
 * mission : la mission passe en `failed` en NOMMANT le refus (FR-005), et AUCUN outil n'est
 * exécuté. La racine n'est jamais déduite du processus (D3) — mieux vaut une mission qui
 * échoue proprement qu'une écriture approuvée qui atteint le dépôt Kelyos.
 */
function refusalToMissionError(refusal: string): { code: string; message: string } {
  return {
    code: refusal,
    message: `Racine d'atelier indisponible (${refusal}) : la mission ne peut être confinée à un projet, elle est refusée.`,
  };
}

/**
 * Validates and creates a mission in 'pending' state. Returns immediately.
 * Does NOT start execution — that is the responsibility of runOrchestratedMission().
 */
export async function submitOrchestratedMission(
  auth: AuthContext,
  correlationId: string,
  def: MissionDef,
  idempotencyKey?: string,
  lineage?: MissionLineage,
): Promise<OrchestratedMission> {
  // Validate BEFORE creating
  try {
    validateMission(def);
  } catch (e) {
    if (e instanceof MissionValidationError) {
      throw KernelError.invalidInput(e.message, { code: e.code, details: e.details });
    }
    throw e;
  }
  // Create persistent record in 'pending'
  return createOrchestratedMission(auth, correlationId, def, idempotencyKey, lineage);
}

/**
 * Feature 004 (US2) — File la conversation sur la mission PARENTE, de façon
 * atomique et nulle-if-set : un seul UPDATE `WHERE conversation_id IS NULL`
 * garantit que deux reprises concurrentes ne réécrivent jamais le fil existant.
 * Retourne true si l'horodatage a été posé par cet appel, false sinon.
 */
export async function stampConversation(
  parentId: string,
  auth: AuthContext,
  conversationId: string,
): Promise<boolean> {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const rows = await db
      .update(orchestratedMissions)
      .set({ conversationId })
      .where(and(
        eq(orchestratedMissions.id, parentId),
        eq(orchestratedMissions.tenantId, auth.tenant.id),
        isNull(orchestratedMissions.conversationId),
      ))
      .returning({ id: orchestratedMissions.id });
    return rows.length > 0;
  }
  const rec = memoryStore.get(parentId);
  if (!rec || rec.tenantId !== auth.tenant.id || rec.conversationId !== null) return false;
  rec.conversationId = conversationId;
  rec.updatedAt = new Date();
  return true;
}

/**
 * Claims and executes a pending mission.
 * Uses atomic transition 'pending → running' to prevent double execution.
 * Returns silently on failure (the mission will be reconciled at next startup).
 */
export async function runOrchestratedMission(
  missionId: string,
  auth: AuthContext,
  def: MissionDef,
  approvals?: OrchestratedApprovalStore,
  /** Feature 045 (C3) — étapes déjà rendues, restaurées depuis le journal à la reprise. */
  priorResults?: StepResult[],
): Promise<void> {
  // ATOMIC claim: only one executor can win 'pending → running'
  const claimed = await updateMissionState(missionId, auth.tenant.id, "running", { executorId: EXECUTOR_ID });
  if (!claimed.ok) {
    // Already running, cancelled, or terminal — do not execute
    console.log(`[orchestrated] claim rejected for ${missionId}: ${claimed.reason}`);
    // If the mission was cancelled BEFORE execution started, finalize to cancelled
    if (claimed.reason === "invalid_transition:cancel_requested->running") {
      await updateMissionState(missionId, auth.tenant.id, "cancelled", {
        error: { code: "cancelled", message: "Annulée avant le démarrage." },
      });
    }
    return;
  }
  await runClaimedMission(missionId, auth, def, approvals, priorResults);
}

/**
 * Feature 045 (T010) — corps d'exécution d'une mission DÉJÀ revendiquée (`running`).
 * Separé de la revendication pour que la REPRISE après approbation — qui pose son
 * PROPRE CAS `awaiting_approval → running` (une reprise concurrente doit perdre en
 * 409, pas se heurter à un `running → running` invalidé) — partage exactement la même
 * suite que la voie `pending → running` : racine, journal, garde PAR PAS, finalisation.
 * Le CAS d'entrée est la responsabilité de l'appelant ; ici la mission est `running`.
 */
async function runClaimedMission(
  missionId: string,
  auth: AuthContext,
  def: MissionDef,
  approvals?: OrchestratedApprovalStore,
  priorResults?: StepResult[],
): Promise<void> {
  // Feature 039 (C-118) — la racine d'atelier est RÉSOLUE depuis le projet de la mission,
  // jamais depuis `process.cwd()`. Un refus est TERMINAL : la mission passe en `failed` en
  // NOMMANT le refus et AUCUN outil n'est exécuté (0 appel au registre, 0 octet écrit).
  const resolution: MissionRootResolution = await resolveRootForMission(auth.tenant.id, def.projectId);
  if (!resolution.ok) {
    console.log(`[orchestrated] mission ${missionId} refusée : racine indisponible (${resolution.refusal})`);
    await updateMissionState(missionId, auth.tenant.id, "failed", {
      error: refusalToMissionError(resolution.refusal),
    });
    return;
  }

  // Register in-flight controller for cancellation
  const ctrl = new AbortController();
  inflightControllers.set(missionId, ctrl);

  // LOT 15: Initialize step journal records
  await initJournal(missionId, auth.tenant.id, def.steps.map((s) => ({ id: s.id, tool: s.tool })));

  // Execute via governed orchestrator with DB-aware cancellation check + journal
  const registry = buildDefaultRegistry();
  // Feature 045 (D8) — la garde est fail-closed au PAS `high` si aucune persistance
  // n'est disponible (mode mémoire sans injection) ; les paliers bas restent
  // exécutables (périmètre d'avant, C8). La fermeture se joue dans la gate elle-même.
  const approvalStore = approvals === undefined ? defaultOrchestratedApprovalStore() : approvals;
  const { gate } = buildOrchestratedApprovalGate({ missionId, auth, registry, approvals: approvalStore });
  let report: MissionReport;
  try {
    report = await orchestrateMission(def, {
      registry,
      auth,
      root: resolution.root,
      signal: ctrl.signal,
      cancelCheck: async () => isCancellationRequested(missionId, auth.tenant.id),
      // LOT 15/16: Journal hooks (shared with sync path)
      ...buildJournalHooks(missionId, auth.tenant.id),
      // Feature 045 : garde PAR PAS injectée (le store reste sans I/O d'approbation).
      approvalGate: gate,
      // Feature 045 (C3) — à la reprise, les pas déjà `succeeded` sont restaurés : ils
      // alimentent les `$ref` sans être réexécutés (boucle `results.has(step.id) continue`).
      priorResults,
    });
  } catch (execErr) {
    // Unexpected crash during orchestration
    inflightControllers.delete(missionId);
    const errorState: OrchMissionState = "failed";
    await updateMissionState(missionId, auth.tenant.id, errorState, {
      error: { code: "execution_crash", message: (execErr as Error).message ?? "Erreur inattendue" },
    });
    return;
  } finally {
    inflightControllers.delete(missionId);
  }

  // Determine final state
  const wasAborted = ctrl.signal.aborted;
  const dbCancelled = await isCancellationRequested(missionId, auth.tenant.id);
  const wasCancelled = wasAborted || dbCancelled;

  // Instrumentation
  const requested = cancelRequestedAt.get(missionId);
  const metrics: CancellationMetrics = {
    missionId,
    requestedAt: requested,
    signalSentAt: requested ? requested + 1 : undefined,
    signalObservedAt: wasCancelled ? Date.now() : undefined,
    executionStoppedAt: Date.now(),
    method: wasAborted ? "inprocess" : dbCancelled ? "db_check" : "direct",
  };
  if (wasCancelled) recordMetrics(metrics);

  const final = decideFinalOnCancel(wasCancelled, report);
  // Feature 045 (C4) — pause : la GARDE a déjà posé `awaiting_approval` par CAS. Ici,
  // aucune écriture : pas de rapport (SM6), pas de réécriture de l'état sur lui-même.
  if (final.state === "awaiting_approval") {
    metrics.stateFinalizedAt = Date.now();
    return;
  }
  const result = await updateMissionState(missionId, auth.tenant.id, final.state, {
    report,
    declaredStepIds: def.steps.map((s) => s.id),
    error: final.error,
  });

  if (!result.ok) {
    console.log(`[orchestrated] late write rejected for ${missionId}: ${result.reason}`);
  }
  metrics.stateFinalizedAt = Date.now();
  if (wasCancelled) recordMetrics(metrics);
}

/**
 * LEGACY synchronous execution — kept for existing tests and backward compatibility.
 * Creates, validates, and executes an orchestrated mission in one pass.
 * Returns the persisted mission with its report.
 *
 * LOT 16: Journal integrated into the sync path for full step traceability.
 */
export async function executeOrchestratedMission(
  auth: AuthContext,
  correlationId: string,
  def: MissionDef,
  idempotencyKey?: string,
  externalSignal?: AbortSignal,
  approvals?: OrchestratedApprovalStore,
): Promise<OrchestratedMission> {
  // Validate BEFORE creating
  try {
    validateMission(def);
  } catch (e) {
    if (e instanceof MissionValidationError) {
      throw KernelError.invalidInput(e.message, { code: e.code, details: e.details });
    }
    throw e;
  }

  // Create persistent record
  const record = await createOrchestratedMission(auth, correlationId, def, idempotencyKey);

  // Mark running (conditional)
  await updateMissionState(record.id, auth.tenant.id, "running", { executorId: EXECUTOR_ID });

  // Feature 039 (C-118) — la racine est RÉSOLUE depuis le projet, jamais `process.cwd()`.
  // Refus = TERMINAL : la mission rendue est `failed` avec le refus NOMMÉ, aucun outil exécuté.
  const resolution: MissionRootResolution = await resolveRootForMission(auth.tenant.id, def.projectId);
  if (!resolution.ok) {
    await updateMissionState(record.id, auth.tenant.id, "failed", {
      error: refusalToMissionError(resolution.refusal),
    });
    return getOrchestratedMission(record.id, auth.tenant.id);
  }

  // Register in-flight controller for cancellation
  const ctrl = new AbortController();
  inflightControllers.set(record.id, ctrl);
  // Forward external signal if provided
  if (externalSignal) {
    if (externalSignal.aborted) ctrl.abort(externalSignal.reason);
    else externalSignal.addEventListener("abort", () => ctrl.abort(externalSignal.reason), { once: true });
  }

  // LOT 16: Initialize step journal for sync path
  await initJournal(record.id, auth.tenant.id, def.steps.map((s) => ({ id: s.id, tool: s.tool })));

  // Execute via governed orchestrator with DB-aware cancellation check + journal
  const registry = buildDefaultRegistry();
  // Feature 045 — garde PAR PAS, mêmes règles que la voie asynchrone (D8 fail-closed
  // au pas `high` sans persistance ; C8 inchangé pour les paliers bas).
  const approvalStore = approvals === undefined ? defaultOrchestratedApprovalStore() : approvals;
  const { gate } = buildOrchestratedApprovalGate({ missionId: record.id, auth, registry, approvals: approvalStore });
  let report: MissionReport;
  try {
    report = await orchestrateMission(def, {
      registry,
      auth,
      root: resolution.root,
      signal: ctrl.signal,
      // Cross-process cancellation: check DB state between steps
      cancelCheck: async () => isCancellationRequested(record.id, auth.tenant.id),
      // LOT 16: Journal hooks (shared with async path)
      ...buildJournalHooks(record.id, auth.tenant.id),
      // Feature 045 : garde PAR PAS injectée.
      approvalGate: gate,
    });
  } finally {
    inflightControllers.delete(record.id);
  }

  // Determine final state: cancelled if signal aborted OR DB says cancel_requested
  const wasAborted = ctrl.signal.aborted;
  const dbCancelled = await isCancellationRequested(record.id, auth.tenant.id);
  const wasCancelled = wasAborted || dbCancelled;

  // Instrumentation
  const requested = cancelRequestedAt.get(record.id);
  const metrics: CancellationMetrics = {
    missionId: record.id,
    requestedAt: requested,
    signalSentAt: requested ? requested + 1 : undefined, // approx: 1ms after request
    signalObservedAt: wasCancelled ? Date.now() : undefined,
    executionStoppedAt: Date.now(),
    method: wasAborted ? "inprocess" : dbCancelled ? "db_check" : "direct",
  };
  if (wasCancelled) recordMetrics(metrics);

  const final = decideFinalOnCancel(wasCancelled, report);
  // Feature 045 (C4) — pause : état déjà posé par la garde, AUCUN rapport écrit.
  if (final.state === "awaiting_approval") {
    return getOrchestratedMission(record.id, auth.tenant.id);
  }
  const result = await updateMissionState(record.id, auth.tenant.id, final.state, {
    report,
    declaredStepIds: def.steps.map((s) => s.id),
    error: final.error,
  });

  if (!result.ok) {
    // Late write after external cancel — DO NOT overwrite terminal state
    // Log for observability (no sensitive data)
    console.log(`[orchestrated] late write rejected for ${record.id}: ${result.reason}`);
  }
  metrics.stateFinalizedAt = Date.now();
  if (wasCancelled) recordMetrics(metrics);

  // Return updated record
  return getOrchestratedMission(record.id, auth.tenant.id);
}

/**
 * LOT 13 — Startup reconciliation: ATOMIC conditional UPDATE.
 *
 * Addresses the three risks identified by LOT 12:
 * - Only marks missions that are TRULY stale (started before threshold AND owned by a DIFFERENT executor)
 * - Cannot overwrite terminal states (uses WHERE state IN (...))
 * - Does NOT cancel missions currently being executed by THIS process
 * - Idempotent: already-blocked missions are not touched
 *
 * Recovery policy: conservative.
 * - Mission marked 'blocked' ≠ 'recovered'. No auto-retry is attempted.
 * - A blocked mission requires explicit user intervention or future resubmission.
 */
export async function reconcileStaleMissions(): Promise<void> {
  if (!isDatabaseConfigured()) return;
  if (reconciling) return;
  reconciling = true;
  try {
    const db = getDb();
    const staleCutoff = new Date(Date.now() - STALE_THRESHOLD_MS);

    // ATOMIC single UPDATE: conditional WHERE prevents races.
    // Conditions:
    // 1. State is 'running' or 'cancel_requested' (non-terminal in-flight states)
    // 2. startedAt is older than threshold (not just claimed)
    // 3. executor_id is NOT this process (don't reconcile our own still-executing missions)
    //    OR executor_id IS NULL (legacy missions before LOT 13)
    const result = await db
      .update(orchestratedMissions)
      .set({
        state: "blocked",
        error: { code: "stale_at_restart", message: "Mission interrompue : exécuteur absent ou redémarrage." },
        finishedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          inArray(orchestratedMissions.state, ["running", "cancel_requested"]),
          lt(orchestratedMissions.updatedAt, staleCutoff),
          or(
            ne(orchestratedMissions.executorId, EXECUTOR_ID),
            isNull(orchestratedMissions.executorId),
          ),
        ),
      )
      .returning({ id: orchestratedMissions.id });

    if (result.length > 0) {
      console.log(`[orchestrated] reconciled ${result.length} stale mission(s) [executor=${EXECUTOR_ID}].`);
    }
  } catch {
    // DB unavailable or error → skip silently (never leak secrets)
  } finally {
    reconciling = false;
  }
}

/**
 * LOT 17 (§1) — Passe de réconciliation des INCOHÉRENCES mission↔journal.
 *
 * Exploite le journal d'étapes (LOT 15/16) pour détecter et traiter, de façon
 * STRICTEMENT CONSERVATRICE, les écarts entre l'état de mission et celui de ses
 * étapes (SM4 : AUCUNE transition pending→running, AUCUNE relance) :
 * - mission terminale avec étapes encore ouvertes : pending → cancelled/blocked,
 *   running → uncertain (issue prudente, jamais un succès revendiqué).
 * - mission running/cancel_requested dont TOUTES les étapes déclarées sont
 *   terminales : mission → blocked (erreur `journal_mismatch`), sans devinette.
 * - étapes déclarées sans ligne de journal : consignées seulement (en créer a
 *   posteriori mentirait sur l'exécution).
 *
 * Les résultats DÉJÀ persistés (étapes terminales) ne sont jamais écrasés : les
 * écritures passent par completeStep/updateMissionState gardés (SM2/SM5).
 * Best-effort : n'échoue jamais bruyamment, ne fuit aucun secret.
 */
export async function reconcileIncoherentMissions(): Promise<number> {
  let remediated = 0;
  try {
    if (isDatabaseConfigured()) {
      const db = getDb();
      // Bounded scan : missions dont l'état peut être incohérent avec le journal.
      const candidates = await db
        .select()
        .from(orchestratedMissions)
        .where(
          inArray(orchestratedMissions.state, [
            "running", "cancel_requested", "succeeded", "partial", "failed", "blocked", "timed_out", "cancelled",
          ]),
        )
        .limit(200);
      for (const m of candidates) {
        remediated += await remediateMission(
          m.id,
          m.tenantId,
          m.state as string,
          m.declaration as { steps?: Array<{ id: string }> } | null,
        );
      }
    } else {
      for (const m of [...memoryStore.values()]) {
        remediated += await remediateMission(
          m.id,
          m.tenantId,
          m.state as string,
          m.declaration as { steps?: Array<{ id: string }> } | null,
        );
      }
    }
  } catch {
    // jamais de leak ; best-effort
  }
  if (remediated > 0) {
    console.log(`[orchestrated] reconciled ${remediated} mission/journal inconsistency(ies).`);
  }
  return remediated;
}

/** Traite les incohérences d'une mission donnée. Retourne le nombre de corrections écrites. */
async function remediateMission(
  missionId: string,
  tenantId: string,
  missionState: string,
  declaration: { steps?: Array<{ id: string }> } | null,
): Promise<number> {
  const declaredStepIds = (declaration?.steps ?? []).map((s) => s.id);
  const rows = await listStepJournal(missionId, tenantId);
  const inconsistencies = detectMissionJournalInconsistencies(
    missionState,
    rows.map((r) => ({ stepId: r.stepId, state: r.state as string })),
    declaredStepIds,
  );
  let n = 0;
  for (const inc of inconsistencies) {
    if (inc.code === "missing_step_records") continue; // consigné seulement
    if (inc.code === "terminal_mission_open_steps") {
      for (const stepId of inc.stepIds) {
        const row = rows.find((r) => r.stepId === stepId);
        if (!row) continue;
        if (row.state === "running") {
          await completeStep(missionId, tenantId, stepId, "uncertain", {
            error: { code: "journal_mismatch", message: "Étape sans verdict à la terminaison de la mission." },
          });
        } else {
          const target = missionState === "cancelled" ? "cancelled" : "blocked";
          await completeStep(missionId, tenantId, stepId, target, {
            error: { code: "journal_mismatch", message: "Étape jamais démarrée (mission terminale)." },
          });
        }
        n++;
      }
    } else if (inc.code === "running_mission_all_steps_terminal") {
      const ok = await updateMissionState(missionId, tenantId, "blocked", {
        error: { code: "journal_mismatch", message: "Toutes les étapes sont terminales mais la mission ne l'est pas." },
      });
      if (ok.ok) n++;
    }
  }
  return n;
}

/* ═══════════════ Feature 045 (C-124, D-FK-11) — reprise après approbation (T010) ═══════════════ */

/**
 * Reprise HUMAINE explicite d'une mission en `awaiting_approval` (C3 — aucune reprise
 * automatique, principe II ; la décision `approve` ne relance rien sans cet appel).
 *
 * Séquence gouvernée :
 *  1. relecture tenant-isolée de la mission (404 anti-énumération, principe III) ;
 *  2. au moins UNE décision `approved` enregistrée (preuve du go humain) — sinon refus
 *     typé, rien ne bouge ; le pas bloqué effectif est re-jugé PAR LA GARDE à la reprise ;
 *  3. CAS `awaiting_approval → running` : une reprise concurrente perd (conflict 409) ;
 *  4. `priorResults` restaurés depuis le journal (succeeded → output) : les pas TERMINÉS
 *     ne sont JAMAIS réexécutés, leurs `$ref` se résolvent sans effet de bord ;
 *  5. poursuite via `runOrchestratedMission` avec la garde : le pas approuvé passe
 *     (empreinte consommée une fois), un pas `high` suivant NON approuvé repause
 *     (`awaiting_approval` de nouveau) — les pauses sont séquentielles, c'est la
 *     sémantique « par pas » ratifiée ;
 *  6. la passe qui reprend REJOUE la garde : si la décision a expiré entre-temps, la
 *     garde ne trouve plus d'approbation valide et repause avec une NOUVELLE demande
 *     (fail-closed — mesuré par le test « reprise après expiration repause », T010).
 *
 * Le verdict de la passe (terminal ou nouvelle pause) est écrit par le chemin `run`
 * déjà gardé (CAS, SM6, aucun rapport en pause) — cette fonction n'écrit rien elle-même
 * hors le CAS de reprise.
 */
export async function resumeOrchestratedMission(
  missionId: string,
  auth: AuthContext,
  approvals?: OrchestratedApprovalStore,
): Promise<OrchestratedMission> {
  const store = approvals === undefined ? defaultOrchestratedApprovalStore() : approvals;
  if (!store) throw KernelError.unavailable("Persistance des approbations indisponible.");

  // 1. Mission tenant-isolée (notFound → 404 anti-énum par la route).
  const mission = await getOrchestratedMission(missionId, auth.tenant.id);
  if (mission.state !== "awaiting_approval") {
    throw KernelError.conflict("La mission n'est pas en attente d'approbation.");
  }

  // 2. Preuve qu'un humain a dit « aller » : au moins UNE décision `approved` pour cette
  //    mission. Le pas réellement bloqué est re-jugé PAR LA GARDE à la reprise (empreinte
  //    de pas) : un pas `high` approuvé passe, tout pas `high` non approuvé repause. On ne
  //    cherche donc PAS une ligne `pending` ouverte — `decide` fait passer la demande de
  //    `pending` à `approved` EN PLACE (même id) : exigeur d'un `pending` résiduel casserait
  //    le chemin nominal (approuver n'efface pas la demande, il la tranche).
  const rows = await store.listForMission(auth.tenant.id, missionId);
  const approvedCount = rows.filter((r) => r.status === "approved").length;
  if (approvedCount === 0) {
    throw KernelError.conflict("Aucune approbation n'a été enregistrée pour cette mission — rien à reprendre.");
  }
  // (Une décision `approved` PÉRIMÉE n'est pas valide au sens de la garde : `findValidApproved`
  //  la filtre sur l'expiration, la passe de reprise ne trouve plus d'approbation valide et
  //  REPAUSE avec une NOUVELLE demande — fail-closed, C6.)

  // 3. CAS atomique `awaiting_approval → running` (une seule reprise gagne, principe I).
  //    La reprise pose ELLE-MÊME le passage à `running` : la voie `runClaimedMission` en
  //    dessous suppose la mission déjà revendiquée (sinon un `running → running` serait
  //    invalidé et la mission resterait gelée). Le perdant du CAS reçoit `conflict` (409).
  const moved = await updateMissionState(missionId, auth.tenant.id, "running", { executorId: EXECUTOR_ID });
  if (!moved.ok) throw KernelError.conflict(`Reprise refusée (${moved.reason ?? "état"}).`);

  // 4. priorResults depuis le journal : seuls les `succeeded` alimentent les `$ref` ;
  //    les pas en échec/attitude restent tels que la boucle les recalculera.
  const journal = await listStepJournal(missionId, auth.tenant.id);
  const priorResults: StepResult[] = journal
    .filter((j) => j.state === "succeeded")
    .map((j) => ({ stepId: j.stepId, state: "SUCCEEDED" as const, tool: j.tool, output: j.result ?? undefined, durationMs: 0 }));

  // 5. Rejeu de la DÉCLARATION originelle (JSONB rejouable) — pas d'invention de plan.
  const def = mission.declaration as unknown as MissionDef;
  await runClaimedMission(missionId, auth, def, store, priorResults);

  return getOrchestratedMission(missionId, auth.tenant.id);
}
