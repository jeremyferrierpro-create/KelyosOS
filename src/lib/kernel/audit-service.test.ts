/**
 * Feature 009 (#24) — tests UNITAIRES du branchement I/O `buildAuditTrail`
 * (InMemory stores, **sans base ni HTTP réel**). Verrouille l'isolation tenant
 * (mission d'autrui → not_found), le fail-closed store absent (unavailable),
 * l'additivité #09 et la reconstruction d'une chaîne réellement produite par
 * l'Operator Core (createMission → startMission → recordTerminal).
 */
import { describe, it, expect } from "vitest";
import { buildAuditTrail } from "./audit-service";
import { InMemoryMissionStore } from "./missionstore";
import { InMemoryApprovalStore } from "./approvalstore";
import { createMission, startMission, recordTerminal } from "./operator";
import { KernelError } from "./errors";
import { SCOPE, type AuthContext } from "@/lib/kernel/types";

function auth(tenantId = "tA", principalId = "pA"): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: tenantId, slug: tenantId, name: tenantId, isDemo: true, createdAt: now },
    principal: { id: principalId, tenantId, label: "op", kind: "human", scopes: [SCOPE.missionRead] },
    session: { id: "s1", principalId, tenantId, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

/** Chaîne réellement produite par l'Operator Core (create→start→terminal = 3 événements). */
async function seedCompletedMission(store: InMemoryMissionStore, a: AuthContext) {
  const m = await createMission(store, a, "corr-live-0001", { request: "démo" });
  await startMission(store, a, "corr-live-0001", m.id);
  await recordTerminal(store, a, "corr-live-0001", m.id, { state: "completed", result: { ok: true } });
  return m.id;
}

describe("buildAuditTrail — reconstruction d'une mission réelle (Opérateur Core)", () => {
  it("relit une chaîne cohérente created→started→completed", async () => {
    const store = new InMemoryMissionStore();
    const a = auth("tA");
    const id = await seedCompletedMission(store, a);

    const trail = await buildAuditTrail(store, null, a, id);
    expect(trail.missionId).toBe(id);
    expect(trail.entries.map((e) => e.type)).toEqual(["created", "started", "completed"]);
    expect(trail.verdict.consistent).toBe(true);
    expect(trail.terminal).toEqual({ state: "completed" }); // result de l'outil jamais exposé
    expect(JSON.stringify(trail)).not.toContain('"ok":true'); // aucune fuite du `result` brut
  });

  it("store absent → unavailable (fail-closed, aucune reconstruction fantôme)", async () => {
    await expect(buildAuditTrail(null, null, auth(), "mission-x")).rejects.toBeInstanceOf(KernelError);
    await expect(buildAuditTrail(null, null, auth(), "mission-x")).rejects.toMatchObject({ code: "unavailable" });
  });

  it("isolation tenant : mission de A lue par B → not_found (404, existence non révélée)", async () => {
    const store = new InMemoryMissionStore();
    const id = await seedCompletedMission(store, auth("tA"));

    let err: unknown;
    try {
      await buildAuditTrail(store, null, auth("tB"), id);
    } catch (e) {
      err = e;
    }
    expect(err).toMatchObject({ code: "not_found" });
  });

  it("mission inexistante → not_found", async () => {
    const store = new InMemoryMissionStore();
    await expect(buildAuditTrail(store, null, auth("tA"), "nope")).rejects.toMatchObject({ code: "not_found" });
  });

  it("additif #09 : une décision approuvée rejoint la trace (assainie) — null-safe sinon", async () => {
    const store = new InMemoryMissionStore();
    const approvals = new InMemoryApprovalStore();
    const a = auth("tA");
    const id = await seedCompletedMission(store, a);

    // Sans approbation → section vide (additif conditionnel).
    const none = await buildAuditTrail(store, approvals, a, id);
    expect(none.approvals).toEqual([]);

    // Une demande approuvée réellement stockée #09.
    const rec = await approvals.ensurePendingRequest({
      tenantId: "tA",
      missionId: id,
      correlationId: "corr-live-0001",
      tool: "file.write",
      argsHash: "a".repeat(64),
      risk: "high",
      requestedBy: "pA",
      expiresAt: new Date(Date.now() + 60_000),
    });
    await approvals.decide({ id: rec.id, tenantId: "tA", decision: "approve", decidedBy: "pA", now: new Date() });

    const withAp = await buildAuditTrail(store, approvals, a, id);
    expect(withAp.approvals).toHaveLength(1);
    expect(withAp.approvals[0]).toEqual({
      tool: "file.write",
      risk: "high",
      status: "approved",
      requestedAt: withAp.approvals[0].requestedAt,
      decidedAt: withAp.approvals[0].decidedAt,
    });
    expect(JSON.stringify(withAp.approvals)).not.toContain("a".repeat(64)); // args_hash jamais exposé
  });
});
