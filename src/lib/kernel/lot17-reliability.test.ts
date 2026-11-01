/* ---------------------------------------------------------------------------
 * KELYOS LOT 17 — Fiabilité opérationnelle du moteur de missions.
 *
 * US1 (cohérence des états) : écrasements tardifs impossibles, état `uncertain`,
 * détection/réconciliation des incohérences mission↔journal, compteur de writes
 * tardifs, garde `incomplete_report`.
 *
 * Ces tests s'exécutent en MODE MÉMOIRE (aucune DATABASE_URL dans vitest) : ce
 * sont des tests SIMULÉS (non exécutés sur une base réelle). La chaîne réelle est
 * couverte par e2e/lot17-cancel-timeout.spec.ts et les scripts race/crash.
 * ------------------------------------------------------------------------- */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AuthContext } from "./types";
import { orchestrateMission } from "./orchestrator";
import type { MissionDef, MissionReport } from "./orchestrator";
import { buildDefaultRegistry, type ToolDefinition, type ToolRegistry } from "./tools";
import {
  initJournal,
  claimStep,
  completeStep,
  getStepJournal,
  blockPendingSteps,
  memoryJournal,
  detectMissionJournalInconsistencies,
} from "./step-journal";
import {
  createOrchestratedMission,
  updateMissionState,
  getOrchestratedMission,
  reconcileIncoherentMissions,
  getLateWritesRejected,
  _resetLateWritesRejected,
  storageMode,
} from "./orchestrated-store";
import { withTimeoutTracked } from "./asyncutil";
import { KernelError } from "./errors";
import { verdictToJournalState } from "./state-machine";
import { makeTempRoot, removeTempRoot } from "./test-root";

// T006 — racine d'atelier temporaire, jamais le dépôt (cf. ./test-root).
const TMP_ROOT = makeTempRoot();
afterAll(() => removeTempRoot(TMP_ROOT));

function makeAuth(tenantId = `t-${randomUUID().slice(0, 8)}`): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: tenantId, slug: tenantId, name: "LOT17", isDemo: true, createdAt: now },
    principal: { id: "p1", tenantId, label: "op", kind: "human", scopes: ["mission:write", "tool:execute", "mission:read"] },
    session: { id: "s1", principalId: "p1", tenantId, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function defWith(goal: string, stepIds: string[]): MissionDef {
  return {
    id: `m-${randomUUID().slice(0, 8)}`,
    goal,
    steps: stepIds.map((id) => ({ id, tool: "system.info", args: {}, dependsOn: [] as string[] })),
  };
}

function reportCovering(stepIds: string[]): MissionReport {
  return {
    missionId: "x",
    goal: "g",
    overallState: "SUCCEEDED",
    steps: stepIds.map((stepId) => ({ stepId, state: "SUCCEEDED", tool: "t", durationMs: 1 })),
    totalDurationMs: 1,
    generatedAt: "",
    evidence: [],
  } as unknown as MissionReport;
}

beforeEach(() => {
  // Clean the in-memory journal store between tests (per-file module isolation).
  memoryJournal.clear();
  _resetLateWritesRejected();
});

/* ───────────── US1 / T004 : écrasements tardifs impossibles (« late ») ───────────── */

describe("LOT 17 US1 — état `uncertain` et immuabilité (« late »)", () => {
  it("late-1: completeStep tardif sur une étape `uncertain` → already_terminal:uncertain", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth();
    const mid = "late1";
    await initJournal(mid, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    await claimStep(mid, auth.tenant.id, "s1");
    const u = await completeStep(mid, auth.tenant.id, "s1", "uncertain");
    expect(u.ok).toBe(true);
    // Un résultat tardif ne peut PAS revendiquer le succès après une issue incertaine.
    const late = await completeStep(mid, auth.tenant.id, "s1", "succeeded", { result: { fake: true } });
    expect(late.ok).toBe(false);
    expect(late.reason).toBe("already_terminal:uncertain");
    expect((await getStepJournal(mid, auth.tenant.id, "s1"))?.state).toBe("uncertain");
  });

  it("late-2: blockPendingSteps ne touche JAMAIS une étape terminale (garde WHERE pending)", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth();
    const mid = "late2";
    await initJournal(mid, auth.tenant.id, [{ id: "done", tool: "x" }, { id: "open", tool: "x" }]);
    await claimStep(mid, auth.tenant.id, "done");
    await completeStep(mid, auth.tenant.id, "done", "succeeded", { result: { kept: 1 } });
    // Une passe de blocage en cascade cible les deux IDs…
    await blockPendingSteps(mid, auth.tenant.id, ["done", "open"], { code: "dependency_failed", message: "x" });
    // …mais seule l'étape encore pending bascule ; le résultat persisté est PRÉSERVÉ.
    expect((await getStepJournal(mid, auth.tenant.id, "done"))?.state).toBe("succeeded");
    expect((await getStepJournal(mid, auth.tenant.id, "open"))?.state).toBe("blocked");
  });

  it("late-3: updateMissionState tardif sur mission terminale incrémente lateWritesRejected (SM5)", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth();
    const rec = await createOrchestratedMission(auth, randomUUID(), defWith("late3", ["s1"]));
    await updateMissionState(rec.id, auth.tenant.id, "running");
    await updateMissionState(rec.id, auth.tenant.id, "succeeded");
    const before = getLateWritesRejected();
    const late = await updateMissionState(rec.id, auth.tenant.id, "cancelled");
    expect(late.ok).toBe(false);
    expect(late.reason).toContain("already_terminal");
    expect(getLateWritesRejected()).toBe(before + 1);
  });
});

/* ───────────── US1 / T006 : garde `incomplete_report` (SM6, FR-004) ───────────── */

describe("LOT 17 US1 — terminal mission exige un rapport complet", () => {
  it("incomplete_report: terminal refusé si le rapport omet une étape déclarée", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth();
    const rec = await createOrchestratedMission(auth, randomUUID(), defWith("partial-report", ["s1", "s2"]));
    await updateMissionState(rec.id, auth.tenant.id, "running");
    // Rapport qui ne couvre que s1 alors que s1 ET s2 sont déclarées.
    const bad = await updateMissionState(rec.id, auth.tenant.id, "succeeded", {
      report: reportCovering(["s1"]),
      declaredStepIds: ["s1", "s2"],
    });
    expect(bad.ok).toBe(false);
    expect(bad.reason).toBe("incomplete_report");
    // La mission reste non-terminale (running) : aucune terminaison prématurée.
    expect((await getOrchestratedMission(rec.id, auth.tenant.id)).state).toBe("running");
  });

  it("rapport complet accepté (non-régression LOT 7–16)", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth();
    const rec = await createOrchestratedMission(auth, randomUUID(), defWith("full-report", ["s1", "s2"]));
    await updateMissionState(rec.id, auth.tenant.id, "running");
    const ok = await updateMissionState(rec.id, auth.tenant.id, "succeeded", {
      report: reportCovering(["s1", "s2"]),
      declaredStepIds: ["s1", "s2"],
    });
    expect(ok.ok).toBe(true);
  });
});

/* ───────────── US1 / T005 : détection + réconciliation des incohérences (« inconsist ») ───────────── */

describe("LOT 17 US1 — detectMissionJournalInconsistencies (pur)", () => {
  it("inconsist-detect: terminal + étapes ouvertes", () => {
    const found = detectMissionJournalInconsistencies(
      "succeeded",
      [{ stepId: "s1", state: "succeeded" }, { stepId: "s2", state: "running" }],
      ["s1", "s2"],
    );
    expect(found.some((i) => i.code === "terminal_mission_open_steps" && i.stepIds.includes("s2"))).toBe(true);
  });

  it("inconsist-detect: running + toutes étapes terminales", () => {
    const found = detectMissionJournalInconsistencies(
      "running",
      [{ stepId: "s1", state: "succeeded" }, { stepId: "s2", state: "failed" }],
      ["s1", "s2"],
    );
    expect(found.some((i) => i.code === "running_mission_all_steps_terminal")).toBe(true);
  });

  it("inconsist-detect: étape déclarée sans ligne de journal", () => {
    const found = detectMissionJournalInconsistencies("running", [{ stepId: "s1", state: "running" }], ["s1", "s2"]);
    expect(found.some((i) => i.code === "missing_step_records" && i.stepIds.includes("s2"))).toBe(true);
  });

  it("inconsist-detect: cohérent → aucune incohérence", () => {
    const found = detectMissionJournalInconsistencies(
      "succeeded",
      [{ stepId: "s1", state: "succeeded" }],
      ["s1"],
    );
    expect(found).toHaveLength(0);
  });
});

describe("LOT 17 US1 — reconcileIncoherentMissions (mémoire, conservateur)", () => {
  it("inconsist-reconcile: mission terminale avec étape pending → blocked, sans relance (SM4)", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth();
    const rec = await createOrchestratedMission(auth, randomUUID(), defWith("recon-open", ["s1", "s2"]));
    await updateMissionState(rec.id, auth.tenant.id, "running");
    await initJournal(rec.id, auth.tenant.id, [{ id: "s1", tool: "x" }, { id: "s2", tool: "x" }]);
    await claimStep(rec.id, auth.tenant.id, "s1");
    await completeStep(rec.id, auth.tenant.id, "s1", "succeeded", { result: { v: 1 } });
    // Mission passe terminale (sans rapport → garde SM6 non appliquée), s2 reste pending.
    await updateMissionState(rec.id, auth.tenant.id, "succeeded");
    expect((await getStepJournal(rec.id, auth.tenant.id, "s2"))?.state).toBe("pending");

    await reconcileIncoherentMissions();

    // s2 (pending) → blocked ; s1 (succeeded) PRÉSERVÉ ; AUCUN pending→running.
    expect((await getStepJournal(rec.id, auth.tenant.id, "s2"))?.state).toBe("blocked");
    expect((await getStepJournal(rec.id, auth.tenant.id, "s1"))?.state).toBe("succeeded");
  });

  it("inconsist-reconcile: running avec toutes étapes terminales → mission blocked", async () => {
    if (storageMode() !== "memory") return;
    const auth = makeAuth();
    const rec = await createOrchestratedMission(auth, randomUUID(), defWith("recon-stuck", ["s1"]));
    await updateMissionState(rec.id, auth.tenant.id, "running");
    await initJournal(rec.id, auth.tenant.id, [{ id: "s1", tool: "x" }]);
    await claimStep(rec.id, auth.tenant.id, "s1");
    await completeStep(rec.id, auth.tenant.id, "s1", "succeeded", { result: { v: 1 } });
    // Mission encore 'running' alors que l'unique étape terminale est faite.

    await reconcileIncoherentMissions();

    const after = await getOrchestratedMission(rec.id, auth.tenant.id);
    expect(after.state).toBe("blocked");
    expect((after.error as { code?: string } | null)?.code).toBe("journal_mismatch");
  });
});

/* ───────────── US2 / T007 : coopérativité & issues démontrées (« tracked ») ───────────── */

describe("LOT 17 US2 — withTimeoutTracked distingue échec/annulation/incertitude", () => {
  it("tracked-1: succès normal → done", async () => {
    const out = await withTimeoutTracked<number>(() => Promise.resolve(42), { ms: 5000 });
    expect(out).toEqual({ kind: "done", value: 42 });
  });

  it("tracked-2: erreur propre à l'outil (sans abort) → remontée (FAILED)", async () => {
    await expect(withTimeoutTracked(() => Promise.reject(new Error("boom")), { ms: 5000 })).rejects.toThrow("boom");
  });

  it("tracked-3: coopératif + cancel externe → cancelled-confirmed", async () => {
    const ext = new AbortController();
    const coop = (sig: AbortSignal) =>
      new Promise<number>((_res, rej) => sig.addEventListener("abort", () => rej(sig.reason)));
    const p = withTimeoutTracked<number>(coop, { ms: 5000, signal: ext.signal, graceMs: 50 });
    ext.abort();
    const out = await p;
    expect(out.kind).toBe("cancelled-confirmed");
  });

  it("tracked-4: coopératif + timeout → timeout-confirmed", async () => {
    const coop = (sig: AbortSignal) =>
      new Promise<number>((res, rej) => {
        sig.addEventListener("abort", () => rej(sig.reason));
        setTimeout(() => res(1), 5000);
      });
    const out = await withTimeoutTracked<number>(coop, { ms: 20, graceMs: 60 });
    expect(out.kind).toBe("timeout-confirmed");
  });

  it("tracked-5: NON coopératif ignore le cancel, se résout → uncertain (+lateResultJamais succès)", async () => {
    const ext = new AbortController();
    const stubborn = (_sig: AbortSignal) => new Promise<string>((res) => setTimeout(() => res("late"), 20));
    const p = withTimeoutTracked<string>(stubborn, { ms: 5000, signal: ext.signal, graceMs: 100 });
    ext.abort();
    const out = await p;
    expect(out.kind).toBe("uncertain");
    if (out.kind === "uncertain") {
      expect(out.reason).toBe("ignored-abort");
      expect(out.lateResult).toBe("late");
    }
  });

  it("tracked-6: NON coopératif ignore le timeout → uncertain ignored-timeout", async () => {
    const stubborn = (_sig: AbortSignal) => new Promise<string>((res) => setTimeout(() => res("late"), 40));
    const out = await withTimeoutTracked<string>(stubborn, { ms: 10, graceMs: 120 });
    expect(out.kind).toBe("uncertain");
    if (out.kind === "uncertain") {
      expect(out.reason).toBe("ignored-timeout");
      expect(out.lateResult).toBe("late");
    }
  });

  it("tracked-7: outil qui NE rend JAMAIS → uncertain (arrêt non démontré, SM4)", async () => {
    const never = (_sig: AbortSignal) => new Promise<number>(() => {});
    const out = await withTimeoutTracked<number>(never, { ms: 10, graceMs: 30 });
    expect(out.kind).toBe("uncertain");
    if (out.kind === "uncertain") expect(out.reason).toBe("ignored-timeout");
  });

  it("tracked-8: rejet coopératif porte bien le motif KernelError(timeout)", async () => {
    // Le signal interne est aborté par la deadline avec KernelError.timeout ;
    // un outil coopératif qui le relance doit être classé CONFIRMÉ (pas uncertain).
    const coop = (sig: AbortSignal) =>
      new Promise<number>((_res, rej) => sig.addEventListener("abort", () => rej(KernelError.timeout())));
    const out = await withTimeoutTracked<number>(coop, { ms: 15, graceMs: 60 });
    expect(out.kind).toBe("timeout-confirmed");
  });
});

/* ───────────── US2/US3 / T008-T010 : intégration orchestrateMission ───────────── */

// Un outil de test n'est rattaché à aucun moteur du catalogue ; validateToolExecution
// renvoie alors `invalid_input`, ce qui laisse le dispatch proceed (backward compat LOT 3,
// même chemin que `test.slow` dans orchestrator.test.ts). Le schéma vide `.strict()`
// accepte `args:{}`.
function registryWith(tools: ToolDefinition[]): ToolRegistry {
  const reg = buildDefaultRegistry();
  for (const t of tools) reg.set(t.id, t);
  return reg;
}

function baseAuthFull(): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: "t1", slug: "t1", name: "LOT17-it", isDemo: true, createdAt: now },
    principal: { id: "p1", tenantId: "t1", label: "op", kind: "human", scopes: ["tool:execute", "mission:write"] },
    session: { id: "s1", principalId: "p1", tenantId: "t1", tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

// Outil NON coopératif : ignore le AbortSignal, se résout tardivement.
const stubbornTool: ToolDefinition = {
  id: "test.stubborn",
  description: "Ignore abort, resolves late",
  inputSchema: z.object({}).strict() as never,
  permissions: [],
  risk: "low",
  readOnly: true,
  real: true,
  async run() {
    return new Promise<string>((res) => setTimeout(() => res("late"), 3000));
  },
};

// Outil coopératif : honore abort (rejet sur signal).
const coopTool: ToolDefinition = {
  id: "test.coop",
  description: "Honors abort",
  inputSchema: z.object({}).strict() as never,
  permissions: [],
  risk: "low",
  readOnly: true,
  real: true,
  async run(_input, ctx) {
    return new Promise<string>((res, rej) => {
      const t = setTimeout(() => res("done"), 3000);
      ctx.signal.addEventListener("abort", () => {
        clearTimeout(t);
        rej(new Error("aborted"));
      });
    });
  },
};

describe("LOT 17 US3/US2 — intégration orchestrateMission (§2/§3)", () => {
  it("it-1: outil non coopératif + timeout → étape UNCERTAIN (jamais succès), dépendance BLOCKED (SM7)", async () => {
    const def: MissionDef = {
      id: "it-stubborn", goal: "g",
      steps: [
        { id: "s1", tool: "test.stubborn", args: {}, dependsOn: [] },
        { id: "s2", tool: "system.info", args: {}, dependsOn: ["s1"] },
      ],
      limits: { stepTimeoutMs: 100, missionTimeoutMs: 5000 },
    };
    const report = await orchestrateMission(def, { registry: registryWith([stubbornTool]), auth: baseAuthFull(), root: TMP_ROOT });
    expect(report.steps[0].state).toBe("UNCERTAIN");
    // Le lateResult n'est JAMAIS exposé comme succès de l'étape.
    expect(report.steps[0].output).toBeUndefined();
    // SM7 : une issue incertaine bloque les dépendances en aval.
    expect(report.steps[1].state).toBe("BLOCKED");
    expect(report.uncertainSteps).toBe(1);
    expect(report.overallState).toBe("TIMED_OUT");
  }, 10000);

  it("it-2: outil coopératif + timeout → étape TIMED_OUT (échec démontré, pas uncertain)", async () => {
    const def: MissionDef = {
      id: "it-coop", goal: "g",
      steps: [{ id: "s1", tool: "test.coop", args: {}, dependsOn: [] }],
      limits: { stepTimeoutMs: 100, missionTimeoutMs: 5000 },
    };
    const report = await orchestrateMission(def, { registry: registryWith([coopTool]), auth: baseAuthFull(), root: TMP_ROOT });
    expect(report.steps[0].state).toBe("TIMED_OUT");
    expect(report.uncertainSteps).toBe(0);
  }, 10000);

  it("it-3: T010 — tool.timeoutMs borne RÉELLEMENT le dispatch (min avec budget étape)", async () => {
    // Budget étape 5000ms mais l'outil déclare timeoutMs:120 → dispatch ~120ms.
    const stubbornLow: ToolDefinition = { ...stubbornTool, timeoutMs: 120 };
    const def: MissionDef = {
      id: "it-tooltimeout", goal: "g",
      steps: [{ id: "s1", tool: "test.stubborn", args: {}, dependsOn: [] }],
      limits: { stepTimeoutMs: 5000, missionTimeoutMs: 10000 },
    };
    const t0 = Date.now();
    const report = await orchestrateMission(def, { registry: registryWith([stubbornLow]), auth: baseAuthFull(), root: TMP_ROOT });
    const dt = Date.now() - t0;
    // Borné par tool.timeoutMs (120) + grâce, PAS par le budget étape (5000).
    expect(dt).toBeLessThan(2000);
    expect(report.steps[0].state).toBe("UNCERTAIN");
  }, 10000);

  it("it-4: annulation coopérative pendant l'exécution → étape CANCELLED (arrêt démontré)", async () => {
    const ac = new AbortController();
    const def: MissionDef = {
      id: "it-cancel", goal: "g",
      steps: [{ id: "s1", tool: "test.coop", args: {}, dependsOn: [] }],
      limits: { stepTimeoutMs: 5000, missionTimeoutMs: 10000 },
    };
    setTimeout(() => ac.abort(), 80);
    const report = await orchestrateMission(def, {
      registry: registryWith([coopTool]), auth: baseAuthFull(), root: TMP_ROOT, signal: ac.signal,
    });
    expect(report.steps[0].state).toBe("CANCELLED");
    expect(report.uncertainSteps).toBe(0);
  }, 10000);
});

/* ───────────── US2 : verdict moteur → état journal (central, SM3) ───────────── */

describe("LOT 17 US2 — verdictToJournalState distingue échec/annulation/incertitude", () => {
  it("TIMED_OUT ↦ uncertain (outil non coopératif possible) et UNCERTAIN ↦ uncertain", () => {
    expect(verdictToJournalState("TIMED_OUT")).toBe("uncertain");
    expect(verdictToJournalState("UNCERTAIN")).toBe("uncertain");
  });
  it("échec/annulation CONFIRMÉS distincts de l'incertitude", () => {
    expect(verdictToJournalState("FAILED")).toBe("failed");
    expect(verdictToJournalState("CANCELLED")).toBe("cancelled");
    expect(verdictToJournalState("SUCCEEDED")).toBe("succeeded");
    expect(verdictToJournalState("BLOCKED")).toBe("blocked");
    expect(verdictToJournalState("SKIPPED")).toBe("cancelled");
  });
});
