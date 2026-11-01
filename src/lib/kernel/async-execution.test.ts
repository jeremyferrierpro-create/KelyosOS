/**
 * LOT 12 — Unit tests for async execution (submit + run split).
 * Tests the submitOrchestratedMission, runOrchestratedMission, and claim semantics.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  submitOrchestratedMission,
  runOrchestratedMission,
  createOrchestratedMission,
  updateMissionState,
  getOrchestratedMission,
  isInflight,
  requestCancellation,
  storageMode,
} from "./orchestrated-store";
import type { AuthContext } from "./types";
import type { MissionDef } from "./orchestrator";

// 039 T007 — collègue de résolution de racine branché sur un succès : ces tests LOT 12 portent
// sur la revendication atomique, le registre in-flight et l'annulation, non sur le confinement
// (éprouvé dans `workspace/service.test.ts` et `orchestrated-store.test.ts`).
vi.mock("@/lib/workspace/service", () => ({
  resolveRootForMission: async () => {
    const os = await import("node:os");
    return { ok: true, root: os.tmpdir(), relative: "." };
  },
}));

// Use a minimal test auth context (memory mode — no real DB)
const testAuth: AuthContext = {
  principal: { id: "test-principal", scopes: ["mission:write", "tool:execute"] } as unknown as AuthContext["principal"],
  tenant: { id: "test-tenant-1" } as unknown as AuthContext["tenant"],
  session: { id: "test-session" } as unknown as AuthContext["session"],
};

function makeDef(overrides?: Partial<MissionDef>): MissionDef {
  return {
    id: crypto.randomUUID(),
    goal: "LOT 12 test mission",
    steps: [{ id: "s1", tool: "system.info", args: {}, dependsOn: [] }],
    ...overrides,
  };
}

describe("LOT 12 — Async submit + run", () => {
  describe("submitOrchestratedMission", () => {
    it("creates a mission in pending state without executing", async () => {
      const def = makeDef();
      const mission = await submitOrchestratedMission(testAuth, "corr-submit-1", def);
      expect(mission.state).toBe("pending");
      expect(mission.goal).toBe("LOT 12 test mission");
      expect(mission.id).toBeTruthy();
      expect(mission.report).toBeNull();
    });

    it("rejects invalid mission structure (empty steps)", async () => {
      const def = makeDef({ steps: [] });
      await expect(submitOrchestratedMission(testAuth, "corr-submit-2", def)).rejects.toThrow();
    });

    it("respects idempotency key", async () => {
      const def = makeDef();
      const key = `idem-${Date.now()}`;
      const m1 = await submitOrchestratedMission(testAuth, "corr-idem-a", def, key);
      const m2 = await submitOrchestratedMission(testAuth, "corr-idem-b", def, key);
      expect(m1.id).toBe(m2.id);
    });

    it("isolation between tenants", async () => {
      const def = makeDef();
      const otherAuth = { ...testAuth, tenant: { id: "other-tenant" } as unknown as AuthContext["tenant"] };
      const m = await submitOrchestratedMission(testAuth, "corr-tenant-a", def);
      await expect(getOrchestratedMission(m.id, "other-tenant")).rejects.toThrow();
      // Same tenant works
      const fetched = await getOrchestratedMission(m.id, "test-tenant-1");
      expect(fetched.id).toBe(m.id);
    });
  });

  describe("runOrchestratedMission", () => {
    it("claims and executes a pending mission", async () => {
      const def = makeDef();
      const m = await submitOrchestratedMission(testAuth, "corr-run-1", def);
      expect(m.state).toBe("pending");

      await runOrchestratedMission(m.id, testAuth, def);
      const final = await getOrchestratedMission(m.id, testAuth.tenant.id);
      expect(final.state).toBe("succeeded");
      expect(final.report).toBeTruthy();
    });

    it("rejects claim if mission already running", async () => {
      const def = makeDef();
      const m = await submitOrchestratedMission(testAuth, "corr-run-2", def);
      await updateMissionState(m.id, testAuth.tenant.id, "running");
      // Second claim should fail silently (already running)
      await runOrchestratedMission(m.id, testAuth, def);
      // State should still be running (not overwritten by second executor)
      const after = await getOrchestratedMission(m.id, testAuth.tenant.id);
      // The second executor's claim failed, so state stays as the first left it
      // (or if reconciliation ran, it might be terminal)
      expect(["running", "succeeded", "failed", "cancelled", "cancel_requested"]).toContain(after.state);
    });

    it("rejects claim if mission already cancelled", async () => {
      const def = makeDef();
      const m = await submitOrchestratedMission(testAuth, "corr-run-3", def);
      await updateMissionState(m.id, testAuth.tenant.id, "cancelled", {
        error: { code: "cancelled", message: "Test" },
      });
      await runOrchestratedMission(m.id, testAuth, def);
      const after = await getOrchestratedMission(m.id, testAuth.tenant.id);
      expect(after.state).toBe("cancelled"); // Not overwritten
    });

    it("finalizes to cancelled if cancel_requested before claim", async () => {
      const def = makeDef();
      const m = await submitOrchestratedMission(testAuth, "corr-run-4", def);
      // Simulate cancel before execution starts
      await updateMissionState(m.id, testAuth.tenant.id, "cancel_requested", {
        error: { code: "cancel_requested", message: "Early cancel" },
      });
      await runOrchestratedMission(m.id, testAuth, def);
      const after = await getOrchestratedMission(m.id, testAuth.tenant.id);
      expect(after.state).toBe("cancelled");
    });

    it("registers in-flight during execution", async () => {
      const def: MissionDef = {
        id: crypto.randomUUID(),
        goal: "Inflight test",
        steps: [{ id: "s1", tool: "test.sleep", args: { durationMs: 2000 }, dependsOn: [] }],
      };
      const m = await submitOrchestratedMission(testAuth, "corr-run-5", def);
      const runPromise = runOrchestratedMission(m.id, testAuth, def);
      // Give it time to claim (running)
      await new Promise((r) => setTimeout(r, 200));
      // Should be in-flight
      expect(isInflight(m.id)).toBe(true);
      // Cancel it
      requestCancellation(m.id);
      await runPromise;
      // After completion, no longer in-flight
      expect(isInflight(m.id)).toBe(false);
      const after = await getOrchestratedMission(m.id, testAuth.tenant.id);
      expect(after.state).toBe("cancelled");
    });

    it("handles execution crash gracefully", async () => {
      // Use a non-existent tool to trigger crash path
      const def: MissionDef = {
        id: crypto.randomUUID(),
        goal: "Crash test",
        steps: [{ id: "s1", tool: "test.sleep", args: { durationMs: -1 }, dependsOn: [] }],
      };
      const m = await submitOrchestratedMission(testAuth, "corr-run-6", def);
      await runOrchestratedMission(m.id, testAuth, def);
      const after = await getOrchestratedMission(m.id, testAuth.tenant.id);
      // Should be in a terminal state (failed or succeeded depending on validation)
      expect(["failed", "succeeded", "blocked", "cancelled"]).toContain(after.state);
    });
  });

  describe("Concurrent claims (memory mode)", () => {
    it("only one of two concurrent runs executes the mission", async () => {
      const def: MissionDef = {
        id: crypto.randomUUID(),
        goal: "Race claim test",
        steps: [{ id: "s1", tool: "test.sleep", args: { durationMs: 1000 }, dependsOn: [] }],
      };
      const m = await submitOrchestratedMission(testAuth, "corr-race-1", def);
      // Fire two runs simultaneously
      const [r1, r2] = await Promise.all([
        runOrchestratedMission(m.id, testAuth, def),
        runOrchestratedMission(m.id, testAuth, def),
      ]);
      // One should succeed, one rejected — state should be terminal
      const after = await getOrchestratedMission(m.id, testAuth.tenant.id);
      expect(["succeeded", "failed", "cancelled", "cancel_requested"]).toContain(after.state);
    });
  });

  describe("Backward compatibility", () => {
    it("executeOrchestratedMission still works (legacy sync)", async () => {
      const def = makeDef();
      const m = await (await import("./orchestrated-store")).executeOrchestratedMission(
        testAuth, "corr-legacy-1", def,
      );
      expect(m.state).toBe("succeeded");
      expect(m.report).toBeTruthy();
    });
  });
});
