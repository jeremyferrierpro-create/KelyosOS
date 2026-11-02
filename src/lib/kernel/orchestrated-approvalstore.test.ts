/**
 * Feature 045 (C-124) — T006 : tests du magasin d'approbations orchestrées (variante
 * mémoire déterministe). Miroir des preuves d'`approvalstore.test.ts`, élargies de
 * l'axe du PAS : l'unité d'idempotence est (mission, step, tool, empreinte).
 */
import { describe, it, expect } from "vitest";
import { InMemoryOrchestratedApprovalStore } from "./orchestrated-approvalstore";
import { KernelError } from "./errors";

const TENANT = "tA";
const OTHER_TENANT = "tB";
const MISSION = "m-1";
const HASH_S1 = "a".repeat(64);
const HASH_S2 = "b".repeat(64);

function args(stepId: string, over: Record<string, unknown> = {}) {
  return {
    tenantId: TENANT,
    missionId: MISSION,
    stepId,
    correlationId: "corr-1",
    tool: "file.write",
    argsHash: stepId === "s1" ? HASH_S1 : HASH_S2,
    risk: "high" as const,
    requestedBy: "pReq",
    expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    ...over,
  };
}

describe("045 T006 — ensurePendingRequest idempotent par empreinte de PAS", () => {
  it("double demande du même pas → même enregistrement (0 duplication)", async () => {
    const s = new InMemoryOrchestratedApprovalStore();
    const a = await s.ensurePendingRequest(args("s1"));
    const b = await s.ensurePendingRequest(args("s1"));
    expect(b.id).toBe(a.id);
    expect(await s.listForMission(TENANT, MISSION)).toHaveLength(1);
  });
  it("deux pas mêmes args → deux demandes distinctes (forme « par pas »)", async () => {
    const s = new InMemoryOrchestratedApprovalStore();
    const h = args("s1");
    const a = await s.ensurePendingRequest(h);
    const b = await s.ensurePendingRequest({ ...h, stepId: "s2" });
    expect(a.id).not.toBe(b.id);
    expect(a.stepId).toBe("s1");
    expect(b.stepId).toBe("s2");
  });
  it("après décision, une redemande du même pas crée une NOUVELLE demande pending", async () => {
    const s = new InMemoryOrchestratedApprovalStore();
    const a = await s.ensurePendingRequest(args("s1"));
    await s.decide({ id: a.id, tenantId: TENANT, decision: "approve", decidedBy: "pDec", now: new Date() });
    const b = await s.ensurePendingRequest(args("s1"));
    expect(b.id).not.toBe(a.id);
    expect(b.status).toBe("pending");
  });
});

describe("045 T006 — findValidApproved : garde par empreinte de pas, fail-closed expiration", () => {
  it("approuvé non expiré même pas → valide ; AUTRE pas → null (pas de rejeu s1 → s2)", async () => {
    const s = new InMemoryOrchestratedApprovalStore();
    const a = await s.ensurePendingRequest(args("s1"));
    await s.decide({ id: a.id, tenantId: TENANT, decision: "approve", decidedBy: "pDec", now: new Date() });
    const valid = await s.findValidApproved(TENANT, MISSION, "s1", "file.write", HASH_S1, new Date());
    expect(valid?.status).toBe("approved");
    // L'approbation du pas s1 ne franchit JAMAIS la garde du pas s2 :
    expect(await s.findValidApproved(TENANT, MISSION, "s2", "file.write", HASH_S1, new Date())).toBeNull();
  });
  it("approuvé puis expiré → null (jamais d'exécution sur approbation périmée)", async () => {
    const s = new InMemoryOrchestratedApprovalStore();
    const a = await s.ensurePendingRequest(args("s1"));
    await s.decide({ id: a.id, tenantId: TENANT, decision: "approve", decidedBy: "pDec", now: new Date() });
    const future = new Date(Date.now() + 60 * 60 * 1000);
    expect(await s.findValidApproved(TENANT, MISSION, "s1", "file.write", HASH_S1, future)).toBeNull();
  });
  it("deny → aucune approbation valide", async () => {
    const s = new InMemoryOrchestratedApprovalStore();
    const a = await s.ensurePendingRequest(args("s1"));
    await s.decide({ id: a.id, tenantId: TENANT, decision: "deny", decidedBy: "pDec", now: new Date() });
    expect(await s.findValidApproved(TENANT, MISSION, "s1", "file.write", HASH_S1, new Date())).toBeNull();
  });
  it("autre tenant → null (isolation principe III)", async () => {
    const s = new InMemoryOrchestratedApprovalStore();
    const a = await s.ensurePendingRequest(args("s1"));
    await s.decide({ id: a.id, tenantId: TENANT, decision: "approve", decidedBy: "pDec", now: new Date() });
    expect(await s.findValidApproved(OTHER_TENANT, MISSION, "s1", "file.write", HASH_S1, new Date())).toBeNull();
  });
});

describe("045 T006 — decide : CAS première fait foi, expiration refusée, isolation", () => {
  it("seconde décision → conflict (la première fait foi, C2)", async () => {
    const s = new InMemoryOrchestratedApprovalStore();
    const a = await s.ensurePendingRequest(args("s1"));
    await s.decide({ id: a.id, tenantId: TENANT, decision: "approve", decidedBy: "pDec", now: new Date() });
    await expect(
      s.decide({ id: a.id, tenantId: TENANT, decision: "deny", decidedBy: "pDec2", now: new Date() }),
    ).rejects.toThrow(KernelError);
  });
  it("décision sur demande expirée → conflict + statut bascule expired (fail-closed)", async () => {
    const s = new InMemoryOrchestratedApprovalStore();
    const expired = await s.ensurePendingRequest(args("s1", { expiresAt: new Date(Date.now() - 1000) }));
    await expect(
      s.decide({ id: expired.id, tenantId: TENANT, decision: "approve", decidedBy: "pDec", now: new Date() }),
    ).rejects.toThrow(/expir/i);
    expect((await s.getForTenant(expired.id, TENANT))?.status).toBe("expired");
  });
  it("décision d'un autre tenant → not_found (aucune existence révélée)", async () => {
    const s = new InMemoryOrchestratedApprovalStore();
    const a = await s.ensurePendingRequest(args("s1"));
    await expect(
      s.decide({ id: a.id, tenantId: OTHER_TENANT, decision: "approve", decidedBy: "pX", now: new Date() }),
    ).rejects.toThrow(KernelError);
  });
  it("getForTenant : autre tenant → null ; liste d'autre tenant → vide", async () => {
    const s = new InMemoryOrchestratedApprovalStore();
    await s.ensurePendingRequest(args("s1"));
    expect(await s.getForTenant("orch-approval-1", OTHER_TENANT)).toBeNull();
    expect(await s.listForMission(OTHER_TENANT, MISSION)).toHaveLength(0);
  });
});
