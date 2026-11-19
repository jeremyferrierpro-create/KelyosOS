/**
 * KelyOS kernel — Feature 008 (#09) : port de persistance des approbations +
 * adaptateurs (miroir du pattern `missionstore.ts`).
 *
 * Isolation tenant stricte : TOUTE requête porte `WHERE tenant_id` ; une
 * approbation d'un autre tenant est `not_found` (aucune existence révélée).
 * Décision humaine = CAS sur `status='pending'` (première décision fait foi) ;
 * une approbation expirée est refusée fail-closed. Aucun automatisme ici.
 */
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { getDb, isDatabaseConfigured, kernelMissionApprovals } from "@/lib/db";
import { KernelError } from "./errors";
import type { ApprovalDecision, ApprovalStatus, RiskTier } from "./approval";

// Feature 020 (FR-006) : le vocabulaire est unique — il vit dans `approval.ts` (module
// pur) et est ré-exporté ici pour les imports existants. Unions strictement identiques.
export type { ApprovalDecision, ApprovalStatus };

export interface ApprovalRecord {
  id: string;
  tenantId: string;
  missionId: string;
  correlationId: string;
  tool: string;
  argsHash: string;
  risk: RiskTier;
  status: ApprovalStatus;
  requestedBy: string;
  decidedBy: string | null;
  requestedAt: string; // ISO
  decidedAt: string | null; // ISO
  expiresAt: string; // ISO
  /** T032 : horodatage de consommation unique — une approbation n'exécute qu'une fois. */
  executedAt: string | null; // ISO
}

export interface EnsurePendingArgs {
  tenantId: string;
  missionId: string;
  correlationId: string;
  tool: string;
  argsHash: string;
  risk: RiskTier;
  requestedBy: string;
  expiresAt: Date;
}

export interface DecideArgs {
  id: string;
  tenantId: string;
  decision: ApprovalDecision;
  decidedBy: string;
  now: Date;
}

export interface ApprovalStore {
  /** Idempotent par empreinte : retourne la demande `pending` existante sinon en crée une. */
  ensurePendingRequest(a: EnsurePendingArgs): Promise<ApprovalRecord>;
  /** Approbation VALIDE pour la garde : `approved` + non expirée + même empreinte. */
  findValidApproved(
    tenantId: string,
    missionId: string,
    tool: string,
    argsHash: string,
    now: Date,
  ): Promise<ApprovalRecord | null>;
  /** Lecture tenant-isolée : autre tenant / absent → null (le route traduira en not_found). */
  getForTenant(id: string, tenantId: string): Promise<ApprovalRecord | null>;
  /** Décision humaine (CAS `pending` → approved|denied) ; première fait foi ; expirée refusée. */
  decide(a: DecideArgs): Promise<ApprovalRecord>;
  /**
   * T032 — consomme une approbation `approved` pour UNE exécution :
   * CAS atomique `status='approved' AND executed_at IS NULL AND expires_at > now`
   * → `executed_at = now`. Retourne null si déjà consommée, expirée ou absente
   * — l'appelant DOIT traiter null comme un refus (jamais de rejeu).
   */
  consumeForExecution(id: string, tenantId: string, now: Date): Promise<ApprovalRecord | null>;
  /** Liste assainie pour une mission (tenant-isolée, anti-chronologique). */
  listForMission(tenantId: string, missionId: string): Promise<ApprovalRecord[]>;
}

interface RawApproval {
  id: string;
  tenantId: string;
  missionId: string;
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
  executedAt: Date | null;
}

function toApproval(r: RawApproval): ApprovalRecord {
  return {
    id: r.id,
    tenantId: r.tenantId,
    missionId: r.missionId,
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
    executedAt: r.executedAt ? r.executedAt.toISOString() : null,
  };
}

/** Adaptateur Neon/Drizzle. `WHERE tenant_id` systématique. */
export function postgresApprovalStore(): ApprovalStore {
  const t = kernelMissionApprovals;
  return {
    async ensurePendingRequest(a) {
      const existing = await getDb()
        .select()
        .from(t)
        .where(
          and(
            eq(t.tenantId, a.tenantId),
            eq(t.missionId, a.missionId),
            eq(t.tool, a.tool),
            eq(t.argsHash, a.argsHash),
            eq(t.status, "pending"),
          ),
        )
        .limit(1);
      if (existing.length) {
        const rec = existing[0] as unknown as RawApproval;
        // Une `pending` périmée (TTL dépassé, jamais tranchée) ne doit PAS
        // être resservie : on l'expire pour libérer l'index partiel, puis le
        // flux crée une demande fraîche — jamais de rejeu sur une péremption.
        if (new Date(rec.expiresAt).getTime() > Date.now()) return toApproval(rec);
        await getDb()
          .update(t)
          .set({ status: "expired" })
          .where(and(eq(t.id, rec.id), eq(t.tenantId, a.tenantId), eq(t.status, "pending")));
      }

      // ON CONFLICT DO NOTHING (target-less) rattrape aussi l'index unique PARTIEL
      // `pending` en cas de concurrence ; on relit alors la demande existante.
      const inserted = await getDb()
        .insert(t)
        .values({
          tenantId: a.tenantId,
          missionId: a.missionId,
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
      if (inserted.length) return toApproval(inserted[0] as unknown as RawApproval);

      const after = await getDb()
        .select()
        .from(t)
        .where(
          and(
            eq(t.tenantId, a.tenantId),
            eq(t.missionId, a.missionId),
            eq(t.tool, a.tool),
            eq(t.argsHash, a.argsHash),
            eq(t.status, "pending"),
          ),
        )
        .limit(1);
      if (after.length) return toApproval(after[0] as unknown as RawApproval);
      throw KernelError.conflict("Impossible d'enregistrer la demande d'approbation.");
    },
    async findValidApproved(tenantId, missionId, tool, argsHash, now) {
      const rows = await getDb()
        .select()
        .from(t)
        .where(
          and(
            eq(t.tenantId, tenantId),
            eq(t.missionId, missionId),
            eq(t.tool, tool),
            eq(t.argsHash, argsHash),
            eq(t.status, "approved"),
          ),
        )
        .limit(50);
      // Filtrage de validité temporelle (fail-closed) côté application : `now` serveur.
      const valid = (rows as unknown as RawApproval[])
        .map(toApproval)
        .filter((r) => Date.parse(r.expiresAt) > now.getTime())
        .sort((a, b) => Date.parse(b.decidedAt ?? b.requestedAt) - Date.parse(a.decidedAt ?? a.requestedAt));
      return valid[0] ?? null;
    },
    async getForTenant(id, tenantId) {
      const rows = await getDb()
        .select()
        .from(t)
        .where(and(eq(t.id, id), eq(t.tenantId, tenantId)))
        .limit(1);
      return rows.length ? toApproval(rows[0] as unknown as RawApproval) : null;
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
      return toApproval(updated[0] as unknown as RawApproval);
    },
    async consumeForExecution(id, tenantId, now) {
      const updated = await getDb()
        .update(t)
        .set({ executedAt: now })
        .where(
          and(
            eq(t.id, id),
            eq(t.tenantId, tenantId),
            eq(t.status, "approved"),
            isNull(t.executedAt),
            gt(t.expiresAt, now),
          ),
        )
        .returning();
      return updated.length ? toApproval(updated[0] as unknown as RawApproval) : null;
    },
    async listForMission(tenantId, missionId) {
      const rows = await getDb()
        .select()
        .from(t)
        .where(and(eq(t.tenantId, tenantId), eq(t.missionId, missionId)))
        .orderBy(desc(t.requestedAt))
        .limit(100);
      return (rows as unknown as RawApproval[]).map(toApproval);
    },
  };
}

/** Adaptateur mémoire déterministe pour tests offline (unitaires + sécurité). */
export class InMemoryApprovalStore implements ApprovalStore {
  private rows: RawApproval[] = [];
  private seq = 0;

  private nextId(): string {
    return `approval-${++this.seq}`;
  }

  async ensurePendingRequest(a: EnsurePendingArgs): Promise<ApprovalRecord> {
    const existing = this.rows.find(
      (r) =>
        r.tenantId === a.tenantId &&
        r.missionId === a.missionId &&
        r.tool === a.tool &&
        r.argsHash === a.argsHash &&
        r.status === "pending",
    );
    if (existing && existing.expiresAt.getTime() > Date.now()) return toApproval(existing);
    if (existing) existing.status = "expired"; // pending périmée → libère le slot
    const raw: RawApproval = {
      id: this.nextId(),
      tenantId: a.tenantId,
      missionId: a.missionId,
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
      executedAt: null,
    };
    this.rows.push(raw);
    return toApproval(raw);
  }

  async findValidApproved(
    tenantId: string,
    missionId: string,
    tool: string,
    argsHash: string,
    now: Date,
  ): Promise<ApprovalRecord | null> {
    const valid = this.rows
      .filter(
        (r) =>
          r.tenantId === tenantId &&
          r.missionId === missionId &&
          r.tool === tool &&
          r.argsHash === argsHash &&
          r.status === "approved" &&
          r.expiresAt.getTime() > now.getTime(),
      )
      .map(toApproval);
    return valid.length ? valid[valid.length - 1] : null;
  }

  async getForTenant(id: string, tenantId: string): Promise<ApprovalRecord | null> {
    const r = this.rows.find((x) => x.id === id && x.tenantId === tenantId);
    return r ? toApproval(r) : null;
  }

  async decide(a: DecideArgs): Promise<ApprovalRecord> {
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
    return toApproval(r);
  }

  async consumeForExecution(id: string, tenantId: string, now: Date): Promise<ApprovalRecord | null> {
    const r = this.rows.find(
      (x) =>
        x.id === id &&
        x.tenantId === tenantId &&
        x.status === "approved" &&
        x.executedAt === null &&
        x.expiresAt.getTime() > now.getTime(),
    );
    if (!r) return null;
    r.executedAt = now;
    return toApproval(r);
  }

  async listForMission(tenantId: string, missionId: string): Promise<ApprovalRecord[]> {
    return this.rows
      .filter((r) => r.tenantId === tenantId && r.missionId === missionId)
      .slice()
      .reverse()
      .map(toApproval);
  }
}

/** Neon si base configurée, sinon null (la route échoue fail-closed `unavailable`). */
export function defaultApprovalStore(): ApprovalStore | null {
  return isDatabaseConfigured() ? postgresApprovalStore() : null;
}
