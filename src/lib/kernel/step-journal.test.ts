/**
 * LOT 15 — Step-level execution journal tests.
 *
 * Campaign A: Journal lifecycle (pending → running → terminal)
 * Campaign B: Atomicity & concurrent claims
 * Campaign C: Integration with orchestrator (onStepStart/onStepComplete)
 * Campaign D: Tenant isolation
 * Campaign E: Conservative recovery (stale steps → blocked)
 * Campaign F: Mission-step consistency
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import type { AuthContext } from "./types";
import type { MissionDef } from "./orchestrator";
import {
  initJournal,
  claimStep,
  completeStep,
  getStepJournal,
  listStepJournal,
  memoryJournal,
  TERMINAL_STEP_STATES,
} from "./step-journal";
import { storageMode } from "./orchestrated-store";
import { makeTempRoot, removeTempRoot } from "./test-root";

// T006 — racine d'atelier temporaire, jamais le dépôt (cf. ./test-root).
const TMP_ROOT = makeTempRoot();
afterAll(() => removeTempRoot(TMP_ROOT));

// --- Fixtures ---------------------------------------------------------------

function makeAuth(): AuthContext {
  return {
    principal: { id: randomUUID(), label: "test", kind: "human", scopes: ["mission:write", "tool:execute"] },
    tenant: { id: randomUUID(), slug: "test-tenant", name: "Test", isDemo: true },
    session: { id: randomUUID(), createdAt: new Date().toISOString(), expiresAt: null, revokedAt: null },
  } as unknown as AuthContext;
}

const auth = makeAuth();
const missionId = () => randomUUID();
const otherAuth = makeAuth();

// Clean memory journal between tests
beforeEach(() => {
  memoryJournal.clear();
});

// --- Campaign A: Journal lifecycle ----------------------------------------

describe("LOT 15 Campaign A: Journal lifecycle", () => {
  it("A1: initJournal creates 'pending' records for each step", async () => {
    if (storageMode() !== "memory") return;
    const mid = missionId();
    await initJournal(mid, auth.tenant.id, [
      { id: "step-1", tool: "system.info" },
      { id: "step-2", tool: "project.analyze" },
    ]);
    const s1 = await getStepJournal(mid, auth.tenant.id, "step-1");
    const s2 = await getStepJournal(mid, auth.tenant.id, "step-2");
    expect(s1?.state).toBe("pending");
    expect(s2?.state).toBe("pending");
    expect(s1?.tool).toBe("system.info");
    expect(s2?.tool).toBe("project.analyze");
  });

  it("A2: claimStep transitions pending → running", async () => {
    if (storageMode() !== "memory") return;
    const mid = missionId();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "system.info" }]);
    const claimed = await claimStep(mid, auth.tenant.id, "s1");
    expect(claimed.ok).toBe(true);
    const s = await getStepJournal(mid, auth.tenant.id, "s1");
    expect(s?.state).toBe("running");
    expect(s?.startedAt).toBeTruthy();
  });

  it("A3: completeStep transitions running → succeeded with result", async () => {
    if (storageMode() !== "memory") return;
    const mid = missionId();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "system.info" }]);
    await claimStep(mid, auth.tenant.id, "s1");
    const done = await completeStep(mid, auth.tenant.id, "s1", "succeeded", {
      result: { platform: "win32" },
    });
    expect(done.ok).toBe(true);
    const s = await getStepJournal(mid, auth.tenant.id, "s1");
    expect(s?.state).toBe("succeeded");
    expect(s?.result).toEqual({ platform: "win32" });
    expect(s?.finishedAt).toBeTruthy();
  });

  it("A4: completeStep transitions running → failed with error", async () => {
    if (storageMode() !== "memory") return;
    const mid = missionId();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    await claimStep(mid, auth.tenant.id, "s1");
    const done = await completeStep(mid, auth.tenant.id, "s1", "failed", {
      error: { code: "tool_error", message: "Outil inconnu" },
    });
    expect(done.ok).toBe(true);
    const s = await getStepJournal(mid, auth.tenant.id, "s1");
    expect(s?.state).toBe("failed");
    expect(s?.error?.code).toBe("tool_error");
  });

  it("A5: Cannot claim a step already in running state", async () => {
    if (storageMode() !== "memory") return;
    const mid = missionId();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    await claimStep(mid, auth.tenant.id, "s1");
    const second = await claimStep(mid, auth.tenant.id, "s1");
    expect(second.ok).toBe(false);
    expect(second.reason).toBe("step_not_pending");
  });

  it("A6: Cannot complete a step not in running state", async () => {
    if (storageMode() !== "memory") return;
    const mid = missionId();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    const done = await completeStep(mid, auth.tenant.id, "s1", "succeeded");
    expect(done.ok).toBe(false);
  });
});

// --- Campaign B: Atomicity & terminal immutability -------------------------

describe("LOT 15 Campaign B: Terminal immutability", () => {
  it("B1: Cannot overwrite succeeded → failed", async () => {
    if (storageMode() !== "memory") return;
    const mid = missionId();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    await claimStep(mid, auth.tenant.id, "s1");
    await completeStep(mid, auth.tenant.id, "s1", "succeeded", { result: "ok" });
    // Late write attempt
    const late = await completeStep(mid, auth.tenant.id, "s1", "failed", {
      error: { code: "stale", message: "from old executor" },
    });
    expect(late.ok).toBe(false);
    expect(late.reason).toContain("already_terminal");
  });

  it("B2: Cannot overwrite blocked → succeeded", async () => {
    if (storageMode() !== "memory") return;
    const mid = missionId();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    await claimStep(mid, auth.tenant.id, "s1");
    await completeStep(mid, auth.tenant.id, "s1", "blocked");
    const attempt = await completeStep(mid, auth.tenant.id, "s1", "succeeded", { result: "x" });
    expect(attempt.ok).toBe(false);
  });

  it("B3: A result is NEVER marked succeeded before it is persisted", async () => {
    // The completeStep function atomically sets state='succeeded' AND result in one operation.
    // If result is undefined/null, state is still set. This test verifies the contract:
    // the result field is present on the record when state is 'succeeded'.
    if (storageMode() !== "memory") return;
    const mid = missionId();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    await claimStep(mid, auth.tenant.id, "s1");
    const output = { data: "real" };
    await completeStep(mid, auth.tenant.id, "s1", "succeeded", { result: output });
    const s = await getStepJournal(mid, auth.tenant.id, "s1");
    expect(s?.state).toBe("succeeded");
    expect(s?.result).toEqual(output);
  });

  it("B4: Duplicate initJournal is idempotent", async () => {
    if (storageMode() !== "memory") return;
    const mid = missionId();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]); // second call
    const s = await getStepJournal(mid, auth.tenant.id, "s1");
    expect(s?.state).toBe("pending"); // not affected
  });
});

// --- Campaign C: Orchestrator integration ----------------------------------

describe("LOT 15 Campaign C: Orchestrator journal hooks", () => {
  it("C1: onStepStart and onStepComplete are called by orchestrateMission", async () => {
    if (storageMode() !== "memory") return;
    const { orchestrateMission } = await import("./orchestrator");
    const { buildDefaultRegistry } = await import("./tools");

    const mid = missionId();
    const def: MissionDef = {
      id: "hook-test",
      goal: "test hooks",
      steps: [{ id: "s1", tool: "system.info", args: {}, dependsOn: [] }],
    };

    await initJournal(mid, auth.tenant.id, def.steps.map((s) => ({ id: s.id, tool: s.tool })));

    const started: string[] = [];
    const completed: Array<{ stepId: string; state: string }> = [];

    await orchestrateMission(def, {
      registry: buildDefaultRegistry(),
      auth,
      root: TMP_ROOT,
      signal: new AbortController().signal,
      onStepStart: async (stepId) => {
        started.push(stepId);
        await claimStep(mid, auth.tenant.id, stepId);
      },
      onStepComplete: async (result) => {
        completed.push({ stepId: result.stepId, state: result.state });
        const journalState = result.state === "SUCCEEDED" ? "succeeded" : "blocked";
        await completeStep(mid, auth.tenant.id, result.stepId, journalState as "succeeded" | "blocked", {
          result: result.output,
        });
      },
    });

    expect(started).toEqual(["s1"]);
    expect(completed[0]?.state).toBe("SUCCEEDED");
    // Verify journal was actually persisted
    const s = await getStepJournal(mid, auth.tenant.id, "s1");
    expect(s?.state).toBe("succeeded");
  });

  it("C2: Dependent step is blocked if prior step fails", async () => {
    if (storageMode() !== "memory") return;
    const { orchestrateMission } = await import("./orchestrator");
    const { buildDefaultRegistry } = await import("./tools");

    const mid = missionId();
    const def: MissionDef = {
      id: "dep-test",
      goal: "test dependency blocking",
      steps: [
        { id: "s1", tool: "nonexistent.tool", args: {}, dependsOn: [] },
        { id: "s2", tool: "system.info", args: {}, dependsOn: ["s1"] },
      ],
    };

    await initJournal(mid, auth.tenant.id, def.steps.map((s) => ({ id: s.id, tool: s.tool })));

    await orchestrateMission(def, {
      registry: buildDefaultRegistry(),
      auth,
      root: TMP_ROOT,
      signal: new AbortController().signal,
      onStepStart: async (sid) => { await claimStep(mid, auth.tenant.id, sid); },
      onStepComplete: async (result) => {
        const js = result.state === "SUCCEEDED" ? "succeeded" as const : "blocked" as const;
        await completeStep(mid, auth.tenant.id, result.stepId, js, {
          result: result.output,
          error: result.error,
        });
      },
    });

    const s1 = await getStepJournal(mid, auth.tenant.id, "s1");
    const s2 = await getStepJournal(mid, auth.tenant.id, "s2");
    expect(s1?.state).toBe("blocked"); // FAILED mapped to blocked (conservative)
    expect(s2?.state).toBe("blocked"); // dependency failed → blocked
  });
});

// --- Campaign D: Tenant isolation ------------------------------------------

describe("LOT 15 Campaign D: Tenant isolation", () => {
  it("D1: Cannot claim step of another tenant", async () => {
    if (storageMode() !== "memory") return;
    const mid = missionId();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    const result = await claimStep(mid, otherAuth.tenant.id, "s1");
    expect(result.ok).toBe(false);
  });

  it("D2: Cannot complete step of another tenant", async () => {
    if (storageMode() !== "memory") return;
    const mid = missionId();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    await claimStep(mid, auth.tenant.id, "s1");
    const result = await completeStep(mid, otherAuth.tenant.id, "s1", "succeeded");
    expect(result.ok).toBe(false);
  });

  it("D3: Cannot read step journal of another tenant", async () => {
    if (storageMode() !== "memory") return;
    const mid = missionId();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    const s = await getStepJournal(mid, otherAuth.tenant.id, "s1");
    expect(s).toBeNull();
  });

  it("D4: listStepJournal only returns own tenant records", async () => {
    if (storageMode() !== "memory") return;
    const mid = missionId();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }, { id: "s2", tool: "y" }]);
    const all = await listStepJournal(mid, auth.tenant.id);
    expect(all).toHaveLength(2);
    const none = await listStepJournal(mid, otherAuth.tenant.id);
    expect(none).toHaveLength(0);
  });
});

// --- Campaign E: Conservative recovery --------------------------------------

describe("LOT 15 Campaign E: Recovery semantics", () => {
  it("E1: Stale running step is marked blocked (crash simulation)", async () => {
    if (storageMode() !== "memory") return;
    const mid = missionId();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    await claimStep(mid, auth.tenant.id, "s1");
    // Simulate: process crashed. Reconciliation marks stale running → blocked.
    // We use completeStep with 'blocked' (what reconcileStaleSteps does).
    await completeStep(mid, auth.tenant.id, "s1", "blocked", {
      error: { code: "stale_step_at_restart", message: "Étape interrompue." },
    });
    const s = await getStepJournal(mid, auth.tenant.id, "s1");
    expect(s?.state).toBe("blocked");
  });

  it("E2: Blocked step is NOT auto-retried (cannot transition back to running)", async () => {
    if (storageMode() !== "memory") return;
    const mid = missionId();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    await claimStep(mid, auth.tenant.id, "s1");
    await completeStep(mid, auth.tenant.id, "s1", "blocked");
    // Try to re-claim → should fail (terminal state)
    const retry = await claimStep(mid, auth.tenant.id, "s1");
    expect(retry.ok).toBe(false);
  });

  it("E3: Completed step with side effect is never re-executed", async () => {
    if (storageMode() !== "memory") return;
    const mid = missionId();
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    await claimStep(mid, auth.tenant.id, "s1");
    await completeStep(mid, auth.tenant.id, "s1", "succeeded", { result: { wrote: "file.txt" } });
    // Attempt to claim again → fails
    const claim = await claimStep(mid, auth.tenant.id, "s1");
    expect(claim.ok).toBe(false);
    // Result is still preserved
    const s = await getStepJournal(mid, auth.tenant.id, "s1");
    expect(s?.state).toBe("succeeded");
    expect(s?.result).toEqual({ wrote: "file.txt" });
  });
});

// --- Campaign F: Mission-step consistency -----------------------------------

describe("LOT 15 Campaign F: Consistency", () => {
  it("F1: A mission cannot be 'succeeded' if a step is not 'succeeded'", async () => {
    // This is enforced by the orchestrator's reportToState logic:
    // SUCCEEDED overall only when ALL steps are SUCCEEDED.
    // Here we verify the journal reflects partial state correctly.
    if (storageMode() !== "memory") return;
    const mid = missionId();
    await initJournal(mid, auth.tenant.id, [
      { id: "s1", tool: "x" },
      { id: "s2", tool: "y" },
    ]);
    await claimStep(mid, auth.tenant.id, "s1");
    await completeStep(mid, auth.tenant.id, "s1", "succeeded", { result: "ok" });
    // s2 remains pending — mission should not report all-success
    const all = await listStepJournal(mid, auth.tenant.id);
    const allSucceeded = all.every((r) => r.state === "succeeded");
    expect(allSucceeded).toBe(false);
  });

  it("F2: Cancellation produces consistent step states", async () => {
    if (storageMode() !== "memory") return;
    const mid = missionId();
    await initJournal(mid, auth.tenant.id, [
      { id: "s1", tool: "x" },
      { id: "s2", tool: "y" },
    ]);
    await claimStep(mid, auth.tenant.id, "s1");
    await completeStep(mid, auth.tenant.id, "s1", "succeeded");
    // s2 cancelled (skipped due to cancel)
    await completeStep(mid, auth.tenant.id, "s2", "cancelled", {
      error: { code: "canceled", message: "Mission annulée" },
    });
    const s1 = await getStepJournal(mid, auth.tenant.id, "s1");
    const s2 = await getStepJournal(mid, auth.tenant.id, "s2");
    expect(s1?.state).toBe("succeeded"); // completed before cancel
    expect(s2?.state).toBe("cancelled"); // not executed due to cancel
  });

  it("F3: Serialization of result is preserved (no data loss)", async () => {
    if (storageMode() !== "memory") return;
    const mid = missionId();
    const complexResult = {
      tool: "project.analyze",
      fileCount: 42,
      byExtension: { ".ts": 30, ".json": 12 },
      markers: { packageJson: true, srcDir: true },
    };
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "project.analyze" }]);
    await claimStep(mid, auth.tenant.id, "s1");
    await completeStep(mid, auth.tenant.id, "s1", "succeeded", { result: complexResult });
    const s = await getStepJournal(mid, auth.tenant.id, "s1");
    expect(s?.result).toEqual(complexResult);
  });
});
