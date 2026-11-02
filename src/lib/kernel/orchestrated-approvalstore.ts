/**
 * KelyOS — Feature 045 (C-124, D-FK-11) : port de persistance des approbations du
 * chemin ORCHESTRÉ + adaptateurs (miroir vérifié de `approvalstore.ts`, élargi du `step_id`).
 *
 * Isolation tenant stricte (principe III) : TOUTE requête porte `WHERE tenant_id` ; une
 * approbation d'un autre tenant est `not_found` (aucune existence révélée).
 * Décision humaine = CAS sur `status='pending'` (première décision fait foi, C2) ;
 * une approbation expirée est refusée fail-closed. Aucun automatisme ici.
 *
 * Différence avec le mono, dictée par la forme « par pas » : l'empreinte d'idempotence
 * est (mission, **step**, tool, args_hash) — pas (mission, tool, args_hash). Le ré-examen
 * d'un pas en attente ne duplique pas la demande (index unique partiel `0029`) ; deux pas
 * distincts aux mêmes args ont chacun leur demande.
 */
import { and, desc, eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured, kernelOrchestratedMissionApprovals } from "@/lib/db";
import { KernelError } from "./errors";
import type { ApprovalDecision, ApprovalStatus, RiskTier } from "./approval";
import type { OrchestratedApprovalRecordLike } from "./orchestrated-approval";

export type { ApprovalDecision, ApprovalStatus };

/** Record du magasin orchestré — super-ensemble de `OrchestratedApprovalRecordLike` (T005) : le
 * magasin sait (tenant, empreinte, auteurs), la projection filtera (C5). */
export interface OrchestratedApprovalRecord extends OrchestratedApprovalRecordLike {
  tenantId: string;
  correlationId: string;
  requestedBy: string;
  decidedBy: string | null;
}

export interface EnsurePendingOrchestratedArgs {
  tenantId: string;
  missionId: string;
  stepId: string;
  correlationId: string;
  tool: string;
  argsHash: string;
  risk: RiskTier;
  requestedBy: string;
  expiresAt: Date;
}

export interface DecideOrchestratedArgs {
  id: string;
  tenantId: string;
  decision: ApprovalDecision;
  decidedBy: string;
  now: Date;
}

export interface OrchestratedApprovalStore {
  /** Idempotent par empreinte de PAS : retourne la demande `pending` existante sinon en crée une. */
  ensurePendingRequest(a: EnsurePendingOrchestratedArgs): Promise<OrchestratedApprovalRecord>;
  /** Approbation VALIDE pour la garde : `approved` + non expirée + même empreinte de pas. */
  findValidApproved(
    tenantId: string,
    missionId: string,
    stepId: string,
    tool: string,
    argsHash: string,
    now: Date,
  ): Promise<OrchestratedApprovalRecord | null>;
  /** Lecture tenant-isolée : autre tenant / absent → null (la route traduira en not_found). */
  getForTenant(id: string, tenantId: string): Promise<OrchestratedApprovalRecord | null>;
  /** Décision humaine (CAS `pending` → approved|denied) ; première fait foi ; expirée refusée. */
  decide(a: DecideOrchestratedArgs): Promise<OrchestratedApprovalRecord>;
  /** Liste assainie pour une mission (tenant-isolée, anti-chronologique). */
  listForMission(tenantId: string, missionId: string): Promise<OrchestratedApprovalRecord[]>;
}

interface RawOrchestratedApproval {
  id: string;
  tenantId: string;
  missionId: string;
  stepId: string;
  correlationId: string;
  tool: string;
  argsHash: string;
  risk: string;
  status: string;
  requestedBy: string;
  decidedBy: string | null;
  requestedAt: Date;
  decidedAt: Date | null;
  expiresAt: Date;
}

function toRecord(r: RawOrchestratedApproval): OrchestratedApprovalRecord {
  return {
    id: r.id,
    tenantId: r.tenantId,
    missionId: r.missionId,
    stepId: r.stepId,
    correlationId: r.correlationId,
    tool: r.tool,
    argsHash: r.argsHash,
    risk: r.risk as RiskTier,
    status: r.status as ApprovalStatus,
    requestedBy: r.requestedBy,
    decidedBy: r.decidedBy,
    requestedAt: r.requestedAt.toISOString(),
    decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
    expiresAt: r.expiresAt.toISOString(),
  };
}

/** Adaptateur Neon/Drizzle (`kernel_orchestrated_mission_approvals`, migration 0029). */
export function postgresOrchestratedApprovalStore(): OrchestratedApprovalStore {
  const t = kernelOrchestratedMissionApprovals;
  const byFingerprint = (a: { tenantId: string; missionId: string; stepId: string; tool: string; argsHash: string }, status: string) =>
    and(
      eq(t.tenantId, a.tenantId),
      eq(t.missionId, a.missionId),
      eq(t.stepId, a.stepId),
      eq(t.tool, a.tool),
      eq(t.argsHash, a.argsHash),
      eq(t.status, status),
    );
  return {
    async ensurePendingRequest(a) {
      const existing = await getDb()
        .select()
        .from(t)
        .where(byFingerprint(a, "pending"))
        .limit(1);
      if (existing.length) return toRecord(existing[0] as unknown as RawOrchestratedApproval);

      // ON CONFLICT DO NOTHING (target-less) rattrape l'index unique PARTIEL `pending`
      // en cas de concurrence ; on relit alors la demande existante.
      const inserted = await getDb()
        .insert(t)
        .values({
          tenantId: a.tenantId,
          missionId: a.missionId,
          stepId: a.stepId,
          correlationId: a.correlationId,
          tool: a.tool,
          argsHash: a.argsHash,
          risk: a.risk,
          status: "pending",
          requestedBy: a.requestedBy,
          expiresAt: a.expiresAt,
        })
        .onConflictDoNothing()
        .returning();
      if (inserted.length) return toRecord(inserted[0] as unknown as RawOrchestratedApproval);

      const after = await getDb()
        .select()
        .from(t)
        .where(byFingerprint(a, "pending"))
        .limit(1);
      if (after.length) return toRecord(after[0] as unknown as RawOrchestratedApproval);
      throw KernelError.conflict("Impossible d'enregistrer la demande d'approbation.");
    },
    async findValidApproved(tenantId, missionId, stepId, tool, argsHash, now) {
      const rows = await getDb()
        .select()
        .from(t)
        .where(
          and(
            eq(t.tenantId, tenantId),
            eq(t.missionId, missionId),
            eq(t.stepId, stepId),
            eq(t.tool, tool),
            eq(t.argsHash, argsHash),
            eq(t.status, "approved"),
          ),
        )
        .limit(50);
      // Filtrage de validité temporelle (fail-closed) côté application : `now` serveur.
      const valid = (rows as unknown as RawOrchestratedApproval[])
        .map(toRecord)
        .filter((r) => Date.parse(r.expiresAt) > now.getTime())
        .sort((x, y) => Date.parse(y.decidedAt ?? y.requestedAt) - Date.parse(x.decidedAt ?? x.requestedAt));
      return valid[0] ?? null;
    },
    async getForTenant(id, tenantId) {
      const rows = await getDb()
        .select()
        .from(t)
        .where(and(eq(t.id, id), eq(t.tenantId, tenantId)))
        .limit(1);
      return rows.length ? toRecord(rows[0] as unknown as RawOrchestratedApproval) : null;
    },
    async decide(a) {
      const rec = await this.getForTenant(a.id, a.tenantId);
      if (!rec) throw KernelError.notFound("Approbation introuvable.");
      if (rec.status !== "pending") throw KernelError.conflict("La décision est déjà prise.");

      if (Date.parse(rec.expiresAt) <= a.now.getTime()) {
        // Fail-closed : marque l'expiration puis refuse (jamais d'exécution sur approbation périmée).
        await getDb()
          .update(t)
          .set({ status: "expired" })
          .where(and(eq(t.id, a.id), eq(t.tenantId, a.tenantId), eq(t.status, "pending")));
        throw KernelError.conflict("Approbation expirée.");
      }

      const to = a.decision === "approve" ? "approved" : "denied";
      const updated = await getDb()
        .update(t)
        .set({ status: to, decidedBy: a.decidedBy, decidedAt: a.now })
        .where(and(eq(t.id, a.id), eq(t.tenantId, a.tenantId), eq(t.status, "pending")))
        .returning();
      if (!updated.length) throw KernelError.conflict("La décision a changé pendant l'opération.");
      return toRecord(updated[0] as unknown as RawOrchestratedApproval);
    },
    async listForMission(tenantId, missionId) {
      const rows = await getDb()
        .select()
        .from(t)
        .where(and(eq(t.tenantId, tenantId), eq(t.missionId, missionId)))
        .orderBy(desc(t.requestedAt))
        .limit(100);
      return (rows as unknown as RawOrchestratedApproval[]).map(toRecord);
    },
  };
}

/** Adaptateur mémoire déterministe pour tests offline (unitaires + sécurité). */
export class InMemoryOrchestratedApprovalStore implements OrchestratedApprovalStore {
  private rows: RawOrchestratedApproval[] = [];
  private seq = 0;

  private nextId(): string {
    return `orch-approval-${++this.seq}`;
  }

  async ensurePendingRequest(a: EnsurePendingOrchestratedArgs): Promise<OrchestratedApprovalRecord> {
    const existing = this.rows.find(
      (r) =>
        r.tenantId === a.tenantId &&
        r.missionId === a.missionId &&
        r.stepId === a.stepId &&
        r.tool === a.tool &&
        r.argsHash === a.argsHash &&
        r.status === "pending",
    );
    if (existing) return toRecord(existing);
    const raw: RawOrchestratedApproval = {
      id: this.nextId(),
      tenantId: a.tenantId,
      missionId: a.missionId,
      stepId: a.stepId,
      correlationId: a.correlationId,
      tool: a.tool,
      argsHash: a.argsHash,
      risk: a.risk,
      status: "pending",
      requestedBy: a.requestedBy,
      decidedBy: null,
      requestedAt: new Date(),
      decidedAt: null,
      expiresAt: a.expiresAt,
    };
    this.rows.push(raw);
    return toRecord(raw);
  }

  async findValidApproved(
    tenantId: string,
    missionId: string,
    stepId: string,
    tool: string,
    argsHash: string,
    now: Date,
  ): Promise<OrchestratedApprovalRecord | null> {
    const valid = this.rows
      .filter(
        (r) =>
          r.tenantId === tenantId &&
          r.missionId === missionId &&
          r.stepId === stepId &&
          r.tool === tool &&
          r.argsHash === argsHash &&
          r.status === "approved" &&
          r.expiresAt.getTime() > now.getTime(),
      )
      .map(toRecord);
    return valid.length ? valid[valid.length - 1] : null;
  }

  async getForTenant(id: string, tenantId: string): Promise<OrchestratedApprovalRecord | null> {
    const r = this.rows.find((x) => x.id === id && x.tenantId === tenantId);
    return r ? toRecord(r) : null;
  }

  async decide(a: DecideOrchestratedArgs): Promise<OrchestratedApprovalRecord> {
    const r = this.rows.find((x) => x.id === a.id && x.tenantId === a.tenantId);
    if (!r) throw KernelError.notFound("Approbation introuvable.");
    if (r.status !== "pending") throw KernelError.conflict("La décision est déjà prise.");
    if (r.expiresAt.getTime() <= a.now.getTime()) {
      r.status = "expired";
      throw KernelError.conflict("Approbation expirée.");
    }
    r.status = a.decision === "approve" ? "approved" : "denied";
    r.decidedBy = a.decidedBy;
    r.decidedAt = a.now;
    return toRecord(r);
  }

  async listForMission(tenantId: string, missionId: string): Promise<OrchestratedApprovalRecord[]> {
    return this.rows
      .filter((r) => r.tenantId === tenantId && r.missionId === missionId)
      .slice()
      .reverse()
      .map(toRecord);
  }
}

/** Neon si base configurée, sinon null (la route échoue fail-closed `unavailable`). */
export function defaultOrchestratedApprovalStore(): OrchestratedApprovalStore | null {
  return isDatabaseConfigured() ? postgresOrchestratedApprovalStore() : null;
}
