/**
 * Feature 045 (C-124) — T005 : tests PURS du module d'approbation par pas.
 * Sans base, sans réseau : projections et decidedabilité éprouvées.
 */
import { describe, it, expect } from "vitest";
import {
  sanitizeOrchestratedApproval,
  isOrchestratedDecidable,
  orchestratedNotDecidableReason,
  isPendingOpen,
  type OrchestratedApprovalRecordLike,
} from "./orchestrated-approval";

const NOW = "2026-11-01T12:00:00.000Z";
const FUTURE = "2026-11-01T12:15:00.000Z";
const PAST = "2026-11-01T11:59:59.999Z";

function record(over: Partial<OrchestratedApprovalRecordLike> = {}): OrchestratedApprovalRecordLike {
  return {
    id: "ap-1",
    missionId: "m-1",
    stepId: "s1",
    tool: "file.write",
    risk: "high",
    status: "pending",
    requestedAt: "2026-11-01T11:50:00.000Z",
    decidedAt: null,
    expiresAt: FUTURE,
    argsHash: "f".repeat(64),
    ...over,
  };
}

describe("045 T005 — sanitizeOrchestratedApproval : la projection est la barrière (C5)", () => {
  it("n'expose JAMAIS l'empreinte ni les identifiants internes", () => {
    const view = sanitizeOrchestratedApproval(record()) as unknown as Record<string, unknown>;
    expect(view.argsHash).toBeUndefined();
    expect(Object.keys(view)).not.toContain("argsHash");
    expect(Object.keys(view)).not.toContain("requestedBy");
    expect(Object.keys(view)).not.toContain("decidedBy");
    expect(Object.keys(view)).not.toContain("correlationId");
    expect(Object.keys(view)).not.toContain("tenantId");
  });
  it("expose le stepId — l'humain doit savoir QUEL pas il autorise", () => {
    expect(sanitizeOrchestratedApproval(record({ stepId: "s2" })).stepId).toBe("s2");
  });
  it("conserve les champs de cycle de vie stricts", () => {
    const r = record({ status: "approved", decidedAt: NOW });
    const v = sanitizeOrchestratedApproval(r);
    expect(v).toEqual({
      id: r.id, missionId: r.missionId, stepId: r.stepId, tool: r.tool, risk: r.risk,
      status: "approved", requestedAt: r.requestedAt, decidedAt: NOW, expiresAt: r.expiresAt,
    });
  });
});

describe("045 T005 — decidedabilité (C2 : première fait foi, expiration fail-closed)", () => {
  it("pending non expirée → décidable", () => {
    expect(isOrchestratedDecidable({ status: "pending", expiresAt: FUTURE }, NOW)).toBe(true);
    expect(isPendingOpen({ status: "pending", expiresAt: FUTURE }, NOW)).toBe(true);
  });
  it("pending expirée → indécidable, motif « expired »", () => {
    const a = { status: "pending" as const, expiresAt: PAST };
    expect(isOrchestratedDecidable(a, NOW)).toBe(false);
    expect(orchestratedNotDecidableReason(a, NOW)?.code).toBe("expired");
  });
  it("déjà décidée (approved/denied/expired) → indécidable, motif « already_decided »", () => {
    for (const status of ["approved", "denied", "expired"] as const) {
      const reason = orchestratedNotDecidableReason({ status, expiresAt: FUTURE }, NOW);
      expect(reason?.code).toBe("already_decided");
      expect(reason?.message).toContain(status);
    }
  });
  it("date invalide → indécidable (fail-closed, jamais « décidable par défaut »)", () => {
    expect(isOrchestratedDecidable({ status: "pending", expiresAt: "pas-une-date" }, NOW)).toBe(false);
    expect(isOrchestratedDecidable({ status: "pending", expiresAt: FUTURE }, "jamais")).toBe(false);
  });
  it("décidable → motif null (pas d'euphémisme quand tout va bien)", () => {
    expect(orchestratedNotDecidableReason({ status: "pending", expiresAt: FUTURE }, NOW)).toBeNull();
  });
});
