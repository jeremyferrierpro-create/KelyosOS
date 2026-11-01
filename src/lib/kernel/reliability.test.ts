/* ---------------------------------------------------------------------------
 * KELYOS LOT 13 — Failure scenario tests + governance verification.
 *
 * Campaign A: Reconciliation atomicity & immutability
 * Campaign B: Executor isolation
 * Campaign C: Tool governance (test.sleep gate)
 * Campaign D: Recovery policy (pending resume, cancel_requested handling)
 *
 * NOTE: These tests use the in-memory store (no DB connection). They test
 *       CONTRACT correctness, not real crash behavior.
 * --------------------------------------------------------------------------- */
import { describe, it, expect, beforeEach, vi, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import type { AuthContext } from "./types";
import type { MissionDef } from "./orchestrator";
import {
  createOrchestratedMission,
  updateMissionState,
  getOrchestratedMission,
  storageMode,
  EXECUTOR_ID,
} from "./orchestrated-store";
import { buildDefaultRegistry } from "./tools";
import { makeTempRoot, removeTempRoot } from "./test-root";

// T006 — racine d'atelier temporaire, jamais le dépôt (cf. ./test-root).
const TMP_ROOT = makeTempRoot();
afterAll(() => removeTempRoot(TMP_ROOT));

// --- Fixtures ---------------------------------------------------------------

function makeAuth(scopes: string[] = ["mission:write", "tool:execute"]): AuthContext {
  const now = new Date().toISOString();
  return {
    principal: { id: randomUUID(), label: "test", kind: "human", scopes },
    tenant: { id: randomUUID(), slug: "test-tenant", name: "Test", isDemo: true },
    session: { id: randomUUID(), createdAt: now, expiresAt: null, revokedAt: null },
  } as unknown as AuthContext;
}

function minimalDef(goal = "test"): MissionDef {
  return {
    id: "def-" + randomUUID().slice(0, 8),
    goal,
    steps: [{ id: "s1", tool: "system.info", args: {}, dependsOn: [] }],
  } as MissionDef;
}

// --- Campaign A: Reconciliation atomicity & immutability ------------------

describe("LOT 13 Campaign A: Reconciliation atomicity", () => {
  let auth: AuthContext;

  beforeEach(() => {
    if (storageMode() !== "memory") return;
    auth = makeAuth();
  });

  it("A1: Cannot transition from terminal state (succeeded) to blocked", async () => {
    if (storageMode() !== "memory") return;
    const mission = await createOrchestratedMission(auth, "c1", minimalDef());
    if (!mission) return;
    // Move to running → succeeded
    await updateMissionState(mission.id, auth.tenant.id, "running");
    await updateMissionState(mission.id, auth.tenant.id, "succeeded");
    // Reconciliation attempt: should FAIL (terminal state immutable)
    const result = await updateMissionState(mission.id, auth.tenant.id, "blocked");
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("already_terminal");
  });

  it("A2: Cannot transition from terminal state (cancelled) to blocked", async () => {
    if (storageMode() !== "memory") return;
    const mission = await createOrchestratedMission(auth, "c2", minimalDef());
    if (!mission) return;
    await updateMissionState(mission.id, auth.tenant.id, "running");
    await updateMissionState(mission.id, auth.tenant.id, "cancelled");
    const result = await updateMissionState(mission.id, auth.tenant.id, "blocked");
    expect(result.ok).toBe(false);
  });

  it("A3: Cannot transition from terminal state (failed) to blocked", async () => {
    if (storageMode() !== "memory") return;
    const mission = await createOrchestratedMission(auth, "c3", minimalDef());
    if (!mission) return;
    await updateMissionState(mission.id, auth.tenant.id, "running");
    await updateMissionState(mission.id, auth.tenant.id, "failed");
    const result = await updateMissionState(mission.id, auth.tenant.id, "blocked");
    expect(result.ok).toBe(false);
  });

  it("A4: Reconciliation CAN transition running → blocked", async () => {
    if (storageMode() !== "memory") return;
    const mission = await createOrchestratedMission(auth, "c4", minimalDef());
    if (!mission) return;
    await updateMissionState(mission.id, auth.tenant.id, "running");
    // blocked from running is valid (reconciliation)
    const result = await updateMissionState(mission.id, auth.tenant.id, "blocked");
    expect(result.ok).toBe(true);
  });

  it("A5: Reconciliation CAN transition cancel_requested → blocked", async () => {
    if (storageMode() !== "memory") return;
    const mission = await createOrchestratedMission(auth, "c5", minimalDef());
    if (!mission) return;
    await updateMissionState(mission.id, auth.tenant.id, "running");
    await updateMissionState(mission.id, auth.tenant.id, "cancel_requested");
    const result = await updateMissionState(mission.id, auth.tenant.id, "blocked");
    expect(result.ok).toBe(true);
  });

  it("A6: Reconciliation is idempotent — blocked → blocked is not a valid transition", async () => {
    if (storageMode() !== "memory") return;
    const mission = await createOrchestratedMission(auth, "c6", minimalDef());
    if (!mission) return;
    await updateMissionState(mission.id, auth.tenant.id, "running");
    await updateMissionState(mission.id, auth.tenant.id, "blocked");
    // Second reconciliation attempt on already-blocked mission
    const result = await updateMissionState(mission.id, auth.tenant.id, "blocked");
    expect(result.ok).toBe(false); // blocked is terminal, no self-transition
  });

  it("A7: Late-write after blocked: executor cannot overwrite to succeeded", async () => {
    if (storageMode() !== "memory") return;
    const mission = await createOrchestratedMission(auth, "c7", minimalDef());
    if (!mission) return;
    await updateMissionState(mission.id, auth.tenant.id, "running");
    // Reconcile to blocked
    await updateMissionState(mission.id, auth.tenant.id, "blocked");
    // Late write from executor trying to report success
    const result = await updateMissionState(mission.id, auth.tenant.id, "succeeded");
    expect(result.ok).toBe(false);
  });
});

// --- Campaign B: Executor isolation --------------------------------------

describe("LOT 13 Campaign B: Executor ID", () => {
  it("B1: EXECUTOR_ID is defined and non-empty", () => {
    expect(EXECUTOR_ID).toBeDefined();
    expect(EXECUTOR_ID.length).toBeGreaterThan(5);
    expect(EXECUTOR_ID).toMatch(/^proc-\d+-/);
  });

  it("B2: updateMissionState stores executorId in patch", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth();
    const mission = await createOrchestratedMission(auth, "c-b2", minimalDef());
    if (!mission) return;
    const result = await updateMissionState(mission.id, auth.tenant.id, "running", { executorId: "executor-xyz" });
    expect(result.ok).toBe(true);
    const updated = await getOrchestratedMission(mission.id, auth.tenant.id);
    expect(updated?.executorId).toBe("executor-xyz");
  });

  it("B3: ExecutorId does not affect state validation (same atomic guard applies)", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth();
    const mission = await createOrchestratedMission(auth, "c-b3", minimalDef());
    if (!mission) return;
    // Cannot skip directly to succeeded even with executorId
    const result = await updateMissionState(mission.id, auth.tenant.id, "succeeded", { executorId: "e1" });
    expect(result.ok).toBe(false);
  });
});

// --- Campaign C: Tool governance ------------------------------------------

describe("LOT 13 Campaign C: Tool governance (test.sleep)", () => {
  it("C1: In development (NODE_ENV !== production), test.sleep IS registered", () => {
    vi.stubEnv("NODE_ENV", "test");
    const registry = buildDefaultRegistry();
    expect(registry.has("test.sleep")).toBe(true);
    vi.unstubAllEnvs();
  });

  it("C2: In production (NODE_ENV === production), test.sleep is NOT registered", () => {
    vi.stubEnv("NODE_ENV", "production");
    const registry = buildDefaultRegistry();
    expect(registry.has("test.sleep")).toBe(false);
    vi.unstubAllEnvs();
  });

  it("C3: project.analyze and system.info are always available", () => {
    vi.stubEnv("NODE_ENV", "production");
    const registry = buildDefaultRegistry();
    expect(registry.has("project.analyze")).toBe(true);
    expect(registry.has("system.info")).toBe(true);
    vi.unstubAllEnvs();
  });

  it("C4: Orchestrator rejects test.sleep if not in registry (simulates production)", async () => {
    // Build a registry WITHOUT test.sleep
    vi.stubEnv("NODE_ENV", "production");
    const registry = buildDefaultRegistry();
    vi.unstubAllEnvs();
    expect(registry.has("test.sleep")).toBe(false);
    // If a mission declares test.sleep, orchestrateMission should report FAILED step
    const { orchestrateMission } = await import("./orchestrator");
    const auth = makeAuth();
    const def: MissionDef = {
      id: "c4-test",
      goal: "attempt test.sleep in prod",
      steps: [{ id: "s1", tool: "test.sleep", args: { durationMs: 100 }, dependsOn: [] }],
    } as MissionDef;
    const report = await orchestrateMission(def, {
      registry,
      auth,
      signal: new AbortController().signal,
      root: TMP_ROOT
    });
    // Step should fail because tool not found
    expect(report.overallState).toBe("FAILED");
    expect(report.steps[0].state).toBe("FAILED");
  });
});

// --- Campaign D: Recovery policy ------------------------------------------

describe("LOT 13 Campaign D: Recovery policy", () => {
  let auth: AuthContext;

  beforeEach(() => {
    auth = makeAuth();
  });

  it("D1: Pending mission can be claimed (pending → running allowed)", async () => {
    if (storageMode() !== "memory") return;
    const mission = await createOrchestratedMission(auth, "d1", minimalDef());
    if (!mission) return;
    const result = await updateMissionState(mission.id, auth.tenant.id, "running", { executorId: "new-exec" });
    expect(result.ok).toBe(true);
  });

  it("D2: Running mission cannot be re-claimed by another executor", async () => {
    if (storageMode() !== "memory") return;
    const mission = await createOrchestratedMission(auth, "d2", minimalDef());
    if (!mission) return;
    await updateMissionState(mission.id, auth.tenant.id, "running", { executorId: "exec-1" });
    // Second claim attempt: running → running is NOT a valid transition
    const result = await updateMissionState(mission.id, auth.tenant.id, "running", { executorId: "exec-2" });
    expect(result.ok).toBe(false);
  });

  it("D3: cancel_requested mission can be finalized to cancelled", async () => {
    if (storageMode() !== "memory") return;
    const mission = await createOrchestratedMission(auth, "d3", minimalDef());
    if (!mission) return;
    await updateMissionState(mission.id, auth.tenant.id, "running");
    await updateMissionState(mission.id, auth.tenant.id, "cancel_requested");
    const result = await updateMissionState(mission.id, auth.tenant.id, "cancelled");
    expect(result.ok).toBe(true);
  });

  it("D4: cancel_requested cannot be resumed to running (no blind retry)", async () => {
    if (storageMode() !== "memory") return;
    const mission = await createOrchestratedMission(auth, "d4", minimalDef());
    if (!mission) return;
    await updateMissionState(mission.id, auth.tenant.id, "running");
    await updateMissionState(mission.id, auth.tenant.id, "cancel_requested");
    // Cannot go from cancel_requested → running (no blind retry)
    const result = await updateMissionState(mission.id, auth.tenant.id, "running");
    expect(result.ok).toBe(false);
  });

  it("D5: Blocked mission cannot be resumed to running (requires explicit intervention)", async () => {
    if (storageMode() !== "memory") return;
    const mission = await createOrchestratedMission(auth, "d5", minimalDef());
    if (!mission) return;
    await updateMissionState(mission.id, auth.tenant.id, "running");
    await updateMissionState(mission.id, auth.tenant.id, "blocked");
    // blocked → running is not valid
    const result = await updateMissionState(mission.id, auth.tenant.id, "running");
    expect(result.ok).toBe(false);
  });

  it("D6: Tenant isolation maintained in reconciliation (different tenant rejected)", async () => {
    if (storageMode() !== "memory") return;
    const mission = await createOrchestratedMission(auth, "d6", minimalDef());
    if (!mission) return;
    await updateMissionState(mission.id, auth.tenant.id, "running");
    // Try to reconcile with a DIFFERENT tenant
    const otherAuth = makeAuth();
    const result = await updateMissionState(mission.id, otherAuth.tenant.id, "blocked");
    expect(result.ok).toBe(false);
  });
});
