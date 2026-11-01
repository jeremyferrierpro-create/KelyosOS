/**
 * Phase 3 — Campagnes A & C : moteur d'exécution réel (tools.ts + execution.ts).
 *
 * A : exécution réelle d'un outil de lecture (project.analyze sur le dépôt), résultat
 *     conforme au contrat d'audit, échec d'outil correctement représenté en `failed`,
 *     timeout réel, aucun succès fabriqué.
 * C : sécurité adversariale — outil inconnu (400), permission manquante (403),
 *     arguments invalides (400), mission d'un autre tenant (404), double démarrage (409),
 *     résultat après annulation (conflit CAS non écrasé). Toutes ces vérifications
 *     interviennent AVANT la mise à `running` : la mission ne reste jamais bloquée.
 *
 * Déterministe et hors-ligne via InMemoryMissionStore + registres d'outils dédiés.
 * La preuve d'intégration réelle (persistance Neon + HTTP) est apportée en Campagne B.
 */
import { describe, it, expect, afterAll } from "vitest";
import { InMemoryMissionStore } from "@/lib/kernel/missionstore";
import { createMission, startMission, cancelMission, getMission } from "@/lib/kernel/operator";
import { executeMission } from "@/lib/kernel/execution";
import { buildDefaultRegistry, type ToolDefinition, type ToolRegistry } from "@/lib/kernel/tools";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

import { makeTempRoot, removeTempRoot } from "./test-root";

const CORR = "corr-exec-0001";

// T006 — les tests d'exécution ne passent plus le dépôt comme racine : ils passent une
// racine temporaire. Seule exception : les tests de LECTURE RÉELLE du dépôt (analyse de
// `src/` ci-dessous), qui assument explicitement `process.cwd()` — ils ne rédigent rien.
const TMP_ROOT = makeTempRoot();
afterAll(() => removeTempRoot(TMP_ROOT));

function auth(tenantId = "tA", principalId = "pA", scopes: string[] = [SCOPE.toolExecute]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: tenantId, slug: tenantId, name: tenantId, isDemo: true, createdAt: now },
    principal: { id: principalId, tenantId, label: "op", kind: "human", scopes },
    session: { id: "s1", principalId, tenantId, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

/** Registry = real default tools + dedicated test tools. */
function testRegistry(extra: ToolDefinition[] = []): ToolRegistry {
  const r = buildDefaultRegistry();
  for (const t of extra) r.set(t.id, t);
  return r;
}

async function expectErr(p: Promise<unknown>, code: string, status: number) {
  try {
    await p;
    throw new Error("should have thrown");
  } catch (err) {
    expect(err).toBeInstanceOf(KernelError);
    expect((err as KernelError).code).toBe(code);
    expect((err as KernelError).status).toBe(status);
  }
}

const failTool: ToolDefinition = {
  id: "test.fail",
  description: "Outil qui échoue (erreur générique).",
  inputSchema: { safeParse: () => ({ success: true, data: {} }) } as never,
  permissions: [],
  risk: "low",
  readOnly: true,
  real: true,
  async run() {
    throw new Error("kaboom interne — ne doit jamais fuiter en clair");
  },
};

const kernelErrTool: ToolDefinition = {
  id: "test.kernelErr",
  description: "Outil qui lève une KernelError structurée.",
  inputSchema: { safeParse: () => ({ success: true, data: {} }) } as never,
  permissions: [],
  risk: "low",
  readOnly: true,
  real: true,
  async run() {
    throw KernelError.notFound("Ressource outillée absente.");
  },
};

const slowTool: ToolDefinition = {
  id: "test.slow",
  description: "Outil lent — dépasse son délai et collabore avec le signal.",
  inputSchema: { safeParse: () => ({ success: true, data: {} }) } as never,
  permissions: [],
  risk: "low",
  readOnly: true,
  real: true,
  timeoutMs: 10,
  async run(_input, ctx) {
    await new Promise((res) => setTimeout(res, 60));
    if (ctx.signal.aborted) throw ctx.signal.reason;
    return { done: true };
  },
};

// ---- Campagne A : fonctionnel ----------------------------------------------

describe("A · exécution réelle d'un outil de lecture", () => {
  it("project.analyze conduit queued → running → completed avec un résultat RÉEL persisté", async () => {
    const store = new InMemoryMissionStore();
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "analyser src" });
    const { mission, outcome } = await executeMission({
      store,
      registry: testRegistry(),
      auth: a,
      correlationId: CORR,
      missionId: m.id,
      input: { tool: "project.analyze", args: { subpath: "src", maxEntries: 5000 } },
      root: process.cwd(), // lecture RÉELLE du dépôt (test exempté T006 — il n'écrit rien)
    });
    expect(outcome).toBe("completed");
    expect(mission.state).toBe("completed");
    expect(mission.finishedAt).not.toBeNull();
    const result = mission.result as { audit: Record<string, unknown>; output: Record<string, unknown> };
    expect(result.audit.tool).toBe("project.analyze");
    expect(result.audit.real).toBe(true);
    expect(result.audit.readOnly).toBe(true);
    expect(typeof result.audit.durationMs).toBe("number");
    // Genuine filesystem facts about this repo's src/ directory.
    expect(result.output.tool).toBe("project.analyze");
    expect(result.output.real).toBe(true);
    expect(result.output.fileCount).toBeGreaterThan(0);
    // Re-fetch proof: persisted and re-readable (single source of truth = the record).
    const reread = await getMission(store, a, m.id);
    expect(reread.state).toBe("completed");
    expect((reread.result as { output: { fileCount: number } }).output.fileCount).toBe(result.output.fileCount);
  });

  it("system.info renvoie des faits d'exécution réels (plateforme, mémoire)", async () => {
    const store = new InMemoryMissionStore();
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "facts système" });
    const { mission } = await executeMission({
      store,
      registry: testRegistry(),
      auth: a,
      correlationId: CORR,
      missionId: m.id,
      input: { tool: "system.info" },
      root: TMP_ROOT
    });
    expect(mission.state).toBe("completed");
    const out = (mission.result as { output: Record<string, unknown> }).output;
    expect(typeof out.platform).toBe("string");
    expect(out.nodeVersion).toBe(process.version);
    expect(out.totalMemoryMb).toBeGreaterThan(0);
  });

  it("erreur d'outil → mission `failed` avec erreur structurée, résultat nul (aucun succès fabriqué)", async () => {
    const store = new InMemoryMissionStore();
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "outil défaillant" });
    const { mission, outcome } = await executeMission({
      store,
      registry: testRegistry([failTool]),
      auth: a,
      correlationId: CORR,
      missionId: m.id,
      input: { tool: "test.fail" },
      root: TMP_ROOT
    });
    expect(outcome).toBe("failed");
    expect(mission.state).toBe("failed");
    expect(mission.result).toBeNull();
    expect(mission.error?.code).toBe("tool_error");
    // Internal exception message must NOT leak into the persisted public error.
    expect(mission.error?.message).not.toContain("kaboom");
  });

  it("KernelError d'outil → code préservé dans l'échec", async () => {
    const store = new InMemoryMissionStore();
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "x" });
    const { mission } = await executeMission({
      store,
      registry: testRegistry([kernelErrTool]),
      auth: a,
      correlationId: CORR,
      missionId: m.id,
      input: { tool: "test.kernelErr" },
      root: TMP_ROOT
    });
    expect(mission.state).toBe("failed");
    expect(mission.error?.code).toBe("not_found");
  });

  it("timeout réel → `failed` (code timeout), jamais un succès partiel", async () => {
    const store = new InMemoryMissionStore();
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "x" });
    const { mission } = await executeMission({
      store,
      registry: testRegistry([slowTool]),
      auth: a,
      correlationId: CORR,
      missionId: m.id,
      input: { tool: "test.slow" },
      root: TMP_ROOT
    });
    expect(mission.state).toBe("failed");
    expect(mission.error?.code).toBe("timeout");
  });

  it("événements cohérents : created → started → completed", async () => {
    const store = new InMemoryMissionStore();
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "x" });
    await executeMission({
      store,
      registry: testRegistry(),
      auth: a,
      correlationId: CORR,
      missionId: m.id,
      input: { tool: "system.info" },
      root: TMP_ROOT
    });
    const events = await store.listEvents(m.id, 50);
    // listEvents returns newest-first → reverse to read the chronological lifecycle.
    expect(events.slice().reverse().map((e) => e.type)).toEqual(["created", "started", "completed"]);
  });
});

// ---- Campagne C : sécurité / adversarial -----------------------------------

describe("C · vérifications pré-dispatch (la mission ne reste jamais bloquée)", () => {
  it("400 · outil inconnu → LÈVE avant dispatch, mission toujours `queued`", async () => {
    const store = new InMemoryMissionStore();
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "x" });
    await expectErr(
      executeMission({
        store,
        registry: testRegistry(),
        auth: a,
        correlationId: CORR,
        missionId: m.id,
        input: { tool: "outil.fantome" },
        root: TMP_ROOT
      }),
      "invalid_input",
      400,
    );
    expect((await getMission(store, a, m.id)).state).toBe("queued");
  });

  it("403 · principal sans scope tool:execute → refus avant dispatch", async () => {
    const store = new InMemoryMissionStore();
    const a = auth("tA", "pA", [SCOPE.missionWrite]); // no tool:execute
    const m = await createMission(store, a, CORR, { request: "x" });
    await expectErr(
      executeMission({
        store,
        registry: testRegistry(),
        auth: a,
        correlationId: CORR,
        missionId: m.id,
        input: { tool: "system.info" },
        root: TMP_ROOT
      }),
      "forbidden",
      403,
    );
    expect((await getMission(store, a, m.id)).state).toBe("queued");
  });

  it("400 · arguments invalides pour le schéma de l'outil → refus avant dispatch", async () => {
    const store = new InMemoryMissionStore();
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "x" });
    await expectErr(
      executeMission({
        store,
        registry: testRegistry(),
        auth: a,
        correlationId: CORR,
        missionId: m.id,
        input: { tool: "project.analyze", args: { subpath: 12345 } },
        root: TMP_ROOT
      }),
      "invalid_input",
      400,
    );
    expect((await getMission(store, a, m.id)).state).toBe("queued");
  });

  it("404 · exécution d'une mission d'un autre tenant (existence non révélée)", async () => {
    const store = new InMemoryMissionStore();
    const a = auth("tA", "pA");
    const b = auth("tB", "pB");
    const m = await createMission(store, a, CORR, { request: "privé A" });
    await expectErr(
      executeMission({
        store,
        registry: testRegistry(),
        auth: b,
        correlationId: CORR,
        missionId: m.id,
        input: { tool: "system.info" },
        root: TMP_ROOT
      }),
      "not_found",
      404,
    );
  });

  it("409 · double démarrage : mission déjà `running` → conflit, l'outil n'est pas relancé", async () => {
    const store = new InMemoryMissionStore();
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "x" });
    await startMission(store, a, CORR, m.id); // already running
    await expectErr(
      executeMission({
        store,
        registry: testRegistry(),
        auth: a,
        correlationId: CORR,
        missionId: m.id,
        input: { tool: "system.info" },
        root: TMP_ROOT
      }),
      "conflict",
      409,
    );
    // Still running, not double-dispatched, not terminal.
    expect((await getMission(store, a, m.id)).state).toBe("running");
  });

  it("409 · exécution d'une mission terminal `cancelled` → interdit", async () => {
    const store = new InMemoryMissionStore();
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "x" });
    await cancelMission(store, a, CORR, m.id);
    await expectErr(
      executeMission({
        store,
        registry: testRegistry(),
        auth: a,
        correlationId: CORR,
        missionId: m.id,
        input: { tool: "system.info" },
        root: TMP_ROOT
      }),
      "conflict",
      409,
    );
  });

  it("conflit-safe · résultat d'outil qui arrive APRÈS une annulation → n'écrase pas l'état persisté", async () => {
    const store = new InMemoryMissionStore();
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "x" });
    // Tool that, mid-run, cancels the mission (simulates a concurrent cancel winning).
    const cancelDuringRun: ToolDefinition = {
      id: "test.cancelRace",
      description: "Annule la mission pendant son exécution.",
      inputSchema: { safeParse: () => ({ success: true, data: {} }) } as never,
      permissions: [],
      risk: "low",
      readOnly: true,
      real: true,
      async run() {
        await cancelMission(store, a, CORR, m.id); // running → cancelled (legal CAS)
        return { late: "résultat qui arrive trop tard" };
      },
    };
    const { mission, outcome } = await executeMission({
      store,
      registry: testRegistry([cancelDuringRun]),
      auth: a,
      correlationId: CORR,
      missionId: m.id,
      input: { tool: "test.cancelRace" },
      root: TMP_ROOT
    });
    // The persisted `cancelled` state is honored, not overwritten to `completed`.
    expect(outcome).toBe("cancelled");
    expect(mission.state).toBe("cancelled");
    expect((await getMission(store, a, m.id)).state).toBe("cancelled");
  });

  it("503 · store absent → échec fermé, aucune exécution", async () => {
    const a = auth();
    await expectErr(
      executeMission({
        store: null,
        registry: testRegistry(),
        auth: a,
        correlationId: CORR,
        missionId: "does-not-matter",
        input: { tool: "system.info" },
        root: TMP_ROOT
      }),
      "unavailable",
      503,
    );
  });
});

// ---- Campagne C : garde-fous du registre d'outils --------------------------

describe("C · périmètre de lecture du système de fichiers", () => {
  const base = {
    store: () => new InMemoryMissionStore(),
    a: auth(),
  };

  async function runAnalyze(subpath: string) {
    const store = new InMemoryMissionStore();
    const a = base.a;
    const m = await createMission(store, a, CORR, { request: "x" });
    return executeMission({
      store,
      registry: testRegistry(),
      auth: a,
      correlationId: CORR,
      missionId: m.id,
      input: { tool: "project.analyze", args: { subpath } },
      root: process.cwd(), // bornes de LECTURE du système de fichiers (test exempté T006)
    });
  }

  it("refuse un chemin de traversée (../) → failed (invalid_input), hors périmètre", async () => {
    const { mission } = await runAnalyze("../../../../../../Windows");
    expect(mission.state).toBe("failed");
    expect(mission.error?.code).toBe("invalid_input");
  });

  it("refuse un chemin absolu → failed (invalid_input)", async () => {
    const { mission } = await runAnalyze(process.cwd());
    expect(mission.state).toBe("failed");
    expect(mission.error?.code).toBe("invalid_input");
  });

  it("répertoire inexistant → failed (not_found)", async () => {
    const { mission } = await runAnalyze("src/__nexiste_pas__");
    expect(mission.state).toBe("failed");
    expect(mission.error?.code).toBe("not_found");
  });
});
