/**
 * Feature 008 (#09) — magasin des approbations (T009).
 *
 * Teste l'adaptateur MÉMOIRE déterministe (hors base/réseau) : idempotence par
 * empreinte, validité d'une approbation (args/expiration/statut), CAS de décision
 * (première fait foi), et ISOLATION TENANT stricte (non-révélation d'existence).
 */
import { describe, it, expect } from "vitest";
import { InMemoryApprovalStore } from "@/lib/kernel/approvalstore";
import { KernelError } from "@/lib/kernel/errors";

const FUTURE = () => new Date(Date.now() + 15 * 60 * 1000);
const PAST = () => new Date(Date.now() - 1000);

function req(over: Partial<Parameters<InMemoryApprovalStore["ensurePendingRequest"]>[0]> = {}) {
  return {
    tenantId: "tA",
    missionId: "m1",
    correlationId: "corr-1",
    tool: "file.write",
    argsHash: "hash-a",
    risk: "high" as const,
    requestedBy: "pA",
    expiresAt: FUTURE(),
    ...over,
  };
}

async function expectCode(p: Promise<unknown>, code: string) {
  try {
    await p;
    throw new Error("should have thrown");
  } catch (err) {
    expect(err).toBeInstanceOf(KernelError);
    expect((err as KernelError).code).toBe(code);
  }
}

describe("ApprovalStore (InMemory) · idempotence + validité", () => {
  it("ensurePendingRequest est IDEMPOTENT par empreinte (même pending → même ligne)", async () => {
    const s = new InMemoryApprovalStore();
    const a = await s.ensurePendingRequest(req());
    const b = await s.ensurePendingRequest(req());
    expect(a.id).toBe(b.id);
    expect(await s.listForMission("tA", "m1")).toHaveLength(1);
  });

  it("empreinte différente (args différents) → demande distincte", async () => {
    const s = new InMemoryApprovalStore();
    const a = await s.ensurePendingRequest(req({ argsHash: "hash-a" }));
    const b = await s.ensurePendingRequest(req({ argsHash: "hash-b" }));
    expect(a.id).not.toBe(b.id);
    expect(await s.listForMission("tA", "m1")).toHaveLength(2);
  });

  it("findValidApproved : approuvé + non expiré + même empreinte → retourné", async () => {
    const s = new InMemoryApprovalStore();
    const r = await s.ensurePendingRequest(req());
    await s.decide({ id: r.id, tenantId: "tA", decision: "approve", decidedBy: "pDec", now: new Date() });
    const valid = await s.findValidApproved("tA", "m1", "file.write", "hash-a", new Date());
    expect(valid?.status).toBe("approved");
  });

  it("findValidApproved : empreinte différente → null", async () => {
    const s = new InMemoryApprovalStore();
    const r = await s.ensurePendingRequest(req({ argsHash: "hash-a" }));
    await s.decide({ id: r.id, tenantId: "tA", decision: "approve", decidedBy: "pDec", now: new Date() });
    expect(await s.findValidApproved("tA", "m1", "file.write", "hash-Z", new Date())).toBeNull();
  });

  it("findValidApproved : approuvé mais EXPIRÉ au moment du contrôle → null (fail-closed)", async () => {
    const s = new InMemoryApprovalStore();
    const r = await s.ensurePendingRequest(req({ expiresAt: new Date(Date.now() + 60_000) }));
    await s.decide({ id: r.id, tenantId: "tA", decision: "approve", decidedBy: "pDec", now: new Date() });
    // Contrôle effectué APRÈS l'échéance → l'approbation n'est plus valide.
    const late = new Date(Date.now() + 5 * 60_000);
    expect(await s.findValidApproved("tA", "m1", "file.write", "hash-a", late)).toBeNull();
  });

  it("findValidApproved : refusé (denied) → null", async () => {
    const s = new InMemoryApprovalStore();
    const r = await s.ensurePendingRequest(req());
    await s.decide({ id: r.id, tenantId: "tA", decision: "deny", decidedBy: "pDec", now: new Date() });
    expect(await s.findValidApproved("tA", "m1", "file.write", "hash-a", new Date())).toBeNull();
  });
});

describe("ApprovalStore (InMemory) · CAS de décision", () => {
  it("première décision fait foi ; seconde (contraire) → conflict", async () => {
    const s = new InMemoryApprovalStore();
    const r = await s.ensurePendingRequest(req());
    const decided = await s.decide({ id: r.id, tenantId: "tA", decision: "approve", decidedBy: "pDec", now: new Date() });
    expect(decided.status).toBe("approved");
    await expectCode(
      s.decide({ id: r.id, tenantId: "tA", decision: "deny", decidedBy: "pDec2", now: new Date() }),
      "conflict",
    );
  });

  it("décision sur une demande expirée → conflict + statut marqué expired", async () => {
    const s = new InMemoryApprovalStore();
    const r = await s.ensurePendingRequest(req({ expiresAt: PAST() }));
    await expectCode(
      s.decide({ id: r.id, tenantId: "tA", decision: "approve", decidedBy: "pDec", now: new Date() }),
      "conflict",
    );
    const after = await s.getForTenant(r.id, "tA");
    expect(after?.status).toBe("expired");
  });
});

describe("ApprovalStore (InMemory) · isolation tenant stricte", () => {
  it("getForTenant d'un autre tenant → null (existence non révélée)", async () => {
    const s = new InMemoryApprovalStore();
    const r = await s.ensurePendingRequest(req({ tenantId: "tA" }));
    expect(await s.getForTenant(r.id, "tB")).toBeNull();
  });

  it("decide sur un autre tenant → not_found, l'original reste pending", async () => {
    const s = new InMemoryApprovalStore();
    const r = await s.ensurePendingRequest(req({ tenantId: "tA" }));
    await expectCode(
      s.decide({ id: r.id, tenantId: "tB", decision: "approve", decidedBy: "pB", now: new Date() }),
      "not_found",
    );
    expect((await s.getForTenant(r.id, "tA"))?.status).toBe("pending");
  });

  it("listForMission ne fuit aucune ligne d'un autre tenant", async () => {
    const s = new InMemoryApprovalStore();
    await s.ensurePendingRequest(req({ tenantId: "tA", missionId: "m1" }));
    await s.ensurePendingRequest(req({ tenantId: "tB", missionId: "m1" }));
    const a = await s.listForMission("tA", "m1");
    const b = await s.listForMission("tB", "m1");
    expect(a.every((x) => x.tenantId === "tA")).toBe(true);
    expect(b.every((x) => x.tenantId === "tB")).toBe(true);
  });
});
