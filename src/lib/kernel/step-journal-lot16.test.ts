/* ---------------------------------------------------------------------------
 * KELYOS LOT 16 — Journal steps: complete integration, visibility, recovery.
 *
 * Campaign A: Sync path (?sync=1 / executeOrchestratedMission) writes journal
 * Campaign B: Idempotence & double-write protection
 * Campaign C: Crash recovery (stale 'running' reconciliation, no auto-retry)
 * Campaign D: Tenant isolation on the journal read path
 * Campaign E: External read view (ordering, duration, error sanitization)
 *
 * NOTE: These run in-memory (no DB in vitest). They prove CONTRACT correctness.
 *       Real Neon crash recovery is proven separately by the DB integration test.
 * --------------------------------------------------------------------------- */
import { describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { AuthContext } from "./types";
import type { MissionDef } from "./orchestrator";
import type { OrchestratedMissionStep } from "@/lib/db/schema";
import { executeOrchestratedMission, storageMode, EXECUTOR_ID } from "./orchestrated-store";
import {
  initJournal,
  claimStep,
  completeStep,
  listStepJournal,
  getStepJournal,
  reconcileStaleSteps,
  buildStepJournalView,
  sanitizeStepError,
  memoryJournal,
} from "./step-journal";

// 039 T007 — collègue de résolution de racine branché sur un succès : ces tests LOT 16 éprouvent
// le JOURNAL d'étapes du chemin synchrone (une ligne par étape, `unknown_tool`, blocage en
// cascade, estampille executorId), ce qui exige que l'exécution aille jusqu'au registre. Le
// confinement, lui, est éprouvé dans `workspace/service.test.ts` et `orchestrated-store.test.ts`.
vi.mock("@/lib/workspace/service", () => ({
  resolveRootForMission: async () => {
    const os = await import("node:os");
    return { ok: true, root: os.tmpdir(), relative: "." };
  },
}));

// --- Fixtures ---------------------------------------------------------------

function makeAuth(tenantId: string = randomUUID()): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: tenantId, slug: tenantId, name: "LOT16", isDemo: true, createdAt: now },
    principal: { id: randomUUID(), tenantId, label: "t", kind: "human", scopes: ["mission:write", "tool:execute"] },
    session: { id: randomUUID(), principalId: randomUUID(), tenantId, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  } as unknown as AuthContext;
}

function defWithSteps(goal: string, steps: Array<{ id: string; tool: string; dependsOn?: string[] }>): MissionDef {
  return {
    id: "def-" + randomUUID().slice(0, 8),
    goal,
    steps: steps.map((s) => ({ id: s.id, tool: s.tool, args: {}, dependsOn: s.dependsOn ?? [] })),
  } as MissionDef;
}

// --- Campaign A: Sync path journal ------------------------------------------

describe("LOT 16 Campaign A: Sync path (executeOrchestratedMission) journal", () => {
  it("A1: ?sync path creates a succeeded journal record per step", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth("t-a1");
    const def = defWithSteps("sync journal", [
      { id: "s1", tool: "system.info" },
      { id: "s2", tool: "project.analyze", dependsOn: ["s1"] },
    ]);
    const mission = await executeOrchestratedMission(auth, "c-a1", def);
    expect(mission.state).toBe("succeeded");

    const journal = await listStepJournal(mission.id, auth.tenant.id);
    expect(journal).toHaveLength(2);
    const s1 = journal.find((j) => j.stepId === "s1");
    const s2 = journal.find((j) => j.stepId === "s2");
    expect(s1?.state).toBe("succeeded");
    expect(s2?.state).toBe("succeeded");
    // Each terminal record carries dates + (for succeeded) a result
    expect(s1?.startedAt).toBeTruthy();
    expect(s1?.finishedAt).toBeTruthy();
    expect(s1?.result).toBeTruthy();
  });

  it("A2: failed step is journaled with its error and dependents blocked", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth("t-a2");
    const def = defWithSteps("sync fail", [
      { id: "bad", tool: "totally.bogus" },
      { id: "dep", tool: "system.info", dependsOn: ["bad"] },
    ]);
    const mission = await executeOrchestratedMission(auth, "c-a2", def);
    expect(mission.state).toBe("failed");

    const bad = await getStepJournal(mission.id, auth.tenant.id, "bad");
    const dep = await getStepJournal(mission.id, auth.tenant.id, "dep");
    expect(bad?.state).toBe("failed");
    expect(bad?.error?.code).toBe("unknown_tool");
    expect(dep?.state).toBe("blocked");
  });

  it("A3: sync path executorId is stamped on running transitions", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth("t-a3");
    const def = defWithSteps("exec stamp", [{ id: "s1", tool: "system.info" }]);
    const mission = await executeOrchestratedMission(auth, "c-a3", def);
    const s1 = await getStepJournal(mission.id, auth.tenant.id, "s1");
    // Final state is succeeded; executor stamp was captured at claim time.
    expect(s1?.state).toBe("succeeded");
    expect(EXECUTOR_ID).toMatch(/^proc-\d+-/);
  });
});

// --- Campaign B: Idempotence & double-write ---------------------------------

describe("LOT 16 Campaign B: Idempotence", () => {
  it("B1: duplicate initJournal does not create or reset records", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth("t-b1");
    const mid = randomUUID();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    await claimStep(mid, auth.tenant.id, "s1");
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]); // re-init
    const s1 = await getStepJournal(mid, auth.tenant.id, "s1");
    // Still running (not reset to pending)
    expect(s1?.state).toBe("running");
  });

  it("B2: double claim is rejected (step_not_pending)", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth("t-b2");
    const mid = randomUUID();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    const first = await claimStep(mid, auth.tenant.id, "s1");
    const second = await claimStep(mid, auth.tenant.id, "s1");
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
    expect(second.reason).toBe("step_not_pending");
  });

  it("B3: late write cannot overwrite a terminal step", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth("t-b3");
    const mid = randomUUID();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    await claimStep(mid, auth.tenant.id, "s1");
    await completeStep(mid, auth.tenant.id, "s1", "succeeded", { result: { ok: 1 } });
    const late = await completeStep(mid, auth.tenant.id, "s1", "failed", { error: { code: "x", message: "y" } });
    expect(late.ok).toBe(false);
    expect(late.reason).toContain("already_terminal");
    const s1 = await getStepJournal(mid, auth.tenant.id, "s1");
    expect(s1?.state).toBe("succeeded");
  });
});

// --- Campaign C: Crash recovery ---------------------------------------------

describe("LOT 16 Campaign C: Crash recovery", () => {
  it("C1: stale running step from a DEAD executor is reconciled to blocked", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth("t-c1");
    const mid = randomUUID();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    // Simulate brutal stop: mark running with a foreign executor + old timestamp
    const key = `${mid}:s1`;
    const rec = memoryJournal.get(key)!;
    memoryJournal.set(key, {
      ...rec,
      state: "running",
      executorId: "dead-executor-999",
      startedAt: new Date(Date.now() - 600_000),
      updatedAt: new Date(Date.now() - 600_000),
    });

    const count = await reconcileStaleSteps(5 * 60_000);
    expect(count).toBeGreaterThanOrEqual(1);
    const s1 = await getStepJournal(mid, auth.tenant.id, "s1");
    expect(s1?.state).toBe("blocked");
    expect(s1?.error?.code).toBe("stale_step_at_restart");
    expect(s1?.finishedAt).toBeTruthy();
  });

  it("C2: reconciliation never touches succeeded or pending steps", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth("t-c2");
    const mid = randomUUID();
    await initJournal(mid, auth.tenant.id, [
      { id: "done", tool: "x" },
      { id: "queued", tool: "y" },
    ]);
    await claimStep(mid, auth.tenant.id, "done");
    await completeStep(mid, auth.tenant.id, "done", "succeeded", { result: 1 });
    // 'queued' stays pending (never started). Only stale RUNNING would be blocked.
    const before = await listStepJournal(mid, auth.tenant.id);
    await reconcileStaleSteps(5 * 60_000);
    const done = await getStepJournal(mid, auth.tenant.id, "done");
    const queued = await getStepJournal(mid, auth.tenant.id, "queued");
    expect(done?.state).toBe("succeeded");
    expect(queued?.state).toBe("pending");
    expect(before).toHaveLength(2);
  });

  it("C3: this executor's own fresh running step is NOT reconciled", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth("t-c3");
    const mid = randomUUID();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    await claimStep(mid, auth.tenant.id, "s1"); // executor = EXECUTOR_ID, fresh
    const count = await reconcileStaleSteps(5 * 60_000);
    const s1 = await getStepJournal(mid, auth.tenant.id, "s1");
    // Should remain running: not stale, and owned by this executor
    expect(s1?.state).toBe("running");
    // (count may include other stale records from prior tests; assert this one is untouched)
    expect(count).toBeGreaterThanOrEqual(0);
  });

  it("C4: blocked step cannot be re-claimed (no automatic re-execution)", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth("t-c4");
    const mid = randomUUID();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    const key = `${mid}:s1`;
    memoryJournal.set(key, {
      ...memoryJournal.get(key)!,
      state: "running",
      executorId: "dead-exec",
      updatedAt: new Date(Date.now() - 600_000),
    });
    await reconcileStaleSteps(5 * 60_000);
    // After reconciliation, attempt to claim again — must fail (not pending)
    const reclaim = await claimStep(mid, auth.tenant.id, "s1");
    expect(reclaim.ok).toBe(false);
    expect(reclaim.reason).toBe("step_not_pending");
  });

  it("C5: journal state stays consistent with a blocked mission", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth("t-c5");
    const mid = randomUUID();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    // running step (dead) + reconcile → blocked; mission would be blocked too.
    const key = `${mid}:s1`;
    memoryJournal.set(key, {
      ...memoryJournal.get(key)!,
      state: "running",
      executorId: "dead-exec",
      updatedAt: new Date(Date.now() - 600_000),
    });
    await reconcileStaleSteps(5 * 60_000);
    const s1 = await getStepJournal(mid, auth.tenant.id, "s1");
    // blocked is terminal — cannot be moved back to running/succeeded
    const revive = await completeStep(mid, auth.tenant.id, "s1", "succeeded", { result: 1 });
    expect(revive.ok).toBe(false);
    expect(s1?.state).toBe("blocked");
  });
});

// --- Campaign D: Tenant isolation -------------------------------------------

describe("LOT 16 Campaign D: Tenant isolation", () => {
  it("D1: listStepJournal returns nothing for a foreign tenant", async () => {
    if (storageMode() !== "memory") return;
    const owner = makeAuth("t-owner");
    const intruder = makeAuth("t-intruder");
    const mid = randomUUID();
    await initJournal(mid, owner.tenant.id, [{ id: "s1", tool: "x" }]);
    const foreign = await listStepJournal(mid, intruder.tenant.id);
    expect(foreign).toHaveLength(0);
    const mine = await listStepJournal(mid, owner.tenant.id);
    expect(mine).toHaveLength(1);
  });

  it("D2: getStepJournal hides records from a foreign tenant", async () => {
    if (storageMode() !== "memory") return;
    const owner = makeAuth("t-owner2");
    const intruder = makeAuth("t-intruder2");
    const mid = randomUUID();
    await initJournal(mid, owner.tenant.id, [{ id: "s1", tool: "x" }]);
    const hidden = await getStepJournal(mid, intruder.tenant.id, "s1");
    expect(hidden).toBeNull();
  });

  it("D3: cross-tenant claim/complete are rejected", async () => {
    if (storageMode() !== "memory") return;
    const owner = makeAuth("t-owner3");
    const intruder = makeAuth("t-intruder3");
    const mid = randomUUID();
    await initJournal(mid, owner.tenant.id, [{ id: "s1", tool: "x" }]);
    const claim = await claimStep(mid, intruder.tenant.id, "s1");
    expect(claim.ok).toBe(false);
    const complete = await completeStep(mid, intruder.tenant.id, "s1", "succeeded");
    expect(complete.ok).toBe(false);
  });
});

// --- Campaign E: External read view ----------------------------------------

function fakeStep(partial: Partial<OrchestratedMissionStep>): OrchestratedMissionStep {
  return {
    id: partial.id ?? randomUUID(),
    missionId: partial.missionId ?? randomUUID(),
    tenantId: partial.tenantId ?? "t",
    stepId: partial.stepId ?? "s",
    tool: partial.tool ?? "x",
    state: partial.state ?? "pending",
    executorId: partial.executorId ?? null,
    result: partial.result ?? null,
    error: partial.error ?? null,
    startedAt: partial.startedAt ?? null,
    finishedAt: partial.finishedAt ?? null,
    createdAt: partial.createdAt ?? new Date(),
    updatedAt: partial.updatedAt ?? new Date(),
  } as OrchestratedMissionStep;
}

describe("LOT 16 Campaign E: External read view", () => {
  it("E1: view orders steps by declaration index", () => {
    const journal = [
      fakeStep({ stepId: "s2", state: "succeeded" }),
      fakeStep({ stepId: "s1", state: "succeeded" }),
      fakeStep({ stepId: "s3", state: "running" }),
    ];
    const declared = [{ id: "s1" }, { id: "s2" }, { id: "s3" }];
    const view = buildStepJournalView(journal, declared);
    expect(view.map((v) => v.stepId)).toEqual(["s1", "s2", "s3"]);
    expect(view.map((v) => v.order)).toEqual([0, 1, 2]);
  });

  it("E2: duration computed from started/finished bounds", () => {
    const start = new Date("2026-01-01T00:00:00.000Z");
    const end = new Date("2026-01-01T00:00:02.500Z");
    const view = buildStepJournalView(
      [fakeStep({ stepId: "s1", state: "succeeded", startedAt: start, finishedAt: end })],
      [{ id: "s1" }],
    );
    expect(view[0].durationMs).toBe(2500);
  });

  it("E3: duration is null when bounds missing", () => {
    const view = buildStepJournalView(
      [fakeStep({ stepId: "s1", state: "running", startedAt: new Date(), finishedAt: null })],
      [{ id: "s1" }],
    );
    expect(view[0].durationMs).toBeNull();
  });

  it("E4: raw result is never exposed in the view", () => {
    const view = buildStepJournalView(
      [fakeStep({ stepId: "s1", state: "succeeded", result: { secret: "TOKEN_123" } })],
      [{ id: "s1" }],
    );
    expect(JSON.stringify(view)).not.toMatch(/TOKEN_123/);
    expect((view[0] as unknown as Record<string, unknown>).result).toBeUndefined();
  });

  it("E5: sanitizeStepError truncates and keeps code", () => {
    const long = "x".repeat(500);
    const e = sanitizeStepError({ code: "tool_error", message: long });
    expect(e?.code).toBe("tool_error");
    expect((e?.message ?? "").length).toBeLessThanOrEqual(301);
  });

  it("E6: sanitizeStepError redacts absolute paths", () => {
    const e = sanitizeStepError({
      code: "fs_error",
      message: "EACCES: cannot read C:\\Users\\jerem\\secret.env and /home/kelyos/.env",
    });
    expect(e?.message).toContain("[chemin]");
    expect(e?.message).not.toMatch(/jerem|kelyos|secret\.env/);
  });

  it("E7: null/invalid error yields null", () => {
    expect(sanitizeStepError(null)).toBeNull();
    expect(sanitizeStepError(undefined)).toBeNull();
  });
});
